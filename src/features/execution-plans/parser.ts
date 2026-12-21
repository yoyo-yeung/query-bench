import type { QueryResult } from '../sql-execution/database/protocol'
import {
  ExecutionPlanSchema,
  type ExecutionPlan,
  type ExecutionPlanMode,
  type ExecutionPlanNode,
} from './types'

type JsonObject = Record<string, unknown>

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function numberValue(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function parseBufferStats(raw: JsonObject): ExecutionPlanNode['bufferStats'] {
  const stats = {
    sharedHitBlocks: numberValue(raw['Shared Hit Blocks']),
    sharedReadBlocks: numberValue(raw['Shared Read Blocks']),
    sharedDirtiedBlocks: numberValue(raw['Shared Dirtied Blocks']),
    sharedWrittenBlocks: numberValue(raw['Shared Written Blocks']),
    localHitBlocks: numberValue(raw['Local Hit Blocks']),
    localReadBlocks: numberValue(raw['Local Read Blocks']),
    localDirtiedBlocks: numberValue(raw['Local Dirtied Blocks']),
    localWrittenBlocks: numberValue(raw['Local Written Blocks']),
    tempReadBlocks: numberValue(raw['Temp Read Blocks']),
    tempWrittenBlocks: numberValue(raw['Temp Written Blocks']),
    ioReadTimeMs: numberValue(raw['I/O Read Time']),
    ioWriteTimeMs: numberValue(raw['I/O Write Time']),
  }
  return Object.values(stats).some((value) => value !== undefined)
    ? stats
    : undefined
}

function parseNode(
  raw: JsonObject,
  parentId: string | null,
  id: string,
): ExecutionPlanNode {
  const operation = stringValue(raw['Node Type']) ?? 'Unknown operation'

  return {
    id,
    parentId,
    childIds: [],
    operation,
    relationName: stringValue(raw['Relation Name']),
    indexName: stringValue(raw['Index Name']),
    estimatedStartupCost: numberValue(raw['Startup Cost']),
    estimatedTotalCost: numberValue(raw['Total Cost']),
    estimatedRows: numberValue(raw['Plan Rows']),
    estimatedWidth: numberValue(raw['Plan Width']),
    actualStartupTimeMs: numberValue(raw['Actual Startup Time']),
    actualTotalTimeMs: numberValue(raw['Actual Total Time']),
    actualRows: numberValue(raw['Actual Rows']),
    actualLoops: numberValue(raw['Actual Loops']),
    filter: stringValue(raw.Filter),
    joinCondition:
      stringValue(raw['Hash Cond']) ??
      stringValue(raw['Merge Cond']) ??
      stringValue(raw['Join Filter']),
    indexCondition: stringValue(raw['Index Cond']),
    bufferStats: parseBufferStats(raw),
    raw,
  }
}

function flattenPlan(
  raw: JsonObject,
  parentId: string | null,
  sequence: { next: number },
): ExecutionPlanNode[] {
  const id = `node-${sequence.next}`
  sequence.next += 1
  const node = parseNode(raw, parentId, id)
  const nodes = [node]
  const children = Array.isArray(raw.Plans) ? raw.Plans : []

  for (const child of children) {
    if (!isObject(child)) continue
    const childNodes = flattenPlan(child, id, sequence)
    node.childIds.push(childNodes[0].id)
    nodes.push(...childNodes)
  }

  return nodes
}

function extractTopLevel(raw: unknown): {
  root: JsonObject
  planningTimeMs?: number
  executionTimeMs?: number
} {
  const topLevel = Array.isArray(raw) ? raw[0] : raw
  if (!isObject(topLevel)) {
    throw new Error('The EXPLAIN result did not contain a plan object.')
  }
  const planValue = topLevel['QUERY PLAN'] ?? topLevel.query_plan
  const planArray = Array.isArray(planValue) ? planValue : [planValue]
  const plan = isObject(topLevel.Plan) ? topLevel : planArray[0]
  if (!isObject(plan)) {
    throw new Error('The EXPLAIN JSON did not contain a plan.')
  }
  const root = plan.Plan
  if (!isObject(root)) {
    throw new Error('The EXPLAIN JSON did not contain a root operation.')
  }
  return {
    root,
    planningTimeMs: numberValue(plan['Planning Time']),
    executionTimeMs: numberValue(plan['Execution Time']),
  }
}

export function parseExecutionPlanJson(
  rawJson: unknown,
  query: string,
  mode: ExecutionPlanMode,
): ExecutionPlan {
  const { root, planningTimeMs, executionTimeMs } = extractTopLevel(rawJson)
  const sequence = { next: 0 }
  const nodes = flattenPlan(root, null, sequence)
  const plan = {
    id: `plan-${Date.now()}`,
    mode,
    query,
    createdAt: new Date().toISOString(),
    root: nodes[0],
    nodes,
    planningTimeMs,
    executionTimeMs,
    rawJson,
  }
  return ExecutionPlanSchema.parse(plan)
}

export function parseExecutionPlanQueryResult(
  result: QueryResult,
  query: string,
  mode: ExecutionPlanMode,
): ExecutionPlan {
  const row = result.rows[0]
  if (!row) {
    throw new Error('The EXPLAIN query returned no plan data.')
  }
  const raw = row['QUERY PLAN'] ?? row.query_plan
  if (raw === undefined) {
    throw new Error('The EXPLAIN query did not return a QUERY PLAN field.')
  }
  return parseExecutionPlanJson(raw, query, mode)
}
