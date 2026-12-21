// @vitest-environment node

import { afterEach, describe, expect, it } from 'vitest'
import { ResultComparisonService } from '../../correctness/result-comparison'
import { PGliteEngine } from './pglite-engine'

describe('PGliteEngine', () => {
  const engines: PGliteEngine[] = []

  afterEach(async () => {
    await Promise.all(engines.splice(0).map((engine) => engine.close()))
  })

  it('executes real PostgreSQL queries and introspects the schema', async () => {
    const engine = new PGliteEngine()
    engines.push(engine)

    await engine.initialize()
    await engine.execute(
      'CREATE TABLE users (id integer PRIMARY KEY, name text NOT NULL)',
      undefined,
      100,
    )
    await engine.execute(
      'INSERT INTO users (id, name) VALUES (1, $1)',
      ['Ada'],
      100,
    )
    await engine.execute(
      'CREATE INDEX idx_users_name ON users(name)',
      undefined,
      100,
    )

    const result = await engine.execute(
      'SELECT id, name FROM users WHERE id = $1',
      [1],
      100,
    )

    expect(result.rows).toEqual([{ id: 1, name: 'Ada' }])
    expect(result.columns.map((column) => column.name)).toEqual(['id', 'name'])

    const schema = await engine.introspect()
    expect(schema).toEqual([
      {
        schemaName: 'public',
        tableName: 'users',
        tableType: 'BASE TABLE',
        columns: [
          {
            name: 'id',
            dataType: 'integer',
            isNullable: false,
            defaultValue: null,
            ordinalPosition: 1,
          },
          {
            name: 'name',
            dataType: 'text',
            isNullable: false,
            defaultValue: null,
            ordinalPosition: 2,
          },
        ],
      },
    ])
    const indexes = await engine.introspectIndexes()
    expect(indexes).toContainEqual({
      schemaName: 'public',
      tableName: 'users',
      indexName: 'idx_users_name',
      definition:
        'CREATE INDEX idx_users_name ON public.users USING btree (name)',
    })
  })

  it('restores independent copies of custom workspace tables and indexes', async () => {
    const source = new PGliteEngine()
    const baseline = new PGliteEngine()
    const candidate = new PGliteEngine()
    engines.push(source, baseline, candidate)
    await source.execute(
      'CREATE TABLE custom_items AS SELECT i AS id FROM generate_series(1, 100) AS g(i)',
      undefined,
      1,
    )
    await source.execute(
      'CREATE INDEX custom_items_id_idx ON custom_items(id)',
      undefined,
      1,
    )
    const snapshot = await source.snapshot()
    expect(snapshot.metadata.fingerprint).toMatch(/^snapshot-[0-9a-f]{64}$/)
    expect(snapshot.metadata.sizeBytes).toBe(snapshot.blob.size)
    await source.execute('INSERT INTO custom_items VALUES (101)', undefined, 1)
    await baseline.restoreSnapshot(snapshot.blob)
    await candidate.restoreSnapshot(snapshot.blob)
    expect(await baseline.introspectIndexes()).toContainEqual(
      expect.objectContaining({ indexName: 'custom_items_id_idx' }),
    )
    await candidate.execute(
      'DELETE FROM custom_items WHERE id = 1',
      undefined,
      1,
    )
    const count = async (engine: PGliteEngine) =>
      (
        await engine.execute(
          'SELECT count(*)::int AS count FROM custom_items',
          undefined,
          1,
        )
      ).rows[0].count
    expect(await count(source)).toBe(101)
    expect(await count(baseline)).toBe(100)
    expect(await count(candidate)).toBe(99)
    await candidate.restoreSnapshot(snapshot.blob)
    expect(await count(candidate)).toBe(100)
  }, 60_000)

  it('prevents mutations in read-only queries and preserves timestamp and JSON precision', async () => {
    const engine = new PGliteEngine()
    engines.push(engine)
    await engine.execute('CREATE TABLE items (id integer)', undefined, 1)
    await expect(
      engine.execute('INSERT INTO items VALUES (1)', undefined, 1, true),
    ).rejects.toThrow(/read-only/i)
    const result = await engine.execute(
      "SELECT count(*)::int AS count, '2025-01-01 00:00:00.000001+00'::timestamptz AS instant, '{\"n\":9007199254740993}'::jsonb AS payload FROM items",
      undefined,
      1,
      true,
      true,
    )
    expect(result.rows[0].count).toBe(0)
    expect(result.rows[0].instant).toContain('000001')
    expect(result.rows[0].payload).toContain('9007199254740993')
  })

  it('distinguishes array bounds and timestamp precision in real results', async () => {
    const engine = new PGliteEngine()
    engines.push(engine)
    const comparison = new ResultComparisonService()
    for (const [left, right] of [
      ["'[0:1]={1,2}'::int[]", 'ARRAY[1,2]'],
      [
        "'0001-01-01 00:00:00+00'::timestamptz",
        "'2001-01-01 00:00:00+00'::timestamptz",
      ],
      [
        "ARRAY['2025-01-01 00:00:00.000001'::timestamp]",
        "ARRAY['2025-01-01 00:00:00.000002'::timestamp]",
      ],
    ]) {
      const baseline = await engine.execute(
        'SELECT ' + left + ' AS value',
        undefined,
        1,
        true,
        true,
      )
      const candidate = await engine.execute(
        'SELECT ' + right + ' AS value',
        undefined,
        1,
        true,
        true,
      )
      for (const mode of ['ordered', 'multiset'] as const) {
        expect(
          comparison.compare(baseline, candidate, {
            mode,
            floatingTolerance: 0,
          }).status,
        ).toBe('different')
      }
    }
  })

  it('rejects session settings that can collapse distinct comparison values', async () => {
    const engine = new PGliteEngine()
    engines.push(engine)
    await engine.execute('SET extra_float_digits = -15', undefined, 1)
    const sql =
      'SELECT 1.234567::float8 AS a, 1.234568::float8 AS b, 1.234567::float8 = 1.234568::float8 AS equal'
    const result = await engine.execute(sql, undefined, 1)
    expect(result.rows).toEqual([{ a: 1, b: 1, equal: false }])
    await expect(engine.execute(sql, undefined, 1, true, true)).rejects.toThrow(
      /extra_float_digits/,
    )
    await engine.execute('SET extra_float_digits = 1', undefined, 1)
    await engine.execute("SET DateStyle = 'SQL, DMY'", undefined, 1)
    await expect(
      engine.execute("SELECT '2025-03-04'::date", undefined, 1, true, true),
    ).rejects.toThrow(/DateStyle/)
    await engine.execute("SET DateStyle = 'ISO, DMY'", undefined, 1)
    const precise = await engine.execute(sql, undefined, 1, true, true)
    expect(precise.rows).toEqual([{ a: 1.234567, b: 1.234568, equal: false }])
  })

  it('reports invalid SQL and resets the in-memory database', async () => {
    const engine = new PGliteEngine()
    engines.push(engine)

    await engine.execute(
      'CREATE TABLE temporary_items (id integer)',
      undefined,
      100,
    )
    await expect(
      engine.execute('SELECT * FROM missing_table', undefined, 100),
    ).rejects.toThrow(/missing_table/)

    await engine.reset()
    await expect(
      engine.execute('SELECT * FROM temporary_items', undefined, 100),
    ).rejects.toThrow(/temporary_items/)
  })
})
