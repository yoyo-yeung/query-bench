import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { BenchmarkRunSchema } from '../src/features/benchmarking/types'

async function openApp(page: Page): Promise<void> {
  await page.goto('/query-bench/')
  await expect(page).toHaveTitle('QueryBench')
  await page.getByRole('button', { name: 'Get started' }).click()
  await expect(page.getByText('Database ready')).toBeVisible({
    timeout: 30_000,
  })
}

async function setMonacoValue(
  page: Page,
  ariaLabel: string,
  value: string,
): Promise<void> {
  const editor = page.getByRole('textbox', { name: ariaLabel })
  await editor.waitFor({ state: 'visible' })
  await editor.focus()
  await page.keyboard.press('Control+a')
  await page.keyboard.insertText(value)
}

async function runBenchmark(
  page: Page,
  options: {
    correctness: boolean
    measuredIterations?: number
  },
): Promise<void> {
  await page.getByRole('spinbutton', { name: 'Warm-ups' }).fill('0')
  await page
    .getByRole('spinbutton', { name: 'Measured iterations' })
    .fill(String(options.measuredIterations ?? 1))
  const correctness = page.getByRole('checkbox', {
    name: 'Verify query correctness',
  })
  if (options.correctness) {
    await correctness.check()
  } else {
    await correctness.uncheck()
  }
  await page.getByRole('button', { name: 'Start benchmark' }).click()
  await expect(page.getByText('Benchmark complete').first()).toBeVisible({
    timeout: 180_000,
  })
}

test('shows the welcome guide once and allows reopening it', async ({
  page,
}) => {
  await page.goto('/query-bench/')
  const guide = page.getByRole('dialog', { name: 'Welcome to QueryBench' })
  await expect(guide).toBeVisible()
  await expect(guide.getByText('Quick start')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('welcome-desktop.png') })
  await guide.getByRole('button', { name: 'Get started' }).click()
  await expect(guide).toHaveCount(0)
  await page.reload()
  await expect(
    page.getByRole('button', { name: 'Help', exact: true }),
  ).toBeVisible()
  await expect(guide).toHaveCount(0)
  await page.setViewportSize({ width: 390, height: 720 })
  await page.getByRole('button', { name: 'Help', exact: true }).click()
  await expect(guide).toBeVisible()
  await expect(
    guide.getByRole('heading', { name: 'Welcome to QueryBench' }),
  ).toBeInViewport()
  await expect(
    guide.getByRole('button', { name: 'Close welcome guide' }),
  ).toBeInViewport()
  await page.screenshot({ path: test.info().outputPath('welcome-mobile.png') })
  const getStarted = guide.getByRole('button', { name: 'Get started' })
  await getStarted.scrollIntoViewIfNeeded()
  await expect(getStarted).toBeInViewport()
  await page.keyboard.press('Escape')
  await expect(guide).toHaveCount(0)
  await expect(
    page.getByRole('button', { name: 'Help', exact: true }),
  ).toBeFocused()
})

test('loads the application and actual PGlite production assets', async ({
  page,
}) => {
  const requests: string[] = []
  page.on('request', (request) => requests.push(request.url()))

  await openApp(page)

  await expect(page.getByRole('heading', { name: 'QueryBench' })).toBeVisible()
  expect(requests.some((url) => url.includes('openrouter.ai'))).toBe(false)
  await expect(page.getByText('PostgreSQL browser laboratory')).toBeVisible()
  await expect
    .poll(() =>
      requests.some(
        (url) => url.includes('database.worker') && url.endsWith('.js'),
      ),
    )
    .toBe(true)
  await expect
    .poll(() =>
      requests.some(
        (url) =>
          url.includes('pglite') &&
          (url.endsWith('.wasm') || url.endsWith('.data')),
      ),
    )
    .toBe(true)

  const initialTheme = await page.locator('html').getAttribute('data-theme')
  await page.getByRole('button', { name: /Switch to .* theme/ }).click()
  await expect(page.locator('html')).toHaveAttribute(
    'data-theme',
    initialTheme === 'dark' ? 'light' : 'dark',
  )
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByRole('button', { name: 'Run query' })).toBeVisible()
})

