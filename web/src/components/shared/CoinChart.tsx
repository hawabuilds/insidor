/**
 * A COIN'S CHART ON THE TOKEN PAGE, drawn by Lightweight Charts (TradingView's open-source engine,
 * the one the phone app already uses) and dressed entirely as Insidor: the app's green and red, its
 * typeface, its pills (the owner, 2026-12-11: "keep its ui aesthetic … nice and simple"; the
 * competitors' pages all run TradingView's big product and look alike). It replaces the liveline
 * canvas, which had no volume, no zoom, no dates on its time axis and no price scale we could read.
 *
 * Its own component because the library owns a canvas: the chart is made once per mount and fed,
 * never rebuilt on a new trade, so a drag or a zoom survives the four-second reads and the live line.
 *
 * ★ WHAT IS DRAWN IS WHAT TRADED. Candles and volume are the read's (services/read own-market.ts),
 *   with each live trade laid over the last one (store.ts `withLive`). Volume is drawn only when every
 *   bar of the view carries it (series.ts `coinBars`): a gap would read as nothing traded.
 * ★ ONLY FACTS ON THE CHART: when the coin was created, when its post was posted, and the keyhole pin
 *   where Insidor notified it. No trader faces, no drawing tools, no indicators (the owner's call).
 * ★ LOCAL TIME. The library labels its axis in UTC; every time is shifted by this browser's offset
 *   before it goes in (`toChart`), so the axis, the crosshair and the markers all read local time.
 *
 * What breaks if changed carelessly: the library cannot read a CSS variable, so the colours here are
 * the theme's values written out (tokens: up #2dff54, down #ff2d41); change the theme, change them here.
 * And the licence: the engine is Apache-2.0 and asks for its notice and a link to TradingView — that
 * is the "Charts by TradingView" link in the landing page's footer (the owner, 2026-12-11: not on the
 * chart). Keep it.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  PriceScaleMode,
  TickMarkType,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type MouseEventParams,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts'
import { CALLS, FULL_READ, coinBars, fetchTimeframe, getCoinDetail, type ChartView, type CoinBar } from '@/data/live'
import { ago, multiple, usd } from '@/lib/format'
import type { Token } from '@/types/domain'

const UP = '#2dff54'
const DOWN = '#ff2d41'
const UP_VOL = 'rgba(45,255,84,0.28)'
const DOWN_VOL = 'rgba(255,45,65,0.28)'
const AXIS_TEXT = '#777777'
const GRID = 'rgba(255,255,255,0.045)'
const CROSS = '#474747'
const LABEL_BG = '#242424'
/** Bars shown when a view opens (All shows the whole life). */
const OPEN_BARS = 96
/** The pin (the owner, 2026-12-09): the keyhole in a 24px circle on a 13px stem touching the wick. */
const PIN_PX = 24
const PIN_STEM = 13
const PIN_ICON = '/icons/icon-512.png?v=keyhole'

export type ScaleMode = 'normal' | 'log' | 'percent'

/** Unix seconds shifted so the library's UTC axis reads this browser's local time. */
const toChart = (ms: number): UTCTimestamp => (Math.floor(ms / 1000) - new Date(ms).getTimezoneOffset() * 60) as UTCTimestamp
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const pad2 = (n: number) => String(n).padStart(2, '0')
/** A shifted chart time as the clock and date it stands for. */
function chartTimeWords(t: number, kind: 'time' | 'day' | 'full' | 'seconds'): string {
  const d = new Date(t * 1000)
  const clock = `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`
  if (kind === 'time') return clock
  if (kind === 'seconds') return `${clock}:${pad2(d.getUTCSeconds())}`
  const day = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`
  return kind === 'day' ? day : `${day} ${clock}`
}
/** A real moment (ms) as "9 Dec". */
export const dayWords = (ms: number) => {
  const d = new Date(ms)
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`
}

type Readout = { bar: CoinBar; live: boolean }

