import { z } from 'zod'

export const SqlParameterSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
  z.bigint(),
  z.date(),
  z.instanceof(Uint8Array),
])

export type SqlParameter = z.infer<typeof SqlParameterSchema>

export const QueryColumnSchema = z.object({
  name: z.string(),
  dataTypeId: z.number().int(),
})

export const QueryResultSchema = z.object({
  rows: z.array(z.record(z.string(), z.unknown())),
  columns: z.array(QueryColumnSchema),
  command: z.string().optional(),
  rowCount: z.number().int().nonnegative().optional(),
  affectedRows: z.number().int().nonnegative().optional(),
  truncated: z.boolean(),
  durationMs: z.number().nonnegative(),
})

export type QueryResult = z.infer<typeof QueryResultSchema>

export const SchemaColumnSchema = z.object({
  name: z.string(),
  dataType: z.string(),
  isNullable: z.boolean(),
  defaultValue: z.string().nullable(),
  ordinalPosition: z.number().int().positive(),
})

export const SchemaTableSchema = z.object({
  schemaName: z.string(),
  tableName: z.string(),
  tableType: z.string(),
  columns: z.array(SchemaColumnSchema),
})

export const DatabaseSchemaSchema = z.array(SchemaTableSchema)

export type DatabaseSchema = z.infer<typeof DatabaseSchemaSchema>

export const DatabaseIndexSchema = z.object({
  schemaName: z.string(),
  tableName: z.string(),
  indexName: z.string(),
  definition: z.string(),
})
export type DatabaseIndex = z.infer<typeof DatabaseIndexSchema>

export const DatabaseIndexesSchema = z.array(DatabaseIndexSchema)

export const WorkspaceSnapshotMetadataSchema = z.object({
  fingerprint: z.string().regex(/^snapshot-[0-9a-f]{64}$/),
  capturedAt: z.string().datetime(),
  sizeBytes: z.number().int().positive(),
})
export type WorkspaceSnapshotMetadata = z.infer<
  typeof WorkspaceSnapshotMetadataSchema
>

export const WorkspaceSnapshotSchema = z
  .object({
    metadata: WorkspaceSnapshotMetadataSchema,
    blob: z.instanceof(Blob),
  })
  .refine((snapshot) => snapshot.metadata.sizeBytes === snapshot.blob.size, {
    message: 'Workspace snapshot size does not match its metadata.',
  })
export type WorkspaceSnapshot = z.infer<typeof WorkspaceSnapshotSchema>

export const WorkerRequestSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('init'),
    requestId: z.string(),
  }),
  z.object({
    type: z.literal('query'),
    requestId: z.string(),
    sql: z.string(),
    params: z.array(SqlParameterSchema).optional(),
    maxRows: z.number().int().positive(),
    readOnly: z.boolean().optional(),
    preserveJson: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('snapshot'),
    requestId: z.string(),
  }),
  z.object({
    type: z.literal('restore-snapshot'),
    requestId: z.string(),
    blob: z.instanceof(Blob),
  }),
  z.object({
    type: z.literal('reset'),
    requestId: z.string(),
  }),
  z.object({
    type: z.literal('introspect'),
    requestId: z.string(),
  }),
  z.object({
    type: z.literal('introspect-indexes'),
    requestId: z.string(),
  }),
])

export type WorkerRequest = z.infer<typeof WorkerRequestSchema>

export const WorkerResponseSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('ready'),
    requestId: z.string(),
  }),
  z.object({
    type: z.literal('query-result'),
    requestId: z.string(),
    result: QueryResultSchema,
  }),
  z.object({
    type: z.literal('snapshot-result'),
    requestId: z.string(),
    snapshot: WorkspaceSnapshotSchema,
  }),
  z.object({
    type: z.literal('restore-snapshot-result'),
    requestId: z.string(),
  }),
  z.object({
    type: z.literal('reset-result'),
    requestId: z.string(),
  }),
  z.object({
    type: z.literal('introspection-result'),
    requestId: z.string(),
    schema: DatabaseSchemaSchema,
  }),
  z.object({
    type: z.literal('index-introspection-result'),
    requestId: z.string(),
    indexes: DatabaseIndexesSchema,
  }),
  z.object({
    type: z.literal('error'),
    requestId: z.string(),
    error: z.object({
      name: z.string(),
      message: z.string(),
      code: z.string().optional(),
      detail: z.string().optional(),
      hint: z.string().optional(),
      position: z.string().optional(),
    }),
  }),
])

export type WorkerResponse = z.infer<typeof WorkerResponseSchema>
