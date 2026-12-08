import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useMediaQuery } from '@/hooks/useMediaQuery'

export function RollText({
  children,
  stagger = 40,
  className = '',
}: {
  children: string
  stagger?: number
  className?: string
}) {
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
  const [view, setView] = useState({ text: children, head: 0, tail: 0, old: '', key: 0 })
  const mid = useRef<HTMLSpanElement>(null)
  const root = useRef<HTMLSpanElement>(null)
  const fromWidth = useRef<number | null>(null)

  const measureRoot = () => root.current?.getBoundingClientRect().width ?? 0

  useEffect(() => {
    if (reduced) {
      setView({ text: children, head: 0, tail: 0, old: '', key: 0 })
      return
    }
    if (view.text === children) return
    const a = view.text
    const b = children
    let head = 0
    while (head < a.length && head < b.length && a[head] === b[head]) head++
    let tail = 0
    while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
    const key = view.key + 1
    fromWidth.current = measureRoot()
    setView({ text: b, head, tail, old: a.slice(head, a.length - tail), key })
    const id = window.setTimeout(() => setView((v) => (v.key === key ? { ...v, old: '' } : v)), 650)
    return () => window.clearTimeout(id)
  }, [children, reduced]) // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    const el = mid.current
    const live = el?.querySelector<HTMLElement>('[data-live]')
    const out = el?.querySelector<HTMLElement>('[data-out]')
    if (!el || !live) return
    const width = (node: HTMLElement) => parseFloat(getComputedStyle(node).width) || 0
    const next = width(live)
    if (reduced || view.key === 0) {
      el.style.transition = 'none'
      el.style.width = `${next}px`
      fromWidth.current = null
      return
    }
    const affixes = measureRoot() - width(el)
    const prev = fromWidth.current
    fromWidth.current = null
    const start = prev === null ? (out ? width(out) : 0) : Math.max(0, prev - affixes)
    el.style.transition = 'none'
    el.style.width = `${start}px`
    void el.offsetWidth
    el.style.transition = ''
    const widest = Math.max(next, start, out ? width(out) : 0)
    el.style.width = `${widest}px`
    if (widest === next) return
    const id = window.setTimeout(() => (el.style.width = `${next}px`), 340)
    return () => window.clearTimeout(id)
  }, [view.key, reduced, reduced ? children : undefined])

  const { text, head, tail, old, key } = reduced ? { text: children, head: 0, tail: 0, old: '', key: 0 } : view
  const now = text.slice(head, text.length - tail)
  const chars = now.split('')

  return (
    <span ref={root} className={`nav-roll ${className}`}>
      {text.slice(0, head)}
      <span ref={mid} className="nav-roll__mid">
        {old && (
          <span key={`o${key}`} className="nav-roll__item" data-out>
            {old}
          </span>
        )}
        <span key={`n${key}`} className="nav-roll__item" data-live>
          {key > 0
            ? chars.map((c, i) => (
                <span key={i} className="nav-roll__char" style={{ animationDelay: `${i * stagger}ms` }}>
                  {c}
                </span>
              ))
            : now}
        </span>
      </span>
      {text.slice(text.length - tail)}
    </span>
  )
}

export type PopoverOrigin = 'top left' | 'top center' | 'top right'

export function StagePopover({
  open,
  origin = 'top right',
  className = '',
  style,
  children,
}: {
  open: boolean
  origin?: PopoverOrigin
  className?: string
  style?: CSSProperties
  children: ReactNode
}) {
  const held = useRef<ReactNode>(null)
  const [released, setReleased] = useState(!open)

  useEffect(() => {
    if (open) {
      setReleased(false)
      return
    }
    const t = window.setTimeout(() => setReleased(true), 240)
    return () => window.clearTimeout(t)
  }, [open])

  if (open) held.current = children
  const content = open ? children : released ? null : held.current

  return (
    <div
      data-show={open ? '' : undefined}
      data-instant={!open && released ? '' : undefined}
      aria-hidden={!open || undefined}
      className={`nav-popover ${className}`}
      style={{ ['--nav-popover-origin' as string]: origin, ...style }}
    >
      <div className="nav-popover__body">{content}</div>
    </div>
  )
}
