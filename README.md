# QueryBench

QueryBench is a browser-based PostgreSQL performance experimentation
laboratory for software engineers. It generates reproducible datasets,
executes real SQL in PGlite, compares query variants, verifies result
equivalence, and visualizes PostgreSQL execution plans.

The application is entirely client-side and deploys as static assets to
GitHub Pages.

## Live demo and release status

- **Live demo:** not yet verified in this release pass.
- **GitHub Pages workflow:** configured for repository subpath deployment.
- **Deployment verification:** [manual steps](docs/deployment.md).
- **Licence:** pending repository-owner confirmation; no licence file is added
  until the choice is confirmed.

## Actual application screenshots

![QueryBench SQL workspace](docs/screenshots/querybench-workspace.png)

![QueryBench benchmark and correctness report](docs/screenshots/querybench-benchmark.png)

Screenshots are captured from the production build with Playwright.

## Core features

- Real PostgreSQL-compatible query execution with PGlite in a Web Worker.
- Monaco SQL editor, schema explorer, query history, result table, duration,
  errors, formatting, sample database, and reset.
- Seeded synthetic datasets for E-commerce, Inventory, and Event analytics.
- Batched worker generation, cancellation, progress, presets, preview,
  IndexedDB configuration storage, and JSON/CSV import/export.
- Controlled baseline/candidate benchmarks with independent database states,
  warm-ups, alternating execution order, setup separation, raw measurements,
  and failure recording.
- Benchmark custom SQL-workspace tables, imported data and generated data by
  selecting the current workspace as the benchmark data source.
- Duplicate-aware correctness verification across original, empty, small,
  duplicate-value, skewed, and multiple-seed datasets, with nullable-column
  cases for the inventory template.
- Interactive React Flow execution-plan trees, side-by-side plan comparison,
  raw JSON, node details, and deterministic rule-based findings.
- Optional OpenRouter optimisation proposals with structured output,
  user confirmation, free-model validation, and per-request approval for baseline SQL and schema.

## Database experiment examples

Choose **Index comparison** or **Join aggregation comparison** under **Run a showcase**
to execute a configured experiment with correctness verification. QueryBench
also supports experiments such as:

- Index versus no index.
- Single-column versus composite indexes.
- Alternative JOIN formulations.
- Offset versus keyset pagination.
- Alternative aggregation queries.
- Different synthetic dataset sizes and distributions.
- Baseline/candidate setup SQL with isolated database states.

### Benchmark your own workspace tables

Create or import tables through the SQL workspace, then select **Current workspace tables** in **Benchmark data source**. Enter the baseline and candidate queries, or copy the current SQL editor query into both variants using **Use current workspace query**. Add variant-specific indexes or setup SQL as needed and select **Start benchmark**.

Each run captures the workspace's persistent database state and restores two isolated copies. Correctness checks compare the queries on a fresh copy of this captured data. Workspace snapshots do not include live session state or temporary tables. Reports record the snapshot fingerprint and capture time; another run captures the current workspace again. Snapshot data stays in the browser for the duration of the run. The AI assistant is available for generated synthetic template experiments.

## Architecture

```mermaid
flowchart LR
  UI[React workspace] --> DB[DatabaseEngine]
  DB --> W[Database Web Worker]
  W --> PG[PGlite PostgreSQL]
  DATA[DatasetService] --> DW[Dataset Worker]
  DW --> DATA
  DATA --> DB
  BENCH[BenchmarkService] --> DB
  BENCH --> CORR[CorrectnessVerificationService]
  BENCH --> PLAN[ExecutionPlanService]
  PLAN --> PG
  CORR --> DB
  AI[AiAssistantPanel] --> OR[OpenRouter API]
  UI --> IDB[(IndexedDB)]
```

The application is organized by feature boundary:

- `src/features/sql-execution`: PGlite worker, protocol, database lifecycle.
- `src/features/dataset-generation`: templates, seeded worker generation,
  persistence, import/export.
- `src/features/benchmarking`: benchmark orchestration, statistics,
  persistence, UI.
- `src/features/correctness`: result comparison and controlled verification.
- `src/features/execution-plans`: plan parsing, comparison, findings,
  visualization.
- `src/features/ai-assistant`: optional OpenRouter client and confirmation
  workflow.

## Browser-only deployment

QueryBench uses static Vite assets only. It has no backend, serverless function,
hosted database, authentication, account system, or Docker requirement.

PGlite and Monaco workers are bundled as static assets. GitHub Pages
serves the application under `/query-bench/`. The build does not require
cross-origin isolation or custom response headers.

## Technology

- React 19 and strict TypeScript
- Vite and Tailwind CSS
- PGlite PostgreSQL
- Web Workers
- IndexedDB
- Zod
- Monaco Editor
- React Flow
- Recharts
- Vitest and Testing Library
- Playwright
- ESLint and Prettier
- GitHub Actions and GitHub Pages

