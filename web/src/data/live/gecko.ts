/*
 * WHAT COINGECKO SAYS ABOUT ONE COIN, for the coin page's Safety list, its GT Score chip and its Top traders
 * tab (services/read coin-gecko.ts, GET /coin/:id/coingecko; the Long Tail hackathon, 2026-12-14).
 *
 * Its own file because it is a separate read with its own cadence: the read service keeps CoinGecko's answer
 * for minutes (a coin too young to be indexed only for about one), so asking more often than once a minute
 * shows nothing new and only spends the service's CoinGecko budget.
 *
 * ★ EVERY ABSENCE CARRIES ITS REASON. Each of the three parts is either CoinGecko's answer or `{ missing: why }`
 * in the read's own words (`not_configured`, `not_indexed`, `not_recorded`, `busy`, `unavailable`). A read that
 * failed outright, or a read service that does not have this route yet (it answers 404), is `unavailable`,
 * never an empty list and never a zero. "unknown" from CoinGecko (its honeypot flag on Solana) stays "unknown".
 *
 * What breaks if changed carelessly: defaulting a missing number to 0 turns "CoinGecko has not looked" into
 * "nobody made money" or "no mint authority", which is exactly the claim the page must never make.
 */
import { read } from './read'
import { leftOfShare, type TraderLeft, type TransferRules } from '@insidor/contracts/coin-safety.ts'

export type GeckoWhy = 'not_configured' | 'not_indexed' | 'not_recorded' | 'busy' | 'unavailable'
export type GeckoMissing = { kind: 'missing'; why: GeckoWhy }

export type GeckoParts = { pool: number | null; transaction: number | null; creation: number | null; info: number | null; holders: number | null }
export type GeckoCheck = {
  kind: 'read'
  at: number
  gt: number | null
  gtParts: GeckoParts | null
  mintAuthority: 'yes' | 'no' | null
  freezeAuthority: 'yes' | 'no' | null
  holderCount: number | null
  /** Percent of supply, 0–100. */
  top10Pct: number | null
  /** The same less the wallets CoinGecko labels as pools. */
  top10ExPoolsPct: number | null
  honeypot: 'yes' | 'no' | 'unknown'
  /** Percent of supply the creator wallet CoinGecko names still holds, 0–100. */
  developerHoldingPct: number | null
  /** Made on a launchpad such as pump.fun: CoinGecko's launchpad details or our own launch record (the read decides). */
  launchpadCoin: boolean
  /** A transfer fee or hook on the token ('some'), none, or not read (null; also on a reply kept from before it was sent). */
  transferRules: TransferRules
}
export type GeckoTrader = {
  address: string
  realizedUsd: number | null
  unrealizedUsd: number | null
  boughtUsd: number | null
  soldUsd: number | null
  /** What it still holds over what it bought, 0–1; null when that cannot be said (see `left`). */
  heldShare: number | null
  /** The row, by the shared rule (contracts coin-safety.ts): holds, sold_out, by_transfer or unknown. */
  left: TraderLeft
  url: string
}
export type GeckoTraders = { kind: 'read'; at: number; list: GeckoTrader[]; stillHold: number; soldOut: number }
export type GeckoCreator = { kind: 'read'; at: number; address: string; realizedUsd: number | null; unrealizedUsd: number | null; coins: number | null; url: string }
export type GeckoReply = {
  check: GeckoCheck | GeckoMissing
  traders: GeckoTraders | GeckoMissing
  creator: GeckoCreator | GeckoMissing
}

/** The words CoinGecko's attribution guide asks for, wherever its data shows (services/read coin-gecko.ts CREDIT). */
export const GECKO_CREDIT = 'Data by Coingecko API'
export const GECKO_CREDIT_URL = 'https://www.coingecko.com/en/api'

/** The read service keeps a young coin's "not indexed yet" about this long, and a whole answer longer: asking faster shows nothing new. */
const ASK_EVERY_MS = 60_000

type W = any
const WHYS: readonly GeckoWhy[] = ['not_configured', 'not_indexed', 'not_recorded', 'busy', 'unavailable']
const n = (x: W): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null)
const yesNo = (x: W): 'yes' | 'no' | null => (x === 'yes' || x === 'no' ? x : null)
const str = (x: W): string | null => (typeof x === 'string' && x !== '' ? x : null)
const missing = (why: GeckoWhy): GeckoMissing => ({ kind: 'missing', why })
/* A part the reply left out, or one in a shape this page does not know, is `unavailable`: never a guess. */
const missingOf = (w: W): GeckoMissing => missing(WHYS.includes(w?.why) ? w.why : 'unavailable')
const solscan = (address: string) => `https://solscan.io/account/${address}`

