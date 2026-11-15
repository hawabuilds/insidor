/**
 * WHAT A PERSON'S CHART ACTUALLY SHOWED, AS ONE OUTCOME FOR PRODUCT ANALYTICS.
 *
 * A session replay shows one person; this answers for everyone. Each token page reports once
 * (`chart_shown`, CoinChart.tsx) which of these it ended in, so a broken chart is a number on a
 * dashboard rather than something found by watching videos:
 *
 *   drawn               candles were painted on a canvas with a size on screen (PriceChart.tsx)
 *   too_little_history  the read came back with no candles: the frame says so (one candle is drawn: a coin hours old on 1D is one true day candle, 2026-11-14)
 *   unreadable          the read failed or the source had none: the frame says so
 *   still_loading       nothing had come back after `GIVE_UP_MS`
 *   not_drawn           the candles were here but no canvas painted them by `GIVE_UP_MS`: the bug
 *                       this exists to catch (the library failed to load, or drew at zero size)
 *   left_before_shown   the person left the page (it stays kept, hidden) before any of the above:
 *                       a hidden chart cannot paint, so it is never counted as not drawn
 *
 * Split from CoinChart so the rule is tested under `node --test`, which cannot load a `.tsx`.
 *
 * What breaks if changed carelessly: an outcome renamed starts a new line in every saved insight.
 * Add outcomes; do not rename them. And `drawn` must stay the canvas's own word: deciding it from
 * the data alone would report a chart that never appeared as a chart that did.
 */

import type { CoinMarket } from '../../shared/api/index.ts';

/** How long a chart has to show something before it is reported as not having done so. */
export const GIVE_UP_MS = 15_000;

export type ChartOutcome = 'drawn' | 'too_little_history' | 'unreadable' | 'still_loading' | 'not_drawn' | 'left_before_shown';

/** The outcome so far, or null while it is still fair to wait. */
export function chartOutcome(r: {
  readonly state: 'loading' | 'ready' | 'failed';
  readonly market: CoinMarket | null;
  readonly candles: number;
  readonly drawn: boolean;
  readonly waitedMs: number;
}): ChartOutcome | null {
  if (r.drawn) return 'drawn';
  const late = r.waitedMs >= GIVE_UP_MS;
  if (r.state === 'loading') return late ? 'still_loading' : null;
  if (r.state === 'failed' || r.market?.kind === 'unavailable' || (r.market?.kind === 'read' && r.market.candles === null)) return 'unreadable';
  if (r.candles < 1) return 'too_little_history';
  return late ? 'not_drawn' : null;
}
