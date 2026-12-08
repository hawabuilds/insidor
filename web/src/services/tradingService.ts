/*
 * What a holding is worth in SOL, from readings the screens already hold: the coin's last traded
 * price and SOL's dollar price.
 *
 * ★ NOTHING HERE PRICES A TRADE. The estimate this file used to work out for the trade panel
 * (local maths over price and pool, with a made-up 0.5% fee) is gone: a buy or sell is priced by
 * the trade service's own quote and by nothing else (session/trade.ts), and the fee shown is the
 * one that service reports. A second, local price beside the real one is how a person ends up
 * pressing Buy on a number that is not the trade.
 *
 * What breaks if changed carelessly: a holding whose coin has no price is unknown, not worthless;
 * the callers add these up, so the 0 returned here stands for "not counted" and the screens say a
 * dash where a single holding's value is shown.
 */
import { live } from '@/data/live'
import type { PortfolioPosition, Token } from '@/types/domain'

export const tradingService = {
  /** What a holding is worth in SOL at the coin's last price; 0 while the price is not read. */
  getPositionValueSol(position: PortfolioPosition, token: Token, _tick?: number): number {
    if (token.price === null || live.solUsd === null) return 0
    return (position.tokens * token.price) / live.solUsd
  },
}
