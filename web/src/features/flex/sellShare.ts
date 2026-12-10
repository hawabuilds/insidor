/*
 * WHEN THE SHARE CARD OPENS: after a sell sent from this site lands. The trade record is read
 * until the sell shows there as confirmed, then everything the card needs (the trade's numbers,
 * the coin's run, the post it came from, the pictures) is gathered and the sheet opens on it.
 *
 * Its own small store, apart from the sheet, so the trade panel and the one-tap sell only say
 * "this signature was a sell" (features/trading/orders.ts) and know nothing about cards.
 *
 * ★ ONLY A LANDED SELL. "Sent" is not sold: until the record says confirmed there is no card, a
 *   failed sell never gets one, and a sell not seen within WAIT_MS is left alone rather than shown
 *   on a guess.
 * ★ NO COST, NO CARD. flexTrade.ts returns null when the buys are not all in the record; then
 *   nothing opens (a card with a made-up multiple is worse than none).
 * ★ PICTURES ARE READ AS FILES, SAME-ORIGIN WHERE WE CAN. A picture drawn from another site without
 *   its permission poisons the canvas and the save fails at the last step; a picture that cannot
 *   be read this way is drawn as a plain circle instead.
 *
 * What breaks if changed carelessly: one sell, one card. A second sell while the first is still
 * being waited on replaces it; two sheets never open over each other.
 */
import { useSyncExternalStore } from 'react'
import { accountById, ensureCoin, ensurePost, postById, tokenById } from '@/data/live'
import { coinLogoSources } from '@/lib/coinLogo'
import { wallet } from '@/session/wallet'
import { chartLine, history, tradeFromRows, type ChartLine, type FlexTrade, type Row } from './flexTrade'

const WAIT_MS = 120_000
const POLL_MS = [3_000, 5_000, 8_000, 12_000, 15_000, 20_000, 25_000, 30_000]

export type Pictures = { logo: ImageBitmap | HTMLImageElement | null; author: ImageBitmap | HTMLImageElement | null }

export type SellShare = {
  trade: FlexTrade
  chart: ChartLine | null
  authorHandle: string | null
  pictures: Pictures
}

let current: SellShare | null = null
let waiting = 0
const listeners = new Set<() => void>()
const publish = (s: SellShare | null) => {
  current = s
  for (const l of listeners) l()
}

/** A picture as something a canvas can draw without being poisoned; null when it cannot be read. */
export async function picture(sources: (string | null | undefined)[]): Promise<HTMLImageElement | null> {
  for (const src of sources) {
    if (!src) continue
    try {
      const r = await fetch(src, { mode: 'cors', credentials: 'omit' })
      if (!r.ok) continue
      const blob = await r.blob()
      if (!blob.type.startsWith('image/')) continue
      const url = URL.createObjectURL(blob)
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const i = new Image()
        i.onload = () => resolve(i)
        i.onerror = reject
        i.src = url
      })
      return img
    } catch {
      /* next source */
    }
  }
  return null
}

/** Called by the trade paths once a sell was handed to the network. */
export function shareAfterSell(mint: string, signature: string) {
  const s = wallet.state()
  if (s.kind !== 'connected') return
  const me = ++waiting
  void (async () => {
    const t0 = Date.now()
    for (let i = 0; Date.now() - t0 < WAIT_MS; i++) {
      await new Promise((r) => setTimeout(r, POLL_MS[Math.min(i, POLL_MS.length - 1)]))
      if (me !== waiting) return
      let rows
      try {
        rows = (await history(s.account, mint)).rows
      } catch {
        continue
      }
      const row = rows.find((r) => r.signature === signature)
      if (!row || row.status === 'sent' || row.status === 'pending') continue
      if (row.status !== 'confirmed') return
      const ready = await gather(rows, mint, signature)
      if (ready === null || me !== waiting) return
      publish(ready)
      return
    }
  })()
}

