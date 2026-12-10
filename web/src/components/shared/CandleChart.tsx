import { useCallback, useEffect, useRef, useState } from 'react'
import { Liveline, type CandlePoint, type LivelinePoint } from 'liveline'
import { CALLS, FULL_READ, fetchTimeframe, formatUnixClock, getCoinDetail, tokenCandles, type CandleStream, type ChartView } from '@/data/live'
import { ago, multiple, usd } from '@/lib/format'
import type { Token } from '@/types/domain'

const UP_HEX = '#2dff54'
const DOWN_HEX = '#ff2d41'
const CANDLE_BUFFER = 0.015
const PAD = { top: 10, right: 72, bottom: 26, left: 6 }
const STATS_ROW_H = 28
/* The call pin (the owner, 2026-12-09: "the pin and circular ring around it ... high quality"): the
   logo in a 24px circle with a 1px dark line and a light-violet ring, on a 13px stem that touches the
   candle's wick. Violet because on the token page violet already marks Insidor (Matched, Caught,
   Trade); green read as "up" and sank into green candles. No dot at the tip (too much). On hover the
   dark gap closes and the ring glows, as on GMGN's and fomo's chart avatars. Drawn from the 512px icon so it stays sharp
   on every screen. */
const CALL_PX = 24
const CALL_STEM = 13
const CALL_LIFT = 0
const CALL_ICON = '/icons/icon-512.png?v=keyhole'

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

/*
 * ★ LIVELINE'S OWN VALUE RANGE, REDONE HERE. Liveline draws on a canvas and never says where a value
 * sits, so the call bubble works out the same range it does: the low and high of every candle in the
 * window (the live one too) with 12% margin, or a 10% band when flat (liveline 0.0.7, dist
 * computeCandleRange; line mode uses the candle range as well). Liveline eases into a new range over a
 * few frames; the bubble goes straight to where the line ends up. If liveline is upgraded, check this
 * still matches it.
 */
function candleRange(candles: CandlePoint[]): { min: number; max: number } | null {
  let min = Infinity
  let max = -Infinity
  for (const c of candles) {
    if (c.low < min) min = c.low
    if (c.high > max) max = c.high
  }
  if (!isFinite(min) || !isFinite(max)) return null
  const range = max - min
  const minRange = range * 0.1 || 0.4
  if (range < minRange) {
    const mid = (min + max) / 2
    return { min: mid - minRange / 2, max: mid + minRange / 2 }
  }
  return { min: min - range * 0.12, max: max + range * 0.12 }
}

/* "05:07" for a call today, "7 Dec 05:07" for an older one: a bare clock on a days-old call reads as today. */
function callMoment(unixSec: number): string {
  const d = new Date(unixSec * 1000)
  const today = new Date().toDateString() === d.toDateString()
  return today ? formatUnixClock(unixSec, false) : `${d.getDate()} ${d.toLocaleString('en-GB', { month: 'short' })} ${formatUnixClock(unixSec, false)}`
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
  view,
  step = 0,
  onFullRead,
  liveMcap: _liveMcap,
  mode,
  metricLabel,
  height,
  format,
}: {
  token: Token
  view: ChartView
  /** All's steps up from the candle size its age gave. */
  step?: number
  /** All's read came back full: older history exists, so the parent steps All one size coarser. */
  onFullRead?: () => void
  liveMcap: number | null
  mode: 'candle' | 'line'
  metricLabel: string
  height: number
  format: (mcap: number) => string
}) {
  /* Real traded candles, read again every 4 s while the chart is on screen (the parent re-renders on
     the app tick, which is what asks), with each live trade since laid over the last candle. Nothing is
     drawn that was not traded. */
  const { stream, why, readCandles } = tokenCandles(token, view, Date.now() / 1000, step)
  const full = view === 'all' && readCandles !== null && readCandles >= FULL_READ && fetchTimeframe('all', token.ageMin, step) !== '1D'
  useEffect(() => {
    if (full) onFullRead?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per full read of a view and step, not per render
  }, [full, view, step])
  if (!stream) {
    return (
      <div style={{ height }} className="flex w-full items-center justify-center text-12 text-fg-5">
        {why}
      </div>
    )
  }
  const detail = getCoinDetail(token.id)
  const callAt = detail?.notifiedAt != null ? detail.notifiedAt / 1000 : null
  /* The x's in the bubble's card are the Board's own (services/read calls.ts): the cap at the call
     minute and the peak multiple from there, so the chart and the Board never show two numbers for one
     call. One multiple only, the peak (the owner, 2026-12-09). */
  const call = CALLS.filter((c) => c.tokenId === token.id).sort((a, b) => a.discoveredMin - b.discoveredMin)[0]
  const callMcap = call?.entryMcap ?? detail?.notifiedMcap ?? null
  const peakX = call?.multiple ?? null
  return (
    <CandlePlot
      token={token}
      stream={stream}
      liveValue={stream.liveCandle.close}
      mode={mode}
      metricLabel={metricLabel}
      height={height}
      format={format}
      callAt={callAt}
      callMcap={callMcap}
      peakX={peakX}
    />
  )
}