function checkOf(w: W): GeckoCheck | GeckoMissing {
  if (w?.kind !== 'read') return missingOf(w)
  const p = w.gtParts
  return {
    kind: 'read',
    at: n(w.at) ?? Date.now(),
    gt: n(w.gtScore),
    gtParts: p && typeof p === 'object' ? { pool: n(p.pool), transaction: n(p.transaction), creation: n(p.creation), info: n(p.info), holders: n(p.holders) } : null,
    mintAuthority: yesNo(w.mintAuthority),
    freezeAuthority: yesNo(w.freezeAuthority),
    holderCount: n(w.holderCount),
    top10Pct: n(w.top10Pct),
    top10ExPoolsPct: n(w.top10ExPoolsPct),
    honeypot: w.honeypot === 'yes' || w.honeypot === 'no' ? w.honeypot : 'unknown',
    developerHoldingPct: n(w.developerHoldingPct),
    launchpadCoin: w.launchpadCoin === true,
    transferRules: w.transferRules === 'none' || w.transferRules === 'some' ? w.transferRules : null,
  }
}

function tradersOf(w: W): GeckoTraders | GeckoMissing {
  if (w?.kind !== 'read' || !Array.isArray(w.list)) return missingOf(w)
  const list: GeckoTrader[] = w.list.flatMap((t: W) => {
    const address = str(t?.address)
    if (address === null) return []
    /* Only a Solana explorer page for the wallet: the address is the read's, the link is built from it if absent. */
    const url = str(t.url)
    return [{
      address,
      realizedUsd: n(t.realizedUsd),
      unrealizedUsd: n(t.unrealizedUsd),
      boughtUsd: n(t.boughtUsd),
      soldUsd: n(t.soldUsd),
      heldShare: n(t.heldShare),
      /* A reply kept from before `left` was sent reads its share the old way (no share: unknown). */
      left: t.left === 'holds' || t.left === 'sold_out' || t.left === 'by_transfer' || t.left === 'unknown' ? t.left : leftOfShare(n(t.heldShare)),
      url: url !== null && url.startsWith('https://solscan.io/') ? url : solscan(address),
    }]
  })
  return { kind: 'read', at: n(w.at) ?? Date.now(), list, stillHold: n(w.stillHold) ?? 0, soldOut: n(w.soldOut) ?? 0 }
}

function creatorOf(w: W): GeckoCreator | GeckoMissing {
  const address = str(w?.address)
  if (w?.kind !== 'read' || address === null) return missingOf(w)
  const url = str(w.url)
  return {
    kind: 'read',
    at: n(w.at) ?? Date.now(),
    address,
    realizedUsd: n(w.realizedUsd),
    unrealizedUsd: n(w.unrealizedUsd),
    coins: n(w.coins),
    url: url !== null && url.startsWith('https://solscan.io/') ? url : solscan(address),
  }
}

const replies = new Map<string, GeckoReply>()
const askedAt = new Map<string, number>()
const going = new Map<string, Promise<void>>()
const UNREAD: GeckoReply = { check: missing('unavailable'), traders: missing('unavailable'), creator: missing('unavailable') }

/** CoinGecko's answer for the coin as last read; undefined until the first read has landed. */
export const getGecko = (id: string): GeckoReply | undefined => replies.get(id)

/** Reads the coin's CoinGecko answer unless it was asked in the last minute; resolves when it has landed. Never rejects. */
export function ensureGecko(id: string): Promise<void> {
  const inFlight = going.get(id)
  if (inFlight) return inFlight
  const last = askedAt.get(id)
  if (last !== undefined && Date.now() - last < ASK_EVERY_MS) return Promise.resolve()
  askedAt.set(id, Date.now())
  const p = read(`/coin/solana:${encodeURIComponent(id)}/coingecko`)
    .then(
      (w: W) => void replies.set(id, { check: checkOf(w?.check), traders: tradersOf(w?.traders), creator: creatorOf(w?.creator) }),
      /* An outage keeps the last good answer standing; with none, every part says it could not be read. */
      () => void (replies.has(id) || replies.set(id, UNREAD)),
    )
    .finally(() => going.delete(id))
  going.set(id, p)
  return p
}
