/*
 * WHO IS HERE: signed out, signed in but not let in, on the waitlist, part-way through sign-up,
 * or a member. One store for the whole app, so the top bar, the sign-in screens and the wallet
 * all read the same answer.
 *
 * The rules are the phone app's (the repository's mobile/src/shared/sign-in.ts), restated here
 * because this app keeps its public screens open to a visitor where the phone shows a door:
 *
 *   1. ★ SIGNED IN IS NOT LET IN. Insidor is invite only. A first sign-in asks the member
 *      service; without access the person is shown the invite code box (`invite`) or their
 *      place in line (`waitlist`). A code typed before signing in is brought along.
 *   2. ★ "COULD NOT ASK" IS `unchecked`, NEVER A NO. A member is not told they are not one
 *      because a request failed; the screen says it could not check and offers a retry.
 *   3. ★ LET IN IS NOT SIGNED UP. A new member picks a username and photo first
 *      (`onboarding`). A sign-up state that could not be read lets the member in rather than
 *      holding them at a screen they may have finished on their phone.
 *   4. ★ A RETURNING MEMBER NEVER LOOKS SIGNED OUT WHILE THE SESSION COMES BACK. The sign-in
 *      code loads after the first screen; a browser that was let in before is treated as a
 *      member for that moment. If the session is gone the answer becomes `out` and the browser
 *      is forgotten. Two moments of that return used to show the wrong screen (the owner,
 *      2026-12-09, Safari after a while signed in: "Connect wallet", then "Signing you in",
 *      then the app): the sign-in provider can say "signed out" for a moment while it renews
 *      an old session, so on a let-in browser that answer is only believed after RENEW_GRACE_MS;
 *      and the sign-up check being unread is not a reason to hold a let-in member at the door.
 *      Signing out here is believed at once.
 *
 * What breaks if changed carelessly: `member` is the only gate that unlocks the wallet and the
 * member features. Treating `invite`, `waitlist` or `unchecked` as signed in would let someone
 * without an invite use them.
 */
import { useSyncExternalStore } from 'react'
import type { WalletState } from '@insidor/contracts/ports/wallet.ts'
import {
  COULD_NOT_ASK,
  cleanCode,
  fetchAccess,
  fetchSignUp,
  joinWaitlist,
  redeemCode,
  syncMe,
  type Me,
  type Place,
  type SignUpStatus,
} from './social'
import { SIGN_IN_CONFIGURED, wallet } from './wallet'

export type Gate = 'out' | 'holding' | 'invite' | 'waitlist' | 'unchecked' | 'onboarding' | 'member'
type Access = 'unknown' | 'in' | 'out' | 'waiting' | 'unchecked'
type SignUp = 'unknown' | 'needed' | 'done' | 'unchecked'

export type Session = {
  configured: boolean
  gate: Gate
  wallet: WalletState
  /** The signed-in wallet's address; null until it is known. */
  address: string | null
  /**
   * Whose wallet the screens may READ: the signed-in address, or, while a returning member's session
   * is still coming back, the account this browser last signed in with. Never used to sign or send.
   */
  readAs: string | null
  place: Place | null
  /** Why a code brought on the way in was refused; null when none was. */
  refusal: string | null
  status: SignUpStatus | null
  me: Me | null
  /** The sign-in's own name, handle and picture (X or Google), before a profile exists. */
  identity: { name: string | null; handle: string | null; pictureUrl: string | null } | null
}

const ENTERED_KEY = 'insidor.entered'
const CODE_KEY = 'insidor.invite'
const ASK_AGAIN_MS = 60_000
/** How long a let-in browser waits for an old session to come back before it believes "signed out". */
const RENEW_GRACE_MS = 8_000

const kept = (key: string): string | null => {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}
const keep = (key: string, value: string | null) => {
  try {
    if (value === null) window.localStorage.removeItem(key)
    else window.localStorage.setItem(key, value)
  } catch {
    /* Storage refused: asked again next time, which is the honest fallback. */
  }
}

/** A code typed or linked before signing in, kept until it can be brought to the service. */
export const pendingCode = (): string | null => {
  const v = kept(CODE_KEY)
  return v === null ? null : cleanCode(v)
}
export const keepCode = (code: string | null) => keep(CODE_KEY, code)

