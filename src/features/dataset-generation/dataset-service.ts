import type { DatabaseEngineApi } from '../sql-execution/database/database-engine'
import { SqlParameterSchema } from '../sql-execution/database/protocol'
import {
  DatasetWorkerClient,
  DatasetGenerationError,
  type DatasetWorkerFactory,
} from './dataset-worker-client'
import {
  calculateDatasetFingerprint,
  generateDatasetBatch,
  getDatasetRowCounts,
} from './generation'
import { DATASET_TEMPLATES } from './templates'
import {
  DatasetConfigSchema,
  DatasetExportSchema,
  type DatasetConfig,
  type DatasetGenerationResult,
  type DatasetProgress,
  type DatasetRow,
  type DatasetRowCounts,
} from './types'

export type DatasetServiceOptions = {
  workerFactory?: DatasetWorkerFactory
}

export type DatasetGenerationOptions = {
  signal?: AbortSignal
  onProgress?(progress: DatasetProgress): void
}

export class DatasetCancelledError extends DatasetGenerationError {
  constructor() {
    super('Dataset generation was cancelled.')
    this.name = 'DatasetCancelledError'
  }
}

export class DatasetService {
  private readonly database: DatabaseEngineApi
  private readonly workerFactory?: DatasetWorkerFactory

  constructor(
    database: DatabaseEngineApi,
    options: DatasetServiceOptions = {},
  ) {
    this.database = database
    this.workerFactory = options.workerFactory
  }

  async generate(
    input: DatasetConfig,
    options: DatasetGenerationOptions = {},
  ): Promise<DatasetGenerationResult> {
    const config = DatasetConfigSchema.parse(input)
    const start = performance.now()
    const worker = this.createWorker()
    const rowCounts = getDatasetRowCounts(config)
    const totalRows = Object.values(rowCounts).reduce(
      (total, count) => total + count,
      0,
    )
    let generatedRows = 0
    const abort = () => {
      worker.cancel()
      void this.database.cancel().catch(() => {
        // Cancellation already rejects the active operation.
      })
    }

    if (options.signal?.aborted) {
      worker.cancel()
      throw new DatasetCancelledError()
    }
    options.signal?.addEventListener('abort', abort, { once: true })

    try {
      await this.database.reset()
      throwIfAborted(options.signal)
      options.onProgress?.({
        phase: 'schema',
        generatedRows,
        totalRows,
        percent: 0,
      })

      const template = DATASET_TEMPLATES[config.template]
      for (const statement of template.schemaSql) {
        throwIfAborted(options.signal)
        await this.database.execute(statement, {
          timeoutMs: 30_000,
          maxRows: 1,
        })
      }

      for (const table of template.tables) {
        const tableRows = rowCounts[table.name]
        let offset = 0
        while (offset < tableRows) {
          throwIfAborted(options.signal)
          const count = Math.min(config.batchSize, tableRows - offset)
          const batch = await worker.generateBatch({
            config,
            tableName: table.name,
            offset,
            count,
          })
          throwIfAborted(options.signal)
          await this.loadBatch(
            table.name,
            table.columns.map((column) => column.name),
            batch.rows,
          )
          offset += batch.rows.length
          generatedRows += batch.rows.length
          options.onProgress?.({
            phase: 'loading',
            tableName: table.name,
            generatedRows,
            totalRows,
            percent: Math.round((generatedRows / totalRows) * 100),
          })
        }
      }

      throwIfAborted(options.signal)
      return {
        config,
        fingerprint: calculateDatasetFingerprint(config),
        rowCounts,
        durationMs: performance.now() - start,
      }
    } catch (error) {
      if (options.signal?.aborted) throw new DatasetCancelledError()
      throw error
    } finally {
      options.signal?.removeEventListener('abort', abort)
      worker.dispose()
    }
  }

  async preview(
    input: DatasetConfig,
    tableName: string,
    limit = 10,
  ): Promise<DatasetRow[]> {
    const config = DatasetConfigSchema.parse(input)
    const template = DATASET_TEMPLATES[config.template]
    if (!template.tables.some((table) => table.name === tableName)) {
      throw new DatasetGenerationError(
        `Unknown table "${tableName}" for ${config.template}.`,
      )
    }

    return generateDatasetBatch(config, tableName, 0, Math.min(limit, 100))
  }

  async prepareEmpty(
    input: DatasetConfig,
    options: DatasetGenerationOptions = {},
  ): Promise<DatasetGenerationResult> {
    const config = DatasetConfigSchema.parse(input)
    const start = performance.now()
    const template = DATASET_TEMPLATES[config.template]
    const rowCounts: DatasetRowCounts = {}

    throwIfAborted(options.signal)
    await this.database.reset()
    for (const statement of template.schemaSql) {
      throwIfAborted(options.signal)
      await this.database.execute(statement, {
        timeoutMs: 30_000,
        maxRows: 1,
      })
    }
    for (const table of template.tables) {
      rowCounts[table.name] = 0
    }

    return {
      config,
      fingerprint: calculateDatasetFingerprint(config),
      rowCounts,
      durationMs: performance.now() - start,
    }
  }

