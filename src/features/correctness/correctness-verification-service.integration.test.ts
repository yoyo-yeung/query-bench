// @vitest-environment node

import { afterEach, describe, expect, it } from 'vitest'
import { DatasetService } from '../dataset-generation/dataset-service'
import type {
  DatasetWorkerFactory,
  DatasetWorkerLike,
} from '../dataset-generation/dataset-worker-client'
import type {
  DatasetWorkerRequest,
  DatasetWorkerResponse,
} from '../dataset-generation/dataset.protocol'
import { generateDatasetBatch } from '../dataset-generation/generation'
import type { DatabaseEngineApi } from '../sql-execution/database/database-engine'
import { PGliteEngine } from '../sql-execution/database/pglite-engine'
import { CorrectnessVerificationService } from './correctness-verification-service'
import {
  CorrectnessConfigSchema,
  createDefaultCorrectnessConfig,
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

describe('CorrectnessVerificationService with PGlite', () => {
  const engines: PGliteEngine[] = []

  afterEach(async () => {
    await Promise.all(engines.splice(0).map((engine) => engine.close()))
  })

  it('compares equivalent queries across all eight default scenarios', async () => {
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
    const baselineDatasetService = new DatasetService(baselineDatabase, {
      workerFactory,
    })
    const candidateDatasetService = new DatasetService(candidateDatabase, {
      workerFactory,
    })
    const service = new CorrectnessVerificationService({
      baselineDatabase,
      candidateDatabase,
      baselineDatasetService,
      candidateDatasetService,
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
    const defaults = createDefaultCorrectnessConfig(datasetConfig)
    const config = CorrectnessConfigSchema.parse({
      ...defaults,
      testCases: defaults.testCases,
    })

    const report = await service.verify(
      config,
      'SELECT id, name FROM products ORDER BY id',
      'SELECT id, name FROM products ORDER BY id',
      '',
      'CREATE INDEX idx_products_id ON products(id)',
    )

    expect(report.status).toBe('passed')
    expect(report.passedCount).toBe(8)
    expect(report.testCases[0].comparison?.status).toBe('equivalent')
    expect(report.testCases[1].comparison?.status).toBe('equivalent')
    expect(report.testCases[2].comparison?.status).toBe('equivalent')
  }, 90_000)
})
