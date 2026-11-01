import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowUpRight,
  ChevronDown,
  Download,
  ExternalLink,
  FileCode2,
  Gauge,
  Layers,
  PlugZap,
  RefreshCw,
  ScanLine,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Target,
  TriangleAlert,
} from 'lucide-react'
import { toast } from 'sonner'
import { useWorkspace } from '../context/WorkspaceContext'
import { api, downloadText } from '../lib/api'
import type { BriefResult, Finding, Severity } from '../lib/types'
import { cn, riskColor, SEVERITY, slugify, timeAgo } from '../lib/utils'
import {
  Badge,
  Button,
  EmptyState,
  ErrorNotice,
  Panel,
  ProgressBar,
  ScoreRing,
  SeverityBadge,
  Spinner,
  inputClass,
  selectClass,
} from '../components/ui'
import { KindTile } from '../components/KindIcon'
import { Markdown } from '../components/Markdown'

const SEVERITY_ORDER: Severity[] = ['critical', 'high', 'medium', 'low', 'info']
const SEVERITY_CARDS: Severity[] = ['critical', 'high', 'medium', 'low']
const SEVERITY_HEX: Record<Severity, string> = {
  critical: '#fb7185',
  high: '#fb923c',
  medium: '#fbbf24',
  low: '#38bdf8',
  info: '#7c8ca4',
}
const PAGE_SIZE = 40

const CHECK_CATEGORIES = [
  {
    title: 'Pod security',
    detail: 'Privileged mode, host namespaces, capabilities, root users, and writable filesystems.',
  },
  {
    title: 'Host access',
    detail: 'HostPath mounts, host networking, host ports, and unsafe volume sources.',
  },
  {
    title: 'RBAC & identity',
    detail: 'Wildcard permissions, cluster-admin bindings, token automounting, and default accounts.',
  },
  {
    title: 'Supply chain',
    detail: 'Floating image tags, unpinned digests, and images pulled without policy controls.',
  },
  {
    title: 'Reliability',
    detail: 'Missing limits, requests, probes, replica redundancy, and disruption budgets.',
  },
  {
    title: 'Exposure',
    detail: 'Public ingress, unrestricted services, secret handling, and missing NetworkPolicies.',
  },
]

function NotConnected() {
  const { connect, connecting } = useWorkspace()
  const [demoLoading, setDemoLoading] = useState(false)

  const launchDemo = async () => {
    setDemoLoading(true)
    try {
      await connect({ mode: 'demo' })
    } catch (error) {
      toast.error('Could not start demo', {
        description: error instanceof Error ? error.message : 'Unknown error',
      })
    } finally {
      setDemoLoading(false)
    }
  }

  return (
    <div className="mx-auto max-w-[1280px] px-4 py-10 sm:px-6">
      <Panel className="overflow-hidden">
        <EmptyState
          icon={ShieldCheck}
          title="Connect a cluster to scan its security posture"
          description="KubeAssist runs deterministic hardening checks across every collected manifest, then uses AI to explain and prioritize the findings. No cluster handy? The Northstar demo includes realistic misconfigurations."
          action={
            <>
              <Link
                to="/connect"
                className="focus-ring inline-flex h-10 items-center gap-2 rounded-xl border border-[#5f8fff]/50 bg-gradient-to-b from-[#6595ff] to-[#3e6ff0] px-4 text-[12.5px] font-medium text-white shadow-[0_12px_34px_-16px_rgba(62,112,246,0.95)] hover:brightness-110"
              >
                <PlugZap className="h-3.5 w-3.5" />
                Connect a cluster
              </Link>
              <Button
                variant="secondary"
                icon={Sparkles}
                loading={demoLoading || connecting}
                disabled={demoLoading || connecting}
                onClick={() => void launchDemo()}
              >
                Explore demo cluster
              </Button>
            </>
          }
          secondary={
            <span className="text-[10px] text-faint">
              Read-only access · Secret values redacted · Nothing leaves this machine
            </span>
          }
        />
      </Panel>
    </div>
  )
}

function LoadingState() {
  return (
    <div className="mx-auto max-w-[1400px] space-y-3 px-4 py-6 sm:px-6">
      <div className="skeleton h-7 w-64 rounded" />
      <div className="grid gap-3 lg:grid-cols-[360px_minmax(0,1fr)]">
        <div className="skeleton h-[228px] rounded-2xl" />
        <div className="grid gap-3 sm:grid-cols-2">
          {[0, 1, 2, 3].map((key) => (
            <div key={key} className="skeleton h-[108px] rounded-2xl" />
          ))}
        </div>
      </div>
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="skeleton h-[520px] rounded-2xl" />
        <div className="skeleton h-[520px] rounded-2xl" />
      </div>
    </div>
  )
}

