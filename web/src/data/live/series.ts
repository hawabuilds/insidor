/*
 * The lines and candles the charts draw, built only from readings the read service gave.
 *
 * The sample build drew every chart from a seeded random walk that ended on the current
 * number. These helpers keep the same return shapes so the chart components did not have to
 * change their drawing, but each point is now a real reading: a post's views as we read
 * them, a narrative's views total per step, a coin's traded candles.
 *
 * Where there are fewer than two readings there is no line, and the caller says so instead
 * of drawing one. A reading that was withheld (null) is skipped, never drawn as zero.
 */
import type { CandlePoint, LivelinePoint, ReferenceLine } from 'liveline'
import { formatTime } from '@/lib/format'
import type { Narrative, Post, Token, ViewsPoint } from '@/types/domain'
import { getMarket, type MarketTf } from './store'

export type ViewsRange = '1h' | '6h' | 'all'
export type Timeframe = MarketTf

export const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1D']

export const TF_SECS: Record<Timeframe, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3600,
  '4h': 14_400,
  '1D': 86_400,
}

const TZ_OFFSET = (() => {
  const m = -new Date().getTimezoneOffset()
  const h = Math.trunc(m / 60)
  return `GMT${h >= 0 ? '+' : ''}${h}`
})()

export function clock(minAgo: number, withTz = false) {
  return formatTime(minAgo, withTz)
}

export function formatUnixClock(unixSec: number, withTz = false) {
  const d = new Date(unixSec * 1000)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return withTz ? `${hh}:${mm} ${TZ_OFFSET}` : `${hh}:${mm}`
}

function line(points: ViewsPoint[], nowSec: number, now: number | null): LivelinePoint[] {
  const out: LivelinePoint[] = []
  for (const p of points) if (p.v !== null) out.push({ time: p.t / 1000, value: p.v })
  out.sort((a, b) => a.time - b.time)
  /* The number on the card right now closes the line, so the chart and the card agree. */
  if (now !== null && (out.length === 0 || nowSec - out[out.length - 1].time > 1)) out.push({ time: nowSec, value: now })
  return out
}

/** A post's views as read over time, ending on the views it has now. */
export function viewsLiveline(post: Post, nowSec: number) {
  const data = line(post.points, nowSec, post.views)
  const lifeSec = Math.max(600, data.length ? nowSec - data[0].time : 600)
  return { data, lifeSec }
}

/** A narrative's views total over time, ending on its total now. */
export function narrativeLiveline(narrative: Narrative | undefined, nowSec: number) {
  const data = narrative ? line(narrative.points, nowSec, narrative.views) : []
  const lifeSec = Math.max(600, data.length ? nowSec - data[0].time : 600)
  return { data, lifeSec }
}

/** The values alone, for a small sparkline. Fewer than two readings: no sparkline. */
export function sparkValues(points: ViewsPoint[]): number[] {
  return points.filter((p) => p.v !== null).map((p) => p.v as number)
}

export function viewsWindowSecs(lifeSec: number, range: ViewsRange): number {
  if (range === '1h') return Math.min(3600, lifeSec)
  if (range === '6h') return Math.min(21600, lifeSec)
  return lifeSec
}

export function matchedReferenceLine(
  matchedRef: { value: number; matchedSecAgo: number } | undefined,
  windowSecs: number,
): ReferenceLine | undefined {
  if (!matchedRef || matchedRef.matchedSecAgo > windowSecs) return undefined
  return { value: matchedRef.value, label: 'Matched' }
}

export type CandleStream = {
  candles: CandlePoint[]
  liveCandle: CandlePoint
  lineData: LivelinePoint[]
  candleWidth: number
  windowSecs: number
  /** What the values are: market cap when the coin's cap is known, else its price. */
  unit: 'mcap' | 'price'
}

/**
 * A coin's traded candles for a timeframe. Null while they are being read or when there are
 * none; `why` then says which, in words a person can read.
 */
export function tokenCandles(token: Token, tf: Timeframe, nowSec: number, maxCount = 96): { stream: CandleStream | null; why: string | null } {
  const market = getMarket(token.id, tf)
  if (!market) return { stream: null, why: 'Reading the chart…' }
  const raw = market.candles.slice(-maxCount)
  if (raw.length < 2) return { stream: null, why: market.why ? 'No chart for this coin yet' : 'Not enough trades to draw a chart yet' }
  const last = raw[raw.length - 1].c
  const k = token.mcap !== null && last > 0 ? token.mcap / last : 1
  const candleWidth = TF_SECS[tf]
  const all: CandlePoint[] = raw.map((c) => ({ time: c.t / 1000, open: c.o * k, high: c.h * k, low: c.l * k, close: c.c * k }))
  const lineData: LivelinePoint[] = all.map((c) => ({ time: c.time + candleWidth, value: c.close }))
  lineData.unshift({ time: all[0].time, value: all[0].open })
  lineData[lineData.length - 1].time = Math.max(all[all.length - 1].time + 1, nowSec)
  const windowSecs = Math.max(20 * candleWidth, nowSec - all[0].time + candleWidth)
  return {
    stream: { candles: all.slice(0, -1), liveCandle: all[all.length - 1], lineData, candleWidth, windowSecs, unit: token.mcap !== null ? 'mcap' : 'price' },
    why: null,
  }
}
