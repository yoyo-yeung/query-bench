// @vitest-environment node

import { afterEach, describe, expect, it } from 'vitest'
import type { DatabaseEngineApi } from '../sql-execution/database/database-engine'
import { PGliteEngine } from '../sql-execution/database/pglite-engine'
import { ExecutionPlanService } from './plan-service'

describe('ExecutionPlanService with PGlite', () => {
  const engines: PGliteEngine[] = []

  afterEach(async () => {
    await Promise.all(engines.splice(0).map((engine) => engine.close()))
  })

  it('collects actual PGlite EXPLAIN and EXPLAIN ANALYZE plans', async () => {
    const engine = new PGliteEngine()
    engines.push(engine)
    const database: DatabaseEngineApi = {
      initialize: () => engine.initialize(),
      execute: (sql, options) =>
        engine.execute(
          sql,
          options?.params,
          options?.maxRows ?? 5_000,
          options?.readOnly,
          options?.preserveJson,
        ),
      reset: () => engine.reset(),
      introspect: () => engine.introspect(),
      cancel: async () => {},
      dispose: () => {
        void engine.close()
      },
    }
    await engine.execute(
      'CREATE TABLE plan_items (id integer PRIMARY KEY, value text)',
      undefined,
      1,
    )
    await engine.execute(
      "INSERT INTO plan_items VALUES (1, 'one'), (2, 'two')",
      undefined,
      1,
    )
    const service = new ExecutionPlanService(database)

    const estimated = await service.collect('SELECT * FROM plan_items', {
      mode: 'estimated',
      analyzeApproved: false,
      allowDestructiveAnalyze: false,
    })
    const analyzed = await service.collect('SELECT * FROM plan_items', {
      mode: 'analyzed',
      analyzeApproved: true,
      allowDestructiveAnalyze: false,
    })

    await engine.execute(
      'CREATE FUNCTION mutate() RETURNS integer LANGUAGE plpgsql AS $$ BEGIN DELETE FROM plan_items; RETURN 1; END $$',
      undefined,
      1,
    )
    await expect(
      service.collect('SELECT mutate()', {
        mode: 'analyzed',
        analyzeApproved: true,
        allowDestructiveAnalyze: false,
      }),
    ).rejects.toThrow(/read-only/i)
    const remaining = await engine.execute(
      'SELECT count(*)::int AS count FROM plan_items',
      undefined,
      1,
    )
    expect(remaining.rows[0].count).toBe(2)

    expect(estimated.root.operation).toBe('Seq Scan')
    expect(estimated.root.actualRows).toBeUndefined()
    expect(analyzed.root.operation).toBe('Seq Scan')
    expect(analyzed.root.actualRows).toBe(2)
    expect(analyzed.executionTimeMs).toBeGreaterThanOrEqual(0)
  })
})