function SeverityCard({
  severity,
  count,
  total,
  active,
  onClick,
}: {
  severity: Severity
  count: number
  total: number
  active: boolean
  onClick: () => void
}) {
  const style = SEVERITY[severity]
  const share = total > 0 ? Math.round((count / total) * 100) : 0

  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'panel group relative overflow-hidden p-3.5 text-left transition-all duration-150',
        active
          ? 'border-line-bright bg-white/[0.045] shadow-[0_0_0_1px_rgba(255,255,255,0.035)_inset]'
          : 'hover:-translate-y-px hover:border-line-bright hover:bg-white/[0.025]',
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className={cn('flex items-center gap-1.5 text-[9px] font-semibold uppercase tracking-[0.14em]', style.text)}>
          <span className={cn('h-1.5 w-1.5 rounded-full', style.dot)} />
          {style.label}
        </span>
        {active ? (
          <span className="text-[8.5px] font-medium uppercase tracking-[0.1em] text-faint">filtered</span>
        ) : null}
      </div>
      <div className="mt-1.5 flex items-baseline gap-1.5">
        <span className="mono text-[25px] font-medium leading-none tracking-[-0.03em] text-ink">{count}</span>
        <span className="text-[9.5px] text-faint">{count === 1 ? 'finding' : 'findings'}</span>
      </div>
      <div className="mt-3">
        <ProgressBar
          value={share}
          color={SEVERITY_HEX[severity]}
          height={4}
          className={cn(active && 'ring-1 ring-white/[0.06]')}
        />
        <div className="mt-2 flex items-center justify-between text-[8.5px] text-faint">
          <span>{share}% of total</span>
          <span className="transition-colors group-hover:text-muted">{active ? 'Showing only' : 'Click to filter'}</span>
        </div>
      </div>
      <div
        className={cn(
          'pointer-events-none absolute -right-8 -top-8 h-20 w-20 rounded-full opacity-0 blur-2xl transition-opacity group-hover:opacity-40',
          style.dot,
        )}
      />
    </button>
  )
}

function FindingCard({ finding }: { finding: Finding }) {
  return (
    <details className="group overflow-hidden rounded-xl border border-line/70 bg-white/[0.012] transition-colors open:border-line-bright open:bg-white/[0.02]">
      <summary className="flex cursor-pointer list-none items-start gap-3 p-3">
        <span className="mt-0.5 shrink-0">
          <SeverityBadge severity={finding.severity} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-[12.5px] font-medium leading-snug text-soft group-open:text-ink">
              {finding.title}
            </span>
            <span className="rounded border border-line/80 bg-white/[0.03] px-1.5 py-px text-[8.5px] font-medium text-muted">
              {finding.category}
            </span>
          </span>
          <span className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-[9px] text-faint">
            <span className="mono uppercase tracking-[0.06em]">{finding.resource.kind}</span>
            <span className="text-[#2d3d53]">/</span>
            <span className="mono truncate">
              {finding.resource.namespace ? `${finding.resource.namespace}/` : ''}
              {finding.resource.name}
            </span>
            <span className="text-[#2d3d53]">·</span>
            <span className="mono">{finding.rule_id}</span>
          </span>
          <span className="mono mt-1.5 block truncate rounded-md border border-white/[0.045] bg-black/20 px-2 py-1 text-[9px] text-[#8296b2]">
            {finding.evidence}
          </span>
        </span>
        <ChevronDown className="mt-1 h-3.5 w-3.5 shrink-0 text-faint transition-transform group-open:rotate-180" />
      </summary>

      <div className="border-t border-line/60 px-3.5 py-3">
        <p className="text-[11.5px] leading-relaxed text-muted">{finding.description}</p>

        <div className="mt-3 rounded-lg border border-mint/15 bg-mint/[0.045] px-3 py-2.5">
          <div className="flex items-center gap-1.5 text-[8.5px] font-semibold uppercase tracking-[0.12em] text-mint/85">
            <ShieldCheck className="h-3 w-3" />
            Remediation
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-[#a9c9bd]">{finding.remediation}</p>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {finding.references.slice(0, 2).map((reference) => (
              <a
                key={reference}
                href={reference}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-[9.5px] font-medium text-[#8fb5ff] hover:text-[#b3ccff]"
              >
                <ExternalLink className="h-2.5 w-2.5" />
                Reference
              </a>
            ))}
            <span className="mono text-[8.5px] text-faint">{finding.id}</span>
          </div>
          <Link
            to={`/yaml?resource=${encodeURIComponent(finding.resource.id)}`}
            className="focus-ring inline-flex h-7 items-center gap-1.5 rounded-lg border border-line bg-white/[0.03] px-2.5 text-[9.5px] font-medium text-muted transition-colors hover:border-line-bright hover:text-soft"
          >
            <FileCode2 className="h-3 w-3" />
            Inspect & ask AI
            <ArrowUpRight className="h-2.5 w-2.5" />
          </Link>
        </div>
      </div>
    </details>
  )
}

