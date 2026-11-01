import Editor from '@monaco-editor/react'
import { Loader2 } from 'lucide-react'
import { MONACO_THEME } from '../lib/monaco'
import { cn } from '../lib/utils'

export function YamlViewer({
  value,
  className,
}: {
  value: string
  className?: string
}) {
  return (
    <div className={cn('monaco-shell h-full min-h-0 w-full', className)}>
      <Editor
        height="100%"
        language="yaml"
        theme={MONACO_THEME}
        value={value}
        loading={
          <div className="flex h-full items-center justify-center gap-2 text-[11px] text-faint">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading editor…
          </div>
        }
        options={{
          readOnly: true,
          domReadOnly: true,
          minimap: { enabled: false },
          fontSize: 12,
          lineHeight: 20,
          fontFamily: '"JetBrains Mono", ui-monospace, monospace',
          fontLigatures: false,
          lineNumbersMinChars: 3,
          glyphMargin: false,
          folding: true,
          foldingHighlight: false,
          renderLineHighlight: 'gutter',
          renderWhitespace: 'selection',
          scrollBeyondLastLine: false,
          smoothScrolling: true,
          automaticLayout: true,
          padding: { top: 14, bottom: 22 },
          scrollbar: {
            verticalScrollbarSize: 9,
            horizontalScrollbarSize: 9,
            useShadows: false,
          },
          overviewRulerBorder: false,
          overviewRulerLanes: 0,
          hideCursorInOverviewRuler: true,
          bracketPairColorization: { enabled: true },
          guides: { indentation: true, bracketPairs: false },
          contextmenu: true,
          wordWrap: 'off',
          tabSize: 2,
          stickyScroll: { enabled: false },
        }}
      />
    </div>
  )
}
