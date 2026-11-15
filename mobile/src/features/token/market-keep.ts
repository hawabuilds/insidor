/**
 * ★ A READ THAT CAME BACK SHORT NEVER TAKES DOWN WHAT THE PAGE ALREADY SHOWS (the owner, 2026-11-14,
 * before Breakpoint: "there should be no message saying trades are not available or chart cannot be
 * shown"). The token page re-reads its market every few seconds. The market source refuses requests
 * in bursts on its free plan, so one of those reads can come back with the candles or the trades
 * unread, or not at all. That one read used to replace a drawn chart with "Price history could not be
 * read just now" until the next read, seconds later. Here the page keeps, per view, the last candles
 * and the last trades it read, and a short read takes the missing part from them.
 *
 * And a view that has never been read whole says it is loading, not that it failed, until
 * `GIVE_UP_MS` of reads have all come back short (the same wait the chart report gives up at). Only
 * then is "could not be read" true.
 *
 * Pure and its own file, so `node --test` holds the rule; TokenView.tsx holds the state.
 *
 * What breaks if changed carelessly: the view key. Kept candles are only ever another read of the
 * SAME timeframe. Laying 1h candles under a 1m view would draw a chart that never happened.
 */

import type { CoinMarket, MarketTimeframe } from '../../shared/api/index.ts';

type Read = Extract<CoinMarket, { kind: 'read' }>;

/** The last whole parts read for one timeframe. */
export interface Kept {
  readonly tf: MarketTimeframe;
  readonly candles: Read['candles'];
  readonly chartFrom: number | null;
  readonly trades: Read['trades'];
  /** The last read of this view that came back at all, for when a read fails outright. */
  readonly last: Read | null;
}

/** The read the page shows: the new read, with any part it lacks taken from the last whole read of the same view. Pure. */
export function steady(kept: Kept | null, next: CoinMarket | null, tf: MarketTimeframe): { readonly shown: CoinMarket | null; readonly kept: Kept | null } {
  const same = kept !== null && kept.tf === tf ? kept : null;
  if (next === null || next.kind !== 'read') {
    /* Failed or unavailable: the last read of this view stands, if there is one. */
    return { shown: same?.last ?? next, kept: same };
  }
  const candles = next.candles ?? same?.candles ?? null;
  const chartFrom = next.candles !== null ? next.chartFrom : (same?.chartFrom ?? next.chartFrom);
  const trades = next.trades ?? same?.trades ?? null;
  const shown: Read = candles === next.candles && trades === next.trades ? next : { ...next, candles, chartFrom, trades };
  return { shown, kept: { tf, candles, chartFrom, trades, last: shown } };
}

/** Whether a part still missing is only late (keep saying loading) or has been missing long enough to say so. Pure. */
export function stillWaiting(missingSince: number | null, now: number, giveUpMs: number): boolean {
  return missingSince !== null && now - missingSince < giveUpMs;
}
