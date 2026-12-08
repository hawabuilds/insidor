/*
 * WHAT THE TRADE PANEL KNOWS FROM THE TRADE SERVICE, kept current: where the coin trades and the
 * limits (once per coin), how much of it the wallet holds exactly (for Sell), and a quote for
 * exactly the amount, side and slippage on screen. The phone's OrderSheet.tsx does the same three
 * reads in the same order; this is that, as a hook, so the panel only draws.
 *
 * ★ A QUOTE IS DROPPED THE MOMENT THE AMOUNT, SIDE OR SLIPPAGE CHANGES, before the new one is
 * asked for. A price is never left on screen above a button that would trade another size.
 * ★ NOT READ IS ITS OWN STATE. `venue` is 'loading' until it answers; `held` is 'loading', then a
 * holding or null (could not be read); `quoted` is none / asking / quote / refused with the
 * server's reason. None of them falls back to a number.
 *
 * What breaks if changed carelessly: asking for a quote on every keystroke. The service prices
 * against the chain and a router; typing settles for SETTLE_MS first, as on the phone.
 */
import { useEffect, useState } from 'react'
import {
  COIN_DECIMALS,
  SOL_DECIMALS,
  fetchHolding,
  fetchTradeQuote,
  fetchTradeVenue,
  shareOf,
  slippageBpsOf,
  toBaseUnits,
  type TradeLimits,
  type TradeQuote,
  type TradeVenue,
} from '@/session/trade'

/** Typing settles for this long before a price is asked for (the phone's 600 ms). */
const SETTLE_MS = 600

export type Quoted = { kind: 'none' } | { kind: 'asking' } | { kind: 'quote'; quote: TradeQuote } | { kind: 'refused'; why: string }
export type Held = { amount: bigint; decimals: number }

export type Ticket = {
  venue: TradeVenue | 'loading'
  limits: TradeLimits | null
  /** The wallet's exact holding of this coin; null: could not be read; 'loading': not answered yet. */
  held: Held | null | 'loading'
  /** What would be spent, in base units (lamports for a buy, coin units for a sell); null: not an amount. */
  amount: bigint | null
  /** The slippage that will be sent, in basis points, inside the server's limits; null until they are read. */
  slippageBps: number | null
  quoted: Quoted
  /** Read the holding and the price again (after a trade was sent). */
  again: () => void
}

export function useTicket(o: {
  mint: string
  side: 'buy' | 'sell'
  /** The typed SOL amount for a buy. */
  solText: string
  /** The share of the holding for a sell, 0..1. */
  fraction: number
  /** The screens' slippage, a percent. */
  slippagePercent: number
  /** The signed-in wallet's address; null signed out (then no holding and no quote are asked for). */
  account: string | null
}): Ticket {
  const { mint, side, account } = o
  const [place, setPlace] = useState<{ mint: string; venue: TradeVenue; limits: TradeLimits | null } | null>(null)
  const [held, setHeld] = useState<{ key: string; value: Held | null } | null>(null)
  const [quoted, setQuoted] = useState<Quoted>({ kind: 'none' })
  const [round, setRound] = useState(0)

  useEffect(() => {
    const ac = new AbortController()
    fetchTradeVenue(mint, ac.signal).then(
      (v) => setPlace({ mint, ...v }),
      () => {
        if (!ac.signal.aborted) setPlace({ mint, venue: 'unavailable', limits: null })
      },
    )
    return () => ac.abort()
  }, [mint])

  const heldKey = `${mint}:${account ?? ''}:${round}`
  useEffect(() => {
    if (account === null) return
    const ac = new AbortController()
    fetchHolding(mint, account, ac.signal).then(
      /* A wallet that never held the coin has no account to read its decimals from: the launchpad's six stand in. */
      (h) => setHeld({ key: heldKey, value: h === null ? null : { amount: BigInt(h.amount), decimals: h.decimals ?? COIN_DECIMALS } }),
      () => {
        if (!ac.signal.aborted) setHeld({ key: heldKey, value: null })
      },
    )
    return () => ac.abort()
  }, [mint, account, heldKey])

  const venue = place?.mint === mint ? place.venue : 'loading'
  const limits = place?.mint === mint ? place.limits : null
  const heldNow: Held | null | 'loading' = account === null ? null : held?.key === heldKey ? held.value : 'loading'
  const slippageBps = limits === null ? null : slippageBpsOf(o.slippagePercent, limits)
  const amount =
    side === 'buy'
      ? toBaseUnits(o.solText, SOL_DECIMALS)
      : heldNow !== 'loading' && heldNow !== null && heldNow.amount > 0n
        ? (() => {
            const part = shareOf(heldNow.amount, o.fraction)
            return part !== null && part > 0n ? part : null
          })()
        : null
  const amountText = amount?.toString() ?? null
  const open = venue === 'curve' || venue === 'pool'

  useEffect(() => {
    if (amountText === null || account === null || slippageBps === null || !open) {
      setQuoted({ kind: 'none' })
      return
    }
    const ac = new AbortController()
    setQuoted({ kind: 'asking' })
    const t = window.setTimeout(() => {
      fetchTradeQuote({ mint, side, amount: amountText, wallet: account, slippageBps }, ac.signal).then(
        (q) => {
          if (ac.signal.aborted) return
          if (q.kind === 'refused') setQuoted({ kind: 'refused', why: q.why })
          /* A price for another size is not this trade's price. */
          else if (q.quote.inAmount !== amountText) setQuoted({ kind: 'refused', why: 'The price came back for a different amount.' })
          else setQuoted({ kind: 'quote', quote: q.quote })
        },
        () => {
          if (!ac.signal.aborted) setQuoted({ kind: 'refused', why: 'No price could be read just now.' })
        },
      )
    }, SETTLE_MS)
    return () => {
      window.clearTimeout(t)
      ac.abort()
    }
  }, [mint, side, account, slippageBps, amountText, open, round])

  /* Between a change on screen and the effect above running, the last quote is still held: it is not this trade's. */
  const mine = quoted.kind !== 'quote' || (quoted.quote.inAmount === amountText && quoted.quote.side === side && quoted.quote.slippageBps === slippageBps)
  return { venue, limits, held: heldNow, amount, slippageBps, quoted: mine ? quoted : { kind: 'asking' }, again: () => setRound((r) => r + 1) }
}
