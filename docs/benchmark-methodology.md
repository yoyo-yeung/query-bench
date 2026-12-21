# Benchmark methodology

QueryBench executes controlled comparisons inside the browser using PGlite.
This document describes the experimental design and limitations. Browser
timings are not representative of production PostgreSQL workloads.

## Experiment configuration

An experiment contains:

- Name and description
- Dataset configuration and deterministic fingerprint
- Baseline SQL and candidate SQL
- Baseline setup SQL and candidate setup SQL
- Warm-up iteration count
- Measured iteration count
- PGlite/database engine version
- Query timeout and result-row limit
- Methodology version
- Optional alternating execution order

The configuration is validated with Zod. For synthetic runs, the dataset
fingerprint must match the supplied dataset configuration. Workspace runs
record a SHA-256 fingerprint of the captured database snapshot archive, along
with its size and capture time. When `workspaceSnapshot` is present, the
stored synthetic dataset configuration is an inactive template setting.

## Experimental design

1. Create independent baseline and candidate database workers.
2. Reset and restore the selected synthetic dataset for each variant.
3. Apply the variant setup SQL to that variant's database.
4. Run the configured warm-up iterations.
5. Run repeated measured iterations.
6. Alternate baseline/candidate order on alternating iterations when enabled.
7. Record raw measurements and failures.
8. Calculate summary statistics and result comparison.

The independent database workers prevent baseline setup SQL from changing
candidate state. The dataset is restored before setup for each variant.

When **Current workspace tables** is selected, a snapshot of the persistent
workspace database is captured once at the start of each run. The baseline
and candidate workers each restore that archive before running their setup
SQL, warm-ups, measurements and plan collection. The original workspace is
left available after capture. The snapshot includes persistent tables, data,
constraints and indexes, while temporary tables and session-specific settings
are outside the supported snapshot workflow. Archive capture and restoration
are outside query duration measurements. The same snapshot is restored again
for a single correctness case. Additional generated seed and edge-case tests
apply only to template-based experiments. Snapshot bytes are held in browser
memory for the run and reports retain the snapshot identity. Rerunning a saved
workspace experiment captures the then-current workspace database.

## Timing definitions

Two timing values are recorded:

- **Worker-observed query duration**: elapsed `performance.now()` around
  PGlite's query promise inside the worker. Includes result decoding and
  WebAssembly execution. PostgreSQL server-reported execution time is available
  separately in analyzed plans.
- **Client elapsed time**: wall-clock time measured around the main-thread
  database request.

The UI labels these values separately. Worker-observed timing is used for
summary statistics, while client elapsed time provides a browser-visible
request duration. Neither value represents a production PostgreSQL server.

Dataset generation, schema creation, and setup SQL execution are recorded
separately. They are not included in query execution measurements.

## Warm-ups and measured iterations

Warm-up iterations exercise the query and database state but are excluded from
summary statistics. Raw warm-up records remain available for inspection.

Warm-ups and measured queries execute in read-only transactions. Worker timing
excludes transaction setup, the result-precision session setting check, and
commit. Client elapsed time includes these operations. The precision check
requires ISO DateStyle and positive extra_float_digits before comparison queries
run. Unsafe settings cause a query failure, preserving the variant setup settings.
Measured iterations are repeated for prepared variants. A failed measured query is
recorded as a failure and remains visible. It is not silently removed.

## Ordering and cache limitations

Alternating execution order reduces a simple first-versus-second ordering bias.
It does not control every browser, CPU, memory, or garbage-collection effect.

QueryBench does not claim cold-cache or warm-cache behavior. PGlite runs in
WebAssembly in the browser, and browser scheduling, WASM compilation, worker
communication, CPU contention, and memory pressure can affect timing.

No benchmark should claim that browser timings are representative of a
production PostgreSQL server. Compare relative behavior only under the same
documented environment and dataset configuration.

## Result comparison

Complete successful query rows are converted to a diagnostic fingerprint using the selected
ordered or multiset comparison mode. Truncated previews do not receive a fingerprint.
The baseline and candidate fingerprints are compared for each measured
iteration. Known total row counts are compared even when previews are truncated.
Mismatches are counted and displayed. Nonzero floating tolerance can allow
correctness to pass despite different exact fingerprints, but a measured mismatch
withholds the verified-improvement label. Query result verification
does not prove semantic equivalence for all possible SQL behavior; it compares
the returned rows for the executed experiment.

