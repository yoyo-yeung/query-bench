import type { DatasetTemplate, DatasetTemplateDefinition } from './types'

export const DATASET_TEMPLATES: Record<
  DatasetTemplate,
  DatasetTemplateDefinition
> = {
  'e-commerce': {
    id: 'e-commerce',
    name: 'E-commerce',
    description:
      'Customers, products, orders, and order items for transactional workloads.',
    version: 1,
    tables: [
      {
        name: 'customers',
        rowCountRule: 'record-count',
        columns: [
          { name: 'id', type: 'integer', nullable: false, primaryKey: true },
          { name: 'name', type: 'text', nullable: false },
          { name: 'email', type: 'text', nullable: false },
          { name: 'country', type: 'text', nullable: false },
          { name: 'created_at', type: 'timestamptz', nullable: false },
        ],
      },
      {
        name: 'products',
        rowCountRule: 'scaled',
        scale: 0.2,
        minimumRows: 10,
        columns: [
          { name: 'id', type: 'integer', nullable: false, primaryKey: true },
          { name: 'name', type: 'text', nullable: false },
          { name: 'category', type: 'text', nullable: false },
          { name: 'price', type: 'numeric(10,2)', nullable: false },
          { name: 'created_at', type: 'timestamptz', nullable: false },
        ],
      },
      {
        name: 'orders',
        rowCountRule: 'scaled',
        scale: 3,
        columns: [
          { name: 'id', type: 'integer', nullable: false, primaryKey: true },
          {
            name: 'customer_id',
            type: 'integer',
            nullable: false,
            foreignKey: { table: 'customers', column: 'id' },
          },
          { name: 'status', type: 'text', nullable: false },
          { name: 'total', type: 'numeric(10,2)', nullable: false },
          { name: 'created_at', type: 'timestamptz', nullable: false },
        ],
      },
      {
        name: 'order_items',
        rowCountRule: 'scaled',
        scale: 9,
        columns: [
          { name: 'id', type: 'integer', nullable: false, primaryKey: true },
          {
            name: 'order_id',
            type: 'integer',
            nullable: false,
            foreignKey: { table: 'orders', column: 'id' },
          },
          {
            name: 'product_id',
            type: 'integer',
            nullable: false,
            foreignKey: { table: 'products', column: 'id' },
          },
          { name: 'quantity', type: 'integer', nullable: false },
          { name: 'unit_price', type: 'numeric(10,2)', nullable: false },
        ],
      },
    ],
    benchmarkScenarios: [
      'Customer order history',
      'Category revenue aggregation',
      'Order item join and filtering',
    ],
    schemaSql: [
      `CREATE TABLE customers (
        id integer PRIMARY KEY,
        name text NOT NULL,
        email text NOT NULL,
        country text NOT NULL,
        created_at timestamptz NOT NULL
      )`,
      `CREATE TABLE products (
        id integer PRIMARY KEY,
        name text NOT NULL,
        category text NOT NULL,
        price numeric(10,2) NOT NULL,
        created_at timestamptz NOT NULL
      )`,
      `CREATE TABLE orders (
        id integer PRIMARY KEY,
        customer_id integer NOT NULL REFERENCES customers(id),
        status text NOT NULL,
        total numeric(10,2) NOT NULL,
        created_at timestamptz NOT NULL
      )`,
      `CREATE TABLE order_items (
        id integer PRIMARY KEY,
        order_id integer NOT NULL REFERENCES orders(id),
        product_id integer NOT NULL REFERENCES products(id),
        quantity integer NOT NULL,
        unit_price numeric(10,2) NOT NULL
      )`,
    ],
  },
  inventory: {
    id: 'inventory',
    name: 'Inventory',
    description:
      'Products, warehouses, suppliers, and stock movements for inventory workloads.',
    version: 1,
    tables: [
      {
        name: 'products',
        rowCountRule: 'record-count',
        columns: [
          { name: 'id', type: 'integer', nullable: false, primaryKey: true },
          { name: 'sku', type: 'text', nullable: false },
          { name: 'name', type: 'text', nullable: false },
          { name: 'category', type: 'text', nullable: false },
          { name: 'unit_cost', type: 'numeric(10,2)', nullable: false },
          { name: 'created_at', type: 'timestamptz', nullable: false },
        ],
      },
      {
        name: 'warehouses',
        rowCountRule: 'scaled',
        scale: 0.05,
        minimumRows: 5,
        columns: [
          { name: 'id', type: 'integer', nullable: false, primaryKey: true },
          { name: 'name', type: 'text', nullable: false },
          { name: 'region', type: 'text', nullable: false },
          { name: 'capacity', type: 'integer', nullable: false },
        ],
      },
      {
        name: 'suppliers',
        rowCountRule: 'scaled',
        scale: 0.1,
        minimumRows: 5,
        columns: [
          { name: 'id', type: 'integer', nullable: false, primaryKey: true },
          { name: 'name', type: 'text', nullable: false },
          { name: 'country', type: 'text', nullable: false },
          { name: 'reliability', type: 'numeric(4,3)', nullable: false },
        ],
      },
      {
        name: 'stock_movements',
        rowCountRule: 'scaled',
        scale: 4,
        columns: [
          { name: 'id', type: 'integer', nullable: false, primaryKey: true },
          {
            name: 'product_id',
            type: 'integer',
            nullable: false,
            foreignKey: { table: 'products', column: 'id' },
          },
          {
            name: 'warehouse_id',
            type: 'integer',
            nullable: false,
            foreignKey: { table: 'warehouses', column: 'id' },
          },
          {
            name: 'supplier_id',
            type: 'integer',
            nullable: true,
            foreignKey: { table: 'suppliers', column: 'id' },
          },
          { name: 'movement_type', type: 'text', nullable: false },
          { name: 'quantity', type: 'integer', nullable: false },
          { name: 'occurred_at', type: 'timestamptz', nullable: false },
        ],
      },
    ],
    benchmarkScenarios: [
      'Warehouse stock movement history',
      'Supplier reliability aggregation',
      'Product movement joins',
    ],
    schemaSql: [
      `CREATE TABLE products (
        id integer PRIMARY KEY,
        sku text NOT NULL,
        name text NOT NULL,
        category text NOT NULL,
        unit_cost numeric(10,2) NOT NULL,
        created_at timestamptz NOT NULL
      )`,
      `CREATE TABLE warehouses (
        id integer PRIMARY KEY,
        name text NOT NULL,
        region text NOT NULL,
        capacity integer NOT NULL
      )`,
      `CREATE TABLE suppliers (
        id integer PRIMARY KEY,
        name text NOT NULL,
        country text NOT NULL,
        reliability numeric(4,3) NOT NULL
      )`,
      `CREATE TABLE stock_movements (
        id integer PRIMARY KEY,
        product_id integer NOT NULL REFERENCES products(id),
        warehouse_id integer NOT NULL REFERENCES warehouses(id),
        supplier_id integer REFERENCES suppliers(id),
        movement_type text NOT NULL,
        quantity integer NOT NULL,
        occurred_at timestamptz NOT NULL
      )`,
    ],
  },
  'event-analytics': {
    id: 'event-analytics',
    name: 'Event analytics',
    description:
      'Users, sessions, and events for funnel and sequence analysis.',
    version: 1,
    tables: [
      {
        name: 'users',
        rowCountRule: 'record-count',
        columns: [
          { name: 'id', type: 'integer', nullable: false, primaryKey: true },
          { name: 'email', type: 'text', nullable: false },
          { name: 'country', type: 'text', nullable: false },
          { name: 'created_at', type: 'timestamptz', nullable: false },
        ],
      },
      {
        name: 'sessions',
        rowCountRule: 'scaled',
        scale: 2,
        columns: [
          { name: 'id', type: 'integer', nullable: false, primaryKey: true },
          {
            name: 'user_id',
            type: 'integer',
            nullable: false,
            foreignKey: { table: 'users', column: 'id' },
          },
          { name: 'started_at', type: 'timestamptz', nullable: false },
          { name: 'ended_at', type: 'timestamptz', nullable: false },
          { name: 'device', type: 'text', nullable: false },
          { name: 'referrer', type: 'text', nullable: false },
        ],
      },
      {
        name: 'events',
        rowCountRule: 'scaled',
        scale: 10,
        columns: [
          { name: 'id', type: 'integer', nullable: false, primaryKey: true },
          {
            name: 'session_id',
            type: 'integer',
            nullable: false,
            foreignKey: { table: 'sessions', column: 'id' },
          },
          {
            name: 'user_id',
            type: 'integer',
            nullable: false,
            foreignKey: { table: 'users', column: 'id' },
          },
          { name: 'event_name', type: 'text', nullable: false },
          { name: 'properties', type: 'jsonb', nullable: false },
          { name: 'occurred_at', type: 'timestamptz', nullable: false },
        ],
      },
    ],
    benchmarkScenarios: [
      'User session funnel',
      'Event sequence analysis',
      'Session duration aggregation',
    ],
    schemaSql: [
      `CREATE TABLE users (
        id integer PRIMARY KEY,
        email text NOT NULL,
        country text NOT NULL,
        created_at timestamptz NOT NULL
      )`,
      `CREATE TABLE sessions (
        id integer PRIMARY KEY,
        user_id integer NOT NULL REFERENCES users(id),
        started_at timestamptz NOT NULL,
        ended_at timestamptz NOT NULL,
        device text NOT NULL,
        referrer text NOT NULL
      )`,
      `CREATE TABLE events (
        id integer PRIMARY KEY,
        session_id integer NOT NULL REFERENCES sessions(id),
        user_id integer NOT NULL REFERENCES users(id),
        event_name text NOT NULL,
        properties jsonb NOT NULL,
        occurred_at timestamptz NOT NULL
      )`,
    ],
  },
}

export function getDatasetTemplate(
  template: DatasetTemplate,
): DatasetTemplateDefinition {
  return DATASET_TEMPLATES[template]
}
