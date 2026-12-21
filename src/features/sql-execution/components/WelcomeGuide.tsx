import { useCallback, useEffect, useRef } from 'react'

const WELCOME_DISMISSED_KEY = 'query-bench-welcome-dismissed'

export function WelcomeGuide() {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)

  const openGuide = useCallback(() => {
    const dialog = dialogRef.current
    if (!dialog || dialog.open) return
    dialog.showModal()
    headingRef.current?.focus({ preventScroll: true })
    dialog.scrollTop = 0
  }, [])

  useEffect(() => {
    let dismissed = false
    try {
      dismissed = localStorage.getItem(WELCOME_DISMISSED_KEY) === 'true'
    } catch {
      // The guide still works when browser storage is unavailable.
    }
    if (!dismissed) openGuide()
  }, [openGuide])

  const rememberDismissal = () => {
    try {
      localStorage.setItem(WELCOME_DISMISSED_KEY, 'true')
    } catch {
      // Dismissal remains available for the current page.
    }
  }

  const dismissGuide = () => {
    rememberDismissal()
    dialogRef.current?.close()
  }

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-controls="querybench-welcome"
        onClick={openGuide}
        className="rounded-md border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:border-cyan-400/50 hover:text-cyan-300"
      >
        Help
      </button>
      <dialog
        ref={dialogRef}
        id="querybench-welcome"
        aria-labelledby="welcome-title"
        aria-describedby="welcome-purpose"
        onCancel={rememberDismissal}
        className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-xl border border-slate-700 bg-slate-900 p-5 text-slate-100 shadow-2xl backdrop:bg-black/70 backdrop:backdrop-blur-sm sm:p-7"
      >
        <div className="flex items-start justify-between gap-3">
          <h2
            ref={headingRef}
            id="welcome-title"
            tabIndex={-1}
            className="text-xl font-semibold text-white outline-none"
          >
            Welcome to QueryBench
          </h2>
          <button
            type="button"
            aria-label="Close welcome guide"
            onClick={dismissGuide}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-md border border-slate-700 text-xl leading-none text-slate-400 hover:text-cyan-300"
          >
            ×
          </button>
        </div>
        <p
          id="welcome-purpose"
          className="mt-3 text-sm leading-relaxed text-slate-300"
        >
          QueryBench is a PostgreSQL playground for learning how SQL rewrites
          and indexes affect query performance. Run real SQL, generate
          reproducible synthetic datasets, and compare query alternatives in
          your browser.
        </p>
        <h3 className="mt-6 text-sm font-semibold text-cyan-300">
          Quick start
        </h3>
        <ol className="mt-3 space-y-4 text-sm leading-relaxed text-slate-300">
          <li>
            <h4 className="font-semibold text-white">
              1. Explore the database
            </h4>
            <p className="mt-1">
              Select <strong>Load sample</strong>, then{' '}
              <strong>Run query</strong> to see real SQL results. Use{' '}
              <strong>Dataset generation</strong> to create larger datasets with
              a chosen template, size and seed.
            </p>
          </li>
          <li>
            <h4 className="font-semibold text-white">2. Compare queries</h4>
            <p className="mt-1">
              Open <strong>Benchmarks</strong> and choose{' '}
              <strong>Index comparison</strong> or{' '}
              <strong>Join aggregation comparison</strong> to run a prepared
              experiment. To benchmark your own tables, select{' '}
              <strong>Current workspace tables</strong> as the data source,
              enter baseline and candidate SQL, and select{' '}
              <strong>Start benchmark</strong>.
            </p>
          </li>
          <li>
            <h4 className="font-semibold text-white">
              3. Understand the results
            </h4>
            <p className="mt-1">
              Check correctness first, then compare mean duration, speedup and
              execution plans. A speedup above 1× indicates a lower observed
              candidate mean. Repeat runs to assess timing variability.
            </p>
          </li>
        </ol>
        <div className="mt-5 rounded-lg border border-slate-700 bg-slate-950 p-3 text-xs leading-relaxed text-slate-400">
          All core experiments run locally in your browser without an account or
          API key. Timings reflect browser workloads, and correctness checks
          provide evidence for the tested datasets only.
        </div>
        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={dismissGuide}
            className="rounded-md bg-cyan-400 px-5 py-2 text-sm font-semibold text-slate-950 hover:bg-cyan-300"
          >
            Get started
          </button>
        </div>
      </dialog>
    </>
  )
}
