import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { WorkbenchShell } from './WorkbenchShell'

describe('WorkbenchShell', () => {
  it('renders the QueryBench application shell', () => {
    render(<WorkbenchShell />)

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: /experiment with postgresql performance/i,
      }),
    ).toBeInTheDocument()
    expect(screen.getByText(/browser-only prototype/i)).toBeInTheDocument()
    expect(screen.getByText(/all experiment data stays/i)).toBeInTheDocument()
  })
})
