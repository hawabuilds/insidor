import { useCallback, useEffect, useRef, useState } from 'react'

export function useEdgeSwipeBack(onBack?: () => void, edgePx = 28, commitDelayMs = 260) {
  const [offsetX, setOffsetX] = useState(0)
  const [dragging, setDragging] = useState(false)
  const state = useRef<{
    pointerId: number
    startX: number
    startY: number
    lastX: number
    lastTime: number
    velocity: number
    locked: 'none' | 'horizontal' | 'vertical'
  } | null>(null)

  const onPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (!onBack || e.button !== 0 || state.current) return
    if (e.clientX > edgePx) return
    state.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastTime: performance.now(),
      velocity: 0,
      locked: 'none',
    }
  }

  const onPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const s = state.current
    if (!s || s.pointerId !== e.pointerId) return
    const dx = e.clientX - s.startX
    const dy = e.clientY - s.startY

    if (s.locked === 'none') {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return
      if (dx > 10 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        s.locked = 'horizontal'
        setDragging(true)
        try {
          e.currentTarget.setPointerCapture(e.pointerId)
        } catch {}
      } else {
        s.locked = 'vertical'
        state.current = null
        return
      }
    }

    if (s.locked === 'horizontal') {
      const now = performance.now()
      const dt = Math.max(1, now - s.lastTime)
      s.velocity = (e.clientX - s.lastX) / dt
      s.lastX = e.clientX
      s.lastTime = now
      setOffsetX(Math.max(0, dx))
    }
  }

  const finish = (e: React.PointerEvent<HTMLElement>, cancelled = false) => {
    const s = state.current
    if (!s || s.pointerId !== e.pointerId) return
    const wasHorizontal = s.locked === 'horizontal'
    const velocity = s.velocity
    const dx = Math.max(0, e.clientX - s.startX)
    state.current = null
    setDragging(false)
    if (!wasHorizontal) return

    const threshold = Math.min(120, window.innerWidth * 0.3)
    if (!cancelled && (dx >= threshold || (dx > 36 && velocity > 0.45))) {
      setOffsetX(window.innerWidth)
      if (commitDelayMs <= 0) onBack?.()
      else window.setTimeout(() => onBack?.(), commitDelayMs)
    } else {
      setOffsetX(0)
    }
  }

  const style: React.CSSProperties | undefined =
    offsetX > 0 || dragging
      ? {
          transform: `translate3d(${offsetX}px, 0, 0)`,
          transition: dragging ? 'none' : 'transform 260ms var(--ease-drawer)',
          willChange: 'transform',
        }
      : undefined

  return {
    handlers: onBack
      ? {
          onPointerDown,
          onPointerMove,
          onPointerUp: (e: React.PointerEvent<HTMLElement>) => finish(e, false),
          onPointerCancel: (e: React.PointerEvent<HTMLElement>) => finish(e, true),
        }
      : {},
    style,
    offsetX,
    dragging,
  }
}

export function usePushTransition(onBack?: () => void, edgePx = 28) {
  const [entered, setEntered] = useState(false)
  const [closing, setClosing] = useState(false)
  const closingRef = useRef(false)
  const timerRef = useRef<number | undefined>(undefined)
  const onBackRef = useRef(onBack)
  onBackRef.current = onBack

  const dismiss = useCallback(() => {
    if (!onBackRef.current || closingRef.current) return
    closingRef.current = true
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (reduced) {
      onBackRef.current()
      return
    }
    setClosing(true)
    timerRef.current = window.setTimeout(() => {
      onBackRef.current?.()
    }, 285)
  }, [])

  useEffect(() => {
    if (!onBackRef.current) return
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (reduced) {
      setEntered(true)
      return
    }
    let raf2 = 0
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => setEntered(true))
    })
    return () => {
      window.cancelAnimationFrame(raf1)
      window.cancelAnimationFrame(raf2)
    }
  }, [])

  useEffect(() => {
    return () => {
      if (timerRef.current !== undefined) window.clearTimeout(timerRef.current)
    }
  }, [])

  const swipe = useEdgeSwipeBack(onBack ? dismiss : undefined, edgePx, 0)

  if (!onBack) {
    return {
      handlers: {},
      panelStyle: undefined as React.CSSProperties | undefined,
      scrimStyle: undefined as React.CSSProperties | undefined,
      dismiss,
      closing: false,
    }
  }

  const vw = typeof window !== 'undefined' ? Math.max(1, window.innerWidth) : 390
  const isInteractiveDrag = swipe.dragging && !closing

  const panelTransform =
    closing || !entered
      ? 'translate3d(100%, 0, 0)'
      : swipe.offsetX > 0
        ? `translate3d(${swipe.offsetX}px, 0, 0)`
        : 'translate3d(0, 0, 0)'

  const panelTransition = isInteractiveDrag
    ? 'none'
    : closing
      ? 'transform 280ms var(--ease-drawer)'
      : entered
        ? 'transform 300ms var(--ease-drawer)'
        : 'none'

  const scrimOpacity =
    closing || !entered
      ? 0
      : swipe.offsetX > 0
        ? Math.max(0, 1 - swipe.offsetX / vw)
        : 1

  const scrimTransition = isInteractiveDrag
    ? 'none'
    : closing
      ? 'opacity 240ms ease'
      : entered
        ? 'opacity 260ms ease'
        : 'none'

  return {
    handlers: swipe.handlers,
    panelStyle: {
      transform: panelTransform,
      transition: panelTransition,
      willChange: 'transform',
    } as React.CSSProperties,
    scrimStyle: {
      opacity: scrimOpacity,
      transition: scrimTransition,
    } as React.CSSProperties,
    dismiss,
    closing,
  }
}
