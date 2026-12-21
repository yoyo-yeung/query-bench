import {
  DatasetWorkerResponseSchema,
  type DatasetBatchRequest,
  type DatasetWorkerRequest,
  type DatasetWorkerResponse,
} from './dataset.protocol'

export type DatasetWorkerLike = {
  addEventListener(
    type: 'message',
    listener: (event: MessageEvent<unknown>) => void,
  ): void
  addEventListener(type: 'error', listener: (event: ErrorEvent) => void): void
  postMessage(message: DatasetWorkerRequest): void
  terminate(): void
}

export type DatasetWorkerFactory = () => DatasetWorkerLike

type PendingRequest = {
  resolve(response: DatasetWorkerResponse): void
  reject(error: Error): void
  timeout: ReturnType<typeof setTimeout>
}

export class DatasetGenerationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DatasetGenerationError'
  }
}

export class DatasetWorkerClient {
  private worker: DatasetWorkerLike | null = null
  private readonly pending = new Map<string, PendingRequest>()
  private requestCounter = 0
  private readonly workerFactory: DatasetWorkerFactory

  constructor(
    workerFactory: DatasetWorkerFactory = () =>
      new Worker(new URL('./dataset.worker.ts', import.meta.url), {
        type: 'module',
        name: 'query-bench-dataset',
      }),
  ) {
    this.workerFactory = workerFactory
  }

  async generateBatch(request: DatasetBatchRequest) {
    const requestId = `${Date.now()}-${(this.requestCounter += 1)}`
    const worker = this.ensureWorker()
    const response = new Promise<DatasetWorkerResponse>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.rejectAll(
          new DatasetGenerationError(
            'Dataset worker timed out. Try a smaller batch.',
          ),
        )
      }, 30_000)
      this.pending.set(requestId, { resolve, reject, timeout })
    })

    try {
      worker.postMessage({
        type: 'generate-batch',
        requestId,
        ...request,
      })
    } catch {
      this.rejectAll(
        new DatasetGenerationError(
          'The dataset worker could not receive the batch request.',
        ),
      )
    }

    const parsed = await response
    if (parsed.type === 'error') {
      throw new DatasetGenerationError(parsed.message)
    }
    if (
      parsed.batch.tableName !== request.tableName ||
      parsed.batch.offset !== request.offset ||
      parsed.batch.rows.length !== request.count
    ) {
      throw new DatasetGenerationError(
        'The dataset worker returned an incomplete or unexpected batch.',
      )
    }
    return parsed.batch
  }

  cancel(): void {
    this.rejectAll(new DatasetGenerationError('Dataset generation cancelled.'))
  }

  dispose(): void {
    this.cancel()
  }

  private ensureWorker(): DatasetWorkerLike {
    if (this.worker) return this.worker

    const worker = this.workerFactory()
    worker.addEventListener('message', (event) => {
      if (this.worker !== worker) return
      const parsed = DatasetWorkerResponseSchema.safeParse(event.data)
      if (!parsed.success) {
        this.rejectAll(
          new DatasetGenerationError(
            'The dataset worker returned an invalid response.',
          ),
        )
        return
      }
      const pending = this.pending.get(parsed.data.requestId)
      if (!pending) return
      clearTimeout(pending.timeout)
      this.pending.delete(parsed.data.requestId)
      pending.resolve(parsed.data)
    })
    worker.addEventListener('error', (event) => {
      if (this.worker !== worker) return
      this.rejectAll(
        new DatasetGenerationError(
          event.message || 'The dataset worker failed.',
        ),
      )
    })
    this.worker = worker
    return worker
  }

  private rejectAll(error: Error): void {
    this.terminate()
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timeout)
      pending.reject(error)
    }
    this.pending.clear()
  }

  private terminate(): void {
    this.worker?.terminate()
    this.worker = null
  }
}
