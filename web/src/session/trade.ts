/*
 * BUYING, SELLING AND SENDING, AS THIS APP ASKS THE TRADE SERVICE — the one path here where a
 * bug costs a member money. It is the phone app's flow and nothing else: the wire calls are
 * mobile/src/shared/api/client.ts (`trade`, fetchTradeVenue, fetchTradeQuote, buildTrade,
 * buildTransfer, sendSigned, fetchHolding), the order is mobile/src/features/trade/order-flow.ts
 * (`confirmBuilt`) and OrderSheet.tsx, and the server is services/trade/src/routes.ts.
 *
 *   venue + limits  →  amount in base units  →  quote  →  build (simulated)  →  sign  →  send
 *
 * Kept apart from the screens so every rule below is in one file that can be read against the
 * phone's, and apart from wallet.ts so the wallet can be given `sendSigned` without a circle:
 * nothing here imports the wallet; whoever calls passes the signer in (`Signer`).
 *
 * THE RULES. Each one is a way to lose someone's money if it is dropped.
 *
 * ★ AMOUNTS ARE WHOLE BASE UNITS, AS DECIMAL STRINGS. A buy is lamports (1 SOL = 1,000,000,000);
 *   a sell is the coin's own units. SOL typed by a person becomes lamports by moving the decimal
 *   point in text (`toBaseUnits`), never by multiplying a float: 0.1 * 1e9 is 99,999,999.99.
 * ★ A SELL IS SIZED FROM THE HOLDING'S EXACT `amount` STRING, read from the trade service just
 *   before (GET /balance), never from the float balance the screens draw. The share is worked out
 *   in BigInt, rounded down, and 100% is the exact balance so nothing is left behind as dust.
 * ★ THE QUOTE GOES BACK TO THE BUILD UNCHANGED. `TradeQuote.sent` is the server's own object; the
 *   fields beside it are only read for the screen. The server refuses a quote that was edited.
 * ★ SLIPPAGE IS BASIS POINTS ON THE WIRE (300 = 3%) AND A PERCENT ON THIS APP'S SCREENS. It is
 *   converted once (`slippageBpsOf`) and clamped to the server's own limits, read with the venue.
 * ★ A BUY THE SERVER WOULD REFUSE, OR THE WALLET CANNOT PAY, IS REFUSED HERE BEFORE ANYTHING IS
 *   BUILT: over the server's cap at this slippage (`largestBuy`), or over the wallet's SOL when
 *   that balance has been read. An unread balance does not block; the server's simulation does.
 * ★ WHAT IS SIGNED IS THE TRANSACTION THE SERVER BUILT AND SIMULATED, base64 → bytes, untouched.
 *   Nothing is constructed in the browser. A failed simulation returns no transaction, so there
 *   is nothing to sign.
 * ★ EVERY OUTCOME IS A TYPED WORD (`TradeOutcome`), and none of them is "bought". `sent` means the
 *   network took the transaction and carries its signature; it does not mean it landed.
 * ★ ONE IN FLIGHT PER COIN AND SIDE (`once`). A second tap while the first is still being built,
 *   signed or sent answers `busy` and does nothing.
 *
 * ONE PLACE THIS IS STRICTER THAN THE PHONE, on purpose: when the send's reply cannot be read
 * (a dropped connection, a proxy's error page), the phone says "Nothing was spent". That is not
 * known: the service may have broadcast it. Here that is `unclear`, and the person is told to
 * check before trying again, because a second try is a second transaction.
 *
 * No sign-in token is sent: the phone's trade helper sends none either. The service decides by
 * wallet address (its allowlist) and by the signature on the transaction itself.
 */
import { noteTraded } from './trade-moves'
import type { SendOutcome } from '@insidor/contracts/ports/wallet.ts'

const TRADE = ((import.meta.env.VITE_TRADE_URL as string | undefined) ?? '') || '/api/trade'

/** The same shape the trade service checks an address against (services/trade routes.ts ADDRESS). */
export const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/

export const SOL_DECIMALS = 9
/** Every launchpad coin has six decimals; a held balance's own decimals win when read (the phone's rule). */
export const COIN_DECIMALS = 6
/** Price impact, in percent, past which a trade is not placed (the phone's IMPACT_BLOCK_PCT). */
export const IMPACT_BLOCK_PCT = 50

