import {
  DatabaseResetError,
  type DatabaseEngineApi,
} from '../sql-execution/database/database-engine'
import {
  WorkspaceSnapshotSchema,
  type QueryResult,
} from '../sql-execution/database/protocol'
import {
  DatasetService,
  type DatasetGenerationOptions,
} from '../dataset-generation/dataset-service'
import {
  BenchmarkExperimentConfigSchema,
  BENCHMARK_METHODOLOGY_VERSION,
  WORKSPACE_BENCHMARK_METHODOLOGY_VERSION,
  PGLITE_ENGINE_VERSION,
  type BenchmarkExperimentConfig,
  type BenchmarkFailure,
  type BenchmarkRawMeasurement,
  type BenchmarkRun,
  type BenchmarkRunOptions,
  type BenchmarkSummary,
  type BenchmarkVariant,
  type BenchmarkVariantPreparation,
} from './types'
import { summarizeMeasurements } from './statistics'
import { ExecutionPlanService } from '../execution-plans/plan-service'
import type { ExecutionPlan } from '../execution-plans/types'
import { CorrectnessVerificationService } from '../correctness/correctness-verification-service'
import type { CorrectnessReport } from '../correctness/types'

export class BenchmarkCancelledError extends Error {
  constructor() {
    super('Benchmark execution was cancelled.')
    this.name = 'BenchmarkCancelledError'
  }
}

type VariantRuntime = {
  variant: BenchmarkVariant
  database: DatabaseEngineApi
  datasetService: DatasetService
  planService: ExecutionPlanService
}

type PreparationResult = {
  preparation: BenchmarkVariantPreparation
  failures: BenchmarkFailure[]
  warmupMeasurements: BenchmarkRawMeasurement[]
}

export type BenchmarkServiceOptions = {
  baselineDatabase: DatabaseEngineApi
  candidateDatabase: DatabaseEngineApi
  baselineDatasetService: DatasetService
  candidateDatasetService: DatasetService
}

export class BenchmarkService {
  private readonly baseline: VariantRuntime
  private readonly candidate: VariantRuntime
  private readonly correctnessService: CorrectnessVerificationService

  constructor(options: BenchmarkServiceOptions) {
    this.baseline = {
      variant: 'baseline',
      database: options.baselineDatabase,
      datasetService: options.baselineDatasetService,
      planService: new ExecutionPlanService(options.baselineDatabase),
    }
    this.candidate = {
      variant: 'candidate',
      database: options.candidateDatabase,
      datasetService: options.candidateDatasetService,
      planService: new ExecutionPlanService(options.candidateDatabase),
    }
    this.correctnessService = new CorrectnessVerificationService({
      baselineDatabase: options.baselineDatabase,
      candidateDatabase: options.candidateDatabase,
      baselineDatasetService: options.baselineDatasetService,
      candidateDatasetService: options.candidateDatasetService,
    })
  }

