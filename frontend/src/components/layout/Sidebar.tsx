import { NavLink, useNavigate } from 'react-router-dom'
import {
  ArrowUpRight,
  Bot,
  FileCode2,
  Network,
  PlugZap,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react'
import { useWorkspace } from '../../context/WorkspaceContext'
import { cn } from '../../lib/utils'

const navigation = [
  {
    to: '/assistant',
    label: 'Assistant',
    icon: Sparkles,
    description: 'Chat with Kubernetes',
  },
  {
    to: '/connect',
    label: 'Connect Cluster',
    icon: PlugZap,
    description: 'kubeconfig or API token',
  },
  {
    to: '/infrastructure',
    label: 'Infrastructure',
    icon: Network,
    description: 'Topology and health',
  },
  {
    to: '/yaml',
    label: 'YAML Lab',
    icon: FileCode2,
    description: 'Manifests and analysis',
  },
  {
    to: '/security',
    label: 'Security',
    icon: ShieldAlert,
    description: 'Vulnerability scanning',
  },
]

export function BrandMark({ size = 'md' }: { size?: 'sm' | 'md' }) {
  return (
    <div
      className={cn(
        'relative flex shrink-0 items-center justify-center rounded-lg border border-[#456795] bg-[#203858]',
        size === 'md' ? 'h-9 w-9' : 'h-8 w-8',
      )}
    >
      <svg viewBox="0 0 32 32" className={size === 'md' ? 'h-[19px] w-[19px]' : 'h-4 w-4'} fill="none">
        <path d="M16 3.2 27.2 9.6v12.8L16 28.8 4.8 22.4V9.6L16 3.2Z" stroke="#A9C4FF" strokeWidth="1.7" />
        <path d="M16 9.7 21.6 13v6.2L16 22.5 10.4 19.2V13L16 9.7Z" fill="#7FA6FF" fillOpacity=".92" />
        <circle cx="16" cy="16" r="1.75" fill="#0A1424" />
      </svg>
      <div className="absolute inset-0 rounded-xl bg-accent/10 blur-xl" />
    </div>
  )
}

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const { session, snapshot, scan, health, backendOnline, disconnect } = useWorkspace()
  const navigate = useNavigate()

  const findings = scan
    ? scan.summary.critical + scan.summary.high
    : 0

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-[68px] shrink-0 items-center gap-3 border-b border-line/70 px-5">
        <BrandMark />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-[14.5px] font-semibold tracking-[-0.025em] text-ink">KubeAssist</span>
            <span className="rounded border border-accent/20 bg-accent/10 px-1 py-px text-[8px] font-semibold tracking-[0.12em] text-[#9dbdff]">
              BETA
            </span>
          </div>
          <div className="mt-0.5 text-[10px] text-muted">
            Cluster operations
          </div>
        </div>
        {onNavigate ? (
          <button
            type="button"
            onClick={onNavigate}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-white/5 hover:text-ink lg:hidden"
            aria-label="Close navigation"
          >
            <X className="h-4 w-4" />
          </button>
        ) : null}
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-5">
        <div className="mb-2 px-2.5 text-[9px] font-semibold uppercase tracking-[0.18em] text-faint">
          Workspace
        </div>
        <nav className="space-y-1">
          {navigation.map((item) => {
            const Icon = item.icon
            const badge =
              item.to === '/yaml' && snapshot
                ? String(snapshot.resources.length)
                : item.to === '/security' && findings > 0
                  ? String(findings)
                  : item.to === '/infrastructure' && snapshot && snapshot.unhealthy.length > 0
                    ? String(snapshot.unhealthy.length)
                    : null
            const badgeTone =
              item.to === '/security'
                ? 'border-danger/20 bg-danger/10 text-danger'
                : item.to === '/infrastructure'
                  ? 'border-amber/20 bg-amber/10 text-amber'
                  : 'border-white/10 bg-white/[0.04] text-faint'
            return (
              <NavLink
                key={item.to}
                to={item.to}
                onClick={onNavigate}
                title={item.description}
                className={({ isActive }) =>
                  cn(
                    'group relative flex items-center gap-3 rounded-lg px-2.5 py-2.5 text-[13px] font-medium transition-all duration-150',
                    isActive
                      ? 'bg-[#1a2b40] text-[#e8f0fb] shadow-[inset_2px_0_0_#80a9e8]'
                      : 'text-muted hover:bg-white/[0.035] hover:text-soft',
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    <span
                      className={cn(
                        'hidden',
                      )}
                    />
                    <Icon
                      className={cn(
                        'h-[15px] w-[15px] shrink-0 transition-colors',
                        isActive ? 'text-[#8fb5ff]' : 'text-faint group-hover:text-muted',
                      )}
                    />
                    <span className="flex-1">{item.label}</span>
                    {badge ? (
                      <span className={cn('rounded-md border px-1.5 py-px text-[9.5px] font-semibold', badgeTone)}>
                        {badge}
                      </span>
                    ) : null}
                  </>
                )}
              </NavLink>
            )
          })}
        </nav>

        <div className="mx-2.5 my-5 h-px bg-line/70" />

        <div className="px-2.5">
          <div className="mb-2.5 flex items-center justify-between">
            <span className="text-[9px] font-semibold uppercase tracking-[0.18em] text-faint">Live context</span>
            {session ? <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-mint" /> : null}
          </div>
          {session ? (
            <div className="rounded-xl border border-line bg-black/15 p-3">
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-md border border-mint/20 bg-mint/10">
                  <Network className="h-3 w-3 text-mint" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[11.5px] font-medium text-ink">{session.name}</div>
                  <div className="truncate text-[9.5px] text-faint">
                    {session.provider || 'Kubernetes'} {session.version}
                  </div>
                </div>
              </div>
              <div className="mt-2.5 flex items-center justify-between border-t border-line/70 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    navigate('/connect')
                    onNavigate?.()
                  }}
                  className="text-[10px] font-medium text-muted hover:text-soft"
                >
                  Manage connection
                </button>
                <button
                  type="button"
                  onClick={() => void disconnect()}
                  className="text-[10px] font-medium text-faint hover:text-danger"
                >
                  Disconnect
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                navigate('/connect')
                onNavigate?.()
              }}
              className="group w-full rounded-xl border border-dashed border-line-bright bg-white/[0.015] p-3 text-left transition-colors hover:border-accent/35 hover:bg-accent/[0.04]"
            >
              <div className="flex items-center gap-2 text-[11.5px] font-medium text-soft">
                <PlugZap className="h-3.5 w-3.5 text-faint group-hover:text-accent" />
                Connect a cluster
                <ArrowUpRight className="ml-auto h-3 w-3 text-faint" />
              </div>
              <div className="mt-1 text-[10px] leading-relaxed text-faint">
                Kubeconfig or API token. Nothing leaves this machine.
              </div>
            </button>
          )}
        </div>
      </div>

      <div className="shrink-0 border-t border-line/70 px-4 py-3.5">
        <div className="flex items-center gap-2">
          <Bot className="h-3.5 w-3.5 shrink-0 text-faint" />
          <span
            className={cn(
              'h-1.5 w-1.5 shrink-0 rounded-full',
              backendOnline === false
                ? 'bg-danger'
                : health?.hf.ok
                  ? 'bg-mint shadow-[0_0_8px_rgba(61,220,151,0.55)]'
                  : 'bg-amber',
            )}
          />
          <span className="min-w-0 flex-1 truncate text-[10px] text-faint" title={health?.hf.error}>
            {backendOnline === false
              ? 'API offline'
              : health?.groq?.configured
                ? `Groq · ${health.groq?.model}`
                : health?.hf.ok
                  ? `HF Space · ${health.hf.model}`
                  : 'AI offline · deterministic mode'}
          </span>
          <span className="mono text-[9px] text-[#33445d]">v1.0</span>
        </div>
      </div>
    </div>
  )
}

export function Sidebar({
  mobileOpen,
  onClose,
}: {
  mobileOpen: boolean
  onClose: () => void
}) {
  return (
    <>
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[252px] border-r border-line/70 bg-[#070c14]/85 backdrop-blur-xl lg:block">
        <SidebarContent />
      </aside>

      <div
        className={cn(
          'fixed inset-0 z-40 bg-black/60 backdrop-blur-sm transition-opacity lg:hidden',
          mobileOpen ? 'opacity-100' : 'pointer-events-none opacity-0',
        )}
        onClick={onClose}
        aria-hidden
      />
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-50 w-[272px] transform border-r border-line bg-[#070c14] shadow-2xl transition-transform duration-300 lg:hidden',
          mobileOpen ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <SidebarContent onNavigate={onClose} />
      </aside>
    </>
  )
}
