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
- `src/features/workbench`: responsive application shell and workspace UI.
- `src/features/dataset-generation`: reproducible dataset specifications and
  generation orchestration.
- `src/features/sql-execution`: database execution API and worker boundaries.
- `src/features/benchmarking`: benchmark runs, repetitions, and result
  collection.
- `src/features/execution-plans`: plan parsing and visualization.
- `src/features/experiment-persistence`: IndexedDB schemas and experiment
  persistence.
- `src/features/statistical-analysis`: deterministic descriptive statistics
  and comparison calculations.

## Execution model

UI components submit requests through feature APIs. Expensive database work
will run in Web Workers so that query execution and result processing do not
block the interface. Worker messages and persisted records are validated at
the boundary with Zod.

The database engine and benchmark runner are intentionally not implemented in
this initialization phase.

## Data and state

- Zustand holds shared UI and experiment state.
- IndexedDB stores durable experiments, datasets, benchmark runs, and
  user-created configuration.
- Browser storage is the source of truth for all experiment data.
- No application data is sent to a remote service.

## Deployment

Vite builds static assets with a `/query-bench/` base path for GitHub Pages.
The repository workflow uploads `dist` as a Pages artifact. A repository with
a different name must update the Vite base path or provide an equivalent
deployment configuration.

## Future integrations

OpenRouter support may be added later. Credentials will be supplied by the
user at runtime and must never be embedded in frontend assets.