  async run(
    input: BenchmarkExperimentConfig,
    options: BenchmarkRunOptions = {},
  ): Promise<BenchmarkRun> {
    const snapshot = options.workspaceSnapshot
      ? WorkspaceSnapshotSchema.parse(options.workspaceSnapshot)
      : undefined
    if (input.workspaceSnapshot && !snapshot) {
      throw new Error(
        'Capture the current workspace before running this benchmark.',
      )
    }
    const snapshotConfig = snapshot
      ? {
          workspaceSnapshot: snapshot.metadata,
          datasetFingerprint: snapshot.metadata.fingerprint,
          correctnessConfig: {
            ...input.correctnessConfig,
            testCases: [
              {
                id: snapshot.metadata.fingerprint,
                label: 'Captured workspace dataset',
                scenario: 'original' as const,
                datasetConfig: input.datasetConfig,
                datasetFingerprint: snapshot.metadata.fingerprint,
                workspaceSnapshot: snapshot.metadata,
              },
            ],
          },
        }
      : {}
    const config = BenchmarkExperimentConfigSchema.parse({
      ...input,
      ...snapshotConfig,
      methodologyVersion: snapshot
        ? WORKSPACE_BENCHMARK_METHODOLOGY_VERSION
        : BENCHMARK_METHODOLOGY_VERSION,
      databaseEngineVersion: `PGlite ${PGLITE_ENGINE_VERSION}`,
    })
    const startedAt = new Date().toISOString()
    const rawMeasurements: BenchmarkRawMeasurement[] = []
    const failures: BenchmarkFailure[] = []
    const abort = () => {
      void this.baseline.database.cancel().catch(() => {
        // Cancellation already rejects the active operation.
      })
      void this.candidate.database.cancel().catch(() => {
        // Cancellation already rejects the active operation.
      })
    }

    if (options.signal?.aborted) throw new BenchmarkCancelledError()
    options.signal?.addEventListener('abort', abort, { once: true })

    try {
      const preparationOrder = [this.baseline, this.candidate]
      const preparations = new Map<BenchmarkVariant, PreparationResult>()

      for (const runtime of preparationOrder) {
        throwIfAborted(options.signal)
        const preparation = await this.prepareVariant(runtime, config, options)
        preparations.set(runtime.variant, preparation)
        rawMeasurements.push(...preparation.warmupMeasurements)
        failures.push(...preparation.failures)
      }

      const baselinePreparation = preparations.get('baseline')
      const candidatePreparation = preparations.get('candidate')
      if (!baselinePreparation || !candidatePreparation) {
        throw new Error('Benchmark preparation did not complete.')
      }

      const measuredMeasurements: BenchmarkRawMeasurement[] = []
      for (
        let iteration = 1;
        iteration <= config.measuredIterations;
        iteration += 1
      ) {
        throwIfAborted(options.signal)
        const order =
          config.alternateExecutionOrder && iteration % 2 === 0
            ? [this.candidate, this.baseline]
            : [this.baseline, this.candidate]

        for (const runtime of order) {
          throwIfAborted(options.signal)
          if (
            preparations.get(runtime.variant)?.preparation.setupStatus ===
            'failure'
          )
            continue
          const measurement = await this.runMeasuredQuery(
            runtime,
            config,
            iteration,
            options,
          )
          measuredMeasurements.push(measurement)
          if (measurement.status === 'failure') {
            failures.push(
              createFailure(
                runtime.variant,
                'measured',
                iteration,
                measurement.error ?? 'Measured query failed.',
              ),
            )
          }
        }
        options.onProgress?.({
          phase: 'measured',
          completed: iteration,
          total: config.measuredIterations,
          percent: Math.round((iteration / config.measuredIterations) * 100),
          message: `Completed measured iteration ${iteration}`,
        })
      }

      rawMeasurements.push(...measuredMeasurements)
      const plans = await this.capturePlans(config, options, failures)
      const correctness = await this.captureCorrectness(config, options)
      throwIfAborted(options.signal)
      const summary = createSummary(
        rawMeasurements,
        baselinePreparation.preparation,
        candidatePreparation.preparation,
        failures,
        correctness,
        config,
      )
      options.onProgress?.({
        phase: 'complete',
        completed: config.measuredIterations,
        total: config.measuredIterations,
        percent: 100,
        message: 'Benchmark complete',
      })

      return {
        id: globalThis.crypto.randomUUID(),
        config,
        startedAt,
        completedAt: new Date().toISOString(),
        rawMeasurements,
        failures,
        summary,
        plans,
        correctness,
        environment: getEnvironment(),
      }
    } catch (error) {
      if (options.signal?.aborted) throw new BenchmarkCancelledError()
      throw error
    } finally {
      options.signal?.removeEventListener('abort', abort)
    }
  }

  private async captureCorrectness(
    config: BenchmarkExperimentConfig,
    options: BenchmarkRunOptions,
  ): Promise<CorrectnessReport> {
    if (!config.correctnessConfig.enabled) {
      return {
        status: 'not-configured',
        configuredTestCount: 0,
        passedCount: 0,
        failedCount: 0,
        inconclusiveCount: 0,
        unsupportedCount: 0,
        testCases: [],
        completedAt: new Date().toISOString(),
        limitation:
          'Correctness verification was not configured for this benchmark.',
      }
    }

    options.onProgress?.({
      phase: 'complete',
      completed: 0,
      total: config.correctnessConfig.testCases.length,
      percent: 0,
      message: 'Verifying query correctness',
    })
    return this.correctnessService.verify(
      config.correctnessConfig,
      config.baselineSql,
      config.candidateSql,
      config.baselineSetupSql,
      config.candidateSetupSql,
      {
        signal: options.signal,
        timeoutMs: config.executionLimits.queryTimeoutMs,
        workspaceSnapshot: options.workspaceSnapshot,
        onProgress: (completed, total, label) =>
          options.onProgress?.({
            phase: 'complete',
            completed,
            total,
            percent: Math.round((completed / total) * 100),
            message: `Correctness: ${label}`,
          }),
      },
    )
  }