export function CoinChart({
  token,
  view,
  step,
  onFullRead,
  mode,
  scale,
  height,
  format,
  createdAt,
  postedAt,
}: {
  token: Token
  view: ChartView
  step: number
  /** All's read came back full: older history exists, so the parent steps All one size coarser. */
  onFullRead: () => void
  mode: 'candle' | 'line'
  scale: ScaleMode
  height: number
  /** A chart value (market cap) as the label the page shows (cap, or price in the price view). */
  format: (v: number) => string
  /** When the coin was created (ms); null draws no Coin created marker. */
  createdAt: number | null
  /** When the coin's source post was posted (ms); null draws no Posted marker. */
  postedAt: number | null
}) {
  const { bars, barSecs, hasVolume, why, readCandles } = coinBars(token, view, step)
  const full = view === 'all' && readCandles !== null && readCandles >= FULL_READ && fetchTimeframe('all', token.ageMin, step) !== '1D'
  useEffect(() => {
    if (full) onFullRead()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per full read of a view and step, not per render
  }, [full, view, step])
  const detail = getCoinDetail(token.id)
  const callAt = detail?.notifiedAt ?? null
  /* The Board's own numbers for the call (services/read calls.ts), so the chart and the Board agree. */
  const call = CALLS.filter((c) => c.tokenId === token.id).sort((a, b) => a.discoveredMin - b.discoveredMin)[0]
  const callMcap = call?.entryMcap ?? detail?.notifiedMcap ?? null
  const peakX = call?.multiple ?? null
  if (!bars) {
    return (
      <div style={{ height }} className="flex w-full items-center justify-center text-12 text-fg-5">
        {why}
      </div>
    )
  }
  return (
    <Plot
      key={token.id}
      bars={bars}
      barSecs={barSecs}
      viewKey={`${view}|${step}`}
      fitAll={view === 'all'}
      hasVolume={hasVolume}
      mode={mode}
      scale={scale}
      height={height}
      format={format}
      createdAt={createdAt}
      postedAt={postedAt}
      coinLogo={token.logo ?? null}
      callAt={callAt}
      callMcap={callMcap}
      peakX={peakX}
    />
  )
}

