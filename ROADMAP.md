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

## Phase 3: Dataset generation

- Reproducible dataset specifications
- PostgreSQL data generation workflows
- Dataset previews and size controls
- Deterministic seed handling
- Saved dataset definitions and reproducibility metadata

## Phase 4: Benchmarking

- Query variant management
- Warm-up and measured repetitions
- Real timing collection with explicit assumptions
- Run metadata and reproducibility information
- Result equivalence verification

## Phase 5: Analysis and visualization

- Execution plan capture and inspection
- Statistical summaries and comparison charts
- Recharts-based visualizations
- Clear uncertainty and measurement limitations

## Phase 6: Experiment persistence and portability

- IndexedDB experiment library
- Import/export of experiment definitions and results
- Storage lifecycle and quota handling
- Optional user-provided OpenRouter integration
