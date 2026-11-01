import { loader } from '@monaco-editor/react'
import * as monaco from 'monaco-editor/editor/editor.api'
import editorWorker from 'monaco-editor/editor/editor.worker?worker'

type MonacoWorkerEnvironment = {
  getWorker: (_moduleId: string, _label: string) => Worker
}

;(self as unknown as { MonacoEnvironment: MonacoWorkerEnvironment }).MonacoEnvironment = {
  getWorker: () => new editorWorker(),
}

monaco.languages.register({ id: 'yaml' })
monaco.languages.setLanguageConfiguration('yaml', {
  comments: { lineComment: '#' },
  brackets: [
    ['{', '}'],
    ['[', ']'],
  ],
  autoClosingPairs: [
    { open: '{', close: '}' },
    { open: '[', close: ']' },
    { open: '"', close: '"' },
    { open: "'", close: "'" },
  ],
  indentationRules: {
    increaseIndentPattern: /^\s*[\w.-]+\s*:\s*$/,
    decreaseIndentPattern: /^\s*(?:-|\}|])/,
  },
})

monaco.languages.setMonarchTokensProvider('yaml', {
  defaultToken: '',
  tokenPostfix: '.yaml',
  tokenizer: {
    root: [
      [/#.*$/, 'comment'],
      [/^(?:---|\.\.\.)\s*$/, 'delimiter'],
      [/^(\s*)([\w./-]+)(\s*)(:)/, ['white', 'type', 'white', 'delimiter']],
      [/^(\s*-\s*)([\w./-]+)(\s*)(:)/, ['white', 'type', 'white', 'delimiter']],
      [/"[^"\n]*"/, 'string'],
      [/'[^'\n]*'/, 'string'],
      [/\b(?:true|false|null|yes|no|on|off)\b/, 'keyword'],
      [/[+-]?\d+(?:\.\d+)?\b/, 'number'],
      [/[&*][\w-]+/, 'variable'],
      [/[|>][-+]?\s*$/, 'string'],
      [/[{}[\],]/, 'delimiter'],
      [/:/, 'delimiter'],
      [/[\w./$-]+/, 'string'],
    ],
  },
})

monaco.editor.defineTheme('kubeassist-dark', {
  base: 'vs-dark',
  inherit: true,
  rules: [
    { token: 'comment', foreground: '4F647F', fontStyle: 'italic' },
    { token: 'type', foreground: '82AAFF' },
    { token: 'string', foreground: '8FD3B6' },
    { token: 'number', foreground: 'F0B36B' },
    { token: 'keyword', foreground: 'C7A7FF' },
    { token: 'variable', foreground: 'F7C873' },
    { token: 'delimiter', foreground: '5C7594' },
  ],
  colors: {
    'editor.background': '#0A101A',
    'editor.foreground': '#C7D5E8',
    'editorLineNumber.foreground': '#3D516B',
    'editorLineNumber.activeForeground': '#8FA8C8',
    'editor.lineHighlightBackground': '#0E1726',
    'editor.lineHighlightBorder': '#00000000',
    'editor.selectionBackground': '#26406B88',
    'editor.inactiveSelectionBackground': '#1B2F4C66',
    'editorCursor.foreground': '#7AA2FF',
    'editorIndentGuide.background1': '#182435',
    'editorIndentGuide.activeBackground1': '#2A3C55',
    'editorBracketMatch.background': '#6091FF22',
    'editorBracketMatch.border': '#6091FF55',
    'editorGutter.background': '#0A101A',
    'editorWidget.background': '#0E1726',
    'editorWidget.border': '#223149',
    'input.background': '#0B1420',
    'dropdown.background': '#0E1726',
    'scrollbarSlider.background': '#22314880',
    'scrollbarSlider.hoverBackground': '#31456299',
    'scrollbarSlider.activeBackground': '#3B5270AA',
    'minimap.background': '#0A101A',
  },
})

loader.config({ monaco })

export const MONACO_THEME = 'kubeassist-dark'
export { monaco }
