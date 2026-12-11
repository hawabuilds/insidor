/*
 * A WALLET'S TRADE HISTORY, AS THE READ SERVICE LISTS IT: every buy, sell, SOL send and coin launch
 * made through Insidor, from the phone app or this site, newest first, a page at a time
 * (GET /wallet/:address/trades, services/read trade-history.ts). It replaced a list this browser
 * kept of its own sends, which missed every trade made elsewhere and could never say one landed.
 *
 * Apart from the screens so the paging, the decoding and the re-read after a trade live in one
 * place; apart from session/trade.ts because that file is the money path and this only reads.
 *
 * ★ EVERY FIELD IS DECODED ON ITS OWN. A missing amount is null and drawn as a dash, never 0; an
 *   unknown status or kind drops the row rather than guessing it.
 * ★ A STATUS IS THE SERVICE'S WORD. `pending` is "the chain took it, not yet seen landed", never
 *   "failed"; only `failed` is a failure.
 * ★ ONLY TRADES MADE THROUGH INSIDOR. A buy in another wallet app is a holding with no history
 *   row; the screen says so in one line.
 *
 * What breaks if changed carelessly: a failed read must stay "couldn't be read". Drawing it as
 * "No trades yet" tells a member their money moved nowhere.
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { keptReply } from '@/data/live/kept'
import { read } from '@/data/live/read'

export type TradeKind = 'buy' | 'sell' | 'transfer' | 'launch'
export type TradeStatus = 'pending' | 'confirmed' | 'failed'

export type TradeRow = {
  kind: TradeKind
  /** The coin; null for a SOL send. */
  mint: string | null
  ticker: string | null
  name: string | null
  /** A send's recipient. */
  to: string | null
  /** Base units as decimal strings (see services/read trade-history.ts for which is which); null when not recorded. */
  inAmount: string | null
  outAmount: string | null
  status: TradeStatus
  signature: string | null
  error: string | null
  /** The coin's market cap near the fill, dollars; null when not stamped. */
  marketCapUsd: number | null
  at: number
}

type State =
  | { address: string | null; state: 'loading'; rows: TradeRow[]; next: null; more: 'idle' }
  | { address: string; state: 'ready'; rows: TradeRow[]; next: number | null; more: 'idle' | 'loading' | 'failed' }
  | { address: string; state: 'failed'; rows: TradeRow[]; next: null; more: 'idle' }

const KINDS: readonly TradeKind[] = ['buy', 'sell', 'transfer', 'launch']
const STATUSES: readonly TradeStatus[] = ['pending', 'confirmed', 'failed']
const amount = (v: unknown): string | null => (typeof v === 'string' && /^\d+$/.test(v) && !/^0+$/.test(v) ? v : null)
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null)

/** One row from the wire, or null when its kind, status or time cannot be said truthfully. */
function rowOf(v: unknown): TradeRow | null {
  if (typeof v !== 'object' || v === null) return null
  const o = v as Record<string, unknown>
  const kind = KINDS.find((k) => k === o.kind)
  const status = STATUSES.find((s) => s === o.status)
  const at = typeof o.at === 'number' && Number.isFinite(o.at) && o.at > 0 ? o.at : null
  if (kind === undefined || status === undefined || at === null) return null
  const cap = typeof o.marketCapUsd === 'number' && Number.isFinite(o.marketCapUsd) && o.marketCapUsd > 0 ? o.marketCapUsd : null
  return {
    kind,
    mint: text(o.mint),
    ticker: text(o.ticker),
    name: text(o.name),
    to: text(o.to),
    inAmount: amount(o.inAmount),
    outAmount: amount(o.outAmount),
    status,
    signature: text(o.signature),
    error: text(o.error),
    marketCapUsd: cap,
    at,
  }
}

function pageOf(w: any): { rows: TradeRow[]; next: number | null } {
  if (w?.kind !== 'read' || !Array.isArray(w.trades)) throw new Error('unavailable')
  const next = typeof w.next === 'number' && Number.isFinite(w.next) && w.next > 0 ? w.next : null
  return { rows: w.trades.map(rowOf).filter((r: TradeRow | null): r is TradeRow => r !== null), next }
}