/* ── the wire: mobile/src/shared/api/client.ts, function for function ── */

export type TradeVenue = 'curve' | 'pool' | 'none' | 'unavailable'

export type TradeLimits = {
  /** Lamports, as a decimal string; null: the service sets no cap. */
  maxBuyLamports: string | null
  defaultSlippageBps: number
  maxSlippageBps: number
  feeBps: number
}

export type TradeQuote = {
  venue: 'curve' | 'pool'
  side: 'buy' | 'sell'
  /** Base units, as decimal strings: a buy spends lamports in, a sell spends coin units in. */
  inAmount: string
  outAmount: string
  /** A buy on the curve: the most it can spend. Otherwise: the least it can return. */
  bound: string
  slippageBps: number
  /** A fraction (0.01 is 1%), as the service sends it; null when it sent none. */
  priceImpactPct: number | null
  /** The quote exactly as the server sent it, returned to the build unchanged. */
  sent: unknown
}

export type BuildResult = { kind: 'ready'; transaction: string } | { kind: 'blocked'; why: string }

export type Holding = { amount: string; decimals: number | null }

type Reply = { ok: boolean; status: number; body: Record<string, unknown> }

async function ask(path: string, init: RequestInit = {}, signal?: AbortSignal): Promise<Reply> {
  const response = await fetch(`${TRADE}${path}`, {
    ...init,
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    cache: 'no-store',
    ...(signal ? { signal } : {}),
  })
  let body: Record<string, unknown> = {}
  try {
    const parsed: unknown = await response.json()
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) body = parsed as Record<string, unknown>
  } catch {
    body = {}
  }
  return { ok: response.ok, status: response.status, body }
}

const said = (body: Record<string, unknown>, fallback: string): string => (typeof body.error === 'string' ? body.error : fallback)

/** GET /venue/:mint — where a coin trades now, with the limits a ticket sizes against. */
export async function fetchTradeVenue(mint: string, signal?: AbortSignal): Promise<{ venue: TradeVenue; limits: TradeLimits | null }> {
  const r = await ask(`/venue/${encodeURIComponent(mint)}`, {}, signal)
  const kind = r.body.kind
  const venue: TradeVenue = r.ok && (kind === 'curve' || kind === 'pool' || kind === 'none') ? kind : 'unavailable'
  const l = typeof r.body.limits === 'object' && r.body.limits !== null ? (r.body.limits as Record<string, unknown>) : null
  const n = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null)
  /* An explicit null is "no cap"; a missing or garbled cap is limits not read. */
  const rawMax = l?.maxBuyLamports
  const max = rawMax === null ? 'none' : typeof rawMax === 'string' && /^\d+$/.test(rawMax) ? rawMax : null
  const [def, top, fee] = [n(l?.defaultSlippageBps), n(l?.maxSlippageBps), n(l?.feeBps)]
  return {
    venue,
    limits:
      max !== null && def !== null && top !== null && fee !== null
        ? { maxBuyLamports: max === 'none' ? null : max, defaultSlippageBps: def, maxSlippageBps: top, feeBps: fee }
        : null,
  }
}

/** GET /quote — a quote, or the server's reason there is none. `amount` is base units; `slippageBps` basis points. */
export async function fetchTradeQuote(
  q: { mint: string; side: 'buy' | 'sell'; amount: string; wallet: string; slippageBps: number },
  signal?: AbortSignal,
): Promise<{ kind: 'quote'; quote: TradeQuote } | { kind: 'refused'; why: string }> {
  const params = new URLSearchParams({ mint: q.mint, side: q.side, amount: q.amount, wallet: q.wallet, slippageBps: String(q.slippageBps) })
  const r = await ask(`/quote?${params}`, {}, signal)
  const raw = r.body.quote
  if (!r.ok || typeof raw !== 'object' || raw === null) return { kind: 'refused', why: said(r.body, 'No price could be read just now.') }
  const o = raw as Record<string, unknown>
  const text = (k: string) => (typeof o[k] === 'string' && /^\d+$/.test(o[k] as string) ? (o[k] as string) : null)
  const [inAmount, outAmount, bound] = [text('inAmount'), text('outAmount'), text('bound')]
  if ((o.venue !== 'curve' && o.venue !== 'pool') || inAmount === null || outAmount === null || bound === null) {
    return { kind: 'refused', why: 'The price came back unreadable.' }
  }
  const impact = typeof o.priceImpactPct === 'number' && Number.isFinite(o.priceImpactPct) ? o.priceImpactPct : null
  return {
    kind: 'quote',
    quote: { venue: o.venue, side: q.side, inAmount, outAmount, bound, slippageBps: typeof o.slippageBps === 'number' ? o.slippageBps : q.slippageBps, priceImpactPct: impact, sent: raw },
  }
}

