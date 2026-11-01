import { useRef, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowRight,
  AlertTriangle,
  Eye,
  EyeOff,
  FileCode2,
  FileSearch,
  Loader2,
  LockKeyhole,
  Network,
  PlugZap,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from 'lucide-react'
import { useWorkspace } from '../context/WorkspaceContext'
import type { ConnectPayload } from '../lib/types'
import { cn } from '../lib/utils'
import { Badge, Button, ErrorNotice, Panel, SegmentedTabs, inputClass } from '../components/ui'
import { KindIcon } from '../components/KindIcon'

type Tab = 'kubeconfig' | 'token'

function Label({ children, hint }: { children: string; hint?: string }) {
  return (
    <div className="mb-1.5 flex items-center justify-between">
      <label className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted">{children}</label>
      {hint ? <span className="text-[9.5px] text-faint">{hint}</span> : null}
    </div>
  )
}

export function ConnectPage() {
  const navigate = useNavigate()
  const {
    session,
    snapshot,
    connect,
    disconnect,
    connecting,
    backendOnline,
    health,
    bootstrapped,
  } = useWorkspace()
  const [tab, setTab] = useState<Tab>('kubeconfig')
  const [kubeconfig, setKubeconfig] = useState('')
  const [context, setContext] = useState('')
  const [fileName, setFileName] = useState('')
  const [server, setServer] = useState('')
  const [token, setToken] = useState('')
  const [caCert, setCaCert] = useState('')
  const [skipTls, setSkipTls] = useState(false)
  const [namespaceScope, setNamespaceScope] = useState('')
  const [showToken, setShowToken] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [error, setError] = useState('')
  const [replacing, setReplacing] = useState(false)
  const fileRef = useRef<HTMLInputElement | null>(null)

  const isDemo = Boolean(session?.demo)
  const connected = Boolean(session) && !replacing
  const demoConnecting = connecting && isDemo
  const accessWarnings = session
    ? [...new Set([
        ...(session.access_warnings ?? []),
        ...(snapshot?.warnings ?? []).filter((warning) => /forbidden|not permitted|access denied/i.test(warning)),
      ])].slice(0, 5)
    : []

  const handleFile = async (file: File | undefined) => {
    if (!file) return
    const text = await file.text()
    setKubeconfig(text)
    setFileName(file.name)
    setError('')
  }

  const submit = async (event?: FormEvent) => {
    event?.preventDefault()
    setError('')
    if (tab === 'kubeconfig' && !kubeconfig.trim()) {
      setError('Paste a kubeconfig or choose a file from your machine.')
      return
    }
    if (tab === 'token' && (!server.trim() || !token.trim())) {
      setError('The API server URL and bearer token are both required.')
      return
    }
    const payload: ConnectPayload =
      tab === 'kubeconfig'
        ? { mode: 'kubeconfig', kubeconfig, context: context.trim() || undefined, namespaces: namespaceScope }
        : {
            mode: 'token',
            server: server.trim(),
            token: token.trim(),
            ca_cert: caCert.trim() || undefined,
            skip_tls: skipTls,
            namespaces: namespaceScope,
          }
    try {
      await connect(payload)
      navigate('/infrastructure')
    } catch (connectError) {
      setError(connectError instanceof Error ? connectError.message : 'Could not connect to the cluster.')
    }
  }

  const connectDemo = async () => {
    setError('')
    try {
      await connect({ mode: 'demo' })
      navigate('/infrastructure')
    } catch (demoError) {
      setError(demoError instanceof Error ? demoError.message : 'Could not start the demo cluster.')
    }
  }

  const handleDisconnect = async () => {
    await disconnect()
    setReplacing(false)
  }

  return (
    <div className="mx-auto max-w-[1280px] px-4 py-6 sm:px-6 sm:py-8">
      <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <div className="mb-2 flex items-center gap-2 text-[9px] font-semibold uppercase tracking-[0.18em] text-faint">
            <span className="h-1 w-4 rounded-full bg-accent/70" />
            Cluster access
          </div>
          <h2 className="text-[24px] font-semibold tracking-[-0.035em] text-ink sm:text-[27px]">
            Bring your own cluster.
          </h2>
          <p className="mt-1.5 max-w-xl text-[12.5px] leading-relaxed text-muted">
            Connect with a kubeconfig or a scoped service-account token. KubeAssist reads the cluster locally and
            never uploads credentials to a third party.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {health?.demo_only ? (
            <Badge tone="amber" dot>
              Demo-only deployment
            </Badge>
          ) : (
            <Badge tone="mint" dot>
              Local API
            </Badge>
          )}
          <Badge tone="blue" dot>
            TLS verification on by default
          </Badge>
          <Badge tone="neutral">Read-only exploration</Badge>
        </div>
        {health?.demo_only ? (
          <p className="mt-2 max-w-xl text-[12px] leading-relaxed text-muted">
            This is the public demo of KubeAssist — connecting real clusters is disabled on this server, so start
            with the built-in demo cluster below.
          </p>
        ) : null}
      </div>

      {backendOnline === false ? (
        <ErrorNotice
          className="mb-5"
          message="The local KubeAssist API is offline. Start it from the repository root with `python -m uvicorn backend.main:app --port 8000`, then retry."
          onRetry={() => window.location.reload()}
        />
      ) : null}

      {connected && session ? (
        <div className="space-y-5">
          <div className="glow-border panel-raised overflow-hidden">
            <div className="relative border-b border-line/60 bg-gradient-to-br from-mint/[0.09] via-transparent to-transparent p-5 sm:p-6">
              <div className="absolute right-7 top-7 flex h-16 w-16 items-center justify-center rounded-2xl border border-mint/15 bg-mint/[0.06]">
                <Network className="h-7 w-7 text-mint/80" />
              </div>
              <div className="flex items-center gap-2">
                <span className="flex h-2 w-2 items-center justify-center rounded-full bg-mint shadow-[0_0_12px_rgba(61,220,151,0.8)]">
                  <span className="h-2 w-2 animate-ping rounded-full bg-mint/60" />
                </span>
                <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-mint">
                  Connected
                </span>
                {session.demo ? <Badge tone="violet">Demo environment</Badge> : null}
              </div>
              <h3 className="mt-3 text-[26px] font-semibold tracking-[-0.035em] text-ink">{session.name}</h3>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
                <span>{session.provider || 'Kubernetes'}</span>
                <span className="h-1 w-1 rounded-full bg-line-bright" />
                <span className="mono text-[10px]">{session.version}</span>
                <span className="h-1 w-1 rounded-full bg-line-bright" />
                <span className="mono max-w-[340px] truncate text-[10px] text-faint">{session.server}</span>
              </div>
              <div className="mt-5 flex flex-wrap gap-2">
                <Button variant="primary" icon={Network} onClick={() => navigate('/infrastructure')}>
                  Explore infrastructure
                </Button>
                <Button variant="secondary" icon={FileCode2} onClick={() => navigate('/yaml')}>
                  Open YAML Lab
                </Button>
                <Button
                  variant="secondary"
                  icon={ShieldAlert}
                  onClick={() => navigate('/security')}
                >
                  Security scan
                </Button>
                <Button variant="ghost" onClick={() => setReplacing(true)}>
                  Replace connection
                </Button>
                <Button variant="ghost" className="text-faint hover:text-danger" onClick={() => void handleDisconnect()}>
                  Disconnect
                </Button>
              </div>
            </div>
            <div className="grid grid-cols-2 divide-x divide-line/60 sm:grid-cols-4">
              {[
                ['Nodes', snapshot?.stats.nodes ?? session.nodes ?? '—'],
                ['Namespaces', snapshot?.stats.namespaces ?? session.namespaces ?? '—'],
                ['Pods', snapshot?.stats.pods ?? '—'],
                ['Manifests', snapshot?.stats.resources ?? '—'],
              ].map(([label, value]) => (
                <div key={label} className="px-5 py-4">
                  <div className="text-[9px] font-semibold uppercase tracking-[0.15em] text-faint">{label}</div>
                  <div className="mono mt-1 text-[18px] font-medium text-ink">{value}</div>
                </div>
              ))}
            </div>
          </div>

          {accessWarnings.length ? (
            <div className="flex items-start gap-3 rounded-xl border border-amber/25 bg-amber/[0.06] px-4 py-3">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber" />
              <div className="min-w-0">
                <div className="text-[12px] font-medium text-amber">Connected with limited permissions</div>
                <ul className="mt-1 space-y-1 text-[11px] leading-relaxed text-soft">
                  {accessWarnings.map((warning) => <li key={warning}>{warning}</li>)}
                </ul>
              </div>
            </div>
          ) : null}

          <div className="grid gap-4 lg:grid-cols-3">
            <Panel className="p-5 lg:col-span-2">
              <div className="flex items-center gap-2">
                <LockKeyhole className="h-4 w-4 text-mint" />
                <h3 className="text-[13px] font-medium text-ink">How this connection is handled</h3>
              </div>
              <div className="mt-3 grid gap-3 text-[11.5px] leading-relaxed text-muted sm:grid-cols-2">
                <p>
                  Credentials live in the local API process memory only. They are not written to disk by
                  KubeAssist and are discarded when the API restarts.
                </p>
                <p>
                  Secret values are masked before they reach the browser or a language model. KubeAssist reads
                  resource metadata and manifests; it does not execute changes.
                </p>
              </div>
            </Panel>
            <Panel className="p-5">
              <div className="text-[9px] font-semibold uppercase tracking-[0.15em] text-faint">AI runtime</div>
              <div className="mt-2 flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[#9dbdff]" />
                <span className="text-[12px] text-soft">
                  {health?.groq?.configured ? `Groq · ${health.groq.model}` : health?.hf.ok ? `HF Space · ${health.hf.model}` : 'AI offline'}
                </span>
              </div>
              <p className="mt-2 text-[10.5px] leading-relaxed text-faint">
                {health?.groq?.configured
                  ? 'Chat uses Groq. The API key and Kubernetes credentials stay in this backend; chat context and the minimum read-only results needed for answers are sent to Groq.'
                  : `Inference runs through the HF ZeroGPU Space at huggingface.co/spaces/${health?.hf.host || 'model'}.`}
              </p>
            </Panel>
          </div>
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[1.45fr_0.9fr]">
          <Panel raised className="relative overflow-hidden p-5 sm:p-6">
            <div className="pointer-events-none absolute -right-20 -top-24 h-52 w-52 rounded-full bg-accent/10 blur-3xl" />
            <div className="relative">
              <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                <SegmentedTabs<Tab>
                  value={tab}
                  onChange={(next) => {
                    setTab(next)
                    setError('')
                  }}
                  options={[
                    { value: 'kubeconfig', label: 'Kubeconfig', icon: FileCode2 },
                    { value: 'token', label: 'API server', icon: Server },
                  ]}
                />
                <span className="flex items-center gap-1.5 text-[9.5px] text-faint">
                  <LockKeyhole className="h-3 w-3 text-mint/70" />
                  encrypted transport
                </span>
              </div>

              <form onSubmit={(event) => void submit(event)}>
                {tab === 'kubeconfig' ? (
                  <div className="space-y-4">
                    <div>
                      <div className="mb-1.5 flex items-center justify-between">
                        <label className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted">
                          Kubeconfig
                        </label>
                        <button
                          type="button"
                          onClick={() => fileRef.current?.click()}
                          className="flex items-center gap-1 text-[10px] font-medium text-[#8fb5ff] hover:text-[#b3ccff]"
                        >
                          <Upload className="h-3 w-3" />
                          Choose file
                        </button>
                        <input
                          ref={fileRef}
                          type="file"
                          accept=".yaml,.yml,.config,.txt,text/*"
                          className="hidden"
                          onChange={(event) => void handleFile(event.target.files?.[0])}
                        />
                      </div>
                      <div className="relative overflow-hidden rounded-xl border border-line bg-black/25 transition-colors focus-within:border-accent/40">
                        <textarea
                          value={kubeconfig}
                          onChange={(event) => {
                            setKubeconfig(event.target.value)
                            setFileName('')
                          }}
                          spellCheck={false}
                          rows={12}
                          placeholder={`apiVersion: v1\nkind: Config\nclusters:\n  - name: production\n    cluster:\n      server: https://api.example.com:6443\n...`}
                          className="mono w-full resize-none bg-transparent px-3.5 py-3 text-[11px] leading-[1.7] text-[#c7d5e8] outline-none placeholder:text-[#33445c]"
                        />
                        {fileName ? (
                          <div className="absolute bottom-2 right-2 flex items-center gap-1.5 rounded-md border border-line bg-panel px-2 py-1 text-[9.5px] text-muted">
                            <FileCode2 className="h-2.5 w-2.5" />
                            {fileName}
                            <button
                              type="button"
                              onClick={() => {
                                setFileName('')
                                setKubeconfig('')
                              }}
                              className="text-faint hover:text-ink"
                              aria-label="Clear kubeconfig"
                            >
                              <X className="h-2.5 w-2.5" />
                            </button>
                          </div>
                        ) : null}
                      </div>
                      <div className="mt-1.5 flex items-center justify-between text-[9.5px] text-faint">
                        <span>Paste the file or drop it in. Multi-context files are supported.</span>
                        {kubeconfig ? <span className="mono">{kubeconfig.length.toLocaleString()} chars</span> : null}
                      </div>
                    </div>
                    <div>
                      <Label hint="optional">Context name</Label>
                      <input
                        value={context}
                        onChange={(event) => setContext(event.target.value)}
                        placeholder="Uses current-context when left blank"
                        className={inputClass}
                        autoComplete="off"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div>
                      <Label hint="https://host:6443">API server URL</Label>
                      <input
                        value={server}
                        onChange={(event) => setServer(event.target.value)}
                        placeholder="https://api.production.example.com:6443"
                        className={cn(inputClass, 'mono text-[11.5px]')}
                        autoComplete="off"
                        spellCheck={false}
                      />
                    </div>
                    <div>
                      <Label hint="required">Bearer token</Label>
                      <div className="relative">
                        <input
                          type={showToken ? 'text' : 'password'}
                          value={token}
                          onChange={(event) => setToken(event.target.value)}
                          placeholder="eyJhbGciOiJSUzI1NiIs…"
                          className={cn(inputClass, 'mono pr-11 text-[11.5px]')}
                          autoComplete="off"
                          spellCheck={false}
                        />
                        <button
                          type="button"
                          onClick={() => setShowToken((value) => !value)}
                          className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-faint hover:bg-white/5 hover:text-soft"
                          aria-label={showToken ? 'Hide token' : 'Show token'}
                        >
                          {showToken ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                      <p className="mt-1.5 text-[9.5px] leading-relaxed text-faint">
                        Use a dedicated ServiceAccount token with get/list/watch access. KubeAssist never needs
                        write permissions.
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => setShowAdvanced((value) => !value)}
                      className="flex items-center gap-1.5 text-[10px] font-medium text-muted hover:text-soft"
                    >
                      <span className={cn('transition-transform', showAdvanced && 'rotate-90')}>›</span>
                      Advanced TLS options
                    </button>

                    {showAdvanced ? (
                      <div className="animate-fade-in space-y-3 rounded-xl border border-line bg-black/15 p-3">
                        <div>
                          <Label hint="optional">Cluster CA certificate (PEM)</Label>
                          <textarea
                            value={caCert}
                            onChange={(event) => setCaCert(event.target.value)}
                            rows={4}
                            spellCheck={false}
                            placeholder="-----BEGIN CERTIFICATE-----"
                            className="mono w-full resize-none rounded-lg border border-line bg-black/25 px-3 py-2 text-[10.5px] leading-relaxed text-soft outline-none focus:border-accent/40 placeholder:text-faint"
                          />
                        </div>
                        <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-amber/15 bg-amber/[0.04] p-2.5">
                          <input
                            type="checkbox"
                            checked={skipTls}
                            onChange={(event) => setSkipTls(event.target.checked)}
                            className="mt-0.5 h-3.5 w-3.5 rounded border-line accent-[#6091ff]"
                          />
                          <span>
                            <span className="block text-[10.5px] font-medium text-amber/90">Skip TLS verification</span>
                            <span className="mt-0.5 block text-[9.5px] leading-relaxed text-faint">
                              Only for lab clusters with self-signed certificates. Connects are vulnerable to
                              interception.
                            </span>
                          </span>
                        </label>
                      </div>
                    ) : null}
                  </div>
                )}

                <div className="mt-4">
                  <Label hint="optional · restricted OpenShift accounts">Namespaces / projects</Label>
                  <input
                    value={namespaceScope}
                    onChange={(event) => setNamespaceScope(event.target.value)}
                    placeholder="team-a, payments"
                    className={cn(inputClass, 'mono text-[11.5px]')}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <p className="mt-1.5 text-[9.5px] leading-relaxed text-faint">
                    Leave blank to discover projects automatically. Enter names if your account cannot list projects or namespaces cluster-wide.
                  </p>
                </div>

                {error ? <ErrorNotice className="mt-4" message={error} /> : null}

                <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-1.5 text-[9.5px] text-faint">
                    <ShieldCheck className="h-3 w-3 text-mint/70" />
                    Verification runs against the live API
                  </div>
                  <div className="flex gap-2">
                    {replacing ? (
                      <Button type="button" variant="ghost" onClick={() => setReplacing(false)}>
                        Cancel
                      </Button>
                    ) : null}
                    <Button
                      type="submit"
                      variant="primary"
                      icon={connecting ? undefined : PlugZap}
                      loading={connecting && !isDemo}
                      disabled={connecting}
                    >
                      Connect & verify
                    </Button>
                  </div>
                </div>
              </form>
            </div>
          </Panel>

          <div className="space-y-4">
            <div className="panel-raised relative overflow-hidden p-5">
              <div className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-violet/10 blur-3xl" />
              <div className="relative">
                <div className="flex items-center justify-between">
                  <Badge tone="violet" dot>
                    No cluster? No problem
                  </Badge>
                  <Network className="h-4 w-4 text-violet/70" />
                </div>
                <h3 className="mt-3 text-[15px] font-semibold tracking-[-0.02em] text-ink">
                  Explore the Northstar demo
                </h3>
                <p className="mt-1.5 text-[11.5px] leading-relaxed text-muted">
                  A realistic production cluster with 3 nodes, 4 namespaces, 19 pods and a few deliberate
                  security issues waiting to be found.
                </p>

                <div className="mt-4 space-y-1.5">
                  {[
                    ['Namespace', 'shop', '2 issues', 'bg-amber'],
                    ['Namespace', 'payments', 'critical', 'bg-danger'],
                    ['Namespace', 'observability', 'degraded', 'bg-danger'],
                    ['Namespace', 'platform', 'healthy', 'bg-mint'],
                  ].map(([kind, name, state, dot]) => (
                    <div
                      key={name}
                      className="flex items-center gap-2.5 rounded-lg border border-line/70 bg-black/15 px-2.5 py-2"
                    >
                      <KindIcon kind={kind} size={13} />
                      <span className="mono flex-1 truncate text-[10.5px] text-soft">{name}</span>
                      <span className="flex items-center gap-1.5 text-[9.5px] text-faint">
                        <span className={cn('h-1 w-1 rounded-full', dot)} />
                        {state}
                      </span>
                    </div>
                  ))}
                </div>

                <Button
                  variant="secondary"
                  icon={demoConnecting ? undefined : ArrowRight}
                  loading={demoConnecting}
                  disabled={connecting}
                  onClick={() => void connectDemo()}
                  className="mt-4 w-full justify-between"
                >
                  Launch demo cluster
                  <span className="mono text-[9px] text-faint">no credentials</span>
                </Button>
              </div>
            </div>

            <Panel className="p-5">
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-faint">What you unlock</h3>
              <div className="mt-3 space-y-3">
                {[
                  [Network, 'Live topology', 'Workloads, services, and real traffic paths as a graph.'],
                  [Sparkles, 'Grounded chat', 'AI answers that cite your actual resources and health.'],
                  [FileSearch, 'YAML Lab', 'Every manifest, searchable, explainable, and scannable.'],
                  [ShieldAlert, 'Security posture', 'One-click deterministic misconfiguration findings.'],
                ].map(([Icon, title, description]) => {
                  const IconComponent = Icon as typeof Network
                  return (
                    <div key={String(title)} className="flex items-start gap-2.5">
                      <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-line bg-white/[0.025]">
                        <IconComponent className="h-3 w-3 text-[#8fb5ff]" />
                      </span>
                      <div>
                        <div className="text-[11.5px] font-medium text-soft">{String(title)}</div>
                        <div className="mt-0.5 text-[10px] leading-relaxed text-faint">{String(description)}</div>
                      </div>
                    </div>
                  )
                })}
              </div>
            </Panel>

            <div className="flex items-start gap-2.5 rounded-xl border border-line/70 bg-white/[0.015] p-3.5">
              <LockKeyhole className="mt-0.5 h-3.5 w-3.5 shrink-0 text-mint/70" />
              <p className="text-[10px] leading-relaxed text-faint">
                Credentials stay in this API process. Secret values are redacted before reaching the browser or
                the model. No telemetry, no cloud inference.
              </p>
            </div>
          </div>
        </div>
      )}

      {!session && !bootstrapped ? (
        <div className="mt-8 flex items-center justify-center gap-2 text-[11px] text-faint">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Checking local API…
        </div>
      ) : null}
    </div>
  )
}
