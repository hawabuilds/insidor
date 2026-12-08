/*
 * The live lists every screen reads: accounts, posts, coins, narratives and calls, as the
 * read service reports them right now.
 *
 * The designer's screens were built on synchronous lookups over fixed sample lists
 * (postService.getById and friends, called during render). Rather than rewrite every screen
 * around loading states, this file keeps those lists but fills them from the read service:
 * once before the first render (hydrate), then again on a timer (refresh), and on demand for
 * the heavier detail a single page needs (ensure*). The app already re-renders on a 1.2 s
 * tick, so anything that lands here is on screen within a tick without the screens knowing.
 *
 * The rules this file holds, because they are the product's:
 *  - a number the service did not give stays null and prints as a dash. It is never 0 and
 *    never guessed;
 *  - objects are updated in place, so a screen holding a post keeps seeing it move;
 *  - a failed read leaves the last good answer standing and is recorded in `live.failed`.
 *
 * What breaks if changed carelessly: replace an object instead of updating it and open
 * pages freeze on stale numbers; default a missing number to 0 and the screens start
 * claiming things about coins that nobody measured.
 */
import { hash } from '@/lib/random'
import type { Account, Call, Holder, MarketTrade, Narrative, Post, PostSource, Token, TradeThesis, ViewsPoint } from '@/types/domain'
import { pic, read, ReadError } from './read'

type W = any

export const ACCOUNTS: Account[] = []
export const POSTS: Post[] = []
export const TOKENS: Token[] = []
export const NARRATIVES: Narrative[] = []
export const CALLS: Call[] = []

export const accountById = new Map<string, Account>()
export const postById = new Map<string, Post>()
export const tokenById = new Map<string, Token>()
export const narrativeById = new Map<string, Narrative>()

/* When each thing happened, in ms: the screens want "minutes ago", which goes stale, so the
   instants are kept here and the minutes recomputed on every refresh (retime). */
const postedAt = new Map<string, number>()
const mintedAt = new Map<string, number>()
const firstSeenAt = new Map<string, number>()
const notifiedAt = new Map<string, number>()

/** A second address for a picture, tried when the first does not answer. */
export const pictureFallback = new Map<string, string>()

export type CallsRecord = { calls: number; twoX: number; tenX: number; best: number | null }

/**
 * A member's wallet as the read service reports it. `sol` is null when the balance could not be
 * read, which is not the same as an empty wallet. A holding's `costSol` is known only for what
 * was bought in Insidor; for anything else it is null and no gain is worked out from it.
 */
export type WalletRead = {
  address: string
  at: number
  sol: number | null
  positions: {
    tokenId: string
    tokens: number
    costSol: number | null
    /** The holding in the coin's own base units, exact, with its decimals: for reading, never for sizing a sell (session/trade.ts reads its own). */
    amount: string
    decimals: number
    /** The gain on what was bought in Insidor, at today's SOL price; null when not bought here or the SOL price is unknown. */
    gainUsd: number | null
  }[]
  /** Everything in the wallet in dollars, as the service added it up; null when it could not. */
  totalUsd: number | null
  /** Holdings the service left out as dust or unpriced. */
  notShown: number
  /** The last read failed; what is held here is the read before it, if any. */
  failed: boolean
}

export const live = {
  /** The app's render tick, mirrored here so a post that arrives can be stamped with it. */
  tick: 0,
  ready: false,
  /** What went wrong on the last refresh, in plain words; null when every read answered. */
  failed: null as string | null,
  loadedAt: 0,
  solUsd: null as number | null,
  /** Post ids in the service's own order. */
  newest: [] as string[],
  trending: [] as string[],
  /** Most viewed today, in the service's order. */
  mostViewed: [] as string[],
  /** Every post that has been on a feed list this session (narrative members are not feed posts). */
  feed: new Set<string>(),
  /** Posts asked for under the newest list as the person scrolled (`loadMore`); they stay listed however old they are. */
  older: new Set<string>(),
  /** Counts every page `loadMore` brings, so a list knows to draw itself again. */
  moreRev: 0,
  /** Narrative ids in the service's own order. */
  narrativeTrending: [] as string[],
  /** The Narratives tab's lists, each in the service's own order (`loadNarratives`). */
  narratives: { new: [] as string[], trending: [] as string[], mostViewed: [] as string[] },
  running: [] as string[],
  callsRecord: null as CallsRecord | null,
  /** The signed-in member's own wallet, as the read service last read it; null signed out or before the first read. */
  walletRead: null as WalletRead | null,
}

const num = (x: W): number | null =>
  typeof x === 'number' && Number.isFinite(x) ? x : x && typeof x.v === 'number' && Number.isFinite(x.v) ? x.v : null
const when = (x: W): number | null => (typeof x === 'number' ? x : x && typeof x.at === 'number' ? x.at : null)
const minutesSince = (ms: number) => Math.max(0, (Date.now() - ms) / 60_000)
const platformOf = (label: W): PostSource => (String(label).toLowerCase() === 'tiktok' ? 'tiktok' : 'x')