/** POST /build { quote, wallet } — the quote as an unsigned, simulated transaction, or why it would fail and nothing to sign. */
export async function buildTrade(quote: TradeQuote, wallet: string): Promise<BuildResult> {
  const r = await ask('/build', { method: 'POST', body: JSON.stringify({ quote: quote.sent, wallet }) })
  const tx = r.body.transaction
  return r.ok && typeof tx === 'string' && tx !== '' ? { kind: 'ready', transaction: tx } : { kind: 'blocked', why: said(r.body, 'This trade could not be prepared just now.') }
}

/** POST /transfer { wallet, to, mint, amount } — a send (mint null: SOL, amount in lamports), unsigned and simulated, or why it would fail. */
export async function buildTransfer(t: { wallet: string; to: string; mint: string | null; amount: string }): Promise<BuildResult> {
  const r = await ask('/transfer', { method: 'POST', body: JSON.stringify(t) })
  const tx = r.body.transaction
  return r.ok && typeof tx === 'string' && tx !== '' ? { kind: 'ready', transaction: tx } : { kind: 'blocked', why: said(r.body, 'This could not be prepared just now.') }
}

/** Said when the send's reply could not be read: whether the network has the transaction is not known. */
export const SEND_UNCLEAR = "The send didn't answer. It may or may not have gone through: check your wallet before trying again."

/**
 * POST /send { transaction } — what the person signed, as base64. This is the wallet's `broadcast`
 * (wallet.ts). The server's own refusal is the reason shown; a reply that cannot be read, or none
 * at all, is SEND_UNCLEAR and never "nothing was sent". Never rejects.
 */
export async function sendSigned(signedBase64: string): Promise<{ ok: true; ref: string } | { ok: false; why: string }> {
  let r: Reply
  try {
    r = await ask('/send', { method: 'POST', body: JSON.stringify({ transaction: signedBase64 }) })
  } catch {
    return { ok: false, why: SEND_UNCLEAR }
  }
  const sig = r.body.signature
  if (r.ok && typeof sig === 'string' && sig !== '') {
    /* Profiles and catches read this wallet again, past the kept answer, while the trade lands (trade-moves.ts). */
    noteTraded()
    return { ok: true, ref: sig }
  }
  return { ok: false, why: !r.ok && typeof r.body.error === 'string' ? r.body.error : SEND_UNCLEAR }
}

/** GET /balance?mint&wallet — how much of a coin the wallet holds, exact, for Sell. Null when it could not be read. */
export async function fetchHolding(mint: string, wallet: string, signal?: AbortSignal): Promise<Holding | null> {
  const r = await ask(`/balance?${new URLSearchParams({ mint, wallet })}`, {}, signal)
  const amount = r.body.amount
  const decimals = r.body.decimals
  return r.ok && typeof amount === 'string' && /^\d+$/.test(amount) && (typeof decimals === 'number' || decimals === null) ? { amount, decimals } : null
}

/* ── amounts: mobile/src/features/trade/order-flow.ts ── */

/** "0.05" with 9 decimals → 50000000n. Null for anything that is not a positive amount. */
export function toBaseUnits(text: string, decimals: number): bigint | null {
  const t = text.trim()
  if (!/^\d*\.?\d*$/.test(t) || t === '' || t === '.') return null
  const [whole = '', frac = ''] = t.split('.')
  if (frac.length > decimals) return null
  const units = BigInt((whole === '' ? '0' : whole) + frac.padEnd(decimals, '0'))
  return units > 0n ? units : null
}

