import { useEffect, useMemo, useState } from 'react'
import { format } from 'sql-formatter'
import {
  DatabaseEngine,
  type DatabaseEngineApi,
} from '../database/database-engine'
import type {
  DatabaseSchema,
  QueryResult,
  WorkspaceSnapshot,
} from '../database/protocol'
import {
  deleteExperiment,
  listExperiments,
  saveExperiment,
  type SavedExperiment,
} from '../../experiment-persistence/indexeddb'
import { QueryResults } from './QueryResults'
import { SchemaExplorer } from './SchemaExplorer'
import { SqlEditor } from './SqlEditor'
import { WelcomeGuide } from './WelcomeGuide'
import { DatasetPanel } from '../../dataset-generation/components/DatasetPanel'
import { BenchmarkPanel } from '../../benchmarking/components/BenchmarkPanel'
import { ThemeToggle } from '../../../app/theme'
import { useTheme } from '../../../app/theme-context'

type QueryHistoryEntry = {
  sql: string
  durationMs: number
  executedAt: string
  succeeded: boolean
}

type SqlWorkspaceProps = {
  engine?: DatabaseEngineApi
}

const INITIAL_SQL = `SELECT
  current_database() AS database,
  version() AS postgres_version;`

const SAMPLE_STATEMENTS = [
  `CREATE TABLE products (
    id integer PRIMARY KEY,
    name text NOT NULL,
    category text NOT NULL,
    price numeric(10, 2) NOT NULL
  )`,
  `INSERT INTO products (id, name, category, price) VALUES
    (1, 'Mechanical Keyboard', 'Hardware', 129.00),
    (2, 'Studio Monitor', 'Hardware', 349.00),
    (3, 'Desk Mat', 'Accessories', 24.00),
    (4, 'USB-C Hub', 'Accessories', 79.00),
    (5, 'Laptop Stand', 'Accessories', 56.00)`,
  `CREATE TABLE orders (
    id integer PRIMARY KEY,
    product_id integer NOT NULL REFERENCES products(id),
    quantity integer NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  `INSERT INTO orders (id, product_id, quantity) VALUES
    (1, 1, 2),
    (2, 3, 4),
    (3, 4, 1),
    (4, 2, 1),
    (5, 5, 3)`,
] as const

function getErrorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : 'An unexpected error occurred.'
}

export function SqlWorkspace({ engine: engineProp }: SqlWorkspaceProps) {
  const { theme } = useTheme()
  const [engine] = useState(() => engineProp ?? new DatabaseEngine())
  const [sql, setSql] = useState(INITIAL_SQL)
  const [schema, setSchema] = useState<DatabaseSchema>([])
  const [result, setResult] = useState<QueryResult | null>(null)
  const [history, setHistory] = useState<QueryHistoryEntry[]>([])
  const [savedExperiments, setSavedExperiments] = useState<SavedExperiment[]>(
    [],
  )
  const [error, setError] = useState<string | null>(null)
  const [running, setRunning] = useState(false)
  const [datasetBusy, setDatasetBusy] = useState(false)
  const [snapshotBusy, setSnapshotBusy] = useState(false)
  const [loadingSchema, setLoadingSchema] = useState(true)
  const [status, setStatus] = useState('Starting browser database…')

  const hasSql = sql.trim().length > 0
  const savedExperimentCount = savedExperiments.length

  useEffect(() => {
    let active = true

    const load = async () => {
      try {
        await engine.initialize()
        const nextSchema = await engine.introspect()
        if (!active) return
        setSchema(nextSchema)
        setStatus('Database ready')
      } catch (loadError) {
        if (!active) return
        setError(getErrorMessage(loadError))
        setStatus('Database unavailable')
      } finally {
        if (active) setLoadingSchema(false)
      }
    }

    void load()
    void listExperiments()
      .then((experiments) => {
        if (active) setSavedExperiments(experiments)
      })
      .catch((storageError: unknown) => {
        if (active) setError(getErrorMessage(storageError))
      })

    return () => {
      active = false
      engine.dispose()
    }
  }, [engine])

  const refreshSchema = async () => {
    setLoadingSchema(true)
    try {
      setSchema(await engine.introspect())
    } catch (schemaError) {
      setError(getErrorMessage(schemaError))
      setSchema([])
    } finally {
      setLoadingSchema(false)
    }
  }

  const executeQuery = async () => {
    if (!hasSql || running || datasetBusy || loadingSchema || snapshotBusy)
      return
    setRunning(true)
    setError(null)
    setResult(null)
    setStatus('Executing query…')
    const executedAt = new Date().toISOString()

    try {
      const nextResult = await engine.execute(sql, {
        timeoutMs: 10_000,
        maxRows: 5_000,
      })
      setResult(nextResult)
      setHistory((entries) => [
        {
          sql,
          durationMs: nextResult.durationMs,
          executedAt,
          succeeded: true,
        },
        ...entries,
      ])
      setStatus('Query complete')
      await refreshSchema()
    } catch (queryError) {
      const message = getErrorMessage(queryError)
      setError(message)
      setHistory((entries) => [
        {
          sql,
          durationMs: 0,
          executedAt,
          succeeded: false,
        },
        ...entries,
      ])
      setStatus('Query failed')
    } finally {
      setRunning(false)
    }
  }

  const cancelQuery = async () => {
    setStatus('Cancelling query…')
    try {
      await engine.cancel()
      setError('The query was cancelled. The database worker was restarted.')
      setStatus('Database recovered')
      setResult(null)
      await refreshSchema()
    } catch (cancelError) {
      setError(getErrorMessage(cancelError))
      setStatus('Recovery failed')
    }
  }

  const loadSampleDatabase = async () => {
    setRunning(true)
    setError(null)
    setStatus('Loading sample database…')
    try {
      await engine.reset()
      for (const statement of SAMPLE_STATEMENTS) {
        await engine.execute(statement, { timeoutMs: 10_000 })
      }
      setSql(
        'SELECT p.name, p.category, p.price, o.quantity\nFROM products p\nJOIN orders o ON o.product_id = p.id\nORDER BY p.name;',
      )
      setResult(null)
      setStatus('Sample database loaded')
      await refreshSchema()
    } catch (sampleError) {
      setError(getErrorMessage(sampleError))
      setStatus('Sample load failed')
    } finally {
      setRunning(false)
    }
  }

  const resetDatabase = async () => {
    setRunning(true)
    setError(null)
    try {
      await engine.reset()
      setSchema([])
      setResult(null)
      setStatus('Database reset')
    } catch (resetError) {
      setError(getErrorMessage(resetError))
      setStatus('Reset failed')
    } finally {
      setRunning(false)
    }
  }

  const formatSql = () => {
    try {
      setSql(
        format(sql, {
          language: 'postgresql',
          keywordCase: 'upper',
          tabWidth: 2,
        }),
      )
    } catch (formatError) {
      setError(getErrorMessage(formatError))
    }
  }

  const saveCurrentExperiment = async () => {
    const now = new Date().toISOString()
    const experiment: SavedExperiment = {
      id: globalThis.crypto.randomUUID(),
      name: `Experiment ${savedExperimentCount + 1}`,
      sql,
      history,
      createdAt: now,
      updatedAt: now,
    }
    try {
      await saveExperiment(experiment)
      setSavedExperiments((experiments) => [experiment, ...experiments])
      setStatus('Experiment saved')
    } catch (saveError) {
      setError(getErrorMessage(saveError))
    }
  }

  const removeExperiment = async (id: string) => {
    try {
      await deleteExperiment(id)
      setSavedExperiments((experiments) =>
        experiments.filter((experiment) => experiment.id !== id),
      )
    } catch (deleteError) {
      setError(getErrorMessage(deleteError))
    }
  }

  const captureWorkspaceSnapshot = async (): Promise<WorkspaceSnapshot> => {
    if (
      running ||
      datasetBusy ||
      loadingSchema ||
      snapshotBusy ||
      !engine.snapshot
    ) {
      throw new Error(
        'Wait for the workspace database to be ready before benchmarking it.',
      )
    }
    setSnapshotBusy(true)
    try {
      return await engine.snapshot()
    } finally {
      setSnapshotBusy(false)
    }
  }

  const recentHistory = useMemo(() => history.slice(0, 8), [history])

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-950">
        <div className="flex min-h-14 flex-wrap items-center justify-between gap-2 px-4 py-2">
          <div className="flex items-center gap-3">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-cyan-400 text-sm font-bold text-slate-950">
              QB
            </span>
            <div>
              <h1 className="text-sm font-semibold text-white">QueryBench</h1>
              <p className="text-[11px] text-slate-500">
                PostgreSQL browser laboratory
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            <a
              href="#benchmark-heading"
              className="text-xs font-medium text-cyan-300 hover:underline"
            >
              Benchmarks
            </a>
            <WelcomeGuide />
            <ThemeToggle />
            <span
              role="status"
              aria-live="polite"
              className="hidden text-xs text-slate-500 sm:inline"
            >
              {status}
            </span>
            <span
              aria-hidden="true"
              className={`h-2 w-2 rounded-full ${error ? 'bg-red-400' : running || datasetBusy || loadingSchema || snapshotBusy ? 'bg-amber-400' : 'bg-emerald-400'}`}
            />
          </div>
        </div>
      </header>

      <main
        aria-busy={running}
        className="grid min-h-[calc(100vh-3.5rem)] lg:grid-cols-[280px_minmax(0,1fr)_280px]"
      >
        <aside className="border-b border-slate-800 bg-slate-950 lg:border-b-0 lg:border-r">
          <SchemaExplorer schema={schema} loading={loadingSchema} />
          <section
            aria-labelledby="history-heading"
            className="border-t border-slate-800"
          >
            <h2
              id="history-heading"
              className="px-4 py-3 text-xs font-semibold uppercase tracking-[0.16em] text-slate-400"
            >
              Query history
            </h2>
            <div className="px-2 pb-3">
              {recentHistory.length === 0 ? (
                <p className="px-2 py-2 text-xs text-slate-500">
                  Executed queries appear here.
                </p>
              ) : null}
              {recentHistory.map((entry) => (
                <button
                  key={`${entry.executedAt}-${entry.sql}`}
                  type="button"
                  onClick={() => setSql(entry.sql)}
                  className="block w-full rounded-lg px-3 py-2 text-left hover:bg-slate-800/70"
                >
                  <span
                    className={`block truncate font-mono text-xs ${
                      entry.succeeded ? 'text-slate-300' : 'text-red-300'
                    }`}
                  >
                    {entry.sql.replace(/\s+/g, ' ')}
                  </span>
                  <span className="mt-1 block text-[11px] text-slate-500">
                    {entry.succeeded
                      ? `${entry.durationMs.toFixed(1)} ms`
                      : 'Failed'}
                  </span>
                </button>
              ))}
            </div>
          </section>
        </aside>

        <section className="flex min-w-0 flex-col bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-4 py-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void executeQuery()}
                disabled={
                  !hasSql ||
                  running ||
                  datasetBusy ||
                  loadingSchema ||
                  snapshotBusy
                }
                className="rounded-md bg-cyan-400 px-4 py-2 text-sm font-semibold text-slate-950 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Run query
              </button>
              {running ? (
                <button
                  type="button"
                  onClick={() => void cancelQuery()}
                  className="rounded-md border border-red-500/40 px-3 py-2 text-sm text-red-300"
                >
                  Cancel & recover
                </button>
              ) : null}
              <button
                type="button"
                onClick={formatSql}
                className="rounded-md border border-slate-700 px-3 py-2 text-sm text-slate-300"
              >
                Format SQL
              </button>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void loadSampleDatabase()}
                disabled={
                  running || datasetBusy || loadingSchema || snapshotBusy
                }
                className="text-xs text-cyan-300 disabled:opacity-40"
              >
                Load sample
              </button>
              <button
                type="button"
                onClick={() => void resetDatabase()}
                disabled={
                  running || datasetBusy || loadingSchema || snapshotBusy
                }
                className="text-xs text-slate-400 disabled:opacity-40"
              >
                Reset database
              </button>
              <button
                type="button"
                onClick={() => void saveCurrentExperiment()}
                className="text-xs text-slate-400"
              >
                Save experiment
              </button>
            </div>
          </div>

          <div className="h-[42vh] min-h-72 border-b border-slate-800">
            <SqlEditor
              value={sql}
              onChange={setSql}
              onRun={() => void executeQuery()}
              theme={theme === 'dark' ? 'vs-dark' : 'vs'}
              ariaLabel="SQL editor"
            />
          </div>
          <div className="min-h-64 flex-1">
            <QueryResults result={result} error={error} running={running} />
          </div>
          <BenchmarkPanel
            workspaceSql={sql}
            workspaceBusy={
              running || datasetBusy || loadingSchema || snapshotBusy
            }
            captureWorkspaceSnapshot={captureWorkspaceSnapshot}
          />
        </section>

        <aside className="border-t border-slate-800 bg-slate-950 lg:border-l lg:border-t-0">
          <DatasetPanel
            engine={engine}
            disabled={running || loadingSchema || snapshotBusy}
            onBusyChange={(busy) => {
              setDatasetBusy(busy)
              if (busy) setResult(null)
            }}
            onDatabaseChanged={() => void refreshSchema()}
          />
          <section
            aria-labelledby="saved-heading"
            className="mt-6 border-t border-slate-800"
          >
            <h2
              id="saved-heading"
              className="px-4 py-3 text-xs font-semibold uppercase tracking-[0.16em] text-slate-400"
            >
              Saved experiments
            </h2>
            <div className="px-3 pb-4">
              {savedExperiments.length === 0 ? (
                <p className="px-1 text-xs text-slate-500">
                  No saved experiments.
                </p>
              ) : null}
              {savedExperiments.map((experiment) => (
                <div
                  key={experiment.id}
                  className="mb-2 rounded-lg border border-slate-800 p-3"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSql(experiment.sql)
                      setHistory(experiment.history)
                    }}
                    className="block w-full text-left text-sm text-slate-300"
                  >
                    {experiment.name}
                  </button>
                  <button
                    type="button"
                    onClick={() => void removeExperiment(experiment.id)}
                    className="mt-2 text-[11px] text-slate-500"
                  >
                    Delete
                  </button>
                </div>
              ))}
            </div>
          </section>
        </aside>
      </main>
    </div>
  )
}