function upsertAccount(label: string, source: PostSource, file: W, url: W, name?: W, followers?: W): Account {
  const handle = String(label ?? '').replace(/^@/, '') || 'unknown'
  const id = `${source}:${handle.toLowerCase()}`
  let a = accountById.get(id)
  if (!a) {
    a = { id, name: handle, handle, platform: source, followers: null, hue: hash(id) % 360 }
    accountById.set(id, a)
    ACCOUNTS.push(a)
  }
  if (typeof name === 'string' && name.trim()) a.name = name.trim()
  const f = num(followers)
  if (f !== null) a.followers = f
  const stored = typeof file === 'string' && file ? pic('author-pics', file) : null
  const theirs = typeof url === 'string' && url ? url : null
  const first = theirs ?? stored
  if (first) {
    a.avatar = first
    if (theirs && stored) pictureFallback.set(theirs, stored)
  }
  return a
}

/** Any of the service's coin shapes (on a post, on a narrative, running, searched, called) into one coin. */
export function upsertCoin(w: W): Token | undefined {
  if (!w) return undefined
  const address: string | undefined = w.address ?? (typeof w.coinId === 'string' ? w.coinId.split(':')[1] : undefined)
  if (!address) return undefined
  let t = tokenById.get(address)
  if (!t) {
    t = {
      id: address,
      name: '',
      ticker: '',
      hue: hash(address) % 360,
      ca: address,
      mcap: null,
      price: null,
      change24h: null,
      liquidity: null,
      vol24h: null,
      vol1h: null,
      trades1h: null,
      holders: null,
      ageMin: null,
      theses: [],
    }
    tokenById.set(address, t)
    TOKENS.push(t)
  }
  if (typeof w.ticker === 'string' && w.ticker) t.ticker = w.ticker
  if (typeof w.name === 'string' && w.name) t.name = w.name
  if (!t.name) t.name = t.ticker
  const stored = pic('coin-logos', address)
  if (typeof w.imageUrl === 'string' && w.imageUrl) {
    t.logo = w.imageUrl
    pictureFallback.set(w.imageUrl, stored)
  } else if (!t.logo) {
    t.logo = stored
  }
  const put = <K extends 'mcap' | 'price' | 'change24h' | 'liquidity' | 'vol24h' | 'vol1h' | 'trades1h' | 'holders'>(k: K, v: number | null) => {
    if (v !== null) t![k] = v
  }
  put('mcap', num(w.marketCapUsd))
  put('price', num(w.priceUsd))
  put('change24h', num(w.priceChange24h ?? w.changePct24h ?? w.change24hPct))
  put('liquidity', num(w.liquidityUsd))
  put('vol24h', num(w.volume24hUsd))
  put('vol1h', num(w.volume1hUsd))
  put('trades1h', num(w.trades1h))
  put('holders', num(w.holders))
  if (typeof w.venueLabel === 'string') t.venue = w.venueLabel
  const minted = when(w.mintedAt ?? w.launchedAt)
  if (minted !== null) {
    mintedAt.set(address, minted)
    t.ageMin = minutesSince(minted)
  }
  return t
}

function pointsOf(list: W): ViewsPoint[] {
  if (!Array.isArray(list)) return []
  return list.filter((p) => p && typeof p.atMs === 'number').map((p) => ({ t: p.atMs, v: typeof p.value === 'number' ? p.value : null }))
}

function mediaOf(w: W): Post['media'] {
  const stored = typeof w.thumbFile === 'string' && w.thumbFile ? pic('post-pics', w.thumbFile) : null
  const theirs = typeof w.thumbUrl === 'string' && w.thumbUrl ? w.thumbUrl : null
  const src = theirs ?? stored
  if (!src) return undefined
  if (theirs && stored) pictureFallback.set(theirs, stored)
  const sz = w.thumbSize
  const size = sz && num(sz.width) !== null && num(sz.height) !== null && sz.width > 0 && sz.height > 0 ? { width: sz.width as number, height: sz.height as number } : undefined
  return { kind: w.thumbIsVideo ? 'video' : 'image', src, ...(size ? { size } : {}) }
}

