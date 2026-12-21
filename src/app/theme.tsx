import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { ThemeContext, useTheme, type Theme } from './theme-context'

function getInitialTheme(): Theme {
  const saved = globalThis.localStorage?.getItem('query-bench-theme')
  if (saved === 'light' || saved === 'dark') return saved
  return globalThis.matchMedia?.('(prefers-color-scheme: light)').matches
    ? 'light'
    : 'dark'
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(getInitialTheme)

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    globalThis.localStorage?.setItem('query-bench-theme', theme)
  }, [theme])

  const value = useMemo(() => ({ theme, setTheme }), [theme])

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function ThemeToggle() {
  const { theme, setTheme } = useTheme()
  const nextTheme = theme === 'dark' ? 'light' : 'dark'

  return (
    <button
      type="button"
      aria-label={`Switch to ${nextTheme} theme`}
      aria-pressed={theme === 'light'}
      onClick={() => setTheme(nextTheme)}
      className="rounded-md border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:border-cyan-400/50 hover:text-cyan-300"
    >
      {theme === 'dark' ? 'Light theme' : 'Dark theme'}
    </button>
  )
}