## Benchmark methodology

The benchmark engine:

1. Restores equivalent synthetic datasets in independent database workers.
2. Applies baseline/candidate setup SQL separately.
3. Runs configurable warm-ups.
4. Runs measured iterations, alternating execution order where enabled.
5. Records worker-observed query duration and client elapsed time.
6. Keeps dataset generation and setup durations separate.
7. Records failures rather than silently excluding them.
8. Calculates minimum, maximum, mean, median, sample standard deviation, P95,
   speedup ratio, and percentage change.

See [benchmark methodology](docs/benchmark-methodology.md).

### Measured results

The production Chromium release test ran the index comparison with seed 42,
100 base records, three measured iterations and no warm-ups.

| Baseline mean | Candidate mean | Speedup | Percentage change | Correctness      | Verified improvement |
| ------------- | -------------- | ------- | ----------------- | ---------------- | -------------------- |
| 0.567 ms      | 0.767 ms       | 0.739x  | +35.29%           | 8/8 cases passed | No                   |

The candidate was slower in this browser run. See
[implementation review](docs/implementation-review.md) for configuration, raw
summary statistics and validation evidence. Browser scheduling, WASM
compilation, worker communication, memory pressure and CPU contention affect
the timings.

## Correctness verification

Correctness verification uses:

- Ordered comparison.
- Duplicate-aware order-independent multiset comparison.
- Column compatibility checks.
- Exact numeric parsing.
- Date/timestamp normalization.
- Configurable absolute floating-point tolerance.
- NULL handling and row-count reporting.

Truncated result previews are inconclusive. Passing a finite test set does not
prove mathematical equivalence for every possible database.

See [correctness verification](docs/correctness-verification.md).

## Optional AI workflow

OpenRouter integration is optional and disabled without a user-provided key.
The assistant:

1. Requests explicit approval to send the baseline SQL and configured
   synthetic table/column schema.
2. Requests structured proposals from `openrouter/free` or another compatible
   free model.
3. Validates model output with Zod.
4. Presents proposals for explicit user confirmation.
5. Applies candidate SQL/setup only after confirmation.
6. Requires a separate correctness and performance benchmark run.

Result rows, plans, indexes and correctness reports remain local. API keys
remain in memory and are never persisted or exported.

See [AI design](docs/ai-design.md).

## Installation and development

Requirements:

- Node.js 20.19 or newer.
- npm.
- Chromium for Playwright end-to-end tests.

```sh
npm ci
npm run dev
```

The development server prints the local URL. The production build is written to
`dist`.

## Testing

```sh
npm run lint
npm run typecheck
npm run test
npm run build
npx playwright install chromium
npm run test:e2e
```

Playwright tests run against the production build under `/query-bench/`.
They cover real PGlite assets, sample database creation, SQL execution,
benchmarking, plan comparison, incorrect result detection, saved experiment
restoration, cancellation, report export, and unavailable AI services.

## Privacy and security

- Database contents stay in the browser. The optional AI workflow sends only
  explicitly approved baseline SQL and synthetic schema to OpenRouter.
- Core functionality requires no API key.
- OpenRouter credentials are supplied by the user and stored only in memory.
- No credentials are included in frontend assets, logs, exports, or saved
  experiments.
- AI model output and imported SQL are treated as untrusted.
- Candidate SQL is restricted to supported read-only statements.
- The assistant cannot execute tools or JavaScript.

## Browser and hardware limitations

- PGlite runs PostgreSQL in WebAssembly in the browser.
- Browser scheduling, CPU, memory, WASM compilation, worker communication,
  and garbage collection affect timing.
- QueryBench does not claim cold-cache or warm-cache behavior.
- Browser timings are not representative of production PostgreSQL workloads.
- A finite correctness suite cannot prove equivalence for every possible
  database.
- IndexedDB availability and browser storage quotas vary.
- Large datasets require explicit confirmation and may strain mobile browsers.
- Workspace databases are temporary; IndexedDB saves configurations, SQL history
  and benchmark reports. Regenerate a dataset after reloading the page.

## Future improvements

- Additional dataset templates and data distributions.
- Larger, configurable benchmark matrices.
- Richer plan comparison and execution-plan deltas.
- Result import/export for correctness reports.
- Optional persisted AI preferences without credentials.
- Additional browser and hardware reproducibility metadata.

## Documentation

- [Architecture](docs/architecture.md)
- [Dataset templates](docs/datasets.md)
- [Benchmark methodology](docs/benchmark-methodology.md)
- [Correctness verification](docs/correctness-verification.md)
- [Execution plan analysis](docs/execution-plan-analysis.md)
- [AI design](docs/ai-design.md)
- [GitHub Pages deployment](docs/deployment.md)
- [Testing](docs/testing.md)
- [Implementation review](docs/implementation-review.md)
- [Roadmap](ROADMAP.md)
- [Agent guidance](AGENTS.md)
