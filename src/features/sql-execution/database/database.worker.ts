import { PGliteEngine } from './pglite-engine'
import { WorkerRequestSchema, type WorkerResponse } from './protocol'

type WorkerScope = {
  onmessage: ((event: MessageEvent<unknown>) => void) | null
  postMessage(message: WorkerResponse): void
}

const workerScope = globalThis as unknown as WorkerScope
const engine = new PGliteEngine()
let queue = Promise.resolve()

function getError(
  error: unknown,
): Extract<WorkerResponse, { type: 'error' }>['error'] {
  if (error instanceof Error) {
    const databaseError = error as Error & {
      code?: string
      detail?: string
      hint?: string
      position?: string
    }
    return {
      name: error.name,
      message: error.message,
      code: databaseError.code,
      detail: databaseError.detail,
      hint: databaseError.hint,
      position: databaseError.position,
    }
  }

  return {
    name: 'UnknownError',
    message: 'The database worker encountered an unknown error.',
  }
}

workerScope.onmessage = (event) => {
  const parsed = WorkerRequestSchema.safeParse(event.data)
  if (!parsed.success) {
    workerScope.postMessage({
      type: 'error',
      requestId:
        typeof event.data === 'object' &&
        event.data !== null &&
        'requestId' in event.data &&
        typeof event.data.requestId === 'string'
          ? event.data.requestId
          : 'invalid-request',
      error: {
        name: 'ProtocolError',
        message: 'The database worker received an invalid request.',
      },
    })
    return
  }

  const request = parsed.data
  queue = queue.then(async () => {
    try {
      switch (request.type) {
        case 'init':
          await engine.initialize()
          workerScope.postMessage({
            type: 'ready',
            requestId: request.requestId,
          })
          break
        case 'query':
          workerScope.postMessage({
            type: 'query-result',
            requestId: request.requestId,
            result: await engine.execute(
              request.sql,
              request.params,
              request.maxRows,
              request.readOnly,
              request.preserveJson,
            ),
          })
          break
        case 'snapshot':
          workerScope.postMessage({
            type: 'snapshot-result',
            requestId: request.requestId,
            snapshot: await engine.snapshot(),
          })
          break
        case 'restore-snapshot':
          await engine.restoreSnapshot(request.blob)
          workerScope.postMessage({
            type: 'restore-snapshot-result',
            requestId: request.requestId,
          })
          break
        case 'reset':
          await engine.reset()
          workerScope.postMessage({
            type: 'reset-result',
            requestId: request.requestId,
          })
          break
        case 'introspect':
          workerScope.postMessage({
            type: 'introspection-result',
            requestId: request.requestId,
            schema: await engine.introspect(),
          })
          break
        case 'introspect-indexes':
          workerScope.postMessage({
            type: 'index-introspection-result',
            requestId: request.requestId,
            indexes: await engine.introspectIndexes(),
          })
          break
      }
    } catch (error) {
      workerScope.postMessage({
        type: 'error',
        requestId: request.requestId,
        error: getError(error),
      })
    }
  })
}