async function page(address: string, before: number | null): Promise<{ rows: TradeRow[]; next: number | null }> {
  return pageOf(await read(`/wallet/${encodeURIComponent(address)}/trades${before === null ? '' : `?before=${before}`}`))
}

/*
 * The first page as this browser last read it (data/live/kept.ts), so the history opens on the
 * rows it showed last time and the fresh read, made at once, adds what is new. A trade made since
 * is a row the fresh read brings within a second; nothing here stands in for that read.
 */
function keptFirst(address: string): State | null {
  const k = keptReply(`/wallet/${encodeURIComponent(address)}/trades`)
  if (k === undefined) return null
  try {
    const p = pageOf(k.body)
    return { address, state: 'ready', rows: p.rows, next: p.next, more: 'idle' }
  } catch {
    return null
  }
}

let snap: State = { address: null, state: 'loading', rows: [], next: null, more: 'idle' }
const listeners = new Set<() => void>()
const publish = (s: State) => {
  snap = s
  for (const l of listeners) l()
}

/** Read the first page again (a new wallet, a retry, or after a trade). Pages already scrolled to are dropped. */
async function loadFirst(address: string, quiet: boolean) {
  if (snap.address !== address) {
    const kept = keptFirst(address)
    quiet = kept !== null
    publish(kept ?? { address, state: 'loading', rows: [], next: null, more: 'idle' })
  } else if (!quiet) publish({ address, state: 'loading', rows: [], next: null, more: 'idle' })
  try {
    const p = await page(address, null)
    if (snap.address !== address) return
    publish({ address, state: 'ready', rows: p.rows, next: p.next, more: 'idle' })
  } catch {
    if (snap.address !== address) return
    /* A quiet re-read that failed keeps the list already on screen. */
    if (quiet && snap.state === 'ready') return
    publish({ address, state: 'failed', rows: [], next: null, more: 'idle' })
  }
}

export const tradeHistory = {
  retry() {
    if (snap.address !== null) void loadFirst(snap.address, false)
  },
  /** The next page; nothing while one is on its way or when the service said there is none. */
  async more() {
    const s = snap
    if (s.state !== 'ready' || s.next === null || s.more === 'loading') return
    publish({ ...s, more: 'loading' })
    try {
      const p = await page(s.address, s.next)
      if (snap.address !== s.address) return
      const seen = new Set(s.rows.map((r) => r.signature ?? `${r.at}:${r.kind}`))
      publish({ ...s, rows: [...s.rows, ...p.rows.filter((r) => !seen.has(r.signature ?? `${r.at}:${r.kind}`))], next: p.next, more: 'idle' })
    } catch {
      if (snap.address === s.address) publish({ ...s, more: 'failed' })
    }
  },
}

/*
 * After this browser sends a trade, the record gains a `sent` row at once and its landing a few
 * seconds later, so the first page is read again quietly at those times (the wallet's own re-read
 * times, data/live/store.ts).
 */
const AFTER_TRADE_MS = [2_000, 6_000, 15_000, 35_000]
export function rereadTradesAfterMove() {
  const address = snap.address
  if (address === null) return
  for (const ms of AFTER_TRADE_MS) setTimeout(() => void (snap.address === address && loadFirst(address, true)), ms)
}

/** Read the first page ahead of the Wallet screen opening (app/providers/StoreProvider.tsx). */
export function preloadTrades(address: string) {
  if (snap.address !== address) void loadFirst(address, false)
}

/** The history of `address` (null: none, signed out). Reads the first page when the address is first seen. */
export function useTradeHistory(address: string | null): State {
  useEffect(() => {
    if (address === null) return
    if (snap.address !== address || snap.state === 'failed') void loadFirst(address, false)
  }, [address])
  const s = useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
    () => snap,
  )
  /* Before the effect has run for a new address, the kept first page (when there is one) rather than a blank. */
  const kept = useMemo(() => (address !== null && s.address !== address ? keptFirst(address) : null), [address, s.address])
  return address !== null && s.address === address ? s : (kept ?? { address, state: 'loading', rows: [], next: null, more: 'idle' })
}
