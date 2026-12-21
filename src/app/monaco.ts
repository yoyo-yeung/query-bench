import { loader } from '@monaco-editor/react'
import * as monaco from 'monaco-editor/esm/vs/editor/edcore.main'
import 'monaco-editor/esm/vs/basic-languages/sql/sql.contribution'
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker'

loader.config({ monaco })

Object.assign(globalThis, {
  MonacoEnvironment: {
    getWorker: () => new EditorWorker(),
  },
})
