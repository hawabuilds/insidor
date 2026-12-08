import { useRef, useState, type ReactNode } from 'react'

export function Tooltip({ content, children }: { content: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const t = useRef<number | undefined>(undefined)
  return (
    <span
      className="relative inline-flex"
      onPointerEnter={(e) => e.pointerType === 'mouse' && (t.current = window.setTimeout(() => setOpen(true), 320))}
      onPointerLeave={() => (window.clearTimeout(t.current), setOpen(false))}
>
      {children}
      {open && (
        <span
          role="tooltip"
          className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-2 w-max max-w-56 -translate-x-1/2 animate-pop-in rounded-coin bg-surface px-2.5 py-1.5 text-12 text-fg shadow-[0_12px_32px_-8px_rgba(0,0,0,0.75),0_4px_12px_-2px_rgba(0,0,0,0.45),0_0_24px_0_rgba(255,255,255,0.02)]"
>
          {content}
        </span>
      )}
    </span>
  )
}

export function SmoothCollapse({ open, children, className = '' }: { open: boolean; children: ReactNode; className?: string }) {
  return (
    <div className={`collapse-grid ${className}`} data-open={open}>
      <div className="min-h-0">{children}</div>
    </div>
  )
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex shrink-0 items-center justify-center rounded-pill bg-raised px-2 py-1 font-sans text-10 leading-3 font-normal whitespace-nowrap text-grey-200 select-none">
      {children}
    </kbd>
  )
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <span className={`block animate-pulse rounded-coin bg-raised ${className}`} />
}

export function EmptyState({ icon, title, body, action }: { icon: ReactNode; title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-16 text-center">
      <span className="mb-4 text-fg-5">{icon}</span>
      <p className="ios-headline text-balance text-fg lg:text-14 lg:leading-5 lg:font-normal lg:tracking-normal">{title}</p>
      {body && <p className="ios-subhead mt-2 max-w-72 text-pretty text-fg-3 lg:text-12 lg:leading-4 lg:tracking-normal">{body}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}

export function Stat({ label, value, sub, tip }: { label: string; value: ReactNode; sub?: ReactNode; tip?: string }) {
  const lbl = <div className="ios-footnote truncate text-fg-3 lg:text-12 lg:leading-4 lg:tracking-normal">{label}</div>
  return (
    <div className="min-w-0">
      {tip ? <Tooltip content={tip}>{lbl}</Tooltip> : lbl}
      <div className="ios-callout mt-1 truncate font-normal whitespace-nowrap text-fg tabular-nums lg:mt-1.5 lg:text-14 lg:leading-5 lg:font-medium lg:tracking-normal">{value}</div>
      {sub && <div className="ios-caption-1 mt-0.5 truncate whitespace-nowrap tabular-nums lg:text-10 lg:leading-3">{sub}</div>}
    </div>
  )
}

export function LiveDot() {
  return <span className="size-2 shrink-0 animate-live-pulse rounded-full bg-accent" aria-label="Live" />
}

export function Panel({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-panel border border-line ${className}`}>{children}</section>
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-3">
      <h3 className="text-14 text-fg">{children}</h3>
      {right}
    </div>
  )
}

export function LiveNum({
  children,
  align = 'left',
  className = '',
}: {
  children: string
  align?: 'left' | 'right'
  className?: string
}) {
  const mask = children.replace(/\d/g, '0')
  return (
    <span
      className={`inline-grid align-baseline whitespace-nowrap tabular-nums ${
        align === 'right' ? 'justify-items-end' : 'justify-items-start'
      } ${className}`}
    >
      <span aria-hidden className="pointer-events-none invisible col-start-1 row-start-1 select-none">
        {mask}
      </span>
      <span className="col-start-1 row-start-1">{children}</span>
    </span>
  )
}
