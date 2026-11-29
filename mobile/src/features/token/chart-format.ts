/**
 * The coin chart's words: the price axis labels, the time shown while scrubbing, the move the
 * header shows, and why a chart is empty. Trador's formats, on Insidor's price formatter, so the axis and the header
 * write one price the same way.
 *
 * Its own file because the chart library calls `chartPrice` for every axis label and the header
 * calls the rest; a second formatter in either place is two spellings of one number.
 */

import type { CoinMarket, MarketTimeframe } from '../../shared/api/index.ts';
import { formatPrice } from '../../shared/format/number.ts';

/** An axis label: the same digits as the price everywhere else. */
export const chartPrice = (n: number): string => formatPrice({ known: true, amount: n }).text;

/** The moment under the finger: "12 Oct, 3:45 pm". */
export function clock(ms: number): string {
  return new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
}

/** A percentage move, unsigned: the ▲ or ▼ in front carries the direction. */
export const movePercent = (pct: number): string => `${Math.abs(pct).toFixed(2)}%`;

/**
 * ★ THE MOVE IS LABELLED WITH THE TIME IT COVERS, NOT THE CANDLE SIZE (the owner, 2026-11-11: mihao
 * read "▲ 46123% 1h" on its 1h view). The move is first candle to latest across everything loaded —
 * fifteen days of 1h candles, sixteen hours of 1m — so "1h" read as a move in one hour that never
 * happened. The span is from the first candle's start to now: "45m", "16h", "15d".
 */
export function spanLabel(fromMs: number, toMs: number): string {
  const min = Math.max(1, Math.round((toMs - fromMs) / 60_000));
  if (min < 60) return `${min}m`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h}h`;
  return `${Math.round(h / 24)}d`;
}

/** Why there is no chart: still loading, the source failed, or too few candles in this view. */
export function chartNote(state: 'loading' | 'ready' | 'failed', market: CoinMarket | null, tf: MarketTimeframe | '1s'): string {
  if (state === 'loading') return 'Loading price history.';
  if (state === 'failed' || market?.kind === 'unavailable' || (market?.kind === 'read' && market.candles === null)) return 'Price history could not be read just now.';
  return `Not enough history for ${tf}`;
}

/**
 * ★ A MARKET-CAP AXIS LABEL, TO THREE SIGNIFICANT DIGITS (2026-11-24). The axis used the app's one
 * compact money format, which keeps one decimal under 10K and none above, so a coin moving inside a
 * narrow band labelled every line the same (TRENCHER: "2.5K, 2.5K, 2.5K, 2.4K, 2.4K" for 2.44K–2.50K).
 * Three digits tell those lines apart and still read "38.7K", "152K" and "1.5M" on an ordinary chart.
 * The axis only: caps printed elsewhere keep their own format. Pure.
 */
export function axisCap(n: number): string {
  if (!Number.isFinite(n)) return '';
  const sign = n < 0 ? '-' : '';
  const a = Math.abs(n);
  for (const [size, suffix] of [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']] as const) {
    if (a < size) continue;
    const text = String(Number((a / size).toPrecision(3)));
    /* 999.6K rounds to "1000K": the next unit says it plainly. */
    if (text === '1000' && suffix !== 'B') return `${sign}1${suffix === 'K' ? 'M' : 'B'}`;
    return `${sign}${text}${suffix}`;
  }
  return `${sign}${Number(a.toPrecision(3))}`;
}
