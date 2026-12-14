import { useState } from 'react'
import { useStore } from '@/app/providers/StoreProvider'
import { GeckoCredit } from '@/components/shared/GeckoCredit'
import type { GeckoTrader, GeckoWhy } from '@/data/live'
import { shortAddress, usd } from '@/lib/format'
import { coinService } from '@/services/coinService'
import type { Token } from '@/types/domain'

/*
 * THE COIN PAGE'S TOP TRADERS TAB: the twenty wallets CoinGecko lists as having made the most on the coin, what
 * each bought and sold, and how much of what it bought it still holds (the owner's pick, 2026-12-14; data from
 * services/read coin-gecko.ts through data/live/gecko.ts).
 *
 * Its own tab beside Trades and Holders, as every terminal keeps it, so nobody has to learn a new place and the
 * right column stays short next to Buy. Its own file because it is a list with its own states (not indexed yet,
 * CoinGecko down), not a piece of the Safety list.
 *
 * ★ "LEFT" CARRIES THE ONLY ACCENT. Profit is history; whether the winners are still in is the part a buyer can
 * act on. A wallet that never bought (it came by transfer) has no share to show: a dash saying so, never 0% and
 * never "Sold out".
 *
 * What breaks if changed carelessly: a row's word is the read's `left`, decided by `traderLeft` (contracts
 * coin-safety.ts), the same rule the read counts with and `pnpm risk` prints; a local threshold here would let the
 * count line on top and the rows under it disagree about who sold out.
 */

/** Rows shown before "more". */
const FIRST_ROWS = 10

/** A missing list, as one honest sentence. */
const EMPTY: Record<GeckoWhy, string> = {
  not_indexed: 'No traders indexed yet. CoinGecko lists them once the coin has traded for a while.',
  not_configured: 'Top traders are not connected yet.',
  not_recorded: 'Top traders have not been read for this coin.',
  busy: 'CoinGecko is busy. Top traders are read again in a minute.',
  unavailable: "CoinGecko didn't answer. Top traders are read again in a minute.",
}

const made = (v: number | null) =>
  v === null ? <span className="text-fg-4">—</span> : <span className={v < 0 ? 'text-down' : 'text-up'}>{`${v < 0 ? '−' : '+'}${usd(Math.abs(v))}`}</span>

function Left({ t, dense }: { t: GeckoTrader; dense?: boolean }) {
  /* Every dash says why: it did not buy what it sold, or CoinGecko left a figure out. */
  if (t.left === 'by_transfer') return <span className="text-fg-5">— by transfer</span>
  if (t.left === 'unknown' || (t.left === 'holds' && t.heldShare === null)) return <span className="text-fg-5">— not given</span>
  if (t.left === 'sold_out') return <span className="text-fg-4">Sold out</span>
  if (t.heldShare === null) return <span className="text-fg-5">— not given</span>
  const pct = Math.round(t.heldShare * 100)
  return (
    <span className="inline-flex items-center justify-end gap-2 text-accent-text">
      {!dense && (
        <span className="h-1 w-11 overflow-hidden rounded-pill bg-raised">
          <span className="block h-full bg-accent-text" style={{ width: `${pct}%` }} />
        </span>
      )}
      {pct}%
    </span>
  )
}

export function TopTradersTable({ token, dense }: { token: Token; dense?: boolean }) {
  useStore()
  const [all, setAll] = useState(false)
  const traders = coinService.getGecko(token)?.traders
  if (traders === undefined) return <p className="px-4 py-8 text-center text-12 text-fg-5">Reading top traders…</p>
  if (traders.kind === 'missing')
    return (
      <div>
        <p className="px-4 py-8 text-center text-12 text-fg-5">{EMPTY[traders.why]}</p>
        {traders.why !== 'not_configured' && <GeckoCredit className="px-4 pb-4 text-center" />}
      </div>
    )
  const byTransfer = traders.list.filter((t) => t.left === 'by_transfer').length
  const shown = all ? traders.list : traders.list.slice(0, FIRST_ROWS)
  const rest = traders.list.length - shown.length
  const cols = dense
    ? 'grid-cols-[86px_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_52px]'
    : 'grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_120px]'
  return (
    <div className="ios-footnote tabular-nums lg:text-12 lg:leading-4 lg:tracking-normal">
      <div className="flex flex-wrap gap-x-[18px] gap-y-1.5 px-4 pt-1 pb-1.5 text-12 text-fg-5">
        <span className="font-medium text-fg">Top {traders.list.length} by profit</span>
        <span>
          <span className="font-medium text-accent-text">{traders.stillHold}</span> still hold
        </span>
        <span>
          <span className="font-medium text-fg">{traders.soldOut}</span> sold out
        </span>
        {byTransfer > 0 && (
          <span>
            <span className="font-medium text-fg">{byTransfer}</span> got theirs by transfer
          </span>
        )}
      </div>
      <div className={`ios-caption-1 grid ${cols} items-center gap-3 px-4 py-2 text-fg-4 lg:text-12 lg:text-fg-5`}>
        <span>Trader</span>
        <span className="text-right">Made</span>
        <span className="text-right">Bought</span>
        <span className="text-right">Sold</span>
        <span className="text-right">Left</span>
      </div>
      <ul className="flex flex-col gap-0.5 px-2">
        {shown.map((t) => (
          <li key={t.address} className={`grid ${cols} items-center gap-3 rounded-card px-2 py-2.5 transition-colors duration-150 hover:bg-surface`}>
            <a href={t.url} target="_blank" rel="noopener noreferrer" className="truncate text-fg-2 transition-colors hover:text-fg">
              {shortAddress(t.address)}
            </a>
            <span className="text-right whitespace-nowrap">{made(t.realizedUsd)}</span>
            <span className="text-right">{t.boughtUsd === null ? <span className="text-fg-5">— by transfer</span> : <span className="whitespace-nowrap text-fg">{usd(t.boughtUsd)}</span>}</span>
            <span className="text-right whitespace-nowrap text-fg">{usd(t.soldUsd)}</span>
            <span className="text-right whitespace-nowrap">
              <Left t={t} dense={dense} />
            </span>
          </li>
        ))}
      </ul>
      {rest > 0 && (
        <button type="button" onClick={() => setAll(true)} className="mt-1 w-full px-4 py-2.5 text-center text-12 text-fg-5 transition-colors hover:text-fg">
          {rest} more, best first
        </button>
      )}
      <GeckoCredit className="px-4 pt-3 pb-4" note="Made = realised profit · Left = share of what they bought still held · each wallet opens on Solscan" />
    </div>
  )
}
