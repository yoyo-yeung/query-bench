import type { DatabaseSchema } from '../database/protocol'

type SchemaExplorerProps = {
  schema: DatabaseSchema
  loading: boolean
}

export function SchemaExplorer({ schema, loading }: SchemaExplorerProps) {
  return (
    <section aria-labelledby="schema-heading" className="min-h-0">
      <div className="flex items-center justify-between px-4 py-3">
        <h2
          id="schema-heading"
          className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-400"
        >
          Database schema
        </h2>
        <span className="text-xs text-slate-500">
          {loading ? 'Loading…' : `${schema.length} tables`}
        </span>
      </div>
      <div className="border-t border-slate-800 px-2 py-2">
        {schema.length === 0 && !loading ? (
          <p className="px-2 py-4 text-sm leading-6 text-slate-500">
            No application tables yet. Load the sample database or create one
            with SQL.
          </p>
        ) : null}
        {schema.map((table) => (
          <details
            key={`${table.schemaName}.${table.tableName}`}
            className="group rounded-lg"
          >
            <summary className="cursor-pointer list-none rounded-lg px-3 py-2 text-sm font-medium text-slate-200 hover:bg-slate-800/70">
              <span className="mr-2 text-cyan-400">▸</span>
              {table.tableName}
              <span className="ml-2 text-xs text-slate-500">
                {table.columns.length} columns
              </span>
            </summary>
            <div className="ml-5 border-l border-slate-800 pb-2 pl-3">
              {table.columns.map((column) => (
                <div
                  key={`${table.tableName}.${column.name}`}
                  className="py-1.5 text-xs"
                >
                  <span className="font-medium text-slate-300">
                    {column.name}
                  </span>
                  <span className="ml-2 text-slate-500">{column.dataType}</span>
                  {column.isNullable ? null : (
                    <span className="ml-2 text-amber-400">NOT NULL</span>
                  )}
                </div>
              ))}
            </div>
          </details>
        ))}
      </div>
    </section>
  )
}
