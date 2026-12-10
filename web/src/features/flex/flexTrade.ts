/*
 * ONE SELL, AS THE SHARE CARD TELLS IT: what was put in, what came out, the multiple on the part
 * sold, the coin's run on a chart, and the post it came from. Built from the wallet's own trade
 * record (GET /wallet/:address/trades, the same rows the Wallet's history lists), never from a
 * quote or the screen's estimate.
 *
 * Apart from the card's drawing (drawCard.ts) so the money arithmetic is plain functions a test can
 * hold, and apart from session/tradeHistory.ts because that store is the Wallet screen's paging
 * state; this reads the record on its own and only for one coin.
 *
 * ★ NO CARD RATHER THAN A WRONG ONE. A sell whose buys are not all in the record (bought in another
 *   wallet app, an amount not stamped) has no cost we can state, so `tradeFromRows` returns null and
 *   no card is offered. A multiple is never worked out from a guess.
 * ★ THE MULTIPLE IS ON THE PART SOLD. Selling half for 0.47 SOL of a 0.05 SOL buy is 0.47 / 0.025 =
 *   18.8×, and the card says "Sold half" beside it. Cost per coin is the average over every buy
 *   before this sell.
 * ★ A MARKET CAP IS THE ONE STAMPED ON THE TRADE (a reading near the fill, see services/read
 *   trade-history.ts). With several buys it is their SOL-weighted mean; one buy without a stamp
 *   leaves the cap off the card rather than averaging what is there.
 *
 * What breaks if changed carelessly: the rows come newest first and paged; reading too few pages
 * misses an early buy and inflates the multiple. `history` keeps reading until it is past the
 * coin's first buy or the record ends.
 */
import { read } from '@/data/live/read'

export type Row = {
  kind: 'buy' | 'sell'
  mint: string
  inAmount: bigint
  outAmount: bigint | null
  status: string
  signature: string | null
  capUsd: number | null
  at: number
}

export type ChartLine = {
  /** Prices, oldest first, evenly spaced in time. */
  v: number[]
  post: number | null
  buy: number
  sell: number
}

export type FlexTrade = {
  mint: string
  ticker: string
  /** SOL put in, over every buy before this sell. */
  boughtSol: number
  boughtCapUsd: number | null
  boughtAt: number
  /** SOL this sell brought back. */
  soldSol: number
  soldCapUsd: number | null
  soldAt: number
  /** Share of what was held that this sell let go, 0..1. */
  soldShare: number
  costOfSold: number
  profitSol: number
  /** soldSol / costOfSold. */
  multiple: number
  signature: string
  /**
   * A bag still held, shared from the wallet (the owner, 2026-12-10): the "sold" side is what it is
   * worth now, at the cap now, and the card says Holding / Now, never Sold. Nothing was sold.
   */
  live?: boolean
}

const LAMPORTS = 1e9

const big = (v: unknown): bigint | null => (typeof v === 'string' && /^\d+$/.test(v) ? BigInt(v) : null)

function rowOf(v: unknown): Row | null {
  if (typeof v !== 'object' || v === null) return null
  const o = v as Record<string, unknown>
  if ((o.kind !== 'buy' && o.kind !== 'sell') || typeof o.mint !== 'string' || typeof o.at !== 'number') return null
  const inAmount = big(o.inAmount)
  if (inAmount === null) return null
  const cap = typeof o.marketCapUsd === 'number' && Number.isFinite(o.marketCapUsd) && o.marketCapUsd > 0 ? o.marketCapUsd : null
  return {
    kind: o.kind,
    mint: o.mint,
    inAmount,
    outAmount: big(o.outAmount),
    status: String(o.status),
    signature: typeof o.signature === 'string' ? o.signature : null,
    capUsd: cap,
    at: o.at,
  }
}

/** Every buy and sell of `mint` by `wallet` through Insidor, oldest first. Pages until the record ends. */
export async function history(wallet: string, mint: string): Promise<{ rows: Row[] }> {
  const rows: Row[] = []
  let before: number | null = null
  for (let page = 0; page < 20; page++) {
    const w = await read(`/wallet/${encodeURIComponent(wallet)}/trades${before === null ? '' : `?before=${before}`}`)
    if (w?.kind !== 'read' || !Array.isArray(w.trades)) throw new Error('trade record unavailable')
    for (const t of w.trades) {
      const r = rowOf(t)
      if (r !== null && r.mint === mint) rows.push(r)
    }
    before = typeof w.next === 'number' && w.next > 0 ? w.next : null
    if (before === null) break
  }
  return { rows: rows.sort((a, b) => a.at - b.at) }
}