/** A post in any of the service's shapes (feed card, narrative row, narrative member). */
export function upsertPost(w: W, into?: { narrativeId?: string; fresh?: boolean }): Post | undefined {
  if (!w || typeof w.id !== 'string') return undefined
  const source = platformOf(w.sourceLabel ?? (w.id.startsWith('tiktok:') ? 'tiktok' : 'x'))
  const account = upsertAccount(w.authorLabel, source, w.authorPictureFile, w.authorPictureUrl, w.authorName)
  let p = postById.get(w.id)
  if (!p) {
    p = {
      id: w.id,
      accountId: account.id,
      text: '',
      postedMin: 0,
      views: 0,
      coinState: 'unknown',
      points: [],
      similar: [],
    }
    postById.set(w.id, p)
    POSTS.push(p)
    if (into?.fresh) p.arrivesAt = live.tick
  }
  p.accountId = account.id
  if (typeof w.excerpt === 'string') {
    /* The read service's English, shown in place of the words as written (features/posts/PostText.tsx). */
    const tr = w.translation
    if (tr && typeof tr.text === 'string' && tr.text.trim() !== '') {
      p.text = tr.text
      p.original = w.excerpt
      p.translatedFrom = typeof tr.from === 'string' && tr.from !== '' ? tr.from : null
    } else {
      p.text = w.excerpt
      delete p.original
      delete p.translatedFrom
    }
  }
  const posted = when(w.postedAt)
  if (posted !== null) {
    postedAt.set(p.id, posted)
    p.postedMin = minutesSince(posted)
  }
  const views = num(w.reach) ?? num(w.views)
  if (views !== null) p.views = views
  const media = mediaOf(w)
  if (media) p.media = media
  if (typeof w.permalink === 'string') p.permalink = w.permalink
  if (typeof w.video?.playUrl === 'string') p.video = w.video.playUrl
  const series = pointsOf(w.sheet?.views).filter((x) => x.v !== null)
  const spark = pointsOf(w.spark?.points)
  if (series.length > p.points.length) p.points = series
  else if (spark.length && p.points.length <= spark.length) p.points = spark
  const story = w.storyId ?? w.inStory?.storyId ?? into?.narrativeId
  if (typeof story === 'string') p.narrativeId = story
  const kind = w.coins?.kind
  if (kind === 'matched' || kind === 'one') {
    const coin = upsertCoin(w.coins.coin)
    if (coin) {
      p.tokenId = coin.id
      p.coinState = 'matched'
      if (!coin.postId) coin.postId = p.id
    }
  } else if (kind === 'none' || kind === 'unsure' || kind === 'pending') {
    p.coinState = kind
    p.tokenId = undefined
  }
  /* The feed counts the coins claiming an unsure post; the coins themselves come with the post's sheet (ensurePost). */
  if (kind === 'unsure' && typeof w.coins?.claimCount === 'number' && w.coins.claimCount > 0) {
    p.claimCount = w.coins.claimCount
    p.claimMore = w.coins.more === true
  } else if (kind !== undefined) {
    delete p.claimCount
    delete p.claimMore
  }
  return p
}