  async exportDataset(
    input: DatasetConfig,
    format: 'json' | 'csv',
    tableName?: string,
  ): Promise<Blob> {
    const config = DatasetConfigSchema.parse(input)
    const template = DATASET_TEMPLATES[config.template]
    const rowCounts = getDatasetRowCounts(config)

    const worker = this.createWorker()
    try {
      if (format === 'csv') {
        if (!tableName) {
          throw new DatasetGenerationError(
            'A table name is required for CSV export.',
          )
        }
        const table = template.tables.find(
          (candidate) => candidate.name === tableName,
        )
        if (!table) {
          throw new DatasetGenerationError(`Unknown table "${tableName}".`)
        }

        const parts = [
          `${table.columns.map((column) => column.name).join(',')}\n`,
        ]
        for (
          let offset = 0;
          offset < rowCounts[table.name];
          offset += config.batchSize
        ) {
          const count = Math.min(
            config.batchSize,
            rowCounts[table.name] - offset,
          )
          const batch = await worker.generateBatch({
            config,
            tableName: table.name,
            offset,
            count,
          })
          parts.push(
            batch.rows
              .map((row) =>
                table.columns
                  .map((column) => csvValue(row[column.name]))
                  .join(','),
              )
              .join('\n'),
            '\n',
          )
        }
        return new Blob(parts, { type: 'text/csv;charset=utf-8' })
      }

      const parts = [
        `{"version":1,"fingerprint":"${calculateDatasetFingerprint(config)}","config":${JSON.stringify(config)},"tables":{`,
      ]
      let firstTable = true
      for (const table of template.tables) {
        if (!firstTable) parts.push(',')
        firstTable = false
        parts.push(`"${table.name}":[`)
        let firstRow = true
        for (
          let offset = 0;
          offset < rowCounts[table.name];
          offset += config.batchSize
        ) {
          const count = Math.min(
            config.batchSize,
            rowCounts[table.name] - offset,
          )
          const batch = await worker.generateBatch({
            config,
            tableName: table.name,
            offset,
            count,
          })
          for (const row of batch.rows) {
            if (!firstRow) parts.push(',')
            firstRow = false
            parts.push(JSON.stringify(row))
          }
        }
        parts.push(']')
      }
      parts.push('}}')
      return new Blob(parts, { type: 'application/json;charset=utf-8' })
    } finally {
      worker.dispose()
    }
  }

  async importJson(json: string): Promise<DatasetGenerationResult> {
    let parsed: unknown
    try {
      parsed = JSON.parse(json)
    } catch {
      throw new DatasetGenerationError('The imported JSON is not valid JSON.')
    }
    const dataset = DatasetExportSchema.parse(parsed)
    const config = dataset.config
    const expectedFingerprint = calculateDatasetFingerprint(config)
    if (dataset.fingerprint !== expectedFingerprint) {
      throw new DatasetGenerationError(
        'The imported dataset fingerprint does not match its configuration.',
      )
    }

    const template = DATASET_TEMPLATES[config.template]
    const expectedCounts = getDatasetRowCounts(config)
    for (const table of template.tables) {
      const rows = dataset.tables[table.name]
      if (!Array.isArray(rows) || rows.length !== expectedCounts[table.name]) {
        throw new DatasetGenerationError(
          `Imported table "${table.name}" does not match the configured row count.`,
        )
      }
      for (const row of rows) {
        for (const column of table.columns) {
          if (!SqlParameterSchema.safeParse(row[column.name]).success) {
            throw new DatasetGenerationError(
              `Invalid imported value for ${table.name}.${column.name}.`,
            )
          }
        }
      }
    }
    const rowCounts: DatasetRowCounts = {}
    const start = performance.now()
    await this.database.reset()
    for (const statement of template.schemaSql) {
      await this.database.execute(statement, {
        timeoutMs: 30_000,
        maxRows: 1,
      })
    }

    for (const table of template.tables) {
      const tableRows = dataset.tables[table.name]
      if (!Array.isArray(tableRows)) {
        throw new DatasetGenerationError(
          `The imported JSON is missing table "${table.name}".`,
        )
      }
      rowCounts[table.name] = tableRows.length
      for (
        let offset = 0;
        offset < tableRows.length;
        offset += config.batchSize
      ) {
        await this.loadBatch(
          table.name,
          table.columns.map((column) => column.name),
          tableRows.slice(offset, offset + config.batchSize),
        )
      }
    }

    return {
      config,
      fingerprint: calculateDatasetFingerprint(config),
      rowCounts,
      durationMs: performance.now() - start,
    }
  }