function Plot({
  bars,
  barSecs,
  viewKey,
  fitAll,
  hasVolume,
  mode,
  scale,
  height,
  format,
  createdAt,
  postedAt,
  coinLogo,
  callAt,
  callMcap,
  peakX,
}: {
  bars: CoinBar[]
  barSecs: number
  viewKey: string
  fitAll: boolean
  hasVolume: boolean
  mode: 'candle' | 'line'
  scale: ScaleMode
  height: number
  format: (v: number) => string
  createdAt: number | null
  postedAt: number | null
  coinLogo: string | null
  callAt: number | null
  callMcap: number | null
  peakX: number | null
}) {
  const hostRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const priceRef = useRef<ISeriesApi<'Candlestick'> | ISeriesApi<'Line'> | null>(null)
  const volRef = useRef<ISeriesApi<'Histogram'> | null>(null)
  const shownRef = useRef<{ key: string; first: number; count: number; mode: string } | null>(null)
  const formatRef = useRef(format)
  formatRef.current = format
  const barsRef = useRef(bars)
  barsRef.current = bars
  const [hover, setHover] = useState<Readout | null>(null)
  const [layout, setLayout] = useState(0)
  const pinRef = useRef<HTMLDivElement>(null)
  const createdRef = useRef<HTMLDivElement>(null)
  const postedRef = useRef<HTMLDivElement>(null)
  const [pinOpen, setPinOpen] = useState(false)

  const byTime = useMemo(() => new Map(bars.map((b) => [toChart(b.t) as number, b])), [bars])
  const byTimeRef = useRef(byTime)
  byTimeRef.current = byTime

  /* The chart, made once. */
  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const chart = createChart(host, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: AXIS_TEXT,
        fontSize: 11,
        fontFamily: getComputedStyle(document.body).fontFamily,
        attributionLogo: false,
      },
      grid: { vertLines: { color: GRID }, horzLines: { color: GRID } },
      rightPriceScale: { borderVisible: false, minimumWidth: 64 },
      timeScale: {
        borderVisible: false,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 4,
        tickMarkFormatter: (t: Time, type: TickMarkType) =>
          chartTimeWords(t as number, type === TickMarkType.Time || type === TickMarkType.TimeWithSeconds ? 'time' : 'day'),
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: CROSS, style: LineStyle.Dashed, labelBackgroundColor: LABEL_BG },
        horzLine: { color: CROSS, style: LineStyle.Dashed, labelBackgroundColor: LABEL_BG },
      },
      localization: {
        /* The scale reads "$2.4M", not "$2.40M": trailing zeros before K/M/B are dropped (option A's readable scale). */
        priceFormatter: (v: number) => formatRef.current(v).replace(/(\.\d*?)0+([KMB])$/, '$1$2').replace(/\.([KMB])$/, '$1'),
        timeFormatter: (t: Time) => chartTimeWords(t as number, 'full'),
      },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
      handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: true, axisDoubleClickReset: true },
    })
    chartRef.current = chart
    const onMove = (p: MouseEventParams<Time>) => {
      if (p.time === undefined || p.point === undefined) return setHover(null)
      const bar = byTimeRef.current.get(p.time as number)
      setHover(bar ? { bar, live: false } : null)
    }
    chart.subscribeCrosshairMove(onMove)
    const relayout = () => setLayout((n) => n + 1)
    chart.timeScale().subscribeVisibleLogicalRangeChange(relayout)
    const ro = new ResizeObserver(relayout)
    ro.observe(host)
    return () => {
      ro.disconnect()
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(relayout)
      chart.unsubscribeCrosshairMove(onMove)
      chart.remove()
      chartRef.current = null
      priceRef.current = null
      volRef.current = null
      shownRef.current = null
    }
  }, [])

  /* Double-click anywhere on the chart: back to how the view opened. */
  const fitView = () => {
    const chart = chartRef.current
    if (!chart) return
    const n = barsRef.current.length
    if (fitAll || n <= OPEN_BARS) chart.timeScale().fitContent()
    else chart.timeScale().setVisibleLogicalRange({ from: n - OPEN_BARS, to: n + 3 })
  }

  /* The series for the mode, and the scale. */
  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    if (priceRef.current) chart.removeSeries(priceRef.current)
    if (volRef.current) chart.removeSeries(volRef.current)
    priceRef.current =
      mode === 'candle'
        ? chart.addSeries(CandlestickSeries, {
            upColor: UP,
            downColor: DOWN,
            wickUpColor: UP,
            wickDownColor: DOWN,
            borderVisible: false,
            priceLineStyle: LineStyle.Dashed,
          })
        : chart.addSeries(LineSeries, { color: UP, lineWidth: 2, priceLineStyle: LineStyle.Dashed, crosshairMarkerRadius: 3 })
    volRef.current = hasVolume
      ? chart.addSeries(HistogramSeries, { priceScaleId: 'volume', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false })
      : null
    if (volRef.current) chart.priceScale('volume').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } })
    chart.priceScale('right').applyOptions({ scaleMargins: { top: 0.1, bottom: hasVolume ? 0.22 : 0.08 } })
    shownRef.current = null
  }, [mode, hasVolume])

  useEffect(() => {
    chartRef.current
      ?.priceScale('right')
      .applyOptions({ mode: scale === 'log' ? PriceScaleMode.Logarithmic : scale === 'percent' ? PriceScaleMode.Percentage : PriceScaleMode.Normal })
  }, [scale])

  useEffect(() => {
    chartRef.current?.applyOptions({ timeScale: { secondsVisible: barSecs < 60 } })
  }, [barSecs])

  /* ★ FED, NOT REBUILT. The same view with the same first bar gets only its last bar (or a new one)
     updated, so a drag or zoom stays where the person put it; a new view, or a read that changed the
     history, is set whole and opened on its last stretch. */
  useEffect(() => {
    const chart = chartRef.current
    const price = priceRef.current
    if (!chart || !price || bars.length === 0) return
    const first = toChart(bars[0].t) as number
    const shown = shownRef.current
    const asPrice = (b: CoinBar) =>
      mode === 'candle' ? { time: toChart(b.t), open: b.o, high: b.h, low: b.l, close: b.c } : { time: toChart(b.t), value: b.c }
    const asVol = (b: CoinBar) => ({ time: toChart(b.t), value: b.v ?? 0, color: b.c >= b.o ? UP_VOL : DOWN_VOL })
    const lineUp = bars[bars.length - 1].c >= bars[0].o
    if (mode === 'line') (price as ISeriesApi<'Line'>).applyOptions({ color: lineUp ? UP : DOWN })
    const sameHistory = shown !== null && shown.key === viewKey && shown.first === first && shown.mode === mode && (bars.length === shown.count || bars.length === shown.count + 1)
    if (sameHistory) {
      const tail = bars.slice(Math.max(0, shown.count - 1))
      for (const b of tail) {
        price.update(asPrice(b) as never)
        volRef.current?.update(asVol(b))
      }
    } else {
      price.setData(bars.map(asPrice) as never)
      volRef.current?.setData(bars.map(asVol))
      if (shown === null || shown.key !== viewKey || shown.mode !== mode) fitView()
    }
    shownRef.current = { key: viewKey, first, count: bars.length, mode }
    setLayout((n) => n + 1)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fitView reads refs
  }, [bars, viewKey, mode, hasVolume])

  /* ★ THE THINGS LAID OVER THE CHART: the keyhole pin on the candle where Insidor notified the coin,
     and the Coin created / Posted chips on the time axis. Placed from the library's own coordinates
     after every move; hidden when their moment is off screen or before the first bar we hold (a
     marker on a candle that is not its moment would be a claim we cannot back). */
  useEffect(() => {
    const chart = chartRef.current
    const price = priceRef.current
    const host = hostRef.current
    if (!chart || !price || !host) return
    const firstMs = bars[0].t
    const lastEnd = bars[bars.length - 1].t + barSecs * 1000
    const barAt = (ms: number) => {
      const start = Math.floor((ms - firstMs) / (barSecs * 1000)) * barSecs * 1000 + firstMs
      return bars.find((b) => b.t === start) ?? [...bars].reverse().find((b) => b.t <= ms)
    }
    const xOf = (ms: number) => {
      if (ms < firstMs || ms > Math.max(lastEnd, Date.now())) return null
      const b = barAt(ms)
      return b ? chart.timeScale().timeToCoordinate(toChart(b.t)) : null
    }
    const width = host.clientWidth - chart.priceScale('right').width()
    const place = (el: HTMLDivElement | null, x: number | null, y?: number | null) => {
      if (!el) return
      if (x === null || x < 0 || x > width || y === null) {
        el.style.visibility = 'hidden'
        return
      }
      el.style.visibility = 'visible'
      el.dataset.side = x < width / 2 ? 'left' : 'right'
      el.style.left = `${Math.round(x)}px`
      if (y !== undefined) el.style.top = `${Math.round(y)}px`
    }
    /* The two axis marks: each kept whole inside the plot (its point, `--at`, still on its moment), and
       when they would overlap, Posted keeps only its ring (its hover still gives the time). */
    const mark = (el: HTMLDivElement | null, x: number | null): DOMRect | null => {
      if (!el) return null
      if (x === null || x < 0 || x > width) {
        el.style.visibility = 'hidden'
        return null
      }
      el.dataset.tight = ''
      const w = el.offsetWidth
      const anchor = el.dataset.anchor === 'start' ? 9 : w / 2
      const left = Math.max(0, Math.min(width - w, x - anchor))
      el.style.left = `${Math.round(left)}px`
      el.style.setProperty('--at', `${Math.round(x - left)}px`)
      el.style.visibility = 'visible'
      return new DOMRect(left, 0, w, 1)
    }
    const created = mark(createdRef.current, createdAt === null ? null : xOf(createdAt))
    const posted = mark(postedRef.current, postedAt === null ? null : xOf(postedAt))
    if (created && posted && posted.left < created.right + 6 && created.left < posted.right + 6 && postedRef.current) {
      postedRef.current.dataset.tight = '1'
      const x = posted.left + parseFloat(postedRef.current.style.getPropertyValue('--at'))
      postedRef.current.style.left = `${Math.round(x - 5)}px`
      postedRef.current.style.setProperty('--at', '5px')
    }
    if (callAt !== null) {
      const b = callAt >= firstMs ? barAt(callAt) : undefined
      const y = b ? price.priceToCoordinate(mode === 'candle' ? b.h : b.c) : null
      place(pinRef.current, b ? xOf(callAt) : null, y === null ? null : Math.max(PIN_PX + PIN_STEM, y) - PIN_PX - PIN_STEM)
    }
  }, [layout, bars, barSecs, mode, createdAt, postedAt, callAt])

  useEffect(() => {
    if (!pinOpen) return
    const away = (e: PointerEvent) => {
      if (!pinRef.current?.contains(e.target as Node)) setPinOpen(false)
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [pinOpen])

  const shown = hover ?? { bar: bars[bars.length - 1], live: true }
  const tone = shown.bar.c >= shown.bar.o ? 'text-up' : 'text-down'
  const READOUT_H = 24
  return (
    <div style={{ height }} className="flex w-full flex-col select-none">
      <div className="mb-1 flex min-h-5 flex-wrap items-center gap-x-4 gap-y-1 pl-1 text-12 leading-4 tabular-nums" style={{ minHeight: READOUT_H - 4 }}>
        {mode === 'candle' ? (
          (['O', 'H', 'L', 'C'] as const).map((k) => (
            <span key={k} className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
              <span className="text-fg-3">{k}</span>
              <span className={`font-normal lg:font-medium ${tone}`}>{format(k === 'O' ? shown.bar.o : k === 'H' ? shown.bar.h : k === 'L' ? shown.bar.l : shown.bar.c)}</span>
            </span>
          ))
        ) : (
          <span className="font-normal text-fg lg:font-medium">{format(shown.bar.c)}</span>
        )}
        {hasVolume && shown.bar.v !== undefined && (
          <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
            <span className="text-fg-3">Vol</span>
            <span className="text-fg-2">{usd(shown.bar.v)}</span>
          </span>
        )}
        <span className="whitespace-nowrap text-fg-4">{chartTimeWords(toChart(shown.bar.t), barSecs < 60 ? 'seconds' : 'full')}</span>
      </div>
      <div className="relative min-h-0 flex-1 cursor-crosshair touch-pan-y" onDoubleClick={fitView}>
        <div ref={hostRef} className="absolute inset-0" />
        <CreatedMark refEl={createdRef} when={createdAt} logo={coinLogo} />
        <PostedMark refEl={postedRef} when={postedAt} />
        {callAt !== null && (
          <div
            ref={pinRef}
            data-open={pinOpen || undefined}
            className="group/call absolute top-0 z-[2] flex -translate-x-1/2 flex-col items-center"
            style={{ width: PIN_PX, visibility: 'hidden' }}
          >
            <button
              type="button"
              aria-expanded={pinOpen}
              aria-label={`Insidor notified this coin ${ago((Date.now() - callAt) / 60_000)} ago`}
              onPointerDown={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onClick={(e) => (e.stopPropagation(), setPinOpen((o) => !o))}
              className="relative z-[1] block cursor-pointer rounded-full p-0 shadow-[0_0_0_1px_var(--color-canvas),0_0_0_2.5px_var(--color-accent-text),0_4px_14px_2px_rgba(0,0,0,0.7)] transition-shadow duration-200 ease-[var(--ease-out-quint)] before:absolute before:-inset-2.5 before:content-[''] group-hover/call:shadow-[0_0_0_0px_var(--color-canvas),0_0_0_1.5px_var(--color-accent-text),0_0_12px_3px_rgb(185_138_255/0.6)] group-data-[open]/call:shadow-[0_0_0_0px_var(--color-canvas),0_0_0_1.5px_var(--color-accent-text),0_0_12px_3px_rgb(185_138_255/0.6)]"
              style={{ width: PIN_PX, height: PIN_PX }}
            >
              <img src={PIN_ICON} alt="" draggable={false} className="size-full rounded-full object-cover" />
            </button>
            <span aria-hidden className="w-[2px] rounded-full bg-accent-text" style={{ height: PIN_STEM }} />
            <span className="pointer-events-none absolute bottom-full mb-2 w-max translate-y-1 rounded-[10px] bg-surface px-2.5 py-2 opacity-0 shadow-[0_12px_32px_-8px_rgba(0,0,0,0.75),0_4px_12px_-2px_rgba(0,0,0,0.45)] ring-1 ring-line transition-[opacity,transform] duration-150 group-hover/call:translate-y-0 group-hover/call:opacity-100 group-data-[open]/call:translate-y-0 group-data-[open]/call:opacity-100 group-data-[side=left]/call:left-0 group-data-[side=right]/call:right-0">
              <span className="block text-12 leading-4 text-fg-3">Notified {ago((Date.now() - callAt) / 60_000)} ago</span>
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
      </div>
    </div>
  )
}

/** Height of the library's time-axis row, where the two markers sit over the tick labels. */
const AXIS_ROW = 26

/*
 * ★ COIN CREATED, AS OPTION B DREW IT (the owner, 2026-12-11: "i like the way coin created looks in B
 * … below the chart"): the coin's own logo, "Coin created" and the day, sitting in the time-axis row
 * on a canvas-coloured backing so the tick label under it never shows through. Hover gives the exact
 * time. Hidden when the moment is off screen or before the first bar held.
 */
function CreatedMark({ refEl, when, logo }: { refEl: React.RefObject<HTMLDivElement | null>; when: number | null; logo: string | null }) {
  if (when === null) return null
  const d = new Date(when)
  return (
    <div ref={refEl} data-anchor="start" className="pointer-events-none absolute bottom-0 z-[1]" style={{ height: AXIS_ROW, visibility: 'hidden' }}>
      <span
        title={`Coin created ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${pad2(d.getHours())}:${pad2(d.getMinutes())}`}
        className="pointer-events-auto flex h-full items-center gap-1.5 bg-canvas pr-6 text-[11px] leading-4 whitespace-nowrap text-fg-2"
      >
        {logo ? <img src={logo} alt="" className="size-4 rounded-[4px] object-cover" draggable={false} /> : <span className="size-1.5 rounded-full bg-fg-4" />}
        Coin created <span className="text-fg-4">{dayWords(when)}</span>
      </span>
    </div>
  )
}

/* POSTED, AS OPTION A DREW IT: a small hollow ring on the axis line and "Posted 08:23" under it. */
function PostedMark({ refEl, when }: { refEl: React.RefObject<HTMLDivElement | null>; when: number | null }) {
  if (when === null) return null
  const d = new Date(when)
  return (
    <div ref={refEl} className="group/posted pointer-events-none absolute bottom-0 z-[2]" style={{ height: AXIS_ROW + 5, visibility: 'hidden' }}>
      <span
        aria-hidden
        title={`Posted ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${pad2(d.getHours())}:${pad2(d.getMinutes())}`}
        className="pointer-events-auto block size-[9px] rounded-full bg-canvas ring-[1.5px] ring-fg-3"
        style={{ marginLeft: 'calc(var(--at, 50%) - 4.5px)' }}
      />
      <span
        title={`Posted ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${pad2(d.getHours())}:${pad2(d.getMinutes())}`}
        className="pointer-events-auto mt-0.5 block bg-canvas px-1 text-[11px] leading-4 whitespace-nowrap text-fg-2 group-data-[tight=1]/posted:hidden"
      >
        Posted <span className="text-fg-4">{pad2(d.getHours())}:{pad2(d.getMinutes())}</span>
      </span>
    </div>
  )
}
