/*
 * Posts as the screens ask for them: the three feed streams, one post, its account.
 *
 * Reads the live lists (data/live/store.ts). The order of each stream is the read
 * service's own order wherever it gives one; nothing here ranks posts by a formula of ours.
 */
import { ACCOUNTS, LIVE_WINDOW_MIN, POSTS, accountById, live, postById } from '@/data/live'
import type { Account, Post, SourceFilter, StreamKind } from '@/types/domain'

export const TICK_MS = 1200

type StreamTab = { value: StreamKind; label: string; hint: string }

/*
 * Home's three lists differ by screen (the owner, 8 Dec 2026). A desktop shows three columns
 * side by side, so it splits posts by whether a coin is matched; a phone shows one list at a
 * time, so its tabs are three orders of the same posts.
 */
export const DESKTOP_STREAMS: StreamTab[] = [
  { value: 'unmatched', label: 'No coin', hint: 'Newest posts with no coin matched yet' },
  { value: 'matched', label: 'Just matched', hint: 'Posts most recently matched with a coin' },
  { value: 'mostViewed', label: 'Most viewed', hint: 'Posts with the most views today' },
]

export const MOBILE_STREAMS: StreamTab[] = [
  { value: 'new', label: 'New', hint: 'Newest posts first' },
  { value: 'trending', label: 'Trending', hint: 'Posts gaining views fastest right now' },
  { value: 'mostViewed', label: 'Most viewed', hint: 'Posts with the most views today' },
]

export const SOURCES: { value: SourceFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'x', label: 'X' },
  { value: 'tiktok', label: 'Tiktok' },
]

const NOBODY: Account = { id: 'unknown', name: 'Unknown', handle: 'unknown', platform: 'x', followers: null, hue: 0 }

const place = (order: string[]) => {
  const at = new Map(order.map((id, i) => [id, i]))
  return (id: string) => at.get(id) ?? Number.MAX_SAFE_INTEGER
}

export const postService = {
  getAll(): Post[] {
    return POSTS
  },

  getById(id: string): Post | undefined {
    return postById.get(id)
  },

  getAccountById(id: string): Account {
    return accountById.get(id) ?? ACCOUNTS[0] ?? NOBODY
  },

  getTopPostByAccount(accountId: string): Post | undefined {
    let best: Post | undefined
    for (const p of POSTS) {
      if (p.accountId === accountId && (!best || p.views > best.views)) best = p
    }
    return best
  },

  /** The read service does not list look-alike coins for a post, so there is never a source post to name. */
  findSimilarSourcePost(_tokenId: string): Post | undefined {
    return undefined
  },

  getStream(stream: StreamKind, source: SourceFilter, tick: number, revealedUpTo = tick): Post[] {
    const cap = Math.min(tick, revealedUpTo)
    /*
     * The desktop's No coin and Just matched: the service's own order — by when each post joined For You,
     * and by the moment of each match (data/live/store.ts `loadDesktopColumns`). Nothing re-sorts them here.
     */
    if (stream === 'unmatched' || stream === 'matched') {
      const ids = stream === 'unmatched' ? live.desktop.arrivals : live.desktop.matches.map((m) => m.id)
      return ids.flatMap((id) => {
        const p = postById.get(id)
        if (!p) return []
        if ((live.desktop.arrived.get(id) ?? 0) > cap) return []
        if (stream === 'unmatched' && p.tokenId) return []
        if (source !== 'all' && this.getAccountById(p.accountId).platform !== source) return []
        return [p]
      })
    }
    const shown = POSTS.filter((p) => {
      /* A post the person scrolled down to stays listed however old it is (data/live/store.ts `loadMore`). */
      if (p.postedMin > LIVE_WINDOW_MIN && !live.older.has(p.id)) return false
      if ((p.arrivesAt ?? 0) > cap) return false
      if (source !== 'all' && this.getAccountById(p.accountId).platform !== source) return false
      return live.feed.has(p.id)
    })
    /* The service's own order, and only the posts it put on that list. */
    if (stream === 'trending' || stream === 'mostViewed') {
      const order = stream === 'trending' ? live.trending : live.mostViewed
      const at = place(order)
      const on = new Set(order)
      return shown.filter((p) => on.has(p.id)).sort((a, b) => at(a.id) - at(b.id))
    }
    return shown.sort((a, b) => (b.arrivesAt ?? 0) - (a.arrivesAt ?? 0) || a.postedMin - b.postedMin)
  },

  getPendingArrivals(stream: StreamKind, source: SourceFilter, tick: number, revealedUpTo: number): Post[] {
    if (stream === 'trending' || stream === 'mostViewed') return []
    if (stream === 'unmatched' || stream === 'matched') {
      return this.getStream(stream, source, tick, tick).filter((p) => {
        const at = live.desktop.arrived.get(p.id)
        return at !== undefined && at > revealedUpTo
      })
    }
    return POSTS.filter((p) => {
      if (p.arrivesAt === undefined || p.arrivesAt > tick || p.arrivesAt <= revealedUpTo) return false
      if (!live.feed.has(p.id)) return false
      return source === 'all' || this.getAccountById(p.accountId).platform === source
    })
  },

  /** The coin a Just matched row shows and how long ago it was matched: the match's, which can be a pushed coin the card no longer names. */
  getMatch(postId: string): { tokenId: string; matchedMin: number } | undefined {
    const m = live.desktop.matches.find((x) => x.id === postId)
    return m ? { tokenId: m.tokenId, matchedMin: Math.max(0, (Date.now() - m.at) / 60_000) } : undefined
  },

  /** Views a Most viewed post gained today: the number that list is ordered by. */
  getViewsToday(postId: string): number | undefined {
    return live.gainedToday.get(postId)
  },

  /** The views we last read. They move when the read service reads the post again, not in between. */
  getLiveViews(post: Post, _tick?: number): number {
    return post.views
  },
}
