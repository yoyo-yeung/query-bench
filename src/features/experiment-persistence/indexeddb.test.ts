import { beforeEach, describe, expect, it } from 'vitest'
import {
  deleteExperiment,
  listExperiments,
  saveExperiment,
  type SavedExperiment,
} from './indexeddb'

async function deleteDatabase(name: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('Database deletion blocked.'))
    request.onsuccess = () => resolve()
  })
}

describe('experiment IndexedDB persistence', () => {
  beforeEach(async () => {
    await deleteDatabase('query-bench')
  })

  it('saves, restores and deletes an experiment', async () => {
    const experiment: SavedExperiment = {
      id: 'experiment-1',
      name: 'Experiment 1',
      sql: 'SELECT 1',
      history: [
        {
          sql: 'SELECT 1',
          durationMs: 1,
          executedAt: '2025-01-01T00:00:00.000Z',
          succeeded: true,
        },
      ],
      createdAt: '2025-01-01T00:00:00.000Z',
      updatedAt: '2025-01-01T00:00:00.000Z',
    }

    await saveExperiment(experiment)
    expect(await listExperiments()).toEqual([experiment])

    await deleteExperiment(experiment.id)
    expect(await listExperiments()).toEqual([])
  })
})
