import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { AiAssistantPanel } from './AiAssistantPanel'

describe('AiAssistantPanel', () => {
  afterEach(cleanup)

  it('requires renewed approval when the SQL or schema changes', () => {
    const props = { schema: [], onApplyProposal: () => {} }
    const { rerender } = render(
      <AiAssistantPanel {...props} baselineSql="SELECT 1" />,
    )
    fireEvent.change(screen.getByLabelText('OpenRouter API key'), {
      target: { value: 'test-key' },
    })
    const approval = screen.getByRole('checkbox', { name: /I approve/ })
    const request = screen.getByRole('button', { name: 'Analyse with AI' })
    fireEvent.click(approval)
    expect(request).toBeEnabled()

    rerender(<AiAssistantPanel {...props} baselineSql="SELECT 2" />)
    expect(approval).not.toBeChecked()
    expect(request).toBeDisabled()
    fireEvent.click(approval)
    expect(request).toBeEnabled()

    rerender(
      <AiAssistantPanel
        {...props}
        baselineSql="SELECT 2"
        schema={[
          {
            schemaName: 'public',
            tableName: 'items',
            tableType: 'BASE TABLE',
            columns: [],
          },
        ]}
      />,
    )
    expect(approval).not.toBeChecked()
    expect(request).toBeDisabled()
  })
})
