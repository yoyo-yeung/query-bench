import { beforeEach, describe, expect, it } from 'vitest'
import { ResultComparisonService } from '../correctness/result-comparison'
import { createDefaultCorrectnessConfig } from '../correctness/types'
import { calculateDatasetFingerprint } from '../dataset-generation/generation'
import {
  deleteBenchmarkExperiment,
  exportBenchmarkJson,
  listBenchmarkExperiments,
  saveBenchmarkExperiment,
  type SavedBenchmarkExperiment,
} from './benchmark-storage'
import { BenchmarkExperimentConfigSchema, BenchmarkRunSchema } from './types'

async function deleteDatabase(name: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('Database deletion blocked.'))
    request.onsuccess = () => resolve()
  })
}

describe('benchmark IndexedDB persistence', () => {
  beforeEach(async () => {
    await deleteDatabase('query-bench-benchmark')
  })

  it('saves, restores, exports and deletes a benchmark run', async () => {
    const datasetConfig = {
      template: 'e-commerce' as const,
      recordCount: 10,
      seed: 42,
      distribution: 'uniform' as const,
      skewStrength: 0,
      timestampStart: '2025-01-01T00:00:00.000Z',
      timestampEnd: '2025-12-31T00:00:00.000Z',
      cardinality: 10,
      batchSize: 50,
      allowLargeDataset: false,
    }
    const config = BenchmarkExperimentConfigSchema.parse({
      name: 'Stored benchmark',
      description: 'Storage restoration test',
      datasetConfig,
      datasetFingerprint: calculateDatasetFingerprint(datasetConfig),
      baselineSql: 'SELECT 1',
      candidateSql: 'SELECT 1',
      baselineSetupSql: '',
      candidateSetupSql: '',
      warmupIterations: 0,
      measuredIterations: 1,
      databaseEngineVersion: 'PGlite test',
      executionLimits: {
        queryTimeoutMs: 10_000,
        maxRows: 100,
      },
      methodologyVersion: 1,
      alternateExecutionOrder: true,
      planCollection: {
        mode: 'estimated',
        analyzeApproved: false,
        allowDestructiveAnalyze: false,
      },
      correctnessConfig: {
        enabled: false,
        comparison: {
          mode: 'multiset',
          floatingTolerance: 0,
        },
        testCases: [],
      },
    })
    const run = BenchmarkRunSchema.parse({
      id: 'benchmark-1',
      config,
      startedAt: '2025-01-01T00:00:00.000Z',
      completedAt: '2025-01-01T00:00:01.000Z',
      rawMeasurements: [],
      failures: [],
      summary: {
        baseline: {
          sampleCount: 0,
          validCount: 0,
          failureCount: 0,
          minimumMs: null,
          maximumMs: null,
          meanMs: null,
          medianMs: null,
          standardDeviationMs: null,
          p95Ms: null,
        },
        candidate: {
          sampleCount: 0,
          validCount: 0,
          failureCount: 0,
          minimumMs: null,
          maximumMs: null,
          meanMs: null,
          medianMs: null,
          standardDeviationMs: null,
          p95Ms: null,
        },
        speedupRatio: null,
        percentageChange: null,
        resultMismatchCount: 0,
        baselinePreparation: {
          datasetDurationMs: 0,
          setupDurationMs: 0,
          setupStatus: 'success',
        },
        candidatePreparation: {
          datasetDurationMs: 0,
          setupDurationMs: 0,
          setupStatus: 'success',
        },
        candidateVerifiedImprovement: false,
      },
      plans: {
        baseline: null,
        candidate: null,
      },
      correctness: {
        status: 'not-configured',
        configuredTestCount: 0,
        passedCount: 0,
        failedCount: 0,
        inconclusiveCount: 0,
        unsupportedCount: 0,
        testCases: [],
        completedAt: '2025-01-01T00:00:01.000Z',
        limitation: 'Not configured.',
      },
      environment: {
        browser: 'test',
        userAgent: 'test',
        hardwareConcurrency: null,
      },
    })
    const saved: SavedBenchmarkExperiment = {
      id: run.id,
      name: config.name,
      config,
      run,
      createdAt: '2025-01-01T00:00:00.000Z',
      updatedAt: '2025-01-01T00:00:00.000Z',
    }

    await saveBenchmarkExperiment(saved)
    expect(await listBenchmarkExperiments()).toEqual([saved])

    const columns = [
      { name: 'value', dataTypeId: 701 },
      { name: 'count', dataTypeId: 20 },
    ]
    const baseline = {
      columns,
      rows: [{ value: Infinity, count: 9007199254740993n }],
      durationMs: 1,
      truncated: false,
    }
    const comparison = new ResultComparisonService().compare(
      baseline,
      { ...baseline, rows: [{ value: null, count: 9007199254740992n }] },
      { mode: 'ordered', floatingTolerance: 0 },
    )
    const exported = exportBenchmarkJson({
      ...run,
      correctness: {
        ...run.correctness,
        status: 'failed',
        configuredTestCount: 1,
        failedCount: 1,
        testCases: [
          {
            testCase: createDefaultCorrectnessConfig(config.datasetConfig)
              .testCases[0],
            status: 'different',
            comparison,
            executedAt: run.completedAt,
          },
        ],
      },
    })
    const json = BenchmarkRunSchema.parse(JSON.parse(await exported.text()))
    expect(
      json.correctness.testCases[0].comparison?.differingRows[0],
    ).toMatchObject({
      baselineRow: { value: 'Infinity', count: '9007199254740993' },
      candidateRow: { value: null, count: '9007199254740992' },
    })

    await deleteBenchmarkExperiment(saved.id)
    expect(await listBenchmarkExperiments()).toEqual([])
  })
})
