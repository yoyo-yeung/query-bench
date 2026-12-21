import { describe, expect, it } from 'vitest'
import {
  calculateDatasetFingerprint,
  generateDatasetBatch,
  getDatasetRowCounts,
} from './generation'
import { DATASET_TEMPLATES } from './templates'
import {
  DatasetConfigSchema,
  type DatasetConfig,
  type DatasetRow,
} from './types'

function config(overrides: Partial<DatasetConfig> = {}): DatasetConfig {
  return DatasetConfigSchema.parse({
    template: 'e-commerce',
    recordCount: 100,
    seed: 42,
    distribution: 'uniform',
    skewStrength: 0,
    timestampStart: '2025-01-01T00:00:00.000Z',
    timestampEnd: '2025-12-31T23:59:59.000Z',
    cardinality: 10,
    batchSize: 50,
    allowLargeDataset: false,
    ...overrides,
  })
}

function assertUniquePrimaryKeys(rows: DatasetRow[]): void {
  const ids = rows.map((row) => row.id)
  expect(new Set(ids).size).toBe(ids.length)
}

describe('synthetic dataset generation', () => {
  it('is deterministic for identical seeds and configurations', () => {
    const first = generateDatasetBatch(config(), 'customers', 0, 25)
    const second = generateDatasetBatch(config(), 'customers', 0, 25)

    expect(second).toEqual(first)
    expect(calculateDatasetFingerprint(config())).toBe(
      calculateDatasetFingerprint(config()),
    )
  })

  it('produces different data for different seeds', () => {
    const first = generateDatasetBatch(config({ seed: 1 }), 'products', 0, 25)
    const second = generateDatasetBatch(config({ seed: 2 }), 'products', 0, 25)

    expect(second).not.toEqual(first)
    expect(calculateDatasetFingerprint(config({ seed: 1 }))).not.toBe(
      calculateDatasetFingerprint(config({ seed: 2 })),
    )
  })

  it('creates unique primary keys and valid foreign keys', () => {
    const ecommerceConfig = config({ recordCount: 25 })
    const counts = getDatasetRowCounts(ecommerceConfig)
    const customers = generateDatasetBatch(
      ecommerceConfig,
      'customers',
      0,
      counts.customers,
    )
    const products = generateDatasetBatch(
      ecommerceConfig,
      'products',
      0,
      counts.products,
    )
    const orders = generateDatasetBatch(
      ecommerceConfig,
      'orders',
      0,
      counts.orders,
    )
    const items = generateDatasetBatch(
      ecommerceConfig,
      'order_items',
      0,
      counts.order_items,
    )

    assertUniquePrimaryKeys(customers)
    assertUniquePrimaryKeys(products)
    assertUniquePrimaryKeys(orders)
    assertUniquePrimaryKeys(items)

    const customerIds = new Set(customers.map((row) => row.id))
    const productIds = new Set(products.map((row) => row.id))
    const orderIds = new Set(orders.map((row) => row.id))
    expect(orders.every((row) => customerIds.has(row.customer_id))).toBe(true)
    expect(
      items.every(
        (row) => orderIds.has(row.order_id) && productIds.has(row.product_id),
      ),
    ).toBe(true)
  })

  it('uses template-specific row counts', () => {
    expect(getDatasetRowCounts(config({ recordCount: 100 }))).toEqual({
      customers: 100,
      products: 20,
      orders: 300,
      order_items: 900,
    })

    expect(
      getDatasetRowCounts(
        config({
          template: 'inventory',
          recordCount: 100,
        }),
      ),
    ).toEqual({
      products: 100,
      warehouses: 5,
      suppliers: 10,
      stock_movements: 400,
    })

    expect(
      getDatasetRowCounts(
        config({
          template: 'event-analytics',
          recordCount: 100,
        }),
      ),
    ).toEqual({
      users: 100,
      sessions: 200,
      events: 1000,
    })
  })

  it('rejects invalid configurations', () => {
    expect(() =>
      DatasetConfigSchema.parse({
        ...config(),
        timestampEnd: '2024-01-01T00:00:00.000Z',
      }),
    ).toThrow(/timestamp end/)

    expect(() =>
      DatasetConfigSchema.parse({
        ...config(),
        recordCount: 100_001,
      }),
    ).toThrow()

    expect(() =>
      DatasetConfigSchema.parse({
        ...config(),
        recordCount: 20_000,
        allowLargeDataset: false,
      }),
    ).toThrow(/explicit confirmation/)
  })

  it('creates a skewed distribution when requested', () => {
    const uniform = generateDatasetBatch(
      config({ cardinality: 2, seed: 99 }),
      'products',
      0,
      1000,
    )
    const skewed = generateDatasetBatch(
      config({
        cardinality: 2,
        seed: 99,
        distribution: 'skewed',
        skewStrength: 1,
      }),
      'products',
      0,
      1000,
    )

    const uniformCounts = new Map<string, number>()
    const skewedCounts = new Map<string, number>()
    for (const row of uniform) {
      uniformCounts.set(
        String(row.category),
        (uniformCounts.get(String(row.category)) ?? 0) + 1,
      )
    }
    for (const row of skewed) {
      skewedCounts.set(
        String(row.category),
        (skewedCounts.get(String(row.category)) ?? 0) + 1,
      )
    }

    expect(skewedCounts.get('Hardware')).toBeGreaterThan(
      uniformCounts.get('Hardware') ?? 0,
    )
    expect(skewedCounts.get('Accessories')).toBeLessThan(
      uniformCounts.get('Accessories') ?? 0,
    )
  })

  it('defines schema metadata and benchmark scenarios for every template', () => {
    for (const template of Object.values(DATASET_TEMPLATES)) {
      expect(template.schemaSql).toHaveLength(template.tables.length)
      expect(template.benchmarkScenarios.length).toBeGreaterThan(0)
      for (const table of template.tables) {
        expect(table.columns.some((column) => column.primaryKey)).toBe(true)
      }
    }
  })
})