/** 50000000 with 9 decimals → "0.05". */
export function fromBaseUnits(units: string, decimals: number): string {
  const padded = units.padStart(decimals + 1, '0')
  const whole = padded.slice(0, padded.length - decimals)
  const frac = padded.slice(padded.length - decimals).replace(/0+$/, '')
  return frac === '' ? whole : `${whole}.${frac}`
}

/**
 * SOL held as a number by this app's screens → lamports. The number is printed to nine places and
 * the point moved in text, so 0.1 is exactly 100,000,000. Null for anything that is not a positive,
 * ordinary amount. Use `toBaseUnits(text, SOL_DECIMALS)` instead wherever the typed text is at hand.
 */
export function lamportsOfSol(sol: number): bigint | null {
  if (!Number.isFinite(sol) || sol <= 0 || sol >= 1e12) return null
  return toBaseUnits(sol.toFixed(SOL_DECIMALS), SOL_DECIMALS)
}

/** A SOL balance as the read service gave it → lamports, zero included. Null: the balance is not known. */
export function balanceLamports(sol: number | null): bigint | null {
  if (sol === null || !Number.isFinite(sol) || sol < 0 || sol >= 1e12) return null
  return BigInt(sol.toFixed(SOL_DECIMALS).replace('.', ''))
}

/** Lamports as SOL for a sentence: four places, or the exact amount when that would print 0. */
export function solText(lamports: bigint): string {
  const exact = fromBaseUnits(lamports.toString(), SOL_DECIMALS)
  const n = Number(exact)
  return n >= 0.0001 ? String(Number(n.toFixed(4))) : exact
}

/**
 * The screens' slippage, a PERCENT (5 means 5%), as the wire's basis points (500), kept inside
 * what the server allows (1 to its `maxSlippageBps`). Anything that is not a positive number
 * becomes the server's own default.
 */
export function slippageBpsOf(percent: number, limits: TradeLimits): number {
  const bps = Number.isFinite(percent) && percent > 0 ? Math.round(percent * 100) : limits.defaultSlippageBps
  return Math.min(Math.max(bps, 1), Math.max(limits.maxSlippageBps, 1))
}

/** The most a buy may be at this slippage so that it, plus its slippage, stays within the server's cap. Null: no cap. */
export function largestBuy(limits: TradeLimits, slippageBps: number): bigint | null {
  return limits.maxBuyLamports === null ? null : (BigInt(limits.maxBuyLamports) * 10_000n) / (10_000n + BigInt(slippageBps))
}

/**
 * A share of a holding, in its base units, rounded down. `fraction` is 0..1 as the screens hold it
 * (0.25, 0.5, 1); it is read to the nearest hundredth of a percent and applied in BigInt. 1 is the
 * exact balance. Null when it is not a share.
 */
export function shareOf(held: bigint, fraction: number): bigint | null {
  if (!Number.isFinite(fraction)) return null
  const bps = Math.round(fraction * 10_000)
  if (bps < 1 || bps > 10_000) return null
  return bps === 10_000 ? held : (held * BigInt(bps)) / 10_000n
}

/** A quote's price impact in percent; null when the service gave none. The wire carries a fraction. */
export const impactPercent = (quote: TradeQuote): number | null => (quote.priceImpactPct === null ? null : quote.priceImpactPct * 100)

/** Base64 ↔ bytes, with the browser's own codec. */
export function fromBase64(base64: string): Uint8Array {
  const bin = atob(base64)
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}

export function toBase64(bytes: Uint8Array): string {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin)
}

/* ── the flow ── */

/** Who signs: the connected account and the wallet port's own sign-and-send (wallet.ts). */
export type Signer = {
  account: string
  signAndSend: (payload: Uint8Array) => Promise<SendOutcome>
}

