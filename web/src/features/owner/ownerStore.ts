/*
 * WHAT THE OWNER JUST DID, HELD IN THE APP UNTIL THE SERVICES CATCH UP, and whether this sign-in is
 * the owner at all. The phone app's owner store and hooks (mobile/src/features/owner/owner-store.ts
 * and hooks.ts), rule for rule.
 *
 * ★ ONE TAP HIDES NOW. The projector takes a post off For You on its next run, minutes after the
 *   tap; the owner's tap must hide it at once. Every "Not a meme" / "Is a meme" is held here and a
 *   post whose newest call is "Not a meme" is left out of every list this app draws (`hidden`).
 * ★ KEPT ON THE DEVICE FOR A DAY, AND SEEDED FROM THE SERVER. Held calls survive a reload; at every
 *   owner sign-in the server's own list of hidden posts (GET /owner/hidden) is folded in, the newest
 *   call per post winning by its date.
 * ★ ASKED ONCE PER SIGN-IN. GET /me/owner is read when a member signs in and forgotten when they sign
 *   out, so a second person on the same browser never inherits the controls. Nothing owner-only is
 *   drawn until the answer is yes; a failed ask is asked again, and is never taken as "no".
 *
 * What breaks if changed carelessly: a hide the service refused must be undone (`failed`), or the
 * post vanishes from the owner's screen while staying on everyone else's. And only a sign-in the
 * service says is NOT the owner forgets the held calls; "not known yet" must not.
 */
import { useEffect, useSyncExternalStore } from 'react'
import { useSession } from '@/session/session'
import { fetchCalls, fetchHidden, fetchIsOwner, type CallKind, type SavedCall, type Shown } from '@/session/owner'

export type JustHidden = { itemId: string; shown: Shown }

export type OwnerState = {
  /** null until the service has answered whether this sign-in is the owner. */
  owner: boolean | null
  /** Posts whose newest call, here or on the server, is "Not a meme". */
  hidden: ReadonlySet<string>
  justHidden: JustHidden | null
  /** This session's calls, newest per key (`callKey`). */
  calls: ReadonlyMap<string, SavedCall>
  /** A call the service refused or never received, said in the owner's bar. */
  problem: string | null
}

type PostCall = { call: 'not' | 'meme'; at: number }

/** A held call is kept on the device this long; the server's own list re-seeds anything still hidden. */
const KEEP_MS = 24 * 3_600_000
const KEY = 'insidor.web.owner.posts.v1'

export const callKey = (c: { kind: string; itemId: string; name?: string | null }): string => `${c.kind}\u0000${c.itemId}\u0000${c.kind === 'name' ? (c.name ?? '') : ''}`

const hiddenOf = (posts: ReadonlyMap<string, PostCall>): ReadonlySet<string> => new Set([...posts].filter(([, c]) => c.call === 'not').map(([id]) => id))

function readKept(): Map<string, PostCall> {
  const out = new Map<string, PostCall>()
  try {
    const rows: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? '[]')
    if (!Array.isArray(rows)) return out
    for (const r of rows) {
      if (!Array.isArray(r)) continue
      const [id, c, at] = r as unknown[]
      if (typeof id !== 'string' || id === '' || (c !== 'not' && c !== 'meme') || typeof at !== 'number' || Date.now() - at > KEEP_MS) continue
      out.set(id, { call: c, at })
    }
  } catch {
    /* Storage refused or garbled: the set starts empty and the server's list fills it at sign-in. */
  }
  return out
}

let posts = readKept()
const EMPTY: OwnerState = { owner: null, hidden: new Set(), justHidden: null, calls: new Map(), problem: null }
let state: OwnerState = { ...EMPTY, hidden: hiddenOf(posts) }
const listeners = new Set<() => void>()
const set = (next: OwnerState) => {
  state = next
  for (const l of [...listeners]) l()
}
const keep = () => {
  const rows = [...posts].filter(([, c]) => Date.now() - c.at <= KEEP_MS).map(([id, c]) => [id, c.call, c.at])
  try {
    if (rows.length === 0) window.localStorage.removeItem(KEY)
    else window.localStorage.setItem(KEY, JSON.stringify(rows))
  } catch {
    /* Storage refused: the calls are still held for this visit. */
  }
}
const withPosts = (next: OwnerState): OwnerState => {
  keep()
  return { ...next, hidden: hiddenOf(posts) }
}
const take = (itemId: string, c: PostCall): boolean => {
  const held = posts.get(itemId)
  if (held !== undefined && held.at >= c.at) return false
  posts.set(itemId, c)
  return true
}