/** The sell `signature` as the card tells it, from the coin's rows (oldest first); null when its cost cannot be stated. */
export function tradeFromRows(rows: Row[], signature: string, ticker: string): FlexTrade | null {
  const done = rows.filter((r) => r.status === 'confirmed')
  const i = done.findIndex((r) => r.kind === 'sell' && r.signature === signature)
  if (i < 0) return null
  const sell = done[i]
  if (sell.outAmount === null) return null
  let solIn = 0n
  let coinsIn = 0n
  let coinsOut = 0n
  let capWeight = 0
  let capMissing = false
  let firstBuy: number | null = null
  for (const r of done.slice(0, i)) {
    if (r.kind === 'buy') {
      /* A buy whose coins were not stamped leaves no cost per coin. */
      if (r.outAmount === null) return null
      solIn += r.inAmount
      coinsIn += r.outAmount
      if (r.capUsd === null) capMissing = true
      else capWeight += r.capUsd * Number(r.inAmount)
      firstBuy ??= r.at
    } else {
      coinsOut += r.inAmount
    }
  }
  if (solIn === 0n || coinsIn === 0n || firstBuy === null) return null
  const heldBefore = coinsIn - coinsOut
  /* Selling more than the record says was held: some was bought elsewhere, so the cost is not ours to state. */
  if (heldBefore <= 0n || sell.inAmount * 1000n > heldBefore * 1020n) return null
  const soldShare = Math.min(1, Number(sell.inAmount) / Number(heldBefore))
  const costOfSold = (Number(solIn) * (Number(sell.inAmount) / Number(coinsIn))) / LAMPORTS
  const soldSol = Number(sell.outAmount) / LAMPORTS
  if (!(costOfSold > 0)) return null
  return {
    mint: sell.mint,
    ticker,
    boughtSol: Number(solIn) / LAMPORTS,
    boughtCapUsd: capMissing ? null : capWeight / Number(solIn),
    boughtAt: firstBuy,
    soldSol,
    soldCapUsd: sell.capUsd,
    soldAt: sell.at,
    soldShare,
    costOfSold,
    profitSol: soldSol - costOfSold,
    multiple: soldSol / costOfSold,
    signature,
  }
}

/** The second row's and the title's word: "Holding" for a bag still held, else how much was sold. */
export const sideWords = (t: FlexTrade): string => (t.live ? 'Holding' : soldWords(t.soldShare))

/** "Sold all", "Sold half", "Sold 30%". */
export function soldWords(share: number): string {
  if (share >= 0.995) return 'Sold all'
  if (Math.abs(share - 0.5) < 0.02) return 'Sold half'
  return `Sold ${Math.round(share * 100)}%`
}

/** The big number: a multiple from 2× up, a percent below (a loss is never drawn as "0.4×"). */
/*
 * ★ A RESULT IS NEVER ROUNDED UP (the owner, 2026-12-10). The card rounded to the nearest, so a
 *   +10.063 SOL sale read "+10.1 SOL" and 37.39× read "37.4×": a little more than was made. A
 *   multiple, a gain in percent and a profit in SOL are now cut down to what they show; a loss is
 *   rounded to the nearest, so it is never made to look smaller either. Amounts (bought, sold) are
 *   to the nearest. SOL always has two decimals, as trading apps write it.
 */
const down = (n: number, places: number) => Math.floor(n * 10 ** places + 1e-9) / 10 ** places

/** The big number: a multiple from 2×, else a percent; a gain cut down, never rounded up. */
export function headline(t: FlexTrade): string {
  if (t.multiple >= 2) return t.multiple >= 100 ? `${Math.floor(t.multiple)}×` : `${down(t.multiple, 1).toFixed(1)}×`
  const p = (t.multiple - 1) * 100
  const a = Math.abs(p)
  const shown = a >= 10 ? (p >= 0 ? Math.floor(a) : Math.round(a)).toString() : (p >= 0 ? down(a, 1) : a).toFixed(1)
  return `${p >= 0 ? '+' : '−'}${shown}%`
}

