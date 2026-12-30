# QueryBench implementation review

Review date: 21 December 2026. The starting working tree was clean. This review
covers the repository implementation, documentation, dependency lockfile,
production build and automated tests. No deployment or repository setting was
changed.

The AI integration described in this historical review has since been removed.

## Release assessment

The original application had a working browser-only foundation and genuine
PostgreSQL execution through PGlite 0.6.3. The repository already had feature
boundaries for SQL, datasets, benchmarks, correctness, execution plans,
persistence and AI proposals. Its initial lint, type check, 63 tests and
production build passed. Several correctness, privacy and lifecycle problems
remained despite those results.

The review plan prioritized privacy and benchmark validity, then worker and
import reliability, comparison semantics, usability and bundle size, and
finally production validation and documentation. The existing feature-oriented
architecture and static deployment were retained.

## Findings by severity

### P0 — Critical

| Finding                                                                                                                                                                              | Resolution                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The AI prompt serialized complete correctness reports, including missing/differing rows, and exposed a raw-row inclusion path. Plans and schema defaults could also disclose values. | With the repository owner's explicit approval, the prompt now contains only baseline SQL and configured synthetic table/column schema. Each UI request requires consent. The prompt omits defaults, indexes, plans, statistics and all result data, even if legacy context requests raw rows. |
| The default NULL correctness scenario switched the selected schema to inventory. A valid e-commerce or event analytics query could fail for missing tables/columns.                  | All cases preserve the selected template. Inventory gets a nullable-column case; other templates get an additional seed. All eight default e-commerce cases are covered by real integration and browser tests.                                                                                |
| Rows with duplicate SQL aliases are represented as objects and can lose a column value, allowing a false equivalence finding.                                                        | Correctness marks ambiguous duplicate column names inconclusive and asks for unique aliases.                                                                                                                                                                                                  |
| Failed dataset/setup preparation still allowed measurements on the wrong database state.                                                                                             | Failed preparation skips measured queries and plans for that variant. The regression test checks no later SQL executes.                                                                                                                                                                       |

### P1 — Significant

| Finding                                                                                                                                                                                                                     | Resolution                                                                                                                                                                                                                                                                                                            |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A timeout/recovery terminated a database worker but left other pending calls waiting. Non-query requests had no deadlines and worker handlers could race resets.                                                            | Bound all requests, reject outstanding calls during reset, ignore stale worker messages and serialize the worker operation queue. A timed-out measured query aborts the run because the original in-memory state is lost.                                                                                             |
| Repeated benchmark or verification SQL could modify the database state via SQL not covered by text checks.                                                                                                                  | Execute repetitions and verification in PostgreSQL read-only transactions. Setup remains a separately authorized experimental input.                                                                                                                                                                                  |
| The UI called a worker wall-clock timer database-reported execution time. Missing statistics became zero-height bars and preview fingerprints were treated like complete results.                                           | Correct timing labels, preserve missing values, fingerprint only complete rows and respect comparison mode. Keep analyzed plan timings separate. Withhold ratios for partial/invalid samples; require two valid samples per variant, matching original case and positive lower mean for a verified improvement label. |
| JavaScript decoding could lose scalar timestamp microseconds or large JSON numeric values. Exact duplicate matching repeatedly scanned the same index list; approximate matching could reject valid one-to-one assignments. | Preserve scalar timestamp text and comparison JSON/JSONB PostgreSQL text; consume exact duplicate indices once. Use bounded augmenting-path matching for approximate multiset results. Large ambiguous approximate comparisons are inconclusive.                                                                      |
| Public model discovery ran during application load, and model validation was outside the chat request timeout.                                                                                                              | User-triggered discovery, bounded model lookup and chat request, pre-abort handling, zero-price validation and provider parameter/price constraints.                                                                                                                                                                  |
| Dataset worker batches could silently hang or return unexpected counts. Imports could reset before checking required table shapes. Concurrent dataset and SQL operations could interleave.                                  | Bound batch requests, validate response metadata, reject pending requests on failure, validate import structure and sizes, and disable competing workspace operations.                                                                                                                                                |
| IndexedDB connections could remain open after failures.                                                                                                                                                                     | Close connections in finally blocks and handle transaction aborts. JSON report export serializes bigint values safely.                                                                                                                                                                                                |

### P2 — Maintainability and experience

- The startup bundle loaded execution-plan visualization and every Monaco
  language. The plan UI now loads on demand and Monaco registers SQL while
  retaining its core editor contributions.
