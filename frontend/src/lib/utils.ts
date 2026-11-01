import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'
import type { HealthState, Severity } from './types'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function timeAgo(value: string | number | undefined | null): string {
  if (!value) return '—'
  const date = typeof value === 'number' ? new Date(value) : new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  const seconds = Math.round((Date.now() - date.getTime()) / 1000)
  if (seconds < 0) return 'just now'
  if (seconds < 45) return `${seconds}s ago`
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h ago`
  if (seconds < 86400 * 30) return `${Math.round(seconds / 86400)}d ago`
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

export function shortDate(value: string | undefined | null): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function formatNumber(value: number | undefined | null): string {
  if (value === undefined || value === null) return '—'
  return new Intl.NumberFormat().format(value)
}

export const SEVERITY: Record<
  Severity,
  {
    label: string
    text: string
    bg: string
    border: string
    dot: string
    bar: string
    glow: string
    order: number
  }
> = {
  critical: {
    label: 'Critical',
    text: 'text-danger',
    bg: 'bg-danger/10',
    border: 'border-danger/25',
    dot: 'bg-danger',
    bar: 'bg-gradient-to-r from-danger to-orange',
    glow: 'shadow-[0_0_20px_-8px_rgba(251,113,133,0.55)]',
    order: 0,
  },
  high: {
    label: 'High',
    text: 'text-orange',
    bg: 'bg-orange/10',
    border: 'border-orange/25',
    dot: 'bg-orange',
    bar: 'bg-gradient-to-r from-orange to-amber',
    glow: '',
    order: 1,
  },
  medium: {
    label: 'Medium',
    text: 'text-amber',
    bg: 'bg-amber/10',
    border: 'border-amber/25',
    dot: 'bg-amber',
    bar: 'bg-gradient-to-r from-amber to-yellow-200',
    glow: '',
    order: 2,
  },
  low: {
    label: 'Low',
    text: 'text-sky-300',
    bg: 'bg-sky-400/10',
    border: 'border-sky-400/20',
    dot: 'bg-sky-400',
    bar: 'bg-gradient-to-r from-sky-500 to-cyan-300',
    glow: '',
    order: 3,
  },
  info: {
    label: 'Info',
    text: 'text-muted',
    bg: 'bg-white/5',
    border: 'border-white/10',
    dot: 'bg-muted',
    bar: 'bg-muted',
    glow: '',
    order: 4,
  },
}

export const HEALTH_STYLE: Record<
  HealthState,
  { label: string; dot: string; text: string; bg: string; border: string }
> = {
  healthy: {
    label: 'Healthy',
    dot: 'bg-mint',
    text: 'text-mint',
    bg: 'bg-mint/10',
    border: 'border-mint/20',
  },
  warning: {
    label: 'Warning',
    dot: 'bg-amber',
    text: 'text-amber',
    bg: 'bg-amber/10',
    border: 'border-amber/20',
  },
  degraded: {
    label: 'Degraded',
    dot: 'bg-danger',
    text: 'text-danger',
    bg: 'bg-danger/10',
    border: 'border-danger/20',
  },
  neutral: {
    label: 'Neutral',
    dot: 'bg-muted',
    text: 'text-muted',
    bg: 'bg-white/5',
    border: 'border-white/10',
  },
}

export function riskColor(score: number): string {
  if (score >= 80) return '#fb7185'
  if (score >= 60) return '#fb923c'
  if (score >= 40) return '#fbbf24'
  if (score >= 20) return '#5eead4'
  return '#3ddc97'
}

export function healthColor(score: number): string {
  if (score >= 85) return '#3ddc97'
  if (score >= 65) return '#fbbf24'
  return '#fb7185'
}

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
}

export function messageId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export function initials(value: string): string {
  return value
    .split(/[\s-_]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('')
}
