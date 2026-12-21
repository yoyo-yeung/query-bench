import {
  DatasetWorkerRequestSchema,
  type DatasetWorkerResponse,
} from './dataset.protocol'
import { generateDatasetBatch } from './generation'

type WorkerScope = {
  onmessage: ((event: MessageEvent<unknown>) => void) | null
  postMessage(message: DatasetWorkerResponse): void
}

const workerScope = globalThis as unknown as WorkerScope

workerScope.onmessage = (event) => {
  const parsed = DatasetWorkerRequestSchema.safeParse(event.data)
  if (!parsed.success) {
    const requestId =
      typeof event.data === 'object' &&
      event.data !== null &&
      'requestId' in event.data &&
      typeof event.data.requestId === 'string'
        ? event.data.requestId
        : 'invalid-request'
    workerScope.postMessage({
      type: 'error',
      requestId,
      message: 'The dataset worker received an invalid request.',
    })
    return
  }

  const request = parsed.data
  try {
    const rows = generateDatasetBatch(
      request.config,
      request.tableName,
      request.offset,
      request.count,
    )
    workerScope.postMessage({
      type: 'batch-result',
      requestId: request.requestId,
      batch: {
        tableName: request.tableName,
        offset: request.offset,
        rows,
      },
    })
  } catch (error) {
    workerScope.postMessage({
      type: 'error',
      requestId: request.requestId,
      message:
        error instanceof Error
          ? error.message
          : 'Dataset generation failed unexpectedly.',
    })
  }
}
