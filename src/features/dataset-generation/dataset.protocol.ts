import { z } from 'zod'
import {
  DatasetConfigSchema,
  type DatasetConfig,
  type DatasetRow,
} from './types'

export const DatasetBatchSchema = z.object({
  tableName: z.string(),
  offset: z.number().int().nonnegative(),
  rows: z.array(z.record(z.string(), z.unknown())),
})

export type DatasetBatch = z.infer<typeof DatasetBatchSchema>

export const DatasetWorkerRequestSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('generate-batch'),
    requestId: z.string(),
    config: DatasetConfigSchema,
    tableName: z.string(),
    offset: z.number().int().nonnegative(),
    count: z.number().int().positive(),
  }),
])

export type DatasetWorkerRequest = z.infer<typeof DatasetWorkerRequestSchema>

export const DatasetWorkerResponseSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('batch-result'),
    requestId: z.string(),
    batch: DatasetBatchSchema,
  }),
  z.object({
    type: z.literal('error'),
    requestId: z.string(),
    message: z.string(),
  }),
])

export type DatasetWorkerResponse = z.infer<typeof DatasetWorkerResponseSchema>

export type DatasetBatchRequest = {
  config: DatasetConfig
  tableName: string
  offset: number
  count: number
}

export function parseDatasetBatchRows(batch: DatasetBatch): DatasetRow[] {
  return batch.rows
}
