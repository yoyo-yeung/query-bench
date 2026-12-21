# QueryBench Architecture

## Overview

QueryBench is a static React application that runs PostgreSQL-compatible
experiments in the browser. It uses PGlite for database execution, Web Workers
for expensive operations, IndexedDB for durable local persistence, and
browser-only state management.

The application is designed for GitHub Pages deployment. Every build artifact
is static; no runtime server or hosted database is required.

## Boundary map

- `src/app`: application composition and top-level providers.
- `src/features/sql-execution/components`: responsive application shell and workspace UI.
- `src/features/dataset-generation`: reproducible dataset specifications and
  generation orchestration, worker protocols, persistence, and UI.
- `src/features/sql-execution`: database execution API and worker boundaries.
- `src/features/benchmarking`: benchmark runs, repetitions, and result
  collection, statistics, persistence, and UI.
- `src/features/execution-plans`: plan parsing and visualization.
- `src/features/correctness`: result comparison and controlled correctness
  verification.
- `src/features/ai-assistant`: optional OpenRouter client, prompt construction,
  proposal validation, and confirmation-gated UI.
- `src/features/experiment-persistence`: IndexedDB schemas and experiment
  persistence.
- `src/features/benchmarking/statistics.ts`: deterministic descriptive statistics
  and comparison calculations.

## Database execution model

The SQL workspace submits requests to `DatabaseEngine`, which owns a dedicated
PGlite Web Worker. The worker creates an in-memory PGlite database and executes
queries without blocking the UI thread.

The main-thread and worker protocol is typed and validated with Zod. Requests
contain a request ID, operation, SQL parameters, and result limit. Responses
contain query results, schema metadata, or structured database errors.

PGlite's query API does not provide a reliable cancellation signal. Query
timeouts and user cancellation therefore terminate the worker and create a
fresh worker/database. All pending requests are rejected when the worker is replaced. Initialization, reset and introspection also have deadlines. The
database is intentionally in-memory and temporary.

Result previews are capped after PGlite materializes the query response. The UI defaults to 5,000
rows and reports when a result was truncated.

## Schema and SQL behavior

Schema introspection queries PostgreSQL `information_schema` tables and maps
them into typed table and column records. SQL execution supports parameterized
queries. Invalid SQL is returned as a structured error with PostgreSQL code,
detail, hint, and position where available.

The sample database is loaded by executing a sequence of DDL and DML statements
against the temporary database.

## Dataset generation model

`DatasetService` is UI-independent and accepts the existing database engine API.
It validates configurations with Zod, resets the temporary database, creates
the selected template schema, and loads generated rows through the database
engine in configurable batches.

A dedicated dataset worker generates rows. The service requests batches by
table and offset, which limits the number of generated rows transferred through the main thread at once.
Abort signals terminate the generation worker and cancel any active database
request. The database engine then recovers by replacing its worker.

Generation uses a row-level seeded PRNG. The seed, table name, and row index
determine the random stream, so changing batch size does not change generated
values. The dataset fingerprint is derived from the template version and
configuration, and is checked when JSON datasets are imported.

Dataset configurations are stored in IndexedDB. JSON exports contain the
configuration, fingerprint, and every table. CSV exports contain one selected
table. JSON imports restore all tables; CSV imports create a selected table
without foreign-key constraints for a clean standalone import.

## Benchmark execution model

`BenchmarkService` accepts independent baseline and candidate database APIs and
dataset services. It restores each dataset in its own database worker, applies
the variant setup SQL, runs warm-ups, and then executes measured queries.

Measured query order alternates when enabled. The service records both PGlite
worker-observed query duration and client elapsed time. Dataset generation and setup
durations are stored separately and are never included in query measurements.

Warm-up records are retained in raw results but excluded from summary
statistics. Query failures are recorded as failures rather than removed.
Complete result fingerprints are compared for each measured iteration.

The service calculates summary statistics in a UI-independent module. The UI
renders raw measurements, summary cards, and charts. Saved benchmark
experiments contain the validated configuration, raw measurements, failures,
summary statistics, environment metadata, and timestamps.

