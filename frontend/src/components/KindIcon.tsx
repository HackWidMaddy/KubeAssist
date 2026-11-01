import {
  Activity,
  Box,
  Boxes,
  Clock,
  Cpu,
  Database,
  FileCode2,
  FileCog,
  FolderTree,
  Gauge,
  Globe2,
  HardDrive,
  KeyRound,
  Layers,
  Link2,
  Network,
  Play,
  Server,
  Shield,
  ShieldCheck,
  UserRound,
  type LucideIcon,
} from 'lucide-react'
import { cn } from '../lib/utils'

export interface KindMeta {
  icon: LucideIcon
  color: string
  bg: string
  border: string
  tile: string
}

const DEFAULT_META: KindMeta = {
  icon: FileCode2,
  color: 'text-muted',
  bg: 'bg-white/[0.04]',
  border: 'border-white/10',
  tile: 'from-slate-400/20 to-slate-500/5 text-slate-300',
}

export const KIND_META: Record<string, KindMeta> = {
  Cluster: {
    icon: Boxes,
    color: 'text-[#9dbdff]',
    bg: 'bg-accent/10',
    border: 'border-accent/25',
    tile: 'from-[#6998ff]/30 to-[#3e6ff0]/10 text-[#a8c4ff]',
  },
  Namespace: {
    icon: FolderTree,
    color: 'text-violet',
    bg: 'bg-violet/10',
    border: 'border-violet/20',
    tile: 'from-violet/25 to-violet/5 text-violet',
  },
  Node: {
    icon: Cpu,
    color: 'text-sky-300',
    bg: 'bg-sky-400/10',
    border: 'border-sky-400/20',
    tile: 'from-sky-400/25 to-sky-500/5 text-sky-300',
  },
  Deployment: {
    icon: Layers,
    color: 'text-[#82aaff]',
    bg: 'bg-accent/10',
    border: 'border-accent/20',
    tile: 'from-accent/25 to-accent/5 text-[#9dbdff]',
  },
  StatefulSet: {
    icon: Database,
    color: 'text-teal',
    bg: 'bg-teal/10',
    border: 'border-teal/20',
    tile: 'from-teal/25 to-teal/5 text-teal',
  },
  DaemonSet: {
    icon: Server,
    color: 'text-cyan-300',
    bg: 'bg-cyan-400/10',
    border: 'border-cyan-400/20',
    tile: 'from-cyan-400/25 to-cyan-500/5 text-cyan-300',
  },
  Job: {
    icon: Play,
    color: 'text-lime-300',
    bg: 'bg-lime-400/10',
    border: 'border-lime-400/20',
    tile: 'from-lime-400/25 to-lime-500/5 text-lime-300',
  },
  CronJob: {
    icon: Clock,
    color: 'text-amber',
    bg: 'bg-amber/10',
    border: 'border-amber/20',
    tile: 'from-amber/25 to-amber/5 text-amber',
  },
  Pod: {
    icon: Box,
    color: 'text-[#9dbdff]',
    bg: 'bg-accent/10',
    border: 'border-accent/15',
    tile: 'from-accent/20 to-accent/5 text-[#9dbdff]',
  },
  Service: {
    icon: Network,
    color: 'text-mint',
    bg: 'bg-mint/10',
    border: 'border-mint/20',
    tile: 'from-mint/25 to-mint/5 text-mint',
  },
  Ingress: {
    icon: Globe2,
    color: 'text-violet',
    bg: 'bg-violet/10',
    border: 'border-violet/20',
    tile: 'from-violet/25 to-violet/5 text-violet',
  },
  NetworkPolicy: {
    icon: Shield,
    color: 'text-teal',
    bg: 'bg-teal/10',
    border: 'border-teal/20',
    tile: 'from-teal/25 to-teal/5 text-teal',
  },
  ConfigMap: {
    icon: FileCog,
    color: 'text-slate-300',
    bg: 'bg-white/[0.04]',
    border: 'border-white/10',
    tile: 'from-slate-300/20 to-slate-400/5 text-slate-300',
  },
  Secret: {
    icon: KeyRound,
    color: 'text-amber',
    bg: 'bg-amber/10',
    border: 'border-amber/20',
    tile: 'from-amber/25 to-amber/5 text-amber',
  },
  ServiceAccount: {
    icon: UserRound,
    color: 'text-sky-300',
    bg: 'bg-sky-400/10',
    border: 'border-sky-400/20',
    tile: 'from-sky-400/25 to-sky-500/5 text-sky-300',
  },
  Role: {
    icon: ShieldCheck,
    color: 'text-rose-300',
    bg: 'bg-rose-400/10',
    border: 'border-rose-400/20',
    tile: 'from-rose-400/25 to-rose-500/5 text-rose-300',
  },
  ClusterRole: {
    icon: ShieldCheck,
    color: 'text-rose-300',
    bg: 'bg-rose-400/10',
    border: 'border-rose-400/20',
    tile: 'from-rose-400/25 to-rose-500/5 text-rose-300',
  },
  RoleBinding: {
    icon: Link2,
    color: 'text-rose-300',
    bg: 'bg-rose-400/10',
    border: 'border-rose-400/20',
    tile: 'from-rose-400/20 to-rose-500/5 text-rose-300',
  },
  ClusterRoleBinding: {
    icon: Link2,
    color: 'text-rose-300',
    bg: 'bg-rose-400/10',
    border: 'border-rose-400/20',
    tile: 'from-rose-400/20 to-rose-500/5 text-rose-300',
  },
  PersistentVolumeClaim: {
    icon: HardDrive,
    color: 'text-teal',
    bg: 'bg-teal/10',
    border: 'border-teal/20',
    tile: 'from-teal/20 to-teal/5 text-teal',
  },
  PersistentVolume: {
    icon: HardDrive,
    color: 'text-teal',
    bg: 'bg-teal/10',
    border: 'border-teal/20',
    tile: 'from-teal/20 to-teal/5 text-teal',
  },
  HorizontalPodAutoscaler: {
    icon: Gauge,
    color: 'text-orange',
    bg: 'bg-orange/10',
    border: 'border-orange/20',
    tile: 'from-orange/25 to-orange/5 text-orange',
  },
  PodDisruptionBudget: {
    icon: Activity,
    color: 'text-amber',
    bg: 'bg-amber/10',
    border: 'border-amber/20',
    tile: 'from-amber/20 to-amber/5 text-amber',
  },
}

export function kindMeta(kind: string): KindMeta {
  return KIND_META[kind] ?? DEFAULT_META
}

export function KindIcon({
  kind,
  className,
  size = 16,
}: {
  kind: string
  className?: string
  size?: number
}) {
  const meta = kindMeta(kind)
  const Icon = meta.icon
  return <Icon className={cn(meta.color, className)} style={{ width: size, height: size }} />
}

export function KindTile({
  kind,
  size = 'md',
  className,
}: {
  kind: string
  size?: 'sm' | 'md' | 'lg'
  className?: string
}) {
  const meta = kindMeta(kind)
  const Icon = meta.icon
  const box = size === 'sm' ? 'h-7 w-7 rounded-lg' : size === 'lg' ? 'h-10 w-10 rounded-xl' : 'h-8 w-8 rounded-lg'
  const icon = size === 'sm' ? 13 : size === 'lg' ? 19 : 15
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center justify-center border border-white/[0.07] bg-gradient-to-br',
        box,
        meta.tile,
        className,
      )}
    >
      <Icon style={{ width: icon, height: icon }} />
    </span>
  )
}
