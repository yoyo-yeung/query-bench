import type { DatabaseEngineApi } from '../sql-execution/database/database-engine'
import type { QueryResult } from '../sql-execution/database/protocol'
import {
  DatasetService,
  type DatasetGenerationOptions,
} from '../dataset-generation/dataset-service'
import { ResultComparisonService } from './result-comparison'
import {
  CorrectnessConfigSchema,
  type CorrectnessCaseReport,
  type CorrectnessConfig,
  type CorrectnessReport,
  type CorrectnessTestCase,
  type CorrectnessVerificationOptions,
} from './types'

export class CorrectnessVerificationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CorrectnessVerificationError'
  }
}

type CorrectnessServiceOptions = {
  baselineDatabase: DatabaseEngineApi
  candidateDatabase: DatabaseEngineApi
  baselineDatasetService: DatasetService
  candidateDatasetService: DatasetService
}

export class CorrectnessVerificationService {
  private readonly baselineDatabase: DatabaseEngineApi
  private readonly candidateDatabase: DatabaseEngineApi
  private readonly baselineDatasetService: DatasetService
  private readonly candidateDatasetService: DatasetService
  private readonly comparisonService = new ResultComparisonService()

  constructor(options: CorrectnessServiceOptions) {
    this.baselineDatabase = options.baselineDatabase
    this.candidateDatabase = options.candidateDatabase
    this.baselineDatasetService = options.baselineDatasetService
    this.candidateDatasetService = options.candidateDatasetService
  }

  async verify(
    input: CorrectnessConfig,
    baselineSql: string,
    candidateSql: string,
    baselineSetupSql: string,
    candidateSetupSql: string,
    options: CorrectnessVerificationOptions = {},
  ): Promise<CorrectnessReport> {
    const config = CorrectnessConfigSchema.parse(input)
    if (!config.enabled) {
      return createNotConfiguredReport()
    }
    if (config.testCases.length === 0) {
      return {
        status: 'inconclusive',
        configuredTestCount: 0,
        passedCount: 0,
        failedCount: 0,
        inconclusiveCount: 0,
        unsupportedCount: 0,
        testCases: [],
        completedAt: new Date().toISOString(),
        limitation: 'No correctness test cases were configured.',
      }
    }

    const readOnly = isSupportedReadOnlyQuery(baselineSql)
    const candidateReadOnly = isSupportedReadOnlyQuery(candidateSql)
    const nondeterministic =
      isNondeterministicQuery(baselineSql) ||
      isNondeterministicQuery(candidateSql)
    if (!readOnly || !candidateReadOnly || nondeterministic) {
      const reason = nondeterministic
        ? 'Nondeterministic operations are not supported for automatic comparison.'
        : 'Only supported read-only SELECT or WITH statements can be compared.'
      return {
        status: 'unsupported',
        configuredTestCount: config.testCases.length,
        passedCount: 0,
        failedCount: 0,
        inconclusiveCount: 0,
        unsupportedCount: config.testCases.length,
        testCases: config.testCases.map((testCase) =>
          createUnsupportedCase(testCase, reason),
        ),
        completedAt: new Date().toISOString(),
        limitation:
          'Automatic correctness verification is limited to supported read-only statements.',
      }
    }

    const abort = () => {
      void this.baselineDatabase.cancel().catch(() => {
        // Cancellation already rejects the active operation.
      })
      void this.candidateDatabase.cancel().catch(() => {
        // Cancellation already rejects the active operation.
      })
    }
    if (options.signal?.aborted) {
      throw new CorrectnessVerificationError(
        'Correctness verification was cancelled.',
      )
    }
    options.signal?.addEventListener('abort', abort, { once: true })

    const testCases: CorrectnessCaseReport[] = []
    try {
      for (let index = 0; index < config.testCases.length; index += 1) {
        throwIfAborted(options.signal)
        const testCase = config.testCases[index]
        options.onProgress?.(index + 1, config.testCases.length, testCase.label)
        testCases.push(
          await this.verifyCase(
            testCase,
            baselineSql,
            candidateSql,
            baselineSetupSql,
            candidateSetupSql,
            config.comparison,
            options,
          ),
        )
      }
    } finally {
      options.signal?.removeEventListener('abort', abort)
    }

    const report = createReport(testCases)
    return options.workspaceSnapshot
      ? {
          ...report,
          limitation:
            'Correctness was checked against the captured workspace dataset. Different data and edge cases require additional snapshots.',
        }
      : report
  }