## Execution plan model

`ExecutionPlanService` uses the existing database engine API to execute
`EXPLAIN (FORMAT JSON)` or, only when explicitly approved,
`EXPLAIN (ANALYZE, FORMAT JSON)`. PGlite supports both forms in the embedded
PostgreSQL version.

The parser converts PostgreSQL JSON into a typed tree with parent/child IDs,
operation, relation/index names, estimated cost/rows, actual rows/time/loops,
filters, join/index conditions, and buffer statistics. The raw JSON is retained
for inspection.

Plan comparison and rule-based findings are UI-independent. Findings are
contextual observations, not automated efficiency judgments. Plan changes,
estimated-versus-actual differences, scans, sorts, nested loops, and high
costs are reported from plan data.

React Flow renders interactive plan trees in the browser. Plan trees support
zoom, pan, expand/collapse, node details, operation highlighting, and raw JSON
inspection. Baseline and candidate plans are shown side by side.

EXPLAIN ANALYZE executes SQL. The plan service rejects analyzed collection
unless approval is present and rejects destructive statements unless
destructive approval is also present. Instrumentation plans are stored
separate from regular benchmark measurements.

## Correctness verification model

`ResultComparisonService` compares complete `QueryResult` values without
using simple sets. Ordered mode compares row positions. Multiset mode preserves
duplicate multiplicity while ignoring row order.

Column names and PostgreSQL data type IDs are checked before row comparison.
Numeric values use exact decimal parsing. Float columns can use a configured
absolute tolerance. Date/timestamp strings retain microsecond precision. Correctness queries preserve
JSON/JSONB as PostgreSQL text to avoid JavaScript numeric rounding.

`CorrectnessVerificationService` restores equivalent baseline/candidate
dataset states, applies variant setup SQL, executes supported queries in read-only PostgreSQL transactions, and compares complete results. It rejects known nondeterministic
operations and reports truncated results as inconclusive.

Correctness reports are stored with benchmark runs. A candidate can be labelled
a verified improvement only when benchmark failures are absent, correctness
passes, all measured samples are valid, and the candidate mean is lower.

## Optional AI assistant model

The AI assistant is an optional, browser-only OpenRouter integration. It uses
the OpenAI-compatible chat completion API at
`https://openrouter.ai/api/v1`. The default model is `openrouter/free`.

The client validates model availability and zero pricing from OpenRouter's
public models endpoint before a chat request. Paid models are rejected.
The API key is held in memory only and is never persisted or included in
benchmark exports.

The assistant receives only explicitly approved baseline SQL and the configured
synthetic table/column schema, with default expressions omitted. Results, plans,
indexes, and correctness reports stay local. Model discovery requires a user action.

Model output is parsed with Zod and treated as untrusted. Candidate SQL must
be supported read-only SQL. Setup SQL is reviewed by the user, and destructive
setup statements are rejected by the proposal service. The UI requires explicit
confirmation before replacing candidate SQL/setup.

Proposal acceptance does not run correctness or performance tests. The user
must start the benchmark workflow, which runs correctness verification and
real PGlite measurements before a verified-improvement label is produced.

## Data and state

- React component state holds UI state. Zustand is a transitive React Flow dependency.
- IndexedDB stores durable SQL experiments, query history, and dataset
  configurations.
- Benchmark persistence is implemented through the benchmark feature.
- Correctness reports are persisted with benchmark experiments.
- Browser storage is the source of truth for all experiment data.
- Core application data stays local. Optional AI context is sent only after
  the user supplies a key and requests an OpenRouter proposal.

## Deployment

Vite builds static assets with a `/query-bench/` base path for GitHub Pages.
The repository workflow uploads `dist` as a Pages artifact. A repository with
a different name must update the Vite base path or provide an equivalent
deployment configuration.

PGlite and Monaco editor workers are bundled by Vite as static worker assets.
The application uses no cross-origin isolation, shared-array-buffer headers,
server endpoints, or external database.

## Future integrations

The optional AI assistant is the only external integration. It requires
user-provided credentials at runtime and must never embed private API keys.
