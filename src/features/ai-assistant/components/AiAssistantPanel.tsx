import { useEffect, useMemo, useState } from 'react'
import type { DatabaseEngineApi } from '../../sql-execution/database/database-engine'
import type { ExecutionPlan } from '../../execution-plans/types'
import type { BenchmarkSummary } from '../../benchmarking/types'
import type { CorrectnessReport } from '../../correctness/types'
import { OpenRouterClient } from '../openrouter-client'
import { OptimizationService } from '../optimization-service'
import type { AcceptedOptimizationProposal } from '../optimization-service'
import type { AIContext, OpenRouterModel, OptimizationProposal } from '../types'

type AiAssistantPanelProps = {
  database: DatabaseEngineApi
  baselineSql: string
  executionPlan: ExecutionPlan | null
  benchmarkSummary: BenchmarkSummary | null
  correctness: CorrectnessReport | null
  onApplyProposal(proposal: AcceptedOptimizationProposal): void
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : 'An unexpected OpenRouter error occurred.'
}

export function AiAssistantPanel({
  database,
  baselineSql,
  executionPlan,
  benchmarkSummary,
  correctness,
  onApplyProposal,
}: AiAssistantPanelProps) {
  const [client] = useState(() => new OpenRouterClient())
  const [service] = useState(() => new OptimizationService(client))
  const [apiKey, setApiKey] = useState('')
  const [models, setModels] = useState<OpenRouterModel[]>([])
  const [model, setModel] = useState('openrouter/free')
  const [proposals, setProposals] = useState<OptimizationProposal[]>([])
  const [pendingProposal, setPendingProposal] =
    useState<OptimizationProposal | null>(null)
  const [controller, setController] = useState<AbortController | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState('AI optional')

  useEffect(() => {
    let active = true
    void client
      .listAvailableModels()
      .then((available) => {
        if (active) setModels(available)
      })
      .catch((modelError: unknown) => {
        if (active) setError(getErrorMessage(modelError))
      })
    return () => {
      active = false
      client.clearApiKey()
    }
  }, [client])

  const modelOptions = useMemo(() => {
    const options = [...models]
    if (!options.some((candidate) => candidate.id === model)) {
      options.unshift({
        id: model,
        name: model,
        context_length: 200_000,
        pricing: { prompt: '0', completion: '0' },
        supported_parameters: ['structured_outputs'],
        endpoints: ['/api/v1/chat/completions'],
      })
    }
    return options
  }, [model, models])

  const request = async () => {
    setError(null)
    setProposals([])
    setPendingProposal(null)
    setStatus('Gathering context…')
    const abortController = new AbortController()
    setController(abortController)
    client.setApiKey(apiKey)

    try {
      const schema = await database.introspect()
      const indexes = await database.introspectIndexes?.()
      const context: AIContext = {
        baselineSql,
        schema,
        indexes: indexes ?? [],
        executionPlan,
        benchmarkSummary,
        correctness,
        includeRawRows: false,
      }
      setStatus('Requesting OpenRouter proposals…')
      const next = await service.requestProposals(
        context,
        {
          model,
          timeoutMs: 30_000,
        },
        abortController.signal,
      )
      setProposals(next)
      setStatus(`${next.length} proposal(s) ready for review`)
    } catch (requestError) {
      setError(getErrorMessage(requestError))
      setStatus('Request failed')
    } finally {
      setController(null)
    }
  }

  const confirm = () => {
    if (!pendingProposal) return
    try {
      const accepted = service.confirmProposal(pendingProposal, true)
      onApplyProposal(accepted)
      setPendingProposal(null)
      setStatus('Proposal applied; run benchmark to verify')
    } catch (confirmError) {
      setError(getErrorMessage(confirmError))
    }
  }

  return (
    <section
      aria-labelledby="ai-assistant-heading"
      className="mt-5 border-t border-slate-800 pt-4"
    >
      <div className="flex items-center justify-between">
        <div>
          <h3
            id="ai-assistant-heading"
            className="text-xs font-semibold uppercase tracking-wide text-slate-400"
          >
            Optional AI optimisation assistant
          </h3>
          <p className="mt-1 text-[11px] text-slate-500">
            OpenRouter · user-provided key · in-memory only
          </p>
        </div>
        <span
          role="status"
          aria-live="polite"
          className="text-[11px] text-slate-500"
        >
          {status}
        </span>
      </div>

      <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
        <p className="text-[11px] leading-5 text-amber-200">
          QueryBench sends schema, existing indexes, execution plan, benchmark
          statistics, correctness results, and the baseline SQL to OpenRouter.
          Raw table contents are never sent by default. The model cannot execute
          tools or JavaScript. Review every proposal before applying it.
        </p>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="text-xs text-slate-400">
          OpenRouter API key
          <input
            type="password"
            autoComplete="off"
            value={apiKey}
            onChange={(event) => {
              setApiKey(event.target.value)
              client.setApiKey(event.target.value)
            }}
            placeholder="sk-or-v1-..."
            className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-200"
          />
        </label>
        <label className="text-xs text-slate-400">
          Compatible free model
          <select
            value={model}
            onChange={(event) => setModel(event.target.value)}
            className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-200"
          >
            {modelOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {option.name} · free
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="mt-3 flex gap-2">
        <button
          type="button"
          disabled={controller !== null || apiKey.trim().length === 0}
          onClick={() => void request()}
          className="rounded-md bg-cyan-400 px-3 py-2 text-xs font-semibold text-slate-950 disabled:opacity-40"
        >
          Analyse with AI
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
      </div>

      {error ? (
        <p role="alert" className="mt-3 text-xs text-red-300">
          {error}
        </p>
      ) : null}

      {proposals.map((proposal, index) => (
        <article
          key={`${proposal.title}-${index}`}
          className="mt-3 rounded-lg border border-slate-800 p-3"
        >
          <p className="text-xs font-medium text-slate-300">{proposal.title}</p>
          <p className="mt-2 text-[11px] leading-5 text-slate-500">
            {proposal.explanation}
          </p>
          <pre className="mt-3 max-h-40 overflow-auto rounded-md bg-slate-950 p-3 text-[11px] text-cyan-300">
            {proposal.candidateSql}
          </pre>
          {proposal.setupSql ? (
            <pre className="mt-2 max-h-32 overflow-auto rounded-md bg-slate-950 p-3 text-[11px] text-amber-300">
              {proposal.setupSql}
            </pre>
          ) : null}
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <ProposalList title="Assumptions" values={proposal.assumptions} />
            <ProposalList
              title="Expected characteristics"
              values={proposal.expectedPerformanceCharacteristics}
            />
            <ProposalList
              title="Trade-offs"
              values={proposal.potentialTradeoffs}
            />
          </div>
          <button
            type="button"
            onClick={() => setPendingProposal(proposal)}
            className="mt-3 rounded-md border border-cyan-400/40 px-3 py-2 text-xs text-cyan-300"
          >
            Review & apply
          </button>
        </article>
      ))}

      {pendingProposal ? (
        <div
          role="dialog"
          aria-label="Confirm AI proposal"
          className="mt-3 rounded-lg border border-cyan-400/40 bg-cyan-400/10 p-3"
        >
          <p className="text-xs font-medium text-cyan-200">
            Apply "{pendingProposal.title}"?
          </p>
          <p className="mt-1 text-[11px] leading-5 text-slate-400">
            This replaces the candidate SQL and setup SQL. It does not run
            correctness or performance tests automatically.
          </p>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={confirm}
              className="rounded-md bg-cyan-400 px-3 py-2 text-xs font-semibold text-slate-950"
            >
              Confirm and apply
            </button>
            <button
              type="button"
              onClick={() => setPendingProposal(null)}
              className="rounded-md border border-slate-700 px-3 py-2 text-xs text-slate-300"
            >
              Reject
            </button>
          </div>
        </div>
      ) : null}
    </section>
  )
}

function ProposalList({ title, values }: { title: string; values: string[] }) {
  return (
    <div>
      <p className="text-[10px] uppercase tracking-wide text-slate-500">
        {title}
      </p>
      <ul className="mt-1 list-disc pl-4 text-[10px] leading-4 text-slate-400">
        {values.map((value) => (
          <li key={value}>{value}</li>
        ))}
      </ul>
    </div>
  )
}
