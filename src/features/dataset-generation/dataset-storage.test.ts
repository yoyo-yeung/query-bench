import { beforeEach, describe, expect, it } from 'vitest'
import {
  deleteDatasetConfig,
  listDatasetConfigs,
  saveDatasetConfig,
  type SavedDatasetConfig,
} from './dataset-storage'
import { DatasetConfigSchema } from './types'

async function deleteDatabase(name: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('Database deletion blocked.'))
    request.onsuccess = () => resolve()
  })
}

describe('dataset configuration IndexedDB persistence', () => {
  beforeEach(async () => {
    await deleteDatabase('query-bench-datasets')
  })

  it('saves, restores and deletes a dataset configuration', async () => {
    const config = DatasetConfigSchema.parse({
      template: 'e-commerce',
      recordCount: 100,
      seed: 42,
      distribution: 'uniform',
      skewStrength: 0,
      timestampStart: '2025-01-01T00:00:00.000Z',
      timestampEnd: '2025-12-31T00:00:00.000Z',
      cardinality: 10,
      batchSize: 50,
      allowLargeDataset: false,
    })
    const saved: SavedDatasetConfig = {
      id: 'dataset-1',
      name: 'E-commerce seed 42',
      config,
      createdAt: '2025-01-01T00:00:00.000Z',
      updatedAt: '2025-01-01T00:00:00.000Z',
    }

    await saveDatasetConfig(saved)
    expect(await listDatasetConfigs()).toEqual([saved])

    await deleteDatasetConfig(saved.id)
    expect(await listDatasetConfigs()).toEqual([])
  })
})
