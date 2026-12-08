import { useEffect, useRef, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { IconButton } from './Button'

const MODAL_SHADOW =
  'shadow-[0_28px_72px_-12px_rgba(0,0,0,0.85),0_10px_28px_-8px_rgba(0,0,0,0.6),0_0_40px_0_rgba(255,255,255,0.024)]'
const SHEET_SHADOW = 'shadow-[0_-20px_60px_-10px_rgba(0,0,0,0.82),0_0_32px_0_rgba(255,255,255,0.02)]'
const BACKDROP = 'bg-black/82 backdrop-blur-[6px]'

const layerStack: string[] = []
function useLayer(open: boolean, onClose: () => void) {
  const id = useRef(Math.random().toString(36)).current
  const cb = useRef(onClose)
  cb.current = onClose
  useEffect(() => {
    if (!open) return
    layerStack.push(id)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && layerStack[layerStack.length - 1] === id) {
        e.preventDefault()
        cb.current()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      const i = layerStack.indexOf(id)
      if (i >= 0) layerStack.splice(i, 1)
    }
  }, [open, id])
}
export const hasOpenLayer = () => layerStack.length > 0

function useBodyLock(locked: boolean) {
  useEffect(() => {
    if (!locked) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [locked])
}

export function usePresence(open: boolean, ms = 180) {
  const [mounted, setMounted] = useState(open)
  const [leaving, setLeaving] = useState(false)
  useEffect(() => {
    if (open) return void (setMounted(true), setLeaving(false))
    if (!mounted) return
    setLeaving(true)
    const t = window.setTimeout(() => (setMounted(false), setLeaving(false)), ms)
    return () => window.clearTimeout(t)
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  return { mounted, leaving }
}

function Header({ title, onClose, hideClose }: { title?: ReactNode; onClose: () => void; hideClose?: boolean }) {
  if (!title) return null
  return (
    <div className="flex shrink-0 items-center justify-between gap-3 px-6 pt-6 pb-5">
      <div className="ios-title-3 min-w-0 truncate font-semibold text-fg lg:text-18 lg:leading-6 lg:font-semibold lg:tracking-normal">{title}</div>
      {!hideClose && (
        <IconButton
          label="Close"
          size={44}
          className="-mr-2.5 text-fg lg:mr-0 lg:!size-8 lg:bg-raised lg:text-fg-2 lg:hover:bg-raised-hover lg:hover:text-fg"
          onClick={onClose}
        >
          <X className="size-5 lg:size-3.5" strokeWidth={1.7} />
        </IconButton>
      )}
    </div>
  )
}

function rubberband(overshoot: number, dimension = 260, constant = 0.28) {
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot))
}

export function Sheet({
  open,
  onClose,
  children,
  title,
  full,
  footer,
}: {
  open: boolean
  onClose: () => void
  children: ReactNode
  title?: ReactNode
  full?: boolean
  footer?: ReactNode
}) {
  useLayer(open, onClose)
  useBodyLock(open)
  const { mounted, leaving } = usePresence(open, 280)
  const [entered, setEntered] = useState(false)
  const [dismissing, setDismissing] = useState(false)
  const [drag, setDrag] = useState(0)
  const [dragging, setDragging] = useState(false)
  const sheetRef = useRef<HTMLDivElement>(null)
  const headerRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  const lastContentRef = useRef<{ children: ReactNode; title?: ReactNode; footer?: ReactNode }>({ children, title, footer })
  if (open && children) {
    lastContentRef.current = { children, title, footer }
  }

  useEffect(() => {
    if (!mounted) {
      setEntered(false)
      setDismissing(false)
      setDrag(0)
      setDragging(false)
      return
    }
    if (open) {
      setDismissing(false)
      setDrag(0)
      setDragging(false)
      let raf2 = 0
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => setEntered(true))
      })
      return () => {
        window.cancelAnimationFrame(raf1)
        window.cancelAnimationFrame(raf2)
      }
    }
  }, [mounted, open])

  useEffect(() => {
    const sheetEl = sheetRef.current
    if (!mounted || !sheetEl) return

    let startX = 0
    let startY = 0
    let originY = 0
    let lastY = 0
    let lastTime = 0
    let velocity = 0
    let fromHeader = false
    let mode: 'idle' | 'drag' | 'scroll' = 'idle'
    let currentDrag = 0

    const isInteractive = (target: EventTarget | null) =>
      target instanceof HTMLElement && Boolean(target.closest('button, a, input, textarea, select, [role="slider"]'))

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return
      if (isInteractive(e.target)) return
      const t = e.touches[0]
      startX = t.clientX
      startY = t.clientY
      originY = t.clientY
      lastY = t.clientY
      lastTime = performance.now()
      velocity = 0
      currentDrag = 0
      fromHeader = Boolean(headerRef.current && e.target instanceof Node && headerRef.current.contains(e.target))
      const atTop = (bodyRef.current?.scrollTop ?? 0) <= 1
      mode = fromHeader ? 'drag' : atTop ? 'idle' : 'scroll'
      if (fromHeader) setDragging(true)
    }

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 1 || mode === 'scroll') return
      const t = e.touches[0]
      const dx = t.clientX - startX
      const dy = t.clientY - startY

      if (mode === 'idle') {
        if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
          mode = 'scroll'
          return
        }
        if (dy < -4) {
          mode = 'scroll'
          return
        }
        if (dy > 4 && (bodyRef.current?.scrollTop ?? 0) <= 1) {
          mode = 'drag'
          originY = t.clientY
          lastY = t.clientY
          lastTime = performance.now()
          setDragging(true)
        } else {
          return
        }
      }

      if (mode === 'drag') {
        if (e.cancelable) e.preventDefault()
        const now = performance.now()
        const dt = Math.max(1, now - lastTime)
        velocity = (t.clientY - lastY) / dt
        lastY = t.clientY
        lastTime = now
        const raw = t.clientY - originY
        currentDrag = raw < 0 ? rubberband(raw) : raw
        setDrag(currentDrag)
      }
    }

    const finishTouch = (cancelled: boolean) => {
      if (mode !== 'drag') {
        mode = 'idle'
        return
      }
      mode = 'idle'
      const sheetHeight = sheetEl.offsetHeight || 500
      const shouldDismiss =
        !cancelled && (currentDrag > Math.min(110, sheetHeight * 0.22) || (currentDrag > 24 && velocity > 0.35))
      setDragging(false)
      if (shouldDismiss) {
        setDismissing(true)
        onCloseRef.current()
      } else {
        setDrag(0)
      }
    }

    const onTouchEnd = () => finishTouch(false)
    const onTouchCancel = () => finishTouch(true)

    sheetEl.addEventListener('touchstart', onTouchStart, { passive: true })
    sheetEl.addEventListener('touchmove', onTouchMove, { passive: false })
    sheetEl.addEventListener('touchend', onTouchEnd, { passive: true })
    sheetEl.addEventListener('touchcancel', onTouchCancel, { passive: true })
    return () => {
      sheetEl.removeEventListener('touchstart', onTouchStart)
      sheetEl.removeEventListener('touchmove', onTouchMove)
      sheetEl.removeEventListener('touchend', onTouchEnd)
      sheetEl.removeEventListener('touchcancel', onTouchCancel)
    }
  }, [mounted])

  const mouseGesture = useRef<{
    pointerId: number
    startY: number
    lastY: number
    lastTime: number
    velocity: number
  } | null>(null)

  const onHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse' || e.button !== 0 || mouseGesture.current) return
    if ((e.target as HTMLElement).closest('button, a, input, textarea, select')) return
    mouseGesture.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      lastY: e.clientY,
      lastTime: performance.now(),
      velocity: 0,
    }
    setDragging(true)
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {}
  }

  const onHeaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = mouseGesture.current
    if (!g || g.pointerId !== e.pointerId) return
    const now = performance.now()
    const dt = Math.max(1, now - g.lastTime)
    g.velocity = (e.clientY - g.lastY) / dt
    g.lastY = e.clientY
    g.lastTime = now
    const raw = e.clientY - g.startY
    setDrag(raw < 0 ? rubberband(raw) : raw)
  }

  const onHeaderPointerEnd = (e: React.PointerEvent<HTMLDivElement>, cancelled = false) => {
    const g = mouseGesture.current
    if (!g || g.pointerId !== e.pointerId) return
    const raw = e.clientY - g.startY
    const velocity = g.velocity
    mouseGesture.current = null
    setDragging(false)
    const sheetHeight = sheetRef.current?.offsetHeight || 500
    if (!cancelled && (raw > Math.min(110, sheetHeight * 0.22) || (raw > 24 && velocity > 0.35))) {
      setDismissing(true)
      onClose()
      return
    }
    setDrag(0)
  }

  if (!mounted) return null

  const renderContent = open ? { children, title, footer } : lastContentRef.current
  const isClosing = leaving || dismissing
  const backdropOpacity = isClosing || !entered ? 0 : drag > 0 ? Math.max(0.18, 1 - drag / 420) : 1

  const sheetTransform = isClosing || !entered
    ? 'translate3d(0, 100%, 0)'
    : dragging
      ? `translate3d(0, ${drag}px, 0)`
      : 'translate3d(0, 0, 0)'

  const sheetTransition = dragging
    ? 'none'
    : isClosing
      ? 'transform 240ms var(--ease-drawer)'
      : 'transform 320ms var(--ease-drawer)'

  return (
    <div className="fixed inset-0 z-40 flex flex-col justify-end overflow-hidden overscroll-none">
      <div
        className={`absolute inset-0 ${BACKDROP}`}
        style={{
          opacity: backdropOpacity,
          transition: dragging ? 'none' : 'opacity 240ms ease',
        }}
        onClick={onClose}
      />
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal
        className={`relative mx-auto flex w-full max-w-[560px] flex-col rounded-t-[24px] bg-surface ring-1 ring-inset ring-white/[0.07] will-change-transform ${SHEET_SHADOW} ${
          full ? 'h-[calc(100dvh-24px)] sm:h-[calc(100dvh-40px)]' : 'max-h-[calc(100dvh-24px)] sm:max-h-[calc(100dvh-40px)]'
        }`}
        style={{
          transform: sheetTransform,
          transition: sheetTransition,
        }}
      >
        <div
          ref={headerRef}
          className="shrink-0 cursor-grab touch-none select-none active:cursor-grabbing"
          onPointerDown={onHeaderPointerDown}
          onPointerMove={onHeaderPointerMove}
          onPointerUp={(e) => onHeaderPointerEnd(e, false)}
          onPointerCancel={(e) => onHeaderPointerEnd(e, true)}
        >
          <div className="flex justify-center pt-3.5 pb-1.5">
            <span className="h-1 w-10 rounded-pill bg-white/22" />
          </div>
          <Header title={renderContent.title} onClose={onClose} hideClose />
        </div>
        <div
          ref={bodyRef}
          className="scrollbar-none min-h-0 flex-1 overflow-y-auto overscroll-y-contain"
        >
          {renderContent.children}
        </div>
        {renderContent.footer && <div className="shrink-0 px-6 pt-4 pb-[max(28px,env(safe-area-inset-bottom))]">{renderContent.footer}</div>}
      </div>
    </div>
  )
}

