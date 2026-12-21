import { useMemo, useState } from 'react'
import {
  Background,
  Controls,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { compareExecutionPlans, generatePlanInsights } from '../insights'
import type { ExecutionPlan, ExecutionPlanNode, PlanFinding } from '../types'

type PlanNodeData = {
  node: ExecutionPlanNode
  expanded: boolean
  onToggle(id: string): void
}

type PlanFlowNode = Node<PlanNodeData, 'plan-node'>

function operationClass(operation: string): string {
  const value = operation.toLowerCase()
  if (value.includes('seq scan')) return 'border-amber-500/60'
  if (value.includes('index')) return 'border-emerald-500/60'
  if (value.includes('sort')) return 'border-violet-500/60'
  if (value.includes('nested loop')) return 'border-cyan-500/60'
  return 'border-slate-600'
}

function PlanNodeCard({ data }: NodeProps<PlanFlowNode>) {
  const { node, expanded, onToggle } = data
  const estimatedRows =
    node.estimatedRows === undefined ? '—' : String(node.estimatedRows)
  const actualRows =
    node.actualRows === undefined ? '—' : String(node.actualRows)
  const estimatedCost =
    node.estimatedTotalCost === undefined
      ? '—'
      : node.estimatedTotalCost.toFixed(2)
  const actualTime =
    node.actualTotalTimeMs === undefined
      ? '—'
      : `${node.actualTotalTimeMs.toFixed(3)} ms`

  return (
    <div
      className={`w-64 rounded-lg border bg-slate-950 p-3 shadow-xl ${operationClass(node.operation)}`}
    >
      <Handle type="target" position={Position.Top} />
      <button
        type="button"
        onClick={() => onToggle(node.id)}
        className="flex w-full items-center justify-between text-left"
      >
        <span className="text-xs font-semibold text-slate-100">
          {node.operation}
        </span>
        <span className="text-xs text-slate-500">
          {expanded ? 'Collapse' : 'Expand'}
        </span>
      </button>
      {node.relationName ? (
        <p className="mt-1 text-[11px] text-cyan-300">
          {node.relationName}
          {node.indexName ? ` · ${node.indexName}` : ''}
        </p>
      ) : null}
      <div className="mt-3 grid grid-cols-2 gap-2 text-[10px]">
        <Metric label="Est. rows" value={estimatedRows} />
        <Metric label="Actual rows" value={actualRows} />
        <Metric label="Est. cost" value={estimatedCost} />
        <Metric label="Actual time" value={actualTime} />
      </div>
      {expanded ? (
        <div className="mt-3 border-t border-slate-800 pt-2 text-[10px] text-slate-400">
          {node.filter ? <p>Filter: {node.filter}</p> : null}
          {node.joinCondition ? (
            <p className="mt-1">Join: {node.joinCondition}</p>
          ) : null}
          {node.indexCondition ? (
            <p className="mt-1">Index: {node.indexCondition}</p>
          ) : null}
          {node.actualLoops !== undefined ? (
            <p className="mt-1">Loops: {node.actualLoops}</p>
          ) : null}
          {node.bufferStats ? (
            <p className="mt-1">
              Shared hit/read: {node.bufferStats.sharedHitBlocks ?? 0}/
              {node.bufferStats.sharedReadBlocks ?? 0}
            </p>
          ) : null}
        </div>
      ) : null}
      <Handle type="source" position={Position.Bottom} />
    </div>
  )
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-1 text-slate-300">{value}</p>
    </div>
  )
}

const nodeTypes = {
  'plan-node': PlanNodeCard,
}

function buildFlow(
  plan: ExecutionPlan,
  collapsed: Set<string>,
  onToggle: (id: string) => void,
): { nodes: PlanFlowNode[]; edges: Edge[] } {
  const hidden = new Set<string>()
  const markDescendants = (id: string) => {
    const node = plan.nodes.find((candidate) => candidate.id === id)
    if (!node) return
    for (const childId of node.childIds) {
      hidden.add(childId)
      markDescendants(childId)
    }
  }
  for (const id of collapsed) markDescendants(id)

  const depthById = new Map<string, number>()
  const positionById = new Map<string, number>()
  const visit = (id: string, depth: number, position: number) => {
    depthById.set(id, depth)
    positionById.set(id, position)
    const node = plan.nodes.find((candidate) => candidate.id === id)
    if (!node) return
    node.childIds.forEach((childId, index) =>
      visit(childId, depth + 1, position + index),
    )
  }
  visit(plan.root.id, 0, 0)

  const nodes = plan.nodes
    .filter((node) => !hidden.has(node.id))
    .map((node) => ({
      id: node.id,
      type: 'plan-node',
      position: {
        x: (depthById.get(node.id) ?? 0) * 300,
        y: (positionById.get(node.id) ?? 0) * 190,
      },
      data: {
        node,
        expanded: !collapsed.has(node.id),
        onToggle,
      },
    }))
  const edges = plan.nodes
    .flatMap((node) =>
      node.childIds.map((childId) => ({
        id: `${node.id}-${childId}`,
        source: node.id,
        target: childId,
        type: 'smoothstep',
        animated: false,
      })),
    )
    .filter((edge) => !hidden.has(edge.source) && !hidden.has(edge.target))

  return { nodes, edges }
}

