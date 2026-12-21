import { describe, expect, it, vi } from 'vitest'
import type { DatabaseEngineApi } from '../sql-execution/database/database-engine'
import type {
  DatabaseSchema,
  QueryResult,
} from '../sql-execution/database/protocol'
import { DatasetCancelledError, DatasetService } from './dataset-service'
import type {
  DatasetWorkerFactory,
  DatasetWorkerLike,
} from './dataset-worker-client'
import type {
  DatasetWorkerRequest,
  DatasetWorkerResponse,
} from './dataset.protocol'
import { DatasetConfigSchema } from './types'

class HangingDatasetWorker implements DatasetWorkerLike {
  readonly posted: DatasetWorkerRequest[] = []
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

  postMessage(message: DatasetWorkerRequest): void {
    this.posted.push(message)
  }

  terminate(): void {}

  emit(response: DatasetWorkerResponse): void {
    const event = { data: response } as MessageEvent<unknown>
    for (const listener of this.listeners) listener(event)
  }
}

function createDatabase(): DatabaseEngineApi {
  const execute = vi.fn(async (): Promise<QueryResult> => ({
    rows: [],
    columns: [],
    truncated: false,
    durationMs: 1,
  }))
  return {
    initialize: vi.fn(async () => {}),
    execute,
    reset: vi.fn(async () => {}),
    introspect: vi.fn(async (): Promise<DatabaseSchema> => []),
    cancel: vi.fn(async () => {}),
    dispose: vi.fn(),
  }
}

describe('DatasetService', () => {
  it('cancels generation and terminates the dataset worker', async () => {
    const worker = new HangingDatasetWorker()
    const workerFactory: DatasetWorkerFactory = () => worker
    const database = createDatabase()
    const service = new DatasetService(database, { workerFactory })
    const controller = new AbortController()
    const config = DatasetConfigSchema.parse({
      template: 'e-commerce',
      recordCount: 1,
      seed: 42,
      distribution: 'uniform',
      skewStrength: 0,
      timestampStart: '2025-01-01T00:00:00.000Z',
      timestampEnd: '2025-12-31T00:00:00.000Z',
      cardinality: 10,
      batchSize: 50,
      allowLargeDataset: false,
    })

    const generation = service.generate(config, {
      signal: controller.signal,
    })
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1))
    controller.abort()

    await expect(generation).rejects.toBeInstanceOf(DatasetCancelledError)
    expect(database.cancel).toHaveBeenCalled()
  })
})