- The direct Zustand dependency was unused; it remains a required transitive
  dependency of React Flow. Removed the direct declaration and an unused
  dataset protocol helper.
- The workspace showed a placeholder analysis area despite having a working
  benchmark panel. Removed it, added a benchmark navigation link, two one-click
  showcases, clearer preview labels, accurate generated-export labels,
  busy-state handling and improved light-theme contrast.
- Documentation overstated CORS verification, state management, timing and
  privacy. Updated README, architecture, methodology, correctness, AI,
  dataset and roadmap documents. Added testing documentation.
- Altered measurement semantics are recorded as methodology version 2.
  Historical runs remain readable and their verified-improvement display asks
  for a re-run.

### P3 — Optional improvements

- Profile memory and CPU on representative desktop/mobile hardware and
  multiple browsers. Add larger workload matrices and reproducibility metadata.
- Use streaming/cursor result retrieval and move expensive comparison/import
  parsing off the main thread if workload profiling warrants it.
- Add experiment import and portable database snapshots, richer analysis and
  additional synthetic distributions.

## Architecture and feature coverage

| Area               | Observed implementation                                                                                                                                                                                 |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SQL execution      | Dedicated database worker, Zod protocol, parameterized PGlite queries, introspection, preview and reset. Read-only transactions for benchmark/verification.                                             |
| Dataset generation | Deterministic per-row random seeds, versioned configuration fingerprint, three relational templates, batched worker generation and parameterized inserts. CSV/JSON import and generated export.         |
| Benchmark          | Independent variant database workers and setup, warm-ups, alternating measured order, raw observations, statistics, correctness and plan results.                                                       |
| Correctness        | Ordered and duplicate-aware multiset comparisons, type/name checks, exact decimal values, bounded absolute tolerance, scalar timestamp precision, NULL and empty handling, complete-result requirement. |
| Plans              | PostgreSQL JSON EXPLAIN, explicit ANALYZE approval, typed parsing, rule-based observations and interactive React Flow trees.                                                                            |
| AI                 | Optional OpenRouter client, runtime user key, explicit context and proposal approval, structured response validation, free model restrictions.                                                          |
| Persistence        | IndexedDB stores SQL history, configurations and benchmark reports. Actual workspace and variant PostgreSQL data are temporary in-memory databases.                                                     |
| Deployment         | Vite static asset base /query-bench/, production preview tests and GitHub Actions Pages workflow. No backend or cross-origin isolation headers required.                                                |

