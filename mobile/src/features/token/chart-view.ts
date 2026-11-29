/**
 * WHICH VIEW THE TOKEN CHART SHOWS, AND WHAT EACH ONE READS (the owner, 2026-10-27, after pump.fun's
 * chart: "our chart is currently zoomed in especially for new tokens"). A view is a timeframe the
 * market source serves, or one of two of our own:
 *
 *   All  the coin's whole life since launch, at the candle size that fits it in about
 *        `ALL_TARGET_BARS` candles: a coin an hour old in 1m candles, a week-old one in 1h. The
 *        first view for every coin (from 2026-11-24; before, only on its curve or under a day old).
 *   1s   one-second candles built from the latest trades the page holds (the source serves 1m at
 *        its finest): for a coin minutes old, where a minute is a long time.
 *
 * Pure and its own file, so the token page, the chart and `node --test` read one rule.
 *
 * What breaks if changed carelessly: `fetchTimeframe` must always name a timeframe the source
 * serves; '1s' and 'all' are never sent to it.
 */

import type { MarketTrade, MarketTimeframe } from '../../shared/api/index.ts';
import { TIMEFRAME_MS, isPlausiblePrice, type ChartPoint } from './chart-data.ts';

export type ChartView = '1s' | MarketTimeframe | 'all';

/** The rail, in its order: the fine views first and All last, as pump.fun's. */
export const VIEWS: readonly ChartView[] = ['1s', '1m', '5m', '1h', '1D', 'all'];

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** The candle size that fits a coin's life in about a hundred and twenty candles. */
export function allTimeframe(ageMs: number | null): MarketTimeframe {
  if (ageMs === null || !Number.isFinite(ageMs) || ageMs < 0) return '1h';
  if (ageMs <= 2 * HOUR) return '1m';
  if (ageMs <= 10 * HOUR) return '5m';
  if (ageMs <= 30 * HOUR) return '15m';
  if (ageMs <= 5 * DAY) return '1h';
  if (ageMs <= 20 * DAY) return '4h';
  return '1D';
}

/**
 * All's next size when a read came back full: the next one whose read reaches further back. 15m and
 * 4h are built from the 5m and 1h reads (the market adapter), so they hold no more time than those
 * and are stepped over.
 */
const COARSER: Readonly<Record<MarketTimeframe, MarketTimeframe>> = { '1m': '5m', '5m': '1h', '15m': '1h', '1h': '1D', '4h': '1D', '1D': '1D' };
/** The most candles one read returns; a read this full has older history it could not hold. */
export const FULL_READ = 1_000;

/**
 * ★ ALL STARTS AT THE LAUNCH, WHATEVER THE AGE SAID (the owner, 2026-11-14: "is it showing the full
 * chart from the token's launch date?"). All's candle size comes from the coin's age, and an unknown
 * age reads 1h: a thousand hours, 41 days, so SKYNET at 67 days drew a chart that looked born 41 days
 * ago. A read that comes back full (`FULL_READ` candles) has older history, so the page steps All one
 * size coarser (`step`) until the whole life fits. Pure: the page counts the steps.
 */
export function allStepAfter(step: number, view: ChartView, ageMs: number | null, candles: number | null): number {
  if (view !== 'all' || candles === null || candles < FULL_READ) return step;
  return fetchTimeframe('all', ageMs, step) === '1D' ? step : step + 1;
}

/** What is asked of the market source for a view; `step` sizes All up from what the age gave. */
export function fetchTimeframe(view: ChartView, ageMs: number | null, step = 0): MarketTimeframe {
  if (view === '1s') return '1m';
  if (view === 'all') {
    let tf = allTimeframe(ageMs);
    for (let i = 0; i < step; i++) tf = COARSER[tf];
    return tf;
  }
  return view;
}

/** One candle's length on screen, in ms. */
export function periodMs(view: ChartView, ageMs: number | null, step = 0): number {
  return view === '1s' ? 1_000 : TIMEFRAME_MS[fetchTimeframe(view, ageMs, step)];
}

/**
 * The first view: All, the coin's whole life zoomed out, for every coin (the owner, 2026-11-24: "full
 * zoomed out chart should load as the first pop up"). Until then only a coin on its curve or under a
 * day old opened on All and the rest on 1h. The arguments stay so the page and the read ahead
 * (shared/prefetch.ts) keep asking the one rule, and so the read ahead fetches All's own candles,
 * which the page then opens on without a second read.
 */
export function defaultView(_r: { readonly onCurve: boolean; readonly launchedAt: number | null; readonly now: number }): ChartView {
  return 'all';
}

export const viewLabel = (v: ChartView): string => (v === 'all' ? 'All' : v);

/** A trade under this many dollars is an indexer's dust, not a fill (chart-data.ts's own floor). */
const MIN_FILL_USD = 1e-6;

/** Candles of `bucketMs` built from trades alone, oldest first; a bad print is left out. */
export function tradesToCandles(trades: readonly MarketTrade[], bucketMs: number): ChartPoint[] {
  const fills = trades
    /* A fill whose dollar size went unreported is still a fill at its price (our own trade feed leaves some unsized):
       only a size known to be dust is left out. Requiring the size left a quiet coin's 1s view empty. */
    .flatMap((t) => (t.at.known && t.priceUsd.known && (!t.usd.known || t.usd.amount > MIN_FILL_USD) && isPlausiblePrice(t.priceUsd.amount) ? [{ t: t.at.at as number, price: t.priceUsd.amount }] : []))
    .sort((a, b) => a.t - b.t);
  const out: ChartPoint[] = [];
  for (const f of fills) {
    const t = Math.floor(f.t / bucketMs) * bucketMs;
    const last = out[out.length - 1];
    if (last !== undefined && !isPlausiblePrice(f.price, last.price)) continue;
    if (last !== undefined && last.t === t) {
      out[out.length - 1] = { ...last, price: f.price, high: Math.max(last.high ?? last.price, f.price), low: Math.min(last.low ?? last.price, f.price) };
    } else {
      const open = last?.price ?? f.price;
      out.push({ t, price: f.price, open, high: Math.max(open, f.price), low: Math.min(open, f.price) });
    }
  }
  return out;
}
