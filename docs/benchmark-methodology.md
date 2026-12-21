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

The configuration is validated with Zod. The dataset fingerprint must match
the supplied dataset configuration.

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

## Timing definitions

Two timing values are recorded:

- **Engine-reported duration**: PGlite's query duration returned by the
  database worker.
- **Client elapsed time**: wall-clock time measured around the main-thread
  database request.

The UI labels these values separately. Engine-reported timing is preferred for
summary statistics, while client elapsed time provides a browser-visible
request duration. Neither value represents a production PostgreSQL server.

Dataset generation, schema creation, and setup SQL execution are recorded
separately. They are not included in query execution measurements.

## Warm-ups and measured iterations

Warm-up iterations exercise the query and database state but are excluded from
summary statistics. Raw warm-up records remain available for inspection.

Measured iterations are repeated for both variants. A failed measured query is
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

Successful query rows are converted to a deterministic row fingerprint.
The baseline and candidate fingerprints are compared for each measured
iteration. Mismatches are counted and displayed. Query result verification
does not prove semantic equivalence for all possible SQL behavior; it compares
the returned rows for the executed experiment.

## Controlled correctness verification

The benchmark can run a finite correctness suite against the baseline and
candidate queries. Each test case restores an equivalent dataset state,
applies variant setup SQL, and executes a supported read-only query.

The suite includes original, empty, small, duplicate-value, NULL-value,
skewed, and multiple-seed datasets. Results use ordered or duplicate-aware
multiset semantics.

Correctness reports distinguish equivalent, different, incompatible-schema,
query-failure, inconclusive, and unsupported outcomes. Truncated result
previews are inconclusive. Known nondeterministic operations are unsupported.

A passing finite suite does not prove mathematical equivalence for every
possible database. A candidate is labelled a verified improvement only when
the benchmark has no failures, correctness passes, all measured samples are
valid, and the candidate mean is lower.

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

Summary statistics use engine-reported duration:

- Minimum
- Maximum
- Mean
- Median
- Sample standard deviation (`n - 1`)
- P95 interpolated percentile
- Valid and failure counts
- Speedup ratio: baseline mean / candidate mean
- Percentage change: `(candidate mean - baseline mean) / baseline mean * 100`

Speedup and percentage change are null when either mean is missing, invalid,
or zero. A positive speedup ratio means the candidate mean is lower than the
baseline mean. A negative percentage change means the candidate is faster.

## Failure handling

Dataset, setup, warm-up, and measured failures are recorded with their phase,
variant, iteration when available, timestamp, and error message.

Setup failures stop query execution for that variant but do not prevent the
other variant from running. A query failure during a measured iteration is
recorded and the remaining iterations continue.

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
run. CSV export contains raw measurement rows.
