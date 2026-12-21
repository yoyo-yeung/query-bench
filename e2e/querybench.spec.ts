import { expect, test, type Page } from '@playwright/test'

async function openApp(page: Page): Promise<void> {
  await page.goto('/query-bench/')
  await expect(page).toHaveTitle('QueryBench')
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

test('loads the application and actual PGlite production assets', async ({
  page,
}) => {
  const requests: string[] = []
  page.on('request', (request) => requests.push(request.url()))

  await openApp(page)

  await expect(page.getByRole('heading', { name: 'QueryBench' })).toBeVisible()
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
  await runBenchmark(page, { correctness: false, measuredIterations: 1 })

  await expect(page.getByText('5/5 valid')).not.toBeVisible()
  await expect(page.getByText(/1\/1 valid/).first()).toBeVisible()
  await expect(page.getByText('Verified improvement')).toBeVisible()
  await page.screenshot({
    path: 'docs/screenshots/querybench-benchmark.png',
    fullPage: true,
  })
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

  await expect(page.getByText('Correctness verification')).toBeVisible()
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

  await expect(
    page.getByText('OpenRouter request failed with HTTP 503.'),
  ).toBeVisible()
})
