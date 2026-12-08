import { Loading } from 'loading-dev'

export type SpinnerProps = {
  size?: number
  color?: string
  duration?: number
  playState?: 'running' | 'paused'
  className?: string
}

export function Spinner({
  size = 14,
  color,
  duration = 1000,
  playState,
  className = '',
}: SpinnerProps) {
  const cls = ['shrink-0', className].filter(Boolean).join(' ')
  return (
    <Loading
      size={size}
      color={color}
      duration={duration}
      playState={playState}
      className={cls}
    />
  )
}

export function LoadingState({
  label,
  size = 28,
  compact = false,
  className = '',
}: {
  label?: string
  size?: number
  compact?: boolean
  className?: string
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex flex-col items-center justify-center gap-3 text-center ${
        compact ? 'px-4 py-8' : 'min-h-[220px] px-6 py-16'
      } ${className}`}
    >
      <span className="flex items-center justify-center rounded-full bg-surface p-3 text-fg ring-1 ring-inset ring-line">
        <Spinner size={size} />
      </span>
      {label ? (
        <span className="text-12 leading-4 text-fg-3">{label}</span>
      ) : (
        <span className="sr-only">Loading</span>
      )}
    </div>
  )
}
