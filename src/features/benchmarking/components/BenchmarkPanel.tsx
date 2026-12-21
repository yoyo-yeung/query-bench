import { useEffect, useState } from 'react'
import {
  Bar,
  BarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { DatabaseEngine } from '../../sql-execution/database/database-engine'
import { SqlEditor } from '../../sql-execution/components/SqlEditor'
import { DatasetService } from '../../dataset-generation/dataset-service'
import { ExecutionPlanComparison } from '../../execution-plans/components/ExecutionPlanVisualization'
import { calculateDatasetFingerprint } from '../../dataset-generation/generation'
import type { DatasetConfig } from '../../dataset-generation/types'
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
}

DEFAULT_CONFIG.datasetFingerprint = calculateDatasetFingerprint(
  DEFAULT_CONFIG.datasetConfig,
)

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

export function BenchmarkPanel() {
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
      return {
        ...current,
        datasetConfig,
        datasetFingerprint: calculateDatasetFingerprint(datasetConfig),
      }
    })
  }

  const startBenchmark = async () => {
    const parsed = BenchmarkExperimentConfigSchema.safeParse(config)
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Invalid benchmark config.')
      return
    }

    const abortController = new AbortController()
    setController(abortController)
    setRun(null)
    setError(null)
    setProgress(null)
    setStatus('Running benchmark…')
    try {
      const nextRun = await service.run(parsed.data, {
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
          meanMs: run.summary.baseline.meanMs ?? 0,
        },
        {
          name: 'Candidate',
          meanMs: run.summary.candidate.meanMs ?? 0,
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
        <span className="text-xs text-slate-500">{status}</span>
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
          disabled={controller !== null}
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
                Mean engine-reported timing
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
          <ExecutionPlanComparison
            baseline={run.plans.baseline}
            candidate={run.plans.candidate}
          />
        </div>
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
                onClick={() => {
                  setConfig(experiment.config)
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
          label="Result mismatches"
          value={String(summary.resultMismatchCount)}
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
              'Engine',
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