/**
 * SOL as trading apps write it: two decimals (0.28, 10.34, 1,204.50); under 0.01, two significant
 * figures. `gain` cuts it down instead of rounding, for a profit.
 */
export function solWords(n: number, gain = false): string {
  const a = Math.abs(n)
  if (a > 0 && a < 0.01) return a.toPrecision(2)
  const v = gain ? down(a, 2) : Math.round(a * 100) / 100
  return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/** A cap as "$145K", "$2.75M", "$1.2B": three significant figures, trailing zeros dropped. */
export function capWords(n: number): string {
  const [v, s] = n >= 1e9 ? [n / 1e9, 'B'] : n >= 1e6 ? [n / 1e6, 'M'] : n >= 1e3 ? [n / 1e3, 'K'] : [n, '']
  const t = v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)
  return `$${t.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')}${s}`
}

/** Profit as a percent of what the sold part cost, for when amounts are hidden. */
export const profitPct = (t: FlexTrade) => {
  const p = Math.abs(t.profitSol / t.costOfSold) * 100
  return `${t.profitSol >= 0 ? '+' : '−'}${(t.profitSol >= 0 ? Math.floor(p + 1e-9) : Math.round(p)).toLocaleString('en-US')}%`
}

const TFS: [string, number][] = [
  ['1m', 60e3],
  ['5m', 300e3],
  ['15m', 900e3],
  ['1h', 3600e3],
  ['4h', 14_400e3],
  ['1D', 86_400e3],
]

/**
 * The coin's run from before the post (or the first buy) to just past this sell, as about a hundred
 * evenly spaced prices. The finest candle size whose read reaches back far enough is used; a read
 * that cannot reach the start (or fails) gives no chart, and the card is drawn without one.
 */
export async function chartLine(mint: string, postAt: number | null, buyAt: number, sellAt: number): Promise<ChartLine | null> {
  const line = await chartFrom(mint, postAt, buyAt, sellAt)
  /* A post made long before its coin (days, for $TWO) asks for candles from before the coin
     traded, and no read reaches that far: the run is then drawn from the buy, without the post's
     marker, rather than no chart at all. */
  if (line === null && postAt !== null && postAt < buyAt) return chartFrom(mint, null, buyAt, sellAt)
  return line
}

async function chartFrom(mint: string, postAt: number | null, buyAt: number, sellAt: number): Promise<ChartLine | null> {
  const first = Math.min(buyAt, postAt ?? buyAt)
  const span = Math.max(sellAt - first, 10 * 60e3)
  const from = first - span * 0.06
  const to = sellAt + span * 0.08
  const start = TFS.findIndex(([, ms]) => (to - from) / ms <= 400)
  for (const [tf, ms] of TFS.slice(Math.max(0, start))) {
    let w: any
    try {
      w = await read(`/coin/solana:${encodeURIComponent(mint)}/market?tf=${tf}`)
    } catch {
      return null
    }
    const c: { t: number; c: number }[] = (Array.isArray(w?.candles) ? w.candles : []).filter(
      (x: any) => x && typeof x.t === 'number' && typeof x.c === 'number' && x.c > 0,
    )
    if (c.length < 2) continue
    if (c[0].t > first + ms) continue
    const n = Math.min(120, Math.max(24, Math.round((to - from) / ms)))
    const v: number[] = []
    let j = 0
    for (let k = 0; k < n; k++) {
      const t = from + ((to - from) * k) / (n - 1)
      while (j + 1 < c.length && c[j + 1].t <= t) j++
      v.push(c[j].t <= t ? c[j].c : c[0].c)
    }
    /* A bad print (100× off both neighbours) is laid level with them, as the token chart does. */
    for (let k = 1; k + 1 < v.length; k++) if (v[k] > 100 * v[k - 1] && v[k] > 100 * v[k + 1]) v[k] = v[k - 1]
    const at = (t: number) => Math.max(0, Math.min(n - 1, Math.round(((t - from) / (to - from)) * (n - 1))))
    return { v, post: postAt === null ? null : at(postAt), buy: at(buyAt), sell: Math.max(at(sellAt), at(buyAt) + 1) }
  }
  return null
}