test('creates a sample database', async ({ page }) => {
  await openApp(page)
  await page.getByRole('button', { name: 'Load sample' }).click()

  await expect(page.getByText('2 tables')).toBeVisible()
  await expect(
    page.locator('summary').filter({ hasText: 'products' }),
  ).toBeVisible()
  await expect(
    page.locator('summary').filter({ hasText: 'orders' }),
  ).toBeVisible()
  await page.screenshot({
    path: 'docs/screenshots/querybench-workspace.png',
    fullPage: true,
  })
})

test('executes SQL against PGlite', async ({ page }) => {
  await openApp(page)
  await page.getByRole('button', { name: 'Load sample' }).click()
  await expect(page.getByText('2 tables')).toBeVisible()

  await page.getByRole('button', { name: 'Run query' }).click()

  await expect(page.getByText(/5 rows ·/)).toBeVisible()
  await expect(page.getByText('Mechanical Keyboard')).toBeVisible()
})

test('runs a benchmark', async ({ page }) => {
  await openApp(page)
  await runBenchmark(page, { correctness: true, measuredIterations: 3 })

  await expect(page.getByText(/3\/3 valid/).first()).toBeVisible()
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export JSON', exact: true }).click()
  const download = await downloadPromise
  const run = BenchmarkRunSchema.parse(
    JSON.parse(await readFile(await download.path(), 'utf8')),
  )
  expect(run.correctness.status).toBe('passed')
  expect(run.correctness.passedCount).toBe(8)
  expect(run.failures).toHaveLength(0)
  expect(run.summary.baseline.validCount).toBe(3)
  expect(run.summary.candidate.validCount).toBe(3)
  // Independently recalculate the exported summaries from real measurements.
  for (const variant of ['baseline', 'candidate'] as const) {
    const values = run.rawMeasurements
      .filter(
        (measurement) =>
          measurement.variant === variant && measurement.phase === 'measured',
      )
      .map((measurement) => {
        expect(measurement.status).toBe('success')
        expect(measurement.engineDurationMs).toBeGreaterThanOrEqual(0)
        return measurement.engineDurationMs ?? Number.NaN
      })
      .sort((left, right) => left - right)
    expect(values).toHaveLength(3)
    const mean = values.reduce((sum, value) => sum + value, 0) / 3
    expect(run.summary[variant].meanMs).toBeCloseTo(mean, 10)
    expect(run.summary[variant].medianMs).toBe(values[1])
    expect(run.summary[variant].standardDeviationMs).toBeCloseTo(
      Math.sqrt(
        values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / 2,
      ),
      10,
    )
    expect(run.summary[variant].p95Ms).toBeCloseTo(
      values[1] + 0.9 * (values[2] - values[1]),
      10,
    )
  }
  const baselineMean = run.summary.baseline.meanMs ?? 0
  const candidateMean = run.summary.candidate.meanMs ?? 0
  expect(run.summary.speedupRatio).toBe(
    baselineMean > 0 && candidateMean > 0 ? baselineMean / candidateMean : null,
  )
  expect(run.summary.candidateVerifiedImprovement).toBe(
    candidateMean > 0 &&
      candidateMean < baselineMean &&
      run.summary.resultMismatchCount === 0,
  )
  console.log(
    'Measured browser benchmark:',
    JSON.stringify({
      baseline: run.summary.baseline,
      candidate: run.summary.candidate,
      speedup: run.summary.speedupRatio,
      percentageChange: run.summary.percentageChange,
      correctness: run.correctness.status,
      verifiedImprovement: run.summary.candidateVerifiedImprovement,
      datasetFingerprint: run.config.datasetFingerprint,
      environment: run.environment,
    }),
  )
  await expect(page.getByText('Verified improvement')).toBeVisible()
  await page.screenshot({
    path: 'docs/screenshots/querybench-benchmark.png',
    fullPage: true,
  })

  // Only the workspace database worker should remain after each benchmark.
  const databaseWorkerCount = () =>
    page.workers().filter((worker) => worker.url().includes('database.worker'))
      .length
  await expect.poll(databaseWorkerCount).toBe(1)
  await runBenchmark(page, { correctness: false, measuredIterations: 1 })
  await expect(page.getByText(/1\/1 valid/)).toHaveCount(2)
  await expect.poll(databaseWorkerCount).toBe(1)
})

