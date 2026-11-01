import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  AlertTriangle,
  ChevronDown,
  Download,
  FileCode2,
  FileSearch,
  PlugZap,
  ScanLine,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
} from 'lucide-react'
import { toast } from 'sonner'
import { useWorkspace } from '../context/WorkspaceContext'
import { api, downloadText } from '../lib/api'
import type { ManifestResponse, ResourceSummary, ScanResult, Severity } from '../lib/types'
import { cn, SEVERITY, timeAgo } from '../lib/utils'
import {
  Badge,
  Button,
  CopyButton,
  EmptyState,
  ErrorNotice,
  Panel,
  ScoreRing,
  SegmentedTabs,
  SeverityBadge,
  Spinner,
  StatusBadge,
  inputClass,
  selectClass,
} from '../components/ui'
import { KindTile } from '../components/KindIcon'
import { YamlViewer } from '../components/YamlViewer'
import { ChatPanel } from '../components/ChatPanel'

type InspectorTab = 'assistant' | 'security'

function ResourceRow({
  resource,
  selected,
  finding,
  onSelect,
}: {
  resource: ResourceSummary
  selected: boolean
  finding?: ScanResult['findings']
  onSelect: () => void
}) {
  const highest =
    finding && finding.length > 0
      ? finding.reduce<{ rank: number; severity: Severity }>(
          (value, item) => {
            const rank = SEVERITY[item.severity].order
            return rank < value.rank ? { rank, severity: item.severity } : value
          },
          { rank: 99, severity: 'info' },
        )
      : null

  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        'group flex w-full items-center gap-2.5 rounded-lg border px-2 py-2 text-left transition-colors',
        selected
          ? 'border-accent/25 bg-accent/[0.07]'
          : 'border-transparent hover:border-line/70 hover:bg-white/[0.025]',
      )}
    >
      <KindTile kind={resource.kind} size="sm" />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className={cn('truncate text-[11px] font-medium', selected ? 'text-ink' : 'text-soft')}>
            {resource.name}
          </span>
          <span
            className={cn(
              'h-1 w-1 shrink-0 rounded-full',
              resource.health === 'degraded'
                ? 'bg-danger'
                : resource.health === 'warning'
                  ? 'bg-amber'
                  : 'bg-line-bright',
            )}
          />
        </span>
        <span className="mt-0.5 flex items-center gap-1.5 text-[9px] text-faint">
          <span className="uppercase tracking-wide">{resource.kind}</span>
          {resource.namespace ? (
            <>
              <span className="text-[#2d3d53]">/</span>
              <span className="truncate">{resource.namespace}</span>
            </>
          ) : null}
        </span>
      </span>
      {highest ? (
        <span
          className={cn(
            'rounded border px-1 py-px text-[8px] font-semibold',
            SEVERITY[highest.severity].bg,
            SEVERITY[highest.severity].border,
            SEVERITY[highest.severity].text,
          )}
        >
          {finding?.length ?? 0}
        </span>
      ) : null}
    </button>
  )
}

