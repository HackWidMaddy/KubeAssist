import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import {
  AlertCircle,
  Check,
  Copy,
  Loader2,
  type LucideIcon,
} from 'lucide-react'
import { cn, HEALTH_STYLE, SEVERITY } from '../lib/utils'
import type { HealthState, Severity } from '../lib/types'

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success'
type ButtonSize = 'sm' | 'md' | 'lg' | 'icon'

export function buttonStyles(variant: ButtonVariant = 'secondary', size: ButtonSize = 'md') {
  return cn(
    'focus-ring inline-flex select-none items-center justify-center gap-2 rounded-xl font-medium transition-all duration-150 disabled:pointer-events-none disabled:opacity-45',
    {
      primary:
        'border border-[#6282aa] bg-[#38577d] text-white hover:border-[#7c9cc3] hover:bg-[#42658e] active:translate-y-px',
      secondary:
        'border border-line bg-white/[0.028] text-soft hover:border-line-bright hover:bg-white/[0.055] hover:text-ink active:translate-y-px',
      ghost: 'text-muted hover:bg-white/[0.055] hover:text-ink',
      danger:
        'border border-danger/25 bg-danger/10 text-danger hover:border-danger/40 hover:bg-danger/[0.16]',
      success:
        'border border-mint/25 bg-mint/10 text-mint hover:border-mint/40 hover:bg-mint/[0.16]',
      sm: '',
      md: '',
      lg: '',
      icon: '',
    }[variant],
    {
      sm: 'h-8 px-3 text-[12px]',
      md: 'h-9 px-3.5 text-[12.5px]',
      lg: 'h-11 px-5 text-[13.5px]',
      icon: 'h-9 w-9',
    }[size],
  )
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
  icon?: LucideIcon
}

export function Button({
  variant = 'secondary',
  size = 'md',
  loading = false,
  icon: Icon,
  className,
  children,
  disabled,
  ...props
}: ButtonProps) {
  return (
    <button
      className={cn(buttonStyles(variant, size), className)}
      disabled={disabled || loading}
      {...props}
    >
      {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : Icon ? <Icon className="h-3.5 w-3.5" /> : null}
      {children}
    </button>
  )
}

export function Panel({
  className,
  children,
  raised = false,
}: {
  className?: string
  children: ReactNode
  raised?: boolean
}) {
  return <div className={cn(raised ? 'panel-raised' : 'panel', className)}>{children}</div>
}

type BadgeTone = 'neutral' | 'blue' | 'teal' | 'mint' | 'amber' | 'danger' | 'violet'

const toneStyles: Record<BadgeTone, string> = {
  neutral: 'border-white/10 bg-white/[0.045] text-muted',
  blue: 'border-accent/20 bg-accent/10 text-[#9dbdff]',
  teal: 'border-teal/20 bg-teal/10 text-teal',
  mint: 'border-mint/20 bg-mint/10 text-mint',
  amber: 'border-amber/20 bg-amber/10 text-amber',
  danger: 'border-danger/20 bg-danger/10 text-danger',
  violet: 'border-violet/20 bg-violet/10 text-violet',
}

export function Badge({
  children,
  tone = 'neutral',
  className,
  dot = false,
}: {
  children: ReactNode
  tone?: BadgeTone
  className?: string
  dot?: boolean
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[10.5px] font-medium tracking-[0.01em]',
        toneStyles[tone],
        className,
      )}
    >
      {dot ? <span className={cn('h-1.5 w-1.5 rounded-full', {
        neutral: 'bg-muted',
        blue: 'bg-accent',
        teal: 'bg-teal',
        mint: 'bg-mint',
        amber: 'bg-amber',
        danger: 'bg-danger',
        violet: 'bg-violet',
      }[tone])} /> : null}
      {children}
    </span>
  )
}

export function SeverityBadge({ severity, className }: { severity: Severity; className?: string }) {
  const style = SEVERITY[severity]
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.055em]',
        style.bg,
        style.border,
        style.text,
        className,
      )}
    >
      <span className={cn('h-1.5 w-1.5 rounded-full', style.dot)} />
      {style.label}
    </span>
  )
}

export function StatusBadge({ state, className }: { state: HealthState; className?: string }) {
  const style = HEALTH_STYLE[state]
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md border px-1.5 py-0.5 text-[10px] font-medium',
        style.bg,
        style.border,
        style.text,
        className,
      )}
    >
      <span className={cn('h-1.5 w-1.5 rounded-full', style.dot)} />
      {style.label}
    </span>
  )
}