  private async capturePlans(
    config: BenchmarkExperimentConfig,
    options: BenchmarkRunOptions,
    failures: BenchmarkFailure[],
  ): Promise<{
    baseline: ExecutionPlan | null
    candidate: ExecutionPlan | null
  }> {
    const plans: {
      baseline: ExecutionPlan | null
      candidate: ExecutionPlan | null
    } = {
      baseline: null,
      candidate: null,
    }

    for (const runtime of [this.baseline, this.candidate]) {
      try {
        throwIfAborted(options.signal)
        if (
          failures.some(
            (failure) =>
              failure.variant === runtime.variant &&
              ['dataset', 'setup'].includes(failure.phase),
          )
        )
          continue
        options.onProgress?.({
          phase: 'plan',
          variant: runtime.variant,
          completed: runtime.variant === 'baseline' ? 0 : 1,
          total: 2,
          percent: runtime.variant === 'baseline' ? 50 : 100,
          message: `Collecting ${runtime.variant} execution plan`,
        })
        const sql =
          runtime.variant === 'baseline'
            ? config.baselineSql
            : config.candidateSql
        plans[runtime.variant] = await runtime.planService.collect(
          sql,
          config.planCollection,
          config.executionLimits.queryTimeoutMs,
        )
      } catch (error) {
        if (options.signal?.aborted) throw new BenchmarkCancelledError()
        failures.push(
          createFailure(
            runtime.variant,
            'plan',
            undefined,
            getErrorMessage(error),
          ),
        )
      }
    }
    return plans
  }

  private async prepareVariant(
    runtime: VariantRuntime,
    config: BenchmarkExperimentConfig,
    options: BenchmarkRunOptions,
  ): Promise<PreparationResult> {
    const failures: BenchmarkFailure[] = []
    const warmupMeasurements: BenchmarkRawMeasurement[] = []
    const datasetStart = performance.now()
    let datasetDurationMs = 0
    let setupDurationMs = 0
    let setupStatus: 'success' | 'failure' = 'success'

    options.onProgress?.({
      phase: 'dataset',
      variant: runtime.variant,
      completed: 0,
      total: 1,
      percent: 0,
      message: `Preparing ${runtime.variant} dataset`,
    })

    const datasetOptions: DatasetGenerationOptions = {
      signal: options.signal,
      onProgress: (progress) =>
        options.onProgress?.({
          phase: 'dataset',
          variant: runtime.variant,
          completed: progress.generatedRows,
          total: progress.totalRows,
          percent: progress.percent,
          message: `Generating ${runtime.variant} dataset`,
        }),
    }

    try {
      if (config.workspaceSnapshot) {
        const snapshot = options.workspaceSnapshot
        if (!snapshot || !runtime.database.restoreSnapshot) {
          throw new Error('Workspace snapshot restoration is unavailable.')
        }
        await runtime.database.restoreSnapshot(snapshot.blob)
        datasetDurationMs = performance.now() - datasetStart
      } else {
        const datasetResult = await runtime.datasetService.generate(
          config.datasetConfig,
          datasetOptions,
        )
        datasetDurationMs = datasetResult.durationMs
      }
    } catch (error) {
      datasetDurationMs = performance.now() - datasetStart
      setupStatus = 'failure'
      failures.push(
        createFailure(
          runtime.variant,
          'dataset',
          undefined,
          getErrorMessage(error),
        ),
      )
      return {
        preparation: {
          datasetDurationMs,
          setupDurationMs,
          setupStatus,
        },
        failures,
        warmupMeasurements,
      }
    }

    throwIfAborted(options.signal)
    const setupSql =
      runtime.variant === 'baseline'
        ? config.baselineSetupSql
        : config.candidateSetupSql
    if (setupSql.trim()) {
      const setupStart = performance.now()
      try {
        await runtime.database.execute(setupSql, {
          timeoutMs: config.executionLimits.queryTimeoutMs,
          maxRows: 1,
        })
        setupDurationMs = performance.now() - setupStart
      } catch (error) {
        setupDurationMs = performance.now() - setupStart
        setupStatus = 'failure'
        failures.push(
          createFailure(
            runtime.variant,
            'setup',
            undefined,
            getErrorMessage(error),
          ),
        )
        return {
          preparation: {
            datasetDurationMs,
            setupDurationMs,
            setupStatus,
          },
          failures,
          warmupMeasurements,
        }
      }
    }

    const sql =
      runtime.variant === 'baseline' ? config.baselineSql : config.candidateSql
    for (
      let iteration = 1;
      iteration <= config.warmupIterations;
      iteration += 1
    ) {
      throwIfAborted(options.signal)
      options.onProgress?.({
        phase: 'warmup',
        variant: runtime.variant,
        completed: iteration,
        total: config.warmupIterations,
        percent: Math.round((iteration / config.warmupIterations) * 100),
        message: `Running ${runtime.variant} warm-up ${iteration}`,
      })
      const measurement = await this.executeQuery(
        runtime,
        sql,
        iteration,
        'warmup',
        config.executionLimits,
        config.correctnessConfig.comparison.mode,
      )
      warmupMeasurements.push(measurement)
      if (measurement.status === 'failure') {
        failures.push(
          createFailure(
            runtime.variant,
            'warmup',
            iteration,
            measurement.error ?? 'Warm-up query failed.',
          ),
        )
      }
    }

    return {
      preparation: {
        datasetDurationMs,
        setupDurationMs,
        setupStatus,
      },
      failures,
      warmupMeasurements,
    }
  }