function SecurityInspector({
  result,
  scanning,
  error,
  onScan,
}: {
  result?: ScanResult
  scanning: boolean
  error?: string
  onScan: () => void
}) {
  if (scanning) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <div className="relative flex h-12 w-12 items-center justify-center rounded-2xl border border-accent/20 bg-accent/[0.06]">
          <div className="absolute inset-0 animate-ping rounded-2xl border border-accent/20" />
          <ShieldAlert className="h-5 w-5 text-[#9dbdff]" />
        </div>
        <div className="text-[12px] font-medium text-soft">Running hardening checks…</div>
        <div className="text-[10px] leading-relaxed text-faint">
          Inspecting pod security, host access, RBAC, images, resources, probes, and exposure.
        </div>
      </div>
    )
  }

  if (error) {
    return (
      <div className="p-3.5">
        <ErrorNotice message={error} onRetry={onScan} />
      </div>
    )
  }

  if (!result) {
    return (
      <div className="flex h-full flex-col items-center justify-center px-5 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-line bg-white/[0.025]">
          <ShieldAlert className="h-5 w-5 text-amber/80" />
        </div>
        <div className="mt-3 text-[12px] font-medium text-soft">Scan this manifest</div>
        <p className="mt-1.5 text-[10.5px] leading-relaxed text-faint">
          Deterministic checks for privilege, host access, RBAC, image pinning, resources, probes, and network
          exposure.
        </p>
        <Button variant="secondary" size="sm" icon={ScanLine} className="mt-4" onClick={onScan}>
          Find vulnerabilities
        </Button>
      </div>
    )
  }

  const summary = result.summary
  const severityRows: Array<{ severity: 'critical' | 'high' | 'medium' | 'low'; count: number }> = [
    { severity: 'critical', count: summary.critical },
    { severity: 'high', count: summary.high },
    { severity: 'medium', count: summary.medium },
    { severity: 'low', count: summary.low },
  ]

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-b border-line/60 p-3.5">
        <div className="flex items-center gap-3">
          <ScoreRing
            value={summary.risk_score}
            color={summary.risk_score >= 60 ? '#fb7185' : summary.risk_score >= 30 ? '#fbbf24' : '#3ddc97'}
            size={62}
            stroke={5}
            label={<span className="mono text-[14px] font-medium text-ink">{summary.grade}</span>}
          />
          <div className="min-w-0 flex-1">
            <div className="text-[9px] font-semibold uppercase tracking-[0.13em] text-faint">Risk score</div>
            <div className="mt-0.5 flex items-baseline gap-1">
              <span className="mono text-[19px] font-medium text-ink">{summary.risk_score}</span>
              <span className="text-[9px] text-faint">/ 100</span>
            </div>
            <div className="mt-1 flex flex-wrap gap-1">
              {severityRows.map((row) => (
                <span
                  key={row.severity}
                  className={cn(
                    'rounded border px-1.5 py-px text-[8.5px] font-medium',
                    SEVERITY[row.severity].bg,
                    SEVERITY[row.severity].border,
                    SEVERITY[row.severity].text,
                  )}
                >
                  {row.count} {SEVERITY[row.severity].label.toLowerCase()}
                </span>
              ))}
            </div>
          </div>
        </div>
        <div className="mt-2.5 flex items-center justify-between text-[9px] text-faint">
          <span>{summary.total} findings · {result.scope.resources} manifest</span>
          <button type="button" onClick={onScan} className="font-medium text-muted hover:text-soft">
            Rescan
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {result.findings.length === 0 ? (
          <div className="flex flex-col items-center px-4 py-10 text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl border border-mint/20 bg-mint/[0.06]">
              <ShieldCheck className="h-5 w-5 text-mint" />
            </span>
            <div className="mt-3 text-[12px] font-medium text-soft">No built-in findings</div>
            <p className="mt-1 text-[10px] leading-relaxed text-faint">
              This manifest passed the deterministic checks. That does not replace a full security audit.
            </p>
          </div>
        ) : (
          result.findings.map((finding) => (
            <details
              key={finding.id}
              className="group mb-1.5 overflow-hidden rounded-lg border border-line/70 bg-white/[0.012] open:border-line-bright"
            >
              <summary className="flex cursor-pointer list-none items-start gap-2 px-2.5 py-2">
                <SeverityBadge severity={finding.severity} className="mt-0.5 shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block text-[10.5px] font-medium leading-snug text-soft">{finding.title}</span>
                  <span className="mono mt-0.5 block truncate text-[8.5px] text-faint">{finding.evidence}</span>
                </span>
                <ChevronDown className="mt-1 h-3 w-3 shrink-0 text-faint transition-transform group-open:rotate-180" />
              </summary>
              <div className="border-t border-line/50 px-2.5 py-2">
                <p className="text-[10px] leading-relaxed text-muted">{finding.description}</p>
                <div className="mt-2 rounded-md border border-mint/12 bg-mint/[0.04] px-2 py-1.5">
                  <div className="text-[8px] font-semibold uppercase tracking-[0.1em] text-mint/80">Remediation</div>
                  <p className="mt-0.5 text-[9.5px] leading-relaxed text-[#a9c9bd]">{finding.remediation}</p>
                </div>
                <div className="mt-1.5 flex items-center justify-between">
                  <span className="mono text-[8px] text-faint">{finding.rule_id}</span>
                  {finding.references[0] ? (
                    <a
                      href={finding.references[0]}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[8.5px] font-medium text-[#8fb5ff] hover:text-[#b3ccff]"
                    >
                      Reference ↗
                    </a>
                  ) : null}
                </div>
              </div>
            </details>
          ))
        )}
      </div>
    </div>
  )
}