function upsertNarrative(w: W): Narrative | undefined {
  if (!w || typeof w.id !== 'string') return undefined
  let n = narrativeById.get(w.id)
  if (!n) {
    n = {
      id: w.id,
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
    narrativeById.set(w.id, n)
    NARRATIVES.push(n)
  }
  if (typeof w.title === 'string') n.title = w.title
  if (Array.isArray(w.summary)) {
    n.summary = w.summary.join(' ')
    const m = /from ([\d,]+) accounts?/.exec(n.summary)
    if (m) n.accountCount = Number(m[1].replace(/,/g, ''))
  }
  const seen = when(w.firstSeenAt) ?? when(w.foundAt)
  if (seen !== null) {
    firstSeenAt.set(n.id, seen)
    n.firstSeenMin = minutesSince(seen)
  }
  if (typeof w.postCount === 'number') n.postCount = w.postCount
  const put = <K extends 'views' | 'viewsGained1h' | 'viewsGained24h'>(k: K, v: number | null) => {
    if (v !== null) n![k] = v
  }
  put('views', num(w.viewsTotal) ?? num(w.reach))
  put('viewsGained1h', num(w.viewsGained1h))
  put('viewsGained24h', num(w.viewsGainedDay))
  const stored = typeof w.thumbFile === 'string' && w.thumbFile ? pic('post-pics', w.thumbFile) : null
  const theirs = typeof w.thumbUrl === 'string' && w.thumbUrl ? w.thumbUrl : null
  if (theirs ?? stored) n.thumb = (theirs ?? stored)!
  if (theirs && stored) pictureFallback.set(theirs, stored)
  const all = w.viewsTotalsAll
  if (all && Array.isArray(all.values) && typeof all.fromMs === 'number' && typeof all.stepMs === 'number') {
    n.points = all.values.map((v: W, i: number) => ({ t: all.fromMs + i * all.stepMs, v: typeof v === 'number' ? v : null }))
  } else if (n.points.length === 0) {
    n.points = pointsOf(w.spark?.points)
  }
  const bySource = w.viewsPerMinute?.nowBySource
  if (bySource && typeof bySource === 'object') {
    for (const k of Object.keys(bySource)) {
      const s = platformOf(k)
      if (!n.sources.includes(s)) n.sources.push(s)
    }
  }
  if (w.coins?.kind === 'one') {
    const coin = upsertCoin(w.coins.coin)
    if (coin) addStoryCoin(n, coin)
  }
  for (const row of Array.isArray(w.rowPosts) ? w.rowPosts : []) {
    const p = upsertPost(row, { narrativeId: n.id })
    if (p) addMember(n, p)
  }
  return n
}

function addMember(n: Narrative, p: Post) {
  if (!n.postIds.includes(p.id)) n.postIds.push(p.id)
  const source = accountById.get(p.accountId)?.platform
  if (source && !n.sources.includes(source)) n.sources.push(source)
}

function addStoryCoin(n: Narrative, coin: Token) {
  if (!n.coinIds.includes(coin.id)) n.coinIds.push(coin.id)
  if (!coin.narrativeId) coin.narrativeId = n.id
}

function retime() {
  for (const p of POSTS) {
    const t = postedAt.get(p.id)
    if (t !== undefined) p.postedMin = minutesSince(t)
  }
  for (const t of TOKENS) {
    const m = mintedAt.get(t.id)
    if (m !== undefined) t.ageMin = minutesSince(m)
  }
  for (const n of NARRATIVES) {
    const s = firstSeenAt.get(n.id)
    if (s !== undefined) n.firstSeenMin = minutesSince(s)
  }
  for (const c of CALLS) {
    const s = notifiedAt.get(c.id)
    if (s !== undefined) c.discoveredMin = minutesSince(s)
  }
}

/* ------------------------------------------------------------------ the lists */

/* ------------------------------------------------------- endless scroll */

/*
 * THE LISTS DO NOT END AT THE FIRST PAGE. When a person reaches the bottom, the next page is
 * asked for from the read service, the phone's way: the newest list continues with
 * GET /rising/fyp/older (first `?after=<the last post shown>`, then `?before=<its cursor>`), and
 * the two sorted lists with `&cursor=<next>`. The pages brought this way are kept here, apart
 * from the first page, because the first page is replaced on every refresh and would otherwise
 * take the person's place in the list away every twenty seconds.
 *
 * ★ A LIST ENDS ONLY WHEN THE SERVICE SAYS SO (`next` null, or a 404 for a feed with no scroll).
 *   A read that failed is not the end: it is tried again the next time the bottom is reached.
 */
export type MoreKind = 'feed' | 'trending' | 'mostViewed'
type More = { ids: string[]; cursor: string | null; started: boolean; ended: boolean; loading: boolean; lastAt: number }
const blankMore = (): More => ({ ids: [], cursor: null, started: false, ended: false, loading: false, lastAt: 0 })
const more: Record<MoreKind, More> = { feed: blankMore(), trending: blankMore(), mostViewed: blankMore() }
/** The least time between two pages of one list, so a bottom that stays in view cannot ask in a burst. */
const MORE_GAP_MS = 700
/** How long after a failed page before it is asked for again. */
const MORE_RETRY_MS = 8000
const SORTED: Record<Exclude<MoreKind, 'feed'>, string> = { trending: 'by=trending&window=now', mostViewed: 'by=most_viewed&window=today' }

export const moreEnded = (kind: MoreKind): boolean => more[kind].ended
export const moreLoading = (kind: MoreKind): boolean => more[kind].loading

/** Bring the next page of a list. Does nothing while one is on its way or once the service said the list is over. */
export async function loadMore(kind: MoreKind): Promise<void> {
  const m = more[kind]
  if (m.loading || m.ended) return
  /* A sorted list's first `next` comes with its first page; until that has been read there is nothing to continue from. */
  if (kind !== 'feed' && !m.started) return
  if (kind !== 'feed' && m.cursor === null) {
    m.ended = true
    return
  }
  m.loading = true
  let failedAt: number | null = null
  try {
    const wait = MORE_GAP_MS - (Date.now() - m.lastAt)
    if (wait > 0) await new Promise((r) => setTimeout(r, wait))
    let page: W
    if (kind === 'feed') {
      const last = live.newest[live.newest.length - 1]
      if (m.cursor === null && last === undefined) return
      const query = m.cursor !== null ? `before=${encodeURIComponent(m.cursor)}` : `after=${encodeURIComponent(last!)}`
      page = await read(`/rising/fyp/older?${query}`)
    } else {
      page = await read(`/rising/fyp/sorted?${SORTED[kind]}&cursor=${encodeURIComponent(m.cursor!)}`)
    }
    const got = (Array.isArray(page?.posts) ? page.posts.map((w: W) => upsertPost(w)?.id).filter(Boolean) : []) as string[]
    for (const id of got) {
      live.feed.add(id)
      if (kind === 'feed') live.older.add(id)
    }
    m.ids = [...new Set([...m.ids, ...got])]
    const next = page?.next
    m.cursor = typeof next === 'string' ? next : typeof next === 'number' ? String(next) : null
    m.started = true
    if (m.cursor === null) m.ended = true
    if (kind === 'trending') live.trending = [...new Set([...live.trending, ...got])]
    if (kind === 'mostViewed') live.mostViewed = [...new Set([...live.mostViewed, ...got])]
  } catch (e) {
    /* No scroll for this feed (the phone's rule): the list ends at its first page. Anything else is tried again later. */
    if (e instanceof ReadError && e.status === 404) m.ended = true
    /* A failed read is asked again, but not at once: an outage must not become a request every second. */
    else failedAt = Date.now()
  } finally {
    m.lastAt = failedAt !== null ? failedAt + MORE_RETRY_MS - MORE_GAP_MS : Date.now()
    m.loading = false
    live.moreRev++
  }
}

async function loadPosts(fresh: boolean) {
  const [feed, now, today] = await Promise.all([
    read('/rising/fyp'),
    read('/rising/fyp/sorted?by=trending&window=now').catch(() => null),
    read('/rising/fyp/sorted?by=most_viewed&window=today').catch(() => null),
  ])
  const ids = (list: W) => (Array.isArray(list) ? list.map((w: W) => upsertPost(w, { fresh })?.id).filter(Boolean) : []) as string[]
  live.newest = ids(feed?.posts)
  /* Each sorted list is its first page, then whatever pages the person has scrolled to (`loadMore`). */
  const sorted = (kind: 'trending' | 'mostViewed', first: W): string[] => {
    const m = more[kind]
    if (first !== null && !m.started) {
      const next = first?.next
      m.cursor = typeof next === 'string' ? next : typeof next === 'number' ? String(next) : null
      m.started = true
    }
    return [...new Set([...ids(first?.posts), ...m.ids])]
  }
  live.trending = sorted('trending', now)
  live.mostViewed = sorted('mostViewed', today)
  for (const id of live.newest) live.feed.add(id)
  for (const id of live.trending) live.feed.add(id)
  for (const id of live.mostViewed) live.feed.add(id)
}

/*
 * THE NARRATIVES TAB'S THREE LISTS: New, Trending and Most viewed, in that order, as the post feed
 * (the owner, 2026-12-08). Each is the read service's own order (services/read narrative-sorts.ts,
 * GET /narratives/default/all?sort=new|trending|today), 20 at a time with `next` the offset of the
 * next page; Most viewed is views gained today, the same window as the posts' Most viewed. The first
 * page of each is read again on every refresh; the pages a person scrolled to (`loadMoreNarratives`)
 * are kept apart so a refresh does not take their place in the list away.
 */
export type NarrativeList = 'new' | 'trending' | 'mostViewed'
const NARRATIVE_SORT: Record<NarrativeList, string> = { new: 'new', trending: 'trending', mostViewed: 'today' }
type NarrativeMore = { ids: string[]; next: number | null; loading: boolean; lastAt: number }
const narrativeMore: Record<NarrativeList, NarrativeMore> = {
  new: { ids: [], next: null, loading: false, lastAt: 0 },
  trending: { ids: [], next: null, loading: false, lastAt: 0 },
  mostViewed: { ids: [], next: null, loading: false, lastAt: 0 },
}
const nextOffset = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null)
const storyIds = (page: W): string[] => (Array.isArray(page?.stories) ? page.stories.map((w: W) => upsertNarrative(w)?.id).filter(Boolean) : []) as string[]

