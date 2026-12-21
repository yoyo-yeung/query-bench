import type { QueryResult } from '../database/protocol'

type QueryResultsProps = {
  result: QueryResult | null
  error: string | null
  running: boolean
}

function formatValue(value: unknown): string {
  if (value === null) return 'NULL'
  if (typeof value === 'string') return value
  if (typeof value === 'bigint') return value.toString()
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value)
    } catch {
      return String(value)
    }
  }
  return String(value)
}

export function QueryResults({ result, error, running }: QueryResultsProps) {
  return (
    <section aria-labelledby="results-heading" className="min-h-0">
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <h2
          id="results-heading"
          className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-400"
        >
          Query results
        </h2>
        {result ? (
          <span className="text-xs text-slate-500">
            {result.truncated ? 'Preview: ' : ''}
            {result.rows.length} rows · {result.durationMs.toFixed(1)} ms
          </span>
        ) : null}
      </div>
      <div className="min-h-48 overflow-auto">
        {running ? (
          <div className="px-4 py-8 text-sm text-slate-400">
            Executing query…
          </div>
        ) : null}
        {error ? (
          <div
            role="alert"
            className="m-4 rounded-lg border border-red-500/30 bg-red-500/10 p-4 text-sm leading-6 text-red-200"
          >
            {error}
          </div>
        ) : null}
        {!running && !error && result ? (
          result.rows.length === 0 ? (
            <div className="px-4 py-8 text-sm text-slate-500">
              Query completed with no rows.
              {result.command ? ` (${result.command})` : ''}
            </div>
          ) : (
            <table className="w-full border-collapse text-left text-sm">
              <thead className="sticky top-0 bg-slate-900">
                <tr>
                  {result.columns.map((column) => (
                    <th
                      key={column.name}
                      className="border-b border-slate-800 px-4 py-3 font-medium text-slate-300"
                    >
                      {column.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.rows.map((row, rowIndex) => (
                  <tr
                    key={rowIndex}
                    className="border-b border-slate-800/70 hover:bg-slate-800/40"
                  >
                    {result.columns.map((column) => (
                      <td
                        key={column.name}
                        className="max-w-80 px-4 py-3 align-top font-mono text-xs text-slate-300"
                      >
                        {formatValue(row[column.name])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : null}
        {!running && !error && !result ? (
          <div className="px-4 py-8 text-sm text-slate-500">
            Run a query to see results.
          </div>
        ) : null}
      </div>
    </section>
  )
}
