import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import {
  ArrowUp,
  Brain,
  CircleStop,
  CornerDownLeft,
  RefreshCw,
  Sparkles,
  UserRound,
  type LucideIcon,
} from 'lucide-react'
import { streamChat } from '../lib/api'
import type { ChatMessage, ChatStreamMeta } from '../lib/types'
import { cn, messageId } from '../lib/utils'
import { CopyButton, Spinner } from './ui'
import { Markdown } from './Markdown'
import { BrandMark } from './layout/Sidebar'
import { useWorkspace } from '../context/WorkspaceContext'

export interface ChatSuggestion {
  icon: LucideIcon
  title: string
  prompt: string
  description?: string
}

interface ChatPanelProps {
  mode: 'general' | 'cluster' | 'yaml'
  resourceId?: string
  compact?: boolean
  className?: string
  suggestions?: ChatSuggestion[]
  emptyState?: (send: (prompt: string) => void) => ReactNode
  initialInput?: string
  placeholder?: string
}

function TypingDots() {
  return (
    <div className="flex items-center gap-1 py-1">
      {[0, 1, 2].map((index) => (
        <span
          key={index}
          className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#7ba2e8]"
          style={{ animationDelay: `${index * 160}ms`, animationDuration: '1s' }}
        />
      ))}
    </div>
  )
}

