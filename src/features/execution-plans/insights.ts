import type { ExecutionPlan, PlanComparison, PlanFinding } from './types'

function operationCounts(plan: ExecutionPlan): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const node of plan.nodes) {
    counts[node.operation] = (counts[node.operation] ?? 0) + 1
  }
  return counts
}

function percentChange(from: number | null, to: number | null): number | null {
  if (from === null || to === null || from === 0) return null
  return ((to - from) / from) * 100
}

export function generatePlanInsights(plan: ExecutionPlan): PlanFinding[] {
  const findings: PlanFinding[] = []
  for (const node of plan.nodes) {
    const operation = node.operation.toLowerCase()
    if (operation.includes('seq scan')) {
      findings.push({
        rule: 'sequential-scan',
        severity: 'info',
        title: 'Sequential scan observed',
        description:
          'A sequential scan is present. Its impact depends on relation size, selectivity, and available indexes.',
        nodeId: node.id,
        operation: node.operation,
      })
    }
    if (
      operation.includes('index scan') ||
      operation.includes('index only scan')
    ) {
      findings.push({
        rule: 'index-scan',
        severity: 'info',
        title: 'Index access observed',
        description:
          'An index access path is present. Check selectivity and heap access in the plan.',
        nodeId: node.id,
        operation: node.operation,
      })
    }
    if (
      node.estimatedRows !== undefined &&
      node.actualRows !== undefined &&
      node.estimatedRows > 0
    ) {
      const difference =
        Math.abs(node.actualRows - node.estimatedRows) / node.estimatedRows
      if (difference >= 10) {
        findings.push({
          rule: 'row-estimate-difference',
          severity: 'warning',
          title: 'Large row-estimate difference',
          description:
            `Estimated ${node.estimatedRows} rows but observed ${node.actualRows}. ` +
            'This can affect join and memory decisions.',
          nodeId: node.id,
          operation: node.operation,
        })
      }
    }
    if (operation.includes('sort') && (node.estimatedTotalCost ?? 0) >= 100) {
      findings.push({
        rule: 'expensive-sort',
        severity: 'warning',
        title: 'Costly sort operation',
        description:
          'The sort has a high estimated cost. Check sort input size and ordering requirements.',
        nodeId: node.id,
        operation: node.operation,
      })
    }
    if (operation.includes('nested loop')) {
      findings.push({
        rule: 'nested-loop',
        severity: 'info',
        title: 'Nested loop join observed',
        description:
          'A nested loop is present. Its suitability depends on outer-row count and inner index access.',
        nodeId: node.id,
        operation: node.operation,
      })
    }
    if ((node.estimatedTotalCost ?? 0) >= 100_000) {
      findings.push({
        rule: 'high-cost',
        severity: 'warning',
        title: 'High estimated operation cost',
        description:
          'This operation has a high estimated total cost. Inspect child operations and filters.',
        nodeId: node.id,
        operation: node.operation,
      })
    }
  }
  return findings
}

export function compareExecutionPlans(
  baseline: ExecutionPlan,
  candidate: ExecutionPlan,
): PlanComparison {
  const baselineCounts = operationCounts(baseline)
  const candidateCounts = operationCounts(candidate)
  const baselineOperations = new Set(Object.keys(baselineCounts))
  const candidateOperations = new Set(Object.keys(candidateCounts))
  const addedOperations = [...candidateOperations]
    .filter((operation) => !baselineOperations.has(operation))
    .sort()
  const removedOperations = [...baselineOperations]
    .filter((operation) => !candidateOperations.has(operation))
    .sort()
  const findings: PlanFinding[] = []

  for (const operation of [...addedOperations, ...removedOperations]) {
    const added = addedOperations.includes(operation)
    findings.push({
      rule: 'plan-change',
      severity: 'info',
      title: added ? 'Operation added' : 'Operation removed',
      description: added
        ? `${operation} appears in the candidate plan but not the baseline.`
        : `${operation} appears in the baseline plan but not the candidate.`,
      operation,
    })
  }

  return {
    baselineOperationCounts: baselineCounts,
    candidateOperationCounts: candidateCounts,
    addedOperations,
    removedOperations,
    baselineRootCost: baseline.root.estimatedTotalCost ?? null,
    candidateRootCost: candidate.root.estimatedTotalCost ?? null,
    rootCostChangePercent: percentChange(
      baseline.root.estimatedTotalCost ?? null,
      candidate.root.estimatedTotalCost ?? null,
    ),
    baselineRootRows: baseline.root.estimatedRows ?? null,
    candidateRootRows: candidate.root.estimatedRows ?? null,
    rootRowsChangePercent: percentChange(
      baseline.root.estimatedRows ?? null,
      candidate.root.estimatedRows ?? null,
    ),
    findings,
  }
}
