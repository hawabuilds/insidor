/*
 * WHERE A BUTTON MEETS THE TRADE FLOW: the one-tap buy and sell, the trade panel's confirm and
 * the Withdraw dialog all come through here. This file gives session/trade.ts the signed-in
 * wallet as its signer, says every outcome in words (a toast), and asks for the wallet and its
 * trade history to be read again after money moved.
 *
 * Apart from session/trade.ts because that file is the money path and stays free of screens and
 * stores; apart from the store provider so the provider only forwards to it.
 *
 * ★ NO TOAST SAYS "BOUGHT" OR "SOLD". The most that is known when a send answers is that the
 * network took the transaction (`sent`). The words are "Buy sent" and "Sell sent", the amounts
 * are the quote's and are called quoted, and the balance on screen changes only when a read of
 * the wallet shows it.
 * ★ THE HISTORY IS THE SERVICE'S, NOT THIS BROWSER'S. Every trade made through Insidor is in the
 * trade record (session/tradeHistory.ts reads it); nothing here keeps a copy of its own.
 *
 * What breaks if changed carelessly: turning `unclear` into "not sent". A send whose answer was
 * lost may have gone through; telling the person nothing was spent invites a second buy.
 */
import { toast } from 'sonner'
import { live } from '@/data/live'
import { rereadWalletAfterMove } from '@/data/live/store'
import { shareAfterSell } from '@/features/flex/sellShare'
import { coinService } from '@/services/coinService'
import { rereadTradesAfterMove } from '@/session/tradeHistory'
import { wallet } from '@/session/wallet'
import {
  SOL_DECIMALS,
  balanceLamports,
  confirmQuote,
  fromBaseUnits,
  lamportsOfSol,
  placeOrder,
  sendSol,
  solText,
  toBaseUnits,
  type Signer,
  type TradeOutcome,
  type TradeQuote,
} from '@/session/trade'

/** The signed-in wallet as the flow's signer; null when no wallet is connected. */
export function currentSigner(): Signer | null {
  const state = wallet.state()
  if (state.kind !== 'connected') return null
  return { account: state.account, signAndSend: (payload) => wallet.signAndSendTransaction(payload) }
}

/** The wallet's SOL in lamports as last read; null when it has not been read. */
const solHeld = (): bigint | null => balanceLamports(live.walletRead?.sol ?? null)

/* ── saying what happened ── */

const coinText = (units: string, decimals: number): string => {
  const exact = fromBaseUnits(units, decimals)
  const n = Number(exact)
  return n >= 1 ? n.toLocaleString('en-US', { maximumFractionDigits: 2 }) : exact
}

/** A quote in words: "0.1 SOL for about 12,345 $TICK". The amounts are the quote's. */
export function quoteWords(quote: TradeQuote, ticker: string, decimals: number): string {
  return quote.side === 'buy'
    ? `${solText(BigInt(quote.inAmount))} SOL for about ${coinText(quote.outAmount, decimals)} $${ticker}`
    : `${coinText(quote.inAmount, decimals)} $${ticker} for about ${solText(BigInt(quote.outAmount))} SOL`
}

/** One outcome as one sentence a person can act on. */
export function outcomeLine(outcome: TradeOutcome): string {
  switch (outcome.kind) {
    case 'sent':
      return 'Sent to the network.'
    case 'refused':
      return 'You declined in your wallet. Nothing was sent.'
    case 'blocked':
      return `Nothing was signed. ${outcome.why}`
    case 'not-sent':
    case 'unavailable':
    case 'unclear':
      return outcome.why
    case 'busy':
      return 'This is already on its way.'
    default:
      return 'Something went wrong signing. Nothing was sent.'
  }
}

function say(id: string, what: string, outcome: TradeOutcome, sentDetail: string) {
  if (outcome.kind === 'sent') {
    toast.success(`${what} sent`, { id, description: `${sentDetail} Your balance updates when it lands.`, duration: 4200 })
  } else if (outcome.kind === 'refused' || outcome.kind === 'busy') {
    toast.info(outcome.kind === 'busy' ? `${what} already on its way` : `${what} declined`, { id, description: outcomeLine(outcome), duration: 3200 })
  } else if (outcome.kind === 'unclear') {
    toast.warning(`${what}: no answer`, { id, description: outcome.why, duration: 9000 })
  } else {
    toast.error(`${what} not placed`, { id, description: outcomeLine(outcome), duration: 5200 })
  }
}

