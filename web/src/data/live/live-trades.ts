/*
 * EVERY TRADE OF THE COIN ON SCREEN, AS IT LANDS (the owner, 2026-12-09: the new chart page's cap,
 * candles and trades "update and not work as fast as our older ui").
 *
 * The market read (GET /coin/:id/market) runs half a minute to a minute behind the chain and is asked
 * every few seconds; the phone app has always laid the read service's live line (GET /live/coins, fed
 * by chainwatch) over it, so its chart, trades list and cap move with each fill. This is the same line
 * for the web app: one EventSource for every coin a mounted screen follows, each trade passed through
 * the phone's tick guard and kept per coin for store.ts to lay over the last read.
 *
 * Kept apart from store.ts so the line's lifecycle (follow, reopen, the guard) is one file and the
 * store only asks "which trades are newer than my read".
 *
 * ★ STRAIGHT TO THE SERVICE, NOT THROUGH /api/read. A stream through the host's rewrite is buffered
 * or cut; the read service allows this site's origin (READ_ALLOWED_ORIGINS), as it does the phone's.
 * Without VITE_LIVE_URL the build falls back to the rewrite, which still polls correctly.
 *
 * What breaks if changed carelessly: the guard. One odd trade (a mis-priced fill) would otherwise move
 * the cap and the last candle by 100x until the next read; a jump waits for a second trade that agrees.
 */

/** One trade as the service sends it (services/chainwatch live.ts `WireTick`). */
export interface LiveTick {
  readonly a: string
  readonly s: 'b' | 's'
  /** SOL traded. */
  readonly q: number
  /** Tokens traded. */
  readonly k: number
  readonly w: string
  /** Market cap in dollars right after the trade, from the coin's real supply; null without a SOL price. */
  readonly c: number | null
  /** Price in dollars right after the trade. */
  readonly p: number | null
  readonly cq: number | null
  /** Chain time, ms. */
  readonly t: number
  readonly x: string
  readonly o: string
}

const env = (import.meta as { env?: Record<string, unknown> }).env ?? {}
const trimmed = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\/+$/, '') : '')
const LIVE_BASE: string = trimmed(env.VITE_LIVE_URL) || trimmed(env.VITE_READ_URL) || '/api/read'

const MAX_COINS = 60
const REOPEN_MS = 300
/** Trades kept per coin: enough for a busy coin's minute between reads. */
const KEEP = 200
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,48}$/

/* The phone's guard (mobile shared/tick-guard.ts), same numbers. */
const JUMP = 0.4
const AGREE = 0.15
const CONFIRM_MS = 5_000
const far = (a: number, b: number, share: number) => Math.abs(a - b) > share * b

const followers = new Map<string, number>()
/* SOL's dollar price as chainwatch sends it with each batch of trades (read live-coins.ts `solUsd`): read
   from the chain, not from the rate-limited market source, so store.ts falls back to it (`liveSolUsd`). */
let solPrice: number | null = null
/** SOL's last dollar price from the live line; null before the line has sent one. */
export const liveSolUsd = (): number | null => solPrice
const kept = new Map<string, LiveTick[]>()
const guard = new Map<string, { last: number | null; held: { tick: LiveTick; at: number } | null }>()
const listeners = new Set<(ticks: readonly LiveTick[]) => void>()
let source: EventSource | null = null
let openSet = ''
let reopenTimer: ReturnType<typeof setTimeout> | null = null
let version = 0

/** The trades of `ticks` to show, in order; a large jump waits for a second trade that agrees. */
function pass(ticks: readonly LiveTick[], now: number): LiveTick[] {
  const out: LiveTick[] = []
  for (const tick of ticks) {
    const s = guard.get(tick.a) ?? { last: null, held: null }
    guard.set(tick.a, s)
    if (s.held !== null && now - s.held.at > CONFIRM_MS) s.held = null
    const p = tick.p
    if (p === null || !(p > 0)) {
      out.push(tick)
      continue
    }
    if (s.held !== null) {
      const heldP = s.held.tick.p as number
      if (!far(p, heldP, AGREE)) {
        out.push(s.held.tick, tick)
        s.last = p
        s.held = null
        continue
      }
      s.held = null
    }
    if (s.last !== null && far(p, s.last, JUMP)) {
      s.held = { tick, at: now }
      continue
    }
    out.push(tick)
    s.last = p
  }
  return out
}

function reopen() {
  reopenTimer = null
  const coins = [...followers.keys()].slice(0, MAX_COINS).sort()
  const next = coins.join(',')
  if (next === openSet) return
  source?.close()
  source = null
  openSet = next
  if (coins.length === 0 || typeof EventSource === 'undefined') return
  const es = new EventSource(`${LIVE_BASE}/live/coins?c=${coins.map(encodeURIComponent).join(',')}`)
  es.onmessage = (e) => {
    let msg: { ticks?: LiveTick[]; solUsd?: unknown }
    try {
      msg = JSON.parse(String(e.data))
    } catch {
      return
    }
    if (typeof msg.solUsd === 'number' && Number.isFinite(msg.solUsd) && msg.solUsd > 0) solPrice = msg.solUsd
    const shown = pass(Array.isArray(msg.ticks) ? msg.ticks : [], Date.now())
    if (shown.length === 0) return
    for (const t of shown) {
      if (!followers.has(t.a)) continue
      const list = kept.get(t.a) ?? []
      if (!list.some((x) => x.x === t.x)) list.push(t)
      if (list.length > KEEP) list.splice(0, list.length - KEEP)
      kept.set(t.a, list)
    }
    version += 1
    for (const l of [...listeners]) l(shown)
  }
  /* EventSource reconnects by itself; nothing is shown as live meanwhile because nothing arrives. */
  source = es
}

const schedule = () => {
  if (reopenTimer === null) reopenTimer = setTimeout(reopen, REOPEN_MS)
}

/** Listen to `address`'s trades while the returned function has not been called. */
export function followCoin(address: string): () => void {
  if (!ADDRESS.test(address)) return () => {}
  followers.set(address, (followers.get(address) ?? 0) + 1)
  schedule()
  let done = false
  return () => {
    if (done) return
    done = true
    const n = (followers.get(address) ?? 1) - 1
    if (n > 0) followers.set(address, n)
    else {
      followers.delete(address)
      kept.delete(address)
      guard.delete(address)
    }
    schedule()
  }
}

/** The live trades kept for `address`, oldest first. */
export function liveTradesOf(address: string): readonly LiveTick[] {
  return kept.get(address) ?? []
}

/** Changes on every batch of trades; for memoising what is built from them. */
export const liveVersion = () => version

/** Called with every batch of trades shown (after the guard). */
export function onLiveTrades(l: (ticks: readonly LiveTick[]) => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}
