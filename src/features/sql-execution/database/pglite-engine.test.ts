// @vitest-environment node

import { afterEach, describe, expect, it } from 'vitest'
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
