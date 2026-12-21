# Execution plan analysis

QueryBench collects PostgreSQL execution plans from PGlite using JSON output.
It does not use AI or an external service.

## Supported plan forms

- `EXPLAIN (FORMAT JSON)` produces an estimated plan.
- `EXPLAIN (ANALYZE, FORMAT JSON)` produces an executed plan with actual
  measurements.

PGlite 0.6.3 supports both forms in the embedded PostgreSQL version. The
application verifies syntax through real PGlite integration tests.

An estimated plan contains cost and row estimates but no actual execution
measurements. An analyzed plan contains actual rows/time/loops when PostgreSQL
reports them. The UI labels these modes separately.

## Safety

EXPLAIN ANALYZE executes the supplied statement. QueryBench requires explicit
approval before using it. Destructive statements are blocked unless the user
also explicitly allows destructive ANALYZE.

The benchmark engine applies setup SQL and restores the synthetic dataset in
isolated baseline/candidate databases before plan capture. Plan instrumentation
is distinct from regular benchmark measurements and is not included in
benchmark summary timing.

## Plan model

The parser creates a typed tree with:

- Operation type
- Parent and child node IDs
- Relation and index names
- Estimated startup/total cost and rows
- Estimated width
- Actual startup/total time, rows, and loops
- Filter, join, and index conditions
- Shared/local/temp buffer statistics
- Raw PostgreSQL JSON

Optional fields are represented as missing values rather than fabricated zeros.

## Visualization

React Flow renders an interactive tree with:

- Zoom and pan
- Expand/collapse
- Node details
- Estimated-versus-actual rows
- Operation highlighting
- Side-by-side baseline/candidate plans
- Raw JSON inspection

Sequential scans use amber highlighting, index access uses green, sorts use
violet, and nested loops use cyan. Highlighting is visual context, not a
judgment of efficiency.

## Deterministic findings

The rule engine reports:

- Sequential scan presence
- Index access presence
- Large estimated-versus-actual row differences
- Costly sort operations
- Nested loop joins
- High estimated operation cost
- Added/removed operations between plans

Sequential scans and nested loops are not classified as inherently inefficient.
The descriptions explain that impact depends on relation size, selectivity,
inner access, and row counts.

## Comparison

Plan comparison reports operation counts, added/removed operation types,
root estimated cost change, and root estimated row change. Actual plan
differences are interpreted only when both plans contain actual measurements.

Plan comparison is grounded in PostgreSQL plan data. It does not infer query
semantics or replace result-equivalence verification.
