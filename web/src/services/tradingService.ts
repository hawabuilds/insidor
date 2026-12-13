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
 * ★ AN UNPRICED HOLDING IS NULL, NEVER 0 (the owner, 2026-12-13: "you're telling me my xQc bag is
 * worth zero dollars, zero sol"). This used to return 0 for "not counted", and the wallet drew that 0
 * as the bag's value and worked a -100% loss from it whenever SOL's or the coin's price was unread.
 * Null makes every caller say "not known": a dash with its reason, and no total or gain built on it.
 *
 * What breaks if changed carelessly: returning a number for an unpriced coin again. A member is told
 * their money is gone when only a reading is missing.
 */
import { live } from '@/data/live'
import type { PortfolioPosition, Token } from '@/types/domain'

export const tradingService = {
  /** What a holding is worth in SOL at the coin's last price; null while that price or SOL's is not read. */
  getPositionValueSol(position: PortfolioPosition, token: Token, _tick?: number): number | null {
    if (token.price === null || live.solUsd === null) return null
    return (position.tokens * token.price) / live.solUsd
  },
}
