import {
  WorkerResponseSchema,
  type DatabaseSchema,
  type DatabaseIndex,
  type QueryResult,
  type SqlParameter,
  type WorkerRequest,
  type WorkerResponse,
  type WorkspaceSnapshot,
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
  readOnly?: boolean
  preserveJson?: boolean
}

export type DatabaseEngineApi = {
  initialize(): Promise<void>
  execute(sql: string, options?: ExecuteQueryOptions): Promise<QueryResult>
  reset(): Promise<void>
  snapshot?(): Promise<WorkspaceSnapshot>
  restoreSnapshot?(blob: Blob): Promise<void>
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

export class DatabaseResetError extends DatabaseEngineError {}

export class QueryTimeoutError extends DatabaseResetError {
  constructor(timeoutMs: number) {
    super(`Query exceeded the ${timeoutMs} ms timeout.`)
    this.name = 'QueryTimeoutError'
  }
}

export class DatabaseEngine implements DatabaseEngineApi {
  private worker: WorkerLike | null = null
  private initialized = false
  private requiresReset = false
  private recoveryPromise: Promise<void> | null = null
  private readonly pending = new Map<string, PendingRequest>()
  private requestCounter = 0
  private initializationPromise: Promise<void> | null = null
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
    if (this.initializationPromise) return this.initializationPromise

    const initializationPromise = this.sendRequest({ type: 'init' }).then(
      () => {
        this.initialized = true
      },
    )
    this.initializationPromise = initializationPromise
    try {
      await initializationPromise
    } finally {
      if (this.initializationPromise === initializationPromise) {
        this.initializationPromise = null
      }
    }
  }

  async execute(
    sql: string,
    options: ExecuteQueryOptions = {},
  ): Promise<QueryResult> {
    await this.initialize()
    if (this.requiresReset) {
      throw new DatabaseResetError(
        'The database worker failed between requests. Reset or regenerate the database before continuing.',
      )
    }
    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs
    const maxRows = options.maxRows ?? this.defaultMaxRows
    const responsePromise = this.sendRequest(
      {
        type: 'query',
        sql,
        params: options.params,
        maxRows,
        readOnly: options.readOnly,
        preserveJson: options.preserveJson,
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

  async snapshot(): Promise<WorkspaceSnapshot> {
    await this.initialize()
    if (this.requiresReset)
      throw new DatabaseResetError(
        'Reset or regenerate the workspace database before taking a snapshot.',
      )
    const response = await this.sendRequest({ type: 'snapshot' }, 120_000)
    if (response.type !== 'snapshot-result') {
      throw new DatabaseEngineError(
        'The database worker returned an unexpected snapshot response.',
      )
    }
    return response.snapshot
  }

  async restoreSnapshot(blob: Blob): Promise<void> {
    if (this.initializationPromise) await this.initializationPromise
    this.requiresReset = true
    const response = await this.sendRequest(
      { type: 'restore-snapshot', blob },
      120_000,
    )
    if (response.type !== 'restore-snapshot-result') {
      throw new DatabaseEngineError(
        'The database worker returned an unexpected restore response.',
      )
    }
    this.initialized = true
    this.requiresReset = false
  }

  async reset(): Promise<void> {
    await this.initialize()
    const response = await this.sendRequest({ type: 'reset' })
    if (response.type !== 'reset-result') {
      throw new DatabaseEngineError(
        'The database worker returned an unexpected response.',
      )
    }
    this.requiresReset = false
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
    // Multiple abort listeners may cancel the same operation. Let the
    // replacement worker finish initializing without cancelling its init.
    if (this.recoveryPromise) return this.recoveryPromise

    const pendingIds =
      requestId === undefined
        ? [...this.pending.keys()]
        : this.pending.has(requestId)
          ? [requestId]
          : []

    for (const id of pendingIds) {
      const pending = this.pending.get(id)
      if (pending?.timeout) clearTimeout(pending.timeout)
      pending?.reject(new DatabaseEngineError('The query was cancelled.'))
      this.pending.delete(id)
    }

    if (pendingIds.length > 0) await this.recover()
  }

  dispose(): void {
    this.requiresReset = false
    this.terminateWorker()
    for (const pending of this.pending.values()) {
      if (pending.timeout) clearTimeout(pending.timeout)
      pending.reject(
        new DatabaseEngineError('The database engine was disposed.'),
      )
    }
    this.pending.clear()
    this.initializationPromise = null
  }

  private async sendRequest(
    request: WorkerRequestData,
    timeoutMs = 30_000,
  ): Promise<WorkerResponse> {
    const requestId = this.createRequestId()
    const worker = this.ensureWorker()
    let pendingRequest: PendingRequest | null = null
    const response = new Promise<WorkerResponse>((resolve, reject) => {
      pendingRequest = {
        resolve,
        reject,
        timeout: null,
      }
      this.pending.set(requestId, pendingRequest)

      if (timeoutMs !== undefined) {
        pendingRequest.timeout = setTimeout(() => {
          this.pending.delete(requestId)
          if (request.type === 'snapshot') {
            reject(
              new DatabaseEngineError(
                'Workspace snapshot timed out. The workspace has not been reset.',
              ),
            )
            return
          }
          reject(new QueryTimeoutError(timeoutMs))
          this.rejectAll(
            new DatabaseResetError(
              'The database worker was reset after a timeout.',
            ),
          )
          if (request.type === 'init') {
            this.terminateWorker()
          } else {
            void this.recover().catch(() => {
              // The next request can retry initialization.
            })
          }
        }, timeoutMs)
      }
    })

    try {
      worker.postMessage({ ...request, requestId })
    } catch (error) {
      if (pendingRequest?.timeout) clearTimeout(pendingRequest.timeout)
      this.pending.delete(requestId)
      pendingRequest?.reject(
        error instanceof Error
          ? error
          : new DatabaseEngineError('The database worker rejected a request.'),
      )
    }
    return response
  }

  private ensureWorker(): WorkerLike {
    if (this.worker) return this.worker

    const worker = this.workerFactory()
    worker.addEventListener('message', (event) => {
      if (this.worker === worker) this.handleMessage(event.data)
    })
    worker.addEventListener('error', (event) => {
      if (this.worker !== worker) return
      const error = new DatabaseResetError(
        event.message || 'The database worker failed.',
      )
      this.requiresReset ||= this.pending.size === 0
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
      this.requiresReset ||= this.pending.size === 0
      this.rejectAll(
        new DatabaseResetError(
          'The database worker returned an invalid response.',
        ),
      )
      void this.recover().catch((recoveryError: unknown) => {
        console.error(
          'Database recovery failed after invalid worker response.',
          recoveryError,
        )
      })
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
      this.rejectAll(new DatabaseResetError('The database worker was reset.'))
      this.initializationPromise = null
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
