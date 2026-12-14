import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Check } from 'lucide-react'

export function Pills<T extends string>({
  items,
  value,
  onChange,
  size = 'xs',
  contained = false,
  compact = false,
  touch = false,
  surface = 'surface',
  full = false,
  className = '',
}: {
  items: { value: T; label: ReactNode; title?: string; count?: number | string }[]
  value: T
  onChange: (v: T) => void
  size?: 'xs' | 'md'
  contained?: boolean
  compact?: boolean
  touch?: boolean
  surface?: 'surface' | 'canvas'
  full?: boolean | 'auto'
  className?: string
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const itemRefs = useRef(new Map<string, HTMLButtonElement>())
  const [indicator, setIndicator] = useState<{ left: number; width: number; ready: boolean }>({ left: 0, width: 0, ready: false })
  const hasMeasured = useRef(false)

  useLayoutEffect(() => {
    const el = itemRefs.current.get(value)
    if (!el) return
    const update = () => {
      setIndicator({ left: el.offsetLeft, width: el.offsetWidth, ready: hasMeasured.current })
      hasMeasured.current = true
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    if (containerRef.current) ro.observe(containerRef.current)
    return () => ro.disconnect()
  }, [value, items.length])

  return (
    <div
      ref={containerRef}
      role="tablist"
      className={`relative items-center ${full ? 'flex w-full' : 'inline-flex'} ${
        contained ? `gap-0.5 rounded-pill border border-line ${surface === 'canvas' ? 'bg-canvas' : 'bg-surface'} p-0.5` : 'gap-1'
      } ${className}`}
    >
      {indicator.width > 0 && (
        <span
          aria-hidden
          className={`pointer-events-none absolute left-0 rounded-pill bg-raised ${contained ? 'inset-y-0.5' : 'inset-y-0'}`}
          style={{
            transform: `translate3d(${indicator.left}px, 0, 0)`,
            width: indicator.width,
            transition: indicator.ready ? 'transform 240ms var(--ease-out-quint), width 240ms var(--ease-out-quint)' : 'none',
          }}
        />
      )}
      {items.map((it) => {
        const active = it.value === value
        return (
          <button
            key={it.value}
            ref={(node) => {
              if (node) itemRefs.current.set(it.value, node)
              else itemRefs.current.delete(it.value)
            }}
            role="tab"
            aria-selected={active}
            aria-label={it.title}
            title={it.title}
            onClick={(e) => {
              onChange(it.value)
              e.currentTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' })
            }}
            className={`relative z-10 inline-flex items-center justify-center gap-1.5 rounded-pill whitespace-nowrap transition-[color,transform] duration-150 select-none active:scale-[0.96] ${
              full === 'auto' ? 'flex-auto' : full ? 'flex-1' : ''
            } ${
              contained
                ? touch
                  ? `${full ? 'px-1.5 min-[380px]:px-3' : 'px-3'} h-9 ios-footnote font-normal lg:h-7 lg:px-2.5 lg:text-12 lg:leading-4 lg:tracking-normal`
                  : compact
                    ? 'px-2 min-[380px]:px-2.5 h-[28px] text-12 leading-4 lg:h-[26px] lg:px-2.5'
                    : `${full ? 'px-1.5 min-[380px]:px-2.5' : 'px-3'} h-[28px] ios-footnote lg:h-[26px] lg:px-2.5 lg:text-12 lg:leading-4 lg:tracking-normal`
                : size === 'xs'
                  ? touch
                    ? 'h-9 px-3 ios-footnote font-normal lg:h-auto lg:py-2 lg:text-12 lg:tracking-normal'
                    : 'px-3 py-2 ios-footnote lg:text-12 lg:tracking-normal'
                  : 'px-3.5 py-2 ios-subhead font-normal sm:px-4 sm:py-2.5 lg:text-14 lg:tracking-normal'
            } ${active ? 'text-fg' : 'text-fg-3 hover:text-fg'}`}
          >
            {it.label}
            {it.count !== undefined && (
              <span className={`transition-colors ${active ? 'text-fg-3' : 'text-fg-5'}`}>{it.count}</span>
            )}
          </button>
        )
      })}
    </div>
  )
}

export function Checkbox({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`inline-flex size-5 shrink-0 items-center justify-center rounded-coin border transition-[background-color,border-color,transform] duration-150 active:scale-[0.92] ${
        checked
          ? 'border-accent bg-accent text-fg hover:border-accent-hover hover:bg-accent-hover'
          : 'border-line-strong bg-surface text-transparent hover:border-fg-4 hover:bg-raised'
      }`}
    >
      <Check
        className={`size-3 transition-[opacity,transform] duration-150 ease-[var(--ease-out-quint)] ${
          checked ? 'scale-100 opacity-100' : 'scale-75 opacity-0'
        }`}
        strokeWidth={2.4}
      />
    </button>
  )
}
