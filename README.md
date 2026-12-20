# QueryBench

QueryBench is a browser-based PostgreSQL performance experimentation and
benchmarking laboratory. It is designed for developers who want to generate
datasets, execute SQL, compare query performance, investigate execution plans,
and verify that optimizations preserve query results.

This repository currently contains the application foundation. The database
execution and benchmark engines are intentionally not implemented yet.

## Principles

- Entirely client-side
- Static GitHub Pages deployment
- No backend, serverless function, hosted database, account, or API key required
- Browser-local databases and experiment data
- Web Worker execution for expensive database operations
- Deterministic, reproducible behavior
- Real benchmark measurements only

## Technology

- React and TypeScript
- Vite and Tailwind CSS
- PGlite
- Zustand
- IndexedDB
- Zod
- Monaco Editor
- Recharts
- Vitest and Testing Library
- ESLint and Prettier

## Getting started

Requirements: Node.js 20.19 or newer and npm.

```sh
npm install
npm run dev
```

The development server prints the local URL. The production build is written to
`dist`.

## Commands

```sh
npm run dev          # start Vite
npm run build        # type-check and build static assets
npm run typecheck    # run strict TypeScript checks
npm run lint         # run ESLint
npm run format       # check Prettier formatting
npm run format:fix   # format files
npm run test         # run Vitest once
npm run test:watch   # run Vitest in watch mode
npm run preview      # preview the production build
```

## Deployment

The Vite base path is configured for a GitHub Pages project site at
`/query-bench/`. The included workflow builds the app and deploys `dist` to
GitHub Pages.

If the repository has a different name, update `base` in `vite.config.ts`.

## Documentation

- [Architecture](docs/architecture.md)
- [Roadmap](ROADMAP.md)
- [Agent guidance](AGENTS.md)
