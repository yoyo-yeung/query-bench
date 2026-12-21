import { PGlite } from '@electric-sql/pglite'
import type {
  DatabaseIndex,
  DatabaseSchema,
  QueryResult,
  SqlParameter,
  WorkspaceSnapshot,
} from './protocol'

export type PGliteFactory = () => Promise<PGlite>

export class PGliteEngine {
  private database: PGlite | null = null
  private readonly createDatabase: PGliteFactory

  constructor(createDatabase: PGliteFactory = () => PGlite.create()) {
    this.createDatabase = createDatabase
  }

  async initialize(): Promise<void> {
    await this.ensureDatabase()
  }

  async execute(
    sql: string,
    params: SqlParameter[] | undefined,
    maxRows: number,
    readOnly = false,
    preserveJson = false,
  ): Promise<QueryResult> {
    const database = await this.ensureDatabase()
    // Keep PostgreSQL's text representation for decoded composite types.
    // Array decoding loses lower bounds and can round nested timestamps/JSON.
    const scalarTypes = new Set([
      16, 17, 20, 21, 23, 25, 26, 700, 701, 1042, 1043, 1700,
    ])
    const comparisonParsers = preserveJson
      ? Object.fromEntries(
          Object.keys(database.parsers)
            .filter((oid) => !scalarTypes.has(Number(oid)))
            .map((oid) => [oid, (value: string) => value]),
        )
      : {}
    const queryOptions = {
      parsers: {
        1082: (value: string) => value,
        1114: (value: string) => value,
        1184: (value: string) => value,
        ...comparisonParsers,
      },
    }
    const execute = async (connection: Pick<PGlite, 'query'>) => {
      if (preserveJson) {
        const settings = await connection.query<{
          date_style: string
          float_digits: number
        }>(`SELECT current_setting('DateStyle') AS date_style,
                   current_setting('extra_float_digits')::int AS float_digits`)
        const { date_style, float_digits } = settings.rows[0]
        if (!date_style.startsWith('ISO,') || float_digits < 1) {
          throw new Error(
            'Benchmark comparisons require ISO DateStyle and extra_float_digits >= 1 to preserve result precision.',
          )
        }
      }
      const start = performance.now()
      const response = await connection.query<Record<string, unknown>>(
        sql,
        params,
        queryOptions,
      )
      return { response, durationMs: performance.now() - start }
    }
    const { response, durationMs } = readOnly
      ? await database.transaction(async (transaction) => {
          await transaction.exec('SET TRANSACTION READ ONLY')
          return execute(transaction)
        })
      : await execute(database)
    const truncated = response.rows.length > maxRows

    return {
      rows: response.rows.slice(0, maxRows),
      columns: response.fields.map((field) => ({
        name: field.name,
        dataTypeId: field.dataTypeID,
      })),
      command: response.command,
      rowCount: response.rowCount,
      affectedRows: response.affectedRows,
      truncated,
      durationMs,
    }
  }

  async introspect(): Promise<DatabaseSchema> {
    const database = await this.ensureDatabase()
    const tableResponse = await database.query<{
      table_schema: string
      table_name: string
      table_type: string
    }>(`
      SELECT table_schema, table_name, table_type
      FROM information_schema.tables
      WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
      ORDER BY table_schema, table_name
    `)
    const columnResponse = await database.query<{
      table_schema: string
      table_name: string
      column_name: string
      data_type: string
      is_nullable: string
      column_default: string | null
      ordinal_position: number
    }>(`
      SELECT table_schema, table_name, column_name, data_type,
             is_nullable, column_default, ordinal_position
      FROM information_schema.columns
      WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
      ORDER BY table_schema, table_name, ordinal_position
    `)

    const columnsByTable = new Map<string, DatabaseSchema[number]['columns']>()

    for (const column of columnResponse.rows) {
      const key = `${column.table_schema}.${column.table_name}`
      const columns = columnsByTable.get(key) ?? []
      columns.push({
        name: column.column_name,
        dataType: column.data_type,
        isNullable: column.is_nullable === 'YES',
        defaultValue: column.column_default,
        ordinalPosition: column.ordinal_position,
      })
      columnsByTable.set(key, columns)
    }

    return tableResponse.rows.map((table) => ({
      schemaName: table.table_schema,
      tableName: table.table_name,
      tableType: table.table_type,
      columns:
        columnsByTable.get(`${table.table_schema}.${table.table_name}`) ?? [],
    }))
  }

  async introspectIndexes(): Promise<DatabaseIndex[]> {
    const database = await this.ensureDatabase()
    const response = await database.query<{
      schemaname: string
      tablename: string
      indexname: string
      indexdef: string
    }>(`
      SELECT schemaname, tablename, indexname, indexdef
      FROM pg_indexes
      WHERE schemaname NOT IN ('pg_catalog', 'information_schema')
      ORDER BY schemaname, tablename, indexname
    `)
    return response.rows.map((index) => ({
      schemaName: index.schemaname,
      tableName: index.tablename,
      indexName: index.indexname,
      definition: index.indexdef,
    }))
  }

  async snapshot(): Promise<WorkspaceSnapshot> {
    const database = await this.ensureDatabase()
    const blob = await database.dumpDataDir('gzip')
    const hash = await globalThis.crypto.subtle.digest(
      'SHA-256',
      await blob.arrayBuffer(),
    )
    const fingerprint = Array.from(new Uint8Array(hash), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('')
    return {
      blob,
      metadata: {
        fingerprint: `snapshot-${fingerprint}`,
        capturedAt: new Date().toISOString(),
        sizeBytes: blob.size,
      },
    }
  }

  async restoreSnapshot(blob: Blob): Promise<void> {
    await this.close()
    this.database = await PGlite.create({ loadDataDir: blob })
  }

  async reset(): Promise<void> {
    await this.close()
    await this.ensureDatabase()
  }

  async close(): Promise<void> {
    if (this.database) {
      await this.database.close()
      this.database = null
    }
  }

  private async ensureDatabase(): Promise<PGlite> {
    if (!this.database) {
      this.database = await this.createDatabase()
    }
    return this.database
  }
}
