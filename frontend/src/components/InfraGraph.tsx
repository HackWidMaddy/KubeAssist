import { useEffect, useMemo } from 'react'
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react'
import dagre from 'dagre'
import { cn, HEALTH_STYLE } from '../lib/utils'
import type { GraphModel, HealthState } from '../lib/types'
import { KindTile, kindMeta } from './KindIcon'

interface KubeNodeData extends Record<string, unknown> {
  kind: string
  label: string
  namespace: string
  status: HealthState
  meta: Record<string, string>
  resourceId: string | null
  compact: boolean
}

type KubeNode = Node<KubeNodeData, 'kube'>

const NODE_SIZE: Record<string, { width: number; height: number }> = {
  Cluster: { width: 212, height: 64 },
  Namespace: { width: 172, height: 52 },
  Deployment: { width: 200, height: 58 },
  StatefulSet: { width: 200, height: 58 },
  DaemonSet: { width: 200, height: 58 },
  CronJob: { width: 200, height: 58 },
  Job: { width: 200, height: 58 },
  Service: { width: 178, height: 54 },
  Ingress: { width: 178, height: 54 },
}

const NODE_SIZE_DETAILED: Record<string, { width: number; height: number }> = {
  Cluster: { width: 226, height: 82 },
  Namespace: { width: 190, height: 66 },
  Deployment: { width: 222, height: 80 },
  StatefulSet: { width: 222, height: 80 },
  DaemonSet: { width: 222, height: 80 },
  CronJob: { width: 222, height: 80 },
  Job: { width: 222, height: 80 },
  Service: { width: 198, height: 70 },
  Ingress: { width: 198, height: 70 },
}

function nodeSize(kind: string, compact: boolean) {
  if (!compact) return NODE_SIZE_DETAILED[kind] ?? { width: 210, height: 74 }
  return NODE_SIZE[kind] ?? { width: 194, height: 56 }
}

const EDGE_STYLE: Record<string, { stroke: string; dash?: string; opacity: number }> = {
  contains: { stroke: '#2a3b52', opacity: 0.7 },
  exposes: { stroke: '#2dd4bf', opacity: 0.55 },
  routes: { stroke: '#b49cff', opacity: 0.72, dash: '5 5' },
}

function graphAccent(kind: string) {
  return kindMeta(kind).color
}

function KubeGraphNode({ data, selected }: NodeProps<KubeNode>) {
  const meta = kindMeta(data.kind)
  const status = HEALTH_STYLE[data.status]
  const size = nodeSize(data.kind, data.compact)
  const chips = data.compact
    ? []
    : Object.entries(data.meta).filter(([, value]) => Boolean(value)).slice(0, 2)

  return (
    <div
      className={cn(
        'kube-node-shell group relative rounded-[13px] border border-line bg-[#0a121e]/95 px-3 py-2.5 shadow-[0_18px_40px_-22px_rgba(0,0,0,0.95)] backdrop-blur-sm transition-colors',
        selected && 'border-accent/70',
      )}
      style={{ width: size.width }}
      title={`${data.kind} ${data.namespace ? `${data.namespace}/` : ''}${data.label}`}
    >
      <Handle type="target" position={Position.Left} className="!h-px !w-px !border-0 !bg-transparent !opacity-0" />
      <Handle type="source" position={Position.Right} className="!h-px !w-px !border-0 !bg-transparent !opacity-0" />
      <div
        className={cn(
          'absolute inset-x-3 top-0 h-px bg-gradient-to-r opacity-80',
          data.kind === 'Ingress'
            ? 'from-violet/60 via-violet/10 to-transparent'
            : data.kind === 'Service'
              ? 'from-teal/60 via-teal/10 to-transparent'
              : data.kind === 'Namespace'
                ? 'from-violet/45 via-violet/5 to-transparent'
                : 'from-accent/50 via-accent/5 to-transparent',
        )}
      />
      <div className="flex items-center gap-2.5">
        <KindTile kind={data.kind} size="sm" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[11.5px] font-medium tracking-[-0.01em] text-[#e1eaf7]">
              {data.label}
            </span>
            <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', status.dot)} title={status.label} />
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[8.5px] font-medium uppercase tracking-[0.1em]">
            <span className={meta.color}>{data.kind}</span>
            {data.namespace ? (
              <>
                <span className="text-[#33445c]">/</span>
                <span className="truncate text-faint">{data.namespace}</span>
              </>
            ) : null}
          </div>
        </div>
      </div>
      {chips.length ? (
        <div className="mt-2 flex min-w-0 items-center gap-1.5">
          {chips.map(([key, value]) => (
            <span
              key={key}
              className="mono min-w-0 truncate rounded border border-white/[0.055] bg-white/[0.025] px-1.5 py-0.5 text-[8.5px] text-[#7f92ab]"
            >
              {value}
            </span>
          ))}
        </div>
      ) : (
        !data.compact ? <div className="mt-2 h-[17px]" /> : null
      )}
    </div>
  )
}

function layoutGraph(graph: GraphModel, namespace: string): { nodes: KubeNode[]; edges: Edge[] } {
  const allowed = new Set<string>(['cluster'])
  const nodes = graph.nodes.filter((node) => {
    if (node.id === 'cluster') return true
    if (namespace === 'all') return true
    return node.namespace === namespace
  })
  for (const node of nodes) allowed.add(node.id)
  const edges = graph.edges.filter((edge) => allowed.has(edge.source) && allowed.has(edge.target))

  const compact = nodes.length > 14
  const dagreGraph = new dagre.graphlib.Graph()
  dagreGraph.setDefaultEdgeLabel(() => ({}))
  dagreGraph.setGraph({
    rankdir: 'LR',
    nodesep: compact ? 14 : 34,
    ranksep: compact ? 66 : 88,
    marginx: 24,
    marginy: 24,
  })
  for (const node of nodes) {
    const size = nodeSize(node.kind, compact)
    dagreGraph.setNode(node.id, { width: size.width, height: size.height })
  }
  for (const edge of edges) dagreGraph.setEdge(edge.source, edge.target)
  dagre.layout(dagreGraph)

  const positioned: KubeNode[] = nodes.map((node) => {
    const size = nodeSize(node.kind, compact)
    const position = dagreGraph.node(node.id)
    return {
      id: node.id,
      type: 'kube',
      position: {
        x: (position?.x ?? 0) - size.width / 2,
        y: (position?.y ?? 0) - size.height / 2,
      },
      data: {
        kind: node.kind,
        label: node.label,
        namespace: node.namespace,
        status: node.status,
        meta: node.meta,
        resourceId: node.resource_id,
        compact,
      },
      draggable: false,
      selectable: true,
      focusable: false,
    }
  })

  return {
    nodes: positioned,
    edges: edges.map((edge) => {
      const style = EDGE_STYLE[edge.kind] ?? EDGE_STYLE.contains
      return {
        id: edge.id,
        source: edge.source,
        target: edge.target,
        type: 'smoothstep',
        style: {
          stroke: style.stroke,
          strokeWidth: edge.kind === 'contains' ? 1.1 : 1.4,
          opacity: style.opacity,
          strokeDasharray: style.dash,
        },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          width: 11,
          height: 11,
          color: style.stroke,
        },
        selectable: false,
        focusable: false,
      } satisfies Edge
    }),
  }
}

