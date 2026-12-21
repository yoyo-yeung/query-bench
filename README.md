# QueryBench

QueryBench is a browser-based PostgreSQL performance experimentation and
benchmarking laboratory. It is designed for developers who want to generate
datasets, execute SQL, compare query performance, investigate execution plans,
and verify that optimizations preserve query results.

QueryBench includes a browser PostgreSQL engine, interactive SQL workspace,
configurable synthetic dataset generation, and controlled SQL performance
benchmarking. Execution-plan visualization remains planned.

## Principles

- Entirely client-side
- Static GitHub Pages deployment
- No backend, serverless function, hosted database, account, or API key required
- Browser-local databases and experiment data
- Web Worker execution for expensive database operations
- PGlite PostgreSQL queries with configurable timeout and result limits
- IndexedDB persistence for saved SQL experiments
- Deterministic synthetic datasets with seeded generation
- Controlled baseline/candidate SQL benchmarking
- Automated query correctness verification
- Optional OpenRouter SQL optimisation assistant
- PostgreSQL execution plan parsing, comparison, and visualization
- Deterministic, reproducible behavior
- Real benchmark measurements only

## Technology

- React and TypeScript
- Vite and Tailwind CSS
- PGlite
- Zustand
- IndexedDB
- Zod
- Monaco Editor
- Recharts
- Vitest and Testing Library
- ESLint and Prettier

## Getting started

Requirements: Node.js 20.19 or newer and npm.

```sh
npm install
npm run dev
```

The development server prints the local URL. The production build is written to
`dist`.

## SQL workspace

The workspace runs PostgreSQL inside a dedicated Web Worker using PGlite. It
includes:

- Monaco SQL editor with PostgreSQL formatting
- Database schema explorer with table and column details
- Query execution, duration, result table, and useful SQL errors
- Query history and saved experiments in IndexedDB
- Sample database loading and database reset
- Query cancellation with worker termination and database recovery

Database operations run in a worker, so the main UI thread remains responsive.
The database is temporary and in-memory. It is reset when the page reloads
unless a SQL experiment is saved in browser storage.

## Dataset generation

The dataset panel can generate reproducible relational data for:

- E-commerce: customers, products, orders, and order items
- Inventory: products, warehouses, suppliers, and stock movements
- Event analytics: users, sessions, and events

Each template includes PostgreSQL DDL, primary and foreign keys, row-count
rules, timestamp ranges, cardinality controls, uniform/skewed distributions,
and benchmark scenarios. Generation runs in a dedicated worker and loads data
to PGlite in batches. Generation can be cancelled and reports progress.

Configurations can be saved to IndexedDB and regenerated from the saved
configuration. Full datasets can be exported as JSON or individual tables as
CSV. JSON and CSV files can be imported back into the experimental database.

See [Dataset templates and methodology](docs/datasets.md) for schema and
generation details.

## SQL benchmarking

The benchmark workspace compares a baseline SQL query with a candidate query
using independent PGlite database workers. It:

- Restores the selected synthetic dataset before each variant
- Applies baseline and candidate setup SQL separately
- Runs configurable warm-up iterations
- Alternates measured execution order where enabled
- Records engine-reported duration and client elapsed time
- Keeps setup and dataset preparation time out of query measurements
- Records failures and result mismatches
- Calculates minimum, maximum, mean, median, sample standard deviation, P95,
  speedup ratio, and percentage change
- Saves configurations and raw results to IndexedDB
- Exports JSON and CSV

See [Benchmark methodology](docs/benchmark-methodology.md) for experimental
design, known limitations, and interpretation guidance.

## Correctness verification

Benchmarks can verify baseline/candidate results across original, empty,
small, duplicate-value, NULL-value, skewed, and multiple-seed datasets.

Ordered and duplicate-aware multiset comparison modes are supported.
Column compatibility, exact numeric precision, date/timestamp normalization,
NULL handling, and configurable floating-point tolerance are included.

Only supported read-only statements are compared automatically. Known
nondeterministic operations are excluded. Truncated results are reported as
inconclusive.

See [Correctness verification](docs/correctness-verification.md) for
normalization, tolerance, safety, limitations, and reporting details.

## Optional AI assistant

QueryBench can optionally use OpenRouter's OpenAI-compatible chat completion
API. The default model is `openrouter/free`, and compatible free models are
selected from the current public model list. Users provide their own API key
in memory; no application-owned key is bundled.

The assistant receives schema, indexes, plan, benchmark statistics,
correctness results, and baseline SQL. Raw table contents are not sent by
default. Model output is validated, and candidate SQL is not applied without
user confirmation. Correctness and performance tests still determine the
actual outcome.

See [AI design](docs/ai-design.md) for privacy, CORS, model validation,
prompt-injection defenses, and evaluation workflow.

## Execution plan analysis

The benchmark workspace captures PostgreSQL `EXPLAIN (FORMAT JSON)` plans and,
when explicitly approved, `EXPLAIN (ANALYZE, FORMAT JSON)` plans. PGlite
support is verified against the embedded PostgreSQL version.

Plans are rendered as interactive browser-only trees with zoom, pan,
expand/collapse, node details, estimated-versus-actual statistics, raw JSON,
and side-by-side comparison. Rule-based findings identify sequential scans,
index access, estimate differences, sorts, nested loops, high costs, and plan
changes without claiming that any operation is inherently inefficient.

`EXPLAIN ANALYZE` executes SQL. Destructive statements are blocked unless
explicit destructive-analysis approval is selected.

## Commands

```sh
npm run dev          # start Vite
npm run build        # type-check and build static assets
npm run typecheck    # run strict TypeScript checks
npm run lint         # run ESLint
npm run format       # check Prettier formatting
npm run format:fix   # format files
npm run test         # run Vitest once
npm run test:watch   # run Vitest in watch mode
npm run preview      # preview the production build
```

## Deployment

The Vite base path is configured for a GitHub Pages project site at
`/query-bench/`. The included workflow builds the app and deploys `dist` to
GitHub Pages.

If the repository has a different name, update `base` in `vite.config.ts`.

The PGlite worker and Monaco editor workers are bundled as static assets. The
application does not require cross-origin isolation or special hosting headers;
GitHub Pages can serve the production build under its repository subpath.

## Documentation

- [Architecture](docs/architecture.md)
- [Dataset templates](docs/datasets.md)
- [Benchmark methodology](docs/benchmark-methodology.md)
- [Correctness verification](docs/correctness-verification.md)
- [AI design](docs/ai-design.md)
- [Execution plan analysis](docs/execution-plan-analysis.md)
- [Roadmap](ROADMAP.md)
- [Agent guidance](AGENTS.md)