export function ChatPanel({
  mode,
  resourceId,
  compact = false,
  className,
  suggestions = [],
  emptyState,
  initialInput = '',
  placeholder,
}: ChatPanelProps) {
  const { session, health, refreshHealth } = useWorkspace()
  const [modelChoice, setModelChoice] = useState(() => localStorage.getItem('kubeassist.chat-model') || 'groq')
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState(initialInput)
  const [streaming, setStreaming] = useState(false)
  const [model, setModel] = useState<string>('')
  const [offline, setOffline] = useState(false)
  const [metaContext, setMetaContext] = useState<string>('')
  const abortRef = useRef<AbortController | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  useEffect(() => {
    setInput(initialInput)
  }, [initialInput])

  useEffect(() => {
    if (!health) return
    if (modelChoice === 'groq' && health.groq?.configured) {
      const next = `groq:${health.groq.model}`
      setModelChoice(next)
      localStorage.setItem('kubeassist.chat-model', next)
    } else if ((modelChoice === 'groq' || modelChoice.startsWith('groq:')) && !health.groq?.configured && health.hf.models.length) {
      const next = `hf:${health.hf.models[0]}`
      setModelChoice(next)
      localStorage.setItem('kubeassist.chat-model', next)
    }
  }, [health, modelChoice])

  useEffect(() => {
    const container = scrollRef.current
    if (!container) return
    container.scrollTop = container.scrollHeight
  }, [messages, streaming])

  useEffect(() => {
    return () => abortRef.current?.abort()
  }, [])

  const resize = () => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, compact ? 120 : 168)}px`
  }

  useEffect(() => {
    resize()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [input, compact])

  const applyMeta = (meta: ChatStreamMeta) => {
    if (meta.model) setModel(meta.model)
    if (typeof meta.offline === 'boolean') setOffline(meta.offline)
    if (meta.context) setMetaContext(meta.context)
  }

  const send = async (override?: string, replaceAssistantId?: string) => {
    const text = (override ?? input).trim()
    if (!text || streaming) return
    const assistantId = messageId()
    const userMessage: ChatMessage = {
      id: messageId(),
      role: 'user',
      content: text,
      createdAt: Date.now(),
    }
    const placeholder: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      createdAt: Date.now(),
    }
    const historyMessages = replaceAssistantId
      ? messages.filter((message) => message.id !== replaceAssistantId)
      : [...messages, userMessage]
    const history = historyMessages
      .filter((message) => message.content.trim() && !message.error)
      .map((message) => ({ role: message.role, content: message.content }))
    const groqSelected = modelChoice === 'groq' || modelChoice.startsWith('groq:')
    const selectedGroqModel = modelChoice.startsWith('groq:')
      ? modelChoice.slice('groq:'.length)
      : health?.groq?.model

    setMessages((current) => replaceAssistantId
      ? current.map((message) => message.id === replaceAssistantId ? placeholder : message)
      : [...current, userMessage, placeholder])
    setInput('')
    setStreaming(true)
    setOffline(false)
    const controller = new AbortController()
    abortRef.current = controller
    let received = ''
    let thinkingReceived = ''

    const updateAssistant = (patch: Partial<ChatMessage>) => {
      setMessages((current) =>
        current.map((message) => (message.id === assistantId ? { ...message, ...patch } : message)),
      )
    }

    try {
      await streamChat(
        {
          messages: history,
          mode,
          resourceId,
          provider: groqSelected ? 'groq' : 'hf',
          model: groqSelected ? selectedGroqModel : modelChoice.slice('hf:'.length),
        },
        {
          onMeta: (meta) => {
            applyMeta(meta)
            updateAssistant({ model: meta.model, offline: meta.offline })
          },
          onToken: (token) => {
            received += token
            updateAssistant({ content: received })
          },
          onThinking: (thinking) => {
            thinkingReceived += thinking
            updateAssistant({ thinking: thinkingReceived })
          },
          onActivity: (activity) => {
            setMessages((current) => current.map((message) => message.id === assistantId
              ? { ...message, activity: [...(message.activity ?? []), activity] }
              : message))
          },
          onError: (message) => {
            updateAssistant({
              error: received ? message : undefined,
              content: received || `**Could not complete the response.**\n\n${message}`,
            })
          },
          onDone: () => {
            setStreaming(false)
          },
        },
        controller.signal,
      )
    } catch (error) {
      if ((error as Error)?.name !== 'AbortError') {
        const message = error instanceof Error ? error.message : 'The request failed.'
        updateAssistant({ content: `**Could not reach the assistant.**\n\n${message}`, error: message })
      }
    } finally {
      setStreaming(false)
      abortRef.current = null
    }
  }

  const retryOffline = async (question: string, assistantId: string) => {
    await refreshHealth()
    await send(question, assistantId)
  }

  const stop = () => {
    abortRef.current?.abort()
    setStreaming(false)
    setMessages((current) => {
      const next = [...current]
      const last = next[next.length - 1]
      if (last?.role === 'assistant' && !last.content) {
        next[next.length - 1] = { ...last, content: '_Generation stopped._' }
      }
      return next
    })
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      void send()
    }
  }

  const empty = messages.length === 0
  const showEmpty = empty && emptyState
  const contextLabel =
    mode === 'cluster'
      ? 'Cluster context'
      : mode === 'yaml'
        ? 'Manifest context'
        : 'General Kubernetes'
  const contextTone =
    mode === 'cluster'
      ? 'border-mint/20 bg-mint/[0.07] text-mint'
      : mode === 'yaml'
        ? 'border-violet/20 bg-violet/[0.07] text-violet'
        : 'border-accent/20 bg-accent/[0.07] text-[#a8c4ff]'

  return (
    <div className={cn('flex h-full min-h-0 flex-col', className)}>
      <div
        ref={scrollRef}
        className={cn(
          'chat-scroll min-h-0 flex-1 overflow-y-auto',
          compact ? 'px-3.5 py-4' : 'px-4 py-6 sm:px-8',
        )}
      >
        {showEmpty ? (
          <div className="h-full">{emptyState(send)}</div>
        ) : empty ? (
          <div className="flex h-full flex-col items-center justify-center px-4 text-center">
            <BrandMark />
            <p className="mt-4 text-[13px] font-medium text-soft">
              {mode === 'yaml'
                ? 'Ask about this manifest'
                : mode === 'cluster'
                  ? `Ask about ${session?.name ?? 'your cluster'}`
                  : 'How can I help with Kubernetes?'}
            </p>
            <p className="mt-1 max-w-sm text-[11.5px] text-faint">
              {mode === 'yaml'
                ? 'Explain fields, find issues, or draft a safer version.'
                : mode === 'cluster'
                  ? 'Grounded in the current inventory and workload health.'
                  : 'Architecture, troubleshooting, manifests, and security.'}
            </p>
            {suggestions.length ? (
              <div className="mt-5 grid w-full max-w-xl gap-2 sm:grid-cols-2">
                {suggestions.map((suggestion) => {
                  const Icon = suggestion.icon
                  return (
                    <button
                      key={suggestion.title}
                      type="button"
                      onClick={() => void send(suggestion.prompt)}
                      className="panel panel-interactive flex items-start gap-2.5 p-3 text-left"
                    >
                      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#8fb5ff]" />
                      <span>
                        <span className="block text-[11.5px] font-medium text-soft">{suggestion.title}</span>
                        {suggestion.description ? (
                          <span className="mt-0.5 block text-[10.5px] leading-relaxed text-faint">
                            {suggestion.description}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  )
                })}
              </div>
            ) : null}
          </div>
        ) : (
          <div className={cn('mx-auto flex flex-col', compact ? 'gap-4' : 'max-w-[780px] gap-7')}>
            {messages.map((message, messageIndex) => (
              <div
                key={message.id}
                className={cn(
                  'flex gap-3',
                  message.role === 'user' ? 'flex-row-reverse' : 'flex-row',
                  compact && 'gap-2.5',
                )}
              >
                {message.role === 'assistant' ? (
                  <BrandMark size="sm" />
                ) : (
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-elevated">
                    <UserRound className="h-3.5 w-3.5 text-muted" />
                  </div>
                )}
                <div className={cn('min-w-0', message.role === 'user' ? 'max-w-[82%]' : 'flex-1')}>
                  <div
                    className={cn(
                      'mb-1.5 flex items-center gap-2 text-[10px]',
                      message.role === 'user' ? 'justify-end' : 'justify-start',
                    )}
                  >
                    <span className="font-medium text-soft">
                      {message.role === 'user' ? 'You' : 'KubeAssist'}
                    </span>
                    {message.role === 'assistant' && message.model ? (
                      <span className="mono truncate text-[9px] text-faint" title={message.model}>
                        {message.offline ? 'local heuristic' : message.model}
                      </span>
                    ) : null}
                    {message.role === 'assistant' && message.offline ? (
                      <span className="rounded border border-amber/20 bg-amber/[0.07] px-1 py-px text-[8.5px] font-medium uppercase tracking-wider text-amber/80">
                        offline
                      </span>
                    ) : null}
                  </div>
                  {message.role === 'user' ? (
                    <div className="rounded-2xl rounded-tr-md border border-accent/20 bg-accent/[0.1] px-3.5 py-2.5 text-[13px] leading-relaxed text-[#e3ecff]">
                      <div className="whitespace-pre-wrap">{message.content}</div>
                    </div>
                  ) : (
                    <div className="group relative">
                      {message.thinking ? (
                        <details
                          className="group/think mb-2 text-[11px]"
                          open={streaming && !message.content}
                        >
                          <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 text-faint transition-colors hover:text-soft [&::-webkit-details-marker]:hidden">
                            <Brain
                              className={cn(
                                'h-3 w-3 shrink-0 text-violet',
                                streaming && !message.content && 'animate-pulse',
                              )}
                            />
                            {streaming && !message.content ? 'Thinking…' : 'Show thinking'}
                          </summary>
                          <div className="mb-3 mt-2 max-h-56 overflow-y-auto whitespace-pre-wrap rounded-md border border-violet/20 bg-violet/[0.06] px-3 py-2 text-[11px] leading-relaxed text-[#c9bbf8]">
                            {message.thinking}
                          </div>
                        </details>
                      ) : null}
                      {message.activity?.length && !message.content ? (
                        <div className="mb-3 flex items-center gap-2 rounded-lg border border-line/80 bg-[#0b121c] px-3 py-2 text-[10.5px] text-soft">
                          {streaming && message.id === messages[messages.length - 1]?.id
                            ? <Spinner size={12} className="shrink-0 text-[#91a9cc]" />
                            : <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-mint" />}
                          <span className="min-w-0 truncate">{message.activity.at(-1)}</span>
                          <span className="ml-auto shrink-0 text-[9px] text-faint">read-only checks</span>
                        </div>
                      ) : null}
                      {message.activity?.length && message.content ? (
                        <details className="group/activity mb-2 text-[10.5px]">
                          <summary className="mb-2 inline-flex cursor-pointer list-none items-center gap-1.5 text-faint transition-colors hover:text-soft [&::-webkit-details-marker]:hidden">
                            <span className="h-1.5 w-1.5 rounded-full bg-mint" />
                            Show work ({message.activity.length})
                          </summary>
                          <ul className="mb-3 space-y-1 border-l border-line-bright pl-3 leading-relaxed text-muted">
                            {message.activity.map((activity, index) => <li key={`${activity}-${index}`}>{activity}</li>)}
                          </ul>
                        </details>
                      ) : null}
                      {message.content ? (
                        <div className={cn(streaming && message.id === messages[messages.length - 1]?.id && 'stream-cursor')}>
                          <Markdown content={message.content} />
                        </div>
                      ) : message.activity?.length ? null : (
                        <div className="flex h-8 items-center"><TypingDots /></div>
                      )}
                      {message.error ? (
                        <div className="mt-2 rounded-lg border border-danger/20 bg-danger/[0.06] px-2.5 py-1.5 text-[10.5px] text-[#f2abb7]">
                          {message.error}
                        </div>
                      ) : null}
                      {message.content && !(streaming && message.id === messages[messages.length - 1]?.id) ? (
                        <div className="mt-2 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                          <CopyButton
                            text={message.content}
                            label="Copy"
                            size="sm"
                            variant="ghost"
                            className="h-6 px-1.5 text-[10px] text-faint"
                          />
                        </div>
                      ) : null}
                      {message.role === 'assistant' && message.offline && messages[messageIndex - 1]?.role === 'user' ? (
                        <button
                          type="button"
                          onClick={() => void retryOffline(messages[messageIndex - 1].content, message.id)}
                          disabled={streaming}
                          className="mt-2 inline-flex items-center gap-1.5 rounded-md border border-line-bright bg-white/[0.025] px-2.5 py-1.5 text-[10.5px] font-medium text-soft transition-colors hover:bg-white/[0.06] hover:text-ink disabled:opacity-50"
                        >
                          <RefreshCw className="h-3 w-3" />
                          Retry with the model
                        </button>
                      ) : null}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className={cn('shrink-0', compact ? 'px-3 pb-3' : 'px-4 pb-4 sm:px-8 sm:pb-5')}>
        <div className={cn('mx-auto', compact ? '' : 'max-w-[780px]')}>
          <div className="rounded-2xl border border-line-bright bg-[#0a111c]/95 p-2 shadow-[0_20px_60px_-30px_rgba(0,0,0,0.9)] transition-colors focus-within:border-accent/40">
            <textarea
              ref={textareaRef}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={onKeyDown}
              rows={1}
              placeholder={
                placeholder ??
                (mode === 'cluster'
                  ? `Ask about ${session?.name ?? 'your cluster'}…`
                  : mode === 'yaml'
                    ? 'Ask about this manifest…'
                    : 'Ask Kubernetes anything…')
              }
              className="max-h-[168px] min-h-[38px] w-full resize-none bg-transparent px-2.5 py-2 text-[13px] leading-relaxed text-ink outline-none placeholder:text-faint"
            />
            <div className="flex items-center justify-between gap-2 px-1 pt-0.5">
              <div className="flex min-w-0 items-center gap-1.5">
                <span
                  className={cn(
                    'inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md border px-1.5 text-[9.5px] font-medium',
                    contextTone,
                  )}
                >
                  <span className="h-1 w-1 rounded-full bg-current" />
                  {contextLabel}
                  {mode === 'cluster' && session ? (
                    <span className="hidden max-w-[100px] truncate text-current/60 sm:inline">{session.name}</span>
                  ) : null}
                </span>
                {offline ? (
                  health?.groq?.configured ? (
                    <button
                      type="button"
                      onClick={() => {
                        const next = `groq:${health.groq?.model}`
                        setModelChoice(next)
                        localStorage.setItem('kubeassist.chat-model', next)
                        setOffline(false)
                      }}
                      className="inline-flex text-[9.5px] text-amber/80 underline decoration-amber/30 underline-offset-2 hover:text-amber"
                      title="Use the configured Groq model for the next reply"
                    >
                      Local fallback · switch to Groq
                    </button>
                  ) : (
                    <span className="hidden text-[9.5px] text-amber/70 sm:inline">HF Space unavailable · local analysis</span>
                  )
                ) : health?.groq?.configured ? (
                  <span className="hidden text-[9.5px] text-faint lg:inline">
                    {model || `Groq · ${health.groq?.model}`}
                  </span>
                ) : health?.hf.ok ? (
                  <span className="hidden text-[9.5px] text-faint lg:inline">
                    {model || health.hf.model}
                  </span>
                ) : null}
              </div>
              <div className="flex items-center gap-1.5">
                <select
                  aria-label="Chat model"
                  value={modelChoice}
                  onChange={(event) => {
                    setModelChoice(event.target.value)
                    localStorage.setItem('kubeassist.chat-model', event.target.value)
                  }}
                  disabled={streaming}
                  className="max-w-[190px] rounded-md border border-line/70 bg-panel px-2 py-1 text-[10px] text-soft outline-none focus:border-accent/50"
                >
                  {health?.groq?.configured ? (health.groq.models ?? [health.groq.model]).map((name) => (
                    <option key={name} value={`groq:${name}`}>Groq · {name}</option>
                  )) : null}
                  {(health?.hf.models ?? []).map((name) => <option key={name} value={`hf:${name}`}>HF Space · {name}</option>)}
                </select>
                {!compact ? (
                  <span className="hidden items-center gap-1 pr-1 text-[9px] text-[#475871] sm:flex">
                    <CornerDownLeft className="h-2.5 w-2.5" /> send
                  </span>
                ) : null}
                {streaming ? (
                  <button
                    type="button"
                    onClick={stop}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-danger/25 bg-danger/10 text-danger transition-colors hover:bg-danger/15"
                    title="Stop generating"
                  >
                    <CircleStop className="h-3.5 w-3.5" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void send()}
                    disabled={!input.trim()}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#5f8fff]/40 bg-gradient-to-b from-[#6293ff] to-[#3e6ff0] text-white shadow-[0_8px_24px_-12px_rgba(62,112,246,0.9)] transition-all hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-30"
                    title="Send message"
                  >
                    {streaming ? <Spinner size={14} className="text-white" /> : <ArrowUp className="h-4 w-4" />}
                  </button>
                )}
              </div>
            </div>
          </div>
          {!compact ? (
            <div className="mt-2 flex items-center justify-center gap-2 text-[9px] text-[#475871]">
              <Sparkles className="h-2.5 w-2.5" />
              KubeAssist can make mistakes. Verify commands before running them in production.
              {metaContext === 'manifest' ? <span className="hidden sm:inline">· manifest attached</span> : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
