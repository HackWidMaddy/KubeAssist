import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowUpRight,
  Boxes,
  Clock,
  Cpu,
  FileCode2,
  Layers,
  Network,
  PlugZap,
  RefreshCw,
  ScanLine,
  Server,
  ShieldAlert,
  Sparkles,
  TriangleAlert,
} from 'lucide-react'
import { toast } from 'sonner'
import { useWorkspace } from '../context/WorkspaceContext'
import { api } from '../lib/api'
import type { BriefResult, GraphNodeModel, ResourceSummary } from '../lib/types'
import { cn, healthColor, HEALTH_STYLE, shortDate, timeAgo } from '../lib/utils'
import { Badge, Button, EmptyState, ErrorNotice, MetaRow, Panel, ProgressBar, ScoreRing, Spinner, StatusBadge } from '../components/ui'
import { InfraGraph, GraphLegend } from '../components/InfraGraph'
import { KindTile } from '../components/KindIcon'
import { Markdown } from '../components/Markdown'

function SkeletonCard() {
  return (
    <Panel className="h-[104px] animate-pulse p-4">
      <div className="skeleton h-3 w-24 rounded" />
      <div className="skeleton mt-4 h-6 w-16 rounded" />
      <div className="skeleton mt-3 h-2 w-full rounded" />
    </Panel>
  )
}

function StatCard({
  label,
  value,
  detail,
  icon: Icon,
  children,
  tone = 'blue',
}: {
  label: string
  value: string
  detail: string
  icon: typeof Cpu
  children?: React.ReactNode
  tone?: 'blue' | 'teal' | 'violet' | 'amber'
}) {
  const toneMap = {
    blue: 'border-accent/15 bg-accent/[0.055] text-[#9dbdff]',
    teal: 'border-teal/15 bg-teal/[0.055] text-teal',
    violet: 'border-violet/15 bg-violet/[0.055] text-violet',
    amber: 'border-amber/15 bg-amber/[0.055] text-amber',
  }
  return (
    <Panel className="p-4">
      <div className="flex items-start justify-between">
        <div className="text-[9px] font-semibold uppercase tracking-[0.15em] text-faint">{label}</div>
        <span className={cn('flex h-7 w-7 items-center justify-center rounded-lg border', toneMap[tone])}>
          <Icon className="h-3.5 w-3.5" />
        </span>
      </div>
      <div className="mt-2 flex items-baseline gap-1.5">
        <span className="mono text-[23px] font-medium leading-none tracking-[-0.03em] text-ink">{value}</span>
        <span className="text-[10px] text-faint">{detail}</span>
      </div>
      <div className="mt-3">{children}</div>
    </Panel>
  )
}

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
          icon={Network}
          title="Connect a cluster to explore its topology"
          description="KubeAssist maps namespaces, workloads, services, and ingress paths into one live graph. No cluster handy? The Northstar demo is loaded with realistic examples."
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
              Credentials stay local · Secret values are redacted · Read-only access
            </span>
          }
        />
      </Panel>
    </div>
  )
}