## Controlled correctness verification

The benchmark can run a finite correctness suite against the baseline and
candidate queries. Each test case restores an equivalent dataset state,
applies variant setup SQL, and executes a supported read-only query.

The suite includes original, empty, small, duplicate-value, skewed, and
multiple-seed datasets. Inventory has a nullable supplier column and gets a
NULL-value case. Other templates use another seed while preserving their schemas. Results use ordered or duplicate-aware
multiset semantics.

Correctness reports distinguish equivalent, different, incompatible-schema,
query-failure, inconclusive, and unsupported outcomes. Truncated result
previews are inconclusive. Known nondeterministic operations are unsupported.

A passing finite suite does not prove mathematical equivalence for every
possible database. A candidate is labelled a verified improvement only when
the benchmark has no failures, correctness passes, all measured samples are
valid, at least two samples per variant exist, the original case passes, no
measured mismatch was detected, and
the candidate has a positive, lower mean. This is descriptive evidence only.

## Optional AI proposal workflow

The optional OpenRouter assistant may propose a candidate SQL rewrite and
optional setup SQL. It receives query context but does not execute tools,
JavaScript, or browser APIs.

AI expectations are not benchmark measurements. A proposal is shown as
unverified until the user confirms it, the correctness suite passes, and a
real benchmark run completes. A candidate is not labelled faster before
measured execution.

## Execution plan instrumentation

The benchmark run can capture an estimated plan for each variant using
`EXPLAIN (FORMAT JSON)`. If explicitly approved, it can instead capture
`EXPLAIN (ANALYZE, FORMAT JSON)`.

EXPLAIN ANALYZE executes the supplied SQL and therefore has its own
instrumentation timing. It is not added to regular benchmark measurements.
The plan's execution time and actual rows are displayed separately.

Destructive statements are blocked for ANALYZE unless the experiment also
explicitly permits destructive analysis. Plans are collected after regular
measured iterations in the isolated variant database state.

The plan mode and approval flags are saved with the experiment configuration.
Estimated plans contain no actual row/time values. Analyzed plans contain
actual values when PostgreSQL reports them.

## Statistics

Summary statistics use worker-observed query duration:

- Minimum
- Maximum
- Mean
- Median
- Sample standard deviation (`n - 1`)
- P95 interpolated percentile
- Valid and failure counts
- Speedup ratio: baseline mean / candidate mean
- Percentage change: `(candidate mean - baseline mean) / baseline mean * 100`

Speedup and percentage change are unavailable for incomplete or invalid
measurements, unequal sample counts, or a zero mean for either variant. A speedup ratio greater than 1 indicates a
lower candidate mean. A negative percentage change means the candidate is faster.

## Failure handling

Dataset, setup, warm-up, and measured failures are recorded with their phase,
variant, iteration when available, timestamp, and error message.

Setup failures stop query execution for that variant but do not prevent the
other variant from running. A query failure during a measured iteration is
recorded and remaining iterations continue. A query timeout or worker reset during measurement aborts the run
because worker recovery discards its database. An unexpected worker failure
between queries also requires an explicit reset or dataset regeneration before
any further query can execute. Methodology version 4 identifies the revised
precision checks, date normalization and nondeterministic-query safeguards.
Workspace snapshot experiments use version 5, while template experiments retain
version 4.
Older saved reports remain available and can be re-run.

## Reproducibility

The dataset seed and configuration determine synthetic rows. The experiment
configuration and dataset fingerprint are saved with raw results. The database
engine version and methodology version are recorded.

Browser environment metadata includes user agent and hardware concurrency
when available. These fields aid interpretation but do not make timings
portable or representative.

## Persistence and export

Benchmark configurations, raw measurements, failures, summaries, and
environment metadata are stored in IndexedDB. JSON export contains the full
run. JSON export represents bigint and nonfinite numeric result values as
strings to retain their information. CSV export contains raw measurement rows.