  private async verifyCase(
    testCase: CorrectnessTestCase,
    baselineSql: string,
    candidateSql: string,
    baselineSetupSql: string,
    candidateSetupSql: string,
    comparisonConfig: CorrectnessConfig['comparison'],
    options: CorrectnessVerificationOptions,
  ): Promise<CorrectnessCaseReport> {
    const executedAt = new Date().toISOString()
    try {
      const datasetOptions: DatasetGenerationOptions = {
        signal: options.signal,
      }
      const prepare = async (
        datasetService: DatasetService,
        scenario: CorrectnessTestCase['scenario'],
      ) =>
        scenario === 'empty'
          ? datasetService.prepareEmpty(testCase.datasetConfig, datasetOptions)
          : datasetService.generate(testCase.datasetConfig, datasetOptions)

      if (testCase.workspaceSnapshot) {
        const snapshot = options.workspaceSnapshot
        if (
          !snapshot ||
          snapshot.metadata.fingerprint !== testCase.datasetFingerprint ||
          !this.baselineDatabase.restoreSnapshot ||
          !this.candidateDatabase.restoreSnapshot
        ) {
          throw new CorrectnessVerificationError(
            'The workspace snapshot required for correctness verification is unavailable.',
          )
        }
        await settleBoth([
          this.baselineDatabase.restoreSnapshot(snapshot.blob),
          this.candidateDatabase.restoreSnapshot(snapshot.blob),
        ])
      } else {
        await settleBoth([
          prepare(this.baselineDatasetService, testCase.scenario),
          prepare(this.candidateDatasetService, testCase.scenario),
        ])
      }

      throwIfAborted(options.signal)
      await settleBoth([
        executeSetup(
          this.baselineDatabase,
          baselineSetupSql,
          options.timeoutMs,
        ),
        executeSetup(
          this.candidateDatabase,
          candidateSetupSql,
          options.timeoutMs,
        ),
      ])

      throwIfAborted(options.signal)
      const [baselineResult, candidateResult] = await settleBoth([
        executeQuery(this.baselineDatabase, baselineSql, options.timeoutMs),
        executeQuery(this.candidateDatabase, candidateSql, options.timeoutMs),
      ])

      const comparison = this.comparisonService.compare(
        baselineResult,
        candidateResult,
        comparisonConfig,
      )
      return {
        testCase,
        status:
          comparison.status === 'equivalent'
            ? 'passed'
            : comparison.status === 'incompatible-schema'
              ? 'incompatible-schema'
              : comparison.status === 'inconclusive'
                ? 'inconclusive'
                : 'different',
        executedAt,
        comparison,
      }
    } catch (error) {
      if (options.signal?.aborted) {
        throw new CorrectnessVerificationError(
          'Correctness verification was cancelled.',
        )
      }
      const message = getErrorMessage(error)
      return {
        testCase,
        status: 'query-failure',
        executedAt,
        comparison: null,
        baselineError: message,
        candidateError: message,
        reason: message,
      }
    }
  }
}

async function settleBoth<T>(
  promises: [Promise<T>, Promise<T>],
): Promise<[T, T]> {
  const [left, right] = await Promise.allSettled(promises)
  if (left.status === 'rejected') throw left.reason
  if (right.status === 'rejected') throw right.reason
  return [left.value, right.value]
}

