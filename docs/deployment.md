# GitHub Pages deployment

QueryBench builds to static assets and uses no server-side runtime.

## Automated deployment

The GitHub Actions workflow:

1. Runs `npm ci`.
2. Runs linting, strict type checking, unit/integration tests, and production
   build.
3. Installs Chromium and runs Playwright end-to-end tests.
4. Uploads `dist` as a Pages artifact.
5. Deploys the artifact on pushes to `main`.

The workflow does not require API keys or custom response headers.

## Repository settings

For the first deployment:

1. Open repository Settings → Pages.
2. Set Source to **GitHub Actions**.
3. Push a commit to `main` or run the workflow manually.
4. Wait for the `Deploy QueryBench to GitHub Pages` workflow.
5. Open the Pages URL printed by the deploy job.

The Vite base path is `/query-bench/`. If the repository name changes, update
`base` in `vite.config.ts` and the `url` in `playwright.config.ts`.

## Manual verification

Open the repository-style URL, for example:

`https://<owner>.github.io/query-bench/`

Verify:

- The application loads at `/query-bench/`.
- PGlite's `.wasm` and `.data` assets return `200`.
- The database worker JavaScript returns `200`.
- Monaco editor workers load.
- A sample database can be created.
- A real SQL query executes.
- No browser console error indicates a missing subpath asset.

The GitHub Pages URL is not claimed as verified until these checks are complete.

## Local production verification

The release audit validated the production build under the repository-style
`/query-bench/` base using Chromium and Vite preview. All 12 browser tests passed,
including PGlite WASM/data loading, worker execution and real benchmark
measurements. See [implementation review](implementation-review.md).
