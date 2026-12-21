import {
  WorkerResponseSchema,
  type DatabaseSchema,
  type DatabaseIndex,
  type QueryResult,
  type SqlParameter,
  type WorkerRequest,
  type WorkerResponse,
} from './protocol'

export type WorkerLike = {
  addEventListener(
    type: 'message',
    listener: (event: MessageEvent<unknown>) => void,
  ): void
  addEventListener(type: 'error', listener: (event: ErrorEvent) => void): void
  postMessage(message: WorkerRequest): void
  terminate(): void
}

export type WorkerFactory = () => WorkerLike

type PendingRequest = {
  resolve: (response: WorkerResponse) => void
  reject: (error: Error) => void
  timeout: ReturnType<typeof setTimeout> | null
}

type WorkerRequestData = WorkerRequest extends infer Request
  ? Request extends { requestId: string }
    ? Omit<Request, 'requestId'>
    : never
  : never

export type ExecuteQueryOptions = {
  params?: SqlParameter[]
  timeoutMs?: number
  maxRows?: number
}

export type DatabaseEngineApi = {
  initialize(): Promise<void>
  execute(sql: string, options?: ExecuteQueryOptions): Promise<QueryResult>
  reset(): Promise<void>
  introspect(): Promise<DatabaseSchema>
  introspectIndexes?(): Promise<DatabaseIndex[]>
  cancel(requestId?: string): Promise<void>
  dispose(): void
}

export class DatabaseEngineError extends Error {
  readonly code?: string
  readonly detail?: string
  readonly hint?: string
  readonly position?: string

  constructor(
    message: string,
    code?: string,
    detail?: string,
    hint?: string,
    position?: string,
  ) {
    super(message)
    this.name = 'DatabaseEngineError'
    this.code = code
    this.detail = detail
    this.hint = hint
    this.position = position
  }
}

export class QueryTimeoutError extends DatabaseEngineError {
  constructor(timeoutMs: number) {
    super(`Query exceeded the ${timeoutMs} ms timeout.`)
    this.name = 'QueryTimeoutError'
  }
}

export class DatabaseEngine implements DatabaseEngineApi {
  private worker: WorkerLike | null = null
  private initialized = false
  private recoveryPromise: Promise<void> | null = null
  private readonly pending = new Map<string, PendingRequest>()
  private requestCounter = 0
  private readonly workerFactory: WorkerFactory
  private readonly defaultTimeoutMs: number
  private readonly defaultMaxRows: number

  constructor(
    workerFactory: WorkerFactory = () =>
      new Worker(new URL('./database.worker.ts', import.meta.url), {
        type: 'module',
        name: 'query-bench-database',
      }),
    defaultTimeoutMs = 10_000,
    defaultMaxRows = 5_000,
  ) {
    this.workerFactory = workerFactory
    this.defaultTimeoutMs = defaultTimeoutMs
    this.defaultMaxRows = defaultMaxRows
  }

  async initialize(): Promise<void> {
    if (this.initialized) return
    await this.sendRequest({ type: 'init' })
    this.initialized = true
  }

  async execute(
    sql: string,
    options: ExecuteQueryOptions = {},
  ): Promise<QueryResult> {
    await this.initialize()
    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs
    const maxRows = options.maxRows ?? this.defaultMaxRows
    const responsePromise = this.sendRequest(
      {
        type: 'query',
        sql,
        params: options.params,
        maxRows,
      },
      timeoutMs,
    )

    const response = await responsePromise
    if (response.type !== 'query-result') {
      throw new DatabaseEngineError(
        'The database worker returned an unexpected response.',
      )
    }
    return response.result
  }

  async reset(): Promise<void> {
    await this.initialize()
    const response = await this.sendRequest({ type: 'reset' })
    if (response.type !== 'reset-result') {
      throw new DatabaseEngineError(
        'The database worker returned an unexpected response.',
      )
    }
  }

  async introspect(): Promise<DatabaseSchema> {
    await this.initialize()
    const response = await this.sendRequest({ type: 'introspect' })
    if (response.type !== 'introspection-result') {
      throw new DatabaseEngineError(
        'The database worker returned an unexpected response.',
      )
    }

    return response.schema
  }