async function loadNarratives() {
  const kinds: NarrativeList[] = ['new', 'trending', 'mostViewed']
  const pages = await Promise.all(kinds.map((k) => read(`/narratives/default/all?sort=${NARRATIVE_SORT[k]}&offset=0`).catch(() => null)))
  kinds.forEach((k, i) => {
    const page = pages[i]
    if (page === null) return
    const m = narrativeMore[k]
    /* Until the person scrolls, the list continues from this page's `next`. */
    if (m.ids.length === 0) m.next = nextOffset(page?.next)
    live.narratives[k] = [...new Set([...storyIds(page), ...m.ids])]
  })
  live.narrativeTrending = live.narratives.trending
}

export const narrativesEnded = (k: NarrativeList): boolean => narrativeMore[k].next === null
export const narrativesLoading = (k: NarrativeList): boolean => narrativeMore[k].loading

/** The next page of one narrative list. Nothing while one is on its way or once the service said it is over. */
export async function loadMoreNarratives(k: NarrativeList): Promise<void> {
  const m = narrativeMore[k]
  if (m.loading || m.next === null) return
  m.loading = true
  try {
    const wait = MORE_GAP_MS - (Date.now() - m.lastAt)
    if (wait > 0) await new Promise((r) => setTimeout(r, wait))
    const page = await read(`/narratives/default/all?sort=${NARRATIVE_SORT[k]}&offset=${m.next}`)
    m.ids = [...new Set([...m.ids, ...storyIds(page)])]
    m.next = nextOffset(page?.next)
    live.narratives[k] = [...new Set([...live.narratives[k], ...m.ids])]
    if (k === 'trending') live.narrativeTrending = live.narratives.trending
  } catch {
    /* Not the end: asked again the next time the bottom is reached, after a pause. */
    m.lastAt = Date.now() + MORE_RETRY_MS - MORE_GAP_MS
    m.loading = false
    live.moreRev++
    return
  }
  m.lastAt = Date.now()
  m.loading = false
  live.moreRev++
}

async function loadRunning() {
  const r = await read('/running/coins')
  live.running = (Array.isArray(r?.coins) ? r.coins : []).map((w: W) => upsertCoin(w)?.id).filter(Boolean)
}