export type TradeOutcome =
  /** The network took it. Not the same as landed: the signature is how to find out. */
  | { kind: 'sent'; signature: string }
  /** The person declined in their wallet. A normal answer, never an error. */
  | { kind: 'refused' }
  /** Signed, and the service said why the network did not take it. */
  | { kind: 'not-sent'; why: string }
  /** Nothing was signed: the server, its simulation, or a rule above said no, and why. */
  | { kind: 'blocked'; why: string }
  /** Could not be asked or cannot be done here just now. Nothing was signed. */
  | { kind: 'unavailable'; why: string }
  /** Signed and handed over, and no readable answer came back. It may have gone through. */
  | { kind: 'unclear'; why: string }
  /** The wallet failed while signing. Nothing was sent. */
  | { kind: 'failed' }
  /** The same trade is already on its way. Nothing was done. */
  | { kind: 'busy' }

const COULD_NOT_REACH = "Couldn't reach Insidor just now. Nothing was signed."

const inFlight = new Set<string>()

/** Whether this key (a coin and side, or 'send') has something on its way. */
export const isInFlight = (key: string): boolean => inFlight.has(key)
export const tradeKey = (mint: string, side: 'buy' | 'sell'): string => `${mint}:${side}`

async function once(key: string, run: () => Promise<TradeOutcome>): Promise<TradeOutcome> {
  if (inFlight.has(key)) return { kind: 'busy' }
  inFlight.add(key)
  try {
    return await run()
  } catch {
    /* Everything after the signature is caught where it happens (confirmBuilt), so a throw reaching here was before anything was signed. */
    return { kind: 'failed' }
  } finally {
    inFlight.delete(key)
  }
}

/**
 * Any transaction the server builds and simulates — a trade, a send — signed only if it came back
 * ready (the phone's `confirmBuilt`). The bytes signed are the server's, decoded and nothing more.
 */
async function confirmBuilt(build: () => Promise<BuildResult>, signer: Signer): Promise<TradeOutcome> {
  let built: BuildResult
  try {
    built = await build()
  } catch {
    return { kind: 'unavailable', why: COULD_NOT_REACH }
  }
  if (built.kind === 'blocked') return { kind: 'blocked', why: built.why }
  let payload: Uint8Array
  try {
    payload = fromBase64(built.transaction)
  } catch {
    return { kind: 'blocked', why: 'The transaction came back unreadable.' }
  }
  if (payload.length === 0) return { kind: 'blocked', why: 'The transaction came back unreadable.' }
  let sent: SendOutcome
  try {
    sent = await signer.signAndSend(payload)
  } catch {
    /* The port never rejects; if it ever did, the signed bytes may already have left. */
    return { kind: 'unclear', why: SEND_UNCLEAR }
  }
  switch (sent.kind) {
    case 'sent':
      return { kind: 'sent', signature: sent.ref }
    case 'refused':
      return { kind: 'refused' }
    case 'not-sent':
      return sent.why === SEND_UNCLEAR ? { kind: 'unclear', why: sent.why } : { kind: 'not-sent', why: sent.why }
    case 'unavailable':
      return { kind: 'unavailable', why: "This wallet can't sign here just now." }
    default:
      return { kind: 'failed' }
  }
}

/** Build, sign and send exactly the quote the person was shown (the trade panel's confirm). */
export function confirmQuote(mint: string, quote: TradeQuote, signer: Signer): Promise<TradeOutcome> {
  return once(tradeKey(mint, quote.side), () => confirmBuilt(() => buildTrade(quote, signer.account), signer))
}

export type OrderSize =
  /** Lamports to spend. */
  | { side: 'buy'; lamports: bigint }
  /** A share of the holding, 0..1; the holding is read here, exactly. */
  | { side: 'sell'; fraction: number }

/**
 * A one-tap order (quick buy, quick sell): the whole sequence, with no screen in between. `quote`
 * is handed back with the outcome so the caller can say what was quoted, as quoted.
 *
 * `slippagePercent` is the screens' percent. `solLamports` is the wallet's SOL when it has been
 * read, null when not.
 */
