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
 * ★ ONLY FACTS ON THE CHART: when the coin was created, when its post was posted, the keyhole pin
 *   where Insidor notified it, and a pin for every later push we sent about it (a comeback, an every-pick
 *   push) carrying the picture of the account whose post set it off (the owner, 2026-12-12, design A,
 *   after $Grokia's comeback push left no mark). No trader faces, no drawing tools, no indicators.
 * ★ LOCAL TIME. The library labels its axis in UTC; every time is shifted by this browser's offset
 *   before it goes in (`toChart`), so the axis, the crosshair and the markers all read local time.
 *
 * What breaks if changed carelessly: the library cannot read a CSS variable, so the colours here are
 * the theme's values written out (tokens: up #2dff54, down #ff2d41); change the theme, change them here.
 * And the licence: the engine is Apache-2.0 and asks for its notice and a link to TradingView — that
 * is the "Charts by TradingView" link in the landing page's footer (the owner, 2026-12-11: not on the
 * chart). Keep it.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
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
import { useLiveMcap } from '@/app/providers/StoreProvider'
import { Avatar } from '@/components/shared/Avatar'
import { CALLS, FULL_READ, coinBars, fetchTimeframe, getCoinDetail, pictureFallback, type ChartView, type CoinBar } from '@/data/live'
import { alertPins, alertWhen, isPhoneWidth, placePopup, POPUP_PLAYING_PX, popupWidth, popupWords, sinceMultiple, type CoinAlert } from '@/lib/alerts'
import { ago, multiple, multipleDown, usd } from '@/lib/format'
import { postService } from '@/services/postService'
import type { Post, Token } from '@/types/domain'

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
export const PIN_ICON = '/icons/icon-512.png?v=keyhole'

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
  /* The keyhole where we first showed the coin, as always; every later push its own picture pin (lib/alerts.ts).
     `alerts` is undefined on a coin detail made before this read field existed: none. */
  const pins = alertPins(detail?.alerts ?? [], detail?.notifiedAt ?? null)
  const callAt = pins.keyhole?.at ?? null
  /* The Board's own numbers for the call (services/read calls.ts), so the chart and the Board agree. */
  const call = CALLS.filter((c) => c.tokenId === token.id).sort((a, b) => a.discoveredMin - b.discoveredMin)[0]
  const callMcap = call?.entryMcap ?? detail?.notifiedMcap ?? pins.keyhole?.marketCapUsd ?? null
  const nowCap = useLiveMcap(token)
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
      alerts={pins.later}
      nowCap={nowCap}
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
  alerts,
  nowCap,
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
  /** The pushes after the first, oldest first: one picture pin each. */
  alerts: CoinAlert[]
  /** The coin's market cap now, for each pin's "since"; null when not known. */
  nowCap: number | null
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
  const alertRefs = useRef(new Map<number, HTMLDivElement>())
  const [alertOpen, setAlertOpen] = useState<number | null>(null)
  const alertKey = alerts.map((a) => a.at).join(',')
  const closeAlert = useCallback(() => setAlertOpen(null), [])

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
    /* Each later push on the candle of its moment, the keyhole's geometry. */
    for (const a of alerts) {
      const b = a.at >= firstMs ? barAt(a.at) : undefined
      const y = b ? price.priceToCoordinate(mode === 'candle' ? b.h : b.c) : null
      place(alertRefs.current.get(a.at) ?? null, b ? xOf(a.at) : null, y === null ? null : Math.max(PIN_PX + PIN_STEM, y) - PIN_PX - PIN_STEM)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- alertKey stands for the alerts
  }, [layout, bars, barSecs, mode, createdAt, postedAt, callAt, alertKey])

  useEffect(() => {
    if (!pinOpen) return
    const away = (e: PointerEvent) => {
      if (!pinRef.current?.contains(e.target as Node)) setPinOpen(false)
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [pinOpen])

  useEffect(() => {
    if (alertOpen === null) return
    const away = (e: PointerEvent) => {
      if (!alertRefs.current.get(alertOpen)?.contains(e.target as Node)) setAlertOpen(null)
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [alertOpen])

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
        {alerts.map((a) => (
          <AlertPin
            key={a.at}
            alert={a}
            nowCap={nowCap}
            open={alertOpen === a.at}
            onToggle={() => setAlertOpen((o) => (o === a.at ? null : a.at))}
            onOpen={() => setAlertOpen(a.at)}
            onClose={closeAlert}
            refEl={(el) => {
              if (el) alertRefs.current.set(a.at, el)
              else alertRefs.current.delete(a.at)
            }}
          />
        ))}
      </div>
    </div>
  )
}

/*
 * ★ A LATER PUSH'S PIN, AS DESIGN A DREW IT (the owner, 2026-12-12; the pop-up shrunk twice, nothing taken out):
 * the keyhole pin's circle and stem with the face of the account whose post set the push off — the same picture,
 * fallback and initials every handle shows (Avatar). Hover, or a tap on a phone, opens a small card beside it, on
 * the side away from the edge: who posted and when, the post's words and first picture, when we alerted, the cap
 * then, and how many times that cap it is now. A push with no post we hold shows the keyhole: never a made-up face.
 * ★ A REPOST OR A QUOTE, LIKE X (the owner's pick, "reposter on top"): the pin is the reposter's or quoter's face,
 * and so is the card's top row, with a small repost mark at its end for a repost; the original post sits folded in a
 * ringed box under it. A quote looks the same with the quoter's own words between their row and the box.
 * ★ A VIDEO PLAYS IN THE CARD ("Play 1, the pop-up grows in place"): its strip shows the poster with a play button;
 * a click widens the card to 340px (the screen less 32px on a phone) and plays it there, with sound and the
 * browser's controls, the post still around it. While it plays the card stays open whatever the mouse does; ✕,
 * Escape or a click outside closes it, and the video goes with it. The file is the one every feed card plays
 * (`post.video`, our own copy where we hold one).
 */
function AlertPin({
  alert,
  nowCap,
  open,
  onToggle,
  onOpen,
  onClose,
  refEl,
}: {
  alert: CoinAlert
  nowCap: number | null
  open: boolean
  onToggle: () => void
  onOpen: () => void
  onClose: () => void
  refEl: (el: HTMLDivElement | null) => void
}) {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const [playing, setPlaying] = useState<string | null>(null)
  const cardRef = useRef<HTMLSpanElement | null>(null)
  const [hovered, setHovered] = useState(false)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const alerted = alert.postId ? postService.getById(alert.postId) : undefined
  const face = alerted ? postService.getAccountById(alerted.accountId) : undefined
  const carried = alert.carries ? postService.getById(alert.carries.postId) : undefined
  const kind = carried ? alert.carries!.kind : null
  const since = sinceMultiple(nowCap, alert.marketCapUsd)
  const when = alertWhen(alert.at)
  const viewport = typeof window === 'undefined' ? POPUP_PLAYING_PX + 32 : window.innerWidth
  const width = popupWidth(playing !== null, viewport)
  /* A phone's card is smaller (alerts.ts popupWidth): its words cut to a few lines, its strip thinner. */
  const phone = isPhoneWidth(viewport)
  const lines = phone ? (playing !== null ? 2 : 3) : undefined
  const strip = phone ? 30 : 44
  const nestedStrip = phone ? 26 : 38

  /* Closed from outside (a click elsewhere, another pin): the video stops with it. */
  useEffect(() => {
    if (!open && playing !== null) setPlaying(null)
  }, [open, playing])

  /* Escape closes a playing card before the page hears it (the token page closes on Escape). */
  useEffect(() => {
    if (playing === null) return
    const on = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setPlaying(null)
      onClose()
    }
    window.addEventListener('keydown', on, true)
    return () => window.removeEventListener('keydown', on, true)
  }, [playing, onClose])

  /* ★ The card's place (alerts.ts placePopup): measured whenever it shows, and again as it grows (a picture or the
     video loading, Play widening it), as the page scrolls and as the window changes size. */
  const shown = open || hovered || playing !== null
  useLayoutEffect(() => {
    const el = rootRef.current
    const card = cardRef.current
    if (!shown || !el || !card) return
    const measure = () => {
      const pin = el.getBoundingClientRect()
      const bounds = visibleBounds(el)
      const p = placePopup(pin, { w: card.offsetWidth, h: card.offsetHeight }, bounds)
      setPos((old) => (old && old.left === p.left - pin.left && old.top === p.top - pin.top ? old : { left: p.left - pin.left, top: p.top - pin.top }))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(card)
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, true)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, true)
    }
  }, [shown, width])

  const play = (id: string) => {
    setPlaying(id)
    if (!open) onOpen()
  }
  const close = () => {
    setPlaying(null)
    onClose()
  }

  return (
    <div
      ref={(el) => {
        rootRef.current = el
        refEl(el)
      }}
      data-open={open || playing !== null || undefined}
      data-shown={shown || undefined}
      onPointerEnter={(e) => e.pointerType === 'mouse' && setHovered(true)}
      onPointerLeave={(e) => e.pointerType === 'mouse' && setHovered(false)}
      className="group/alert absolute top-0 z-[2] flex -translate-x-1/2 flex-col items-center hover:z-[3] data-[shown]:z-[5] data-[open]:z-[5]"
      style={{ width: PIN_PX, visibility: 'hidden' }}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-label={`Insidor alerted this coin at ${when}${face ? ` on @${face.handle}'s post` : ''}`}
        onPointerDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onClick={(e) => (e.stopPropagation(), playing !== null ? close() : onToggle())}
        className="relative z-[1] block cursor-pointer rounded-full p-0 shadow-[0_0_0_1px_var(--color-canvas),0_0_0_2.5px_var(--color-accent-text),0_4px_14px_2px_rgba(0,0,0,0.7)] transition-shadow duration-200 ease-[var(--ease-out-quint)] before:absolute before:-inset-2.5 before:content-[''] group-hover/alert:shadow-[0_0_0_0px_var(--color-canvas),0_0_0_1.5px_var(--color-accent-text),0_0_12px_3px_rgb(185_138_255/0.6)] group-data-[open]/alert:shadow-[0_0_0_0px_var(--color-canvas),0_0_0_1.5px_var(--color-accent-text),0_0_12px_3px_rgb(185_138_255/0.6)]"
        style={{ width: PIN_PX, height: PIN_PX }}
      >
        {face ? <Avatar account={face} size={PIN_PX} /> : <img src={PIN_ICON} alt="" draggable={false} className="size-full rounded-full object-cover" />}
      </button>
      <span aria-hidden className="w-[2px] rounded-full bg-accent-text" style={{ height: PIN_STEM }} />
      <span
        ref={cardRef}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        className={`pointer-events-none absolute z-[2] box-border translate-y-1 cursor-default rounded-[8px] bg-surface text-left opacity-0 shadow-[0_0_0_1px_var(--color-line),0_12px_32px_-8px_rgba(0,0,0,0.75),0_4px_12px_-2px_rgba(0,0,0,0.45)] transition-[opacity,transform] duration-150 group-hover/alert:pointer-events-auto group-hover/alert:translate-y-0 group-hover/alert:opacity-100 group-data-[open]/alert:pointer-events-auto group-data-[open]/alert:translate-y-0 group-data-[open]/alert:opacity-100 ${
          playing !== null ? 'px-[9px] py-2' : 'px-2 py-[7px]'
        }`}
        style={{ width, left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos === null ? 'hidden' : undefined }}
      >
        {playing !== null && (
          <button
            type="button"
            aria-label="Close"
            onClick={close}
            className="absolute top-1.5 right-1.5 z-[2] flex size-[22px] cursor-pointer items-center justify-center rounded-full bg-raised"
          >
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
              <path d="M1 1L9 9M9 1L1 9" stroke="#ababab" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
        )}
        {alerted && face && kind !== null && carried ? (
          <>
            {/* A repost's own text is only "RT @…": its row stands alone, the words are the original's below. */}
            <PopupPost post={alerted} size={15} thumbPx={strip} lines={lines} playing={playing} onPlay={play} bare={kind === 'repost'} mark={kind === 'repost' ? <RepostIcon /> : null} top />
            <span className="mt-[5px] block rounded-[6px] px-[7px] py-1.5 shadow-[0_0_0_1px_var(--color-line-strong)]">
              <PopupPost post={carried} size={13} thumbPx={nestedStrip} lines={lines} playing={playing} onPlay={play} />
            </span>
          </>
        ) : alerted && face ? (
          <PopupPost post={alerted} size={15} thumbPx={strip} lines={lines} playing={playing} onPlay={play} top />
        ) : null}
        {/* Each part stays whole: on a phone's narrow card the line breaks between parts ("2.0× since" drops a
            line), never inside one, which left "at" alone under "Alerted 16:59". */}
        <span className={`flex flex-wrap items-baseline gap-x-1 text-[10px] leading-[13px] tabular-nums ${alerted && face ? (playing !== null ? 'mt-1.5' : 'mt-[5px]') : ''}`}>
          <span className="whitespace-nowrap text-fg-3">Alerted {when}{alert.marketCapUsd !== null ? ' at' : ''}</span>
          {alert.marketCapUsd !== null && <span className="whitespace-nowrap text-fg">{usd(alert.marketCapUsd)}</span>}
          {since !== null && <span className="ml-auto whitespace-nowrap text-up">{multipleDown(since)} since</span>}
        </span>
      </span>
    </div>
  )
}

