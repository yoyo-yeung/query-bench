const capabilities = [
  {
    title: 'Dataset generation',
    description: 'Create reproducible PostgreSQL datasets in the browser.',
  },
  {
    title: 'SQL execution',
    description: 'Run queries against a private, client-side database.',
  },
  {
    title: 'Benchmark comparison',
    description:
      'Measure and compare query variants without fabricated results.',
  },
  {
    title: 'Plan investigation',
    description: 'Inspect execution plans and verify result equivalence.',
  },
] as const

export function WorkbenchShell() {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-950/90">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4 sm:px-6">
          <div>
            <p className="text-sm font-semibold tracking-wide text-cyan-300">
              QueryBench
            </p>
            <p className="text-xs text-slate-400">PostgreSQL performance lab</p>
          </div>
          <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs text-emerald-300">
            Browser-only prototype
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-16">
        <section className="grid gap-8 lg:grid-cols-[1.4fr_1fr] lg:items-end">
          <div>
            <p className="mb-3 text-sm font-medium uppercase tracking-[0.24em] text-cyan-300">
              Local-first database engineering
            </p>
            <h1 className="max-w-3xl text-4xl font-semibold tracking-tight text-white sm:text-6xl">
              Experiment with PostgreSQL performance in your browser.
            </h1>
          </div>
          <p className="max-w-xl text-base leading-7 text-slate-300 sm:text-lg">
            QueryBench will combine reproducible datasets, SQL execution,
            benchmark comparison, execution plans, and result verification —
            with no backend or account required.
          </p>
        </section>

        <section
          aria-labelledby="capabilities-heading"
          className="mt-12 sm:mt-16"
        >
          <h2
            id="capabilities-heading"
            className="text-sm font-semibold uppercase tracking-[0.2em] text-slate-400"
          >
            Planned capabilities
          </h2>
          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            {capabilities.map((capability, index) => (
              <article
                key={capability.title}
                className="rounded-xl border border-slate-800 bg-slate-900/70 p-5"
              >
                <div className="mb-4 flex items-center justify-between">
                  <span className="text-xs font-medium text-cyan-300">
                    0{index + 1}
                  </span>
                  <span className="h-px w-10 bg-slate-700" />
                </div>
                <h3 className="text-lg font-semibold text-white">
                  {capability.title}
                </h3>
                <p className="mt-2 text-sm leading-6 text-slate-400">
                  {capability.description}
                </p>
              </article>
            ))}
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-800">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-6 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <span>All experiment data stays in this browser.</span>
          <span>Open source · Client-side · GitHub Pages ready</span>
        </div>
      </footer>
    </div>
  )
}
