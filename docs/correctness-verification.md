# Correctness verification

QueryBench verifies SQL result equivalence for a finite set of controlled
datasets. It is not a mathematical proof that two queries are equivalent for
every possible database.

## Comparison semantics

`ResultComparisonService` supports:

- **Ordered comparison**: row order and duplicate positions are significant.
- **Order-independent multiset comparison**: row order is ignored, but duplicate
  multiplicity is preserved.

Multiset comparison uses duplicate-aware matching. It does not use a simple set,
so repeated rows remain semantically significant.

## Column compatibility

The service requires compatible column names and PostgreSQL data type IDs.
Schema differences are reported as incompatible rather than treated as row
difference.

Column compatibility is currently positional. Reordering columns changes the
result schema and is reported as incompatible.

## Values and normalization

The comparison preserves types and exact numeric precision:

- `NULL` is compared explicitly.
- PostgreSQL numeric, integer, and decimal values are compared as exact decimal
  values without converting to JavaScript numbers.
- Floating-point columns can use a configurable absolute tolerance.
- Date and timestamp values are normalized to ISO UTC when they are PostgreSQL
  date/timestamp values or valid ISO date/timestamp strings.
- JSON values are compared after sorting object keys.
- Arrays and other object values preserve their structure.

Normalization limitations:

- JavaScript `Date` precision is millisecond precision. Sub-millisecond
  timestamp precision may not be represented by the browser value.
- ISO parsing can normalize timezone offsets, but cannot recover original
  timezone metadata.
- Numeric tolerance is an absolute decimal tolerance. It is not a relative
  tolerance.
- A numeric string and a JavaScript number are treated as different types.
- JSON object key order is ignored, but JSON duplicate object keys cannot be
  recovered after parsing.

## Truncation

A result is inconclusive when either query result was truncated. The database
engine's result limit is deliberately high for correctness verification, but
the application never treats a preview or truncated response as a complete
result.

## Controlled datasets

Automatic verification can test:

- The original generated dataset
- An empty dataset
- A small dataset
- A dataset with duplicate categorical values
- A dataset containing NULL values
- A skewed distribution
- Multiple random seeds

The baseline and candidate databases are reset and prepared independently
with the same dataset configuration. Setup SQL is applied separately to each
database, and the same read-only query is executed against both states.

## Read-only and nondeterministic safety

Automatic correctness verification supports `SELECT`, `WITH ... SELECT`, and
`TABLE` statements. It rejects destructive statements, `SELECT INTO`, locking
queries, and unsupported statement forms.

The service explicitly excludes known nondeterministic operations including:

- `random()`, `gen_random_uuid()`
- `now()`, `clock_timestamp()`, `statement_timestamp()`
- `transaction_timestamp()`, `current_timestamp`, `current_date`,
  `current_time`
- `nextval()`, `currval()`, `setval()`
- advisory locks, `pg_sleep()`, and `set_config()`

Other volatile user-defined functions cannot always be identified from SQL
text. A query that invokes an unknown volatile function is therefore not
guaranteed to be comparable.

## Reporting

Each test case records:

- Scenario, dataset configuration, fingerprint, and seed
- Passed, different, incompatible schema, query failure, inconclusive, or
  unsupported status
- Baseline and candidate errors
- Row count difference
- Missing rows
- Unexpected rows
- Differing values
- Column differences

A passing finite test set is evidence for the tested cases only. It does not
prove mathematical equivalence for all possible database contents.

## Benchmark integration

A benchmark run stores its correctness report alongside raw measurements,
summary statistics, and plans.

A candidate is labelled a verified improvement only when:

- The benchmark has no recorded failure.
- Correctness verification reports `passed`.
- Every measured sample is valid.
- The candidate mean is lower than the baseline mean.

Correctness verification is not a substitute for query semantics review,
production workload testing, or a proof of equivalence.
