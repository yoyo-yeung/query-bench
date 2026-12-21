import { lazy, Suspense, useEffect, useState } from 'react'
import {
  Bar,
  BarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { DatabaseEngine } from '../../sql-execution/database/database-engine'
import type { WorkspaceSnapshot } from '../../sql-execution/database/protocol'
import { isSupportedReadOnlyQuery } from '../../correctness/correctness-verification-service'
import { SqlEditor } from '../../sql-execution/components/SqlEditor'
import { DatasetService } from '../../dataset-generation/dataset-service'

import { AiAssistantPanel } from '../../ai-assistant/components/AiAssistantPanel'
import { useTheme } from '../../../app/theme-context'
import { calculateDatasetFingerprint } from '../../dataset-generation/generation'
import {
  DatasetConfigSchema,
  type DatasetConfig,
} from '../../dataset-generation/types'
import { DATASET_TEMPLATES } from '../../dataset-generation/templates'
import {
  createDefaultCorrectnessConfig,
  type CorrectnessReport,
} from '../../correctness/types'
import { BenchmarkCancelledError, BenchmarkService } from '../benchmark-service'
import {
  deleteBenchmarkExperiment,
  exportBenchmarkCsv,
  exportBenchmarkJson,
  listBenchmarkExperiments,
  saveBenchmarkExperiment,
  type SavedBenchmarkExperiment,
} from '../benchmark-storage'
import {
  BENCHMARK_METHODOLOGY_VERSION,
  WORKSPACE_BENCHMARK_METHODOLOGY_VERSION,
  BenchmarkExperimentConfigSchema,
  PGLITE_ENGINE_VERSION,
  type BenchmarkExperimentConfig,
  type BenchmarkProgress,
  type BenchmarkRun,
  type BenchmarkStatistics,
} from '../types'

const DEFAULT_CONFIG: BenchmarkExperimentConfig = {
  name: 'Index comparison',
  description: 'Compare category filtering with and without a b-tree index.',
  datasetConfig: {
    template: 'e-commerce',
    recordCount: 100,
    seed: 42,
    distribution: 'uniform',
    skewStrength: 0,
    timestampStart: '2025-01-01T00:00:00.000Z',
    timestampEnd: '2025-12-31T23:59:59.000Z',
    cardinality: 20,
    batchSize: 250,
    allowLargeDataset: false,
  },
  datasetFingerprint: 'dset-00000000',
  baselineSql:
    "SELECT id, name FROM products WHERE category = 'Hardware' ORDER BY id",
  candidateSql:
    "SELECT id, name FROM products WHERE category = 'Hardware' ORDER BY id",
  baselineSetupSql: '',
  candidateSetupSql: 'CREATE INDEX idx_products_category ON products(category)',
  warmupIterations: 1,
  measuredIterations: 5,
  databaseEngineVersion: `PGlite ${PGLITE_ENGINE_VERSION}`,
  executionLimits: {
    queryTimeoutMs: 10_000,
    maxRows: 5_000,
  },
  methodologyVersion: BENCHMARK_METHODOLOGY_VERSION,
  alternateExecutionOrder: true,
  planCollection: {
    mode: 'estimated',
    analyzeApproved: false,
    allowDestructiveAnalyze: false,
  },
  correctnessConfig: createDefaultCorrectnessConfig({
    template: 'e-commerce',
    recordCount: 100,
    seed: 42,
    distribution: 'uniform',
    skewStrength: 0,
    timestampStart: '2025-01-01T00:00:00.000Z',
    timestampEnd: '2025-12-31T23:59:59.000Z',
    cardinality: 20,
    batchSize: 250,
    allowLargeDataset: false,
  }),
}

DEFAULT_CONFIG.datasetFingerprint = calculateDatasetFingerprint(
  DEFAULT_CONFIG.datasetConfig,
)

const JOIN_SHOWCASE: BenchmarkExperimentConfig = {
  ...DEFAULT_CONFIG,
  name: 'Join aggregation comparison',
  description: 'Compare grouping joined rows with pre-aggregating order items.',
  baselineSql:
    'SELECT p.id, count(*)::int AS items FROM products p JOIN order_items oi ON oi.product_id = p.id GROUP BY p.id ORDER BY p.id',
  candidateSql:
    'SELECT p.id, counts.items FROM products p JOIN (SELECT product_id, count(*)::int AS items FROM order_items GROUP BY product_id) counts ON counts.product_id = p.id ORDER BY p.id',
  candidateSetupSql: '',
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : 'An unexpected error occurred.'
}

function formatMs(value: number | null): string {
  return value === null ? '—' : `${value.toFixed(3)} ms`
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value, (_, nestedValue) =>
      typeof nestedValue === 'bigint' ? nestedValue.toString() : nestedValue,
    )
  } catch {
    return String(value)
  }
}

