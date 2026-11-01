import { Link, useLocation } from 'react-router-dom'
import {
  AlertTriangle,
  ChevronRight,
  FileCode2,
  Menu,
  Network,
  PlugZap,
  ShieldAlert,
  Sparkles,
} from 'lucide-react'
import { useWorkspace } from '../../context/WorkspaceContext'
import { cn } from '../../lib/utils'

const pageMeta = {
  '/assistant': {
    title: 'Troubleshoot Assistant',
    subtitle: 'Troubleshoot workloads with live cluster context.',
    icon: Sparkles,
    eyebrow: 'Copilot',
  },
  '/connect': {
    title: 'Connect Cluster',
    subtitle: 'Connect with a kubeconfig or scoped API token.',
    icon: PlugZap,
    eyebrow: 'Access',
  },
  '/infrastructure': {
    title: 'Infrastructure Explorer',
    subtitle: 'Explore workloads, services, and traffic paths.',
    icon: Network,
    eyebrow: 'Topology',
  },
  '/yaml': {
    title: 'YAML Lab',
    subtitle: 'Every manifest in the cluster — inspect, chat, and scan.',
    icon: FileCode2,
    eyebrow: 'Manifests',
  },
  '/security': {
    title: 'Security Posture',
    subtitle: 'Review deterministic configuration findings.',
    icon: ShieldAlert,
    eyebrow: 'Security',
  },
} as const

export function Topbar({ onMenu }: { onMenu: () => void }) {
  const location = useLocation()
  const { session, health, backendOnline } = useWorkspace()
  const meta = pageMeta[location.pathname as keyof typeof pageMeta] ?? pageMeta['/assistant']
  const Icon = meta.icon

  return (
    <header className="sticky top-0 z-20 flex h-[68px] items-center gap-3 border-b border-line/80 bg-[#0b1119]/95 px-4 sm:px-7">
      <button
        type="button"
        onClick={onMenu}
        className="focus-ring flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line bg-white/[0.02] text-muted hover:text-ink lg:hidden"
        aria-label="Open navigation"
      >
        <Menu className="h-4 w-4" />
      </button>

      <div className="flex min-w-0 flex-1 items-center gap-3">
        <div className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-[#141e2a] sm:flex">
          <Icon className="h-4 w-4 text-[#9dbdff]" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[10px] font-medium text-muted">
            KubeAssist <ChevronRight className="h-2.5 w-2.5" /> {meta.eyebrow}
          </div>
          <div className="flex items-baseline gap-2">
            <h1 className="truncate text-[16px] font-semibold tracking-[-0.02em] text-ink">{meta.title}</h1>
          </div>
          <p className="hidden truncate text-[11.5px] text-muted md:block">{meta.subtitle}</p>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {backendOnline === false ? (
          <span
            className="hidden items-center gap-1.5 rounded-lg border border-danger/25 bg-danger/10 px-2.5 py-1.5 text-[10.5px] font-medium text-danger sm:flex"
            title="Start the API with: python -m uvicorn backend.main:app --port 8000"
          >
            <AlertTriangle className="h-3 w-3" />
            API offline
          </span>
        ) : null}

        <Link
          to="/connect"
          title={session ? `${session.provider} ${session.version} · ${session.server}` : 'Connect a cluster'}
          className={cn(
            'focus-ring hidden h-8 items-center gap-2 rounded-lg border px-2.5 transition-colors sm:flex',
            session
              ? 'border-mint/15 bg-mint/[0.055] text-[#a9e9cd] hover:border-mint/30'
              : 'border-line bg-white/[0.02] text-muted hover:border-line-bright hover:text-soft',
          )}
        >
          <span
            className={cn(
              'h-1.5 w-1.5 rounded-full',
              session ? 'bg-mint shadow-[0_0_7px_rgba(61,220,151,0.7)]' : 'border border-muted bg-transparent',
            )}
          />
          <span className="max-w-[132px] truncate text-[10.5px] font-medium">
            {session ? session.name : 'No cluster'}
          </span>
          {session ? <span className="mono hidden text-[9px] text-mint/50 xl:inline">{session.version}</span> : null}
        </Link>

        <span
          className={cn(
            'hidden h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[10.5px] font-medium md:flex',
            health?.groq?.configured || health?.hf.ok
              ? 'border-accent/15 bg-accent/[0.055] text-[#a8c0ef]'
              : 'border-amber/15 bg-amber/[0.055] text-amber/90',
          )}
          title={health?.groq?.configured ? `Groq model: ${health.groq.model}` : health?.hf.ok ? `HF Space model: ${health.hf.model}` : health?.hf.error || 'No AI provider is available'}
        >
          <Sparkles className="h-3 w-3" />
          {health?.groq?.configured || health?.hf.ok ? 'AI ready' : 'AI offline'}
        </span>
      </div>
    </header>
  )
}
