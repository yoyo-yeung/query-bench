// @vitest-environment node

import { afterEach, describe, expect, it } from 'vitest'
import { DatasetService } from '../dataset-generation/dataset-service'
import { createDefaultCorrectnessConfig } from '../correctness/types'
import { calculateDatasetFingerprint } from '../dataset-generation/generation'
import { generateDatasetBatch } from '../dataset-generation/generation'
import type {
  DatasetWorkerRequest,
  DatasetWorkerResponse,
} from '../dataset-generation/dataset.protocol'
import type {
  DatasetWorkerFactory,
  DatasetWorkerLike,
} from '../dataset-generation/dataset-worker-client'
import type { DatabaseEngineApi } from '../sql-execution/database/database-engine'
import { PGliteEngine } from '../sql-execution/database/pglite-engine'
import { BenchmarkService } from './benchmark-service'
import {
  BENCHMARK_METHODOLOGY_VERSION,
  PGLITE_ENGINE_VERSION,
  BenchmarkExperimentConfigSchema,
} from './types'

class SynchronousDatasetWorker implements DatasetWorkerLike {
  private readonly listeners: Array<(event: MessageEvent<unknown>) => void> = []

  addEventListener(
    type: 'message',
    listener: (event: MessageEvent<unknown>) => void,
  ): void
  addEventListener(type: 'error', listener: (event: ErrorEvent) => void): void
  addEventListener(
    type: 'message' | 'error',
    listener:
      ((event: MessageEvent<unknown>) => void) | ((event: ErrorEvent) => void),
  ): void {
    if (type === 'message') {
      this.listeners.push(listener as (event: MessageEvent<unknown>) => void)
    }
  }

  postMessage(request: DatasetWorkerRequest): void {
    const response: DatasetWorkerResponse = {
      type: 'batch-result',
      requestId: request.requestId,
      batch: {
        tableName: request.tableName,
        offset: request.offset,
        rows: generateDatasetBatch(
          request.config,
          request.tableName,
          request.offset,
          request.count,
        ),
      },
    }
    const event = { data: response } as MessageEvent<unknown>
    for (const listener of this.listeners) listener(event)
  }

  terminate(): void {}
}

describe('BenchmarkService with PGlite', () => {
  const engines: PGliteEngine[] = []

  afterEach(async () => {
    await Promise.all(engines.splice(0).map((engine) => engine.close()))
  })

  it('runs real baseline and candidate queries with isolated state', async () => {
    const baselineEngine = new PGliteEngine()
    const candidateEngine = new PGliteEngine()
    engines.push(baselineEngine, candidateEngine)
    const createDatabase = (engine: PGliteEngine): DatabaseEngineApi => ({
      initialize: () => engine.initialize(),
      execute: (sql, options) =>
        engine.execute(
          sql,
          options?.params,
          options?.maxRows ?? 5_000,
          options?.readOnly,
          options?.preserveJson,
        ),
      reset: () => engine.reset(),
      introspect: () => engine.introspect(),
      cancel: async () => {},
      dispose: () => {
        void engine.close()
      },
    })
    const baselineDatabase = createDatabase(baselineEngine)
    const candidateDatabase = createDatabase(candidateEngine)
    const workerFactory: DatasetWorkerFactory = () =>
      new SynchronousDatasetWorker()
    const service = new BenchmarkService({
      baselineDatabase,
      candidateDatabase,
      baselineDatasetService: new DatasetService(baselineDatabase, {
        workerFactory,
      }),
      candidateDatasetService: new DatasetService(candidateDatabase, {
        workerFactory,
      }),
    })
    const datasetConfig = {
      template: 'e-commerce' as const,
      recordCount: 2,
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
      name: 'PGlite integration',
      description: 'Real PGlite query comparison',
      datasetConfig,
      datasetFingerprint: calculateDatasetFingerprint(datasetConfig),
      baselineSql:
        "SELECT id FROM products WHERE category = 'Hardware' ORDER BY id",
      candidateSql:
        "SELECT id FROM products WHERE category = 'Hardware' ORDER BY id",
      baselineSetupSql: '',
      candidateSetupSql:
        'CREATE INDEX idx_products_category ON products(category)',
      warmupIterations: 1,
      measuredIterations: 3,
      databaseEngineVersion: `PGlite ${PGLITE_ENGINE_VERSION}`,
      executionLimits: {
        queryTimeoutMs: 30_000,
        maxRows: 5_000,
      },
      methodologyVersion: BENCHMARK_METHODOLOGY_VERSION,
      alternateExecutionOrder: true,
      correctnessConfig: {
        ...createDefaultCorrectnessConfig(datasetConfig),
        testCases: [createDefaultCorrectnessConfig(datasetConfig).testCases[0]],
      },
    })

    const run = await service.run(config)

    expect(
      run.rawMeasurements.filter((m) => m.phase === 'measured'),
    ).toHaveLength(6)
    expect(run.summary.baseline.validCount).toBe(3)
    expect(run.summary.candidate.validCount).toBe(3)
    expect(run.summary.resultMismatchCount).toBe(0)
    expect(run.failures).toHaveLength(0)
    expect(run.correctness.status).toBe('passed')
  })
})
