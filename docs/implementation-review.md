# QueryBench implementation review

Review date: 21 December 2026. The starting working tree was clean. This review
covers the repository implementation, documentation, dependency lockfile,
production build and automated tests. No deployment or repository setting was
changed.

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