let entered = kept(ENTERED_KEY) === '1'
let access: Access = 'unknown'
let signUp: SignUp = 'unknown'
let place: Place | null = null
let refusal: string | null = null
let status: SignUpStatus | null = null
let me: Me | null = null
/*
 * ★ MY OWN CARD IS KEPT FOR THE NEXT LOAD (the owner, 2026-12-09: "sometimes when i refresh the app it
 * shows the sample profile"). The member service is asked on every load, and until it answered the
 * screens drew a placeholder face, name and banner. The last card read is kept in this browser with
 * the account it belongs to and shown at once for that account only; the fresh answer replaces it.
 * Signing out forgets it.
 */
const ME_KEY = 'insidor.me'
function keptMe(account: string): Me | null {
  try {
    const v = JSON.parse(kept(ME_KEY) ?? 'null')
    return v && v.account === account && v.card && typeof v.card === 'object' ? (v.card as Me) : null
  } catch {
    return null
  }
}
const keepMe = (account: string, card: Me | null) => keep(ME_KEY, card === null ? null : JSON.stringify({ account, card }))
/*
 * ★ A RETURNING MEMBER IS READ AS THEMSELVES AT ONCE (the owner, 2026-12-11: "loading information
 * instantly"). The wallet SDK takes a second or two to bring the session back, and until it did the
 * wallet, profile and catches screens waited on a spinner. The account kept with the card above is
 * the wallet those screens read in the meantime (`readAs`), with the kept card as the face. It only
 * ever READS public wallet data: nothing is signed or sent until the real session is back
 * (`address`), and a session that comes back as someone else, or not at all, replaces it or
 * forgets it.
 */
let remembered: string | null = null
try {
  const v = JSON.parse(kept(ME_KEY) ?? 'null')
  remembered = entered && v && typeof v.account === 'string' ? v.account : null
} catch {
  remembered = null
}
me = remembered === null ? null : keptMe(remembered)
/** Which account the answers above are for, so one person's answers are never shown to the next. */
let askedFor: string | null = null
let asking = 0
/* Set while a let-in browser waits out a "signed out" that may only be a session being renewed. */
let renewing: ReturnType<typeof setTimeout> | null = null

function gateOf(state: WalletState): Gate {
  if (!SIGN_IN_CONFIGURED) return 'out'
  if (state.kind === 'connected') {
    if (access === 'in') return signUp === 'unknown' ? (entered ? 'member' : 'holding') : signUp === 'needed' ? 'onboarding' : 'member'
    if (access === 'unknown') return entered ? 'member' : 'holding'
    return access === 'out' ? 'invite' : access === 'waiting' ? 'waitlist' : 'unchecked'
  }
  if (state.kind === 'connecting') return entered ? 'member' : 'holding'
  if (state.kind === 'unavailable') return entered ? 'member' : 'out'
  if (state.kind === 'disconnected' && renewing !== null) return 'member'
  return 'out'
}

let snapshot: Session = build()
const listeners = new Set<() => void>()

function build(): Session {
  const state = wallet.state()
  const id = wallet.identity()
  const gate = gateOf(state)
  return {
    configured: SIGN_IN_CONFIGURED,
    gate,
    wallet: state,
    address: state.kind === 'connected' ? state.account : null,
    readAs: state.kind === 'connected' ? state.account : gate === 'member' ? remembered : null,
    place,
    refusal,
    status,
    me,
    identity: id === null ? null : { name: id.name ?? null, handle: id.handle ?? null, pictureUrl: id.pictureUrl ?? null },
  }
}

function publish() {
  snapshot = build()
  if (snapshot.gate === 'member' && snapshot.wallet.kind === 'connected' && access === 'in' && !entered) {
    entered = true
    keep(ENTERED_KEY, '1')
  }
  for (const l of [...listeners]) l()
}

async function ask(account: string) {
  const mine = ++asking
  const live = () => mine === asking && askedFor === account
  try {
    let a = await fetchAccess()
    const code = a.access ? null : pendingCode()
    if (code !== null) {
      const r = await redeemCode(code)
      keepCode(null)
      if (r.ok) a = { access: true, waitlist: null }
      else if (live()) refusal = r.message
    }
    if (!live()) return
    place = a.waitlist
    access = a.access ? 'in' : a.waitlist !== null ? 'waiting' : 'out'
  } catch {
    if (!live()) return
    /* A member already let in on this browser stays in; a place in line is not lost to a failed read. */
    if (access !== 'waiting') access = entered ? 'in' : 'unchecked'
  }
  publish()
  if (access === 'in') await askSignUp(account)
}