function executeSetup(
  database: DatabaseEngineApi,
  sql: string,
  timeoutMs?: number,
): Promise<QueryResult | void> {
  if (!sql.trim()) return Promise.resolve()
  return database.execute(sql, {
    timeoutMs: timeoutMs ?? 30_000,
    maxRows: 1,
  })
}

function executeQuery(
  database: DatabaseEngineApi,
  sql: string,
  timeoutMs?: number,
): Promise<QueryResult> {
  return database.execute(sql, {
    timeoutMs: timeoutMs ?? 30_000,
    maxRows: 100_000,
    readOnly: true,
    preserveJson: true,
  })
}

function createReport(testCases: CorrectnessCaseReport[]): CorrectnessReport {
  const passedCount = testCases.filter(
    (testCase) => testCase.status === 'passed',
  ).length
  const failedCount = testCases.filter(
    (testCase) =>
      testCase.status === 'different' ||
      testCase.status === 'incompatible-schema' ||
      testCase.status === 'query-failure',
  ).length
  const inconclusiveCount = testCases.filter(
    (testCase) => testCase.status === 'inconclusive',
  ).length
  const unsupportedCount = testCases.filter(
    (testCase) => testCase.status === 'unsupported',
  ).length
  const status =
    failedCount > 0
      ? 'failed'
      : inconclusiveCount > 0
        ? 'inconclusive'
        : unsupportedCount > 0
          ? 'unsupported'
          : passedCount === testCases.length
            ? 'passed'
            : 'inconclusive'

  return {
    status,
    configuredTestCount: testCases.length,
    passedCount,
    failedCount,
    inconclusiveCount,
    unsupportedCount,
    testCases,
    completedAt: new Date().toISOString(),
    limitation:
      'A finite set of passing test cases does not prove mathematical equivalence for every possible database.',
  }
}

function createNotConfiguredReport(): CorrectnessReport {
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

function createUnsupportedCase(
  testCase: CorrectnessTestCase,
  reason: string,
): CorrectnessCaseReport {
  return {
    testCase,
    status: 'unsupported',
    executedAt: new Date().toISOString(),
    comparison: null,
    reason,
  }
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new CorrectnessVerificationError(
      'Correctness verification was cancelled.',
    )
  }
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : 'An unexpected correctness verification error occurred.'
}

export function isSupportedReadOnlyQuery(sql: string): boolean {
  const normalized = stripCommentsAndLiterals(sql)
  if (!/^(SELECT|WITH|TABLE)\b/i.test(normalized)) return false
  return !/\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|CREATE|TRUNCATE|COPY|CALL|DO|INTO|FOR\s+(?:NO\s+KEY\s+)?UPDATE|FOR\s+(?:KEY\s+)?SHARE)\b/i.test(
    normalized,
  )
}

export function isNondeterministicQuery(sql: string): boolean {
  const normalized = stripCommentsAndLiterals(sql, true)
  return /\b(?:(?:random|random_normal|gen_random_uuid|uuidv4|uuidv7|now|clock_timestamp|statement_timestamp|transaction_timestamp|timeofday|nextval|currval|setval|txid_current|pg_current_xact_id|pg_advisory_lock|pg_advisory_xact_lock|pg_sleep|set_config)\s*\(|(?:current_timestamp|current_date|current_time|localtimestamp|localtime)\b)/i.test(
    normalized,
  )
}

function stripCommentsAndLiterals(
  sql: string,
  preserveIdentifiers = false,
): string {
  // Match comments and quoted tokens together so comment markers inside a
  // literal cannot hide SQL that follows it.
  return sql
    .replace(
      /--[^\r\n]*|\/\*[\s\S]*?\*\/|\$([a-z_][a-z_0-9]*|)\$[\s\S]*?\$\1\$|'(?:''|[^'])*'|"((?:""|[^"])*)"/gi,
      (_, _dollarTag: string | undefined, identifier: string | undefined) =>
        preserveIdentifiers && identifier !== undefined ? identifier : ' ',
    )
    .trim()
}
