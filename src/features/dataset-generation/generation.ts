import { DATASET_TEMPLATES } from './templates'
import type {
  DatasetConfig,
  DatasetRow,
  DatasetRowCounts,
  DatasetTemplate,
} from './types'

type RandomSource = {
  next(): number
}

const COUNTRY_VALUES = [
  'US',
  'GB',
  'DE',
  'FR',
  'CA',
  'JP',
  'AU',
  'BR',
  'IN',
  'NL',
] as const

const CATEGORIES = [
  'Hardware',
  'Accessories',
  'Office',
  'Software',
  'Audio',
  'Gaming',
  'Storage',
  'Networking',
] as const

const STATUS_VALUES = [
  'pending',
  'paid',
  'shipped',
  'delivered',
  'cancelled',
] as const

const DEVICE_VALUES = ['desktop', 'mobile', 'tablet'] as const
const REFERRER_VALUES = [
  'direct',
  'search',
  'social',
  'email',
  'partner',
] as const

const EVENT_VALUES = [
  'page_view',
  'search',
  'add_to_cart',
  'checkout',
  'purchase',
  'sign_up',
] as const

function hashString(value: string): number {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function createRandom(
  seed: number,
  tableName: string,
  rowIndex: number,
): RandomSource {
  let state = hashString(`${seed}:${tableName}:${rowIndex}`)
  return {
    next(): number {
      state += 0x6d2b79f5
      let value = state
      value = Math.imul(value ^ (value >>> 15), value | 1)
      value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
      return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296
    },
  }
}

function pickIndex(
  count: number,
  random: RandomSource,
  distribution: DatasetConfig['distribution'],
  skewStrength: number,
): number {
  const value = random.next()
  const adjusted =
    distribution === 'skewed' ? Math.pow(value, 1 + skewStrength * 8) : value
  return Math.min(count - 1, Math.floor(adjusted * count))
}

function pickValue<T>(
  values: readonly T[],
  random: RandomSource,
  distribution: DatasetConfig['distribution'],
  skewStrength: number,
): T {
  return values[pickIndex(values.length, random, distribution, skewStrength)]
}

function timestampInRange(config: DatasetConfig, random: RandomSource): string {
  const start = Date.parse(config.timestampStart)
  const end = Date.parse(config.timestampEnd)
  return new Date(start + random.next() * (end - start)).toISOString()
}

function decimal(value: number): string {
  return value.toFixed(2)
}

function getRowCounts(config: DatasetConfig): DatasetRowCounts {
  const template = DATASET_TEMPLATES[config.template]
  const counts: DatasetRowCounts = {}

  for (const table of template.tables) {
    if (table.rowCountRule === 'record-count') {
      counts[table.name] = config.recordCount
    } else {
      const scale = table.scale ?? 1
      counts[table.name] = Math.max(
        table.minimumRows ?? 1,
        Math.round(config.recordCount * scale),
      )
    }
  }
  return counts
}

function createRow(
  template: DatasetTemplate,
  tableName: string,
  rowIndex: number,
  config: DatasetConfig,
  counts: DatasetRowCounts,
): DatasetRow {
  const random = createRandom(config.seed, tableName, rowIndex)
  const id = rowIndex + 1
  const categoryIndex = pickIndex(
    config.cardinality,
    random,
    config.distribution,
    config.skewStrength,
  )
  const category = CATEGORIES[categoryIndex] ?? `Category ${categoryIndex + 1}`
  const country = pickValue(
    COUNTRY_VALUES,
    random,
    config.distribution,
    config.skewStrength,
  )
  const createdAt = timestampInRange(config, random)

  if (template === 'e-commerce') {
    if (tableName === 'customers') {
      return {
        id,
        name: `Customer ${id}`,
        email: `customer${id}@example.test`,
        country,
        created_at: createdAt,
      }
    }
    if (tableName === 'products') {
      return {
        id,
        name: `Product ${id}`,
        category,
        price: decimal(5 + random.next() * 995),
        created_at: createdAt,
      }
    }
    if (tableName === 'orders') {
      const customerId =
        pickIndex(
          counts.customers,
          random,
          config.distribution,
          config.skewStrength,
        ) + 1
      return {
        id,
        customer_id: customerId,
        status: pickValue(
          STATUS_VALUES,
          random,
          config.distribution,
          config.skewStrength,
        ),
        total: decimal(10 + random.next() * 990),
        created_at: createdAt,
      }
    }
    if (tableName === 'order_items') {
      return {
        id,
        order_id:
          pickIndex(
            counts.orders,
            random,
            config.distribution,
            config.skewStrength,
          ) + 1,
        product_id:
          pickIndex(
            counts.products,
            random,
            config.distribution,
            config.skewStrength,
          ) + 1,
        quantity: 1 + pickIndex(5, random, 'uniform', 0),
        unit_price: decimal(5 + random.next() * 995),
      }
    }
  }

  if (template === 'inventory') {
    if (tableName === 'products') {
      return {
        id,
        sku: `SKU-${String(id).padStart(6, '0')}`,
        name: `Inventory Product ${id}`,
        category,
        unit_cost: decimal(1 + random.next() * 499),
        created_at: createdAt,
      }
    }
    if (tableName === 'warehouses') {
      return {
        id,
        name: `Warehouse ${id}`,
        region: country,
        capacity: 10_000 + pickIndex(90_000, random, 'uniform', 0),
      }
    }
    if (tableName === 'suppliers') {
      return {
        id,
        name: `Supplier ${id}`,
        country,
        reliability: (0.75 + random.next() * 0.249).toFixed(3),
      }
    }
    if (tableName === 'stock_movements') {
      return {
        id,
        product_id:
          pickIndex(
            counts.products,
            random,
            config.distribution,
            config.skewStrength,
          ) + 1,
        warehouse_id:
          pickIndex(
            counts.warehouses,
            random,
            config.distribution,
            config.skewStrength,
          ) + 1,
        supplier_id:
          random.next() < 0.35
            ? pickIndex(
                counts.suppliers,
                random,
                config.distribution,
                config.skewStrength,
              ) + 1
            : null,
        movement_type: random.next() < 0.55 ? 'inbound' : 'outbound',
        quantity: 1 + pickIndex(500, random, 'uniform', 0),
        occurred_at: createdAt,
      }
    }
  }

  if (template === 'event-analytics') {
    if (tableName === 'users') {
      return {
        id,
        email: `user${id}@example.test`,
        country,
        created_at: createdAt,
      }
    }
    if (tableName === 'sessions') {
      const startedAt = Date.parse(createdAt)
      const durationMs = 60_000 + random.next() * 7_200_000
      return {
        id,
        user_id:
          pickIndex(
            counts.users,
            random,
            config.distribution,
            config.skewStrength,
          ) + 1,
        started_at: createdAt,
        ended_at: new Date(startedAt + durationMs).toISOString(),
        device: pickValue(
          DEVICE_VALUES,
          random,
          config.distribution,
          config.skewStrength,
        ),
        referrer: pickValue(
          REFERRER_VALUES,
          random,
          config.distribution,
          config.skewStrength,
        ),
      }
    }
    if (tableName === 'events') {
      const sessionId =
        pickIndex(
          counts.sessions,
          random,
          config.distribution,
          config.skewStrength,
        ) + 1
      const userId =
        pickIndex(
          counts.users,
          random,
          config.distribution,
          config.skewStrength,
        ) + 1
      return {
        id,
        session_id: sessionId,
        user_id: userId,
        event_name: pickValue(
          EVENT_VALUES,
          random,
          config.distribution,
          config.skewStrength,
        ),
        properties: JSON.stringify({
          source: 'synthetic',
          sequence: pickIndex(100, random, 'uniform', 0),
        }),
        occurred_at: createdAt,
      }
    }
  }

  throw new Error(`Unsupported dataset table: ${template}.${tableName}`)
}

export function generateDatasetBatch(
  config: DatasetConfig,
  tableName: string,
  offset: number,
  count: number,
): DatasetRow[] {
  const counts = getRowCounts(config)
  const rows: DatasetRow[] = []

  for (let index = 0; index < count; index += 1) {
    rows.push(
      createRow(config.template, tableName, offset + index, config, counts),
    )
  }
  return rows
}

export function getDatasetRowCounts(config: DatasetConfig): DatasetRowCounts {
  return getRowCounts(config)
}

export function calculateDatasetFingerprint(config: DatasetConfig): string {
  const canonical = JSON.stringify({
    template: config.template,
    recordCount: config.recordCount,
    seed: config.seed,
    distribution: config.distribution,
    skewStrength: config.skewStrength,
    timestampStart: config.timestampStart,
    timestampEnd: config.timestampEnd,
    cardinality: config.cardinality,
    templateVersion: DATASET_TEMPLATES[config.template].version,
  })
  let hash = 2166136261
  for (let index = 0; index < canonical.length; index += 1) {
    hash ^= canonical.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return `dset-${(hash >>> 0).toString(16).padStart(8, '0')}`
}
