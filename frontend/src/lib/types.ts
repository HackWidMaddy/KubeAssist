export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info'
export type HealthState = 'healthy' | 'warning' | 'degraded' | 'neutral'

export interface HfSpaceHealth {
  ok: boolean
  host: string
  configured_model: string
  model: string
  models: string[]
  error: string
}

export interface HealthInfo {
  status: string
  version: string
  hf: HfSpaceHealth
  groq?: { configured: boolean; key_count?: number; model: string; models?: string[] }
  docs_index: boolean
  demo_only?: boolean
}

export interface SessionInfo {
  id: string
  mode: 'demo' | 'kubeconfig' | 'token'
  name: string
  server: string
  version: string
  provider: string
  nodes?: number | null
  namespaces?: number | null
  access_warnings?: string[]
  connected: boolean
  demo: boolean
}

export interface ConnectPayload {
  mode: 'demo' | 'kubeconfig' | 'token'
  name?: string
  kubeconfig?: string
  context?: string
  server?: string
  token?: string
  ca_cert?: string
  skip_tls?: boolean
  namespaces?: string
}

export interface ClusterMeta {
  name: string
  server: string
  version: string
  provider: string
  nodes?: number
  namespaces?: number
  pods?: number
  resources?: number
  connected_at?: string
}

export interface NodeInfo {
  name: string
  status: string
  roles: string[]
  version: string
  os: string
  cpu: string
  memory: string
  pods: number
  pod_capacity: string
  internal_ip: string
  created: string
  schedulable: boolean
}

export interface NamespaceInfo {
  name: string
  status: string
  health: HealthState
  pods: number
  ready_pods: number
  workloads: number
  labels: Record<string, string>
  created: string
}

export interface Stats {
  nodes: number
  ready_nodes: number
  namespaces: number
  pods: number
  ready_pods: number
  workloads: number
  ready_workloads: number
  services: number
  ingresses: number
  configmaps: number
  secrets: number
  network_policies: number
  resources: number
  unhealthy: number
  health_score: number | null
}

export interface GraphNodeModel {
  id: string
  kind: string
  label: string
  namespace: string
  status: HealthState
  meta: Record<string, string>
  resource_id: string | null
}

export interface GraphEdgeModel {
  id: string
  source: string
  target: string
  kind: 'contains' | 'exposes' | 'routes' | string
}

export interface GraphModel {
  nodes: GraphNodeModel[]
  edges: GraphEdgeModel[]
}

export interface ResourceSummary {
  id: string
  kind: string
  api_version: string
  namespace: string
  name: string
  health: HealthState
  images: string[]
  labels: Record<string, string>
  created: string
  summary: string
  size: number
}

export interface ClusterEvent {
  namespace: string
  object: string
  kind: string
  reason: string
  message: string
  count: number
  last_seen: string
}

export interface UnhealthyWorkload {
  name: string
  namespace: string
  kind: string
  state: string
}

export interface Snapshot {
  cluster: ClusterMeta
  collected_at: string
  nodes: NodeInfo[]
  namespaces: NamespaceInfo[]
  stats: Stats
  graph: GraphModel
  resources: ResourceSummary[]
  unhealthy: UnhealthyWorkload[]
  warnings: string[]
  events: ClusterEvent[]
  is_demo?: boolean
}

export interface ManifestResponse {
  resource: ResourceSummary | null
  yaml: string
  masked: boolean
}

export interface FindingResource {
  id: string
  kind: string
  namespace: string
  name: string
}

export interface Finding {
  id: string
  rule_id: string
  title: string
  severity: Severity
  category: string
  description: string
  evidence: string
  remediation: string
  references: string[]
  resource: FindingResource
}

export interface ScanSummary {
  critical: number
  high: number
  medium: number
  low: number
  info: number
  total: number
  risk_score: number
  grade: string
}

export interface CountRow {
  count: number
}

export interface ScanResult {
  scanned_at: string
  scope: {
    resources: number
    cluster: string
    mode: string
  }
  summary: ScanSummary
  by_category: Array<{ category: string; count: number }>
  by_kind: Array<{ kind: string; count: number }>
  by_namespace: Array<{ namespace: string; count: number }>
  findings: Finding[]
}

export interface BriefResult {
  summary: string
  model: string
  offline: boolean
  error?: string
  generated_at: string
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  thinking?: string
  model?: string
  offline?: boolean
  error?: string
  activity?: string[]
  createdAt: number
}

export interface ChatStreamMeta {
  model?: string
  offline?: boolean
  mode?: string
  context?: string
  activity?: string
}

export interface ChatStreamInput {
  messages: Array<{ role: 'user' | 'assistant'; content: string }>
  mode: 'general' | 'cluster' | 'yaml'
  resourceId?: string
  provider?: 'groq' | 'hf'
  model?: string
}