interface ResourceRisk {
  id: string
  kind: string
  namespace: string
  name: string
  count: number
  score: number
  highest: Severity
  counts: Record<Severity, number>
}

function buildResourceRisk(findings: Finding[]): ResourceRisk[] {
  const map = new Map<string, ResourceRisk>()
  for (const finding of findings) {
    const current = map.get(finding.resource.id) ?? {
      id: finding.resource.id,
      kind: finding.resource.kind,
      namespace: finding.resource.namespace,
      name: finding.resource.name,
      count: 0,
      score: 0,
      highest: 'info' as Severity,
      counts: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
    }
    current.count += 1
    current.counts[finding.severity] += 1
    if (SEVERITY[finding.severity].order < SEVERITY[current.highest].order) {
      current.highest = finding.severity
    }
    current.score +=
      finding.severity === 'critical'
        ? 10
        : finding.severity === 'high'
          ? 5
          : finding.severity === 'medium'
            ? 2
            : finding.severity === 'low'
              ? 1
              : 0
    map.set(finding.resource.id, current)
  }
  return Array.from(map.values()).sort(
    (a, b) =>
      b.score - a.score ||
      b.counts.critical - a.counts.critical ||
      b.count - a.count ||
      a.name.localeCompare(b.name),
  )
}

export function SecurityPage() {
  const {
    session,
    snapshot,
    scan,
    scanning,
    bootstrapped,
    loadingSnapshot,
    snapshotError,
    refreshSnapshot,
    runScan,
    backendOnline,
  } = useWorkspace()

  const [severityFilter, setSeverityFilter] = useState<Severity | 'all'>('all')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [namespaceFilter, setNamespaceFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [limit, setLimit] = useState(PAGE_SIZE)
  const [brief, setBrief] = useState<BriefResult | null>(null)
  const [briefLoading, setBriefLoading] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  useEffect(() => {
    setBrief(null)
    setSeverityFilter('all')
    setCategoryFilter('all')
    setNamespaceFilter('all')
    setSearch('')
    setLimit(PAGE_SIZE)
  }, [scan?.scanned_at])

  useEffect(() => {
    setLimit(PAGE_SIZE)
  }, [severityFilter, categoryFilter, namespaceFilter, search])

  const scanNow = async () => {
    try {
      await runScan()
    } catch {
      // The workspace context surfaces the failure as a toast.
    }
  }

  const refresh = async () => {
    setRefreshing(true)
    const result = await refreshSnapshot(true)
    setRefreshing(false)
    if (result) toast.success('Snapshot refreshed', { description: `${result.resources.length} manifests re-collected` })
  }

  const generateBrief = async () => {
    setBriefLoading(true)
    try {
      const result = await api.securityBrief()
      setBrief(result)
    } catch (error) {
      toast.error('Security briefing failed', {
        description: error instanceof Error ? error.message : 'Unknown error',
      })
    } finally {
      setBriefLoading(false)
    }
  }

  const resourceRisks = useMemo(() => buildResourceRisk(scan?.findings ?? []), [scan])
  const categories = scan?.by_category ?? []
  const namespaces = scan?.by_namespace ?? []

  const filtered = useMemo(() => {
    if (!scan) return []
    const query = search.trim().toLowerCase()
    const findings = scan.findings.filter((finding) => {
      if (severityFilter !== 'all' && finding.severity !== severityFilter) return false
      if (categoryFilter !== 'all' && finding.category !== categoryFilter) return false
      if (namespaceFilter !== 'all' && finding.resource.namespace !== namespaceFilter) return false
      if (!query) return true
      return [
        finding.title,
        finding.category,
        finding.rule_id,
        finding.description,
        finding.evidence,
        finding.resource.kind,
        finding.resource.name,
        finding.resource.namespace,
      ]
        .join(' ')
        .toLowerCase()
        .includes(query)
    })
    return findings.sort(
      (a, b) =>
        SEVERITY[a.severity].order - SEVERITY[b.severity].order ||
        a.resource.name.localeCompare(b.resource.name) ||
        a.title.localeCompare(b.title),
    )
  }, [scan, search, severityFilter, categoryFilter, namespaceFilter])

  const grouped = useMemo(() => {
    const visible = filtered.slice(0, limit)
    return SEVERITY_ORDER.map((severity) => ({
      severity,
      items: visible.filter((finding) => finding.severity === severity),
      total: filtered.filter((finding) => finding.severity === severity).length,
    })).filter((group) => group.items.length > 0)
  }, [filtered, limit])

  const activeFilters =
    severityFilter !== 'all' || categoryFilter !== 'all' || namespaceFilter !== 'all' || Boolean(search.trim())

  const clearFilters = () => {
    setSeverityFilter('all')
    setCategoryFilter('all')
    setNamespaceFilter('all')
    setSearch('')
  }

  const exportReport = () => {
    if (!scan || !snapshot) return
    downloadText(
      `kubeassist-security-${slugify(snapshot.cluster.name)}.json`,
      JSON.stringify(
        {
          cluster: snapshot.cluster.name,
          provider: snapshot.cluster.provider,
          scanned_at: scan.scanned_at,
          scope: scan.scope,
          summary: scan.summary,
          by_category: scan.by_category,
          by_kind: scan.by_kind,
          by_namespace: scan.by_namespace,
          findings: scan.findings,
        },
        null,
        2,
      ),
      'application/json',
    )
    toast.success('Security report downloaded')
  }

  if (!bootstrapped) return <LoadingState />
  if (!session) return <NotConnected />

  if (!snapshot) {
    return (
      <div className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6">
        {snapshotError ? (
          <ErrorNotice message={snapshotError} onRetry={() => void refreshSnapshot(true)} className="mb-4" />
        ) : null}
        <div className="flex h-[440px] items-center justify-center">
          <div className="flex flex-col items-center gap-2 text-[11px] text-faint">
            {loadingSnapshot ? <Spinner size={16} /> : <ShieldAlert className="h-5 w-5" />}
            {loadingSnapshot ? 'Collecting manifests for analysis…' : 'No snapshot available.'}
          </div>
        </div>
      </div>
    )
  }

  const demo = snapshot.is_demo || session.demo

  return (
    <div className="mx-auto max-w-[1460px] px-4 py-5 sm:px-6 sm:py-6">
      <div className="mb-5 flex flex-col justify-between gap-4 xl:flex-row xl:items-end">
        <div>
          <div className="mb-1.5 flex flex-wrap items-center gap-2">
            <span className="flex items-center gap-1.5 text-[9px] font-semibold uppercase tracking-[0.18em] text-danger">
              <span className="h-1.5 w-1.5 rounded-full bg-danger shadow-[0_0_8px_rgba(251,113,133,0.7)]" />
              Security posture
            </span>
            {demo ? <Badge tone="violet">Demo data</Badge> : null}
            {scan ? (
              <Badge tone={scan.summary.critical + scan.summary.high > 0 ? 'danger' : 'mint'} dot>
                {scan.summary.total} findings · {scan.summary.grade}
              </Badge>
            ) : (
              <Badge tone="amber" dot>
                Not scanned yet
              </Badge>
            )}
            {backendOnline === false ? <Badge tone="danger">API offline</Badge> : null}
          </div>
          <h2 className="text-[23px] font-semibold tracking-[-0.035em] text-ink sm:text-[26px]">
            Security posture
          </h2>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
            <span>{snapshot.cluster.name}</span>
            <span className="h-1 w-1 rounded-full bg-line-bright" />
            <span>{snapshot.resources.length} manifests collected</span>
            <span className="h-1 w-1 rounded-full bg-line-bright" />
            {scan ? <span>Scanned {timeAgo(scan.scanned_at)}</span> : <span>Deterministic hardening checks</span>}
            <span className="h-1 w-1 rounded-full bg-line-bright" />
            <span>Secrets redacted</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {scan ? (
            <Button
              variant="secondary"
              size="sm"
              icon={Download}
              onClick={exportReport}
              title="Download the full findings report as JSON"
            >
              Export
            </Button>
          ) : null}
          <Button
            variant="secondary"
            size="sm"
            icon={RefreshCw}
            loading={refreshing || loadingSnapshot}
            onClick={() => void refresh()}
            title="Re-collect the cluster inventory"
          >
            Refresh
          </Button>
          <Button
            variant="primary"
            size="sm"
            icon={scanning ? undefined : ScanLine}
            loading={scanning}
            onClick={() => void scanNow()}
          >
            {scan ? 'Rescan cluster' : `Scan ${snapshot.resources.length} manifests`}
          </Button>
        </div>
      </div>

      {!scan ? (
        <>
          <Panel className="overflow-hidden">
            <div className="grid gap-6 p-5 sm:p-6 lg:grid-cols-[minmax(0,1fr)_360px]">
              <div className="flex flex-col justify-center">
                <div className="relative mb-5 h-14 w-14">
                  <div className="absolute inset-0 rounded-2xl bg-danger/20 blur-2xl" />
                  <div className="relative flex h-14 w-14 items-center justify-center rounded-2xl border border-line-bright bg-gradient-to-b from-elevated to-panel">
                    <ShieldAlert className="h-6 w-6 text-[#f0a0ac]" />
                  </div>
                </div>
                <h3 className="text-[18px] font-semibold tracking-[-0.02em] text-ink">
                  Run the first hardening scan
                </h3>
                <p className="mt-2 max-w-xl text-[12px] leading-relaxed text-muted">
                  KubeAssist checks every collected manifest against deterministic rules for pod security, host
                  access, RBAC, supply chain, reliability, secrets, and network exposure. The scan is read-only,
                  runs locally, and produces a scored, prioritized report.
                </p>
                <div className="mt-5 flex flex-wrap items-center gap-2.5">
                  <Button
                    variant="primary"
                    size="lg"
                    icon={ScanLine}
                    loading={scanning}
                    onClick={() => void scanNow()}
                  >
                    {scanning ? 'Scanning manifests…' : `Scan ${snapshot.resources.length} manifests`}
                  </Button>
                  <Link
                    to="/yaml"
                    className="focus-ring inline-flex h-11 items-center gap-2 rounded-xl border border-line bg-white/[0.028] px-4 text-[12.5px] font-medium text-soft transition-colors hover:border-line-bright hover:text-ink"
                  >
                    <FileCode2 className="h-3.5 w-3.5" />
                    Browse YAML first
                  </Link>
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[9.5px] text-faint">
                  <span className="flex items-center gap-1.5">
                    <ShieldCheck className="h-3 w-3 text-mint/70" /> Read-only
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-1 w-1 rounded-full bg-line-bright" /> No credentials stored
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-1 w-1 rounded-full bg-line-bright" /> AI explanations optional
                  </span>
                </div>
              </div>

              <div className="rounded-xl border border-line/70 bg-black/15 p-4">
                <div className="flex items-center gap-2">
                  <Target className="h-3.5 w-3.5 text-[#9dbdff]" />
                  <span className="text-[11px] font-medium text-ink">What gets checked</span>
                </div>
                <div className="mt-3 space-y-2.5">
                  {CHECK_CATEGORIES.map((category) => (
                    <div key={category.title} className="flex gap-2.5">
                      <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-accent/60" />
                      <div>
                        <div className="text-[10.5px] font-medium text-soft">{category.title}</div>
                        <div className="mt-0.5 text-[9.5px] leading-relaxed text-faint">{category.detail}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </Panel>

          <Panel className="mt-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-violet/20 bg-violet/[0.06]">
                  <Sparkles className="h-3.5 w-3.5 text-violet" />
                </span>
                <div>
                  <div className="text-[11.5px] font-medium text-ink">AI remediation briefing</div>
                  <div className="text-[9.5px] text-faint">
                    After scanning, the local model explains the highest-leverage fixes in plain language.
                  </div>
                </div>
              </div>
              <span className="flex items-center gap-1.5 text-[9px] text-faint">
                <Gauge className="h-3 w-3" /> Deterministic results remain the source of truth
              </span>
            </div>
          </Panel>
        </>
      ) : (
        <>
          <div className="grid gap-3 lg:grid-cols-[360px_minmax(0,1fr)]">
            <Panel className="relative overflow-hidden p-4 sm:p-5">
              <div className="flex items-start justify-between">
                <div>
                  <div className="text-[9px] font-semibold uppercase tracking-[0.15em] text-faint">
                    Cluster risk score
                  </div>
                  <div className="mt-1 text-[10.5px] text-muted">Higher means more exposure</div>
                </div>
                <Badge tone={scan.summary.critical > 0 ? 'danger' : scan.summary.high > 0 ? 'amber' : 'mint'}>
                  {scan.summary.critical > 0
                    ? 'Immediate attention'
                    : scan.summary.high > 0
                      ? 'Needs remediation'
                      : 'Within tolerance'}
                </Badge>
              </div>

              <div className="mt-3 flex items-center gap-4">
                <ScoreRing
                  value={scan.summary.risk_score}
                  color={riskColor(scan.summary.risk_score)}
                  size={132}
                  stroke={9}
                  label={<span className="mono text-[30px] font-medium leading-none text-ink">{scan.summary.grade}</span>}
                  sublabel="grade"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-1">
                    <span className="mono text-[27px] font-medium leading-none tracking-[-0.03em] text-ink">
                      {scan.summary.risk_score}
                    </span>
                    <span className="text-[10px] text-faint">/ 100</span>
                  </div>
                  <div className="mt-1.5 text-[10.5px] leading-relaxed text-muted">
                    {scan.summary.total} findings across {scan.scope.resources} scanned manifests.
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    <span className="rounded-md border border-line/80 bg-white/[0.025] px-1.5 py-0.5 text-[8.5px] text-muted">
                      {scan.scope.mode}
                    </span>
                    <span className="rounded-md border border-line/80 bg-white/[0.025] px-1.5 py-0.5 text-[8.5px] text-muted">
                      {categories.length} categories
                    </span>
                  </div>
                </div>
              </div>

              <div className="mt-4 border-t border-line/60 pt-3">
                <div className="flex h-2 overflow-hidden rounded-full bg-white/[0.05]">
                  {SEVERITY_ORDER.map((severity) => {
                    const count = scan.summary[severity]
                    if (!count) return null
                    return (
                      <div
                        key={severity}
                        className={cn('h-full', SEVERITY[severity].dot)}
                        style={{ width: `${(count / Math.max(scan.summary.total, 1)) * 100}%` }}
                        title={`${count} ${SEVERITY[severity].label.toLowerCase()}`}
                      />
                    )
                  })}
                </div>
                <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[8.5px] text-faint">
                  {SEVERITY_ORDER.map((severity) => (
                    <span key={severity} className="flex items-center gap-1.5">
                      <span className={cn('h-1.5 w-1.5 rounded-full', SEVERITY[severity].dot)} />
                      {SEVERITY[severity].label} {scan.summary[severity]}
                    </span>
                  ))}
                </div>
              </div>
            </Panel>

            <div className="grid grid-cols-2 gap-3">
              {SEVERITY_CARDS.map((severity) => (
                <SeverityCard
                  key={severity}
                  severity={severity}
                  count={scan.summary[severity]}
                  total={scan.summary.total}
                  active={severityFilter === severity}
                  onClick={() => setSeverityFilter((current) => (current === severity ? 'all' : severity))}
                />
              ))}
            </div>
          </div>

          {scanning ? (
            <div className="mt-3 flex items-center gap-2.5 rounded-xl border border-accent/20 bg-accent/[0.055] px-3.5 py-2.5 text-[10.5px] text-[#aac5ff] animate-fade-in">
              <Spinner size={13} />
              Rescanning manifests with the latest snapshot. Findings will update when it completes.
            </div>
          ) : null}

          <div className="mt-3 grid gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
            <Panel className="overflow-hidden">
              <div className="border-b border-line/60 p-3">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <div className="relative min-w-0 flex-1">
                    <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
                    <input
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                      placeholder="Search findings, resources, rules, evidence…"
                      className={cn(inputClass, 'h-9 py-0 pl-8 text-[11px]')}
                      aria-label="Search findings"
                    />
                  </div>
                  <div className="flex gap-2">
                    <select
                      value={categoryFilter}
                      onChange={(event) => setCategoryFilter(event.target.value)}
                      className={cn(selectClass, 'min-w-0 flex-1 text-[10.5px] sm:flex-none')}
                      aria-label="Filter by category"
                    >
                      <option value="all">All categories</option>
                      {categories.map((category) => (
                        <option key={category.category} value={category.category}>
                          {category.category} ({category.count})
                        </option>
                      ))}
                    </select>
                    <select
                      value={namespaceFilter}
                      onChange={(event) => setNamespaceFilter(event.target.value)}
                      className={cn(selectClass, 'min-w-0 flex-1 text-[10.5px] sm:flex-none')}
                      aria-label="Filter by namespace"
                    >
                      <option value="all">All namespaces</option>
                      {namespaces.map((item) => (
                        <option key={item.namespace} value={item.namespace}>
                          {item.namespace} ({item.count})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 px-0.5">
                  <div className="flex flex-wrap items-center gap-2 text-[9px] text-faint">
                    <span>
                      {filtered.length === scan.summary.total
                        ? `${scan.summary.total} findings`
                        : `${filtered.length} of ${scan.summary.total} findings`}
                    </span>
                    {severityFilter !== 'all' ? <Badge tone="neutral">{SEVERITY[severityFilter].label} only</Badge> : null}
                    {categoryFilter !== 'all' ? <Badge tone="neutral">{categoryFilter}</Badge> : null}
                    {namespaceFilter !== 'all' ? <Badge tone="neutral">{namespaceFilter}</Badge> : null}
                  </div>
                  <div className="flex items-center gap-2">
                    {activeFilters ? (
                      <button
                        type="button"
                        onClick={clearFilters}
                        className="text-[9.5px] font-medium text-muted hover:text-soft"
                      >
                        Clear filters
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => void scanNow()}
                      disabled={scanning}
                      className="flex items-center gap-1.5 text-[9.5px] font-medium text-muted hover:text-soft disabled:opacity-40"
                    >
                      <RefreshCw className={cn('h-3 w-3', scanning && 'animate-spin')} />
                      Rescan
                    </button>
                  </div>
                </div>
              </div>

              <div className="p-2">
                {filtered.length === 0 ? (
                  <div className="flex flex-col items-center px-5 py-14 text-center">
                    <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-line bg-white/[0.025]">
                      <Search className="h-5 w-5 text-faint" />
                    </span>
                    <div className="mt-3 text-[12px] font-medium text-soft">No findings match these filters</div>
                    <p className="mt-1 max-w-sm text-[10.5px] leading-relaxed text-faint">
                      Try a broader search or clear the severity, category, and namespace filters.
                    </p>
                    <Button variant="secondary" size="sm" className="mt-4" onClick={clearFilters}>
                      Clear filters
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {grouped.map((group) => (
                      <div key={group.severity}>
                        <div className="mb-1.5 flex items-center gap-2 px-1.5">
                          <span className={cn('h-1.5 w-1.5 rounded-full', SEVERITY[group.severity].dot)} />
                          <span className={cn('text-[9px] font-semibold uppercase tracking-[0.14em]', SEVERITY[group.severity].text)}>
                            {SEVERITY[group.severity].label}
                          </span>
                          <span className="mono text-[9px] text-faint">{group.total}</span>
                          <span className="h-px flex-1 bg-line/60" />
                        </div>
                        <div className="space-y-1.5">
                          {group.items.map((finding) => (
                            <FindingCard key={finding.id} finding={finding} />
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {filtered.length > limit ? (
                <div className="border-t border-line/60 p-3 text-center">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setLimit((current) => current + PAGE_SIZE * 2)}
                  >
                    Show more findings ({filtered.length - limit} remaining)
                  </Button>
                </div>
              ) : null}
            </Panel>

            <div className="space-y-3">
              <Panel className="overflow-hidden">
                <div className="flex items-center justify-between border-b border-line/60 px-4 py-3">
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-3.5 w-3.5 text-[#9dbdff]" />
                    <span className="text-[11.5px] font-medium text-ink">AI remediation brief</span>
                  </div>
                  {brief ? (
                    <button
                      type="button"
                      onClick={() => void generateBrief()}
                      disabled={briefLoading}
                      className="text-[9.5px] font-medium text-muted hover:text-soft disabled:opacity-40"
                    >
                      Regenerate
                    </button>
                  ) : (
                    <span className="text-[8.5px] uppercase tracking-[0.12em] text-faint">HF Space</span>
                  )}
                </div>
                <div className="p-4">
                  {briefLoading ? (
                    <div className="relative min-h-[168px] overflow-hidden">
                      <div className="scan-beam" />
                      <div className="space-y-2.5">
                        <div className="skeleton h-2.5 w-2/3 rounded" />
                        <div className="skeleton h-2 w-full rounded" />
                        <div className="skeleton h-2 w-11/12 rounded" />
                        <div className="skeleton mt-4 h-2.5 w-1/3 rounded" />
                        <div className="skeleton h-2 w-full rounded" />
                        <div className="skeleton h-2 w-4/5 rounded" />
                      </div>
                      <p className="mt-5 flex items-center gap-1.5 text-[9.5px] text-faint">
                        <Spinner size={11} /> Reading findings and drafting a remediation plan…
                      </p>
                    </div>
                  ) : brief ? (
                    <div>
                      <div className="max-h-[330px] overflow-y-auto pr-1">
                        <Markdown content={brief.summary} />
                      </div>
                      <div className="mt-3 flex items-center justify-between border-t border-line/60 pt-2.5">
                        <span className="flex items-center gap-1.5 text-[8.5px] text-faint">
                          <span className={cn('h-1 w-1 rounded-full', brief.offline ? 'bg-amber' : 'bg-mint')} />
                          {brief.offline ? 'Local heuristic' : brief.model}
                        </span>
                        <span className="text-[8.5px] text-faint">{timeAgo(brief.generated_at)}</span>
                      </div>
                    </div>
                  ) : (
                    <div>
                      <p className="text-[11px] leading-relaxed text-muted">
                        Turn the deterministic findings into a prioritized plan: what to fix first, why it matters,
                        and which workloads concentrate the most risk.
                      </p>
                      <div className="mt-3 rounded-lg border border-line/70 bg-black/15 px-2.5 py-2">
                        <div className="flex items-center gap-1.5 text-[9px] text-faint">
                          <ShieldCheck className="h-3 w-3 text-mint/70" />
                          Grounded in {scan.summary.total} findings · secrets stay redacted
                        </div>
                      </div>
                      <Button
                        variant="secondary"
                        size="sm"
                        icon={Sparkles}
                        className="mt-3 w-full"
                        onClick={() => void generateBrief()}
                      >
                        Generate remediation brief
                      </Button>
                      <p className="mt-2 text-center text-[8.5px] text-faint">
                        Local model — may take a minute on first run.
                      </p>
                    </div>
                  )}
                </div>
              </Panel>

              <Panel className="overflow-hidden">
                <div className="flex items-center justify-between border-b border-line/60 px-4 py-3">
                  <div className="flex items-center gap-2">
                    <TriangleAlert className="h-3.5 w-3.5 text-amber" />
                    <span className="text-[11.5px] font-medium text-ink">Top affected resources</span>
                  </div>
                  <span className="text-[9px] text-faint">{resourceRisks.length}</span>
                </div>
                <div className="max-h-[290px] overflow-y-auto p-2">
                  {resourceRisks.length === 0 ? (
                    <div className="px-3 py-5 text-center text-[10px] text-faint">No affected resources.</div>
                  ) : (
                    resourceRisks.slice(0, 6).map((resource) => (
                      <Link
                        key={resource.id}
                        to={`/yaml?resource=${encodeURIComponent(resource.id)}`}
                        className="flex items-center gap-2.5 rounded-lg px-2 py-2 transition-colors hover:bg-white/[0.035]"
                      >
                        <KindTile kind={resource.kind} size="sm" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[10.5px] font-medium text-soft">{resource.name}</span>
                          <span className="mono block truncate text-[8.5px] text-faint">
                            {resource.kind}
                            {resource.namespace ? ` · ${resource.namespace}` : ''}
                          </span>
                        </span>
                        <span className="text-right">
                          <span className={cn('mono block text-[11px] font-medium', SEVERITY[resource.highest].text)}>
                            {resource.count}
                          </span>
                          <span className="block text-[7.5px] uppercase tracking-wide text-faint">findings</span>
                        </span>
                      </Link>
                    ))
                  )}
                </div>
                {resourceRisks.length > 6 ? (
                  <Link
                    to="/yaml"
                    className="flex items-center justify-between border-t border-line/60 px-4 py-2.5 text-[9.5px] text-muted hover:bg-white/[0.02] hover:text-soft"
                  >
                    View all in YAML Lab
                    <ArrowUpRight className="h-3 w-3" />
                  </Link>
                ) : null}
              </Panel>

              <Panel className="overflow-hidden">
                <div className="flex items-center justify-between border-b border-line/60 px-4 py-3">
                  <div className="flex items-center gap-2">
                    <Layers className="h-3.5 w-3.5 text-faint" />
                    <span className="text-[11.5px] font-medium text-ink">Coverage by category</span>
                  </div>
                  <span className="text-[9px] text-faint">{categories.length}</span>
                </div>
                <div className="space-y-2.5 p-4">
                  {categories.length === 0 ? (
                    <div className="text-center text-[10px] text-faint">No category data.</div>
                  ) : (
                    categories.map((category) => (
                      <button
                        key={category.category}
                        type="button"
                        onClick={() =>
                          setCategoryFilter((current) => (current === category.category ? 'all' : category.category))
                        }
                        className="block w-full text-left"
                      >
                        <div className="mb-1 flex items-center justify-between gap-2">
                          <span
                            className={cn(
                              'truncate text-[9.5px]',
                              categoryFilter === category.category ? 'text-ink' : 'text-muted',
                            )}
                          >
                            {category.category}
                          </span>
                          <span className="mono text-[8.5px] text-faint">{category.count}</span>
                        </div>
                        <ProgressBar
                          value={(category.count / Math.max(categories[0]?.count ?? 1, 1)) * 100}
                          color={categoryFilter === category.category ? '#6091ff' : '#34486a'}
                          height={4}
                        />
                      </button>
                    ))
                  )}
                </div>
                <div className="border-t border-line/60 px-4 py-2.5 text-[8.5px] leading-relaxed text-faint">
                  {scan.summary.info > 0 ? `${scan.summary.info} informational findings included. ` : ''}
                  Deterministic checks only — not a replacement for a full audit or runtime detection.
                </div>
              </Panel>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line/60 bg-white/[0.012] px-3.5 py-2.5 text-[9px] text-faint">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="flex items-center gap-1.5">
                <Gauge className="h-3 w-3" />
                Risk model weighs critical and high findings most heavily
              </span>
              <span className="hidden h-1 w-1 rounded-full bg-line-bright sm:block" />
              <span>{scan.scope.resources} manifests · {scan.scope.cluster}</span>
            </div>
            <span>Scan is read-only · Secret values are masked before analysis</span>
          </div>
        </>
      )}
    </div>
  )
}
