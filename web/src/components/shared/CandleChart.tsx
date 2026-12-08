import { useCallback, useRef, useState } from 'react'
import { Liveline, type CandlePoint, type LivelinePoint } from 'liveline'
import { formatUnixClock, tokenCandles, type CandleStream, type Timeframe } from '@/data/live'
import type { Token } from '@/types/domain'

const UP_HEX = '#2dff54'
const DOWN_HEX = '#ff2d41'
const CANDLE_BUFFER = 0.015
const PAD = { top: 10, right: 72, bottom: 26, left: 6 }
const STATS_ROW_H = 28

type HoverState = {
  x: number
  time: number
  candle: CandlePoint
  lineValue: number
}

function findCandleAtTime(candles: CandlePoint[], candleWidth: number, t: number): CandlePoint | null {
  if (!candles.length) return null
  let lo = 0
  let hi = candles.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const c = candles[mid]
    if (t < c.time) hi = mid - 1
    else if (t >= c.time + candleWidth) lo = mid + 1
    else return c
  }
  const idx = Math.max(0, Math.min(candles.length - 1, lo))
  return candles[idx]
}

function interpolateLineAtTime(points: LivelinePoint[], t: number): number | null {
  if (!points.length) return null
  if (t <= points[0].time) return points[0].value
  if (t >= points[points.length - 1].time) return points[points.length - 1].value
  let lo = 0
  let hi = points.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (points[mid].time <= t) lo = mid
    else hi = mid
  }
  const a = points[lo]
  const b = points[hi]
  const dt = b.time - a.time
  if (dt <= 0) return a.value
  return a.value + ((t - a.time) / dt) * (b.value - a.value)
}

export function CandleChart({
  token,
  tf,
  liveMcap,
  mode,
  metricLabel,
  height,
  format,
}: {
  token: Token
  tf: Timeframe
  liveMcap: number | null
  mode: 'candle' | 'line'
  metricLabel: string
  height: number
  format: (mcap: number) => string
}) {
  /* Real traded candles, read again every 10 s while the chart is on screen (the parent re-renders
     on the app tick, which is what asks). Nothing is drawn between readings that was not traded. */
  const { stream, why } = tokenCandles(token, tf, Date.now() / 1000)
  if (!stream) {
    return (
      <div style={{ height }} className="flex w-full items-center justify-center text-12 text-fg-5">
        {why}
      </div>
    )
  }
  return <CandlePlot token={token} stream={stream} liveValue={liveMcap ?? stream.liveCandle.close} mode={mode} metricLabel={metricLabel} height={height} format={format} />
}