export function Dialog({
  open,
  onClose,
  children,
  title,
  width = 440,
  footer,
  hideClose = false,
}: {
  open: boolean
  onClose: () => void
  children: ReactNode
  title?: ReactNode
  width?: number
  footer?: ReactNode
  hideClose?: boolean
}) {
  useLayer(open, onClose)
  useBodyLock(open)
  const { mounted, leaving } = usePresence(open, 140)
  const lastContentRef = useRef<{ children: ReactNode; title?: ReactNode; footer?: ReactNode }>({ children, title, footer })
  if (open && children) {
    lastContentRef.current = { children, title, footer }
  }
  if (!mounted) return null
  const renderContent = open ? { children, title, footer } : lastContentRef.current
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className={`absolute inset-0 ${BACKDROP} ${leaving ? 'opacity-0 transition-opacity duration-150' : 'animate-fade-in'}`}
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal
        className={`relative flex max-h-[min(86dvh,calc(100dvh-32px))] w-full flex-col overflow-hidden rounded-[24px] bg-surface ${MODAL_SHADOW} ${
          leaving ? 'scale-[0.985] opacity-0 transition-all duration-150' : 'animate-pop-in'
        }`}
        style={{ maxWidth: width }}
      >
        <Header title={renderContent.title} onClose={onClose} hideClose={hideClose} />
        <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">{renderContent.children}</div>
        {renderContent.footer && <div className="shrink-0 px-6 pt-4 pb-6">{renderContent.footer}</div>}
      </div>
    </div>
  )
}

