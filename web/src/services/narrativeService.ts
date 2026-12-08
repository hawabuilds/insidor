/*
 * Narratives as the screens ask for them: the list and one narrative's numbers.
 *
 * Reads the live lists (data/live/store.ts). A narrative's totals (views, posts, accounts)
 * are the read service's own totals for the whole narrative. Its `posts` are only the posts
 * loaded so far (a few on the list, up to sixty once the narrative is opened), so anything
 * counted here says "loaded" in its name and is never shown as the narrative's total.
 */
import { NARRATIVES, ensureNarrative, live, narrativeById, sparkValues } from '@/data/live'
import type { Media, Narrative, Post, PostSource, Token } from '@/types/domain'
import { coinService } from './coinService'
import { postService } from './postService'

export type NarrativeMediaItem = {
  id: string
  postId: string
  media: Media
  views: number
  text: string
  handle: string
  name: string
  platform: PostSource
}

export type NarrativeStats = {
  narrative: Narrative
  /** The posts loaded so far, not all of them: see narrative.postCount for how many there are. */
  posts: Post[]
  views: number | null
  views24hGain: number | null
  matched: Token[]
  story: Token[]
  allCoins: Token[]
  topCoin?: Token
  lead?: Post
  firstPost?: Post
  cover?: NarrativeMediaItem
  gallery: NarrativeMediaItem[]
  onX: boolean
  onTiktok: boolean
  postCount: number
  creatorCount: number | null
  newest: number
  lifeMin: number
  spark: number[]
}

const EMPTY: Narrative = {
  id: '',
  title: '',
  summary: '',
  postIds: [],
  firstSeenMin: 0,
  postCount: 0,
  accountCount: null,
  views: null,
  viewsGained1h: null,
  viewsGained24h: null,
  points: [],
  coinIds: [],
  sources: [],
}

function toMediaItem(p: Post): NarrativeMediaItem {
  const account = postService.getAccountById(p.accountId)
  return {
    id: p.id,
    postId: p.id,
    media: p.media!,
    views: p.views,
    text: p.text,
    handle: account.handle,
    name: account.name,
    platform: account.platform,
  }
}

const byCap = (a: Token, b: Token) => (b.mcap ?? -1) - (a.mcap ?? -1)

export const narrativeService = {
  getAll(): Narrative[] {
    return NARRATIVES
  },

  getById(id: string): Narrative | undefined {
    return narrativeById.get(id)
  },

  /** The read service's own trending order; narratives not on it come after. */
  /** One of the Narratives tab's lists, in the service's own order: New, Trending or Most viewed. */
  getList(list: 'new' | 'trending' | 'mostViewed'): string[] {
    return live.narratives[list]
  },

  trendingPlace(id: string): number {
    const at = live.narrativeTrending.indexOf(id)
    return at < 0 ? Number.MAX_SAFE_INTEGER : at
  },

  /** Start reading the narrative's members, coins and whole views line (shown a tick after they land). */
  open(id: string): void {
    void ensureNarrative(id)
  },

  getStats(id: string, _tick?: number): NarrativeStats {
    const narrative = this.getById(id) ?? EMPTY
    const posts = narrative.postIds.map((p) => postService.getById(p)).filter((p): p is Post => Boolean(p))
    const story = coinService.getStoryCoins(narrative.id).sort(byCap)
    const storyIds = new Set(story.map((t) => t.id))
    const matched = [...new Set(posts.map((p) => p.tokenId).filter((t): t is string => Boolean(t)))]
      .filter((t) => !storyIds.has(t))
      .map((t) => coinService.getById(t))
      .filter((t): t is Token => Boolean(t))
      .sort(byCap)
    const allCoins = [...story, ...matched]
    const topCoin = [...allCoins].sort(byCap)[0]
    const lead = posts.length ? posts.reduce((a, b) => (b.views > a.views ? b : a)) : undefined
    const firstPost = posts.length ? posts.reduce((a, b) => (b.postedMin > a.postedMin ? b : a)) : undefined
    const gallery: NarrativeMediaItem[] = posts
      .filter((p) => p.media)
      .sort((a, b) => b.views - a.views)
      .map(toMediaItem)
    const cover: NarrativeMediaItem | undefined =
      gallery[0] ??
      (narrative.thumb
        ? { id: narrative.id, postId: lead?.id ?? '', media: { kind: 'image', src: narrative.thumb }, views: narrative.views ?? 0, text: narrative.title, handle: '', name: '', platform: narrative.sources[0] ?? 'x' }
        : undefined)
    const newest = posts.length ? Math.min(...posts.map((p) => p.postedMin)) : narrative.firstSeenMin
    const lifeMin = Math.max(narrative.firstSeenMin, ...posts.map((p) => p.postedMin), 10)
    return {
      narrative,
      posts,
      views: narrative.views,
      views24hGain: narrative.viewsGained24h,
      matched,
      story,
      allCoins,
      topCoin,
      lead,
      firstPost,
      cover,
      gallery,
      onX: narrative.sources.includes('x'),
      onTiktok: narrative.sources.includes('tiktok'),
      postCount: Math.max(narrative.postCount, posts.length),
      creatorCount: narrative.accountCount,
      newest,
      lifeMin,
      spark: sparkValues(narrative.points),
    }
  },

  getCarouselMemes(id: string, _tick?: number, limit = 10): NarrativeMediaItem[] {
    const stats = this.getStats(id)
    const seenSrc = new Set<string>()
    const out: NarrativeMediaItem[] = []
    for (const item of stats.gallery) {
      if (out.length >= limit || seenSrc.has(item.media.src)) continue
      seenSrc.add(item.media.src)
      out.push(item)
    }
    return out
  },
}
