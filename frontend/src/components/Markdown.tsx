import { isValidElement, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { CopyButton } from './ui'
import { cn } from '../lib/utils'

function extractText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(extractText).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) return extractText(node.props.children)
  return ''
}

function extractLanguage(node: ReactNode): string {
  if (isValidElement<{ className?: string; children?: ReactNode }>(node)) {
    const match = /language-([\w-]+)/.exec(node.props.className ?? '')
    if (match) return match[1]
    return extractLanguage(node.props.children)
  }
  if (Array.isArray(node)) {
    for (const child of node) {
      const language = extractLanguage(child)
      if (language) return language
    }
  }
  return ''
}

function CodeBlock({ children }: { children: ReactNode }) {
  const raw = extractText(children).replace(/\n$/, '')
  const language = extractLanguage(children) || 'text'
  return (
    <div className="my-2.5 overflow-hidden rounded-xl border border-[#1e2b3e] bg-[#080d16]">
      <div className="flex h-8 items-center justify-between border-b border-[#182435] bg-white/[0.018] pl-3 pr-1.5">
        <div className="flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-[#3b4e68]" />
          <span className="h-1.5 w-1.5 rounded-full bg-[#3b4e68]" />
          <span className="h-1.5 w-1.5 rounded-full bg-[#3b4e68]" />
          <span className="mono ml-2 text-[9.5px] uppercase tracking-[0.14em] text-faint">{language}</span>
        </div>
        <CopyButton
          text={raw}
          label="Copy"
          size="sm"
          variant="ghost"
          className="h-6 px-2 text-[10px] text-faint hover:text-soft"
        />
      </div>
      <div className="overflow-x-auto p-3.5">
        <pre className="mono text-[12px] leading-[1.7] text-[#c7d5e8]">{children}</pre>
      </div>
    </div>
  )
}

const components: Components = {
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noreferrer noopener">
      {children}
    </a>
  ),
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  code: ({ className, children }) => {
    const block = /language-/.test(className ?? '')
    return (
      <code
        className={cn(
          'mono',
          block
            ? 'text-[12px] leading-[1.7] text-[#c7d5e8]'
            : 'rounded-md border border-accent/10 bg-accent/[0.08] px-[0.38em] py-[0.12em] text-[0.86em] text-[#cfe0ff]',
        )}
      >
        {children}
      </code>
    )
  },
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto rounded-lg border border-line">
      <table>{children}</table>
    </div>
  ),
  th: ({ children }) => <th>{children}</th>,
  td: ({ children }) => <td>{children}</td>,
}

export function Markdown({ content, className }: { content: string; className?: string }) {
  return (
    <div className={cn('md', className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {content}
      </ReactMarkdown>
    </div>
  )
}
