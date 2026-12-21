# QueryBench Agent Guidance

## Project constraints

- QueryBench is entirely client-side and deploys as static assets to GitHub Pages.
- Do not add a backend, serverless function, hosted database, authentication,
  account system, or Docker requirement.
- Keep databases and experiment data in browser storage. Optional OpenRouter
  requests may include baseline SQL and the configured synthetic table/column
  schema only after explicit approval for each request. Never transmit result
  rows, execution plans, indexes, correctness reports, or database contents.
- Core functionality must work without API keys. OpenRouter integration is
  optional and must use user-provided credentials supplied at runtime.
- Never bundle private API keys or secrets in frontend assets.
- Use Web Workers for expensive database operations.

## Architecture

- Keep UI components in `src/features/*/components` and application composition
  in `src/app`.
- Keep database execution, benchmarking, persistence, and statistical
  analysis in separate feature boundaries.
- Keep application logic independent from React where practical.
- Prefer small, explicit modules over speculative abstractions.
- Validate data crossing application boundaries with Zod.
- Use Zustand only for UI/application state that must be shared.
- Use IndexedDB for durable browser persistence.
- Preserve deterministic, reproducible behavior. Never fabricate benchmark
  measurements.

## Coding conventions

- Use strict TypeScript and avoid `any` and unnecessary casts.
- Prefer named exports and explicit return types for exported functions.
- Use the existing Prettier configuration and Tailwind utility classes.
- Keep files focused; extract shared logic only when reuse is clear.
- Handle errors explicitly and expose actionable messages to the user.
- Do not add dependencies unless they solve a current requirement.

## Testing requirements

- Use Vitest and Testing Library for component behavior.
- Test application logic independently of React when practical.
- Add focused tests for behavior introduced by a change.
- Run `npm run typecheck`, `npm run lint`, `npm run test`, and `npm run build`
  before completing changes.
- Run `npm run test:e2e` after production build changes.
- Do not claim benchmark behavior works until it is exercised with real,
  reproducible measurements.
