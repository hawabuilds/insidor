/*
 * Coins as the screens ask for them: the list, one coin, its holders and last trades, and what CoinGecko
 * says about it (its check, top traders and creator's record).
 *
 * Reads the live lists (data/live/store.ts). Holders and trades are the heavier per-coin
 * reads: asking for them here starts the read, and the answer is on screen a tick later.
 * Until then the list is empty and the caller says it is loading; nothing is invented.
 */
import { CALLS, TOKENS, ensureCoin, ensureGecko, getCoinDetail, getGecko, getMarket, narrativeById, tokenById, type GeckoReply } from '@/data/live'
import type { Call, CoinKind, CoinStatusKind, Holder, MarketTrade, Token } from '@/types/domain'

export const coinService = {
  getAll(): Token[] {
    return TOKENS
  },

  getById(id: string): Token | undefined {
    return tokenById.get(id)
  },

  getStoryCoins(narrativeId: string): Token[] {
    const ids = narrativeById.get(narrativeId)?.coinIds ?? []
    return ids.map((id) => tokenById.get(id)).filter((t): t is Token => Boolean(t))
  },

  getCalls(): Call[] {
    return CALLS
  },

  getKind(token: Token): CoinKind {
    if (token.postId) return 'matched'
    if (token.narrativeId) return 'story'
    return 'listed'
  },

  getStatus(token: Token): CoinStatusKind {
    const kind = this.getKind(token)
    return kind === 'listed' ? (token.ageMin !== null && token.ageMin < 60 ? 'listed' : 'unverified') : kind
  },

  /** The market cap we last read; null when the read service has not priced the coin. */
  getLiveMcap(token: Token, _tick?: number): number | null {
    return token.mcap
  },

  /** Top holders, or null while they are being read / when the service has none for this coin. */
  getHolders(token: Token): Holder[] | null {
    void ensureCoin(token.id)
    return getCoinDetail(token.id)?.holders ?? null
  },

  /** What CoinGecko says about the coin (data/live/gecko.ts), asked at most once a minute; undefined until the first answer lands. */
  getGecko(token: Token): GeckoReply | undefined {
    void ensureGecko(token.id)
    return getGecko(token.id)
  },

  /**
   * ★ ONE HOLDER COUNT PER COIN PAGE. CoinGecko's count when its check has one, credited where it shows; ours
   * (the read service's holder read) until then. Two counts on one page (ours 9,975 beside CoinGecko's 31,401 on
   * $Punch, 2026-12-14) made a judge ask which was true. Coin pages only: it starts a CoinGecko read.
   */
  getHolderCount(token: Token): { count: number | null; byGecko: boolean } {
    const check = this.getGecko(token)?.check
    if (check?.kind === 'read' && check.holderCount !== null) return { count: check.holderCount, byGecko: true }
    return { count: token.holders, byGecko: false }
  },

  getRecentTrades(token: Token): MarketTrade[] {
    return getMarket(token.id, '1m')?.trades ?? []
  },
}