  async importCsv(
    input: DatasetConfig,
    tableName: string,
    csv: string,
  ): Promise<DatasetGenerationResult> {
    const config = DatasetConfigSchema.parse(input)
    const template = DATASET_TEMPLATES[config.template]
    const table = template.tables.find(
      (candidate) => candidate.name === tableName,
    )
    if (!table) {
      throw new DatasetGenerationError(`Unknown table "${tableName}".`)
    }

    const rows = parseCsvRows(csv)
    if (rows.length === 0) {
      throw new DatasetGenerationError('The CSV file contains no data rows.')
    }
    const columns = table.columns.map((column) => column.name)
    const header = rows.shift()
    if (!header) {
      throw new DatasetGenerationError('The CSV file has no header row.')
    }
    if (
      header.length !== columns.length ||
      columns.some((column, index) => header[index] !== column)
    ) {
      throw new DatasetGenerationError(
        `CSV headers must match: ${columns.join(', ')}`,
      )
    }

    if (rows.some((row) => row.length !== columns.length)) {
      throw new DatasetGenerationError(
        'Every CSV row must have the same number of fields as the header.',
      )
    }
    if (rows.length > getDatasetRowCounts(config)[tableName]) {
      throw new DatasetGenerationError(
        'CSV row count exceeds the configured dataset size.',
      )
    }
    const start = performance.now()
    await this.database.reset()
    await this.database.execute(createTableSql(table), {
      timeoutMs: 30_000,
      maxRows: 1,
    })
    const datasetRows = rows.map((values) => {
      const row: DatasetRow = {}
      columns.forEach((column, index) => {
        row[column] =
          values[index] === '' && table.columns[index].nullable
            ? null
            : values[index]
      })
      return row
    })
    for (
      let offset = 0;
      offset < datasetRows.length;
      offset += config.batchSize
    ) {
      await this.loadBatch(
        table.name,
        columns,
        datasetRows.slice(offset, offset + config.batchSize),
      )
    }

    return {
      config,
      fingerprint: calculateDatasetFingerprint(config),
      rowCounts: { [table.name]: datasetRows.length },
      durationMs: performance.now() - start,
    }
  }

  private createWorker(): DatasetWorkerClient {
    return new DatasetWorkerClient(this.workerFactory)
  }

  private async loadBatch(
    tableName: string,
    columns: string[],
    rows: DatasetRow[],
  ): Promise<void> {
    if (rows.length === 0) return
    const columnList = columns.join(', ')
    const placeholders = rows
      .map(
        (_, rowIndex) =>
          `(${columns
            .map(
              (_, columnIndex) =>
                `$${rowIndex * columns.length + columnIndex + 1}`,
            )
            .join(', ')})`,
      )
      .join(', ')
    const params = rows.flatMap((row) =>
      columns.map((column) => {
        const parsed = SqlParameterSchema.safeParse(row[column])
        if (!parsed.success) {
          throw new DatasetGenerationError(
            `Dataset value "${column}" is not a supported SQL parameter.`,
          )
        }
        return parsed.data
      }),
    )

    await this.database.execute(
      `INSERT INTO ${tableName} (${columnList}) VALUES ${placeholders}`,
      {
        params,
        timeoutMs: 30_000,
        maxRows: 1,
      },
    )
  }
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DatasetCancelledError()
}

function csvValue(value: unknown): string {
  const text =
    value === null
      ? ''
      : typeof value === 'object'
        ? JSON.stringify(value)
        : String(value)
  if (/[",\r\n]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`
  }
  return text
}

function parseCsvRows(csv: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let value = ''
  let quoted = false

  for (let index = 0; index < csv.length; index += 1) {
    const character = csv[index]
    if (quoted) {
      if (character === '"' && csv[index + 1] === '"') {
        value += '"'
        index += 1
      } else if (character === '"') {
        quoted = false
      } else {
        value += character
      }
    } else if (character === '"') {
      quoted = true
    } else if (character === ',') {
      row.push(value)
      value = ''
    } else if (character === '\n') {
      row.push(value.replace(/\r$/, ''))
      rows.push(row)
      row = []
      value = ''
    } else {
      value += character
    }
  }

  if (quoted)
    throw new DatasetGenerationError(
      'The CSV contains an unterminated quoted field.',
    )
  if (value.length > 0 || row.length > 0) {
    row.push(value.replace(/\r$/, ''))
    rows.push(row)
  }
  return rows
}

function createTableSql(
  table: (typeof DATASET_TEMPLATES)[keyof typeof DATASET_TEMPLATES]['tables'][number],
): string {
  const columns = table.columns.map((column) => {
    const primaryKey = column.primaryKey ? ' PRIMARY KEY' : ''
    const nullable = column.nullable ? '' : ' NOT NULL'
    return `${column.name} ${column.type}${nullable}${primaryKey}`
  })
  return `CREATE TABLE ${table.name} (${columns.join(', ')})`
}
