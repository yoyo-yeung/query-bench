// @vitest-environment node

import { afterEach, describe, expect, it } from 'vitest'
import type { DatabaseEngineApi } from '../sql-execution/database/database-engine'
import { PGliteEngine } from '../sql-execution/database/pglite-engine'
import type {
  DatasetWorkerRequest,
  DatasetWorkerResponse,
} from './dataset.protocol'
import type {
  DatasetWorkerFactory,
  DatasetWorkerLike,
} from './dataset-worker-client'
import { DatasetService } from './dataset-service'
import { generateDatasetBatch } from './generation'
import { DatasetConfigSchema } from './types'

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

describe('DatasetService with PGlite', () => {
  const engines: PGliteEngine[] = []

  afterEach(async () => {
    await Promise.all(engines.splice(0).map((engine) => engine.close()))
  })

  it('loads a generated relational dataset into the real engine', async () => {
    const engine = new PGliteEngine()
    engines.push(engine)
    const database: DatabaseEngineApi = {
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
    }
    const workerFactory: DatasetWorkerFactory = () =>
      new SynchronousDatasetWorker()
    const service = new DatasetService(database, { workerFactory })
    const config = DatasetConfigSchema.parse({
      template: 'e-commerce',
      recordCount: 2,
      seed: 42,
      distribution: 'uniform',
      skewStrength: 0,
      timestampStart: '2025-01-01T00:00:00.000Z',
      timestampEnd: '2025-12-31T00:00:00.000Z',
      cardinality: 10,
      batchSize: 50,
      allowLargeDataset: false,
    })

    const result = await service.generate(config)
    const customerCount = await engine.execute(
      'SELECT count(*)::int AS count FROM customers',
      undefined,
      1,
    )
    const orderItemCount = await engine.execute(
      'SELECT count(*)::int AS count FROM order_items',
      undefined,
      1,
    )

    expect(result.rowCounts).toEqual({
      customers: 2,
      products: 10,
      orders: 6,
      order_items: 18,
    })
    expect(customerCount.rows).toEqual([{ count: 2 }])
    expect(orderItemCount.rows).toEqual([{ count: 18 }])
  })
})
