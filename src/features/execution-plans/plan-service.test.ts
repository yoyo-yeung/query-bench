import { describe, expect, it, vi } from 'vitest'
import type { DatabaseEngineApi } from '../sql-execution/database/database-engine'
import type {
  DatabaseSchema,
  QueryResult,
} from '../sql-execution/database/protocol'
import { compareExecutionPlans, generatePlanInsights } from './insights'
import { parseExecutionPlanJson } from './parser'
import { ExecutionPlanError, ExecutionPlanService } from './plan-service'

const nestedPlan = [
  {
    Plan: {
      'Node Type': 'Hash Join',
      'Startup Cost': 10,
      'Total Cost': 120_000,
      'Plan Rows': 100,
      'Plan Width': 20,
      'Hash Cond': '(a.id = b.id)',
      Plans: [
        {
          'Node Type': 'Seq Scan',
          'Relation Name': 'a',
          'Startup Cost': 0,
          'Total Cost': 50,
          'Plan Rows': 100,
          'Actual Rows': 1100,
          'Actual Total Time': 2,
          'Actual Loops': 1,
          Filter: '(a.active = true)',
        },
        {
          'Node Type': 'Index Scan',
          'Relation Name': 'b',
          'Index Name': 'b_pkey',
          'Startup Cost': 0,
          'Total Cost': 30,
          'Plan Rows': 100,
          'Actual Rows': 100,
          'Actual Total Time': 1,
          'Actual Loops': 1,
          'Index Cond': '(b.id = a.id)',
        },
      ],
    },
  },
]

function createDatabase(result: QueryResult): DatabaseEngineApi {
  return {
    initialize: vi.fn(async () => {}),
    execute: vi.fn(async () => result),
    reset: vi.fn(async () => {}),
    introspect: vi.fn(async (): Promise<DatabaseSchema> => []),
    cancel: vi.fn(async () => {}),
    dispose: vi.fn(),
  }
}

describe('execution plan parser', () => {
  it('parses nested plans and identifies parent/child nodes', () => {
    const plan = parseExecutionPlanJson(
      nestedPlan,
      'SELECT * FROM a JOIN b ON a.id = b.id',
      'analyzed',
    )

    expect(plan.root.operation).toBe('Hash Join')
    expect(plan.root.childIds).toEqual(['node-1', 'node-2'])
    expect(plan.nodes).toHaveLength(3)
    expect(plan.nodes[1].parentId).toBe('node-0')
    expect(plan.nodes[1].relationName).toBe('a')
    expect(plan.nodes[1].actualRows).toBe(1100)
    expect(plan.nodes[2].indexName).toBe('b_pkey')
  })

  it('handles missing optional fields', () => {
    const plan = parseExecutionPlanJson(
      [{ Plan: { 'Node Type': 'Result' } }],
      'SELECT 1',
      'estimated',
    )

    expect(plan.root.estimatedTotalCost).toBeUndefined()
    expect(plan.root.actualRows).toBeUndefined()
    expect(plan.root.bufferStats).toBeUndefined()
  })

  it('rejects invalid plan JSON', () => {
    expect(() => parseExecutionPlanJson({}, 'SELECT 1', 'estimated')).toThrow(
      /did not contain a plan/,
    )
  })

  it('compares plans and creates contextual findings', () => {
    const baseline = parseExecutionPlanJson(
      nestedPlan,
      'SELECT * FROM a JOIN b ON a.id = b.id',
      'analyzed',
    )
    const candidate = parseExecutionPlanJson(
      [
        {
          Plan: {
            'Node Type': 'Bitmap Heap Scan',
            'Relation Name': 'a',
            'Index Name': 'a_pkey',
            'Total Cost': 10,
            'Plan Rows': 100,
          },
        },
      ],
      'SELECT * FROM a',
      'estimated',
    )

    const comparison = compareExecutionPlans(baseline, candidate)
    expect(comparison.addedOperations).toContain('Bitmap Heap Scan')
    expect(comparison.removedOperations).toContain('Hash Join')
    expect(comparison.rootCostChangePercent).toBeCloseTo(-99.9917, 4)

    const findings = generatePlanInsights(baseline)
    expect(findings.map((finding) => finding.rule)).toContain(
      'row-estimate-difference',
    )
    expect(findings.map((finding) => finding.rule)).toContain('high-cost')
    expect(findings.map((finding) => finding.rule)).toContain('sequential-scan')
  })
})

describe('ExecutionPlanService', () => {
  it('collects estimated plans with EXPLAIN FORMAT JSON', async () => {
    const database = createDatabase({
      rows: [{ 'QUERY PLAN': nestedPlan }],
      columns: [{ name: 'QUERY PLAN', dataTypeId: 3802 }],
      truncated: false,
      durationMs: 1,
    })
    const service = new ExecutionPlanService(database)

    const plan = await service.collect('SELECT 1', {
      mode: 'estimated',
      analyzeApproved: false,
      allowDestructiveAnalyze: false,
    })

    expect(plan.mode).toBe('estimated')
    expect(database.execute).toHaveBeenCalledWith(
      'EXPLAIN (FORMAT JSON) SELECT 1',
      expect.objectContaining({ maxRows: 1 }),
    )
  })

  it('requires explicit approval for EXPLAIN ANALYZE', async () => {
    const service = new ExecutionPlanService(
      createDatabase({
        rows: [],
        columns: [],
        truncated: false,
        durationMs: 1,
      }),
    )

    await expect(
      service.collect('SELECT 1', {
        mode: 'analyzed',
        analyzeApproved: false,
        allowDestructiveAnalyze: false,
      }),
    ).rejects.toBeInstanceOf(ExecutionPlanError)
  })

  it('blocks destructive ANALYZE without explicit permission', async () => {
    const service = new ExecutionPlanService(
      createDatabase({
        rows: [],
        columns: [],
        truncated: false,
        durationMs: 1,
      }),
    )

    await expect(
      service.collect('DELETE FROM users', {
        mode: 'analyzed',
        analyzeApproved: true,
        allowDestructiveAnalyze: false,
      }),
    ).rejects.toThrow(/Destructive SQL/)
  })
})