function NodeInspector({
  node,
  summary,
  onClose,
}: {
  node: GraphNodeModel
  summary?: ResourceSummary
  onClose: () => void
}) {
  const status = HEALTH_STYLE[node.status]
  const linkId = node.resource_id
  return (
    <div className="absolute right-3 top-3 z-20 w-[300px] max-w-[calc(100%-24px)] overflow-hidden rounded-xl border border-line-bright bg-[#0a121e]/96 shadow-[0_28px_70px_-26px_rgba(0,0,0,0.95)] backdrop-blur-xl animate-fade-in">
      <div className="relative border-b border-line/70 p-3.5">
        <div className="flex items-start gap-2.5">
          <KindTile kind={node.kind} size="md" />
          <div className="min-w-0 flex-1">
            <div className="text-[8.5px] font-semibold uppercase tracking-[0.13em] text-faint">
              {node.kind}
              {node.namespace ? ` · ${node.namespace}` : ''}
            </div>
            <div className="mt-0.5 truncate text-[12.5px] font-medium text-ink">{node.label}</div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-6 w-6 items-center justify-center rounded-md text-faint hover:bg-white/5 hover:text-soft"
            aria-label="Close details"
          >
            ×
          </button>
        </div>
        <div className="mt-2.5 flex items-center gap-2">
          <StatusBadge state={node.status} />
          {summary ? <span className="truncate text-[10px] text-faint">{summary.summary}</span> : null}
        </div>
      </div>
      <div className="max-h-[270px] overflow-y-auto px-3.5 py-1">
        {Object.entries(node.meta).map(([key, value]) => (
          <MetaRow key={key} label={key.charAt(0).toUpperCase() + key.slice(1)} mono>
            {value || '—'}
          </MetaRow>
        ))}
        {summary ? (
          <>
            <MetaRow label="API version" mono>
              {summary.api_version}
            </MetaRow>
            <MetaRow label="Created">{shortDate(summary.created)}</MetaRow>
            <MetaRow label="Labels">{Object.keys(summary.labels).length}</MetaRow>
          </>
        ) : null}
      </div>
      <div className="flex gap-2 border-t border-line/70 p-2.5">
        {linkId ? (
          <Link
            to={`/yaml?resource=${encodeURIComponent(linkId)}`}
            className="focus-ring inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg border border-line bg-white/[0.03] text-[10.5px] font-medium text-soft hover:border-line-bright hover:text-ink"
          >
            <FileCode2 className="h-3 w-3" />
            Inspect & ask AI
          </Link>
        ) : (
          <div className="flex h-8 flex-1 items-center justify-center text-[10px] text-faint">
            Cluster-wide node
          </div>
        )}
        <Link
          to="/security"
          className="focus-ring inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-line bg-white/[0.03] px-2.5 text-[10.5px] font-medium text-soft hover:border-line-bright hover:text-ink"
          title="Open security workspace"
        >
          <ShieldAlert className="h-3 w-3" />
        </Link>
      </div>
      <div className={cn('border-t border-line/70 px-3.5 py-2 text-[9.5px]', status.text)}>
        {status.label} · {node.status === 'degraded' ? 'Check events and pod readiness' : 'Observed in the latest snapshot'}
      </div>
    </div>
  )
}

