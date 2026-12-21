import { z } from 'zod'
import { DatasetConfigSchema, type DatasetConfig } from './types'

export const SavedDatasetConfigSchema = z.object({
  id: z.string(),
  name: z.string(),
  config: DatasetConfigSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
})

export type SavedDatasetConfig = z.infer<typeof SavedDatasetConfigSchema>

const DATABASE_NAME = 'query-bench-datasets'
const STORE_NAME = 'dataset-configs'

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: 'id' })
      }
    }
    request.onerror = () =>
      reject(new Error('Could not open dataset configuration storage.'))
    request.onsuccess = () => resolve(request.result)
  })
}

export async function saveDatasetConfig(
  input: SavedDatasetConfig,
): Promise<void> {
  const config = SavedDatasetConfigSchema.parse(input)
  const database = await openDatabase()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, 'readwrite')
      transaction.objectStore(STORE_NAME).put(config)
      transaction.oncomplete = () => resolve()
      transaction.onabort = transaction.onerror = () =>
        reject(new Error('Could not save the dataset configuration.'))
    })
  } finally {
    database.close()
  }
}

export async function listDatasetConfigs(): Promise<SavedDatasetConfig[]> {
  const database = await openDatabase()
  let values: unknown[]
  try {
    values = await new Promise<unknown[]>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, 'readonly')
      const request = transaction.objectStore(STORE_NAME).getAll()
      request.onerror = () =>
        reject(new Error('Could not read dataset configurations.'))
      request.onsuccess = () => resolve(request.result)
    })
  } finally {
    database.close()
  }

  return values
    .map((value) => SavedDatasetConfigSchema.safeParse(value))
    .filter((result) => result.success)
    .map((result) => result.data)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
}

export async function deleteDatasetConfig(id: string): Promise<void> {
  const database = await openDatabase()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, 'readwrite')
      transaction.objectStore(STORE_NAME).delete(id)
      transaction.oncomplete = () => resolve()
      transaction.onabort = transaction.onerror = () =>
        reject(new Error('Could not delete the dataset configuration.'))
    })
  } finally {
    database.close()
  }
}

export function createDatasetConfigName(config: DatasetConfig): string {
  return `${config.template} · ${config.recordCount} records · seed ${config.seed}`
}