  private async runMeasuredQuery(
    runtime: VariantRuntime,
    config: BenchmarkExperimentConfig,
    iteration: number,
    options: BenchmarkRunOptions,
  ): Promise<BenchmarkRawMeasurement> {
    throwIfAborted(options.signal)
    const sql =
      runtime.variant === 'baseline' ? config.baselineSql : config.candidateSql
    return this.executeQuery(
      runtime,
      sql,
      iteration,
      'measured',
      config.executionLimits,
      config.correctnessConfig.comparison.mode,
    )
  }

  private async executeQuery(
    runtime: VariantRuntime,
    sql: string,
    iteration: number,
    phase: 'warmup' | 'measured',
    limits: BenchmarkExperimentConfig['executionLimits'],
    mode: BenchmarkExperimentConfig['correctnessConfig']['comparison']['mode'],
  ): Promise<BenchmarkRawMeasurement> {
    const startedAt = new Date().toISOString()
    const clientStart = performance.now()
    try {
      const result = await runtime.database.execute(sql, {
        timeoutMs: limits.queryTimeoutMs,
        maxRows: limits.maxRows,
        readOnly: true,
        preserveJson: true,
      })
      return {
        variant: runtime.variant,
        iteration,
        phase,
        status: 'success',
        startedAt,
        engineDurationMs: result.durationMs,
        clientElapsedMs: performance.now() - clientStart,
        rowCount:
          result.rowCount ??
          (result.truncated ? undefined : result.rows.length),
        resultFingerprint: result.truncated
          ? undefined
          : fingerprintRows(result, mode),
      }
    } catch (error) {
      if (error instanceof DatabaseResetError) throw error
      return {
        variant: runtime.variant,
        iteration,
        phase,
        status: 'failure',
        startedAt,
        clientElapsedMs: performance.now() - clientStart,
        error: getErrorMessage(error),
      }
    }
  }
}