export function InfrastructurePage() {
  const {
    session,
    snapshot,
    scan,
    loadingSnapshot,
    bootstrapped,
    snapshotError,
    refreshSnapshot,
    runScan,
    scanning,
  } = useWorkspace()

  const [namespace, setNamespace] = useState('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [brief, setBrief] = useState<BriefResult | null>(null)
  const [briefLoading, setBriefLoading] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  useEffect(() => {
    setBrief(null)
  }, [snapshot?.collected_at])

  useEffect(() => {
    if (namespace !== 'all' && snapshot && !snapshot.namespaces.some((item) => item.name === namespace)) {
      setNamespace('all')
    }
  }, [namespace, snapshot])

  const selectedNode = useMemo(
    () => snapshot?.graph.nodes.find((node) => node.id === selectedId) ?? null,
    [snapshot, selectedId],
  )
  const selectedSummary = useMemo(
    () => (selectedNode?.resource_id ? snapshot?.resources.find((resource) => resource.id === selectedNode.resource_id) : undefined),
    [snapshot, selectedNode],
  )

  const refresh = async () => {
    setRefreshing(true)
    const result = await refreshSnapshot(true)
    setRefreshing(false)
    if (result) toast.success('Snapshot refreshed', { description: `${result.resources.length} manifests collected` })
  }

  const generateBrief = async () => {
    setBriefLoading(true)
    try {
      const result = await api.infrastructureBrief(Boolean(scan))
      setBrief(result)
    } catch (error) {
      toast.error('Briefing failed', { description: error instanceof Error ? error.message : 'Unknown error' })
    } finally {
      setBriefLoading(false)
    }
  }

  const scanCluster = async () => {
    try {
      await runScan()
    } catch {
      // Toast is handled by the workspace.
    }
  }

  if (!bootstrapped) {
    return (
      <div className="mx-auto max-w-[1400px] space-y-4 px-4 py-6 sm:px-6">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((key) => (
            <SkeletonCard key={key} />
          ))}
        </div>
        <div className="skeleton h-[560px] rounded-2xl" />
      </div>
    )
  }

  if (!session) return <NotConnected />

  if (!snapshot) {
    return (
      <div className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6">
        {snapshotError ? (
          <ErrorNotice
            message={snapshotError}
            onRetry={() => void refreshSnapshot(true)}
            className="mb-4"
          />
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((key) => (
            <SkeletonCard key={key} />
          ))}
        </div>
        <div className="skeleton mt-3 flex h-[560px] items-center justify-center rounded-2xl">
          <div className="flex items-center gap-2 text-[11px] text-faint">
            <Spinner size={14} /> Collecting manifests and building topology…
          </div>
        </div>
      </div>
    )
  }

  const stats = snapshot.stats
  const readyNodes = snapshot.nodes.filter((node) => node.status === 'Ready').length
  const notReadyNodes = snapshot.nodes.filter((node) => node.status !== 'Ready')
  const degradedWorkloads = snapshot.unhealthy
  const severityFindings = scan ? scan.summary.critical + scan.summary.high : 0

  return (
    <div className="mx-auto max-w-[1460px] px-4 py-5 sm:px-6 sm:py-6" id="topology">
      <div className="mb-5 flex flex-col justify-between gap-4 xl:flex-row xl:items-end">
        <div>
          <div className="mb-1.5 flex flex-wrap items-center gap-2">
            <span className="flex items-center gap-1.5 text-[9px] font-semibold uppercase tracking-[0.18em] text-mint">
              <span className="h-1.5 w-1.5 rounded-full bg-mint shadow-[0_0_8px_rgba(61,220,151,0.7)]" />
              Live inventory
            </span>
            {snapshot.is_demo || session.demo ? <Badge tone="violet">Demo data</Badge> : null}
            {snapshot.warnings.length ? (
              <Badge tone="amber">
                <span title={snapshot.warnings.join('\n')}>{snapshot.warnings.length} collection warnings</span>
              </Badge>
            ) : null}
          </div>
          <h2 className="text-[23px] font-semibold tracking-[-0.035em] text-ink sm:text-[26px]">
            {snapshot.cluster.name}
          </h2>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
            <span>{snapshot.cluster.provider || 'Kubernetes'}</span>
            <span className="h-1 w-1 rounded-full bg-line-bright" />
            <span className="mono text-[10px]">{snapshot.cluster.version}</span>
            <span className="h-1 w-1 rounded-full bg-line-bright" />
            <span>Synced {timeAgo(snapshot.collected_at)}</span>
            <span className="h-1 w-1 rounded-full bg-line-bright" />
            <span>{filteredNamespaceLabel(namespace)}</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            icon={RefreshCw}
            loading={refreshing || loadingSnapshot}
            onClick={() => void refresh()}
          >
            Refresh
          </Button>
          <Button
            variant="secondary"
            size="sm"
            icon={ScanLine}
            loading={scanning}
            onClick={() => void scanCluster()}
          >
            Scan cluster
          </Button>
          <Button
            variant="primary"
            size="sm"
            icon={Sparkles}
            onClick={() => void generateBrief()}
            loading={briefLoading}
          >
            AI briefing
          </Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Panel className="p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <ScoreRing
                value={stats.health_score ?? 0}
                color={healthColor(stats.health_score ?? 0)}
                size={76}
                stroke={6}
                label={
                  <span className="mono text-[17px] font-medium text-ink">
                    {stats.health_score ?? '—'}
                    {stats.health_score !== null ? <span className="text-[9px] text-faint">%</span> : null}
                  </span>
                }
              />
              <div>
                <div className="text-[9px] font-semibold uppercase tracking-[0.15em] text-faint">Cluster health</div>
                <div className="mt-1 text-[12px] text-soft">
                  {stats.ready_workloads}/{stats.workloads} workloads ready
                </div>
                <div className="mt-1 text-[10px] text-faint">
                  {stats.ready_pods}/{stats.pods} pods healthy
                </div>
              </div>
            </div>
          </div>
          <div className="mt-3 flex items-center justify-between border-t border-line/60 pt-2.5">
            <span className="text-[9.5px] text-faint">
              {stats.unhealthy ? `${stats.unhealthy} need attention` : 'No degraded workloads'}
            </span>
            <span className={cn('h-1.5 w-1.5 rounded-full', stats.unhealthy ? 'bg-amber' : 'bg-mint')} />
          </div>
        </Panel>

        <StatCard
          label="Nodes"
          value={`${readyNodes}`}
          detail={`/ ${stats.nodes} ready`}
          icon={Cpu}
          tone="blue"
        >
          <div className="flex flex-wrap gap-1">
            {snapshot.nodes.slice(0, 6).map((node) => (
              <span
                key={node.name}
                title={`${node.name} · ${node.status}`}
                className={cn(
                  'h-1.5 flex-1 rounded-full',
                  node.status === 'Ready' ? 'bg-mint/70' : 'bg-danger/70',
                )}
              />
            ))}
          </div>
          <div className="mt-2 truncate text-[9.5px] text-faint">
            {snapshot.nodes[0]?.cpu || '—'} vCPU / node · {nodeRoles(snapshot.nodes)}
          </div>
        </StatCard>

        <StatCard
          label="Pods"
          value={`${stats.ready_pods}`}
          detail={`/ ${stats.pods} ready`}
          icon={Boxes}
          tone="teal"
        >
          <ProgressBar value={(stats.ready_pods / Math.max(stats.pods, 1)) * 100} color="#2dd4bf" />
          <div className="mt-2 flex items-center justify-between text-[9.5px] text-faint">
            <span>{stats.namespaces} namespaces</span>
            <span>{stats.pods - stats.ready_pods} not ready</span>
          </div>
        </StatCard>

        <StatCard
          label="Network surface"
          value={`${stats.services + stats.ingresses}`}
          detail="objects"
          icon={Network}
          tone="violet"
        >
          <div className="grid grid-cols-3 gap-2 text-center">
            {[
              ['Services', stats.services],
              ['Ingress', stats.ingresses],
              ['Policies', stats.network_policies],
            ].map(([label, value]) => (
              <div key={label} className="rounded-md border border-white/[0.05] bg-white/[0.02] py-1">
                <div className="mono text-[12px] text-soft">{value}</div>
                <div className="text-[8px] uppercase tracking-wide text-faint">{label}</div>
              </div>
            ))}
          </div>
        </StatCard>
      </div>

      <div className="mt-3 grid gap-3 xl:grid-cols-[minmax(0,1fr)_350px]">
        <Panel className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line/60 px-4 py-3">
            <div className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-accent/15 bg-accent/[0.06]">
                <Network className="h-3.5 w-3.5 text-[#9dbdff]" />
              </span>
              <div>
                <div className="text-[12px] font-medium text-ink">Cluster topology</div>
                <div className="text-[9.5px] text-faint">
                  {snapshot.graph.nodes.length} nodes · {snapshot.graph.edges.length} relationships
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={namespace}
                onChange={(event) => {
                  setNamespace(event.target.value)
                  setSelectedId(null)
                }}
                className="focus-ring h-8 rounded-lg border border-line bg-panel px-2.5 text-[10.5px] text-soft hover:border-line-bright"
                aria-label="Filter topology by namespace"
              >
                <option value="all">All namespaces</option>
                {snapshot.namespaces.map((item) => (
                  <option key={item.name} value={item.name}>
                    {item.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/50 px-4 py-2">
            <GraphLegend />
            <span className="hidden text-[9px] text-faint sm:inline">Click a node for details</span>
          </div>
          <div className="relative h-[540px] w-full">
            <InfraGraph
              graph={snapshot.graph}
              namespace={namespace}
              selectedId={selectedId}
              onSelect={setSelectedId}
            />
            {selectedNode ? (
              <NodeInspector
                node={selectedNode}
                summary={selectedSummary}
                onClose={() => setSelectedId(null)}
              />
            ) : null}
            {snapshot.graph.nodes.length <= 1 ? (
              <div className="absolute inset-0 flex items-center justify-center">
                <div className="text-center">
                  <Network className="mx-auto h-7 w-7 text-faint" />
                  <p className="mt-2 text-[12px] text-muted">No topology in this namespace.</p>
                </div>
              </div>
            ) : null}
          </div>
        </Panel>

        <div className="space-y-3">
          <Panel className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-line/60 px-4 py-3">
              <div className="flex items-center gap-2">
                <Sparkles className="h-3.5 w-3.5 text-[#9dbdff]" />
                <span className="text-[11.5px] font-medium text-ink">AI briefing</span>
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
                <div className="relative min-h-[152px] overflow-hidden">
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
                    <Spinner size={11} /> Reading the snapshot and security context…
                  </p>
                </div>
              ) : brief ? (
                <div>
                  <div className="max-h-[300px] overflow-y-auto pr-1">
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
                    Get a short, grounded briefing on posture, risks, and the next best actions for this
                    cluster.
                  </p>
                  <div className="mt-3 rounded-lg border border-line/70 bg-black/15 p-2.5">
                    <div className="flex items-center gap-2 text-[10px] text-faint">
                      <ShieldAlert className="h-3 w-3 text-amber/70" />
                      Includes deterministic scan context
                    </div>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={Sparkles}
                    className="mt-3 w-full"
                    onClick={() => void generateBrief()}
                  >
                    Generate briefing
                  </Button>
                </div>
              )}
            </div>
          </Panel>

          <Panel className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-line/60 px-4 py-3">
              <div className="flex items-center gap-2">
                <TriangleAlert className="h-3.5 w-3.5 text-amber" />
                <span className="text-[11.5px] font-medium text-ink">Needs attention</span>
              </div>
              <Badge tone={degradedWorkloads.length || notReadyNodes.length ? 'amber' : 'mint'}>
                {degradedWorkloads.length + notReadyNodes.length}
              </Badge>
            </div>
            <div className="max-h-[250px] overflow-y-auto p-2">
              {degradedWorkloads.length === 0 && notReadyNodes.length === 0 ? (
                <div className="px-2 py-4 text-center text-[10.5px] text-faint">
                  All workloads and nodes are reporting ready.
                </div>
              ) : (
                <div className="space-y-1">
                  {degradedWorkloads.map((item) => {
                    const nodeId = `${item.kind}:${item.namespace}:${item.name}`
                    const exists = snapshot.graph.nodes.some((node) => node.id === nodeId)
                    return (
                      <button
                        key={nodeId}
                        type="button"
                        disabled={!exists}
                        onClick={() => {
                          if (!exists) return
                          setNamespace('all')
                          setSelectedId(nodeId)
                          document.getElementById('topology')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                        }}
                        className={cn(
                          'flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left transition-colors',
                          exists ? 'hover:bg-white/[0.04]' : 'cursor-default',
                        )}
                      >
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber" />
                        <span className="min-w-0 flex-1">
                          <span className="mono block truncate text-[10.5px] text-soft">
                            {item.namespace}/{item.name}
                          </span>
                          <span className="block text-[9px] text-faint">
                            {item.kind} · {item.state}
                          </span>
                        </span>
                        {exists ? <ArrowUpRight className="h-3 w-3 shrink-0 text-faint" /> : null}
                      </button>
                    )
                  })}
                  {notReadyNodes.map((node) => (
                    <div key={node.name} className="flex items-center gap-2 rounded-lg px-2 py-2">
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-danger" />
                      <span className="min-w-0 flex-1">
                        <span className="mono block truncate text-[10.5px] text-soft">{node.name}</span>
                        <span className="block text-[9px] text-faint">Node · {node.status}</span>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            {severityFindings > 0 ? (
              <Link
                to="/security"
                className="flex items-center justify-between border-t border-line/60 px-4 py-2.5 text-[9.5px] text-amber/80 hover:bg-white/[0.02]"
              >
                {severityFindings} critical/high security findings
                <ArrowUpRight className="h-3 w-3" />
              </Link>
            ) : null}
          </Panel>

          <Panel className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-line/60 px-4 py-3">
              <div className="flex items-center gap-2">
                <Clock className="h-3.5 w-3.5 text-faint" />
                <span className="text-[11.5px] font-medium text-ink">Recent warnings</span>
              </div>
              <span className="text-[9px] text-faint">{snapshot.events.length}</span>
            </div>
            <div className="max-h-[220px] overflow-y-auto">
              {snapshot.events.length === 0 ? (
                <div className="px-4 py-4 text-[10.5px] text-faint">No warning events in the snapshot.</div>
              ) : (
                snapshot.events.slice(0, 6).map((event, index) => (
                  <div
                    key={`${event.namespace}-${event.object}-${event.reason}-${index}`}
                    className="border-b border-line/40 px-4 py-2.5 last:border-0"
                  >
                    <div className="flex items-center gap-2">
                      <AlertTriangle className="h-3 w-3 shrink-0 text-amber/70" />
                      <span className="text-[10.5px] font-medium text-soft">{event.reason}</span>
                      <span className="ml-auto shrink-0 text-[8.5px] text-faint">{timeAgo(event.last_seen)}</span>
                    </div>
                    <div className="mono mt-1 truncate pl-5 text-[9px] text-faint">
                      {event.namespace}/{event.object}
                    </div>
                    <div className="mt-0.5 line-clamp-2 pl-5 text-[9.5px] leading-relaxed text-muted">
                      {event.message}
                    </div>
                  </div>
                ))
              )}
            </div>
          </Panel>
        </div>
      </div>

      <div className="mt-3 grid gap-3 xl:grid-cols-[minmax(0,1fr)_350px]">
        <Panel className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-line/60 px-4 py-3">
            <div className="flex items-center gap-2">
              <Server className="h-3.5 w-3.5 text-faint" />
              <span className="text-[11.5px] font-medium text-ink">Nodes</span>
            </div>
            <span className="text-[9px] text-faint">{snapshot.nodes.length} registered</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left">
              <thead>
                <tr className="border-b border-line/50 text-[8.5px] uppercase tracking-[0.13em] text-faint">
                  <th className="px-4 py-2 font-medium">Node</th>
                  <th className="px-3 py-2 font-medium">Roles</th>
                  <th className="px-3 py-2 font-medium">Version</th>
                  <th className="px-3 py-2 font-medium">Capacity</th>
                  <th className="px-3 py-2 font-medium">Pods</th>
                  <th className="px-4 py-2 text-right font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {snapshot.nodes.map((node) => (
                  <tr key={node.name} className="border-b border-line/35 last:border-0 hover:bg-white/[0.015]">
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        <Cpu className="h-3 w-3 text-[#8fb5ff]" />
                        <span className="mono text-[10.5px] text-soft">{node.name}</span>
                      </div>
                      <div className="mono pl-5 text-[8.5px] text-faint">{node.internal_ip}</div>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap gap-1">
                        {node.roles.map((role) => (
                          <span
                            key={role}
                            className="rounded border border-white/[0.06] bg-white/[0.025] px-1 py-px text-[8px] text-muted"
                          >
                            {role}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="mono px-3 py-2.5 text-[9.5px] text-muted">{node.version || '—'}</td>
                    <td className="px-3 py-2.5 text-[9.5px] text-muted">
                      {node.cpu} CPU · {node.memory}
                    </td>
                    <td className="mono px-3 py-2.5 text-[9.5px] text-muted">
                      {node.pods}
                      {node.pod_capacity ? ` / ${node.pod_capacity}` : ''}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <StatusBadge state={node.status === 'Ready' ? 'healthy' : 'degraded'} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-line/60 px-4 py-3">
            <div className="flex items-center gap-2">
              <Layers className="h-3.5 w-3.5 text-faint" />
              <span className="text-[11.5px] font-medium text-ink">Namespaces</span>
            </div>
            <span className="text-[9px] text-faint">{snapshot.namespaces.length}</span>
          </div>
          <div className="max-h-[320px] overflow-y-auto p-2">
            {snapshot.namespaces.map((item) => (
              <button
                key={item.name}
                type="button"
                onClick={() => {
                  setNamespace(item.name)
                  setSelectedId(null)
                  document.getElementById('topology')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left hover:bg-white/[0.035]"
              >
                <span className={cn('h-1.5 w-1.5 rounded-full', HEALTH_STYLE[item.health].dot)} />
                <span className="min-w-0 flex-1">
                  <span className="mono block truncate text-[10.5px] text-soft">{item.name}</span>
                  <span className="block text-[8.5px] text-faint">
                    {item.workloads} workloads · {item.ready_pods}/{item.pods} pods
                  </span>
                </span>
                <span className="mono text-[9px] text-faint">{Math.round((item.ready_pods / Math.max(item.pods, 1)) * 100)}%</span>
              </button>
            ))}
          </div>
        </Panel>
      </div>

      {snapshot.warnings.length ? (
        <details className="mt-3 rounded-xl border border-amber/15 bg-amber/[0.035] px-4 py-3">
          <summary className="cursor-pointer text-[10.5px] font-medium text-amber/80">
            {snapshot.warnings.length} resources could not be fully collected
          </summary>
          <ul className="mt-2 space-y-1">
            {snapshot.warnings.map((warning, index) => (
              <li key={index} className="mono text-[9px] text-faint">
                {warning}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  )
}

function nodeRoles(nodes: Array<{ roles: string[] }>) {
  const roles = new Set<string>()
  for (const node of nodes) {
    for (const role of node.roles) roles.add(role)
  }
  return Array.from(roles).join(' + ') || 'workers'
}

function filteredNamespaceLabel(namespace: string) {
  return namespace === 'all' ? 'All namespaces' : namespace
}
