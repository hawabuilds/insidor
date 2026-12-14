import { useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

const SHADOW = 'shadow-[0_12px_32px_-8px_rgba(0,0,0,0.75),0_4px_12px_-2px_rgba(0,0,0,0.45),0_0_24px_0_rgba(255,255,255,0.02)]'
const TIP = `pointer-events-none z-50 w-max max-w-56 animate-pop-in rounded-coin bg-surface px-2.5 py-1.5 text-12 text-fg ${SHADOW}`
/* `card`: a bordered card whose content sets its own padding (the coin page's hovers, the owner's mockup 2026-12-12). */
const CARD = `pointer-events-none z-50 w-max animate-pop-in rounded-[14px] bg-surface text-12 text-fg ring-1 ring-inset ring-line ${SHADOW}`

/* Above its target by default; `below` for a target near the top of the screen (a coin page's header), where
   above would be cut off by the window. `float` draws it on the page's top layer, placed from the target's spot on
   screen, for a target inside a box that clips what spills out of it (a coin page's Source card). `end` (with `float`) lines its right edge up with the target's,
   for a target at a column's right edge (the coin page's GT Score chip), where centring would push half the card
   off the window. Mouse only: a phone never opens one. */
export function Tooltip({ content, children, below, float, card, end }: { content: ReactNode; children: ReactNode; below?: boolean; float?: boolean; card?: boolean; end?: boolean }) {
  const look = card ? CARD : TIP
  const [open, setOpen] = useState<DOMRect | null>(null)
  const t = useRef<number | undefined>(undefined)
  const at = useRef<HTMLSpanElement | null>(null)
  return (
    <span
      ref={at}
      className={`relative inline-flex ${float ? 'min-w-0' : ''}`}
      onPointerEnter={(e) => e.pointerType === 'mouse' && (t.current = window.setTimeout(() => at.current && setOpen(at.current.getBoundingClientRect()), 320))}
      onPointerLeave={() => (window.clearTimeout(t.current), setOpen(null))}
>
      {children}
      {open !== null &&
        (float ? (
          createPortal(
            <span
              role="tooltip"
              className={`fixed ${end ? '-translate-x-full' : '-translate-x-1/2'} ${below ? '' : '-translate-y-full'} ${look}`}
              style={{ left: end ? open.right : open.left + open.width / 2, top: below ? open.bottom + 8 : open.top - 8 }}
            >
              {content}
            </span>,
            document.body,
          )
        ) : (
          <span role="tooltip" className={`absolute ${below ? 'top-full mt-2' : 'bottom-full mb-2'} left-1/2 -translate-x-1/2 ${look}`}>
            {content}
          </span>
        ))}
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
      {/* The width-holding zeros are drawn by CSS from an attribute, never as text: as text, "$0.0M MC" sat in the
          page beside the real "$3.4M MC", and anything that reads a page's words (a page reader, translation, copy,
          a judge's agent) took the zeros for the cap (desktop Just matched, $TWO, 14 Dec). */}
      <span aria-hidden data-mask={mask} className="pointer-events-none invisible col-start-1 row-start-1 select-none before:content-[attr(data-mask)]" />
      <span className="col-start-1 row-start-1">{children}</span>
    </span>
  )
}