export async function placeOrder(
  o: { mint: string; size: OrderSize; slippagePercent: number; solLamports: bigint | null },
  signer: Signer,
): Promise<{ outcome: TradeOutcome; quote: TradeQuote | null; decimals: number }> {
  let quoted: TradeQuote | null = null
  let decimals = COIN_DECIMALS
  const { mint, size } = o
  const outcome = await once(tradeKey(mint, size.side), async (): Promise<TradeOutcome> => {
    if (!ADDRESS.test(mint) || !ADDRESS.test(signer.account)) return { kind: 'blocked', why: 'That is not a coin this can trade.' }

    let place: { venue: TradeVenue; limits: TradeLimits | null }
    try {
      place = await fetchTradeVenue(mint)
    } catch {
      return { kind: 'unavailable', why: COULD_NOT_REACH }
    }
    if (place.venue === 'none') return { kind: 'blocked', why: "Can't be traded right now." }
    if (place.venue === 'unavailable') return { kind: 'unavailable', why: "Trading isn't available just now." }
    const limits = place.limits
    if (limits === null) return { kind: 'unavailable', why: "The trade limits couldn't be read, so nothing was built." }
    const slippageBps = slippageBpsOf(o.slippagePercent, limits)

    let amount: bigint
    if (size.side === 'buy') {
      amount = size.lamports
      if (amount <= 0n) return { kind: 'blocked', why: 'That is not an amount.' }
      const top = largestBuy(limits, slippageBps)
      if (top !== null && amount > top) return { kind: 'blocked', why: `At most ${solText(top)} SOL a buy at ${slippageBps / 100}% slippage.` }
      if (o.solLamports !== null && amount > o.solLamports) return { kind: 'blocked', why: `That is more SOL than your wallet holds (${o.solLamports === 0n ? '0' : solText(o.solLamports)} SOL).` }
    } else {
      let held: Holding | null
      try {
        held = await fetchHolding(mint, signer.account)
      } catch {
        held = null
      }
      if (held === null) return { kind: 'unavailable', why: "Your holding couldn't be read, so nothing was sold." }
      decimals = held.decimals ?? COIN_DECIMALS
      const all = BigInt(held.amount)
      if (all === 0n) return { kind: 'blocked', why: 'Your wallet holds none of this coin.' }
      const part = shareOf(all, size.fraction)
      if (part === null || part === 0n) return { kind: 'blocked', why: 'That is not a share that can be sold.' }
      amount = part
    }

    let asked: Awaited<ReturnType<typeof fetchTradeQuote>>
    try {
      asked = await fetchTradeQuote({ mint, side: size.side, amount: amount.toString(), wallet: signer.account, slippageBps })
    } catch {
      return { kind: 'unavailable', why: 'No price could be read just now. Nothing was signed.' }
    }
    if (asked.kind === 'refused') return { kind: 'blocked', why: asked.why }
    const quote = asked.quote
    /* A price for another size is not the trade that was asked for. */
    if (quote.inAmount !== amount.toString()) return { kind: 'blocked', why: 'The price came back for a different amount.' }
    const impact = impactPercent(quote)
    if (impact !== null && Math.abs(impact) >= IMPACT_BLOCK_PCT) return { kind: 'blocked', why: `Price impact is ${Math.abs(impact).toFixed(1)}%, too high to place.` }
    quoted = quote

    return confirmBuilt(() => buildTrade(quote, signer.account), signer)
  })
  return { outcome, quote: quoted, decimals }
}

/**
 * Send SOL to an address (the phone's SendSheet, SOL only here): POST /transfer with mint null and
 * the amount in lamports, then the same sign-and-send. The address is checked against the server's
 * own shape first; the server checks it again and refuses a send to yourself.
 */
export function sendSol(o: { to: string; lamports: bigint; solLamports: bigint | null }, signer: Signer): Promise<TradeOutcome> {
  return once('send', async (): Promise<TradeOutcome> => {
    const to = o.to.trim()
    if (!ADDRESS.test(to) || to === signer.account) return { kind: 'blocked', why: 'That is not an address this can send to.' }
    if (o.lamports <= 0n) return { kind: 'blocked', why: 'That is not an amount.' }
    if (o.solLamports !== null && o.lamports > o.solLamports) return { kind: 'blocked', why: `That is more SOL than your wallet holds (${o.solLamports === 0n ? '0' : solText(o.solLamports)} SOL).` }
    return confirmBuilt(() => buildTransfer({ wallet: signer.account, to, mint: null, amount: o.lamports.toString() }), signer)
  })
}
