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
import type { LivelinePoint, ReferenceLine } from 'liveline'
import { formatTime } from '@/lib/format'
import type { Narrative, Post, Token, ViewsPoint } from '@/types/domain'
import { getMarket, supplyOf, type Fill, type MarketTf } from './store'

export type ViewsRange = '1h' | '6h' | 'all'
export type Timeframe = MarketTf

export const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1D']

/*
 * ★ THE CHART'S VIEWS ARE THE PHONE APP'S (the owner, 2026-12-09: "the intervals may need to be
 * changed"; mobile features/token/chart-view.ts): 1s, 1m, 5m, 1h, 1D and All, opening on All — the
 * coin's whole life zoomed out (the owner, 2026-11-24: "full zoomed out chart should load as the first
 * pop up"). 1s is built from the trades the page holds (the market serves 1m at its finest); All reads
 * the candle size that fits the life in about a hundred candles, one size coarser while a read comes
 * back full. '1s' and 'all' are never sent to the read service.
 */
export type ChartView = '1s' | '1m' | '5m' | '1h' | '1D' | 'all'
export const CHART_VIEWS: ChartView[] = ['1s', '1m', '5m', '1h', '1D', 'all']
export const viewLabel = (v: ChartView) => (v === 'all' ? 'All' : v)

const HOUR_MIN = 60
/** The candle size that fits a coin's life (minutes) in about a hundred candles (mobile `allTimeframe`). */
export function allTimeframe(ageMin: number | null): Timeframe {
  if (ageMin === null || !Number.isFinite(ageMin) || ageMin < 0) return '1h'
  if (ageMin <= 2 * HOUR_MIN) return '1m'
  if (ageMin <= 10 * HOUR_MIN) return '5m'
  if (ageMin <= 30 * HOUR_MIN) return '15m'
  if (ageMin <= 5 * 24 * HOUR_MIN) return '1h'
  if (ageMin <= 20 * 24 * HOUR_MIN) return '4h'
  return '1D'
}
/* 15m and 4h are built from the 5m and 1h reads, so they hold no more time and are stepped over. */
const COARSER: Record<Timeframe, Timeframe> = { '1m': '5m', '5m': '1h', '15m': '1h', '1h': '1D', '4h': '1D', '1D': '1D' }
/** The most candles one read returns; a read this full has older history it could not hold. */
export const FULL_READ = 1_000

/** What the read service is asked for a view; `step` sizes All up from what the age gave. */
export function fetchTimeframe(view: ChartView, ageMin: number | null, step = 0): Timeframe {
  if (view === '1s') return '1m'
  if (view === 'all') {
    let tf = allTimeframe(ageMin)
    for (let i = 0; i < step; i++) tf = COARSER[tf]
    return tf
  }
  return view
}

/** A bad print: a price more than this many times off its neighbour (mobile chart-data.ts). */
const OUTLIER = 100
/** One-second candles from fills alone, oldest first; a print 100x off its neighbour is left out. */
export function secondCandles(fills: readonly Fill[]): { t: number; o: number; h: number; l: number; c: number; v?: number }[] {
  const out: { t: number; o: number; h: number; l: number; c: number; v?: number }[] = []
  for (const f of fills) {
    if (!(f.p > 0) || !Number.isFinite(f.p)) continue
    const t = Math.floor(f.t / 1000) * 1000
    const last = out[out.length - 1]
    if (last !== undefined && (f.p / last.c > OUTLIER || last.c / f.p > OUTLIER)) continue
    /* Each fill carries its dollars, so a second's volume is the sum of its fills; one fill without them and that second has none. */
    if (last !== undefined && last.t === t) {
      const bar = { t, o: last.o, h: Math.max(last.h, f.p), l: Math.min(last.l, f.p), c: f.p }
      out[out.length - 1] = last.v === undefined || f.u === undefined ? bar : { ...bar, v: last.v + f.u }
    }
    else if (last === undefined || t > last.t) {
      const o = last?.c ?? f.p
      out.push({ t, o, h: Math.max(o, f.p), l: Math.min(o, f.p), c: f.p, ...(f.u === undefined ? {} : { v: f.u }) })
    }
  }
  return out
}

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

/** One bar of a coin's chart: its start (ms) and its open, high, low and close in the chart's unit; `v` the dollars traded in it, only where they were recorded. */
export type CoinBar = { t: number; o: number; h: number; l: number; c: number; v?: number }

/**
 * A coin's bars for a chart view, in market cap when the coin's supply is known (a launchpad coin's
 * billion, else its cap over its price), else in price. Null while they are being read or when there
 * are none; `why` then says which, in words a person can read. `readCandles` is how many the read
 * itself returned, for All's step. The whole history the read holds is given, not a window of it:
 * the chart opens on the last stretch and the rest is a drag away.
 *
 * ★ VOLUME ONLY WHERE IT WAS RECORDED. `hasVolume` is true only when every bar carries the dollars
 * traded in it (our own candles, read coin-candle `volume_usd`); one bar without it (the market
 * source's history in front of ours) and the view draws no volume at all, because a missing bar would
 * read as nothing traded.
 */
export function coinBars(
  token: Token,
  view: ChartView,
  step = 0,
): { bars: CoinBar[] | null; barSecs: number; unit: 'mcap' | 'price'; hasVolume: boolean; why: string | null; readCandles: number | null; byMarket: boolean; streaming: boolean } {
  const tf = fetchTimeframe(view, token.ageMin, step)
  const barSecs = view === '1s' ? 1 : TF_SECS[tf]
  const supply = supplyOf(token.id)
  const unit = supply !== null ? 'mcap' : 'price'
  /* The open chart is the one read that asks for the streamed price (`live`): a hover's read ahead never does. */
  const market = getMarket(token.id, tf, true)
  if (!market) return { bars: null, barSecs, unit, hasVolume: false, why: 'Reading the chart…', readCandles: null, byMarket: false, streaming: false }
  const source = view === '1s' ? secondCandles(market.fills) : market.candles
  if (source.length < 2) {
    const why = view === '1s' ? 'Not enough recent trades for 1s candles' : market.why ? 'No chart for this coin yet' : 'Not enough trades to draw a chart yet'
    return { bars: null, barSecs, unit, hasVolume: false, why, readCandles: market.readCandles, byMarket: false, streaming: false }
  }
  const k = supply ?? 1
  const bars: CoinBar[] = source.map((c) => ({ t: c.t, o: c.o * k, h: c.h * k, l: c.l * k, c: c.c * k, ...(c.v === undefined ? {} : { v: c.v }) }))
  /* The 1s view is built from the trades, every other from the candles: whichever drew it decides the credit (CoinChart.tsx). */
  const by = view === '1s' ? market.drawnBy.trades : market.drawnBy.candles
  return { bars, barSecs, unit, hasVolume: bars.every((b) => b.v !== undefined), why: null, readCandles: market.readCandles, byMarket: by === 'market' || by === 'both', streaming: view !== '1s' && market.streaming }
}