const miniMapColor = (node: Node) => {
  const kind = (node.data as KubeNodeData | undefined)?.kind
  const status = (node.data as KubeNodeData | undefined)?.status
  if (status === 'degraded') return '#fb7185'
  if (kind === 'Cluster') return '#6091ff'
  if (kind === 'Namespace') return '#b49cff'
  if (kind === 'Service') return '#2dd4bf'
  if (kind === 'Ingress') return '#b49cff'
  return '#3e6ff0'
}

function Flow({
  graph,
  namespace,
  selectedId,
  onSelect,
}: {
  graph: GraphModel
  namespace: string
  selectedId: string | null
  onSelect: (id: string | null) => void
}) {
  const { fitView } = useReactFlow()
  const layout = useMemo(() => layoutGraph(graph, namespace), [graph, namespace])

  const edges = useMemo(() => {
    if (!selectedId) return layout.edges
    return layout.edges.map((edge) => {
      const connected = edge.source === selectedId || edge.target === selectedId
      return {
        ...edge,
        style: {
          ...edge.style,
          opacity: connected ? 0.95 : 0.12,
          strokeWidth: connected ? 2 : 1,
        },
      }
    })
  }, [layout.edges, selectedId])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fitView({ padding: 0.12, duration: 500, maxZoom: 1.05, minZoom: 0.42 })
    }, 80)
    return () => window.clearTimeout(timer)
  }, [layout.nodes, fitView])

  return (
    <ReactFlow
      nodes={layout.nodes}
      edges={edges}
      nodeTypes={{ kube: KubeGraphNode }}
      onNodeClick={(_, node) => onSelect(node.id)}
      onPaneClick={() => onSelect(null)}
      fitView
      minZoom={0.2}
      maxZoom={1.5}
      nodesDraggable={false}
      nodesConnectable={false}
      nodesFocusable={false}
      edgesFocusable={false}
      elementsSelectable
      proOptions={{ hideAttribution: true }}
      className="kube-flow"
    >
      <Background variant={BackgroundVariant.Dots} gap={24} size={1.15} color="#223047" />
      <Controls showInteractive={false} position="bottom-left" />
      <MiniMap
        nodeColor={miniMapColor}
        maskColor="rgba(5,9,16,0.82)"
        pannable
        zoomable
        position="bottom-right"
        style={{ width: 116, height: 78 }}
      />
    </ReactFlow>
  )
}

export function InfraGraph({
  graph,
  namespace,
  selectedId,
  onSelect,
}: {
  graph: GraphModel
  namespace: string
  selectedId: string | null
  onSelect: (id: string | null) => void
}) {
  return (
    <ReactFlowProvider>
      <Flow graph={graph} namespace={namespace} selectedId={selectedId} onSelect={onSelect} />
    </ReactFlowProvider>
  )
}

export function GraphLegend() {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[9px] text-faint">
      <span className="flex items-center gap-1.5">
        <span className="h-1.5 w-1.5 rounded-full bg-[#3e6ff0]" /> Workload
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-1.5 w-1.5 rounded-full bg-teal" /> Service
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-1.5 w-1.5 rounded-full bg-violet" /> Ingress
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-1.5 w-1.5 rounded-full bg-danger" /> Degraded
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-px w-4 bg-[#3e6ff0]/60" /> contains
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-px w-4 bg-teal/60" /> exposes
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-px w-4 border-t border-dashed border-violet/60" /> routes
      </span>
    </div>
  )
}

export function graphNodeAccent(kind: string) {
  return graphAccent(kind)
}