const ExecutionPlanComparison = lazy(async () => ({
  default: (
    await import('../../execution-plans/components/ExecutionPlanVisualization')
  ).ExecutionPlanComparison,
}))

type BenchmarkSource = 'generated' | 'workspace'

type BenchmarkPanelProps = {
  workspaceSql: string
  workspaceBusy: boolean
  captureWorkspaceSnapshot(): Promise<WorkspaceSnapshot>
}

export function BenchmarkPanel({
  workspaceSql,
  workspaceBusy,
  captureWorkspaceSnapshot,
}: BenchmarkPanelProps) {
  const { theme } = useTheme()
  const [baselineDatabase] = useState(() => new DatabaseEngine())
  const [candidateDatabase] = useState(() => new DatabaseEngine())
  const [service] = useState(
    () =>
      new BenchmarkService({
        baselineDatabase,
        candidateDatabase,
        baselineDatasetService: new DatasetService(baselineDatabase),
        candidateDatasetService: new DatasetService(candidateDatabase),
      }),
  )
  const [config, setConfig] =
    useState<BenchmarkExperimentConfig>(DEFAULT_CONFIG)
  const [source, setSource] = useState<BenchmarkSource>('generated')
  const [run, setRun] = useState<BenchmarkRun | null>(null)
  const [history, setHistory] = useState<SavedBenchmarkExperiment[]>([])
  const [progress, setProgress] = useState<BenchmarkProgress | null>(null)
  const [controller, setController] = useState<AbortController | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState('Ready')

  useEffect(() => {
    let active = true
    void listBenchmarkExperiments()
      .then((experiments) => {
        if (active) setHistory(experiments)
      })
      .catch((storageError: unknown) => {
        if (active) setError(getErrorMessage(storageError))
      })
    return () => {
      active = false
      baselineDatabase.dispose()
      candidateDatabase.dispose()
    }
  }, [baselineDatabase, candidateDatabase])

  const updateDatasetConfig = <Key extends keyof DatasetConfig>(
    key: Key,
    value: DatasetConfig[Key],
  ) => {
    setConfig((current) => {
      const datasetConfig = { ...current.datasetConfig, [key]: value }
      const correctnessCases = createDefaultCorrectnessConfig(datasetConfig)
      return {
        ...current,
        datasetConfig,
        datasetFingerprint: calculateDatasetFingerprint(datasetConfig),
        correctnessConfig: {
          ...current.correctnessConfig,
          testCases: correctnessCases.testCases,
        },
      }
    })
  }

  const selectSource = (nextSource: BenchmarkSource) => {
    setSource(nextSource)
    setRun(null)
    setError(null)
    setStatus('Ready')
    setConfig((current) => {
      const query = isSupportedReadOnlyQuery(workspaceSql) ? workspaceSql : ''
      const generatorConfig = DatasetConfigSchema.safeParse(
        current.datasetConfig,
      )
      const datasetConfig =
        nextSource === 'workspace' && !generatorConfig.success
          ? DEFAULT_CONFIG.datasetConfig
          : current.datasetConfig
      return {
        ...current,
        name:
          nextSource === 'workspace'
            ? 'Workspace comparison'
            : DEFAULT_CONFIG.name,
        description:
          nextSource === 'workspace'
            ? 'Compare queries against the current workspace database.'
            : DEFAULT_CONFIG.description,
        workspaceSnapshot: undefined,
        datasetConfig,
        datasetFingerprint: calculateDatasetFingerprint(datasetConfig),
        baselineSql:
          nextSource === 'workspace' ? query : DEFAULT_CONFIG.baselineSql,
        candidateSql:
          nextSource === 'workspace' ? query : DEFAULT_CONFIG.candidateSql,
        baselineSetupSql: '',
        candidateSetupSql:
          nextSource === 'workspace' ? '' : DEFAULT_CONFIG.candidateSetupSql,
        correctnessConfig: {
          ...current.correctnessConfig,
          testCases: createDefaultCorrectnessConfig(datasetConfig).testCases,
        },
      }
    })
  }

  const startBenchmark = async (nextConfig = config, nextSource = source) => {
    if (controller || (nextSource === 'workspace' && workspaceBusy)) return
    setSource(nextSource)
    const parsed = BenchmarkExperimentConfigSchema.safeParse(nextConfig)
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Invalid benchmark config.')
      return
    }

    setConfig(parsed.data)
    const abortController = new AbortController()
    setController(abortController)
    setRun(null)
    setError(null)
    setProgress(null)
    setStatus(
      nextSource === 'workspace'
        ? 'Capturing workspace…'
        : 'Running benchmark…',
    )
    try {
      const snapshot =
        nextSource === 'workspace'
          ? await captureWorkspaceSnapshot()
          : undefined
      if (abortController.signal.aborted) throw new BenchmarkCancelledError()
      setStatus('Running benchmark…')
      const nextRun = await service.run(parsed.data, {
        workspaceSnapshot: snapshot,
        signal: abortController.signal,
        onProgress: setProgress,
      })
      setRun(nextRun)
      setStatus('Benchmark complete')
      await saveCurrentRun(nextRun)
    } catch (runError) {
      if (runError instanceof BenchmarkCancelledError) {
        setStatus('Benchmark cancelled')
      } else {
        setError(getErrorMessage(runError))
        setStatus('Benchmark failed')
      }
    } finally {
      baselineDatabase.dispose()
      candidateDatabase.dispose()
      setController(null)
      setProgress(null)
    }
  }

  const saveCurrentRun = async (nextRun: BenchmarkRun) => {
    const now = new Date().toISOString()
    const saved: SavedBenchmarkExperiment = {
      id: nextRun.id,
      name: nextRun.config.name,
      config: nextRun.config,
      run: nextRun,
      createdAt: now,
      updatedAt: now,
    }
    try {
      await saveBenchmarkExperiment(saved)
      setHistory((experiments) => [saved, ...experiments])
    } catch (saveError) {
      setError(getErrorMessage(saveError))
    }
  }

  const removeExperiment = async (id: string) => {
    try {
      await deleteBenchmarkExperiment(id)
      setHistory((experiments) =>
        experiments.filter((experiment) => experiment.id !== id),
      )
    } catch (deleteError) {
      setError(getErrorMessage(deleteError))
    }
  }

  const exportRun = (format: 'json' | 'csv') => {
    if (!run) return
    const blob =
      format === 'json' ? exportBenchmarkJson(run) : exportBenchmarkCsv(run)
    downloadBlob(
      blob,
      `query-bench-${run.config.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')}.${format}`,
    )
  }

  const chartData = run
    ? [
        {
          name: 'Baseline',
          meanMs: run.summary.baseline.meanMs,
        },
        {
          name: 'Candidate',
          meanMs: run.summary.candidate.meanMs,
        },
      ]
    : []

  return (
    <section
      aria-labelledby="benchmark-heading"
      className="border-t border-slate-800 bg-slate-900 px-4 py-5"
    >
      <div className="flex items-center justify-between">
        <div>
          <h2
            id="benchmark-heading"
            className="text-sm font-semibold text-white"
          >
            SQL performance benchmark
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Real PGlite execution · warm-ups excluded · setup measured
            separately
          </p>
        </div>
        <span
          role="status"
          aria-live="polite"
          className="text-xs text-slate-500"
        >
          {status}
        </span>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <span className="text-xs text-slate-400">Run a showcase</span>
        {[DEFAULT_CONFIG, JOIN_SHOWCASE].map((showcase) => (
          <button
            key={showcase.name}
            type="button"
            disabled={controller !== null}
            onClick={() => void startBenchmark(showcase, 'generated')}
            className="rounded-md border border-cyan-400/40 px-3 py-2 text-xs text-cyan-300 disabled:opacity-40"
          >
            {showcase.name}
          </button>
        ))}
      </div>
      <div className="mt-4 rounded-lg border border-slate-700 bg-slate-950 p-3">
        <label className="block text-xs font-medium text-slate-300">
          Benchmark data source
          <select
            value={source}
            disabled={controller !== null}
            onChange={(event) =>
              selectSource(
                event.target.value === 'workspace' ? 'workspace' : 'generated',
              )
            }
            className="mt-1 w-full rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-200 sm:max-w-xs"
          >
            <option value="generated">Generated dataset template</option>
            <option value="workspace">Current workspace tables</option>
          </select>
        </label>
        {source === 'workspace' ? (
          <>
            <p className="mt-2 text-xs leading-5 text-slate-400">
              Each run takes a fresh snapshot of your current workspace tables,
              data and indexes. Both variants receive independent copies.
              Correctness is checked against this snapshot.
            </p>
            <button
              type="button"
              disabled={
                controller !== null || !isSupportedReadOnlyQuery(workspaceSql)
              }
              onClick={() =>
                setConfig((current) => ({
                  ...current,
                  baselineSql: workspaceSql,
                  candidateSql: workspaceSql,
                }))
              }
              className="mt-2 rounded-md border border-slate-700 px-3 py-2 text-xs text-cyan-300 disabled:opacity-40"
            >
              Use current workspace query
            </button>
          </>
        ) : null}
      </div>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <label className="text-xs text-slate-400">
          Experiment name
          <input
            value={config.name}
            onChange={(event) =>
              setConfig((current) => ({
                ...current,
                name: event.target.value,
              }))
            }
            className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-200"
          />
        </label>
        <label className="text-xs text-slate-400">
          Description
          <input
            value={config.description}
            onChange={(event) =>
              setConfig((current) => ({
                ...current,
                description: event.target.value,
              }))
            }
            className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-200"
          />
        </label>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {source === 'generated' ? (
          <>
            <label className="text-xs text-slate-400">
              Dataset template
              <select
                value={config.datasetConfig.template}
                onChange={(event) =>
                  updateDatasetConfig(
                    'template',
                    event.target.value as DatasetConfig['template'],
                  )
                }
                className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-slate-200"
              >
                <option value="e-commerce">E-commerce</option>
                <option value="inventory">Inventory</option>
                <option value="event-analytics">Event analytics</option>
              </select>
            </label>
            <label className="text-xs text-slate-400">
              Records
              <input
                type="number"
                min="1"
                max="100000"
                value={config.datasetConfig.recordCount}
                onChange={(event) =>
                  updateDatasetConfig('recordCount', Number(event.target.value))
                }
                className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-slate-200"
              />
            </label>
            <label className="text-xs text-slate-400">
              Seed
              <input
                type="number"
                min="0"
                value={config.datasetConfig.seed}
                onChange={(event) =>
                  updateDatasetConfig('seed', Number(event.target.value))
                }
                className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-slate-200"
              />
            </label>
          </>
        ) : null}
        <label className="text-xs text-slate-400">
          Warm-ups
          <input
            type="number"
            min="0"
            max="20"
            value={config.warmupIterations}
            onChange={(event) =>
              setConfig((current) => ({
                ...current,
                warmupIterations: Number(event.target.value),
              }))
            }
            className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-slate-200"
          />
        </label>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-xs text-slate-400">
          Measured iterations
          <input
            type="number"
            min="1"
            max="100"
            value={config.measuredIterations}
            onChange={(event) =>
              setConfig((current) => ({
                ...current,
                measuredIterations: Number(event.target.value),
              }))
            }
            className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-slate-200"
          />
        </label>
        <label className="text-xs text-slate-400">
          Query timeout (ms)
          <input
            type="number"
            min="100"
            max="120000"
            value={config.executionLimits.queryTimeoutMs}
            onChange={(event) =>
              setConfig((current) => ({
                ...current,
                executionLimits: {
                  ...current.executionLimits,
                  queryTimeoutMs: Number(event.target.value),
                },
              }))
            }
            className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-slate-200"
          />
        </label>
        <label className="text-xs text-slate-400">
          Max result rows
          <input
            type="number"
            min="1"
            max="100000"
            value={config.executionLimits.maxRows}
            onChange={(event) =>
              setConfig((current) => ({
                ...current,
                executionLimits: {
                  ...current.executionLimits,
                  maxRows: Number(event.target.value),
                },
              }))
            }
            className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-slate-200"
          />
        </label>
        <label className="flex items-center gap-2 pt-5 text-xs text-slate-400">
          <input
            type="checkbox"
            checked={config.alternateExecutionOrder}
            onChange={(event) =>
              setConfig((current) => ({
                ...current,
                alternateExecutionOrder: event.target.checked,
              }))
            }
            className="accent-cyan-400"
          />
          Alternate execution order
        </label>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <label className="text-xs text-slate-400">
          Plan collection
          <select
            value={config.planCollection.mode}
            onChange={(event) =>
              setConfig((current) => ({
                ...current,
                planCollection: {
                  ...current.planCollection,
                  mode: event.target.value as 'estimated' | 'analyzed',
                },
              }))
            }
            className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-slate-200"
          >
            <option value="estimated">Estimated EXPLAIN</option>
            <option value="analyzed">EXPLAIN ANALYZE</option>
          </select>
        </label>
        <label className="flex items-center gap-2 pt-5 text-xs text-slate-400">
          <input
            type="checkbox"
            checked={config.planCollection.analyzeApproved}
            disabled={config.planCollection.mode !== 'analyzed'}
            onChange={(event) =>
              setConfig((current) => ({
                ...current,
                planCollection: {
                  ...current.planCollection,
                  analyzeApproved: event.target.checked,
                },
              }))
            }
            className="accent-cyan-400 disabled:opacity-40"
          />
          Approve ANALYZE execution
        </label>
        <label className="flex items-center gap-2 pt-5 text-xs text-slate-400">
          <input
            type="checkbox"
            checked={config.planCollection.allowDestructiveAnalyze}
            disabled={
              config.planCollection.mode !== 'analyzed' ||
              !config.planCollection.analyzeApproved
            }
            onChange={(event) =>
              setConfig((current) => ({
                ...current,
                planCollection: {
                  ...current.planCollection,
                  allowDestructiveAnalyze: event.target.checked,
                },
              }))
            }
            className="accent-cyan-400 disabled:opacity-40"
          />
          Allow destructive ANALYZE
        </label>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <label className="flex items-center gap-2 pt-5 text-xs text-slate-400">
          <input
            type="checkbox"
            checked={config.correctnessConfig.enabled}
            onChange={(event) =>
              setConfig((current) => ({
                ...current,
                correctnessConfig: {
                  ...current.correctnessConfig,
                  enabled: event.target.checked,
                },
              }))
            }
            className="accent-cyan-400"
          />
          Verify query correctness
        </label>
        <label className="text-xs text-slate-400">
          Comparison semantics
          <select
            value={config.correctnessConfig.comparison.mode}
            disabled={!config.correctnessConfig.enabled}
            onChange={(event) =>
              setConfig((current) => ({
                ...current,
                correctnessConfig: {
                  ...current.correctnessConfig,
                  comparison: {
                    ...current.correctnessConfig.comparison,
                    mode: event.target.value as 'ordered' | 'multiset',
                  },
                },
              }))
            }
            className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-slate-200 disabled:opacity-40"
          >
            <option value="multiset">Order-independent multiset</option>
            <option value="ordered">Ordered rows</option>
          </select>
        </label>
        <label className="text-xs text-slate-400">
          Floating tolerance
          <input
            type="number"
            min="0"
            max="1"
            step="0.000001"
            value={config.correctnessConfig.comparison.floatingTolerance}
            disabled={!config.correctnessConfig.enabled}
            onChange={(event) =>
              setConfig((current) => ({
                ...current,
                correctnessConfig: {
                  ...current.correctnessConfig,
                  comparison: {
                    ...current.correctnessConfig.comparison,
                    floatingTolerance: Number(event.target.value),
                  },
                },
              }))
            }
            className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-slate-200 disabled:opacity-40"
          />
        </label>
      </div>
      <p className="mt-2 text-[11px] text-slate-500">
        {source === 'workspace'
          ? '1 captured workspace case'
          : `${config.correctnessConfig.testCases.length} controlled dataset cases`}{' '}
        · finite tests do not prove mathematical equivalence
      </p>

      <div className="mt-4 grid gap-3 lg:grid-cols-2">
        <div>
          <p className="mb-2 text-xs font-medium text-slate-300">
            Baseline SQL
          </p>
          <div className="h-56 overflow-hidden rounded-lg border border-slate-700">
            <SqlEditor
              value={config.baselineSql}
              onChange={(sql) =>
                setConfig((current) => ({ ...current, baselineSql: sql }))
              }
              onRun={() => {}}
              theme={theme === 'dark' ? 'vs-dark' : 'vs'}
              ariaLabel="Baseline SQL"
            />
          </div>
          <label className="mt-2 block text-xs text-slate-400">
            Baseline setup SQL
            <textarea
              value={config.baselineSetupSql}
              onChange={(event) =>
                setConfig((current) => ({
                  ...current,
                  baselineSetupSql: event.target.value,
                }))
              }
              rows={2}
              className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-200"
            />
          </label>
        </div>
        <div>
          <p className="mb-2 text-xs font-medium text-slate-300">
            Candidate SQL
          </p>
          <div className="h-56 overflow-hidden rounded-lg border border-slate-700">
            <SqlEditor
              value={config.candidateSql}
              onChange={(sql) =>
                setConfig((current) => ({ ...current, candidateSql: sql }))
              }
              onRun={() => {}}
              theme={theme === 'dark' ? 'vs-dark' : 'vs'}
              ariaLabel="Candidate SQL"
            />
          </div>
          <label className="mt-2 block text-xs text-slate-400">
            Candidate setup SQL
            <textarea
              value={config.candidateSetupSql}
              onChange={(event) =>
                setConfig((current) => ({
                  ...current,
                  candidateSetupSql: event.target.value,
                }))
              }
              rows={2}
              className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-200"
            />
          </label>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={
            controller !== null || (source === 'workspace' && workspaceBusy)
          }
          onClick={() => void startBenchmark()}
          className="rounded-md bg-cyan-400 px-4 py-2 text-sm font-semibold text-slate-950 disabled:opacity-40"
        >
          Start benchmark
        </button>
        {controller ? (
          <button
            type="button"
            onClick={() => controller.abort()}
            className="rounded-md border border-red-500/40 px-3 py-2 text-sm text-red-300"
          >
            Cancel
          </button>
        ) : null}
        {run ? (
          <>
            <button
              type="button"
              onClick={() => exportRun('json')}
              className="rounded-md border border-slate-700 px-3 py-2 text-xs text-slate-300"
            >
              Export JSON
            </button>
            <button
              type="button"
              onClick={() => exportRun('csv')}
              className="rounded-md border border-slate-700 px-3 py-2 text-xs text-slate-300"
            >
              Export CSV
            </button>
          </>
        ) : null}
      </div>

      {progress ? (
        <div className="mt-4">
          <div className="mb-1 flex justify-between text-xs text-slate-500">
            <span>{progress.message}</span>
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

      {error ? (
        <p role="alert" className="mt-3 text-xs text-red-300">
          {error}
        </p>
      ) : null}

      {run ? (
        <div className="mt-5 space-y-5">
          <BenchmarkSummaryView run={run} />
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-lg border border-slate-800 p-3">
              <p className="mb-3 text-xs font-medium text-slate-300">
                Mean worker-observed query duration
              </p>
              <div className="h-48">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData}>
                    <XAxis dataKey="name" stroke="#64748b" />
                    <YAxis stroke="#64748b" />
                    <Tooltip
                      contentStyle={{
                        background: '#020617',
                        border: '1px solid #334155',
                      }}
                    />
                    <Bar dataKey="meanMs" fill="#22d3ee" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
            <RawMeasurementsView run={run} />
          </div>
          <CorrectnessReportView report={run.correctness} />
          <Suspense fallback={<p>Loading execution plans…</p>}>
            <ExecutionPlanComparison
              baseline={run.plans.baseline}
              candidate={run.plans.candidate}
            />
          </Suspense>
        </div>
      ) : null}

      {source === 'generated' ? (
        <AiAssistantPanel
          schema={DATASET_TEMPLATES[config.datasetConfig.template].tables.map(
            (table) => ({
              schemaName: 'public',
              tableName: table.name,
              tableType: 'BASE TABLE',
              columns: table.columns.map((column, index) => ({
                name: column.name,
                dataType: column.type,
                isNullable: column.nullable,
                defaultValue: null,
                ordinalPosition: index + 1,
              })),
            }),
          )}
          baselineSql={config.baselineSql}
          onApplyProposal={(proposal) => {
            setConfig((current) => ({
              ...current,
              candidateSql: proposal.candidateSql,
              candidateSetupSql: proposal.setupSql ?? '',
            }))
            setStatus('AI proposal applied; run benchmark to verify')
          }}
        />
      ) : null}

      {history.length > 0 ? (
        <div className="mt-5 border-t border-slate-800 pt-4">
          <p className="mb-2 text-xs font-medium text-slate-400">
            Experiment history
          </p>
          {history.map((experiment) => (
            <div
              key={experiment.id}
              className="mb-2 flex items-center justify-between rounded-lg border border-slate-800 p-3"
            >
              <button
                type="button"
                disabled={controller !== null}
                onClick={() => {
                  setConfig(experiment.config)
                  setSource(
                    experiment.config.workspaceSnapshot
                      ? 'workspace'
                      : 'generated',
                  )
                  setRun(experiment.run)
                }}
                className="text-left text-xs text-slate-300"
              >
                {experiment.name}
              </button>
              <button
                type="button"
                onClick={() => void removeExperiment(experiment.id)}
                className="text-[10px] text-slate-500"
              >
                Delete
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  )
}

function BenchmarkSummaryView({ run }: { run: BenchmarkRun }) {
  const summary = run.summary
  return (
    <div>
      {run.config.workspaceSnapshot ? (
        <p className="mb-3 text-xs text-slate-400">
          Workspace snapshot ·{' '}
          {new Date(run.config.workspaceSnapshot.capturedAt).toLocaleString()} ·{' '}
          {(run.config.workspaceSnapshot.sizeBytes / (1024 * 1024)).toFixed(2)}{' '}
          MiB
        </p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <StatisticsCard title="Baseline" statistics={summary.baseline} />
        <StatisticsCard title="Candidate" statistics={summary.candidate} />
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <Metric
          label="Speedup ratio"
          value={
            summary.speedupRatio === null
              ? '—'
              : `${summary.speedupRatio.toFixed(3)}x`
          }
        />
        <Metric
          label="Percentage change"
          value={
            summary.percentageChange === null
              ? '—'
              : `${summary.percentageChange.toFixed(2)}%`
          }
        />
        <Metric
          label="Measured result mismatches"
          value={String(summary.resultMismatchCount)}
        />
        <Metric
          label="Verified improvement"
          value={
            run.config.methodologyVersion <
            (run.config.workspaceSnapshot
              ? WORKSPACE_BENCHMARK_METHODOLOGY_VERSION
              : BENCHMARK_METHODOLOGY_VERSION)
              ? 'Re-run required'
              : summary.candidateVerifiedImprovement
                ? 'Yes'
                : 'No'
          }
        />
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Metric
          label="Baseline setup"
          value={`${summary.baselinePreparation.setupDurationMs.toFixed(3)} ms`}
        />
        <Metric
          label="Candidate setup"
          value={`${summary.candidatePreparation.setupDurationMs.toFixed(3)} ms`}
        />
      </div>
      {run.failures.length > 0 ? (
        <div
          role="alert"
          className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3"
        >
          <p className="text-xs font-medium text-amber-300">
            {run.failures.length} recorded failure(s)
          </p>
          {run.failures.slice(0, 3).map((failure) => (
            <p
              key={`${failure.variant}-${failure.phase}-${failure.occurredAt}`}
              className="mt-1 text-[11px] text-amber-200"
            >
              {failure.variant} {failure.phase}: {failure.message}
            </p>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function CorrectnessReportView({ report }: { report: CorrectnessReport }) {
  const statusClass =
    report.status === 'passed'
      ? 'text-emerald-300'
      : report.status === 'failed'
        ? 'text-red-300'
        : 'text-amber-300'

  return (
    <section className="mt-5 border-t border-slate-800 pt-4">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
          Correctness verification
        </h3>
        <span className={`text-xs font-medium ${statusClass}`}>
          {report.status}
        </span>
      </div>
      <p className="mt-2 text-[11px] leading-5 text-slate-500">
        {report.limitation}
      </p>
      <div className="mt-3 grid gap-2 sm:grid-cols-4">
        <Metric label="Passed" value={String(report.passedCount)} />
        <Metric label="Failed" value={String(report.failedCount)} />
        <Metric label="Inconclusive" value={String(report.inconclusiveCount)} />
        <Metric label="Unsupported" value={String(report.unsupportedCount)} />
      </div>
      {report.testCases.map((testCase) => (
        <details
          key={testCase.testCase.id}
          className="mt-3 rounded-lg border border-slate-800"
        >
          <summary className="cursor-pointer px-3 py-2 text-xs text-slate-300">
            {testCase.testCase.label} · {testCase.status}
          </summary>
          <div className="border-t border-slate-800 px-3 py-3 text-[11px] text-slate-500">
            <p>
              {testCase.testCase.workspaceSnapshot
                ? `Workspace snapshot · captured ${new Date(testCase.testCase.workspaceSnapshot.capturedAt).toLocaleString()}`
                : `Dataset: ${testCase.testCase.datasetConfig.template} · ${testCase.testCase.datasetConfig.recordCount} records · seed ${testCase.testCase.datasetConfig.seed}`}
            </p>
            {testCase.reason ? (
              <p className="mt-2 text-amber-300">{testCase.reason}</p>
            ) : null}
            {testCase.baselineError ? (
              <p className="mt-2 text-red-300">
                Baseline error: {testCase.baselineError}
              </p>
            ) : null}
            {testCase.candidateError ? (
              <p className="mt-2 text-red-300">
                Candidate error: {testCase.candidateError}
              </p>
            ) : null}
            {testCase.comparison ? (
              <div className="mt-2">
                <p>
                  Rows: {testCase.comparison.baselineRowCount} baseline /{' '}
                  {testCase.comparison.candidateRowCount} candidate
                </p>
                <p>
                  Row count difference: {testCase.comparison.rowCountDifference}
                </p>
                <p>
                  Missing: {testCase.comparison.missingRows.length} ·
                  Unexpected: {testCase.comparison.unexpectedRows.length} ·
                  Differing: {testCase.comparison.differingRows.length}
                </p>
                {testCase.comparison.columnDifferences.length > 0 ? (
                  <p>
                    Schema differences:{' '}
                    {testCase.comparison.columnDifferences
                      .map((difference) => difference.column)
                      .join(', ')}
                  </p>
                ) : null}
                {testCase.comparison.missingRows.length > 0 ? (
                  <p className="mt-2">
                    Missing rows:{' '}
                    {testCase.comparison.missingRows
                      .slice(0, 3)
                      .map((row) => safeJson(row.baselineRow ?? {}))
                      .join(' · ')}
                  </p>
                ) : null}
                {testCase.comparison.unexpectedRows.length > 0 ? (
                  <p className="mt-2">
                    Unexpected rows:{' '}
                    {testCase.comparison.unexpectedRows
                      .slice(0, 3)
                      .map((row) => safeJson(row.candidateRow ?? {}))
                      .join(' · ')}
                  </p>
                ) : null}
                {testCase.comparison.differingRows.length > 0 ? (
                  <p className="mt-2">
                    Differing values:{' '}
                    {testCase.comparison.differingRows
                      .slice(0, 3)
                      .flatMap((row) =>
                        row.valueDifferences.map(
                          (difference) =>
                            `${difference.column}: ${String(difference.baselineValue)} → ${String(difference.candidateValue)}`,
                        ),
                      )
                      .join(' · ')}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        </details>
      ))}
    </section>
  )
}

function StatisticsCard({
  title,
  statistics,
}: {
  title: string
  statistics: BenchmarkStatistics
}) {
  return (
    <div className="rounded-lg border border-slate-800 p-3">
      <p className="text-xs font-medium text-slate-300">{title}</p>
      <p className="mt-1 text-[11px] text-slate-500">
        {statistics.validCount}/{statistics.sampleCount} valid ·{' '}
        {statistics.failureCount} failed
      </p>
      <div className="mt-3 grid grid-cols-2 gap-2 text-[11px]">
        <Metric label="Minimum" value={formatMs(statistics.minimumMs)} />
        <Metric label="Maximum" value={formatMs(statistics.maximumMs)} />
        <Metric label="Mean" value={formatMs(statistics.meanMs)} />
        <Metric label="Median" value={formatMs(statistics.medianMs)} />
        <Metric
          label="Std dev"
          value={formatMs(statistics.standardDeviationMs)}
        />
        <Metric label="P95" value={formatMs(statistics.p95Ms)} />
      </div>
    </div>
  )
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[10px] uppercase tracking-wide text-slate-500">
        {label}
      </p>
      <p className="mt-1 text-xs text-slate-300">{value}</p>
    </div>
  )
}

function RawMeasurementsView({ run }: { run: BenchmarkRun }) {
  return (
    <div className="overflow-auto rounded-lg border border-slate-800">
      <table className="w-full text-left text-[11px]">
        <thead className="sticky top-0 bg-slate-950">
          <tr>
            {[
              'Variant',
              'Iteration',
              'Phase',
              'Worker query',
              'Elapsed',
              'Status',
            ].map((header) => (
              <th
                key={header}
                className="border-b border-slate-800 px-3 py-2 font-medium text-slate-400"
              >
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {run.rawMeasurements.map((measurement, index) => (
            <tr
              key={`${measurement.variant}-${measurement.iteration}-${measurement.phase}-${index}`}
              className="border-b border-slate-800/70"
            >
              <td className="px-3 py-2 text-slate-300">
                {measurement.variant}
              </td>
              <td className="px-3 py-2 text-slate-500">
                {measurement.iteration}
              </td>
              <td className="px-3 py-2 text-slate-500">{measurement.phase}</td>
              <td className="px-3 py-2 text-slate-300">
                {measurement.engineDurationMs?.toFixed(3) ?? '—'}
              </td>
              <td className="px-3 py-2 text-slate-300">
                {measurement.clientElapsedMs?.toFixed(3) ?? '—'}
              </td>
              <td
                className={
                  measurement.status === 'success'
                    ? 'px-3 py-2 text-emerald-300'
                    : 'px-3 py-2 text-red-300'
                }
              >
                {measurement.status}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