async function askSignUp(account: string) {
  const live = () => askedFor === account
  try {
    const s = await fetchSignUp()
    if (!live()) return
    status = s
    signUp = s.done ? 'done' : 'needed'
  } catch {
    if (!live()) return
    signUp = 'unchecked'
  }
  publish()
  if (signUp !== 'needed') void loadMe(account)
}

async function loadMe(account: string) {
  try {
    const card = await syncMe(wallet.identity()?.pictureUrl ?? null)
    if (askedFor === account) {
      me = card
      keepMe(account, card)
      publish()
    }
  } catch {
    /* The profile stays unread; the screens show the sign-in's own name until it answers. */
  }
}

function forget() {
  askedFor = null
  asking++
  access = 'unknown'
  signUp = 'unknown'
  place = null
  refusal = null
  status = null
  me = null
}

function leave() {
  if (renewing !== null) clearTimeout(renewing)
  renewing = null
  forget()
  keep(ME_KEY, null)
  remembered = null
  if (entered) {
    entered = false
    keep(ENTERED_KEY, null)
  }
}

function onWallet(state: WalletState) {
  if (state.kind !== 'disconnected' && renewing !== null) {
    clearTimeout(renewing)
    renewing = null
  }
  if (state.kind === 'disconnected' && entered) {
    /* Maybe only a session being renewed: stay as we are for a moment, then believe it. */
    if (renewing === null)
      renewing = setTimeout(() => {
        renewing = null
        if (wallet.state().kind === 'disconnected') leave()
        publish()
      }, RENEW_GRACE_MS)
  } else if (state.kind === 'connected') {
    if (askedFor !== state.account) {
      forget()
      remembered = state.account
      askedFor = state.account
      me = keptMe(state.account)
      void ask(state.account)
    }
  } else if (state.kind === 'disconnected' || state.kind === 'refused' || state.kind === 'failed') {
    leave()
  }
  publish()
}

wallet.subscribe(onWallet)

/* While waiting, the place is read again every minute and when the tab comes back, so someone
   the owner lets in goes straight in without signing in again. */
if (typeof window !== 'undefined') {
  const again = () => {
    if (access === 'waiting' && askedFor !== null && document.visibilityState === 'visible') void ask(askedFor)
  }
  window.setInterval(again, ASK_AGAIN_MS)
  document.addEventListener('visibilitychange', again)
}

export const session = {
  get: () => snapshot,
  subscribe(l: () => void) {
    listeners.add(l)
    return () => void listeners.delete(l)
  },
  /** Bring a code: null when it let me in, else the reason it did not. */
  async bring(code: string): Promise<string | null> {
    const account = askedFor
    if (account === null) return 'Sign in first.'
    try {
      const r = await redeemCode(code)
      if (!r.ok) return r.message
      keepCode(null)
      refusal = null
      place = null
      access = 'in'
      publish()
      await askSignUp(account)
      return null
    } catch {
      return COULD_NOT_ASK
    }
  },
  /** Join the waitlist: null when done, else what went wrong. */
  async wait(): Promise<string | null> {
    try {
      const a = await joinWaitlist()
      place = a.waitlist
      access = a.access ? 'in' : 'waiting'
      publish()
      if (a.access && askedFor !== null) await askSignUp(askedFor)
      return null
    } catch {
      return COULD_NOT_ASK
    }
  },
  retry() {
    if (askedFor === null) return
    access = 'unknown'
    publish()
    void ask(askedFor)
  },
  /** The sign-up screen finished: the member is in. */
  finished(s: SignUpStatus) {
    status = s
    signUp = 'done'
    publish()
    if (askedFor !== null) void loadMe(askedFor)
  },
  /** My profile changed on this screen. */
  setMe(card: Me) {
    me = card
    if (askedFor !== null) keepMe(askedFor, card)
    publish()
  },
  /* Believed at once: the browser is forgotten before the provider is told, so no grace applies. */
  signOut: () => {
    leave()
    publish()
    return wallet.disconnect()
  },
}

export const useSession = (): Session => useSyncExternalStore(session.subscribe, session.get)
