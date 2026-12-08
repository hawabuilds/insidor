import { useRef, useState, type ReactNode } from 'react'
import { Trash2 } from 'lucide-react'
import { useMediaQuery } from '@/hooks/useMediaQuery'

export function SwipeRevealRow({
  children,
  onRemove,
  label = 'Remove',
  className = '',
}: {
  children: ReactNode
  onRemove: () => void
  label?: string
  className?: string
}) {
  const isDesktop = useMediaQuery('(min-width: 1024px)')
  const [offset, setOffset] = useState(0)
  const [swiping, setSwiping] = useState(false)
  const drag = useRef<{ id: number; startX: number; startY: number; locked: 'x' | 'y' | null } | null>(null)

  if (isDesktop) return <div className={className}>{children}</div>

  const THRESHOLD = 84

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    drag.current = { id: e.pointerId, startX: e.clientX, startY: e.clientY, locked: null }
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = drag.current
    if (!g || g.id !== e.pointerId) return
    const dx = e.clientX - g.startX
    const dy = e.clientY - g.startY
    if (!g.locked) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
        g.locked = 'y'
        return
      }
      if (dx < -10 && Math.abs(dx) > Math.abs(dy)) {
        g.locked = 'x'
        setSwiping(true)
        try {
          e.currentTarget.setPointerCapture(e.pointerId)
        } catch {}
      } else {
        return
      }
    }
    if (g.locked === 'x') {
      const clamped = Math.min(0, Math.max(-132, dx))
      setOffset(clamped)
    }
  }

  const finish = (e: React.PointerEvent<HTMLDivElement>, cancelled = false) => {
    const g = drag.current
    if (!g || g.id !== e.pointerId) return
    const wasX = g.locked === 'x'
    drag.current = null
    setSwiping(false)
    if (!cancelled && wasX && offset <= -THRESHOLD) {
      setOffset(0)
      onRemove()
      return
    }
    setOffset(0)
  }

  const progress = Math.min(1, Math.abs(offset) / THRESHOLD)

  return (
    <div className={`relative overflow-hidden ${className}`}>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 flex items-center justify-end bg-down px-5 text-white"
        style={{ opacity: progress > 0.04 ? Math.min(1, 0.35 + progress * 0.65) : 0 }}
      >
        <span className="flex items-center gap-1.5 text-12 font-normal">
          <Trash2 className="size-4" strokeWidth={1.8} />
          <span>{label}</span>
        </span>
      </div>
      <div
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => finish(e, false)}
        onPointerCancel={(e) => finish(e, true)}
        style={{
          transform: offset !== 0 ? `translate3d(${offset}px, 0, 0)` : undefined,
          transition: swiping ? 'none' : 'transform 220ms var(--ease-drawer)',
          touchAction: 'pan-y',
        }}
        className="relative bg-canvas"
      >
        {children}
      </div>
    </div>
  )
}