async function loadCalls() {
  const r = await read('/calls/week')
  const rec = r?.record
  if (rec) live.callsRecord = { calls: rec.calls ?? 0, twoX: rec.twoX ?? 0, tenX: rec.tenX ?? 0, best: num(rec.best) }
  const seen = new Set<string>()
  for (const w of Array.isArray(r?.rows) ? r.rows : []) {
    const coin = upsertCoin({ address: w.address, ticker: w.ticker, imageUrl: w.imageUrl, mintedAt: w.mintedAt })
    if (!coin || typeof w.notifiedAt !== 'number') continue
    const id = `${w.address}:${w.notifiedAt}`
    seen.add(id)
    const found = typeof w.foundAt === 'number' ? w.foundAt : null
    const minted = typeof w.mintedAt === 'number' ? w.mintedAt : null
    const before = found !== null && minted !== null && found < minted
    const call: Call = {
      id,
      tokenId: coin.id,
      discoveredMin: minutesSince(w.notifiedAt),
      catch: before ? 'pre' : 'after',
      leadMin: found !== null && minted !== null ? Math.abs(minted - found) / 60_000 : undefined,
      entryMcap: num(w.startUsd),
      athMcap: num(w.peakUsd),
      multiple: num(w.multiple),
    }
    notifiedAt.set(id, w.notifiedAt)
    const at = CALLS.findIndex((c) => c.id === id)
    if (at >= 0) Object.assign(CALLS[at], call)
    else CALLS.push(call)
  }
  for (let i = CALLS.length - 1; i >= 0; i--) if (!seen.has(CALLS[i].id)) CALLS.splice(i, 1)
}

const SOL = 'So11111111111111111111111111111111111111112'
async function loadSol() {
  const m = await read(`/coin/solana:${SOL}/market?tf=1m`)
  const last = Array.isArray(m?.candles) ? m.candles[m.candles.length - 1] : null
  if (last && typeof last.c === 'number' && last.c > 0) live.solUsd = last.c
}

async function settle(jobs: Record<string, Promise<unknown>>) {
  const names = Object.keys(jobs)
  const results = await Promise.allSettled(Object.values(jobs))
  const bad = names.filter((_, i) => results[i].status === 'rejected')
  live.failed = bad.length ? `Could not read: ${bad.join(', ')}` : null
  live.loadedAt = Date.now()
  retime()
}

/** What the address bar is pointing at, read before the first render so a shared link opens on its page. */
async function loadLanding(pathname: string) {
  const [kind, raw] = pathname.split('/').filter(Boolean)
  if (!raw) return
  const id = decodeURIComponent(raw)
  if (kind === 'post') await ensurePost(id)
  else if (kind === 'coin') await ensureCoin(id)
  else if (kind === 'narratives') await ensureNarrative(id)
}

export async function hydrate(pathname: string) {
  await settle({
    posts: loadPosts(false),
    narratives: loadNarratives(),
    'running coins': loadRunning(),
    calls: loadCalls(),
    'SOL price': loadSol(),
    page: loadLanding(pathname),
  })
  live.ready = true
}

/* ------------------------------------------------------- the signed-in wallet */

let walletAddress: string | null = null
/*
 * Just after this browser sent a trade or a send, the wallet is asked for past the read service's
 * kept answer (`fresh=1`) and read again at 2, 6, 15 and 35 seconds: the phone's own times
 * (mobile/src/shared/money-moves.ts). Without it a balance sits unchanged for up to a minute
 * after a buy, which reads as a buy that did not happen.
 */
const RE_READ_MS = [2_000, 6_000, 15_000, 35_000] as const
const FRESH_FOR_MS = 40_000
let freshUntil = 0

/** Money just moved from this browser: read the wallet again, fresh, over the next half minute. */
export function rereadWalletAfterMove() {
  if (walletAddress === null) return
  freshUntil = Date.now() + FRESH_FOR_MS
  for (const ms of RE_READ_MS) setTimeout(() => void loadWallet(), ms)
}

async function loadWallet() {
  const address = walletAddress
  if (address === null) return
  try {
    const w = await read(`/wallet/${encodeURIComponent(address)}?range=24h${Date.now() < freshUntil ? '&fresh=1' : ''}`)
    if (walletAddress !== address) return
    if (w?.kind !== 'read') throw new Error('unavailable')
    const positions: WalletRead['positions'] = []
    for (const h of Array.isArray(w.holdings) ? w.holdings : []) {
      /* Wrapped SOL is SOL; it is not a coin position. */
      if (!h || typeof h.address !== 'string' || h.address === SOL) continue
      const coin = upsertCoin({ address: h.address, ticker: h.ticker, name: h.name, imageUrl: h.imageUrl, priceUsd: h.priceUsd?.v, priceChange24h: h.change?.v })
      const amount = Number(h.amount)
      if (!coin || !Number.isFinite(amount) || typeof h.decimals !== 'number') continue
      const known = h.profit?.kind === 'known'
      positions.push({
        tokenId: coin.id,
        tokens: amount / 10 ** h.decimals,
        costSol: known && typeof h.profit.costSol === 'number' ? h.profit.costSol : null,
        amount: String(h.amount),
        decimals: h.decimals,
        gainUsd: known ? num(h.profit.usd) : null,
      })
    }
    live.walletRead = { address, at: Date.now(), sol: num(w.solBalance?.v), positions, totalUsd: num(w.totalUsd), notShown: num(w.notShown) ?? 0, failed: false }
  } catch {
    if (walletAddress !== address) return
    live.walletRead = live.walletRead?.address === address ? { ...live.walletRead, failed: true } : { address, at: Date.now(), sol: null, positions: [], totalUsd: null, notShown: 0, failed: true }
  }
}

/** Whose wallet to keep read: the signed-in member's address, or null when nobody is signed in. */
export function watchWallet(address: string | null) {
  if (address === walletAddress) return
  walletAddress = address
  live.walletRead = null
  if (address !== null) void loadWallet()
}