function CandlePlot({
  token,
  stream,
  liveValue: liveMcap,
  mode,
  metricLabel,
  height,
  format,
  callAt,
  callMcap,
  peakX,
}: {
  token: Token
  stream: CandleStream
  liveValue: number
  mode: 'candle' | 'line'
  metricLabel: string
  height: number
  format: (mcap: number) => string
  /** When Insidor first showed the coin, unix seconds; null draws no bubble. */
  callAt: number | null
  callMcap: number | null
  peakX: number | null
}) {
  const [hover, setHover] = useState<HoverState | null>(null)
  const plotRef = useRef<HTMLDivElement>(null)
  const callRef = useRef<HTMLDivElement>(null)
  /* A phone has no hover: a tap on the pin opens its card (and its glow), a tap anywhere else closes it. */
  const [callOpen, setCallOpen] = useState(false)
  useEffect(() => {
    if (!callOpen) return
    const away = (e: PointerEvent) => {
      if (!callRef.current?.contains(e.target as Node)) setCallOpen(false)
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [callOpen])
  const latest = useRef({ stream, mode })
  latest.current = { stream, mode }

  /*
   * ★ THE KEYHOLE BUBBLE WHERE INSIDOR CALLED THE COIN (the owner, 2026-12-09: the phone chart's
   * bubble, redrawn for the web UI). It sits over the candle holding the call moment, just above its
   * wick (in line mode, on the line), moved every frame because the window slides with the clock. It is
   * hidden when the call is outside the window, or older than the first candle we have: a bubble on a
   * candle that is not the call's would be a claim we cannot back.
   */
  useEffect(() => {
    if (callAt === null) return
    let raf = 0
    const place = () => {
      raf = requestAnimationFrame(place)
      const el = callRef.current
      const box = plotRef.current
      if (!el || !box) return
      const { stream: s, mode: m } = latest.current
      const chartW = box.clientWidth - PAD.left - PAD.right
      const chartH = box.clientHeight - PAD.top - PAD.bottom
      const now = Date.now() / 1000
      const rightEdge = now + s.windowSecs * CANDLE_BUFFER
      const leftEdge = rightEdge - s.windowSecs
      const all = [...s.candles, s.liveCandle]
      const visible = all.filter((c) => c.time + s.candleWidth >= leftEdge && c.time <= rightEdge)
      const range = candleRange(visible)
      const candle = findCandleAtTime(all, s.candleWidth, callAt)
      if (!range || !candle || chartW <= 0 || chartH <= 0 || callAt < all[0].time || callAt < leftEdge || callAt > now) {
        el.style.visibility = 'hidden'
        return
      }
      const toY = (v: number) => PAD.top + (1 - (v - range.min) / (range.max - range.min)) * chartH
      const t = m === 'candle' ? candle.time + s.candleWidth / 2 : callAt
      const v = m === 'candle' ? candle.high : (interpolateLineAtTime(s.lineData, callAt) ?? candle.close)
      const x = PAD.left + ((t - leftEdge) / s.windowSecs) * chartW
      const pinH = CALL_PX + CALL_STEM
      const tipY = Math.max(PAD.top + pinH, toY(v) - CALL_LIFT)
      el.style.visibility = 'visible'
      /* The label opens toward the middle of the chart so the card's edge never cuts it. */
      el.dataset.side = x < box.clientWidth / 2 ? 'left' : 'right'
      el.style.transform = `translate(${Math.round(x - CALL_PX / 2)}px, ${Math.round(tipY - pinH)}px)`
    }
    place()
    return () => cancelAnimationFrame(raf)
  }, [callAt])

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
        {callAt !== null && (
          <div
            ref={callRef}
            data-open={callOpen || undefined}
            className="group/call absolute top-0 left-0 z-[2] flex flex-col items-center"
            style={{ width: CALL_PX, visibility: 'hidden' }}
          >
            <button
              type="button"
              aria-expanded={callOpen}
              aria-label={`Insidor notified this coin at ${callMoment(callAt)}`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => (e.stopPropagation(), setCallOpen((o) => !o))}
              className="relative z-[1] block cursor-pointer rounded-full p-0 before:absolute before:-inset-2.5 before:content-[''] shadow-[0_0_0_1px_var(--color-canvas),0_0_0_2.5px_var(--color-accent-text),0_4px_14px_2px_rgba(0,0,0,0.7)] transition-shadow duration-200 ease-[var(--ease-out-quint)] group-hover/call:shadow-[0_0_0_0px_var(--color-canvas),0_0_0_1.5px_var(--color-accent-text),0_0_12px_3px_rgb(185_138_255/0.6)] group-data-[open]/call:shadow-[0_0_0_0px_var(--color-canvas),0_0_0_1.5px_var(--color-accent-text),0_0_12px_3px_rgb(185_138_255/0.6)]"
              style={{ width: CALL_PX, height: CALL_PX }}
            >
              <img src={CALL_ICON} alt="" draggable={false} className="size-full rounded-full object-cover" />
            </button>
            {/* The stem runs from under the ring down to the wick, so the pin reads as one piece. */}
            <span aria-hidden className="w-[2px] rounded-full bg-accent-text" style={{ height: CALL_STEM }} />
            {/* The card (the owner, 2026-12-09, option 2 of four): the app's tooltip surface on two lines,
                worded as the Board words it ("Notified 7h ago"), then the cap at that moment and the
                Board's peak multiple, only the multiple in colour. Opens toward the chart's middle so the
                card's edge never cuts it. */}
            <span className="pointer-events-none absolute bottom-full mb-2 w-max rounded-[10px] bg-surface px-2.5 py-2 opacity-0 ring-1 ring-line shadow-[0_12px_32px_-8px_rgba(0,0,0,0.75),0_4px_12px_-2px_rgba(0,0,0,0.45)] transition-[opacity,transform] duration-150 translate-y-1 group-hover/call:translate-y-0 group-hover/call:opacity-100 group-data-[open]/call:translate-y-0 group-data-[open]/call:opacity-100 group-data-[side=left]/call:left-0 group-data-[side=right]/call:right-0">
              <span className="block text-12 leading-4 text-fg-3">Notified {ago((Date.now() / 1000 - callAt) / 60)} ago</span>
              <span className="mt-1 flex items-baseline gap-2.5 text-[13px] leading-4 tabular-nums">
                <span className="text-fg">{callMcap !== null ? usd(callMcap) : '—'}</span>
                {peakX !== null && (
                  <span>
                    <span className="text-up">{multiple(peakX)}</span> <span className="text-fg-3">peak</span>
                  </span>
                )}
              </span>
            </span>
          </div>
        )}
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