export function Drawer({ open, onClose, children, width = 480 }: { open: boolean; onClose: () => void; children: ReactNode; width?: number }) {
  useLayer(open, onClose)
  const { mounted, leaving } = usePresence(open, 170)
  const lastChildrenRef = useRef<ReactNode>(children)
  if (open && children) lastChildrenRef.current = children
  if (!mounted) return null
  return (
    <div className="fixed inset-0 z-40 flex justify-end p-3">
      <div
        className={`absolute inset-0 ${BACKDROP} ${leaving ? 'opacity-0 transition-opacity duration-150' : 'animate-fade-in'}`}
        onClick={onClose}
      />
      <aside
        role="dialog"
        aria-modal
        className={`relative flex h-full w-full flex-col overflow-hidden rounded-[24px] bg-canvas ${MODAL_SHADOW} ${
          leaving ? 'translate-x-4 opacity-0 transition-all duration-150' : 'animate-drawer-in'
        }`}
        style={{ maxWidth: width }}
      >
        {open ? children : lastChildrenRef.current}
      </aside>
    </div>
  )
}

export function Popover({
  trigger,
  children,
  align = 'end',
  width = 280,
  open,
  onOpenChange,
}: {
  trigger: (p: { open: boolean; toggle: () => void }) => ReactNode
  children: ReactNode | ((close: () => void) => ReactNode)
  align?: 'start' | 'end'
  width?: number
  open: boolean
  onOpenChange: (v: boolean) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const { mounted, leaving } = usePresence(open, 130)
  useLayer(open, () => onOpenChange(false))
  useEffect(() => {
    if (!open) return
    const on = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && onOpenChange(false)
    window.addEventListener('pointerdown', on)
    return () => window.removeEventListener('pointerdown', on)
  }, [open, onOpenChange])
  const close = () => onOpenChange(false)
  return (
    <div ref={ref} className="relative">
      {trigger({ open, toggle: () => onOpenChange(!open) })}
      {mounted && (
        <div
          className={`absolute top-full z-50 mt-2 overflow-hidden rounded-[24px] bg-surface shadow-[0_20px_48px_-12px_rgba(0,0,0,0.78),0_6px_18px_-4px_rgba(0,0,0,0.5),0_0_32px_0_rgba(255,255,255,0.02)] ${
            align === 'end' ? 'right-0' : 'left-0'
          } ${leaving ? '-translate-y-1 scale-[0.985] opacity-0 transition-all duration-120' : 'animate-pop-in'}`}
          style={{ width }}
        >
          {typeof children === 'function' ? children(close) : children}
        </div>
      )}
    </div>
  )
}

export function MenuItem({
  icon,
  children,
  onClick,
  danger,
  right,
}: {
  icon?: ReactNode
  children: ReactNode
  onClick?: () => void
  danger?: boolean
  right?: ReactNode
}) {
  return (
    <button
      onClick={onClick}
      className={`flex w-full items-center gap-2.5 rounded-full px-3.5 py-2.5 text-left text-12 transition-colors hover:bg-raised ${
        danger ? 'text-down' : 'text-fg'
      }`}
    >
      {icon && <span className={danger ? 'text-down' : 'text-fg-3'}>{icon}</span>}
      <span className="flex-1">{children}</span>
      {right}
    </button>
  )
}