test('benchmarks custom workspace tables without altering them', async ({
  page,
}) => {
  await openApp(page)
  await setMonacoValue(
    page,
    'SQL editor',
    'CREATE TABLE custom_items AS SELECT i AS id, i % 50 AS category FROM generate_series(1, 1000) AS g(i)',
  )
  await page.getByRole('button', { name: 'Run query' }).click()
  await expect(page.getByText('Query complete', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Run query' })).toBeEnabled()
  const query = 'SELECT id FROM custom_items WHERE category = 3 ORDER BY id'
  await setMonacoValue(page, 'SQL editor', query)
  await page
    .getByRole('region', { name: 'SQL performance benchmark' })
    .getByLabel('Records', { exact: true })
    .fill('0')
  await page.getByLabel('Benchmark data source').selectOption('workspace')
  await expect(
    page.getByText('Each run takes a fresh snapshot', { exact: false }),
  ).toBeVisible()
  await page
    .getByRole('button', { name: 'Use current workspace query' })
    .click()
  await page
    .getByLabel('Candidate setup SQL')
    .fill('CREATE INDEX custom_items_category_idx ON custom_items(category)')
  await runBenchmark(page, { correctness: true, measuredIterations: 2 })
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export JSON', exact: true }).click()
  const download = await downloadPromise
  const run = BenchmarkRunSchema.parse(
    JSON.parse(await readFile(await download.path(), 'utf8')),
  )
  expect(run.config.workspaceSnapshot?.fingerprint).toMatch(
    /^snapshot-[0-9a-f]{64}$/,
  )
  expect(run.config.datasetFingerprint).toBe(
    run.config.workspaceSnapshot?.fingerprint,
  )
  expect(run.config.methodologyVersion).toBe(5)
  expect(run.correctness.status).toBe('passed')
  expect(run.correctness.passedCount).toBe(1)
  expect(run.correctness.testCases[0].comparison?.baselineRowCount).toBe(20)
  expect(run.summary.baseline.validCount).toBe(2)
  expect(run.summary.candidate.validCount).toBe(2)
  expect(run.failures).toHaveLength(0)
  expect(run.plans.baseline).not.toBeNull()
  expect(run.plans.candidate).not.toBeNull()
  expect(
    run.rawMeasurements
      .filter((measurement) => measurement.phase === 'measured')
      .every((measurement) => measurement.rowCount === 20),
  ).toBe(true)

  await setMonacoValue(
    page,
    'SQL editor',
    "SELECT count(*)::int AS remaining_rows, (SELECT count(*)::int FROM pg_indexes WHERE indexname = 'custom_items_category_idx') AS candidate_indexes FROM custom_items",
  )
  await page.getByRole('button', { name: 'Run query' }).click()
  await expect(
    page
      .getByRole('region', { name: 'Query results' })
      .getByRole('cell', { name: '0', exact: true }),
  ).toBeVisible()
  await expect(
    page
      .getByRole('region', { name: 'Query results' })
      .getByRole('cell', { name: '1000', exact: true }),
  ).toBeVisible()
})

test('compares baseline and candidate execution plans', async ({ page }) => {
  await openApp(page)
  await runBenchmark(page, { correctness: false, measuredIterations: 1 })

  await expect(
    page.getByRole('heading', { name: 'Execution plan comparison' }),
  ).toBeVisible()
  await expect(page.getByText('Baseline plan')).toBeVisible()
  await expect(page.getByText('Candidate plan')).toBeVisible()
  await expect(page.getByText('Raw JSON').first()).toBeVisible()
})

test('detects incorrect candidate query results', async ({ page }) => {
  await openApp(page)
  await setMonacoValue(
    page,
    'Baseline SQL',
    'SELECT id, name FROM products ORDER BY id',
  )
  await setMonacoValue(
    page,
    'Candidate SQL',
    'SELECT id, name FROM products WHERE id <> 1 ORDER BY id',
  )
  await runBenchmark(page, { correctness: true, measuredIterations: 1 })

  await expect(
    page.getByRole('heading', {
      name: 'Correctness verification',
      exact: true,
    }),
  ).toBeVisible()
  await expect(page.getByText('failed', { exact: true })).toBeVisible()
  await expect(
    page.getByText(/Original generated dataset · different/),
  ).toBeVisible()
})

test('preserves saved experiments after reload', async ({ page }) => {
  await openApp(page)
  await page.getByRole('button', { name: 'Save experiment' }).click()

  await expect(page.getByRole('button', { name: 'Experiment 1' })).toBeVisible()
  await page.reload()
  await expect(page.getByText('Database ready')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Experiment 1' })).toBeVisible()
})

test('cancels an expensive query and recovers', async ({ page }) => {
  await openApp(page)
  await setMonacoValue(
    page,
    'SQL editor',
    'SELECT count(*) FROM generate_series(1,1000000000)',
  )
  await page.getByRole('button', { name: 'Run query' }).click()

  await expect(
    page.getByRole('button', { name: 'Cancel & recover' }),
  ).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Cancel & recover' }).click()

  await expect(page.getByText('Database recovered')).toBeVisible()
})

test('exports benchmark reports', async ({ page }) => {
  await openApp(page)
  await runBenchmark(page, { correctness: false, measuredIterations: 1 })

  const benchmark = page.getByRole('region', {
    name: 'SQL performance benchmark',
  })
  const downloadPromise = page.waitForEvent('download')
  await benchmark.getByRole('button', { name: 'Export CSV' }).click()
  const download = await downloadPromise

  expect(download.suggestedFilename()).toMatch(/\.csv$/)
})

test('handles unavailable AI services', async ({ page }) => {
  await page.route('**/api/v1/models', async (route) => {
    await route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Unavailable' }),
    })
  })

  await openApp(page)

  await page.getByRole('button', { name: 'Refresh free models' }).click()
  await expect(
    page.getByText('OpenRouter request failed with HTTP 503.'),
  ).toBeVisible()
})

test('runs the join aggregation showcase with one click', async ({ page }) => {
  await openApp(page)
  await page
    .getByRole('button', { name: 'Join aggregation comparison', exact: true })
    .click()
  await expect(page.getByText('Benchmark complete').first()).toBeVisible({
    timeout: 180_000,
  })
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export JSON', exact: true }).click()
  const download = await downloadPromise
  const run = BenchmarkRunSchema.parse(
    JSON.parse(await readFile(await download.path(), 'utf8')),
  )
  expect(run.config.name).toBe('Join aggregation comparison')
  expect(run.correctness.passedCount).toBe(8)
  expect(run.correctness.status).toBe('passed')
  expect(run.summary.baseline.validCount).toBe(5)
  expect(run.summary.candidate.validCount).toBe(5)
  expect(run.failures).toHaveLength(0)
})

test('generates and imports a synthetic JSON dataset in the production workspace', async ({
  page,
}) => {
  await openApp(page)
  const dataset = page.getByRole('region', { name: 'Dataset generation' })
  await setMonacoValue(page, 'SQL editor', 'SELECT 42 AS previous_result')
  await page.getByRole('button', { name: 'Run query' }).click()
  await expect(
    page.getByRole('cell', { name: '42', exact: true }),
  ).toBeVisible()
  await dataset.getByRole('button', { name: '100', exact: true }).click()
  await dataset.getByRole('button', { name: 'Generate', exact: true }).click()
  await expect(dataset.getByText('Generated 1320 rows')).toBeVisible({
    timeout: 60_000,
  })
  await expect(page.getByRole('cell', { name: '42', exact: true })).toHaveCount(
    0,
  )
  await expect(page.getByText('Run a query to see results.')).toBeVisible()

  const downloadPromise = page.waitForEvent('download')
  await dataset.getByRole('button', { name: 'Export generated JSON' }).click()
  const download = await downloadPromise
  await dataset.getByLabel('Import file').setInputFiles({
    name: download.suggestedFilename(),
    mimeType: 'application/json',
    buffer: await readFile(await download.path()),
  })
  await expect(dataset.getByText('Dataset imported')).toBeVisible({
    timeout: 60_000,
  })
  await expect(page.getByText('4 tables')).toBeVisible()
})
