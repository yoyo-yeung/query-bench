import { describe, expect, it, vi } from 'vitest'
import { DatasetService } from '../dataset-generation/dataset-service'
import { calculateDatasetFingerprint } from '../dataset-generation/generation'
import {
  DatabaseResetError,
  type DatabaseEngineApi,
} from '../sql-execution/database/database-engine'
import type {
  DatabaseSchema,
  QueryResult,
} from '../sql-execution/database/protocol'
import { BenchmarkCancelledError, BenchmarkService } from './benchmark-service'
import {
  BENCHMARK_METHODOLOGY_VERSION,
  PGLITE_ENGINE_VERSION,
  BenchmarkExperimentConfigSchema,
  type BenchmarkExperimentConfig,
} from './types'

function config(
  overrides: Partial<BenchmarkExperimentConfig> = {},
): BenchmarkExperimentConfig {
  const datasetConfig = {
    template: 'e-commerce' as const,
    recordCount: 1,
    seed: 42,
    distribution: 'uniform' as const,
    skewStrength: 0,
    timestampStart: '2025-01-01T00:00:00.000Z',
    timestampEnd: '2025-12-31T00:00:00.000Z',
    cardinality: 10,
    batchSize: 50,
    allowLargeDataset: false,
    ...overrides.datasetConfig,
  }
  return BenchmarkExperimentConfigSchema.parse({
    name: 'Test benchmark',
    description: 'Known test configuration',
    datasetConfig,
    datasetFingerprint: calculateDatasetFingerprint(datasetConfig),
    baselineSql: 'SELECT 1',
    candidateSql: 'SELECT 1',
    baselineSetupSql: '',
    candidateSetupSql: '',
    warmupIterations: 1,
    measuredIterations: 2,
    databaseEngineVersion: `PGlite ${PGLITE_ENGINE_VERSION}`,
    executionLimits: {
      queryTimeoutMs: 10_000,
      maxRows: 100,
    },
    methodologyVersion: BENCHMARK_METHODOLOGY_VERSION,
    alternateExecutionOrder: true,
    ...overrides,
  })
}

function createDatabase(
  execute: DatabaseEngineApi['execute'],
): DatabaseEngineApi {
  return {
    initialize: vi.fn(async () => {}),
    execute,
    reset: vi.fn(async () => {}),
    introspect: vi.fn(async (): Promise<DatabaseSchema> => []),
    cancel: vi.fn(async () => {}),
    dispose: vi.fn(),
  }
}

function createDatasetService(database: DatabaseEngineApi): DatasetService {
  const service = new DatasetService(database)
  vi.spyOn(service, 'generate').mockResolvedValue({
    config: config().datasetConfig,
    fingerprint: config().datasetFingerprint,
    rowCounts: { customers: 1 },
    durationMs: 1,
  })
  return service
}

