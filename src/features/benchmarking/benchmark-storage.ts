import { z } from 'zod'
import {
  BenchmarkExperimentConfigSchema,
  BenchmarkRunSchema,
  type BenchmarkRun,
} from './types'

export const SavedBenchmarkExperimentSchema = z.object({
  id: z.string(),
  name: z.string(),
  config: BenchmarkExperimentConfigSchema,
  run: BenchmarkRunSchema,
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
})

export type SavedBenchmarkExperiment = z.infer<
  typeof SavedBenchmarkExperimentSchema
>

const DATABASE_NAME = 'query-bench-benchmark'
const STORE_NAME = 'experiments'

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: 'id' })
      }
    }
    request.onerror = () =>
      reject(new Error('Could not open benchmark experiment storage.'))
    request.onsuccess = () => resolve(request.result)
  })
}

export async function saveBenchmarkExperiment(
  experiment: SavedBenchmarkExperiment,
): Promise<void> {
  const parsed = SavedBenchmarkExperimentSchema.parse(experiment)
  const database = await openDatabase()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, 'readwrite')
      transaction.objectStore(STORE_NAME).put(parsed)
      transaction.oncomplete = () => resolve()
      transaction.onabort = transaction.onerror = () =>
        reject(new Error('Could not save benchmark experiment.'))
    })
  } finally {
    database.close()
  }
}

export async function listBenchmarkExperiments(): Promise<
  SavedBenchmarkExperiment[]
> {
  const database = await openDatabase()
  let values: unknown[]
  try {
    values = await new Promise<unknown[]>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, 'readonly')
      const request = transaction.objectStore(STORE_NAME).getAll()
      request.onerror = () =>
        reject(new Error('Could not read benchmark experiments.'))
      request.onsuccess = () => resolve(request.result)
    })
  } finally {
    database.close()
  }

  return values
    .map((value) => SavedBenchmarkExperimentSchema.safeParse(value))
    .filter((result) => result.success)
    .map((result) => result.data)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
}

export async function deleteBenchmarkExperiment(id: string): Promise<void> {
  const database = await openDatabase()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, 'readwrite')
      transaction.objectStore(STORE_NAME).delete(id)
      transaction.oncomplete = () => resolve()
      transaction.onabort = transaction.onerror = () =>
        reject(new Error('Could not delete benchmark experiment.'))
    })
  } finally {
    database.close()
  }
}

export function exportBenchmarkJson(run: BenchmarkRun): Blob {
  return new Blob(
    [
      JSON.stringify(
        run,
        (_, value: unknown) =>
          typeof value === 'bigint' ||
          (typeof value === 'number' && !Number.isFinite(value))
            ? String(value)
            : value,
        2,
      ),
    ],
    {
      type: 'application/json;charset=utf-8',
    },
  )
}

export function exportBenchmarkCsv(run: BenchmarkRun): Blob {
  const headers = [
    'variant',
    'iteration',
    'phase',
    'status',
    'started_at',
    'engine_duration_ms',
    'client_elapsed_ms',
    'row_count',
    'result_fingerprint',
    'error',
  ]
  const rows = run.rawMeasurements.map((measurement) =>
    [
      measurement.variant,
      measurement.iteration,
      measurement.phase,
      measurement.status,
      measurement.startedAt,
      measurement.engineDurationMs ?? '',
      measurement.clientElapsedMs ?? '',
      measurement.rowCount ?? '',
      measurement.resultFingerprint ?? '',
      measurement.error ?? '',
    ]
      .map(csvValue)
      .join(','),
  )
  return new Blob([[headers.join(','), ...rows].join('\n')], {
    type: 'text/csv;charset=utf-8',
  })
}

function csvValue(value: unknown): string {
  const text = value === null ? '' : String(value)
  if (/[",\r\n]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`
  }
  return text
}
