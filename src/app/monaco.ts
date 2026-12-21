import { loader } from '@monaco-editor/react'
import * as monaco from 'monaco-editor'
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker'

loader.config({ monaco })

Object.assign(globalThis, {
  MonacoEnvironment: {
    getWorker: () => new EditorWorker(),
  },
})