function ExecutionPlanTree({ plan }: { plan: ExecutionPlan }) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const toggle = (id: string) => {
    setCollapsed((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  const flow = useMemo(
    () => buildFlow(plan, collapsed, toggle),
    [plan, collapsed],
  )

  return (
    <div className="h-96 overflow-hidden rounded-lg border border-slate-800">
      <ReactFlow
        nodes={flow.nodes}
        edges={flow.edges}
        nodeTypes={nodeTypes}
        fitView
        minZoom={0.25}
        maxZoom={2}
        nodesDraggable
        nodesConnectable={false}
        elementsSelectable
      >
        <Background />
        <Controls />
        <MiniMap />
      </ReactFlow>
    </div>
  )
}

function FindingList({ findings }: { findings: PlanFinding[] }) {
  return (
    <div className="space-y-2">
      {findings.length === 0 ? (
        <p className="text-xs text-slate-500">
          No rule-based findings for this plan.
        </p>
      ) : null}
      {findings.map((finding, index) => (
        <div
          key={`${finding.rule}-${finding.nodeId ?? finding.operation}-${index}`}
          className={`rounded-lg border p-3 ${
            finding.severity === 'warning'
              ? 'border-amber-500/30 bg-amber-500/10'
              : 'border-slate-800 bg-slate-900/70'
          }`}
        >
          <p
            className={`text-xs font-medium ${
              finding.severity === 'warning'
                ? 'text-amber-300'
                : 'text-slate-300'
            }`}
          >
            {finding.title}
          </p>
          <p className="mt-1 text-[11px] leading-5 text-slate-500">
            {finding.description}
          </p>
        </div>
      ))}
    </div>
  )
}

function PlanPanel({ title, plan }: { title: string; plan: ExecutionPlan }) {
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <div>
          <p className="text-xs font-medium text-slate-300">{title}</p>
          <p className="text-[10px] text-slate-500">
            {plan.mode === 'analyzed'
              ? 'Executed plan with actual measurements'
              : 'Estimated plan only'}
          </p>
        </div>
        <span className="text-[10px] text-slate-500">
          {plan.nodes.length} nodes
        </span>
      </div>
      <ReactFlowProvider>
        <ExecutionPlanTree plan={plan} />
      </ReactFlowProvider>
      <details className="mt-3 rounded-lg border border-slate-800">
        <summary className="cursor-pointer px-3 py-2 text-xs text-slate-300">
          Raw JSON
        </summary>
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap px-3 py-3 text-[10px] text-slate-500">
          {JSON.stringify(plan.rawJson, null, 2)}
        </pre>
      </details>
      <div className="mt-3">
        <FindingList findings={generatePlanInsights(plan)} />
      </div>
    </div>
  )
}

export function ExecutionPlanComparison({
  baseline,
  candidate,
}: {
  baseline: ExecutionPlan | null
  candidate: ExecutionPlan | null
}) {
  if (!baseline && !candidate) {
    return (
      <p className="text-xs text-slate-500">
        No execution plans were captured.
      </p>
    )
  }

  const comparison =
    baseline && candidate ? compareExecutionPlans(baseline, candidate) : null

  return (
    <section className="mt-5 border-t border-slate-800 pt-4">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
        Execution plan comparison
      </h3>
      {comparison ? (
        <div className="mt-3 rounded-lg border border-slate-800 p-3">
          <p className="text-xs text-slate-300">
            Root estimated cost change:{' '}
            {comparison.rootCostChangePercent === null
              ? '—'
              : `${comparison.rootCostChangePercent.toFixed(2)}%`}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            Added operations: {comparison.addedOperations.join(', ') || 'none'}
            {' · '}Removed operations:{' '}
            {comparison.removedOperations.join(', ') || 'none'}
          </p>
          <div className="mt-3">
            <FindingList findings={comparison.findings} />
          </div>
        </div>
      ) : null}
      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        {baseline ? <PlanPanel title="Baseline plan" plan={baseline} /> : null}
        {candidate ? (
          <PlanPanel title="Candidate plan" plan={candidate} />
        ) : null}
      </div>
    </section>
  )
}
