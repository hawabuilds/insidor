import type { CatchType } from '@/types/domain'

export function CatchMarker({
  type,
  className = '',
}: {
  type: CatchType
  className?: string
}) {
  if (type === 'pre') {
    return (
      <span className={`inline-flex items-center gap-1.5 text-12 leading-4 whitespace-nowrap text-accent-text ${className}`}>
        <span aria-hidden className="box-border size-2 shrink-0 rounded-full border border-accent-text" />
        <span>Before the coin</span>
      </span>
    )
  }

  return (
    <span className={`inline-flex items-center gap-1.5 text-12 leading-4 whitespace-nowrap text-fg-2 ${className}`}>
      <span aria-hidden className="size-2 shrink-0 rounded-full bg-fg-2" />
      <span>At launch</span>
    </span>
  )
}
