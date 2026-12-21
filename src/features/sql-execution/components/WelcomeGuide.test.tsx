import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { WelcomeGuide } from './WelcomeGuide'

describe('WelcomeGuide', () => {
  beforeEach(() => {
    localStorage.clear()
    // JSDOM does not implement the native dialog methods. The Chromium
    // suite exercises the actual modal, Escape key and focus restoration.
    Object.defineProperties(HTMLDialogElement.prototype, {
      showModal: {
        configurable: true,
        value(this: HTMLDialogElement) {
          this.open = true
        },
      },
      close: {
        configurable: true,
        value(this: HTMLDialogElement) {
          this.open = false
        },
      },
    })
  })

  afterEach(() => {
    cleanup()
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
    localStorage.clear()
  })

  it('opens for first-time visitors and remembers dismissal', () => {
    const { unmount } = render(<WelcomeGuide />)
    const guide = screen.getByRole('dialog', { name: 'Welcome to QueryBench' })
    expect(guide).toHaveAttribute('open')
    expect(screen.getByText('Quick start')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Get started' }))
    expect(guide).not.toHaveAttribute('open')

    unmount()
    render(<WelcomeGuide />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Help' }))
    expect(screen.getByRole('dialog')).toHaveAttribute('open')
  })
})