/* Money moved: the wallet and its trade history are read again over the next half minute. */
function afterSent() {
  rereadWalletAfterMove()
  rereadTradesAfterMove()
}

const NO_WALLET: TradeOutcome = { kind: 'unavailable', why: 'Your wallet is still loading. Nothing was signed.' }

/**
 * The one-tap buy and sell (`useStore().trade`). `amount` is SOL for a buy and a 0..1 share of the
 * holding for a sell; `slippagePercent` is the screens' percent. True only when the network took it.
 */
export async function orderFromButton(tokenId: string, side: 'buy' | 'sell', amount: number, slippagePercent: number): Promise<boolean> {
  const ticker = coinService.getById(tokenId)?.ticker ?? ''
  const what = side === 'buy' ? `Buy $${ticker}` : `Sell $${ticker}`
  const id = `trade-${tokenId}-${side}`
  const signer = currentSigner()
  if (signer === null) return say(id, what, NO_WALLET, ''), false
  let size: Parameters<typeof placeOrder>[0]['size']
  if (side === 'buy') {
    const lamports = lamportsOfSol(amount)
    if (lamports === null) return say(id, what, { kind: 'blocked', why: 'That is not an amount.' }, ''), false
    size = { side: 'buy', lamports }
  } else {
    size = { side: 'sell', fraction: amount }
  }
  toast.loading(`${what}: checking the trade`, { id, duration: 60_000 })
  const { outcome, quote, decimals } = await placeOrder({ mint: tokenId, size, slippagePercent, solLamports: solHeld() }, signer)
  if (outcome.kind === 'sent') {
    afterSent()
    if (side === 'sell') shareAfterSell(tokenId, outcome.signature)
  }
  say(id, what, outcome, quote === null ? '' : `${quoteWords(quote, ticker, decimals)}, as quoted.`)
  return outcome.kind === 'sent'
}

/** The trade panel's confirm: exactly the quote on screen is built, signed and sent. */
export async function confirmFromPanel(tokenId: string, quote: TradeQuote, decimals: number): Promise<TradeOutcome> {
  const ticker = coinService.getById(tokenId)?.ticker ?? ''
  const what = quote.side === 'buy' ? `Buy $${ticker}` : `Sell $${ticker}`
  const id = `trade-${tokenId}-${quote.side}`
  const signer = currentSigner()
  const outcome = signer === null ? NO_WALLET : await confirmQuote(tokenId, quote, signer)
  if (outcome.kind === 'sent') {
    afterSent()
    /* A landed sell opens the share card (features/flex/sellShare.ts waits for the record to confirm it). */
    if (quote.side === 'sell') shareAfterSell(tokenId, outcome.signature)
  }
  say(id, what, outcome, `${quoteWords(quote, ticker, decimals)}, as quoted.`)
  return outcome
}

/**
 * Withdraw: SOL to an address. `amount` is the typed text when the dialog has it (exact), or the
 * number the store's `withdrawSol` was given.
 */
export async function sendSolFromDialog(amount: string | number, recipient: string): Promise<TradeOutcome> {
  const id = 'withdraw-sol'
  const signer = currentSigner()
  const lamports = typeof amount === 'string' ? toBaseUnits(amount, SOL_DECIMALS) : lamportsOfSol(amount)
  const outcome: TradeOutcome =
    signer === null
      ? NO_WALLET
      : lamports === null
        ? { kind: 'blocked', why: 'That is not an amount.' }
        : await sendSol({ to: recipient, lamports, solLamports: solHeld() }, signer)
  if (outcome.kind === 'sent') afterSent()
  say(id, 'Withdrawal', outcome, lamports === null ? '' : `${solText(lamports)} SOL.`)
  return outcome
}

/** A transaction on a public explorer, for the person to see for themselves whether it landed. */
export const explorerUrl = (signature: string): string => `https://solscan.io/tx/${encodeURIComponent(signature)}`
