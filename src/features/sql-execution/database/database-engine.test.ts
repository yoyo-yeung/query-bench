import { describe, expect, it, vi } from 'vitest'
import {
  DatabaseEngine,
  DatabaseResetError,
  QueryTimeoutError,
  type WorkerLike,
} from './database-engine'
import type { WorkerRequest, WorkerResponse } from './protocol'

class FakeWorker implements WorkerLike {
  readonly posted: WorkerRequest[] = []
  terminated = false
  private readonly messageListeners: Array<
    (event: MessageEvent<unknown>) => void
  > = []
  private readonly errorListeners: Array<(event: ErrorEvent) => void> = []
  private readonly hangQueries: boolean

  constructor(hangQueries = false) {
    this.hangQueries = hangQueries
  }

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
      this.messageListeners.push(
        listener as (event: MessageEvent<unknown>) => void,
      )
    } else {
      this.errorListeners.push(listener as (event: ErrorEvent) => void)
    }
  }

  postMessage(message: WorkerRequest): void {
    this.posted.push(message)
    queueMicrotask(() => {
      if (message.type === 'query' && this.hangQueries) return
      this.emit(this.responseFor(message))
    })
  }

  terminate(): void {
    this.terminated = true
  }

  private responseFor(request: WorkerRequest): WorkerResponse {
    switch (request.type) {
      case 'init':
        return { type: 'ready', requestId: request.requestId }
      case 'snapshot':
      case 'restore-snapshot':
        throw new Error(
          'Snapshot requests are not configured for this fake worker.',
        )
      case 'reset':
        return { type: 'reset-result', requestId: request.requestId }
      case 'introspect':
        return {
          type: 'introspection-result',
          requestId: request.requestId,
          schema: [],
        }
      case 'introspect-indexes':
        return {
          type: 'index-introspection-result',
          requestId: request.requestId,
          indexes: [],
        }
      case 'query':
        return {
          type: 'query-result',
          requestId: request.requestId,
          result: {
            rows: [{ answer: 42 }],
            columns: [{ name: 'answer', dataTypeId: 23 }],
            command: 'SELECT',
            rowCount: 1,
            truncated: false,
            durationMs: 1,
          },
        }
    }
  }

  private emit(response: WorkerResponse): void {
    const event = { data: response } as MessageEvent<unknown>
    for (const listener of this.messageListeners) listener(event)
  }

  emitError(): void {
    const event = new ErrorEvent('error', { message: 'Worker failed' })
    for (const listener of this.errorListeners) listener(event)
  }

  emitRaw(data: unknown): void {
    const event = { data } as MessageEvent<unknown>
    for (const listener of this.messageListeners) listener(event)
  }
}

function createWorkerFactory(hangQueries = false) {
  const workers: FakeWorker[] = []
  return {
    workers,
    factory: () => {
      const worker = new FakeWorker(hangQueries)
      workers.push(worker)
      return worker
    },
  }
}

describe('DatabaseEngine', () => {
  it('communicates with the worker through typed requests', async () => {
    const { factory, workers } = createWorkerFactory()
    const engine = new DatabaseEngine(factory)

    await engine.initialize()
    const result = await engine.execute('SELECT 42 AS answer')

    expect(result.rows).toEqual([{ answer: 42 }])
    expect(workers[0].posted.map((request) => request.type)).toEqual([
      'init',
      'query',
    ])
    engine.dispose()
  })

  it('coalesces concurrent initialization requests', async () => {
    const { factory, workers } = createWorkerFactory()
    const engine = new DatabaseEngine(factory)

    await Promise.all([engine.initialize(), engine.initialize()])

    expect(
      workers[0].posted.filter((request) => request.type === 'init'),
    ).toHaveLength(1)
    engine.dispose()
  })

  it('recovers from invalid worker responses', async () => {
    const { factory, workers } = createWorkerFactory(true)
    const engine = new DatabaseEngine(factory)
    const execution = engine.execute('SELECT 42')

    await vi.waitFor(() =>
      expect(
        workers[0].posted.some((request) => request.type === 'query'),
      ).toBe(true),
    )
    workers[0].emitRaw({ invalid: true })

    await expect(execution).rejects.toThrow(/invalid response/)
    await vi.waitFor(() => expect(workers).toHaveLength(2))
    engine.dispose()
  })

  it.each(['invalid response', 'worker error'] as const)(
    'requires a fresh reset after an idle %s',
    async (failure) => {
      const { factory, workers } = createWorkerFactory()
      const engine = new DatabaseEngine(factory)
      await engine.execute('SELECT 42')
      if (failure === 'invalid response') workers[0].emitRaw({ invalid: true })
      else workers[0].emitError()
      await expect(engine.execute('SELECT 42')).rejects.toBeInstanceOf(
        DatabaseResetError,
      )
      expect(workers[1].posted.map((request) => request.type)).toEqual(['init'])
      await engine.reset()
      await expect(engine.execute('SELECT 42')).resolves.toMatchObject({
        rows: [{ answer: 42 }],
      })
      engine.dispose()
    },
  )

  it('cancels a query and recovers by replacing the worker', async () => {
    const { factory, workers } = createWorkerFactory(true)
    const engine = new DatabaseEngine(factory)
    const execution = engine.execute('HANG')

    await vi.waitFor(() =>
      expect(
        workers[0].posted.some((request) => request.type === 'query'),
      ).toBe(true),
    )
    await engine.cancel()

    await expect(execution).rejects.toThrow(/cancelled/)
    expect(workers[0].terminated).toBe(true)
    expect(workers).toHaveLength(2)
    engine.dispose()
  })

  it('coalesces repeated cancellation while the replacement initializes', async () => {
    const { factory, workers } = createWorkerFactory(true)
    const engine = new DatabaseEngine(factory)
    const execution = engine.execute('HANG')
    const rejected = expect(execution).rejects.toThrow(/cancelled/)
    await vi.waitFor(() =>
      expect(
        workers[0].posted.some((request) => request.type === 'query'),
      ).toBe(true),
    )
    await Promise.all([engine.cancel(), engine.cancel(), engine.cancel()])
    await rejected
    expect(workers).toHaveLength(2)
    await engine.initialize()
    expect(
      workers[1].posted.filter((request) => request.type === 'init'),
    ).toHaveLength(1)
    engine.dispose()
  })

  it('rejects every queued request when a timeout resets the worker', async () => {
    const { factory } = createWorkerFactory(true)
    const engine = new DatabaseEngine(factory)
    await engine.initialize()
    const first = engine.execute('HANG', { timeoutMs: 10 })
    const second = engine.execute('QUEUED', { timeoutMs: 1000 })
    const results = await Promise.allSettled([first, second])
    expect(results[0]).toMatchObject({
      status: 'rejected',
      reason: expect.any(QueryTimeoutError),
    })
    expect(results[1]).toMatchObject({
      status: 'rejected',
      reason: expect.objectContaining({
        message: expect.stringContaining('reset'),
      }),
    })
    engine.dispose()
  })

  it('times out a query and recovers by replacing the worker', async () => {
    const { factory, workers } = createWorkerFactory(true)
    const engine = new DatabaseEngine(factory)

    await expect(
      engine.execute('HANG', { timeoutMs: 10 }),
    ).rejects.toBeInstanceOf(QueryTimeoutError)

    await vi.waitFor(() => expect(workers).toHaveLength(2))
    expect(workers[0].terminated).toBe(true)
    engine.dispose()
  })
})
