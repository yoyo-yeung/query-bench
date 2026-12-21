import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { QueryResults } from './QueryResults'

describe('QueryResults', () => {
  afterEach(cleanup)
  it('labels a truncated result as a preview', () => {
    render(
      <QueryResults
        running={false}
        error={null}
        result={{
          rows: [{ value: null }],
          columns: [{ name: 'value', dataTypeId: 23 }],
          durationMs: 0.5,
          truncated: true,
        }}
      />,
    )
    expect(screen.getByText('Preview: 1 rows · 0.5 ms')).toBeInTheDocument()
    expect(screen.getByRole('cell', { name: 'NULL' })).toBeInTheDocument()
  })

  it('shows an actionable database error and hides stale rows', () => {
    render(
      <QueryResults
        running={false}
        error="The query timed out."
        result={{
          rows: [{ value: 42 }],
          columns: [{ name: 'value', dataTypeId: 23 }],
          durationMs: 1,
          truncated: false,
        }}
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('The query timed out.')
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })
})