/** Everything the card needs for one landed sell; null when its cost cannot be stated. */
async function gather(rows: Row[], mint: string, signature: string): Promise<SellShare | null> {
  await ensureCoin(mint).catch(() => {})
  const token = tokenById.get(mint)
  const trade = tradeFromRows(rows, signature, token?.ticker || mint.slice(0, 4))
  if (trade === null) return null
  if (token?.postId && !postById.get(token.postId)) await ensurePost(token.postId).catch(() => {})
  const post = token?.postId ? postById.get(token.postId) : undefined
  const account = post ? accountById.get(post.accountId) : undefined
  const postAt = post ? Date.now() - post.postedMin * 60_000 : null
  const [chart, logo, author] = await Promise.all([
    chartLine(mint, postAt, trade.boughtAt, trade.soldAt).catch(() => null),
    picture(coinLogoSources(mint, token?.logo, token?.logoAlt)),
    picture([account?.avatar]),
  ])
  return { trade, chart, authorHandle: account?.handle ?? null, pictures: { logo, author } }
}

/* Local development only: open the card for a past sell of any wallet (never in a built site). */
if (import.meta.env.DEV && typeof window !== 'undefined') {
  ;(window as unknown as Record<string, unknown>).__openSellShare = async (account: string, mint: string, signature: string) => {
    const ready = await gather((await history(account, mint)).rows, mint, signature)
    publish(ready)
    return ready === null ? 'no card' : 'open'
  }
  ;(window as unknown as Record<string, unknown>).__openHoldingShare = holdingShare
}

/**
 * A bag still held, shared from the wallet (the owner, 2026-12-10: the coin's Share PnL opens this card
 * too). The cost and value are the wallet's own numbers, the ones the row shows; the buy's moment and
 * cap come from the trade record's first landed buy. No landed buy in the record: false, and the
 * caller says so rather than drawing a card with a made-up start.
 */
export async function shareHolding(mint: string, costSol: number, valueSol: number, capUsd: number | null): Promise<boolean> {
  const s = wallet.state()
  if (s.kind !== 'connected') return false
  return holdingShare(s.account, mint, costSol, valueSol, capUsd)
}

async function holdingShare(owner: string, mint: string, costSol: number, valueSol: number, capUsd: number | null): Promise<boolean> {
  if (!(costSol > 0)) return false
  const me = ++waiting
  const rows = (await history(owner, mint)).rows
  const buys = rows.filter((r) => r.kind === 'buy' && r.status === 'confirmed').sort((a, b) => a.at - b.at)
  const first = buys[0]
  if (first === undefined || me !== waiting) return false
  await ensureCoin(mint).catch(() => {})
  const token = tokenById.get(mint)
  const now = Date.now()
  const trade: FlexTrade = {
    mint,
    ticker: token?.ticker || mint.slice(0, 4),
    boughtSol: costSol,
    boughtCapUsd: first.capUsd,
    boughtAt: first.at,
    soldSol: valueSol,
    soldCapUsd: capUsd,
    soldAt: now,
    soldShare: 1,
    costOfSold: costSol,
    profitSol: valueSol - costSol,
    multiple: valueSol / costSol,
    signature: `live:${mint}:${now}`,
    live: true,
  }
  if (token?.postId && !postById.get(token.postId)) await ensurePost(token.postId).catch(() => {})
  const post = token?.postId ? postById.get(token.postId) : undefined
  const account = post ? accountById.get(post.accountId) : undefined
  const postAt = post ? now - post.postedMin * 60_000 : null
  const [chart, logo, author] = await Promise.all([
    chartLine(mint, postAt, trade.boughtAt, now).catch(() => null),
    picture(coinLogoSources(mint, token?.logo, token?.logoAlt)),
    picture([account?.avatar]),
  ])
  if (me !== waiting) return false
  publish({ trade, chart, authorHandle: account?.handle ?? null, pictures: { logo, author } })
  return true
}

export const closeSellShare = () => publish(null)

export function useSellShare(): SellShare | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
    () => current,
  )
}