  async introspectIndexes(): Promise<DatabaseIndex[]> {
    await this.initialize()
    const response = await this.sendRequest({ type: 'introspect-indexes' })
    if (response.type !== 'index-introspection-result') {
      throw new DatabaseEngineError(
        'The database worker returned an unexpected response.',
      )
    }
    return response.indexes
  }

  async cancel(requestId?: string): Promise<void> {
    const pendingIds =
      requestId === undefined
        ? [...this.pending.keys()]
        : this.pending.has(requestId)
          ? [requestId]
          : []

    for (const id of pendingIds) {
      this.pending
        .get(id)
        ?.reject(new DatabaseEngineError('The query was cancelled.'))
      this.pending.delete(id)
    }

    await this.recover()
  }

  dispose(): void {
    this.terminateWorker()
    for (const pending of this.pending.values()) {
      pending.reject(
        new DatabaseEngineError('The database engine was disposed.'),
      )
    }
    this.pending.clear()
  }

  private async sendRequest(
    request: WorkerRequestData,
    timeoutMs?: number,
  ): Promise<WorkerResponse> {
    const requestId = this.createRequestId()
    const worker = this.ensureWorker()
    const response = new Promise<WorkerResponse>((resolve, reject) => {
      const pendingRequest: PendingRequest = {
        resolve,
        reject,
        timeout: null,
      }
      this.pending.set(requestId, pendingRequest)

      if (timeoutMs !== undefined) {
        pendingRequest.timeout = setTimeout(() => {
          this.pending.delete(requestId)
          reject(new QueryTimeoutError(timeoutMs))
          void this.recover().catch((error: unknown) => {
            console.error('Database recovery failed after timeout.', error)
          })
        }, timeoutMs)
      }
    })

    worker.postMessage({ ...request, requestId })
    return response
  }

  private ensureWorker(): WorkerLike {
    if (this.worker) return this.worker

    const worker = this.workerFactory()
    worker.addEventListener('message', (event) => {
      this.handleMessage(event.data)
    })
    worker.addEventListener('error', (event) => {
      const error = new DatabaseEngineError(
        event.message || 'The database worker failed.',
      )
      this.rejectAll(error)
      void this.recover().catch((recoveryError: unknown) => {
        console.error(
          'Database recovery failed after worker error.',
          recoveryError,
        )
      })
    })
    this.worker = worker
    return worker
  }

  private handleMessage(data: unknown): void {
    const parsed = WorkerResponseSchema.safeParse(data)
    if (!parsed.success) {
      this.rejectAll(
        new DatabaseEngineError(
          'The database worker returned an invalid response.',
        ),
      )
      return
    }

    const pending = this.pending.get(parsed.data.requestId)
    if (!pending) return
    if (pending.timeout) clearTimeout(pending.timeout)
    this.pending.delete(parsed.data.requestId)

    if (parsed.data.type === 'error') {
      pending.reject(
        new DatabaseEngineError(
          parsed.data.error.message,
          parsed.data.error.code,
          parsed.data.error.detail,
          parsed.data.error.hint,
          parsed.data.error.position,
        ),
      )
      return
    }
    pending.resolve(parsed.data)
  }

  private rejectAll(error: Error): void {
    for (const pending of this.pending.values()) {
      if (pending.timeout) clearTimeout(pending.timeout)
      pending.reject(error)
    }
    this.pending.clear()
  }

  private async recover(): Promise<void> {
    if (this.recoveryPromise) return this.recoveryPromise

    this.recoveryPromise = (async () => {
      this.terminateWorker()
      await this.initialize()
    })().finally(() => {
      this.recoveryPromise = null
    })
    return this.recoveryPromise
  }

  private terminateWorker(): void {
    this.worker?.terminate()
    this.worker = null
    this.initialized = false
  }

  private createRequestId(): string {
    this.requestCounter += 1
    return `${Date.now()}-${this.requestCounter}`
  }
}