function CandlePlot({
  token,
  stream,
  liveValue: liveMcap,
  mode,
  metricLabel,
  height,
  format,
}: {
  token: Token
  stream: CandleStream
  liveValue: number
  mode: 'candle' | 'line'
  metricLabel: string
  height: number
  format: (mcap: number) => string
}) {
  const [hover, setHover] = useState<HoverState | null>(null)
  const plotRef = useRef<HTMLDivElement>(null)

  const handleScrub = useCallback(
    (clientX: number) => {
      const el = plotRef.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      const px = clientX - rect.left
      const chartW = rect.width - PAD.left - PAD.right
      if (chartW <= 0 || px < PAD.left || px > rect.width - PAD.right) {
        setHover(null)
        return
      }

      const now = Date.now() / 1000
      const rightEdge = now + stream.windowSecs * CANDLE_BUFFER
      const leftEdge = rightEdge - stream.windowSecs
      const hoverTime = leftEdge + ((px - PAD.left) / chartW) * stream.windowSecs
      const allCandles = [...stream.candles, stream.liveCandle]
      const candle = findCandleAtTime(allCandles, stream.candleWidth, hoverTime)
      if (!candle) {
        setHover(null)
        return
      }

      const clampedTime = Math.min(now, Math.max(allCandles[0].time, hoverTime))
      const snappedX =
        mode === 'candle'
          ? PAD.left + ((candle.time + stream.candleWidth / 2 - leftEdge) / stream.windowSecs) * chartW
          : px
      const x = Math.min(rect.width - PAD.right, Math.max(PAD.left, snappedX))
      const lineValue = interpolateLineAtTime(stream.lineData, clampedTime) ?? candle.close

      setHover({
        x,
        time: mode === 'candle' ? candle.time : clampedTime,
        candle,
        lineValue,
      })
    },
    [stream, mode],
  )

  const first = stream.candles[0] ?? stream.liveCandle
  const lineColor = stream.liveCandle.close >= first.open ? UP_HEX : DOWN_HEX
  const activeCandle = hover?.candle ?? stream.liveCandle
  const isBull = activeCandle.close >= activeCandle.open
  const tone = isBull ? 'text-up' : 'text-down'
  const activeTime = hover ? hover.time : stream.liveCandle.time
  const activeLineVal = hover ? hover.lineValue : liveMcap
  const canvasHeight = Math.max(160, height - STATS_ROW_H)

  return (
    <div style={{ height }} className="flex w-full flex-col select-none">
      <div className="mb-1.5 flex min-h-5 flex-wrap items-center gap-x-4 gap-y-1 pl-1.5 text-12 leading-4">
        {mode === 'candle' ? (
          <>
            <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
              <span className="text-fg-3">O</span>
              <span className={`font-normal lg:font-medium ${tone}`}>{format(activeCandle.open)}</span>
            </span>
            <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
              <span className="text-fg-3">H</span>
              <span className={`font-normal lg:font-medium ${tone}`}>{format(activeCandle.high)}</span>
            </span>
            <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
              <span className="text-fg-3">L</span>
              <span className={`font-normal lg:font-medium ${tone}`}>{format(activeCandle.low)}</span>
            </span>
            <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
              <span className="text-fg-3">C</span>
              <span className={`font-normal lg:font-medium ${tone}`}>{format(activeCandle.close)}</span>
            </span>
            <span className="text-fg-5" aria-hidden>
              ·
            </span>
            <span className="whitespace-nowrap text-fg-3">{formatUnixClock(activeTime, false)}</span>
          </>
        ) : (
          <>
            <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
              <span className="text-fg-3">{metricLabel}</span>
              <span className="font-normal text-fg lg:font-medium">{format(activeLineVal)}</span>
            </span>
            <span className="text-fg-5" aria-hidden>
              ·
            </span>
            <span className="whitespace-nowrap text-fg-3">{formatUnixClock(hover ? hover.time : Date.now() / 1000, false)}</span>
          </>
        )}
      </div>

      <div
        ref={plotRef}
        style={{ height: canvasHeight }}
        className="relative w-full touch-pan-y cursor-crosshair"
        onPointerMove={(e) => handleScrub(e.clientX)}
        onPointerLeave={() => setHover(null)}
        onPointerCancel={() => setHover(null)}
      >
        <Liveline
          key={token.id}
          mode="candle"
          data={stream.lineData}
          value={liveMcap}
          candles={stream.candles}
          liveCandle={stream.liveCandle}
          candleWidth={stream.candleWidth}
          window={stream.windowSecs}
          lineMode={mode === 'line'}
          lineData={stream.lineData}
          lineValue={liveMcap}
          theme="dark"
          color={lineColor}
          grid
          badge
          badgeVariant="default"
          badgeTail
          fill
          pulse
          momentum
          scrub={false}
          lineWidth={2}
          formatValue={format}
          formatTime={(t) => formatUnixClock(t, false)}
          padding={PAD}
        />
        {hover && (
          <span
            aria-hidden
            className="pointer-events-none absolute w-px bg-line-strong"
            style={{
              left: hover.x,
              top: PAD.top,
              bottom: PAD.bottom,
            }}
          />
        )}
      </div>
    </div>
  )
}
