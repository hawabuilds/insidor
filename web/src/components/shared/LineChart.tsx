import { useEffect, useMemo, useRef, useState } from 'react'
import { Liveline, type HoverPoint, type LivelinePoint } from 'liveline'
import { formatUnixClock, narrativeById, narrativeLiveline, viewsLiveline, viewsWindowSecs, type ViewsRange } from '@/data/live'
import { compact } from '@/lib/format'
import type { Post } from '@/types/domain'

const ACCENT_HEX = '#9945ff'
const UP_HEX = '#2dff54'
const DOWN_HEX = '#ff2d41'

function resolveHex(color: string | undefined, data: number[]): string {
  if (!color) return data.length >= 2 && data[data.length - 1] >= data[0] ? UP_HEX : DOWN_HEX
  if (color.startsWith('#') || color.startsWith('rgb')) return color
  if (color.includes('chart-views') || color.includes('accent')) return ACCENT_HEX
  if (color.includes('up')) return UP_HEX
  if (color.includes('down')) return DOWN_HEX
  return ACCENT_HEX
}

/** Shown where a line needs at least two readings and there are fewer. */
function NoLine({ height }: { height: number }) {
  return (
    <div style={{ height }} className="flex w-full items-center justify-center text-12 text-fg-5">
      Not enough view readings to draw a line yet
    </div>
  )
}

function ViewsLine({
  id,
  data,
  lifeSec,
  value,
  range,
  height,
  onHover,
}: {
  id: string
  data: LivelinePoint[]
  lifeSec: number
  value: number
  range: ViewsRange
  height: number
  onHover?: (point: HoverPoint | null) => void
}) {
  if (data.length < 2) return <NoLine height={height} />
  return (
    <div style={{ height }} className="w-full select-none">
      <Liveline
        key={id}
        data={data}
        value={value}
        theme="dark"
        color={ACCENT_HEX}
        window={viewsWindowSecs(lifeSec, range)}
        grid
        badge
        badgeVariant="default"
        badgeTail
        fill
        pulse
        momentum
        scrub
        tooltipY={-999}
        exaggerate={range === '1h'}
        lineWidth={2}
        formatValue={(v) => compact(v, 1)}
        formatTime={(t) => formatUnixClock(t, false)}
        onHover={onHover}
        padding={{ top: 14, right: 64, bottom: 24, left: 4 }}
      />
    </div>
  )
}

/** A post's views as we read them over time. */
export function ViewsChart({
  post,
  range,
  height = 156,
  onHover,
}: {
  post: Post
  range: ViewsRange
  height?: number
  onHover?: (point: HoverPoint | null) => void
}) {
  const sig = `${post.id}:${post.points.length}:${post.views}`
  const seed = useMemo(() => viewsLiveline(post, Date.now() / 1000), [sig]) // eslint-disable-line react-hooks/exhaustive-deps
  return <ViewsLine id={post.id} data={seed.data} lifeSec={seed.lifeSec} value={post.views} range={range} height={height} onHover={onHover} />
}

/** A narrative's views total over time, as the read service reports it. */
export function CombinedViewsChart({
  narrativeId,
  range,
  height = 136,
  onHover,
}: {
  narrativeId: string
  range: ViewsRange
  height?: number
  onHover?: (point: HoverPoint | null) => void
}) {
  const narrative = narrativeById.get(narrativeId)
  const sig = `${narrativeId}:${narrative?.points.length ?? 0}:${narrative?.views ?? ''}`
  const seed = useMemo(() => narrativeLiveline(narrative, Date.now() / 1000), [sig]) // eslint-disable-line react-hooks/exhaustive-deps
  return <ViewsLine id={narrativeId} data={seed.data} lifeSec={seed.lifeSec} value={narrative?.views ?? 0} range={range} height={height} onHover={onHover} />
}

export function Sparkline({
  data,
  liveValue,
  width = 84,
  height = 26,
  color,
}: {
  data: number[]
  liveValue?: number
  width?: number
  height?: number
  color?: string
}) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const [inView, setInView] = useState(true)
  const spanSecs = 3600
  const dataSig = data.length >= 2 ? `${data.length}:${data[0].toFixed(2)}:${data[data.length - 1].toFixed(2)}` : ''

  const [points, setPoints] = useState<LivelinePoint[]>(() => {
    if (data.length < 2) return []
    const end = Date.now() / 1000
    const start = end - spanSecs
    const step = spanSecs / (data.length - 1)
    return data.map((value, i) => ({ time: start + i * step, value }))
  })
  const prevSigRef = useRef(dataSig)

  useEffect(() => {
    if (prevSigRef.current === dataSig) return
    prevSigRef.current = dataSig
    if (data.length < 2) {
      setPoints([])
      return
    }
    const end = Date.now() / 1000
    const start = end - spanSecs
    const step = spanSecs / (data.length - 1)
    setPoints(data.map((value, i) => ({ time: start + i * step, value })))
  }, [dataSig]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (liveValue === undefined || data.length < 2) return
    const now = Date.now() / 1000
    setPoints((prev) => {
      if (prev.length < 2) return prev
      const last = prev[prev.length - 1]
      if (now - last.time < 0.5) return [...prev.slice(0, -1), { time: now, value: liveValue }]
      const next = [...prev, { time: now, value: liveValue }]
      return next.length > 64 ? next.slice(-64) : next
    })
  }, [liveValue, data.length])

  useEffect(() => {
    const el = wrapRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(
      (entries) => setInView(entries[0]?.isIntersecting ?? true),
      { rootMargin: '80px' },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])

  if (data.length < 2) return null

  const hex = resolveHex(color, data)
  const current = liveValue ?? data[data.length - 1]

  return (
    <div ref={wrapRef} className="pointer-events-none shrink-0" style={{ width, height }} aria-hidden>
      <Liveline
        data={points}
        value={current}
        theme="dark"
        color={hex}
        window={spanSecs}
        grid={false}
        badge={false}
        fill
        pulse={false}
        momentum={false}
        scrub={false}
        paused={!inView}
        exaggerate
        lineWidth={1.5}
        padding={{ top: 4, right: 5, bottom: 4, left: 0 }}
        formatTime={() => ''}
      />
    </div>
  )
}

export function MetricLineChart({
  points,
  value,
  windowSecs,
  height = 84,
  tone = 'up',
  formatValue,
  formatTime,
  onHover,
}: {
  points: LivelinePoint[]
  value: number
  windowSecs: number
  height?: number
  tone?: 'up' | 'down' | 'accent'
  formatValue?: (v: number) => string
  formatTime?: (t: number) => string
  onHover?: (point: HoverPoint | null) => void
}) {
  if (points.length < 2) return null
  const hex = tone === 'down' ? DOWN_HEX : tone === 'accent' ? ACCENT_HEX : UP_HEX

  return (
    <div style={{ height }} className="w-full select-none">
      <Liveline
        data={points}
        value={value}
        theme="dark"
        color={hex}
        window={windowSecs}
        grid={false}
        badge={false}
        fill
        pulse={false}
        momentum={false}
        scrub={!!onHover}
        tooltipY={-999}
        exaggerate
        lineWidth={1.5}
        formatValue={formatValue}
        formatTime={formatTime ?? ((t) => formatUnixClock(t, false))}
        onHover={onHover}
        padding={{ top: 8, right: 6, bottom: 8, left: 2 }}
      />
    </div>
  )
}
