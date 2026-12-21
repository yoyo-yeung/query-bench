# Testing QueryBench

Install the locked dependencies with Node.js 20.19 or newer.

```sh
npm ci
npm run lint
npm run typecheck
npm run test
npm run build
npx playwright install chromium
npm run test:e2e
```

Vitest exercises deterministic generation, worker protocols and cancellation,
statistics, result comparison, structured AI responses, plan parsing, and
IndexedDB persistence. Real PGlite integration tests execute SQL, load seeded
datasets, compare independent benchmark states, verify plans, and exercise
controlled correctness cases. PGlite initialization is expensive, so the
eight-case correctness integration has its own longer timeout.

Playwright serves the production Vite build under `/query-bench/` and uses a
real Chromium browser. It checks static worker/WASM assets, query execution,
benchmarks, result mismatches, saved history, cancellation, exports, and
unavailable AI services with controlled responses, the one-click JOIN showcase,
and a generated JSON dataset export/import round trip. The successful benchmark
test validates its exported report and prints measurements from that run.
No OpenRouter credentials are required. Network mocks cover error handling;
live provider availability and authenticated CORS require a separate check.

The GitHub Actions workflow runs these checks before uploading static assets
to GitHub Pages. See [implementation review](implementation-review.md) for
the observed results of the release audit.