describe('BenchmarkService', () => {
  it('validates experiment configuration', () => {
    expect(() =>
      BenchmarkExperimentConfigSchema.parse({
        ...config(),
        measuredIterations: 0,
      }),
    ).toThrow()
  })

  it('records query failures and continues the candidate', async () => {
    const baselineDatabase = createDatabase(
      vi.fn(async (): Promise<QueryResult> => {
        throw new Error('baseline failure')
      }),
    )
    const candidateDatabase = createDatabase(
      vi.fn(async (): Promise<QueryResult> => ({
        rows: [{ answer: 1 }],
        columns: [{ name: 'answer', dataTypeId: 23 }],
        truncated: false,
        durationMs: 2,
      })),
    )
    const service = new BenchmarkService({
      baselineDatabase,
      candidateDatabase,
      baselineDatasetService: createDatasetService(baselineDatabase),
      candidateDatasetService: createDatasetService(candidateDatabase),
    })

    const run = await service.run(config())

    expect(run.failures).toHaveLength(5)
    expect(
      run.rawMeasurements.filter((m) => m.status === 'failure'),
    ).toHaveLength(3)
    expect(run.summary.baseline.failureCount).toBe(2)
    expect(run.summary.candidate.validCount).toBe(2)
  })

  it('aborts when worker recovery discards prepared data', async () => {
    const baselineDatabase = createDatabase(
      vi.fn(async () => {
        throw new DatabaseResetError('worker failed')
      }),
    )
    const candidateDatabase = createDatabase(vi.fn())
    const service = new BenchmarkService({
      baselineDatabase,
      candidateDatabase,
      baselineDatasetService: createDatasetService(baselineDatabase),
      candidateDatasetService: createDatasetService(candidateDatabase),
    })
    await expect(service.run(config())).rejects.toBeInstanceOf(
      DatabaseResetError,
    )
    expect(baselineDatabase.execute).toHaveBeenCalledTimes(1)
    expect(candidateDatabase.execute).not.toHaveBeenCalled()
  })

  it('skips all measured queries and plans after variant setup fails', async () => {
    const baselineDatabase = createDatabase(
      vi.fn(async (): Promise<QueryResult> => {
        throw new Error('invalid setup')
      }),
    )
    const candidateDatabase = createDatabase(
      vi.fn(async (): Promise<QueryResult> => ({
        rows: [{ answer: 1 }],
        columns: [{ name: 'answer', dataTypeId: 23 }],
        truncated: false,
        durationMs: 1,
      })),
    )
    const service = new BenchmarkService({
      baselineDatabase,
      candidateDatabase,
      baselineDatasetService: createDatasetService(baselineDatabase),
      candidateDatasetService: createDatasetService(candidateDatabase),
    })
    const run = await service.run(config({ baselineSetupSql: 'INVALID' }))
    expect(baselineDatabase.execute).toHaveBeenCalledTimes(1)
    expect(run.summary.baseline.validCount).toBe(0)
    expect(run.summary.speedupRatio).toBeNull()
    expect(run.summary.candidateVerifiedImprovement).toBe(false)
    expect(run.plans.baseline).toBeNull()
  })

  it('excludes warm-ups and alternates measured execution order', async () => {
    const callOrder: string[] = []
    const database = (variant: 'baseline' | 'candidate'): DatabaseEngineApi =>
      createDatabase(
        vi.fn(async (): Promise<QueryResult> => {
          callOrder.push(`${variant}:${callOrder.length}`)
          return {
            rows: [{ answer: 1 }],
            columns: [{ name: 'answer', dataTypeId: 23 }],
            truncated: false,
            durationMs: variant === 'baseline' ? 20 : 10,
          }
        }),
      )
    const baselineDatabase = database('baseline')
    const candidateDatabase = database('candidate')
    const service = new BenchmarkService({
      baselineDatabase,
      candidateDatabase,
      baselineDatasetService: createDatasetService(baselineDatabase),
      candidateDatasetService: createDatasetService(candidateDatabase),
    })

    const run = await service.run(config())

    expect(
      run.rawMeasurements.filter((m) => m.phase === 'warmup'),
    ).toHaveLength(2)
    expect(
      run.rawMeasurements.filter((m) => m.phase === 'measured'),
    ).toHaveLength(4)
    expect(run.summary.baseline.meanMs).toBe(20)
    expect(run.summary.candidate.meanMs).toBe(10)
    expect(callOrder.slice(0, 6)).toEqual([
      'baseline:0',
      'candidate:1',
      'baseline:2',
      'candidate:3',
      'candidate:4',
      'baseline:5',
    ])
  })

  it('counts known result-size differences even for truncated previews', async () => {
    const database = (rowCount: number): DatabaseEngineApi =>
      createDatabase(
        vi.fn(async () => ({
          rows: [{ answer: 1 }],
          columns: [{ name: 'answer', dataTypeId: 23 }],
          truncated: true,
          rowCount,
          durationMs: 1,
        })),
      )
    const baselineDatabase = database(20)
    const candidateDatabase = database(30)
    const service = new BenchmarkService({
      baselineDatabase,
      candidateDatabase,
      baselineDatasetService: createDatasetService(baselineDatabase),
      candidateDatasetService: createDatasetService(candidateDatabase),
    })
    const run = await service.run(config())
    expect(run.summary.resultMismatchCount).toBe(2)
    expect(
      run.rawMeasurements
        .filter((m) => m.phase === 'measured')
        .map((m) => m.rowCount),
    ).toEqual([20, 30, 30, 20])
    expect(
      run.rawMeasurements.every((m) => m.resultFingerprint === undefined),
    ).toBe(true)
  })

  it('cancels benchmark execution', async () => {
    let rejectExecution: ((error: Error) => void) | undefined
    const baselineDatabase = createDatabase(
      vi.fn(
        () =>
          new Promise<QueryResult>((_, reject) => {
            rejectExecution = reject
          }),
      ),
    )
    baselineDatabase.cancel = vi.fn(async () => {
      rejectExecution?.(new Error('cancelled'))
    })
    const candidateDatabase = createDatabase(
      vi.fn(async (): Promise<QueryResult> => ({
        rows: [],
        columns: [],
        truncated: false,
        durationMs: 1,
      })),
    )
    const service = new BenchmarkService({
      baselineDatabase,
      candidateDatabase,
      baselineDatasetService: createDatasetService(baselineDatabase),
      candidateDatasetService: createDatasetService(candidateDatabase),
    })
    const controller = new AbortController()
    const run = service.run(config(), { signal: controller.signal })

    await vi.waitFor(() => expect(rejectExecution).toBeDefined())
    controller.abort()

    await expect(run).rejects.toBeInstanceOf(BenchmarkCancelledError)
  })

  it('reproduces result fingerprints from identical configuration', async () => {
    const createFixedDatabase = (): DatabaseEngineApi =>
      createDatabase(
        vi.fn(async (): Promise<QueryResult> => ({
          rows: [{ answer: 42 }],
          columns: [{ name: 'answer', dataTypeId: 23 }],
          truncated: false,
          durationMs: 5,
        })),
      )
    const baselineDatabase = createFixedDatabase()
    const candidateDatabase = createFixedDatabase()
    const service = new BenchmarkService({
      baselineDatabase,
      candidateDatabase,
      baselineDatasetService: createDatasetService(baselineDatabase),
      candidateDatasetService: createDatasetService(candidateDatabase),
    })
    const experimentConfig = config()

    const first = await service.run(experimentConfig)
    const second = await service.run(experimentConfig)

    expect(first.config).toEqual(second.config)
    expect(
      first.rawMeasurements
        .filter((measurement) => measurement.phase === 'measured')
        .map((measurement) => measurement.resultFingerprint),
    ).toEqual(
      second.rawMeasurements
        .filter((measurement) => measurement.phase === 'measured')
        .map((measurement) => measurement.resultFingerprint),
    )
  })
})