/** The part of the page the reader can see around `el`: the window, cut to every scrolling box it sits in. */
function visibleBounds(el: HTMLElement): { left: number; top: number; right: number; bottom: number } {
  let b = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight }
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p)
    if (!/(auto|scroll)/.test(`${o.overflowY}${o.overflowX}`)) continue
    const r = p.getBoundingClientRect()
    b = { left: Math.max(b.left, r.left), top: Math.max(b.top, r.top), right: Math.min(b.right, r.right), bottom: Math.min(b.bottom, r.bottom) }
  }
  return b
}

/** One post in the pop-up: its poster's row, its words, and its picture or video strip — or the video playing. */
function PopupPost({
  post,
  size,
  thumbPx,
  lines,
  playing,
  onPlay,
  bare,
  mark,
  top,
}: {
  post: Post
  size: number
  thumbPx: number
  /** Cut the words to this many lines (a phone); all of them when unset. */
  lines?: number
  playing: string | null
  onPlay: (id: string) => void
  /** The row alone, no words or media (a repost's own post). */
  bare?: boolean
  /** Drawn at the row's far end (the repost mark). */
  mark?: React.ReactNode
  /** The card's first row: room is left at its end for the ✕ while a video plays. */
  top?: boolean
}) {
  const author = postService.getAccountById(post.accountId)
  const posted = postedAtOf(post)
  const isVideo = post.media?.kind === 'video' && post.video !== undefined
  return (
    <>
      <span className={`flex min-w-0 items-center gap-[5px] ${playing !== null && top ? 'pr-6' : ''}`}>
        <Avatar account={author} size={size} />
        <span className="shrink-0 truncate text-[11px] leading-[14px] whitespace-nowrap text-fg">{author.name}</span>
        <span className="min-w-0 truncate text-[10px] leading-[14px] whitespace-nowrap text-fg-3">
          @{author.handle}
          {posted !== null && ` · ${alertWhen(posted)}`}
        </span>
        {mark && <span className="ml-auto flex shrink-0 items-center pl-1">{mark}</span>}
      </span>
      {bare ? null : post.text.trim() !== '' && <span className="mt-1 block text-[10px] leading-[13px] break-words whitespace-pre-line text-fg" style={lines ? { display: '-webkit-box', WebkitLineClamp: lines, WebkitBoxOrient: 'vertical', overflow: 'hidden' } : undefined}>{popupWords(post.text)}</span>}
      {playing === post.id && post.video ? (
        /* Started by the click that opened it, so the browser lets it play with sound. */
        <video
          src={post.video}
          poster={post.media?.src}
          autoPlay
          controls
          playsInline
          className="mt-[5px] block max-h-[40vh] w-full rounded-[6px] bg-black object-contain sm:max-h-[60vh]"
        />
      ) : !bare && post.media ? (
        <PopupThumb src={post.media.src} height={thumbPx} onPlay={isVideo ? () => onPlay(post.id) : undefined} />
      ) : null}
    </>
  )
}