function createSummary(
  measurements: BenchmarkRawMeasurement[],
  baselinePreparation: BenchmarkVariantPreparation,
  candidatePreparation: BenchmarkVariantPreparation,
  failures: BenchmarkFailure[],
  correctness: CorrectnessReport,
  config: BenchmarkExperimentConfig,
): BenchmarkSummary {
  const statistics = summarizeMeasurements(measurements)
  const baselineFailures = failures.filter(
    (failure) =>
      failure.variant === 'baseline' &&
      (failure.phase === 'dataset' || failure.phase === 'setup'),
  ).length
  const candidateFailures = failures.filter(
    (failure) =>
      failure.variant === 'candidate' &&
      (failure.phase === 'dataset' || failure.phase === 'setup'),
  ).length
  const measured = measurements.filter(
    (measurement) => measurement.phase === 'measured',
  )
  let resultMismatchCount = 0
  for (let iteration = 1; iteration <= measured.length; iteration += 1) {
    const baseline = measured.find(
      (measurement) =>
        measurement.variant === 'baseline' &&
        measurement.iteration === iteration &&
        measurement.status === 'success',
    )
    const candidate = measured.find(
      (measurement) =>
        measurement.variant === 'candidate' &&
        measurement.iteration === iteration &&
        measurement.status === 'success',
    )
    if (
      baseline &&
      candidate &&
      ((baseline.rowCount !== undefined &&
        candidate.rowCount !== undefined &&
        baseline.rowCount !== candidate.rowCount) ||
        (baseline.resultFingerprint !== undefined &&
          candidate.resultFingerprint !== undefined &&
          baseline.resultFingerprint !== candidate.resultFingerprint))
    ) {
      resultMismatchCount += 1
    }
  }

  return {
    baseline: {
      ...statistics.baseline,
      failureCount: statistics.baseline.failureCount + baselineFailures,
    },
    candidate: {
      ...statistics.candidate,
      failureCount: statistics.candidate.failureCount + candidateFailures,
    },
    speedupRatio: statistics.speedupRatio,
    percentageChange: statistics.percentageChange,
    resultMismatchCount,
    baselinePreparation,
    candidatePreparation,
    candidateVerifiedImprovement:
      failures.length === 0 &&
      correctness.status === 'passed' &&
      correctness.testCases.some(
        (testCase) =>
          testCase.testCase.scenario === 'original' &&
          testCase.testCase.datasetFingerprint === config.datasetFingerprint &&
          testCase.status === 'passed',
      ) &&
      resultMismatchCount === 0 &&
      statistics.baseline.validCount >= 2 &&
      statistics.candidate.validCount >= 2 &&
      statistics.baseline.validCount === statistics.baseline.sampleCount &&
      statistics.candidate.validCount === statistics.candidate.sampleCount &&
      statistics.baseline.meanMs !== null &&
      statistics.candidate.meanMs !== null &&
      statistics.candidate.meanMs > 0 &&
      statistics.candidate.meanMs < statistics.baseline.meanMs,
  }
}

function createFailure(
  variant: BenchmarkVariant,
  phase: BenchmarkFailure['phase'],
  iteration: number | undefined,
  message: string,
): BenchmarkFailure {
  return {
    variant,
    phase,
    iteration,
    message,
    occurredAt: new Date().toISOString(),
  }
}

function fingerprintRows(
  result: QueryResult,
  mode: BenchmarkExperimentConfig['correctnessConfig']['comparison']['mode'],
): string {
  const rows = result.rows.map((row) =>
    JSON.stringify(
      result.columns.map((column) => row[column.name]),
      (_, value: unknown) =>
        typeof value === 'bigint'
          ? { bigint: value.toString() }
          : typeof value === 'number' && !Number.isFinite(value)
            ? { number: String(value) }
            : value,
    ),
  )
  if (mode === 'multiset') rows.sort()
  const serialized = JSON.stringify([result.columns, rows])
  let hash = 2166136261
  for (let index = 0; index < serialized.length; index += 1) {
    hash ^= serialized.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return `rows-${(hash >>> 0).toString(16).padStart(8, '0')}`
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : 'An unexpected error occurred.'
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new BenchmarkCancelledError()
}

function getEnvironment(): BenchmarkRun['environment'] {
  const navigatorValue = globalThis.navigator
  return {
    browser: navigatorValue?.userAgent ?? 'Unknown',
    userAgent: navigatorValue?.userAgent ?? 'Unknown',
    hardwareConcurrency: navigatorValue?.hardwareConcurrency ?? null,
  }
}
