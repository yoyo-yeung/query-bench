import { useEffect, useMemo, useState } from 'react'
import type { DatabaseEngineApi } from '../../sql-execution/database/database-engine'
import { DatasetService, DatasetCancelledError } from '../dataset-service'
import {
  deleteDatasetConfig,
  listDatasetConfigs,
  saveDatasetConfig,
  createDatasetConfigName,
  type SavedDatasetConfig,
} from '../dataset-storage'
import {
  DatasetConfigSchema,
  type DatasetConfig,
  type DatasetProgress,
  type DatasetTemplate,
} from '../types'
import { DATASET_TEMPLATES } from '../templates'

type DatasetPanelProps = {
  engine: DatabaseEngineApi
  onDatabaseChanged(): void
  disabled?: boolean
  onBusyChange?(busy: boolean): void
}

const DEFAULT_CONFIG: DatasetConfig = {
  template: 'e-commerce',
  recordCount: 1_000,
  seed: 42,
  distribution: 'uniform',
  skewStrength: 0,
  timestampStart: '2025-01-01T00:00:00.000Z',
  timestampEnd: '2025-12-31T23:59:59.000Z',
  cardinality: 20,
  batchSize: 250,
  allowLargeDataset: false,
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : 'An unexpected error occurred.'
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}

export function DatasetPanel({
  engine,
  onDatabaseChanged,
  disabled = false,
  onBusyChange,
}: DatasetPanelProps) {
  const [service] = useState(() => new DatasetService(engine))
  const [config, setConfig] = useState<DatasetConfig>(DEFAULT_CONFIG)
  const [savedConfigs, setSavedConfigs] = useState<SavedDatasetConfig[]>([])
  const [progress, setProgress] = useState<DatasetProgress | null>(null)
  const [controller, setController] = useState<AbortController | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState('Ready')
  const [busy, setBusy] = useState(false)
  const [rowCounts, setRowCounts] = useState<Record<string, number> | null>(
    null,
  )
  const [fingerprint, setFingerprint] = useState<string | null>(null)
  const [csvTable, setCsvTable] = useState('customers')

  const template = DATASET_TEMPLATES[config.template]
  const tableNames = useMemo(
    () => template.tables.map((table) => table.name),
    [template],
  )
  const selectedCsvTable = tableNames.includes(csvTable)
    ? csvTable
    : tableNames[0]

  useEffect(() => {
    let active = true
    void listDatasetConfigs()
      .then((configs) => {
        if (active) setSavedConfigs(configs)
      })
      .catch((storageError: unknown) => {
        if (active) setError(getErrorMessage(storageError))
      })
    return () => {
      active = false
    }
  }, [])

  const updateConfig = <Key extends keyof DatasetConfig>(
    key: Key,
    value: DatasetConfig[Key],
  ) => {
    setConfig((current) => ({ ...current, [key]: value }))
  }

  const generate = async (nextConfig = config) => {
    if (busy || disabled) return
    setBusy(true)
    onBusyChange?.(true)
    setError(null)
    setRowCounts(null)
    setFingerprint(null)
    const abortController = new AbortController()
    setController(abortController)
    setStatus('Generating dataset…')
    try {
      const result = await service.generate(nextConfig, {
        signal: abortController.signal,
        onProgress: setProgress,
      })
      setRowCounts(result.rowCounts)
      setFingerprint(result.fingerprint)
      setStatus(
        `Generated ${Object.values(result.rowCounts).reduce(
          (total, count) => total + count,
          0,
        )} rows`,
      )
    } catch (generationError) {
      if (generationError instanceof DatasetCancelledError) {
        setStatus('Generation cancelled')
      } else {
        setError(getErrorMessage(generationError))
        setStatus('Generation failed')
      }
    } finally {
      setController(null)
      setProgress(null)
      onDatabaseChanged()
      setBusy(false)
      onBusyChange?.(false)
    }
  }

  const saveConfig = async () => {
    const now = new Date().toISOString()
    const saved: SavedDatasetConfig = {
      id: globalThis.crypto.randomUUID(),
      name: createDatasetConfigName(config),
      config,
      createdAt: now,
      updatedAt: now,
    }
    try {
      await saveDatasetConfig(saved)
      setSavedConfigs((configs) => [saved, ...configs])
      setStatus('Configuration saved')
    } catch (saveError) {
      setError(getErrorMessage(saveError))
    }
  }

  const removeConfig = async (id: string) => {
    try {
      await deleteDatasetConfig(id)
      setSavedConfigs((configs) => configs.filter((saved) => saved.id !== id))
    } catch (deleteError) {
      setError(getErrorMessage(deleteError))
    }
  }

  const exportData = async (format: 'json' | 'csv') => {
    if (busy || disabled) return
    setBusy(true)
    setError(null)
    setStatus(`Exporting ${format.toUpperCase()}…`)
    try {
      const blob = await service.exportDataset(
        config,
        format,
        format === 'csv' ? selectedCsvTable : undefined,
      )
      downloadBlob(
        blob,
        `query-bench-${config.template}-${config.seed}.${format}`,
      )
      setStatus(`${format.toUpperCase()} export ready`)
    } catch (exportError) {
      setError(getErrorMessage(exportError))
      setStatus('Export failed')
    } finally {
      setBusy(false)
    }
  }

  const importData = async (file: File) => {
    if (busy || disabled) return
    setBusy(true)
    onBusyChange?.(true)
    setError(null)
    setRowCounts(null)
    setFingerprint(null)
    setStatus('Importing dataset…')
    try {
      if (file.size > 200 * 1024 * 1024)
        throw new Error('Import files must be at most 200 MiB.')
      const text = await file.text()
      const result = file.name.toLowerCase().endsWith('.csv')
        ? await service.importCsv(config, selectedCsvTable, text)
        : await service.importJson(text)
      setConfig(result.config)
      setRowCounts(result.rowCounts)
      setFingerprint(result.fingerprint)
      setStatus('Dataset imported')
    } catch (importError) {
      setError(getErrorMessage(importError))
      setStatus('Import failed')
    } finally {
      onDatabaseChanged()
      setBusy(false)
      onBusyChange?.(false)
    }
  }

  const validateConfig = (): DatasetConfig | null => {
    const parsed = DatasetConfigSchema.safeParse(config)
    if (!parsed.success) {
      setError(
        parsed.error.issues[0]?.message ?? 'Invalid dataset configuration.',
      )
      return null
    }
    return parsed.data
  }

  return (
    <section
      aria-labelledby="dataset-heading"
      className="border-b border-slate-800"
    >
      <div className="flex items-center justify-between px-4 py-3">
        <h2
          id="dataset-heading"
          className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-400"
        >
          Dataset generation
        </h2>
        <span
          role="status"
          aria-live="polite"
          className="text-[11px] text-slate-500"
        >
          {status}
        </span>
      </div>

      <div className="space-y-3 px-3 pb-4">
        <label className="block text-xs text-slate-400">
          Template
          <select
            value={config.template}
            onChange={(event) =>
              updateConfig('template', event.target.value as DatasetTemplate)
            }
            className="mt-1 w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-2 text-sm text-slate-200"
          >
            {Object.values(DATASET_TEMPLATES).map((option) => (
              <option key={option.id} value={option.id}>
                {option.name}
              </option>
            ))}
          </select>
        </label>

        <div className="grid grid-cols-2 gap-2">
          <label className="text-xs text-slate-400">
            Records
            <input
              type="number"
              min="1"
              max="100000"
              value={config.recordCount}
              onChange={(event) =>
                updateConfig('recordCount', Number(event.target.value))
              }
              className="mt-1 w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-2 text-sm text-slate-200"
            />
          </label>
          <label className="text-xs text-slate-400">
            Seed
            <input
              type="number"
              min="0"
              max="4294967295"
              value={config.seed}
              onChange={(event) =>
                updateConfig('seed', Number(event.target.value))
              }
              className="mt-1 w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-2 text-sm text-slate-200"
            />
          </label>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <label className="text-xs text-slate-400">
            Distribution
            <select
              value={config.distribution}
              onChange={(event) =>
                updateConfig(
                  'distribution',
                  event.target.value as DatasetConfig['distribution'],
                )
              }
              className="mt-1 w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-2 text-sm text-slate-200"
            >
              <option value="uniform">Uniform</option>
              <option value="skewed">Skewed</option>
            </select>
          </label>
          <label className="text-xs text-slate-400">
            Cardinality
            <input
              type="number"
              min="1"
              max="1000"
              value={config.cardinality}
              onChange={(event) =>
                updateConfig('cardinality', Number(event.target.value))
              }
              className="mt-1 w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-2 text-sm text-slate-200"
            />
          </label>
        </div>

        {config.distribution === 'skewed' ? (
          <label className="block text-xs text-slate-400">
            Skew strength: {config.skewStrength.toFixed(2)}
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={config.skewStrength}
              onChange={(event) =>
                updateConfig('skewStrength', Number(event.target.value))
              }
              className="mt-1 w-full accent-cyan-400"
            />
          </label>
        ) : null}

        <div className="grid grid-cols-2 gap-2">
          <label className="text-xs text-slate-400">
            Start
            <input
              type="datetime-local"
              value={config.timestampStart.slice(0, 16)}
              onChange={(event) =>
                updateConfig(
                  'timestampStart',
                  new Date(event.target.value).toISOString(),
                )
              }
              className="mt-1 w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-2 text-xs text-slate-200"
            />
          </label>
          <label className="text-xs text-slate-400">
            End
            <input
              type="datetime-local"
              value={config.timestampEnd.slice(0, 16)}
              onChange={(event) =>
                updateConfig(
                  'timestampEnd',
                  new Date(event.target.value).toISOString(),
                )
              }
              className="mt-1 w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-2 text-xs text-slate-200"
            />
          </label>
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-400">
          <input
            type="checkbox"
            checked={config.allowLargeDataset}
            onChange={(event) =>
              updateConfig('allowLargeDataset', event.target.checked)
            }
            className="accent-cyan-400"
          />
          Confirm large dataset ({'>'}10,000 records)
        </label>

        <div className="flex flex-wrap gap-2">
          {[100, 1_000, 10_000].map((count) => (
            <button
              key={count}
              type="button"
              onClick={() => updateConfig('recordCount', count)}
              className="rounded-md border border-slate-700 px-2 py-1 text-[11px] text-slate-400"
            >
              {count.toLocaleString()}
            </button>
          ))}
        </div>

        {progress ? (
          <div>
            <div className="mb-1 flex justify-between text-[11px] text-slate-500">
              <span>{progress.phase}</span>
              <span>{progress.percent}%</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full bg-cyan-400"
                style={{ width: `${progress.percent}%` }}
              />
            </div>
          </div>
        ) : null}

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy || disabled}
            onClick={() => {
              const validConfig = validateConfig()
              if (validConfig) void generate(validConfig)
            }}
            className="rounded-md bg-cyan-400 px-3 py-2 text-xs font-semibold text-slate-950 disabled:opacity-40"
          >
            Generate
          </button>
          {controller ? (
            <button
              type="button"
              onClick={() => controller.abort()}
              className="rounded-md border border-red-500/40 px-3 py-2 text-xs text-red-300"
            >
              Cancel
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => void saveConfig()}
            className="rounded-md border border-slate-700 px-3 py-2 text-xs text-slate-300"
          >
            Save config
          </button>
        </div>

        {error ? (
          <p role="alert" className="text-xs leading-5 text-red-300">
            {error}
          </p>
        ) : null}

        {rowCounts ? (
          <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
            <p className="text-xs font-medium text-slate-300">Loaded rows</p>
            {Object.entries(rowCounts).map(([tableName, count]) => (
              <div
                key={tableName}
                className="mt-1 flex justify-between text-[11px] text-slate-500"
              >
                <span>{tableName}</span>
                <span>{count.toLocaleString()}</span>
              </div>
            ))}
            {fingerprint ? (
              <p className="mt-2 break-all font-mono text-[10px] text-cyan-400">
                Configuration fingerprint: {fingerprint}
              </p>
            ) : null}
          </div>
        ) : null}

        <details className="rounded-lg border border-slate-800">
          <summary className="cursor-pointer px-3 py-2 text-xs text-slate-300">
            Schema preview
          </summary>
          <div className="border-t border-slate-800 px-3 py-2">
            {template.tables.map((table) => (
              <div key={table.name} className="mb-3">
                <p className="text-xs font-medium text-slate-300">
                  {table.name}
                </p>
                {table.columns.map((column) => (
                  <p
                    key={column.name}
                    className="mt-1 text-[11px] text-slate-500"
                  >
                    {column.name} · {column.type}
                    {column.primaryKey ? ' · PK' : ''}
                    {column.foreignKey
                      ? ` · FK ${column.foreignKey.table}.${column.foreignKey.column}`
                      : ''}
                  </p>
                ))}
              </div>
            ))}
          </div>
        </details>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={busy || disabled}
            onClick={() => void exportData('json')}
            className="rounded-md border border-slate-700 px-2 py-2 text-xs text-slate-300"
          >
            Export generated JSON
          </button>
          <button
            type="button"
            disabled={busy || disabled}
            onClick={() => void exportData('csv')}
            className="rounded-md border border-slate-700 px-2 py-2 text-xs text-slate-300"
          >
            Export generated CSV
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label className="text-[11px] text-slate-500">
            CSV table
            <select
              value={selectedCsvTable}
              onChange={(event) => setCsvTable(event.target.value)}
              className="mt-1 w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-2 text-xs text-slate-300"
            >
              {tableNames.map((tableName) => (
                <option key={tableName} value={tableName}>
                  {tableName}
                </option>
              ))}
            </select>
          </label>
          <label className="text-[11px] text-slate-500">
            Import file
            <input
              type="file"
              accept=".json,.csv"
              disabled={busy || disabled}
              onChange={(event) => {
                const file = event.target.files?.[0]
                if (file) void importData(file)
              }}
              className="mt-1 block w-full text-[10px] text-slate-500"
            />
          </label>
        </div>

        {savedConfigs.length > 0 ? (
          <div className="border-t border-slate-800 pt-3">
            <p className="mb-2 text-[11px] font-medium text-slate-400">
              Saved configurations
            </p>
            {savedConfigs.map((saved) => (
              <div
                key={saved.id}
                className="mb-2 rounded-lg border border-slate-800 p-2"
              >
                <button
                  type="button"
                  disabled={busy || disabled}
                  onClick={() => {
                    setConfig(saved.config)
                    void generate(saved.config)
                  }}
                  className="block w-full text-left text-xs text-slate-300"
                >
                  {saved.name}
                </button>
                <button
                  type="button"
                  onClick={() => void removeConfig(saved.id)}
                  className="mt-1 text-[10px] text-slate-500"
                >
                  Delete
                </button>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  )
}