/** When a post went up, as a moment; null for a post whose time the read did not say (a repost's unheld original). */
const postedAtOf = (post: Post): number | null => (post.postedMin > 0 ? Date.now() - post.postedMin * 60_000 : null)

function RepostIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#777" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0">
      <path d="M17 2l4 4-4 4" />
      <path d="M3 11V9a3 3 0 0 1 3-3h15" />
      <path d="M7 22l-4-4 4-4" />
      <path d="M21 13v2a3 3 0 0 1-3 3H3" />
    </svg>
  )
}

/**
 * The post's first picture or video frame as a strip: theirs first, our stored copy when theirs does not answer. A
 * video's strip is a button with a small round play mark; a click plays it in the card.
 */
function PopupThumb({ src, height, onPlay }: { src: string; height: number; onPlay?: () => void }) {
  const [failed, setFailed] = useState(0)
  const shown = failed === 0 ? src : failed === 1 ? pictureFallback.get(src) : undefined
  if (!shown) return null
  const img = <img src={shown} alt="" draggable={false} onError={() => setFailed((n) => n + 1)} className="block size-full object-cover" />
  if (!onPlay) return <span className="mt-[5px] block w-full overflow-hidden rounded-[5px]" style={{ height }}>{img}</span>
  return (
    <button
      type="button"
      aria-label="Play video"
      onClick={onPlay}
      className="relative mt-[5px] block w-full cursor-pointer overflow-hidden rounded-[5px] bg-black p-0"
      style={{ height }}
    >
      {img}
      <span className="absolute inset-0 flex items-center justify-center">
        <span className="flex size-[22px] items-center justify-center rounded-full bg-black/60">
          <svg width="9" height="10" viewBox="0 0 9 10" aria-hidden>
            <path d="M0 0L9 5L0 10Z" fill="#fff" />
          </svg>
        </span>
      </span>
    </button>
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