export function ScoreRing({
  value,
  color,
  size = 132,
  stroke = 8,
  label,
  sublabel,
}: {
  value: number
  color: string
  size?: number
  stroke?: number
  label?: ReactNode
  sublabel?: ReactNode
}) {
  const radius = (size - stroke) / 2
  const circumference = 2 * Math.PI * radius
  const clamped = Math.max(0, Math.min(100, value))
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="rgba(255,255,255,0.055)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${(circumference * clamped) / 100} ${circumference}`}
          style={{ filter: `drop-shadow(0 0 7px ${color}55)`, transition: 'stroke-dasharray 700ms cubic-bezier(.22,1,.36,1)' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        {label}
        {sublabel ? <div className="mt-0.5 text-[10px] font-medium uppercase tracking-[0.12em] text-faint">{sublabel}</div> : null}
      </div>
    </div>
  )
}

export function ProgressBar({
  value,
  color = '#6091ff',
  className,
  height = 5,
}: {
  value: number
  color?: string
  className?: string
  height?: number
}) {
  return (
    <div
      className={cn('overflow-hidden rounded-full bg-white/[0.055]', className)}
      style={{ height }}
    >
      <div
        className="h-full rounded-full transition-[width] duration-700 ease-out"
        style={{ width: `${Math.max(0, Math.min(100, value))}%`, background: color }}
      />
    </div>
  )
}

export function Spinner({ className, size = 16 }: { className?: string; size?: number }) {
  return <Loader2 className={cn('animate-spin text-muted', className)} style={{ width: size, height: size }} />
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="mono rounded-md border border-line bg-white/[0.03] px-1.5 py-0.5 text-[10px] text-faint">
      {children}
    </kbd>
  )
}

export function CopyButton({
  text,
  label = 'Copy',
  size = 'sm',
  variant = 'secondary',
  className,
}: {
  text: string
  label?: string
  size?: ButtonSize
  variant?: ButtonVariant
  className?: string
}) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1600)
    return () => window.clearTimeout(timer)
  }, [copied])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      icon={copied ? Check : Copy}
      onClick={() => void copy()}
      className={className}
      aria-label={label}
    >
      {size === 'icon' ? '' : copied ? 'Copied' : label}
    </Button>
  )
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  secondary,
  className,
  compact = false,
}: {
  icon: LucideIcon
  title: string
  description: ReactNode
  action?: ReactNode
  secondary?: ReactNode
  className?: string
  compact?: boolean
}) {
  return (
    <div className={cn('flex flex-col items-center justify-center text-center', compact ? 'px-5 py-10' : 'px-6 py-16', className)}>
      <div className="relative mb-5">
        <div className="absolute inset-0 rounded-2xl bg-accent/25 blur-2xl" />
        <div className="relative flex h-14 w-14 items-center justify-center rounded-2xl border border-line-bright bg-gradient-to-b from-elevated to-panel">
          <Icon className="h-6 w-6 text-[#9dbdff]" />
        </div>
      </div>
      <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-ink">{title}</h3>
      <p className="mt-2 max-w-md text-[12.5px] leading-relaxed text-muted">{description}</p>
      {action ? <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">{action}</div> : null}
      {secondary ? <div className="mt-3">{secondary}</div> : null}
    </div>
  )
}

export function SegmentedTabs<T extends string>({
  options,
  value,
  onChange,
  className,
  size = 'md',
}: {
  options: Array<{ value: T; label: ReactNode; icon?: LucideIcon }>
  value: T
  onChange: (value: T) => void
  className?: string
  size?: 'sm' | 'md'
}) {
  return (
    <div className={cn('inline-flex items-center gap-0.5 rounded-xl border border-line bg-black/15 p-1', className)}>
      {options.map((option) => {
        const Icon = option.icon
        const active = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            className={cn(
              'focus-ring inline-flex items-center gap-1.5 rounded-lg font-medium transition-all duration-150',
              size === 'sm' ? 'h-7 px-2.5 text-[11px]' : 'h-8 px-3 text-[12px]',
              active
                ? 'bg-elevated text-ink shadow-[0_1px_0_rgba(255,255,255,0.05)_inset,0_8px_20px_-12px_rgba(0,0,0,0.9)]'
                : 'text-muted hover:text-soft',
            )}
          >
            {Icon ? <Icon className="h-3.5 w-3.5" /> : null}
            {option.label}
          </button>
        )
      })}
    </div>
  )
}

export function ErrorNotice({
  message,
  onRetry,
  className,
}: {
  message: string
  onRetry?: () => void
  className?: string
}) {
  return (
    <div className={cn('flex items-start gap-3 rounded-xl border border-danger/20 bg-danger/[0.06] px-3.5 py-3', className)}>
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
      <div className="min-w-0 flex-1 text-[12px] leading-relaxed text-[#f4b1bd]">{message}</div>
      {onRetry ? (
        <button type="button" onClick={onRetry} className="shrink-0 text-[11px] font-medium text-danger/80 hover:text-danger">
          Retry
        </button>
      ) : null}
    </div>
  )
}

export function MetaRow({
  label,
  children,
  mono = false,
}: {
  label: string
  children: ReactNode
  mono?: boolean
}) {
  return (
    <div className="flex items-start justify-between gap-4 py-2">
      <span className="shrink-0 text-[11px] text-faint">{label}</span>
      <span className={cn('min-w-0 break-all text-right text-[11.5px] text-soft', mono && 'mono text-[10.5px]')}>{children}</span>
    </div>
  )
}

export const inputClass =
  'focus-ring w-full rounded-xl border border-line bg-black/20 px-3 py-2.5 text-[12.5px] text-ink placeholder:text-faint transition-colors hover:border-line-bright focus:border-accent/45'

export const selectClass =
  'focus-ring h-9 rounded-lg border border-line bg-panel px-2.5 text-[11.5px] text-soft transition-colors hover:border-line-bright'
