# Dataset templates and generation methodology

QueryBench generates synthetic data locally. It uses no external data source,
and generated values are reproducible from the saved configuration.

## Templates

### E-commerce

Tables:

- `customers`: customer identity, country, and creation timestamp
- `products`: product name, category, price, and creation timestamp
- `orders`: customer foreign key, status, total, and creation timestamp
- `order_items`: order and product foreign keys, quantity, and unit price

Supported benchmark scenarios:

- Customer order history
- Category revenue aggregation
- Order item join and filtering

### Inventory

Tables:

- `products`: SKU, name, category, unit cost, and creation timestamp
- `warehouses`: warehouse name, region, and capacity
- `suppliers`: supplier name, country, and reliability
- `stock_movements`: product, warehouse, optional supplier, movement type,
  quantity, and timestamp

Supported benchmark scenarios:

- Warehouse stock movement history
- Supplier reliability aggregation
- Product movement joins

### Event analytics

Tables:

- `users`: email, country, and creation timestamp
- `sessions`: user foreign key, start/end timestamps, device, and referrer
- `events`: session and user foreign keys, event name, JSON properties, and
  timestamp

Supported benchmark scenarios:

- User session funnel
- Event sequence analysis
- Session duration aggregation

## Configuration

Every template accepts:

- `recordCount`: the base entity count
- `seed`: the deterministic random seed
- `distribution`: `uniform` or `skewed`
- `skewStrength`: skew amount from 0 to 1
- `timestampStart` and `timestampEnd`: timestamp range
- `cardinality`: number of categorical values
- `batchSize`: rows requested from the generation worker per batch
- `allowLargeDataset`: explicit confirmation for base counts above 10,000

The UI provides conservative presets of 100, 1,000, and 10,000 base records.
The maximum base count is 100,000 and requires explicit confirmation.

## Row-count rules

The template definition controls each table's row count:

- E-commerce: customers = base count, products = 20% of base (minimum 10),
  orders = 3x base, order items = 9x base.
- Inventory: products = base count, warehouses = 5% (minimum 5), suppliers =
  10% (minimum 5), stock movements = 4x base.
- Event analytics: users = base count, sessions = 2x base, events = 10x base.

The UI displays row counts for loaded tables. The configuration fingerprint
identifies the generator settings. Imported rows can differ from generated rows.

## Deterministic generation

Each row uses a PRNG initialized from the seed, table name, and row index.
This makes generation independent of batch size and allows the same
configuration to reproduce the same rows.

The fingerprint is a deterministic hash of the template version and
configuration. It identifies the intended dataset configuration, not a
measurement or a benchmark result.

## Distributions

Uniform generation uses the PRNG's uniform value directly. Skewed generation
raises the uniform value to a power controlled by `skewStrength`, concentrating
values toward the lower end of the selected domain. This supports realistic
hot-key and frequent-category experiments.

Timestamp values are uniformly placed within the configured range. Cardinality
controls the number of distinct categorical values used by generated fields.

## Loading and persistence

Dataset generation runs in a dedicated Web Worker and sends batches to the
main thread. `DatasetService` loads those batches through `DatabaseEngine`,
which also runs PGlite in a worker. The database is reset before generation,
and every insert is parameterized.

Configurations are saved in IndexedDB. JSON exports contain all tables,
configuration, and fingerprint. CSV exports contain one selected table.
JSON import checks configured row counts and validates required values before
resetting the workspace. CSV import validates headers, widths and configured row
limits, then creates the selected table in a clean temporary database. The export
buttons regenerate from the current configuration. They do not export edits made
to workspace tables.
