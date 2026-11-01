import type {
  BriefResult,
  ChatStreamInput,
  ChatStreamMeta,
  ConnectPayload,
  HealthInfo,
  ManifestResponse,
  ScanResult,
  SessionInfo,
  Snapshot,
} from './types'

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ?? ''
const SESSION_KEY = 'kubeassist.session-id'

export class ApiError extends Error {
  status: number

  constructor(message: string, status = 0) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

export function getSessionId(): string {
  let id = localStorage.getItem(SESSION_KEY)
  if (!id) {
    id =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `sess-${Date.now()}-${Math.random().toString(36).slice(2)}`
    localStorage.setItem(SESSION_KEY, id)
  }
  return id
}

function headers(extra?: HeadersInit): Headers {
  const result = new Headers(extra)
  result.set('Content-Type', 'application/json')
  result.set('X-Session-ID', getSessionId())
  return result
}

async function parseError(response: Response): Promise<ApiError> {
  let message = `${response.status} ${response.statusText}`
  try {
    const data = await response.clone().json()
    if (typeof data?.detail === 'string') {
      message = data.detail
    } else if (Array.isArray(data?.detail)) {
      message = data.detail.map((item: { msg?: string }) => item.msg).filter(Boolean).join(', ')
    }
  } catch {
    try {
      const text = await response.text()
      if (text) message = text.slice(0, 400)
    } catch {
      // ignore
    }
  }
  return new ApiError(message, response.status)
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: headers(init?.headers),
    })
  } catch {
    throw new ApiError(
      'The KubeAssist API is not reachable. Start it with: python -m uvicorn backend.main:app --port 8000',
      0,
    )
  }
  if (!response.ok) throw await parseError(response)
  return (await response.json()) as T
}

export const api = {
  health: () => request<HealthInfo>('/api/health'),

  status: () =>
    request<{ connected: boolean; session?: SessionInfo }>('/api/cluster/status'),

  connect: (payload: ConnectPayload) =>
    request<{ session: SessionInfo }>('/api/cluster/connect', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  disconnect: () =>
    request<{ disconnected: boolean }>('/api/cluster/disconnect', { method: 'POST' }),

  explore: (refresh = false) =>
    request<Snapshot>(`/api/explore${refresh ? '?refresh=true' : ''}`),

  manifest: (id: string) =>
    request<ManifestResponse>(`/api/manifest?id=${encodeURIComponent(id)}`),

  scan: (resourceId?: string) =>
    request<ScanResult>('/api/scan', {
      method: 'POST',
      body: JSON.stringify(resourceId ? { resource_id: resourceId } : {}),
    }),

  infrastructureBrief: (includeSecurity = true) =>
    request<BriefResult>('/api/ai/infrastructure-brief', {
      method: 'POST',
      body: JSON.stringify({ include_security: includeSecurity }),
    }),

  securityBrief: () =>
    request<BriefResult>('/api/ai/security-brief', { method: 'POST', body: '{}' }),
}

export interface StreamHandlers {
  onMeta?: (meta: ChatStreamMeta) => void
  onToken?: (token: string) => void
  onThinking?: (thinking: string) => void
  onActivity?: (activity: string) => void
  onError?: (message: string) => void
  onDone?: () => void
}

export async function streamChat(
  input: ChatStreamInput,
  handlers: StreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  let response: Response
  try {
    response = await fetch(`${API_BASE}/api/ai/chat`, {
      method: 'POST',
      headers: headers({ Accept: 'application/x-ndjson' }),
      body: JSON.stringify({
        messages: input.messages,
        mode: input.mode,
        resource_id: input.resourceId,
        provider: input.provider,
        model: input.model,
      }),
      signal,
    })
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') return
    throw new ApiError(
      'The KubeAssist API is not reachable. Start it with: python -m uvicorn backend.main:app --port 8000',
      0,
    )
  }

  if (!response.ok) throw await parseError(response)
  if (!response.body) {
    handlers.onError?.('The server returned an empty response stream.')
    handlers.onDone?.()
    return
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  const handleLine = (line: string) => {
    if (!line.trim()) return
    try {
      const event = JSON.parse(line) as {
        type: string
        content?: string
        message?: string
        model?: string
        offline?: boolean
        mode?: string
        context?: string
        activity?: string
      }
      if (event.type === 'meta') {
        handlers.onMeta?.({
          model: event.model,
          offline: event.offline,
          mode: event.mode,
          context: event.context,
        })
      } else if (event.type === 'token' && event.content) {
        handlers.onToken?.(event.content)
      } else if (event.type === 'thinking' && event.content) {
        handlers.onThinking?.(event.content)
      } else if (event.type === 'activity' && event.content) {
        handlers.onActivity?.(event.content)
      } else if (event.type === 'error') {
        handlers.onError?.(event.message || 'The model stream was interrupted.')
      } else if (event.type === 'done') {
        handlers.onDone?.()
      }
    } catch {
      // Ignore malformed keep-alive lines.
    }
  }

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) handleLine(line)
    }
    if (buffer) handleLine(buffer)
    handlers.onDone?.()
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') return
    throw error
  } finally {
    reader.releaseLock()
  }
}

export function downloadText(filename: string, content: string, mime = 'text/yaml') {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}
