/**
 * A TRADE THIS BROWSER JUST SENT, AND THE READS IT MAKES STALE (the owner, 2026-12-11: "why does my profile take a
 * long while to update, also catches take a long time to update").
 *
 * A profile's catches are read once when the screen opens, and the read service keeps each wallet's answer for half a
 * minute (services/read wallet.ts `keepMs`). So a buy or a sell made a moment ago could stay off the profile until the
 * screen was opened again after the kept answer ran out. The phone solved the same thing for deposits
 * (mobile/src/shared/money-moves.ts); this is the trade's half of it, for the web app:
 *
 *   `noteTraded`     called when the trade service accepts a signed transaction (session/trade.ts `sendSigned`).
 *   `freshWanted`    for `FRESH_FOR_MS` after it, wallet reads ask the read service past its kept answer
 *                    (`&fresh=1`, the same flag the phone sends) — still paced per client by the service.
 *   `useTradeTicks`  a number that changes at 3, 8, 15 and 35 s after a trade: a screen that keys its reload on it
 *                    reads again while the trade lands on chain (a few seconds) and the record fills (0220).
 *
 * What breaks if changed carelessly: asking fresh forever. The kept answer is what keeps chain and market reads inside
 * their free tiers; fresh is only for the moments right after this browser moved money.
 */
import { useSyncExternalStore } from 'react'

const RE_READ_MS = [3_000, 8_000, 15_000, 35_000] as const
const FRESH_FOR_MS = 45_000

let lastTrade = 0
let tick = 0
const listeners = new Set<() => void>()
const bump = () => {
  tick += 1
  for (const l of listeners) l()
}

/** The trade service took a signed transaction from this browser. */
export function noteTraded(): void {
  lastTrade = Date.now()
  bump()
  for (const ms of RE_READ_MS) setTimeout(bump, ms)
}

/** Whether a wallet read should ask past the read service's kept answer. */
export function freshWanted(): boolean {
  return lastTrade > 0 && Date.now() - lastTrade < FRESH_FOR_MS
}

/** Changes each time a read after a trade is due; 0 until this browser trades. */
export function useTradeTicks(): number {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => tick,
  )
}
