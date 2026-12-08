/*
 * AUTO-BUY, AS FAR AS THIS SITE GOES: asking the alert service whether this member may set one,
 * and reading the ones they have on. The phone's side is mobile/src/shared/auto-buys.ts; the
 * routes are services/notify/src/auto-buy.ts (GET /auto-buy/config, GET /auto-buy).
 *
 * WHY IT ONLY ASKS AND READS. On the service an auto-buy belongs to one watched post and is a
 * choice of amount, market-cap limit, speed, slippage, time on and same-name coins, each from
 * the service's own list; the buying is done by a server signer from a second wallet of the
 * member's (the "pot"), which this site does not make. The designer's form here (an amount, a
 * cap and "copycats", on a post or a narrative) is a different shape, so saving it would be
 * saving something the member did not choose. Until the form is the service's, this site sets
 * nothing and says so. The service itself keeps auto-buy to the owner while it is tested
 * (policy `autoBuy.ownerOnly`), and answers everyone else `allowed: false`.
 *
 * ★ "COULD NOT ASK" IS NOT "NOT ALLOWED". The phone folds a failed read into not allowed; here
 * they are two words, because one is the service's decision and the other is no answer at all.
 * ★ NOTHING HERE CAN MOVE MONEY: two GETs, signed with the sign-in token like every member call.
 *
 * What breaks if changed carelessly: drawing the designer's local rules as if they were armed.
 * A rule on screen that nothing will ever execute is a promise the product does not keep.
 */
import { useEffect, useSyncExternalStore } from 'react'
import { COULD_NOT_ASK, call } from './social'

export type AutoBuyAccess = 'asking' | 'allowed' | 'not-allowed' | 'could-not-ask'

/** One auto-buy the member has on, as the service holds it. */
export type AutoBuyOn = {
  /** The watched post it is on. */
  itemId: string
  lamports: number
  /** Null: no market-cap limit was chosen. */
  maxCapUsd: number | null
  activeUntil: number
}

export type AutoBuyState = {
  access: AutoBuyAccess
  /** The service's own word for how it runs ('dry': it places no buys); null when it sent none. */
  mode: string | null
  /** The member's auto-buys still on; null when they were not read. */
  on: AutoBuyOn[] | null
}

const ASKING: AutoBuyState = { access: 'asking', mode: null, on: null }
let state: AutoBuyState = ASKING
let askedFor: string | null = null
let asking: Promise<AutoBuyState> | null = null
const listeners = new Set<() => void>()
const set = (next: AutoBuyState) => {
  state = next
  for (const l of listeners) l()
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

function readOn(v: unknown): AutoBuyOn | null {
  if (typeof v !== 'object' || v === null) return null
  const b = v as Record<string, unknown>
  const lamports = num(b.lamports)
  const until = num(b.activeUntil)
  if (typeof b.itemId !== 'string' || lamports === null || until === null) return null
  return { itemId: b.itemId, lamports, maxCapUsd: num(b.maxCapUsd), activeUntil: until }
}

async function ask(): Promise<AutoBuyState> {
  try {
    const c = (await call('notify', 'GET', '/auto-buy/config')) as Record<string, unknown>
    const mode = typeof c.mode === 'string' ? c.mode : null
    if (c.allowed !== true) return { access: 'not-allowed', mode, on: null }
    try {
      const r = (await call('notify', 'GET', '/auto-buy')) as { buys?: unknown }
      const on = Array.isArray(r.buys) ? r.buys.flatMap((b) => readOn(b) ?? []) : null
      return { access: 'allowed', mode, on }
    } catch {
      return { access: 'allowed', mode, on: null }
    }
  } catch {
    return { access: 'could-not-ask', mode: null, on: null }
  }
}

/** Ask (again) for this member; callers asking while it is on its way share the answer. */
export function askAutoBuy(address: string): Promise<AutoBuyState> {
  if (asking !== null && askedFor === address) return asking
  askedFor = address
  set(ASKING)
  const mine = ask().then((answer) => {
    if (askedFor === address) set(answer)
    if (asking === mine) asking = null
    return answer
  })
  asking = mine
  return mine
}

/** Whether this member may set an auto-buy, asked once per signed-in wallet. Signed out it is not asked. */
export function useAutoBuy(address: string | null): AutoBuyState {
  useEffect(() => {
    if (address !== null && askedFor !== address) void askAutoBuy(address)
  }, [address])
  const now = useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
    () => state,
  )
  return address !== null && askedFor === address ? now : ASKING
}

/** What to say where an auto-buy would be set or listed: a title and one sentence. */
export function autoBuyWords(s: AutoBuyState): { title: string; body: string } {
  switch (s.access) {
    case 'asking':
      return { title: 'Checking Auto-buy', body: 'Asking whether your account can use it.' }
    case 'could-not-ask':
      return { title: "Couldn't check Auto-buy", body: `${COULD_NOT_ASK} Nothing was set.` }
    case 'not-allowed':
      return { title: "Auto-buy isn't open to your account yet", body: 'Insidor is still testing it on its own account. Nothing was set, and nothing will be bought for you.' }
    default:
      return {
        title: 'Auto-buy is set in the phone app',
        body: `This site can't set one yet, so nothing was set here.${s.mode === 'dry' ? ' It is in test mode for now: it places no buys.' : ''}`,
      }
  }
}
