/*
 * THE MEMBER'S WATCHLIST: the posts, narratives and coins they starred. One store for the whole
 * app, so every star and the Watchlist screen read the same answer, and it survives a reload.
 *
 * Each kind is kept where the phone app keeps it, and they are NOT the same place:
 *
 *   posts        on the alert service (people.post_watch; services/notify/src/post-watch.ts):
 *                GET /post-watch, PUT|DELETE /post-watch/:itemId. The member's real list, the
 *                same one their phone shows, and starring one starts its alerts.
 *   narratives   in this browser. The phone keeps them on the phone too
 *                (mobile/src/shared/watchlist.ts): the service has no route to read them back.
 *   coins        in this browser. The service has no storage for a starred coin at all.
 *
 * ★ NARRATIVE STARS ARE NOT SENT TO THE ALERT SERVICE FROM HERE, ON PURPOSE. The phone mirrors
 * its stars with PUT /watch { stories }, and that route REPLACES the member's whole set (it
 * deletes every story not in the list) and cannot be read back. This browser cannot know the
 * phone's stars, so mirroring from here would delete them on the service and silently stop the
 * phone's alerts for starred narratives until the phone was next opened; then the phone would
 * delete this browser's. So a star here is this browser's bookmark, the screen says so, and
 * alerts for starred narratives follow the phone. Mirroring needs a route that adds and removes
 * one story (or reads the set) first.
 *
 * ★ A POST STAR IS SHOWN AT ONCE AND PUT BACK IF THE SERVICE REFUSES, with the refusal said by
 * the caller. Otherwise the star says "watching" while no alert will ever come.
 *
 * ★ "COULD NOT READ" IS NOT "NONE SAVED". `posts` carries a state; the Watchlist says it could
 * not read the saved posts rather than showing an empty list.
 *
 * The browser-kept lists are stored per wallet address, so two members on one browser do not
 * see each other's stars. Storage can throw or come back empty (private mode): every read and
 * write is guarded and degrades to "kept for this visit only".
 *
 * What breaks if changed carelessly: reading before the sign-in is `connected` sends no token;
 * and keying the browser lists by anything that changes between visits loses them.
 */
import { useSyncExternalStore } from 'react'
import { whyNot } from './alerts'
import { session } from './session'
import { call } from './social'

export type WatchKind = 'posts' | 'narratives' | 'coins'

export type Watch = {
  posts: string[]
  narratives: string[]
  coins: string[]
  /** Whether the saved posts have been read from the alert service. `off`: nobody signed in. */
  postsState: 'off' | 'loading' | 'ready' | 'failed'
}

const OFF: Watch = { posts: [], narratives: [], coins: [], postsState: 'off' }
const KEY = 'insidor.web.watch.v1'
const ID = /^[A-Za-z0-9:_\-.]{1,200}$/

let watch: Watch = OFF
/** Which account the lists are for; null when nobody is signed in. */
let account: string | null = null
let run = 0
const listeners = new Set<() => void>()

function set(next: Partial<Watch>) {
  watch = { ...watch, ...next }
  for (const l of [...listeners]) l()
}

function kept(who: string): { narratives: string[]; coins: string[] } {
  const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && ID.test(x)) : [])
  try {
    const o = JSON.parse(window.localStorage.getItem(`${KEY}:${who}`) ?? '{}') as { narratives?: unknown; coins?: unknown } | null
    return { narratives: ids(o?.narratives), coins: ids(o?.coins) }
  } catch {
    return { narratives: [], coins: [] }
  }
}

function keep(who: string) {
  try {
    window.localStorage.setItem(`${KEY}:${who}`, JSON.stringify({ narratives: watch.narratives, coins: watch.coins }))
  } catch {
    /* Kept for this visit only; nothing else to do about a store that refuses. */
  }
}

async function loadPosts() {
  const mine = run
  if (watch.postsState !== 'ready') set({ postsState: 'loading' })
  try {
    const r = (await call('notify', 'GET', '/post-watch')) as { posts?: unknown } | null
    if (mine !== run) return
    if (!Array.isArray(r?.posts)) throw new Error('not a list')
    /* Newest watch first, as the service lists them. */
    const ids = r.posts.flatMap((p: unknown) => {
      const id = (p as { itemId?: unknown } | null)?.itemId
      return typeof id === 'string' && ID.test(id) ? [id] : []
    })
    set({ posts: ids, postsState: 'ready' })
  } catch {
    if (mine !== run) return
    /* A list already read stays; one never read is said to be unread, not empty. */
    if (watch.postsState !== 'ready') set({ postsState: 'failed' })
  }
}

function onSession() {
  const s = session.get()
  /* Only once the sign-in is truly back: a member shown as in while it loads has no token to send yet. */
  const who = s.gate === 'member' && s.wallet.kind === 'connected' ? s.address : null
  if (who === account) return
  account = who
  run++
  if (who === null) {
    watch = OFF
    set({})
    return
  }
  watch = { ...OFF, ...kept(who), postsState: 'loading' }
  void loadPosts()
}

session.subscribe(onSession)
onSession()

if (typeof window !== 'undefined') {
  /* A star made in another tab of this browser shows here too. */
  window.addEventListener('storage', (e) => {
    if (account !== null && e.key === `${KEY}:${account}`) set(kept(account))
  })
  /* A post starred on the phone shows here when the tab comes back. */
  document.addEventListener('visibilitychange', () => {
    if (account !== null && document.visibilityState === 'visible') void loadPosts()
  })
}

export const watchlist = {
  get: () => watch,
  subscribe(l: () => void) {
    listeners.add(l)
    return () => void listeners.delete(l)
  },
  has: (kind: WatchKind, id: string) => watch[kind].includes(id),
  /** Read the saved posts again (the Watchlist's retry). */
  reload() {
    if (account !== null) void loadPosts()
  },
  /**
   * Star or unstar. Resolves to null when it holds, else why it does not (the change is then
   * already put back). A narrative or coin is kept in this browser and always holds; a post is
   * the alert service's to agree to.
   */
  async set(kind: WatchKind, id: string, on: boolean): Promise<string | null> {
    const who = account
    if (who === null) return 'Sign in first.'
    const next = (list: string[]) => (on ? [id, ...list.filter((x) => x !== id)] : list.filter((x) => x !== id))
    if (kind !== 'posts') {
      set({ [kind]: next(watch[kind]) })
      keep(who)
      return null
    }
    const mine = run
    set({ posts: next(watch.posts) })
    try {
      await call('notify', on ? 'PUT' : 'DELETE', `/post-watch/${encodeURIComponent(id)}`)
      return null
    } catch (e) {
      /* Put back this one post only: another star tapped meanwhile keeps its own outcome. */
      if (mine === run) set({ posts: on ? watch.posts.filter((x) => x !== id) : watch.posts.includes(id) ? watch.posts : [id, ...watch.posts] })
      return whyNot(e)
    }
  },
}

export const useWatch = (): Watch => useSyncExternalStore(watchlist.subscribe, watchlist.get)
