import { SqlWorkspace } from '../features/sql-execution/components/SqlWorkspace'
import { ThemeProvider } from './theme'

export function App() {
  return (
    <ThemeProvider>
      <SqlWorkspace />
    </ThemeProvider>
  )
}
