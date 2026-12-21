import { z } from 'zod'

export const DatasetTemplateSchema = z.enum([
  'e-commerce',
  'inventory',
  'event-analytics',
])

export type DatasetTemplate = z.infer<typeof DatasetTemplateSchema>

export const DatasetDistributionSchema = z.enum(['uniform', 'skewed'])

export const DatasetConfigSchema = z
  .object({
    template: DatasetTemplateSchema,
    recordCount: z.number().int().min(1).max(100_000),
    seed: z.number().int().min(0).max(4_294_967_295),
    distribution: DatasetDistributionSchema,
    skewStrength: z.number().min(0).max(1),
    timestampStart: z.string().datetime(),
    timestampEnd: z.string().datetime(),
    cardinality: z.number().int().min(1).max(1_000),
    batchSize: z.number().int().min(50).max(1_000),
    allowLargeDataset: z.boolean(),
  })
  .refine(
    (config) =>
      Date.parse(config.timestampEnd) > Date.parse(config.timestampStart),
    {
      message: 'The timestamp end must be after the timestamp start.',
      path: ['timestampEnd'],
    },
  )
  .refine(
    (config) => config.recordCount <= 10_000 || config.allowLargeDataset,
    {
      message:
        'Large datasets require explicit confirmation with allowLargeDataset.',
      path: ['allowLargeDataset'],
    },
  )
  .refine(
    (config) => config.distribution === 'skewed' || config.skewStrength === 0,
    {
      message:
        'skewStrength must be 0 when the uniform distribution is selected.',
      path: ['skewStrength'],
    },
  )

export type DatasetConfig = z.infer<typeof DatasetConfigSchema>

export const DatasetColumnSchema = z.object({
  name: z.string(),
  type: z.string(),
  nullable: z.boolean(),
  primaryKey: z.boolean().optional(),
  foreignKey: z
    .object({
      table: z.string(),
      column: z.string(),
    })
    .optional(),
})

export type DatasetColumn = z.infer<typeof DatasetColumnSchema>

export const DatasetTableSchema = z.object({
  name: z.string(),
  columns: z.array(DatasetColumnSchema),
  rowCountRule: z.enum(['record-count', 'scaled']),
  scale: z.number().positive().optional(),
  minimumRows: z.number().int().positive().optional(),
})

export type DatasetTable = z.infer<typeof DatasetTableSchema>

export const DatasetTemplateDefinitionSchema = z.object({
  id: DatasetTemplateSchema,
  name: z.string(),
  description: z.string(),
  version: z.number().int().positive(),
  tables: z.array(DatasetTableSchema),
  benchmarkScenarios: z.array(z.string()),
  schemaSql: z.array(z.string()),
})

export type DatasetTemplateDefinition = z.infer<
  typeof DatasetTemplateDefinitionSchema
>

export type DatasetRow = Record<string, unknown>

export const DatasetRowSchema = z.record(z.string(), z.unknown())

export type DatasetRowCounts = Record<string, number>

export type DatasetProgress = {
  phase: 'schema' | 'generating' | 'loading'
  tableName?: string
  generatedRows: number
  totalRows: number
  percent: number
}

export type DatasetGenerationResult = {
  config: DatasetConfig
  fingerprint: string
  rowCounts: DatasetRowCounts
  durationMs: number
}

export const DatasetExportSchema = z.object({
  version: z.literal(1),
  fingerprint: z.string(),
  config: DatasetConfigSchema,
  tables: z.record(z.string(), z.array(DatasetRowSchema)),
})

export type DatasetExport = z.infer<typeof DatasetExportSchema>
