import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Activity,
  ArrowUpRight,
  FileCode2,
  GraduationCap,
  LifeBuoy,
  LockKeyhole,
  Plus,
  ShieldCheck,
} from 'lucide-react'
import { ChatPanel, type ChatSuggestion } from '../components/ChatPanel'
import { Badge, Button, ErrorNotice } from '../components/ui'
import { useWorkspace } from '../context/WorkspaceContext'
import { cn } from '../lib/utils'

function WelcomeOrb() {
  return (
    <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-xl border border-[#3b526f] bg-[#17283c]">
        <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none">
          <path d="M16 3.2 27.2 9.6v12.8L16 28.8 4.8 22.4V9.6L16 3.2Z" stroke="#B7CDFF" strokeWidth="1.5" />
          <path d="M16 9.7 21.6 13v6.2L16 22.5 10.4 19.2V13L16 9.7Z" fill="#84AAFF" fillOpacity=".95" />
          <circle cx="16" cy="16" r="1.7" fill="#0A1424" />
        </svg>
    </div>
  )
}

export function AssistantPage() {
  const { session, snapshot, health, backendOnline, bootstrapped } = useWorkspace()
  const [mode, setMode] = useState<'general' | 'cluster'>('general')
  const [chatKey, setChatKey] = useState(0)

  useEffect(() => {
    if (session) {
      setMode('cluster')
    } else {
      setMode('general')
    }
  }, [session])

  const clusterSuggestions: ChatSuggestion[] = [
    {
      icon: Activity,
      title: 'Find what needs attention',
      prompt:
        'What is unhealthy in this cluster right now? Look at workload readiness and warning events, then tell me what to check first.',
      description: 'Triage degraded workloads and events',
    },
    {
      icon: ShieldCheck,
      title: 'Audit my security posture',
      prompt:
        'Review this cluster security posture. Which misconfigurations should I fix first, and why? Be specific about workloads.',
      description: 'Prioritize real exposure and blast radius',
    },
    {
      icon: FileCode2,
      title: 'Draft a NetworkPolicy',
      prompt:
        'Draft a default-deny NetworkPolicy for the shop namespace, then allow ingress from the platform namespace and DNS egress. Explain each rule.',
      description: 'Generate a manifest for this cluster',
    },
    {
      icon: LifeBuoy,
      title: 'Debug a failing pod',
      prompt:
        'One of the cart-api pods is not ready. Walk me through a safe triage sequence using kubectl, starting with the least invasive checks.',
      description: 'A practical, step-by-step runbook',
    },
  ]

  const generalSuggestions: ChatSuggestion[] = [
    {
      icon: LifeBuoy,
      title: 'Troubleshoot a crashloop',
      prompt:
        'A pod is in CrashLoopBackOff. Walk me through a systematic triage process using kubectl, including what each command tells me.',
      description: 'From symptoms to root cause',
    },
    {
      icon: ShieldCheck,
      title: 'Harden a workload',
      prompt:
        'Show me a production-grade Pod securityContext for a stateless Node.js API, and explain each field.',
      description: 'Security context, capabilities, seccomp',
    },
    {
      icon: GraduationCap,
      title: 'Understand the architecture',
      prompt:
        'Explain how traffic flows from an Ingress to a Service and then to Pods. What actually selects the backend Pods?',
      description: 'Ingress → Service → endpoints',
    },
    {
      icon: FileCode2,
      title: 'Write better YAML',
      prompt:
        'Write a production-ready Deployment for a web API with probes, resources, security context, and a PodDisruptionBudget. Explain the choices.',
      description: 'A practical production baseline',
    },
  ]

  const suggestions = mode === 'cluster' ? clusterSuggestions : generalSuggestions

  return (
      <div className="flex h-[calc(100vh-68px)] flex-col">
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line/60 px-4 py-2.5 sm:px-8">
        <div className="flex min-w-0 items-center gap-2">
          {session ? (
            <div className="inline-flex items-center gap-0.5 rounded-lg border border-line bg-black/15 p-0.5">
              <button
                type="button"
                onClick={() => setMode('general')}
                className={cn(
                  'focus-ring h-7 rounded-md px-2.5 text-[10.5px] font-medium transition-colors',
                  mode === 'general' ? 'bg-elevated text-ink' : 'text-muted hover:text-soft',
                )}
              >
                General
              </button>
              <button
                type="button"
                onClick={() => setMode('cluster')}
                className={cn(
                  'focus-ring flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[10.5px] font-medium transition-colors',
                  mode === 'cluster' ? 'bg-elevated text-ink' : 'text-muted hover:text-soft',
                )}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-mint" />
                Cluster context
              </button>
            </div>
          ) : (
            <Badge tone="blue" dot>
              General Kubernetes
            </Badge>
          )}
          {mode === 'cluster' && snapshot ? (
            <span className="hidden items-center gap-1.5 text-[10px] text-faint sm:flex">
              <span className="h-1 w-1 rounded-full bg-mint" />
              {snapshot.cluster.name} · {snapshot.stats.pods} pods
            </span>
          ) : null}
          {mode === 'general' && !session && bootstrapped ? (
            <Link
              to="/connect"
              className="hidden items-center gap-1 text-[10px] font-medium text-[#8fb5ff] hover:text-[#b3ccff] sm:flex"
            >
              Connect a cluster for live answers <ArrowUpRight className="h-2.5 w-2.5" />
            </Link>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <span className="hidden items-center gap-1.5 text-[10px] text-faint md:flex">
            <span
              className={cn(
                'h-1.5 w-1.5 rounded-full',
                health?.groq?.configured || health?.hf.ok ? 'bg-mint' : 'bg-amber',
              )}
            />
            {health?.groq?.configured ? `Groq · ${health.groq.model}` : health?.hf.ok ? `HF Space · ${health.hf.model}` : 'Local fallback'}
          </span>
          <Button
            variant="secondary"
            size="sm"
            icon={Plus}
            onClick={() => setChatKey((key) => key + 1)}
          >
            New chat
          </Button>
        </div>
      </div>

      {backendOnline === false ? (
        <div className="px-4 pt-3 sm:px-8">
          <ErrorNotice
            className="mx-auto max-w-[860px]"
            message="The KubeAssist API is offline. Start it with `python -m uvicorn backend.main:app --port 8000` from the repository root."
            onRetry={() => window.location.reload()}
          />
        </div>
      ) : null}

      <ChatPanel
        key={chatKey}
        mode={mode}
        className="min-h-0 flex-1"
        emptyState={(send) => (
          <div className="mx-auto flex min-h-full w-full max-w-[900px] flex-col items-center justify-center px-1 py-8 text-center">
            <WelcomeOrb />
            <div className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white/[0.025] px-2.5 py-1 text-[9.5px] font-medium uppercase tracking-[0.13em] text-muted">
              <LockKeyhole className="h-2.5 w-2.5 text-mint" />
              Local-first · nothing leaves your machine
            </div>
            <h2 className="mt-2 max-w-[680px] text-[28px] font-semibold leading-[1.15] tracking-[-0.035em] text-ink sm:text-[34px]">
              OpenShift troubleshooting, <span className="text-[#a9c3e6]">grounded in live data.</span>
            </h2>
            <p className="mt-3 max-w-[560px] text-[13px] leading-[1.7] text-muted">
              {mode === 'cluster' && session
                ? `Ask about workloads, traffic, manifests, or security. Answers are grounded in the current snapshot of ${session.name}.`
                : 'A Kubernetes copilot for troubleshooting, manifests, architecture, and security. Connect a cluster to ground every answer in live infrastructure.'}
            </p>

            {mode === 'cluster' && snapshot ? (
              <div className="mt-5 flex flex-wrap items-center justify-center gap-1.5">
                <Badge tone="mint" dot>
                  {snapshot.cluster.name}
                </Badge>
                <Badge tone="neutral">{snapshot.stats.nodes} nodes</Badge>
                <Badge tone="neutral">{snapshot.stats.pods} pods</Badge>
                <Badge tone={snapshot.stats.health_score !== null && snapshot.stats.health_score >= 80 ? 'mint' : 'amber'}>
                  {snapshot.stats.health_score === null ? 'Health unavailable' : `${snapshot.stats.health_score}% health`}
                </Badge>
                <Badge tone="neutral">{snapshot.stats.workloads} workloads</Badge>
              </div>
            ) : null}

            <div className="mt-8 grid w-full gap-2.5 text-left sm:grid-cols-2">
              {suggestions.map((suggestion, index) => {
                const Icon = suggestion.icon
                return (
                  <button
                    key={suggestion.title}
                    type="button"
                    onClick={() => void send(suggestion.prompt)}
                    style={{ animationDelay: `${60 + index * 55}ms` }}
                    className="group panel panel-interactive animate-fade-up relative flex items-start gap-3 p-4 text-left"
                  >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line bg-[#172230] text-[#9bb5d7] transition-colors group-hover:border-line-bright group-hover:bg-[#1b2939]">
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 text-[12px] font-medium text-soft group-hover:text-ink">
                        {suggestion.title}
                        <ArrowUpRight className="h-3 w-3 text-faint opacity-0 transition-opacity group-hover:opacity-100" />
                      </span>
                      <span className="mt-1 block text-[10.5px] leading-relaxed text-faint">
                        {suggestion.description}
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>

            <div className="mt-7 flex items-center gap-3 text-[9.5px] text-[#475871]">
              <span className="h-px w-10 bg-line" />
              Or ask anything below
              <span className="h-px w-10 bg-line" />
            </div>
          </div>
        )}
      />
    </div>
  )
}
