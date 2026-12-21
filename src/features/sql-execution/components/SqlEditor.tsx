import Editor, { type OnMount } from '@monaco-editor/react'
import { useEffect, useRef } from 'react'
import type { editor } from 'monaco-editor'

type SqlEditorProps = {
  value: string
  onChange(value: string): void
  onRun(): void
  theme?: 'vs' | 'vs-dark'
  ariaLabel?: string
}

export function SqlEditor({
  value,
  onChange,
  onRun,
  theme = 'vs-dark',
  ariaLabel = 'SQL editor',
}: SqlEditorProps) {
  const runRef = useRef(onRun)

  useEffect(() => {
    runRef.current = onRun
  }, [onRun])

  const handleMount: OnMount = (editorInstance, monaco) => {
    editorInstance.addAction({
      id: 'query-bench-run',
      label: 'Run query',
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter],
      run: () => runRef.current(),
    })
  }

  return (
    <Editor
      height="100%"
      language="sql"
      theme={theme}
      value={value}
      onChange={(nextValue) => onChange(nextValue ?? '')}
      onMount={handleMount}
      options={
        {
          automaticLayout: true,
          ariaLabel,
          minimap: { enabled: false },
          fontFamily:
            "'SFMono-Regular', Consolas, 'Liberation Mono', monospace",
          fontSize: 14,
          lineHeight: 22,
          padding: { top: 16 },
          scrollBeyondLastLine: false,
          tabSize: 2,
          wordWrap: 'on',
        } satisfies editor.IStandaloneEditorConstructionOptions
      }
    />
  )
}
