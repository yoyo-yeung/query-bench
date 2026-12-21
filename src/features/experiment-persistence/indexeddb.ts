import { z } from 'zod'

export const SavedExperimentSchema = z.object({
  id: z.string(),
  name: z.string(),
  sql: z.string(),
  history: z.array(
    z.object({
      sql: z.string(),
      durationMs: z.number().nonnegative(),
      executedAt: z.string(),
      succeeded: z.boolean(),
    }),
  ),
  createdAt: z.string(),
  updatedAt: z.string(),
})

export type SavedExperiment = z.infer<typeof SavedExperimentSchema>

const DATABASE_NAME = 'query-bench'
const STORE_NAME = 'experiments'

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1)

    request.onupgradeneeded = () => {
      const database = request.result
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: 'id' })
      }
    }
    request.onerror = () =>
      reject(new Error('Could not open QueryBench browser storage.'))
    request.onsuccess = () => resolve(request.result)
  })
}

export async function saveExperiment(
  experiment: SavedExperiment,
): Promise<void> {
  const parsed = SavedExperimentSchema.parse(experiment)
  const database = await openDatabase()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, 'readwrite')
      transaction.objectStore(STORE_NAME).put(parsed)
      transaction.oncomplete = () => resolve()
      transaction.onabort = transaction.onerror = () =>
        reject(new Error('Could not save the experiment in browser storage.'))
    })
  } finally {
    database.close()
  }
}

export async function listExperiments(): Promise<SavedExperiment[]> {
  const database = await openDatabase()
  let experiments: unknown[]
  try {
    experiments = await new Promise<unknown[]>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, 'readonly')
      const request = transaction.objectStore(STORE_NAME).getAll()
      request.onerror = () =>
        reject(new Error('Could not read saved experiments.'))
      request.onsuccess = () => resolve(request.result)
    })
  } finally {
    database.close()
  }

  return experiments
    .map((experiment) => SavedExperimentSchema.safeParse(experiment))
    .filter((result) => result.success)
    .map((result) => result.data)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
}

export async function deleteExperiment(id: string): Promise<void> {
  const database = await openDatabase()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, 'readwrite')
      transaction.objectStore(STORE_NAME).delete(id)
      transaction.oncomplete = () => resolve()
      transaction.onabort = transaction.onerror = () =>
        reject(new Error('Could not delete the saved experiment.'))
    })
  } finally {
    database.close()
  }
}