The installed PGlite APIs were compared with its official
[getting started guide](https://pglite.dev/docs/),
[API reference](https://pglite.dev/docs/api) and
[filesystem documentation](https://pglite.dev/docs/filesystems).
OpenRouter routing and structured responses were checked against its
[free router guide](https://openrouter.ai/docs/cookbook/get-started/free-models-router-playground)
and [structured outputs guide](https://openrouter.ai/docs/guides/features/structured-outputs).

## Performance evidence

The initial Vite production build was recorded before making changes. Final
bundle measurement is from Vite's build output on the same dependency lock
and environment, apart from the unused direct Zustand declaration.

| Asset                          |           Initial |       Final |
| ------------------------------ | ----------------: | ----------: |
| Entry JavaScript, minified     |       4,979.48 kB | 4,714.90 kB |
| Entry JavaScript, gzip         |       1,323.98 kB | 1,238.18 kB |
| Entry CSS, minified            |         182.26 kB |   167.00 kB |
| Lazy execution-plan JavaScript | Included in entry |   240.42 kB |
| PGlite WASM                    |       9,465.58 kB | 9,465.58 kB |
| PGlite data                    |       6,298.04 kB | 6,298.04 kB |

The entry JavaScript fell by 264.58 kB (5.31%) minified and 85.80 kB (6.48%)
gzip. Plan visualization downloads when a run result is displayed. The
bundler no longer includes unrelated Monaco language contributions. These
measurements describe artifact sizes, not a measured improvement in load
latency or memory consumption. WASM and Monaco remain large assets. Vite
reports large-chunk and third-party PGlite/React runtime warnings; the
production browser suite exercises the resulting assets.

### Reproducible measured browser example

The production Chromium benchmark test runs the default e-commerce category
filter against independent baseline and candidate databases. The candidate
adds a b-tree category index. Configuration: seed 42, 100 base records,
uniform distribution, cardinality 20, batch size 250, no warm-ups, three
measured iterations, alternating order, 5,000 preview limit and estimated
plans. Dataset configuration fingerprint is dset-6df2dcab.

One final-build validation run produced these observations (millisecond values
rounded to three decimals).

| Variant   | Samples |   Min |  Mean | Median |   Max | Sample SD |   P95 |
| --------- | ------: | ----: | ----: | -----: | ----: | --------: | ----: |
| Baseline  |     3/3 | 0.400 | 0.567 |  0.500 | 0.800 |     0.208 | 0.770 |
| Candidate |     3/3 | 0.500 | 0.767 |  0.800 | 1.000 |     0.252 | 0.980 |

Observed speedup 0.739x, percentage change +35.29%, eight of eight correctness
cases passed, zero failures. Verified improvement was false. Chromium
reported Chrome 161.0.8219.4, four logical hardware threads. These are
worker-observed query durations from a browser/PGlite experiment. They
include execution and decoding. Other production runs with the same settings
measured 0.800 ms baseline and 1.200 ms candidate mean (0.667x), and 0.667 ms
baseline and 1.067 ms candidate mean (0.625x). All three passed eight correctness
cases. The sample size is small and the outcome
can vary between runs; there is no statistical significance or production
PostgreSQL performance claim.

## Security review

- Model credentials are held in memory and omitted from persistence and
  exports. The application requires no API key for core functionality.
- Model catalog GET is a deliberate action. Authenticated chat requests are
  opt-in and transmit only the approved SQL and synthetic schema. User-supplied
  SQL literals can contain sensitive information, which the disclosure identifies.
- AI proposals are untrusted structured data. The user explicitly confirms
  application. Setup supports a single CREATE INDEX statement and the measured
  SQL uses read-only transactions. SQL-text classification is a conservative
  filter, with PostgreSQL providing the transaction enforcement.
- No application uses dangerouslySetInnerHTML, eval or new Function in reviewed
  source. React escapes rendered text. A targeted scan of tracked source and
  relevant Git history found no matching OpenRouter credential pattern.
- Parameterized dataset inserts prevent imported values from becoming executable
  SQL. Imports are bounded by file size and configured row limits. Database
  constraints still validate the actual imported values.
- npm advisory audit returned zero known vulnerabilities. That result is
  specific to the locked dependency versions and audit time.

## Automated validation

Initial checks:

| Check                 | Result                    |
| --------------------- | ------------------------- |
| ESLint                | Passed                    |
| TypeScript            | Passed                    |
| Vitest                | 19 files, 63 tests passed |
| Vite production build | Passed                    |

Release checks (Node 20.19.2, npm 10.8.2, PGlite 0.6.3, Vite 8.4.4):

| Check                                                                | Result                                                    |
| -------------------------------------------------------------------- | --------------------------------------------------------- |
| Clean locked dependency installation in isolated temporary directory | Passed, 347 packages installed                            |
| npm audit                                                            | Passed, zero known vulnerabilities                        |
| ESLint                                                               | Passed                                                    |
| TypeScript                                                           | Passed                                                    |
| Vitest                                                               | 20 files, 73 tests passed                                 |
| Prettier                                                             | Passed                                                    |
| Vite production build                                                | Passed                                                    |
| Chromium production E2E                                              | 12/12 passed (3.2 minutes); two earlier 10/10 runs passed |

The sandbox initially denied the local preview port (EPERM) and registry network
access. Approved execution of those local browser and advisory checks succeeded.
The isolated install avoided replacing the working repository dependencies.

Regression coverage added or strengthened:

- Concurrent requests rejected after database worker reset.
- Read-only SQL mutation rejection and real PGlite precision preservation.
- Duplicate result aliases and microsecond timestamp differences.
- One-to-one approximate multiset assignment.
- Failed setup skips measured SQL and plan capture.
- Full eight-case real PGlite verification on the selected template.
- Early OpenRouter abort, raw-row exclusion even for legacy context and
  AI setup rejection.
- Production benchmark with real exported JSON parsing, real measured samples
  and passing correctness suite; absence of background OpenRouter calls.
- One-click JOIN aggregation showcase with five valid observations per variant
  and all eight correctness cases passing.
- Production generated JSON export and re-import of a 1,320-row relational dataset.
- Testing Library result-preview and error-state component tests.

## Remaining limitations

- In-memory PostgreSQL state is lost on reload or worker replacement. Durable
  experiment metadata and generator configurations are supported; arbitrary
  live database snapshots are a potential future feature.
- Result preview limits cap transfer and rendering, but PGlite currently
  materializes the full query response before slicing. Extremely large SQL
  can exhaust browser memory despite worker isolation and deadlines.
- JSON/JSONB output text comparison is deliberately conservative and some
  equivalent JSON textual representations may be reported different. Composite
  array/date/JSON values depend on the installed PGlite parsers. Unknown
  volatile functions and nondeterministic ordering cannot always be identified.
- The configuration fingerprint hashes generator settings rather than actual
  contents; edited imported values and partial/empty tables can share settings.
  Generated export regenerates configuration. Import can leave a partial
  temporary database if a PostgreSQL constraint or execution fails after reset.
- Large comparison result reports and imports still consume main-thread space.
  The approximate multiset comparison is bounded when exact matching fails.
- Server-reported execution and planning time exists only in approved analyzed
  plans. A benchmark timer measures worker-side query latency. Timer precision,
  caches, browser scheduling and PGlite initialization affect results.
- Live authenticated OpenRouter CORS/provider availability was not exercised
  with an API key. Mocked contract tests cover the client and browser UI.
- Chromium production workflows were exercised; hardware profiling, a
  comprehensive accessibility audit and Firefox/Safari compatibility remain
  future QA work.
- GitHub Pages configuration was reviewed and local production subpath serving
  tested. The public deployment URL and repository settings require owner
  deployment and verification. Licence choice also remains with the owner.

## Release recommendation

The static application passed the local release checks and is suitable for a
portfolio preview within the stated limitations. Public production deployment should be accompanied by the known
limitations above and a licence choice. Prioritize bounded result retrieval,
atomic imports and broader browser QA before advertising large-scale or
production-grade benchmarking.

## Independent final review — 21 December 2026

This second review began from a clean working tree and inspected the actual
implementation, including the worker protocols, PostgreSQL result parsers,
benchmark orchestration, comparison and statistical routines, dataset loading,
IndexedDB storage, OpenRouter request construction, and the production Pages
workflow. The original review above is retained as historical evidence. Its
release assessment and methodology version describe the earlier implementation.

### Verified findings and targeted changes

| Priority | Independently verified finding                                                                                                                                                                                                                               | Change and regression evidence                                                                                                                                                                                                                                  |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| High     | Real PGlite queries returned identical JavaScript arrays for `'[0:1]={1,2}'::int[]` and `ARRAY[1,2]`, despite different PostgreSQL lower bounds. Timestamp arrays containing microseconds 1 and 2 also decoded to the same millisecond.                      | Comparison and benchmark queries preserve PostgreSQL output text for types with potentially lossy composite parsers. Real PGlite regression tests exercise both comparison modes. Normal workspace queries retain their ordinary decoding.                      |
| High     | The ordered float comparator divided a decimal coefficient by `10 ** scale`. For `Number.MIN_VALUE` this denominator is infinity, so the difference from zero was reported as zero.                                                                          | Compare scaled integer coefficients directly against the absolute tolerance. Added a subnormal regression.                                                                                                                                                      |
| High     | The SQL plan guard only classified text. A SELECT calling a function that deletes rows can evade the text check during EXPLAIN ANALYZE.                                                                                                                      | Run analyzed plans in a PostgreSQL read-only transaction unless destructive analysis is explicitly approved. Real PGlite regression creates a mutating function, verifies the rejection, and checks that the original rows remain.                              |
| High     | Worker errors and invalid worker responses during measurement trigger worker replacement, but only timeout errors previously stopped the benchmark. Later iterations could run against lost state.                                                           | Distinguish worker-reset errors from ordinary SQL errors and abort warm-up or measurement when a reset is reported. Added an orchestration regression.                                                                                                          |
| Medium   | A candidate mean of zero produced a nominal -100% change, even though the browser timer could simply lack resolution. The summary accepted unequal sample counts.                                                                                            | Withhold both comparative metrics for zero means or unbalanced samples. Regression tests cover both conditions.                                                                                                                                                 |
| Medium   | Measurement row count reflected the preview length. Two truncated results with different total row counts could have no detected mismatch. Any positive floating tolerance bypassed all measured fingerprint mismatches when awarding the improvement label. | Store known full counts, omit unknown truncated counts, compare known counts and withhold the improvement label on measured mismatches. Fingerprints distinguish nonfinite numeric values from NULL. The metric label now describes measured result mismatches. |
| Medium   | Missing decoded fields could compare equivalent. The nondeterministic-query filter removed quoted function identifiers, missing calls such as `pg_catalog."random"()`.                                                                                       | Missing fields yield inconclusive results, and the nondeterminism filter retains quoted identifiers. Focused regressions cover both.                                                                                                                            |
| Medium   | Timestamp-without-time-zone comparison used local JavaScript date parsing. With TZ=America/New_York, 2025-03-09 02:30 and 03:30 both parsed to 07:30 UTC. Cancellation between preparation stages could launch another SQL operation.                        | Parse ordinary timezone-less timestamp text on a fixed timeline, check cancellation across correctness preparation stages and empty dataset loading, and check before benchmark setup and reporting completed generation.                                       |

A further lifecycle regression test exercises simultaneous cancellation calls. The benchmark, correctness and dataset services can all observe the same abort signal. Previously a second cancellation could reject the replacement worker's initialization request, causing recovery to fail and a detached promise to reject. Cancellation now joins the in-progress recovery and the abort listeners handle recovery rejection.

Methodology version 3 identifies these changes. Earlier saved measurements
remain available, with a re-run required for the verified-improvement display.
The benchmark and correctness methodology documents were updated.

### Independent validation and scope

The statistical formula inspection confirmed that the arithmetic mean,
median, sample standard deviation (denominator n-1), and linearly interpolated
95th percentile are appropriate descriptive statistics for the bounded measured
sample set. The browser benchmark test was strengthened to recalculate these
quantities independently from exported raw observations, check the ratio and
check the improvement flag. The execution-order test now asserts the complete
warm-up and alternating measured sequence, rather than only its first call.

The OpenRouter UI constructs its schema from the configured synthetic template.
The client builds the request from the approved baseline SQL and this schema,
with model discovery initiated by the user. No other application network
destination or direct application-code eval or HTML injection sink was found
in the source search. The locked dependency audit independently returned zero
known advisories. This does not cover unknown vulnerabilities or future
dependency updates. No authenticated OpenRouter request was made.

The Pages workflow builds and uploads only the Vite dist directory, and
the production HTML uses /query-bench/ asset URLs. The inspected build includes
the database, dataset and editor workers, PGlite WASM and data assets, and
the lazy plan visualization. The entry remains approximately 4.72 MB minified
and 1.24 MB gzip. Third-party PGlite eval and node:module externalization,
React compiler directives and large chunk warnings remain visible in build
output. No dependency, backend or deployment configuration changes were needed.

### Remaining limitations after the independent changes

- A passing finite correctness suite and a lower observed mean support only the
  tested experiment. SQL equivalence for arbitrary datasets and statistical
  significance are not established. Fingerprints are diagnostic 32-bit hashes,
  and distinct textual representations of equivalent values can conservatively
  suppress improvement labels.
- The SQL text filter is heuristic. Unknown volatile functions, session-setting
  differences, SQL ordering without a deterministic order, temporary objects,
  and user-authored setup can affect repeatability. PostgreSQL read-only
  transactions restrict persistent database mutations but are not a sandbox
  for arbitrary SQL function behavior.
- Worker isolation does not bound the memory used by materialized PGlite
  responses. Correctness comparisons and import parsing still occupy the main
  thread. No heap profiling or cross-browser performance study was conducted.
  A worker failure reported during a pending measured request aborts that run.
  Failures between pending requests and browser-wide resource exhaustion were
  not independently simulated.
- Configuration fingerprints do not authenticate dataset contents. Import
  atomicity, persistent live database snapshots, CSV dialect edge cases and
  larger workload QA remain limitations. Query setup can intentionally change
  database contents, which the user must account for in experiment design.
- GitHub Pages settings and the public deployed URL were not accessed. Live
  authenticated OpenRouter behavior, Firefox/Safari and full accessibility
  remain unverified.

### Independently measured production browser results

The category-index experiment was repeated with the same seed 42, configuration
fingerprint dset-6df2dcab, 100 base records, zero warm-ups, three measured
iterations per variant and alternating order. Both runs used bundled PGlite
0.6.3 in Chromium 161.0.8219.4 reporting four logical threads. Values below
are milliseconds rounded to three decimals. Each set of three observations is
listed in sorted order.

| Build                | Variant   | Samples             |  Mean | Median | Sample SD |   P95 |
| -------------------- | --------- | ------------------- | ----: | -----: | --------: | ----: |
| Earlier review build | Baseline  | 0.300, 0.400, 1.500 | 0.733 |  0.400 |     0.666 | 1.390 |
| Earlier review build | Candidate | 0.400, 0.400, 3.000 | 1.267 |  0.400 |     1.501 | 2.740 |
| Final build          | Baseline  | 0.400, 0.400, 1.600 | 0.800 |  0.400 |     0.693 | 1.480 |
| Final build          | Candidate | 0.500, 0.600, 0.800 | 0.633 |  0.600 |     0.153 | 0.780 |

Each run passed eight correctness cases and recorded zero failures. The first
observed speedup was 0.579x (+72.73% change) and the improvement flag was false.
The final observed speedup was 1.263x (-20.83% change) and the flag was true.
The final browser test independently recalculated mean, median, sample standard
deviation, percentile and speedup from the exported raw observations and checked
the improvement flag. These opposite outcomes illustrate how three samples with
no warm-ups can be sensitive to timer precision and runtime variation. The
verified-improvement flag describes correctness and observed performance under
the configured conditions. It does not establish a repeatable speedup or
statistical significance.

Final build inspection resolved both HTML asset references to existing files.
Vite reported 4,715.58 kB minified entry JS (1,238.27 kB gzip), 167.08 kB entry
CSS, 677.79 kB database worker, 9,465.58 kB PGlite WASM and 6,298.04 kB PGlite
data. The measured size difference from the preceding review is small.

### Final independent automated checks

| Check                                                       | Observed result                                                        |
| ----------------------------------------------------------- | ---------------------------------------------------------------------- |
| TypeScript                                                  | Passed                                                                 |
| ESLint                                                      | Passed                                                                 |
| Vitest                                                      | 20 files, 80 tests passed                                              |
| Timezone-sensitive correctness test file (America/New_York) | 14 tests passed                                                        |
| Prettier                                                    | Passed                                                                 |
| npm advisory audit                                          | Zero known vulnerabilities in the locked dependencies                  |
| Vite production build                                       | Passed, with the third-party warnings described above                  |
| Chromium production E2E                                     | All 12 passed, 2.3 minutes; earlier independent run also passed all 12 |
| Production HTML and worker/WASM/data artifact inspection    | Referenced files present, static /query-bench/ subpath exercised       |

The initial sandboxed port and registry attempts were denied. Approved local
preview and registry calls completed successfully. The test-generated screenshot
change was restored to avoid unrelated documentation-image churn.

The final implementation remains entirely client-side and suitable for a
GitHub Pages portfolio deployment under the documented limitations. The
independently reproduced timing variability, composite decoding issues and
worker cancellation behavior justify the targeted fixes and continued caution
when interpreting benchmark results.

## Additional independent final review — 21 December 2026

This review started from the clean commit `096dce3` and considered the preceding
implementation assessments historical. Source inspection covered the database
and dataset workers, benchmark orchestration, statistics, result comparison,
SQL filtering, application state, IndexedDB, OpenRouter integration and Pages
workflow. The checks below were executed against this review's implementation.

### Verified issues and changes

| Priority | Finding and reproduction                                                                                                                                                                                                                                                                                                                                                           | Targeted resolution                                                                                                                                                                                                                                                                                                    |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| High     | With real PGlite 0.6.3, `SET extra_float_digits = -15` followed by `SELECT 1.234567::float8, 1.234568::float8` decodes both values as `1`. PostgreSQL itself evaluated the equality expression as false. Non-ISO `DateStyle` also emits ambiguous date text, for example `04/03/2025` for 4 March under SQL/DMY.                                                                   | Before a preservation-mode query, check for ISO DateStyle and positive extra_float_digits. Unsupported settings produce a query failure while keeping the configured session settings intact. The real-engine regression confirms both rejection paths and successful distinct values when safe settings are restored. |
| High     | Under `TZ=America/New_York`, JavaScript parses PostgreSQL timestamp text `10000-03-12 02:30:00` and `10000-03-12 03:30:00` to the same instant (253408462200000 ms). Real PGlite returned those distinct wall-clock strings. Separately, V8 parsed PGlite timestamptz text for year 0001 as year 2001. The previous normalization fell back to permissive JavaScript date parsing. | Convert supported PostgreSQL date/timestamp syntax to explicit ISO syntax, including extended years and hour-only offsets. Preserve unfamiliar text as-is. Real PGlite and comparator regressions cover both early and extended years.                                                                                 |
| High     | A database worker error or invalid response while no request was pending replaced the worker automatically. The next query could execute successfully on an empty database and be recorded as a measurement of prepared data.                                                                                                                                                      | Require a reset or regeneration before query execution following an unexpected idle worker failure. The simulated worker regression verifies that no query reaches the replacement worker before reset and that normal execution resumes after reset. Browser-wide worker exhaustion was not induced.                  |
| Medium   | The sequential SQL comment/literal stripping removed actual calls after comment markers embedded in strings, for example `SELECT '--', random()`. The filter also matched ordinary identifiers starting with volatile function names, and omitted `localtimestamp`.                                                                                                                | Match quoted tokens and comments together, recognize the checked function names in call position, cover local time keywords, and add classifier regressions. The filter remains heuristic.                                                                                                                             |
| Medium   | The approval checkbox retained its checked state after a change to the baseline SQL, synthetic schema, or model. A subsequent request could send context that had changed since approval.                                                                                                                                                                                          | Bind approval to the SQL, schema and model at the time the user checks the box. A Testing Library regression verifies that SQL and schema edits disable the request until renewed approval. Existing per-request consumption and prompt data restrictions are preserved.                                               |
| Medium   | The workspace retained old query rows when generation or import replaced the database. On a failed operation, schema metadata could also describe the pre-reset state.                                                                                                                                                                                                             | Clear query rows when a database-changing dataset operation starts and refresh schema when it finishes, including failed or cancelled attempts. Clear stale import metadata at import start. The production dataset test now runs a query first and checks that its rows disappear after generation.                   |
| Medium   | Both benchmark database workers remained allocated after a completed run, even though subsequent runs regenerate their contents and saved results contain the required data.                                                                                                                                                                                                       | Dispose both benchmark workers in the run handler's finally block, including failure and cancellation paths. The services can initialize fresh workers for another run. This reduces retained resources by design. Heap savings have not been quantified.                                                              |
| Medium   | JSON report export converted floating-point infinity and NaN to JSON null. A real result difference between a nonfinite number and SQL NULL could therefore appear identical in exported row details.                                                                                                                                                                              | Serialize nonfinite numbers as their textual values, consistent with bigint export. A persistence/export regression checks distinct nonfinite and NULL values alongside exact bigint strings.                                                                                                                          |

New runs use methodology version 4. Existing reports retain their version and
can be opened. The precision check performs an extra local database query
before the measured statement. Its cost is included in client elapsed time
and excluded from worker-observed query duration. It may influence cache state,
so measurements from the different methodology versions should be interpreted
in their own recorded conditions.

### Independent statistical and deployment assessment

For the bounded sample set, review of the implementation and the known-value
unit tests confirmed the arithmetic mean, median, sample standard deviation
with denominator n-1, and interpolated P95. The speedup ratio is baseline mean
divided by candidate mean. Percentage change uses baseline mean as the
denominator. Invalid, unequal-count and zero-mean samples suppress comparative
metrics. The production benchmark test independently recalculates these values
from exported raw measurements. The verified-improvement flag remains a
finite-correctness and observed-mean indicator, without statistical
significance or reproducibility guarantees.

The dependency audit against the npm advisory registry returned zero known
vulnerabilities across the installed lockfile (389 dependency entries). Source
inspection found that OpenRouter is the optional application network service,
with no request during initial application load, runtime-only credentials, and
a prompt restricted to baseline SQL and configured synthetic schema. No live
credentialed request was made. The audited source does not directly invoke
`eval` or use raw HTML injection. Third-party PGlite bundle eval and
externalized node:module warnings remain visible.

The Pages workflow uses Node 20, `npm ci`, local quality checks, Vite build,
Chromium tests, and uploads `dist` for Pages deployment. Static inspection
resolved all nine absolute `/query-bench/assets/` references in built HTML,
JavaScript and CSS to files. The final build contains 22,385,337 bytes in total.

| Artifact                   | Vite output |
| -------------------------- | ----------: |
| Entry JS, minified         | 4,716.27 kB |
| Entry JS, gzip             | 1,238.57 kB |
| Entry CSS                  |   167.08 kB |
| Database worker            |   678.13 kB |
| Lazy plan visualization JS |   240.42 kB |
| PGlite WASM                | 9,465.58 kB |
| PGlite data                | 6,298.04 kB |

The build remains static and client-side. Its third-party runtime and large
chunk warnings merit continued performance evaluation, while the actual
browser validation exercises the bundled workers and WASM at the Pages subpath.

### Remaining limitations and unverified areas

- Finite correctness cases, a heuristic SQL filter, and diagnostic 32-bit
  fingerprints cannot establish equivalence over arbitrary databases. Unknown
  user-defined volatile functions and settings changed inside a statement can
  still affect the result. Read-only transactions restrict persistent writes,
  while temporary objects and session state can affect repeatability.
- Variant preparation and warm-ups are sequential, so the baseline's warm-ups
  occur before candidate preparation. Alternation applies to measured queries.
  The size and direction of any resulting cache or scheduling bias were not
  measured. No claims about production PostgreSQL performance, confidence
  intervals, or statistically significant speedups are supported by these tests.
- Full PGlite responses are materialized ahead of preview truncation. Large
  comparison reports and import parsing can use substantial memory and main
  thread time. Database reset after cancellation discards in-memory state.
  Imports remain non-atomic and the fingerprint authenticates configuration
  only. Performance and memory profiling at maximum dataset sizes remain open.
- Live database contents are temporary, while configurations and reports are
  persisted using IndexedDB. Full snapshot persistence is absent. Browser
  recovery and compatibility behavior may vary by browser and storage policy.
- Public GitHub Pages settings and the actual deployment were not inspected.
  Firefox, Safari, mobile performance, accessibility and authenticated
  OpenRouter calls remain unverified. The dependency audit covers known
  registry advisories only.

### Independently reproduced browser measurements

The production Chromium category-index test used seed 42, 100 base records,
uniform distribution, cardinality 20, batch size 250, no warm-ups, three
measured iterations, alternating execution order, 5,000 preview limit, and
estimated plans. Configuration fingerprint `dset-6df2dcab` and PGlite 0.6.3
matched the earlier review's experiment. Chromium reported version
161.0.8219.4 and four logical threads. The measured durations below are sorted
and rounded to three decimal places in milliseconds.

| Review build     | Variant   | Samples             |  Mean | Median | Sample SD |   P95 |
| ---------------- | --------- | ------------------- | ----: | -----: | --------: | ----: |
| First validation | Baseline  | 0.500, 0.600, 0.600 | 0.567 |  0.600 |     0.058 | 0.600 |
| First validation | Candidate | 0.500, 0.600, 1.100 | 0.733 |  0.600 |     0.321 | 1.050 |
| Final validation | Baseline  | 0.400, 0.500, 0.800 | 0.567 |  0.500 |     0.208 | 0.770 |
| Final validation | Candidate | 0.300, 0.400, 1.300 | 0.667 |  0.400 |     0.551 | 1.210 |

The first observed speedup was 0.773x (+29.41% change), and the final
observed speedup was 0.850x (+17.65% change). Both runs passed all eight
correctness cases, recorded zero failures, and reported no verified
improvement. The browser test independently recalculated summary statistics
from the actual exported samples and verified the improvement flag. The final
browser test also observed the two benchmark database workers terminate,
completed a second benchmark in the same page with one valid measurement per
variant, and observed only the workspace database worker remaining afterwards.
These observations establish execution and cleanup in the tested browser.
In the final run the candidate had a lower median yet a higher mean, reflecting
the influence of the 1.300 ms observation. Differences between the two runs
do not establish a performance trend.

### Final validation evidence

| Check                                                     | Result                                                                                                  |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| TypeScript                                                | Passed                                                                                                  |
| ESLint                                                    | Passed                                                                                                  |
| Vitest                                                    | 21 files, 85 tests passed                                                                               |
| Timezone-sensitive correctness tests (`America/New_York`) | 15 tests passed                                                                                         |
| Prettier                                                  | Passed                                                                                                  |
| npm dependency tree and locked versions                   | No dependency tree problems. Installed PGlite, Vite, React, Playwright and Vitest matched the lockfile. |
| npm advisory audit                                        | Zero known advisories                                                                                   |
| Vite production build                                     | Passed with existing third-party warnings                                                               |
| Production artifact inspection                            | Nine absolute asset references resolved.                                                                |
| Chromium production E2E                                   | All 12 passed in 2.4 minutes. The first validation also passed all 12 in 2.3 minutes.                   |

Commands ran using Node 20.19.2 and npm 10.8.2. The initial registry request
was denied sandbox network access, and an approved retry succeeded. The
Chromium checks used approved local preview server access. A scoped search of
source and production assets found no matching OpenRouter credential pattern.

The generated benchmark screenshot was restored to its starting version to
avoid unrelated changes. All final automated checks completed successfully.
The resulting implementation is suitable for direct GitHub Pages deployment
as a browser-based performance laboratory within the documented limitations.