let rounds = 0
export async function refresh() {
  if (typeof document !== 'undefined' && document.hidden) return
  rounds++
  const jobs: Record<string, Promise<unknown>> = { posts: loadPosts(true), 'running coins': loadRunning() }
  if (rounds % 3 === 0) {
    void loadWallet()
    jobs.narratives = loadNarratives()
    jobs.calls = loadCalls()
    jobs['SOL price'] = loadSol()
  }
  await settle(jobs)
}

/* ------------------------------------------------------- one page's own detail */

const asked = new Map<string, number>()
/** True when `key` has not been asked for within `everyMs`; marks it asked. */
function due(key: string, everyMs: number): boolean {
  const last = asked.get(key)
  if (last !== undefined && Date.now() - last < everyMs) return false
  asked.set(key, Date.now())
  return true
}
const quiet = (p: Promise<unknown>) => void p.catch(() => {})

export function ensurePost(id: string): Promise<void> {
  if (!due(`post:${id}`, 30_000)) return Promise.resolve()
  return read(`/post/${encodeURIComponent(id)}/sheet`).then((r) => {
    const p = upsertPost(r?.post)
    if (!p) return
    const a = accountById.get(p.accountId)
    if (a && r.author) upsertAccount(`@${a.handle}`, a.platform, r.author.pictureFile, r.author.pictureUrl, r.author.name, r.author.followers)
    if (typeof r.story?.storyId === 'string') p.narrativeId = r.story.storyId
    const found = when(r.foundAt)
    const minted = p.tokenId ? mintedAt.get(p.tokenId) : undefined
    if (found !== null && minted !== undefined) {
      p.catch = found < minted ? 'pre' : 'after'
      p.leadMin = Math.abs(minted - found) / 60_000
    }
    /* The coins that use this post's name, besides the one matched to it: "See N coins" (the phone's post sheet list). */
    const listed = (Array.isArray(r.coins) ? r.coins : []).map((c: W) => upsertCoin(c)?.id).filter(Boolean) as string[]
    p.similar = listed.filter((id) => id !== p.tokenId)
  })
}

export function ensureNarrative(id: string): Promise<void> {
  if (!due(`story:${id}`, 60_000)) return Promise.resolve()
  const sheet = read(`/story/${encodeURIComponent(id)}/sheet`).then((r) => {
    const n = narrativeById.get(id) ?? upsertNarrative({ id })
    if (!n) return
    for (const m of Array.isArray(r?.members) ? r.members : []) {
      const p = upsertPost({ ...m.post, authorPictureUrl: m.authorPictureUrl, authorPictureFile: m.authorPictureFile }, { narrativeId: id })
      if (p) addMember(n, p)
    }
    for (const c of Array.isArray(r?.coins) ? r.coins : []) {
      const coin = upsertCoin(c)
      if (coin) addStoryCoin(n, coin)
    }
  })
  /* The narrative's own page: its title and counts when it was not on a list, and the whole views line. */
  const page = read(`/story/${encodeURIComponent(id)}`).then((w) => {
    upsertNarrative({ ...w, rowPosts: undefined })
  })
  return Promise.allSettled([sheet, page]).then(() => undefined)
}

export type CoinDetail = {
  holders: Holder[] | null
  /** Why there is no holder list, in the service's word, when there is none. */
  holdersWhy: string | null
  supply: number | null
  links: { kind: string; url: string; label: string }[]
  notifiedMcap: number | null
}
const coinDetail = new Map<string, CoinDetail>()
export const getCoinDetail = (id: string): CoinDetail | undefined => coinDetail.get(id)

export function ensureCoin(id: string): Promise<void> {
  if (!due(`coin:${id}`, 15_000)) return Promise.resolve()
  const key = `/coin/solana:${encodeURIComponent(id)}`
  const d: CoinDetail = coinDetail.get(id) ?? { holders: null, holdersWhy: null, supply: null, links: [], notifiedMcap: null }
  coinDetail.set(id, d)
  const base = tokenById.has(id) && tokenById.get(id)!.ticker ? Promise.resolve() : read(key).then((w) => void upsertCoin(w))
  const about = read(`${key}/about`).then((w) => {
    const t = upsertCoin({ address: id, ...w, launchedAt: w.launchedAt })
    if (!t) return
    d.links = Array.isArray(w.links) ? w.links.filter((l: W) => l && typeof l.url === 'string') : []
    d.notifiedMcap = num(w.notified?.marketCapUsd)
    if (typeof w.storyId === 'string' && !t.narrativeId) t.narrativeId = w.storyId
  })
  const holders = read(`${key}/holders`).then((w) => {
    const t = tokenById.get(id)
    if (w?.kind !== 'read') {
      d.holdersWhy = typeof w?.why === 'string' ? w.why : 'not read yet'
      return
    }
    d.holdersWhy = null
    d.supply = num(w.supply)
    d.holders = (Array.isArray(w.top) ? w.top : []).map((h: W) => {
      const share = num(h.share)
      return { address: String(h.wallet), pct: share === null ? null : share * 100, label: h.name ?? h.label ?? (h.kind === 'dev' ? 'Creator' : undefined) }
    })
    if (t) {
      const share = (x: W) => {
        const v = num(x)
        return v === null ? null : v * 100
      }
      t.safety = { top10: share(w.top10), devHolding: share(w.dev), snipers: share(w.snipers?.v?.holds) }
      const count = num(w.holderCount)
      if (count !== null) t.holders = count
    }
  })
  const theses = read(`${key}/theses`).then((w) => {
    const t = tokenById.get(id)
    if (!t || !Array.isArray(w?.theses)) return
    t.theses = w.theses.map(thesisOf).filter(Boolean) as TradeThesis[]
  })
  return Promise.allSettled([base, about, holders, theses]).then(() => undefined)
}

