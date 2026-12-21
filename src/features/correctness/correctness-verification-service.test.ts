import { describe, expect, it, vi } from 'vitest'
import { DatasetService } from '../dataset-generation/dataset-service'
import type { DatabaseEngineApi } from '../sql-execution/database/database-engine'
import type {
  DatabaseSchema,
  QueryResult,
} from '../sql-execution/database/protocol'
import {
  CorrectnessVerificationService,
  isNondeterministicQuery,
  isSupportedReadOnlyQuery,
} from './correctness-verification-service'
import {
  CorrectnessConfigSchema,
  createDefaultCorrectnessConfig,
  type CorrectnessConfig,
} from './types'

function database(execute: DatabaseEngineApi['execute']): DatabaseEngineApi {
  return {
    initialize: vi.fn(async () => {}),
    execute,
    reset: vi.fn(async () => {}),
    introspect: vi.fn(async (): Promise<DatabaseSchema> => []),
    cancel: vi.fn(async () => {}),
    dispose: vi.fn(),
  }
}

function config(): CorrectnessConfig {
  return CorrectnessConfigSchema.parse(
    createDefaultCorrectnessConfig({
      template: 'e-commerce',
      recordCount: 10,
      seed: 42,
      distribution: 'uniform',
      skewStrength: 0,
      timestampStart: '2025-01-01T00:00:00.000Z',
      timestampEnd: '2025-12-31T00:00:00.000Z',
      cardinality: 10,
      batchSize: 50,
      allowLargeDataset: false,
    }),
  )
}

describe('CorrectnessVerificationService', () => {
  it('creates all supported controlled dataset scenarios', () => {
    const cases = config().testCases
    expect(cases.map((testCase) => testCase.scenario)).toEqual([
      'original',
      'empty',
      'small',
      'duplicates',
      'seed-variation',
      'skewed',
      'seed-variation',
      'seed-variation',
    ])
    expect(
      cases.every(
        (testCase) => testCase.datasetConfig.template === 'e-commerce',
      ),
    ).toBe(true)
    expect(cases[6].datasetConfig.seed).not.toBe(cases[7].datasetConfig.seed)
  })

  it('recognizes supported read-only and nondeterministic queries', () => {
    expect(isSupportedReadOnlyQuery('SELECT * FROM products')).toBe(true)
    expect(
      isSupportedReadOnlyQuery('WITH x AS (SELECT 1) SELECT * FROM x'),
    ).toBe(true)
    expect(isSupportedReadOnlyQuery('DELETE FROM products')).toBe(false)
    expect(isNondeterministicQuery('SELECT random()')).toBe(true)
    expect(isNondeterministicQuery('SELECT pg_catalog."random"()')).toBe(true)
    expect(isNondeterministicQuery('SELECT now()')).toBe(true)
    expect(isNondeterministicQuery('SELECT current_timestamp')).toBe(true)
    expect(isNondeterministicQuery("SELECT '--', random()")).toBe(true)
    expect(isNondeterministicQuery("SELECT '/*', now(), '*/'")).toBe(true)
    expect(isNondeterministicQuery('SELECT localtimestamp')).toBe(true)
    expect(isNondeterministicQuery('SELECT random_value FROM items')).toBe(
      false,
    )
    expect(isNondeterministicQuery('SELECT $$random()$$')).toBe(false)
  })

  it('reports unsupported nondeterministic queries', async () => {
    const baselineDatabase = database(
      vi.fn(async (): Promise<QueryResult> => ({
        rows: [],
        columns: [],
        truncated: false,
        durationMs: 1,
      })),
    )
    const candidateDatabase = database(
      vi.fn(async (): Promise<QueryResult> => ({
        rows: [],
        columns: [],
        truncated: false,
        durationMs: 1,
      })),
    )
    const service = new CorrectnessVerificationService({
      baselineDatabase,
      candidateDatabase,
      baselineDatasetService: new DatasetService(baselineDatabase),
      candidateDatasetService: new DatasetService(candidateDatabase),
    })

    const report = await service.verify(
      config(),
      'SELECT random()',
      'SELECT random()',
      '',
      '',
    )

    expect(report.status).toBe('unsupported')
    expect(report.unsupportedCount).toBe(config().testCases.length)
  })

  it('records query failures without excluding the test case', async () => {
    const baselineDatabase = database(
      vi.fn(async (): Promise<QueryResult> => {
        throw new Error('baseline query failed')
      }),
    )
    const candidateDatabase = database(
      vi.fn(async (): Promise<QueryResult> => ({
        rows: [],
        columns: [],
        truncated: false,
        durationMs: 1,
      })),
    )
    const baselineDatasetService = new DatasetService(baselineDatabase)
    const candidateDatasetService = new DatasetService(candidateDatabase)
    vi.spyOn(baselineDatasetService, 'generate').mockResolvedValue({
      config: config().testCases[0].datasetConfig,
      fingerprint: config().testCases[0].datasetFingerprint,
      rowCounts: {},
      durationMs: 1,
    })
    vi.spyOn(candidateDatasetService, 'generate').mockResolvedValue({
      config: config().testCases[0].datasetConfig,
      fingerprint: config().testCases[0].datasetFingerprint,
      rowCounts: {},
      durationMs: 1,
    })
    const service = new CorrectnessVerificationService({
      baselineDatabase,
      candidateDatabase,
      baselineDatasetService,
      candidateDatasetService,
    })
    const singleCase = {
      ...config(),
      testCases: [config().testCases[0]],
    }

    const report = await service.verify(
      singleCase,
      'SELECT * FROM products',
      'SELECT * FROM products',
      '',
      '',
    )

    expect(report.status).toBe('failed')
    expect(report.testCases[0].status).toBe('query-failure')
    expect(report.testCases[0].reason).toContain('baseline query failed')
  })
})