export const ownerStore = {
  get: (): OwnerState => state,
  subscribe(l: () => void): () => void {
    listeners.add(l)
    return () => void listeners.delete(l)
  },
  /** true keeps everything; null forgets the session's calls but keeps held hides; false forgets all of it. */
  setOwner(owner: boolean | null) {
    if (owner === true) return set({ ...state, owner })
    if (owner === false) {
      posts = new Map()
      return set(withPosts({ ...EMPTY, owner }))
    }
    set({ ...EMPTY, owner, hidden: hiddenOf(posts) })
  },
  hideNow(item: JustHidden) {
    posts.set(item.itemId, { call: 'not', at: Math.max(Date.now(), (posts.get(item.itemId)?.at ?? 0) + 1) })
    set(withPosts({ ...state, justHidden: item, problem: null }))
  },
  /** A call did not save: the hide is undone and the owner is told. */
  failed(itemId: string | null, problem: string) {
    if (itemId !== null) posts.delete(itemId)
    set(withPosts({ ...state, justHidden: itemId !== null && state.justHidden?.itemId === itemId ? null : state.justHidden, problem }))
  },
  /** "Is a meme": the post is back in every list now. */
  showNow(itemId: string) {
    posts.set(itemId, { call: 'meme', at: Math.max(Date.now(), (posts.get(itemId)?.at ?? 0) + 1) })
    set(withPosts({ ...state, justHidden: state.justHidden?.itemId === itemId ? null : state.justHidden }))
  },
  dismissJustHidden() {
    set({ ...state, justHidden: null, problem: null })
  },
  /** The server's own list of hidden posts: held unless a newer call is. */
  seed(hidden: readonly { itemId: string; at: number }[]) {
    let changed = false
    for (const h of hidden) changed = take(h.itemId, { call: 'not', at: h.at }) || changed
    if (changed) set(withPosts(state))
  },
  remember(calls: readonly SavedCall[]) {
    const next = new Map(state.calls)
    for (const c of calls) {
      const held = next.get(callKey(c))
      if (held === undefined || held.at <= c.at) next.set(callKey(c), c)
      /* A saved post call carries the server's date: it replaces the tap's own. */
      if (c.kind === 'post' && (c.call === 'not' || c.call === 'meme')) {
        const mine = posts.get(c.itemId)
        if (mine === undefined || mine.call === c.call || mine.at <= c.at) posts.set(c.itemId, { call: c.call, at: c.at })
      }
    }
    set(withPosts({ ...state, calls: next }))
  },
}

export function useOwnerState(): OwnerState {
  return useSyncExternalStore(ownerStore.subscribe, ownerStore.get, ownerStore.get)
}

/* The account the owner question was asked for, and the ask in flight. */
let askedFor: string | null = null
let asking: Promise<void> | null = null

/** True only when the service said this sign-in is the owner. Every owner control is drawn behind it. */
export function useIsOwner(): boolean {
  const sess = useSession()
  const account = sess.gate === 'member' ? sess.address : null
  const owner = useOwnerState().owner
  useEffect(() => {
    if (account === null) {
      askedFor = null
      asking = null
      if (ownerStore.get().owner !== null) ownerStore.setOwner(null)
      return
    }
    if (askedFor === account && asking !== null) return
    askedFor = account
    asking = fetchIsOwner().then(
      (yes) => {
        if (askedFor !== account) return
        /* Could not be asked: forget the ask, so the next render asks again; never a "no". */
        if (yes === null) {
          asking = null
          return
        }
        ownerStore.setOwner(yes)
        if (yes)
          void fetchHidden().then(
            (list) => {
              if (ownerStore.get().owner === true) ownerStore.seed(list)
            },
            () => undefined,
          )
      },
      () => {
        asking = null
      },
    )
  }, [account])
  return account !== null && owner === true
}

/** Reads the owner's saved calls on these items into the store, while the owner is looking. */
export function useSavedCalls(kind: CallKind, itemIds: readonly string[], owner: boolean): void {
  const key = owner ? itemIds.slice(0, 100).join(',') : ''
  useEffect(() => {
    if (key === '') return
    let live = true
    fetchCalls(kind, key.split(',')).then(
      (calls) => {
        if (live) ownerStore.remember(calls)
      },
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [kind, key])
}

/** A list without the posts the owner hid. */
export function withoutHidden<T>(rows: readonly T[], hidden: ReadonlySet<string>, idOf: (row: T) => string): T[] {
  return hidden.size === 0 ? [...rows] : rows.filter((r) => !hidden.has(idOf(r)))
}
