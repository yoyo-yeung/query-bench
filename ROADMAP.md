# QueryBench Roadmap

## Phase 1: Application foundation

- React, TypeScript, Vite, Tailwind, ESLint, Prettier, and Vitest setup
- Responsive application shell
- Feature-oriented repository boundaries
- Static GitHub Pages deployment configuration

## Phase 2: Browser database execution — complete

- PGlite initialization in a Web Worker
- Runtime validation for worker messages
- Monaco SQL editor and PostgreSQL formatting
- Query result display and error handling
- Schema introspection
- Query timeout, cancellation, and worker recovery
- In-memory database reset
- IndexedDB experiment persistence

## Phase 3: Dataset generation — complete

- E-commerce, inventory, and event analytics templates
- Reproducible seeded generation and deterministic fingerprints
- Uniform and skewed distributions
- Timestamp ranges and value cardinality
- Batched worker generation with progress and cancellation
- Schema previews, row counts, and conservative size presets
- IndexedDB configuration persistence and regeneration
- JSON dataset and CSV table import/export

## Phase 4: Benchmarking — complete

- Baseline/candidate query configuration
- Independent database state preparation
- Warm-up and measured repetitions
- Engine-reported and client elapsed timing
- Alternating measured execution order
- Failure and result mismatch recording
- Summary statistics and comparison charts
- IndexedDB experiment persistence
- JSON and CSV export
- Controlled result correctness verification
- Duplicate-aware multiset and ordered comparison
- Exact numeric and normalized date/timestamp handling
- Read-only and nondeterministic query safeguards
- Optional OpenRouter proposal workflow
- Structured model output validation and confirmation gate
- Free-model availability/pricing validation

## Phase 5: Analysis and visualization — complete

- PostgreSQL EXPLAIN and approved EXPLAIN ANALYZE capture
- Typed nested plan model and raw JSON inspection
- Interactive React Flow plan trees
- Side-by-side plan comparison
- Rule-based plan findings
- Estimated-versus-actual row and timing display
- Benchmark plan association and result comparison
- Statistical summaries and comparison charts
- Recharts and React Flow browser visualizations
- Clear uncertainty and measurement limitations
- Production PostgreSQL workload comparison guidance

## Phase 6: Experiment persistence and portability

- IndexedDB experiment library
- Import/export of experiment definitions and results
- Storage lifecycle and quota handling
- Optional user-provided OpenRouter integration