export function YamlPage() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const {
    session,
    snapshot,
    scan,
    bootstrapped,
    loadingSnapshot,
    scanning,
    runScan,
    scanResource,
    backendOnline,
  } = useWorkspace()

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [manifest, setManifest] = useState<ManifestResponse | null>(null)
  const [manifestLoading, setManifestLoading] = useState(false)
  const [manifestError, setManifestError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [kindFilter, setKindFilter] = useState('all')
  const [namespaceFilter, setNamespaceFilter] = useState('all')
  const [limit, setLimit] = useState(80)
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('assistant')
  const [resourceScans, setResourceScans] = useState<Record<string, ScanResult>>({})
  const [scanningId, setScanningId] = useState<string | null>(null)
  const [failedScans, setFailedScans] = useState<Set<string>>(new Set())
  const [scanErrors, setScanErrors] = useState<Record<string, string>>({})
  const manifestCache = useRef(new Map<string, ManifestResponse>())

  const requestedId = searchParams.get('resource')

  useEffect(() => {
    if (!snapshot) return
    const validRequested = requestedId && snapshot.resources.some((resource) => resource.id === requestedId)
    const currentValid = selectedId && snapshot.resources.some((resource) => resource.id === selectedId)
    const fallback =
      snapshot.resources.find((resource) => resource.kind === 'Deployment')?.id ??
      snapshot.resources[0]?.id ??
      null
    const target = validRequested ? requestedId : currentValid ? selectedId : fallback
    setSelectedId((current) => (current === target ? current : target ?? null))
    // Selection should only reset when a new snapshot arrives or the URL changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot?.collected_at, requestedId])

  useEffect(() => {
    manifestCache.current.clear()
    setResourceScans({})
    setFailedScans(new Set())
    setScanErrors({})
  }, [snapshot?.collected_at])

  useEffect(() => {
    if (!selectedId) {
      setManifest(null)
      return
    }
    const cached = manifestCache.current.get(selectedId)
    if (cached) {
      setManifest(cached)
      setManifestError(null)
      return
    }
    let cancelled = false
    setManifestLoading(true)
    setManifestError(null)
    setManifest(null)
    void api
      .manifest(selectedId)
      .then((data) => {
        if (cancelled) return
        manifestCache.current.set(selectedId, data)
        setManifest(data)
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setManifestError(error instanceof Error ? error.message : 'Could not load the manifest.')
      })
      .finally(() => {
        if (!cancelled) setManifestLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [selectedId])

  const selectedSummary = useMemo(
    () => snapshot?.resources.find((resource) => resource.id === selectedId) ?? null,
    [snapshot, selectedId],
  )

  const runResourceScan = useCallback(
    async (id: string, switchTab = false) => {
      setScanningId((current) => (current === id ? current : id))
      setScanErrors((current) => {
        const next = { ...current }
        delete next[id]
        return next
      })
      try {
        const result = await scanResource(id)
        setResourceScans((current) => ({ ...current, [id]: result }))
        setFailedScans((current) => {
          const next = new Set(current)
          next.delete(id)
          return next
        })
        if (switchTab) setInspectorTab('security')
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Scan failed.'
        setScanErrors((current) => ({ ...current, [id]: message }))
        setFailedScans((current) => new Set(current).add(id))
        toast.error('Manifest scan failed', { description: message })
      } finally {
        setScanningId((current) => (current === id ? null : current))
      }
    },
    [scanResource],
  )

  useEffect(() => {
    if (inspectorTab !== 'security' || !selectedId) return
    if (resourceScans[selectedId] || scanningId === selectedId || failedScans.has(selectedId)) return
    void runResourceScan(selectedId)
  }, [inspectorTab, selectedId, resourceScans, scanningId, failedScans, runResourceScan])

  useEffect(() => {
    setLimit(80)
  }, [search, kindFilter, namespaceFilter])

  const filtered = useMemo(() => {
    if (!snapshot) return []
    const query = search.trim().toLowerCase()
    return snapshot.resources.filter((resource) => {
      if (kindFilter !== 'all' && resource.kind !== kindFilter) return false
      if (namespaceFilter !== 'all' && resource.namespace !== namespaceFilter) return false
      if (!query) return true
      return (
        resource.name.toLowerCase().includes(query) ||
        resource.kind.toLowerCase().includes(query) ||
        resource.namespace.toLowerCase().includes(query) ||
        resource.summary.toLowerCase().includes(query)
      )
    })
  }, [snapshot, search, kindFilter, namespaceFilter])

  const kinds = useMemo(() => {
    if (!snapshot) return []
    const counts: Record<string, number> = {}
    for (const resource of snapshot.resources) counts[resource.kind] = (counts[resource.kind] ?? 0) + 1
    return Object.entries(counts).sort((a, b) => a[0].localeCompare(b[0]))
  }, [snapshot])

  const namespaces = snapshot?.namespaces.map((item) => item.name) ?? []

  const findingsById = useMemo(() => {
    const map: Record<string, ScanResult['findings']> = {}
    for (const finding of scan?.findings ?? []) {
      map[finding.resource.id] = [...(map[finding.resource.id] ?? []), finding]
    }
    for (const [id, result] of Object.entries(resourceScans)) {
      map[id] = result.findings
    }
    return map
  }, [scan, resourceScans])

  const selectResource = (id: string) => {
    setSelectedId(id)
    setSearchParams({ resource: id }, { replace: true })
  }

  const scanAll = async () => {
    try {
      await runScan()
      navigate('/security')
    } catch {
      // Workspace toasts the failure.
    }
  }

  if (!bootstrapped) {
    return (
      <div className="grid min-h-[calc(100vh-4rem)] grid-cols-1 xl:grid-cols-[300px_1fr_350px]">
        <div className="border-r border-line/60 p-3">
          <div className="skeleton h-8 rounded-lg" />
          <div className="mt-3 space-y-2">
            {Array.from({ length: 8 }).map((_, index) => (
              <div key={index} className="skeleton h-12 rounded-lg" />
            ))}
          </div>
        </div>
        <div className="skeleton m-4 rounded-xl" />
        <div className="border-l border-line/60 p-3">
          <div className="skeleton h-9 rounded-lg" />
          <div className="skeleton mt-3 h-[420px] rounded-xl" />
        </div>
      </div>
    )
  }

  if (!session) {
    return (
      <div className="mx-auto max-w-[1100px] px-4 py-10 sm:px-6">
        <Panel>
          <EmptyState
            icon={FileSearch}
            title="Connect a cluster to open its manifests"
            description="KubeAssist collects workloads, services, ingress, RBAC, configuration, and more. Every manifest can be inspected, discussed with AI, and scanned for misconfigurations."
            action={
              <>
                <Link
                  to="/connect"
                  className="focus-ring inline-flex h-10 items-center gap-2 rounded-xl border border-[#5f8fff]/50 bg-gradient-to-b from-[#6595ff] to-[#3e6ff0] px-4 text-[12.5px] font-medium text-white shadow-[0_12px_34px_-16px_rgba(62,112,246,0.95)] hover:brightness-110"
                >
                  <PlugZap className="h-3.5 w-3.5" />
                  Connect a cluster
                </Link>
                <Link
                  to="/connect"
                  className="focus-ring inline-flex h-10 items-center gap-2 rounded-xl border border-line bg-white/[0.028] px-4 text-[12.5px] font-medium text-soft hover:border-line-bright hover:text-ink"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Open demo cluster
                </Link>
              </>
            }
          />
        </Panel>
      </div>
    )
  }

  if (!snapshot) {
    return (
      <div className="flex min-h-[calc(100vh-4rem)] items-center justify-center">
        <div className="flex items-center gap-2 text-[11px] text-faint">
          {loadingSnapshot ? <Spinner size={14} /> : null}
          {loadingSnapshot ? 'Loading manifests…' : 'No snapshot available.'}
        </div>
      </div>
    )
  }

  const selectedScan = selectedId ? resourceScans[selectedId] : undefined
  const selectedScanning = selectedId ? scanningId === selectedId : false
  const selectedScanError = selectedId ? scanErrors[selectedId] : undefined
  const yaml = manifest?.yaml ?? ''
  const lineCount = yaml ? yaml.split('\n').length : 0

  return (
    <div className="flex min-h-[calc(100vh-4rem)] flex-col xl:h-[calc(100vh-4rem)] xl:overflow-hidden">
      <div className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-line/60 px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-accent/15 bg-accent/[0.06]">
            <FileCode2 className="h-3.5 w-3.5 text-[#9dbdff]" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[12px] font-medium text-ink">Manifest library</span>
              <Badge tone="neutral">{snapshot.resources.length}</Badge>
              {snapshot.is_demo || session.demo ? <Badge tone="violet">Demo</Badge> : null}
            </div>
            <div className="truncate text-[9.5px] text-faint">
              {snapshot.cluster.name} · synced {timeAgo(snapshot.collected_at)} · read-only, secrets redacted
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {backendOnline === false ? <Badge tone="danger">API offline</Badge> : null}
          <Button
            variant="secondary"
            size="sm"
            icon={ShieldAlert}
            loading={scanning}
            onClick={() => void scanAll()}
          >
            Scan all YAML
          </Button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col xl:flex-row">
        <aside className="flex h-[290px] w-full shrink-0 flex-col border-b border-line/60 xl:h-auto xl:w-[304px] xl:border-b-0 xl:border-r">
          <div className="space-y-2 border-b border-line/60 p-2.5">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search name, kind, namespace…"
                className={cn(inputClass, 'h-8 py-0 pl-8 text-[10.5px]')}
              />
            </div>
            <div className="flex gap-2">
              <select value={kindFilter} onChange={(event) => setKindFilter(event.target.value)} className={cn(selectClass, 'min-w-0 flex-1 text-[10px]')}>
                <option value="all">All kinds</option>
                {kinds.map(([kind, count]) => (
                  <option key={kind} value={kind}>
                    {kind} ({count})
                  </option>
                ))}
              </select>
              <select
                value={namespaceFilter}
                onChange={(event) => setNamespaceFilter(event.target.value)}
                className={cn(selectClass, 'min-w-0 flex-1 text-[10px]')}
              >
                <option value="all">All namespaces</option>
                {namespaces.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center justify-between px-0.5 text-[9px] text-faint">
              <span>
                {filtered.length} of {snapshot.resources.length} manifests
              </span>
              {filtered.length !== snapshot.resources.length ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('')
                    setKindFilter('all')
                    setNamespaceFilter('all')
                  }}
                  className="text-muted hover:text-soft"
                >
                  Clear
                </button>
              ) : null}
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {filtered.length === 0 ? (
              <div className="px-3 py-10 text-center">
                <Search className="mx-auto h-5 w-5 text-faint" />
                <div className="mt-2 text-[10.5px] text-muted">No manifests match.</div>
              </div>
            ) : (
              <>
                {filtered.slice(0, limit).map((resource) => (
                  <ResourceRow
                    key={resource.id}
                    resource={resource}
                    selected={resource.id === selectedId}
                    finding={findingsById[resource.id]}
                    onSelect={() => selectResource(resource.id)}
                  />
                ))}
                {filtered.length > limit ? (
                  <button
                    type="button"
                    onClick={() => setLimit((value) => value + 120)}
                    className="mt-1 w-full rounded-lg border border-line/60 py-2 text-[9.5px] text-muted hover:bg-white/[0.025] hover:text-soft"
                  >
                    Show more ({filtered.length - limit} remaining)
                  </button>
                ) : null}
              </>
            )}
          </div>
        </aside>

        <section className="flex h-[560px] min-w-0 flex-1 flex-col xl:h-auto">
          {selectedSummary ? (
            <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-line/60 px-3.5 py-3">
              <KindTile kind={selectedSummary.kind} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-[13px] font-medium text-ink">{selectedSummary.name}</span>
                  <StatusBadge state={selectedSummary.health} className="hidden sm:inline-flex" />
                </div>
                <div className="mt-0.5 flex items-center gap-1.5 text-[9.5px] text-faint">
                  <span className="uppercase tracking-[0.08em]">{selectedSummary.kind}</span>
                  {selectedSummary.namespace ? (
                    <>
                      <span className="text-[#2d3d53]">/</span>
                      <span className="mono">{selectedSummary.namespace}</span>
                    </>
                  ) : null}
                  <span className="text-[#2d3d53]">·</span>
                  <span className="truncate">{selectedSummary.summary}</span>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  variant="ghost"
                  size="icon"
                  icon={Sparkles}
                  title="Ask AI about this manifest"
                  onClick={() => {
                    setInspectorTab('assistant')
                    document.getElementById('yaml-inspector')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                  }}
                />
                <Button
                  variant="secondary"
                  size="sm"
                  icon={ShieldAlert}
                  loading={selectedScanning}
                  onClick={() => void runResourceScan(selectedSummary.id, true)}
                >
                  Find vulns
                </Button>
                <CopyButton text={yaml} label="Copy" size="sm" variant="ghost" />
                <Button
                  variant="ghost"
                  size="icon"
                  icon={Download}
                  title="Download YAML"
                  disabled={!yaml}
                  onClick={() =>
                    downloadText(
                      `${selectedSummary.kind}-${selectedSummary.name}.yaml`,
                      yaml,
                      'text/yaml',
                    )
                  }
                />
              </div>
            </div>
          ) : (
            <div className="flex shrink-0 items-center border-b border-line/60 px-4 py-3 text-[11px] text-faint">
              Select a manifest
            </div>
          )}

          <div className="relative min-h-0 flex-1 overflow-hidden">
            {manifestLoading ? (
              <div className="h-full bg-[#0a101a] p-5">
                <div className="space-y-2.5">
                  {Array.from({ length: 14 }).map((_, index) => (
                    <div
                      key={index}
                      className="skeleton h-2.5 rounded"
                      style={{ width: `${30 + ((index * 17) % 58)}%`, animationDelay: `${index * 30}ms` }}
                    />
                  ))}
                </div>
              </div>
            ) : manifestError ? (
              <div className="p-4">
                <ErrorNotice
                  message={manifestError}
                  onRetry={() => {
                    if (selectedId) {
                      manifestCache.current.delete(selectedId)
                      setSelectedId(null)
                      window.setTimeout(() => setSelectedId(selectedId), 0)
                    }
                  }}
                />
              </div>
            ) : manifest ? (
              <YamlViewer value={manifest.yaml} />
            ) : (
              <div className="flex h-full items-center justify-center text-[11px] text-faint">
                Choose a manifest from the library.
              </div>
            )}
          </div>

          {selectedSummary ? (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-line/60 px-3.5 py-2 text-[8.5px] text-faint">
              <div className="flex items-center gap-3">
                <span className="mono truncate">{selectedSummary.api_version}</span>
                <span>{lineCount} lines</span>
                <span>{(yaml.length / 1024).toFixed(1)} KB</span>
                {manifest?.masked ? (
                  <span className="flex items-center gap-1 text-amber/70">
                    <ShieldCheck className="h-2.5 w-2.5" /> secret values redacted
                  </span>
                ) : null}
              </div>
              <span className="mono">read-only</span>
            </div>
          ) : null}
        </section>

        <aside
          id="yaml-inspector"
          className="flex h-[540px] w-full shrink-0 flex-col border-t border-line/60 bg-[#080e17]/40 xl:h-auto xl:w-[356px] xl:border-l xl:border-t-0"
        >
          <div className="flex shrink-0 items-center justify-between border-b border-line/60 p-2.5">
            <SegmentedTabs<InspectorTab>
              value={inspectorTab}
              onChange={setInspectorTab}
              size="sm"
              options={[
                { value: 'assistant', label: 'Assistant', icon: Sparkles },
                { value: 'security', label: 'Security', icon: ShieldAlert },
              ]}
            />
            {selectedSummary ? (
              <span className="max-w-[110px] truncate text-[9px] text-faint" title={selectedSummary.name}>
                {selectedSummary.name}
              </span>
            ) : null}
          </div>

          <div className="min-h-0 flex-1">
            {selectedSummary ? (
              inspectorTab === 'assistant' ? (
                <ChatPanel
                  key={selectedSummary.id}
                  compact
                  mode="yaml"
                  resourceId={selectedSummary.id}
                  suggestions={[
                    {
                      icon: Terminal,
                      title: 'Explain this manifest',
                      prompt:
                        'Explain this manifest field by field. Highlight anything non-standard, risky, or important for production.',
                    },
                    {
                      icon: ShieldAlert,
                      title: 'Review for security issues',
                      prompt:
                        'What security issues exist in this manifest? Show the specific fields, why they matter, and a hardened version.',
                    },
                    {
                      icon: AlertTriangle,
                      title: 'What could break?',
                      prompt:
                        'What availability, reliability, or operational risks does this manifest have? Be specific and suggest fixes.',
                    },
                  ]}
                  emptyState={(send) => (
                    <div className="flex min-h-full flex-col items-center justify-center px-2 py-6 text-center">
                      <div className="relative flex h-12 w-12 items-center justify-center rounded-2xl border border-violet/20 bg-violet/[0.06]">
                        <Sparkles className="h-5 w-5 text-violet" />
                      </div>
                      <div className="mt-3 text-[13px] font-medium text-soft">Chat with this manifest</div>
                      <p className="mt-1 max-w-[260px] text-[10.5px] leading-relaxed text-faint">
                        The selected YAML is attached as context. Ask about fields, risks, or a safer version.
                      </p>
                      <div className="mt-5 w-full space-y-1.5 text-left">
                        {[
                          ['Explain the fields', 'Explain this manifest field by field. Highlight anything non-standard, risky, or important for production.'],
                          ['Review security', 'What security issues exist in this manifest? Show the specific fields, why they matter, and a hardened version.'],
                          ['Production readiness', 'Is this production-ready? What would you change before running it in production?'],
                        ].map(([title, prompt]) => (
                          <button
                            key={title}
                            type="button"
                            onClick={() => void send(prompt)}
                            className="flex w-full items-center justify-between gap-2 rounded-lg border border-line/70 bg-white/[0.015] px-2.5 py-2 text-left text-[10px] text-muted transition-colors hover:border-line-bright hover:bg-white/[0.035] hover:text-soft"
                          >
                            {title}
                            <Sparkles className="h-2.5 w-2.5 shrink-0 text-faint" />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                />
              ) : (
                <SecurityInspector
                  result={selectedScan}
                  scanning={selectedScanning}
                  error={selectedScanError}
                  onScan={() => void runResourceScan(selectedSummary.id, true)}
                />
              )
            ) : (
              <div className="flex h-full items-center justify-center px-5 text-center text-[10.5px] text-faint">
                Select a manifest to chat with it or scan it.
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  )
}