function thesisOf(w: W): TradeThesis | null {
  if (!w || typeof w.text !== 'string') return null
  const at = when(w.at ?? w.postedAt)
  return {
    id: String(w.id ?? w.text.slice(0, 24)),
    trader: String(w.handle ?? w.author ?? w.trader ?? 'member'),
    hue: hash(String(w.handle ?? w.id ?? w.text)) % 360,
    entryMcap: num(w.entryMarketCapUsd ?? w.marketCapUsd) ?? 0,
    text: w.text,
    postedMin: at === null ? 0 : minutesSince(at),
    side: w.side === 'exit' ? 'exit' : 'long',
  }
}

export type MarketTf = '1m' | '5m' | '15m' | '1h' | '4h' | '1D'
export type Market = {
  /** Candles in USD per coin, oldest first; t in ms. */
  candles: { t: number; o: number; h: number; l: number; c: number }[]
  trades: MarketTrade[]
  /** Why there is nothing to draw, when there is nothing. */
  why: string | null
  at: number
}
const markets = new Map<string, Market>()

/** The coin's candles and last trades for a timeframe, as last read; asks again when they are 10 s old. */
export function getMarket(id: string, tf: MarketTf): Market | undefined {
  const key = `${id}|${tf}`
  if (due(`market:${key}`, 10_000)) {
    quiet(
      read(`/coin/solana:${encodeURIComponent(id)}/market?tf=${tf}`).then((w) => {
        const t = tokenById.get(id)
        const candles = (Array.isArray(w?.candles) ? w.candles : []).filter((c: W) => c && typeof c.t === 'number' && typeof c.c === 'number')
        const last = candles.length ? candles[candles.length - 1].c : null
        if (t && last) t.price = last
        /* Price to market cap: the cap the service reports over the price it reports. */
        const perCoin = t?.mcap != null && last ? t.mcap / last : null
        const now = Date.now()
        const trades: MarketTrade[] = (Array.isArray(w?.trades) ? w.trades : []).slice(0, 40).map((x: W, i: number) => {
          const usd = num(x.usd)
          const p = num(x.priceUsd)
          return {
            id: `${x.tx ?? i}:${i}`,
            side: x.side === 'sell' ? 'sell' : 'buy',
            sol: usd !== null && live.solUsd ? usd / live.solUsd : null,
            tokens: num(x.tokenAmount),
            mcap: p !== null && perCoin !== null ? p * perCoin : null,
            trader: String(x.maker ?? ''),
            secAgo: Math.max(0, Math.round((now - (when(x.at) ?? now)) / 1000)),
          }
        })
        markets.set(key, { candles, trades, why: w?.kind === 'read' ? null : String(w?.why ?? w?.kind ?? 'not read yet'), at: now })
        if (t && typeof w?.pair?.venue?.name === 'string') t.venue = w.pair.venue.name
        const liq = num(w?.pair?.liquidityUsd)
        if (t && liq !== null) t.liquidity = liq
      }),
    )
  }
  return markets.get(key)
}

/* ---------------------------------------------------------------- search */

export type Found = { posts: string[]; coins: string[]; narratives: string[] }
const found = new Map<string, Found>()

/** What the service finds for a term, as last read (asked once per term; lands on a later tick). */
export function getFound(term: string): Found | undefined {
  const q = term.trim()
  if (q.length < 2) return undefined
  if (due(`search:${q.toLowerCase()}`, 60_000)) {
    quiet(
      read(`/search?q=${encodeURIComponent(q)}`).then((r) => {
        const coins = (Array.isArray(r?.coins?.items) ? r.coins.items : []).map((w: W) => upsertCoin(w)?.id).filter(Boolean)
        const narratives = (Array.isArray(r?.narratives?.items) ? r.narratives.items : []).map((w: W) => upsertNarrative(w)?.id).filter(Boolean)
        /* A searched post's id is its address on its own site; the feed's id is site:number. */
        const posts = (Array.isArray(r?.posts?.items) ? r.posts.items : [])
          .map((w: W) => {
            const m = /(?:status|video)\/(\d+)/.exec(String(w.permalink ?? ''))
            const source = platformOf(w.sourceLabel)
            return m ? upsertPost({ ...w, id: `${source}:${m[1]}` })?.id : undefined
          })
          .filter(Boolean)
        found.set(q.toLowerCase(), { posts, coins, narratives })
      }),
    )
  }
  return found.get(q.toLowerCase())
}
