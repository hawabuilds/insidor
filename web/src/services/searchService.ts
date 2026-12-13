import { useSyncExternalStore } from 'react'
import { ACCOUNTS, LIVE_WINDOW_MIN, NARRATIVES, POSTS, TOKENS, foundVersion, getFound, narrativeById, onFound, postById, tokenById } from '@/data/live'
import type { Account, Narrative, Post, Token } from '@/types/domain'

export type SearchScope = 'all' | 'coins' | 'posts' | 'narratives' | 'people'
export type SearchResults = { coins: Token[]; posts: Post[]; narratives: Narrative[]; people: Account[]; exactCa: boolean }

/** The search box lists no coin worth less than this now (the owner, 2026-12-13). */
const SEARCH_BOX_MIN_CAP = 10_000

const EMPTY_RESULTS: SearchResults = { coins: [], posts: [], narratives: [], people: [], exactCa: false }

export const RECENT_SEARCHES: string[] = []

/*
 * RECENT SEARCHES are what the person looked for and opened (the owner, 2026-12-09: "when i search it
 * should show me my previous search history"), newest first, kept in this browser so they survive a
 * reload. Ten at most. Nothing is sent anywhere.
 */
const RECENTS_KEY = 'insidor.search.recents'
const RECENTS_MAX = 10
const loadRecents = (): string[] => {
  try {
    const v = JSON.parse(window.localStorage.getItem(RECENTS_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, RECENTS_MAX) : []
  } catch {
    return []
  }
}
const saveRecents = (list: string[]) => {
  try {
    window.localStorage.setItem(RECENTS_KEY, JSON.stringify(list))
  } catch {
    /* Private mode: kept for this visit only. */
  }
}

let sessionRecents: string[] = typeof window === 'undefined' ? [...RECENT_SEARCHES] : loadRecents()

/** Draws the calling search box again the moment a search answer lands, not at the next screen tick (data/live/store.ts `onFound`). */
export const useFoundRedraw = (): number => useSyncExternalStore(onFound, foundVersion)

export const searchService = {
  getRecents(): string[] {
    return sessionRecents
  },

  /** The words searched for, once a result was opened; the newest first, never twice. */
  addRecent(term: string): string[] {
    const t = term.trim()
    if (t === '') return sessionRecents
    sessionRecents = [t, ...sessionRecents.filter((r) => r.toLowerCase() !== t.toLowerCase())].slice(0, RECENTS_MAX)
    saveRecents(sessionRecents)
    return sessionRecents
  },

  removeRecent(term: string): string[] {
    sessionRecents = sessionRecents.filter((r) => r !== term)
    saveRecents(sessionRecents)
    return sessionRecents
  },

  clearRecents(): string[] {
    sessionRecents = []
    saveRecents(sessionRecents)
    return sessionRecents
  },

  browse(raw: string, scope: SearchScope = 'all'): SearchResults {
    if (raw.trim()) return this.search(raw, scope)
    if (scope === 'all') return EMPTY_RESULTS

    const rank = (t: Token) => (t.postId ? 2 : t.narrativeId ? 1 : 0)
    return {
      coins:
        scope === 'coins'
          ? [...TOKENS].sort((a, b) => rank(b) - rank(a) || (b.mcap ?? -1) - (a.mcap ?? -1)).slice(0, 4)
          : [],
      posts:
        scope === 'posts'
          ? POSTS.filter((p) => p.postedMin <= LIVE_WINDOW_MIN * 14)
              .sort((a, b) => b.views - a.views)
              .slice(0, 4)
          : [],
      narratives:
        scope === 'narratives'
          ? [...NARRATIVES].sort((a, b) => b.postIds.length - a.postIds.length).slice(0, 4)
          : [],
      /* People in search are Insidor members (GlobalSearch `useMembers`), never X accounts: an X
         account's row carried its X follower count beside a member of the same name (the owner,
         2026-12-11: "it shows the incorrect following ... and followers"). */
      people: [],
      exactCa: false,
    }
  },

  /**
   * The results for what is typed, or null while the service's answer for it has not landed (a term under two
   * letters, or a pasted address of a coin already loaded, needs no answer). ★ The search box draws only a
   * whole answer (the owner, 2026-12-12): what is loaded and what the service found, together, never the one
   * and then the other.
   */
  answer(raw: string, scope: SearchScope = 'all'): SearchResults | null {
    if (!raw.trim()) return this.browse(raw, scope)
    const r = this.search(raw, scope, true)
    const term = raw.trim().replace(/^[$@]/, '')
    if (r.exactCa || term.length < 2) return r
    return getFound(term) === undefined ? null : r
  },

  /** `box`: the search box's own rules (coins under SEARCH_BOX_MIN_CAP left out, three in All); other callers get every match. */
  search(raw: string, scope: SearchScope = 'all', box = false): SearchResults {
    const q = raw.trim().replace(/^[$@]/, '').toLowerCase()
    if (!q) return EMPTY_RESULTS

    const exactCaMatches = TOKENS.filter((t) => q.length >= 6 && t.ca.toLowerCase().startsWith(q))
    if (exactCaMatches.length) return { ...EMPTY_RESULTS, coins: exactCaMatches, exactCa: true }

    const rank = (t: Token) => (t.postId ? 2 : t.narrativeId ? 1 : 0)
    const coins = TOKENS.filter((t) => t.ticker.toLowerCase().includes(q) || t.name.toLowerCase().includes(q)).sort(
      (a, b) => rank(b) - rank(a) || Number(b.ticker.trim().toLowerCase() === q) - Number(a.ticker.trim().toLowerCase() === q) || (b.mcap ?? -1) - (a.mcap ?? -1),
    )
    const people = ACCOUNTS.filter((a) => a.handle.includes(q) || a.name.toLowerCase().includes(q))
    const posts = POSTS.filter((p) => p.postedMin <= LIVE_WINDOW_MIN * 14 && (p.text.toLowerCase().includes(q) || people.some((a) => a.id === p.accountId)))
    const narratives = NARRATIVES.filter((n) => n.title.toLowerCase().includes(q) || n.summary.toLowerCase().includes(q))

    /* What the read service finds for the term joins what is already loaded; it lands a tick or two after typing. */
    const more = getFound(raw.trim().replace(/^[$@]/, ''))
    const join = <T extends { id: string }>(mine: T[], ids: string[] | undefined, byId: Map<string, T>): T[] => {
      const seen = new Set(mine.map((x) => x.id))
      const extra = (ids ?? []).map((id) => byId.get(id)).filter((x): x is T => Boolean(x) && !seen.has(x!.id))
      return [...mine, ...extra]
    }
    /*
     * ★ THE SERVICE'S COIN ORDER LEADS (the owner, 2026-12-12, "fartcoin" listed four dead $1.6K copies and not the
     * $57M coin). Its answer already puts the exact name first and then the biggest cap, from the market as well as
     * our own rows; a copy that is only loaded here because a feed post named it goes after it, never before.
     */
    const served = (more?.coins ?? []).map((id) => tokenById.get(id)).filter((t): t is Token => Boolean(t))
    const joined = more === undefined ? coins : join(served, coins.map((t) => t.id), tokenById)
    /* ★ NO DUST IN THE SEARCH BOX (the owner, 2026-12-13, "why the fuck am I seeing coins below 10k"): "punch" listed
       nine same-name copies at $4K–$11K around the real $3M coin. A coin whose cap now is under the floor, or unread,
       is left out of the box; a pasted address still finds any coin (exactCa above). */
    const allCoins = box ? joined.filter((t) => (t.mcap ?? 0) >= SEARCH_BOX_MIN_CAP) : joined
    const allPosts = join(posts, more?.posts, postById)
    const allNarratives = join(narratives, more?.narratives, narrativeById)

    const limit = (n: number) => (scope === 'all' ? n : 20)
    return {
      /* Three coins in All, as she asked: the biggest that answer the name, then posts. Coins shows the rest. */
      coins: scope === 'all' || scope === 'coins' ? allCoins.slice(0, limit(box ? 3 : 5)) : [],
      posts: scope === 'all' || scope === 'posts' ? allPosts.slice(0, limit(4)) : [],
      narratives: scope === 'all' || scope === 'narratives' ? allNarratives.slice(0, limit(3)) : [],
      /* Members only, as above; the X accounts matched still find their posts. */
      people: [],
      exactCa: false,
    }
  },
}
