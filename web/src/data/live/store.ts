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
 *  - a failed read leaves the last good answer standing and is recorded in `live.failed`;
 *  - ★ A MARKET CAP IS SHOWN ONLY WHILE IT IS CURRENT (the owner, 2026-12-09: "market cap should be
 *    displayed accurately inside alerts and everywhere on the app"). Each coin's cap carries when it
 *    arrived (`capAt`); one older than `CAP_STALE_MS` turns back into a dash (`expireCaps`), and the
 *    server's own dash (a projection past its freshness bar) clears it rather than being ignored. A
 *    live quote (the coin page, a post's or a narrative's sheet, /coins/caps) is not overwritten by a
 *    projected one for `LIVE_CAP_MS` after it lands, so a page never flips back to an older number.
 *
 * What breaks if changed carelessly: replace an object instead of updating it and open
 * pages freeze on stale numbers; default a missing number to 0 and the screens start
 * claiming things about coins that nobody measured.
 */
import type { CoinAlert } from '@/lib/alerts'
import { hash } from '@/lib/random'
import type { Account, Call, Holder, MarketTrade, Narrative, Post, PostSource, Token, ViewsPoint } from '@/types/domain'
import { hasKept, keptReply } from './kept'
import { pic, read, ReadError, replaying } from './read'
import { liveSolUsd, liveTradesOf, liveVersion, onLiveTrades, type LiveTick } from './live-trades'
import { preloadAll, preloadCoinLogo, preloadFace } from '@/lib/pictures'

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
/** When the coin was minted (ms), as a read said; undefined when none has. */
export const mintedAtOf = (id: string): number | undefined => mintedAt.get(id)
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
  /** CoinGecko priced SOL or a holding shown (services/read holding-prices.ts `by`): the wallet credits it. */
  byMarket?: boolean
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
  /** Views each Most viewed post gained today, by post id: what the list is ordered by (services/read post-sorts.ts). */
  gainedToday: new Map<string, number>(),
  /** The website's desktop columns that are not For You's own order (`loadDesktopColumns`). Empty on a phone. */
  desktop: {
    /** True while the desktop columns are on screen; only then are they read. */
    on: false,
    /** No coin: For You posts with no coin, newest to JOIN For You first. */
    arrivals: [] as string[],
    /** Just matched: newest MATCH first, each with the matched coin and its moment (ms). */
    matches: [] as { id: string; tokenId: string; at: number }[],
    /** The tick each post first came onto either list after the first read, for the "N new" button. */
    arrived: new Map<string, number>(),
  },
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

/* ★ The market freshness bar the read service dashes its own projected coins at (policy
   `market.readingFreshnessMs`, 8 min): a cap this long in the tab is no longer shown as current. */
export const CAP_STALE_MS = 8 * 60_000
/* How long a live quote holds against a projected cap: the read service keeps a quote a minute. */
const LIVE_CAP_MS = 60_000
/* When each coin's cap was read (a live quote's own time) or arrived (a projection's). */
const capAt = new Map<string, number>()
/* Until when each coin's cap is a live quote that a projected cap may not replace. */
const liveCapUntil = new Map<string, number>()
/** The server's dash for a number it will not stand behind (`{ v: null, why }`), as opposed to a field it did not send. */
const dashed = (x: W): boolean => x !== null && typeof x === 'object' && 'v' in x && x.v === null

/* ★ A CAP MADE FROM A TRADE HOLDS AGAINST A QUOTE READ SOON AFTER (the phone's coin-cap.ts rule): the
   quotes (/coins/caps, the coin page's about, a sheet) run up to a minute behind the chain, so for
   this long after the chart's own trade set the cap, a quote may not drag it back to an older one. */
const TRADE_CAP_HOLDS_MS = 20_000
const tradeCapAt = new Map<string, number>()
const tradedRecently = (id: string, now = Date.now()) => now - (tradeCapAt.get(id) ?? 0) < TRADE_CAP_HOLDS_MS

/* ★ WHEN A NUMBER ARRIVED. A read from the network arrived now; an answer drawn from what this
   browser kept from its last open (`hydrateKept`) arrived when it was first read. Every cap stamp
   goes through this, so a kept cap ages from its own time and `expireCaps` dashes it once it is
   older than the bar: a number from yesterday is never shown as the cap now. */
let arrivedAt: number | null = null
const arrival = () => arrivedAt ?? Date.now()

/** Every launchpad coin has exactly this many tokens, on its curve and after it (mobile coin-cap.ts). */
const LAUNCHPAD_SUPPLY = 1_000_000_000
/** Whether "price × a billion" is this coin's cap: the launchpad's mints carry its suffix. */
const launchpadCoin = (address: string) => /pump$/.test(address)

/* ★ THE COIN'S REAL SUPPLY, ONCE A LIVE TRADE HAS SHOWN IT. The live line's cap is chainwatch's, from the
   supply on chain: $TWO's trades read $142.8K at a price that "times a billion" makes $148.9K, because
   tokens were burned. Without this the cap would jump 4% between each live trade and each read. */
const supplySeen = new Map<string, number>()

/** Tokens in circulation: what a live trade's cap over its price showed, else a launchpad coin's billion; null unknown. */
const knownSupply = (address: string): number | null => supplySeen.get(address) ?? (launchpadCoin(address) ? LAUNCHPAD_SUPPLY : null)

/** The coin's cap at a trade's dollar price: the trade's own cap when it carried one, else price times the known supply. */
function capAtTrade(address: string, priceUsd: number, capUsd: number | null = null): number | null {
  if (capUsd !== null && capUsd > 0 && Number.isFinite(capUsd)) {
    if (priceUsd > 0) supplySeen.set(address, capUsd / priceUsd)
    return capUsd
  }
  const supply = knownSupply(address)
  return supply === null ? null : priceUsd * supply
}

/** The cap and price a trade at `atMs` says, when it is the newest this tab has (the chart page's market read, the live line); `byGecko` for CoinGecko's quote or tick. */
function setTradeCap(t: Token, priceUsd: number, capUsd: number | null, atMs: number, byGecko = false) {
  if (!(priceUsd > 0) || !Number.isFinite(priceUsd)) return
  if ((tradePriceAt.get(t.id) ?? 0) > atMs) return
  tradePriceAt.set(t.id, atMs)
  t.price = priceUsd
  const cap = capAtTrade(t.id, priceUsd, capUsd)
  /* No cap from this price: the cap shown, and whose it is, stay as they were. */
  if (cap === null) return
  setLiveCap(t, cap, atMs, true, byGecko)
}
/* The chain time of the trade each coin's price was last set from. */
const tradePriceAt = new Map<string, number>()

/* ★ WHICH COINS' PRICE AND CAP COINGECKO DREW (the Long Tail hackathon, 2026-12-15: CoinGecko is the main source, and
   is credited wherever it drew a number, and only there). Set when a CoinGecko quote or tick sets a coin's cap or price,
   cleared when any other source sets it after. `geckoDrew` asks it for the screens' credit lines. */
const drawnByGecko = new Set<string>()
/** Whether CoinGecko drew this coin's cap and price as shown now. */
export const geckoDrew = (id: string): boolean => drawnByGecko.has(id)
/** Whether CoinGecko drew any of these coins' caps as shown now: the list's credit line. */
export const geckoDrewAny = (ids: Iterable<string>): boolean => {
  for (const id of ids) if (drawnByGecko.has(id)) return true
  return false
}
const markDrawn = (id: string, byGecko: boolean) => {
  if (byGecko) drawnByGecko.add(id)
  else drawnByGecko.delete(id)
}

/** A coin's cap as a live quote read at `atMs` (coin-caps, the coin page, a sheet), or made from a trade (`traded`); `byGecko` when CoinGecko drew it. */
function setLiveCap(t: Token, usd: number | null, atMs: number, traded = false, byGecko = false) {
  const now = arrival()
  if (traded) tradeCapAt.set(t.id, now)
  else if (tradedRecently(t.id, now)) return
  if (usd === null) {
    t.mcap = null
    capAt.delete(t.id)
    drawnByGecko.delete(t.id)
    return
  }
  markDrawn(t.id, byGecko)
  t.mcap = usd
  capAt.set(t.id, Math.min(atMs, now))
  liveCapUntil.set(t.id, now + LIVE_CAP_MS)
}

/** Every cap older than `CAP_STALE_MS` back to a dash. Run each refresh round. */
export function expireCaps(now: number = Date.now()) {
  for (const t of TOKENS) {
    if (t.mcap === null) continue
    const at = capAt.get(t.id)
    if (at === undefined || now - at > CAP_STALE_MS) {
      t.mcap = null
      capAt.delete(t.id)
      drawnByGecko.delete(t.id)
    }
  }
}

/* ★ COINS A SCREEN SHOWS THAT NO LIVE LIST KEEPS FRESH: the watchlist's, the wallet's, the alert rows'.
   Each screen says which (`wantCaps`); every refresh round asks /coins/caps for those whose cap is
   older than a live quote's keep, sixty at a time. */
const wanted = new Map<string, readonly string[]>()
export function wantCaps(screen: string, addresses: readonly string[]) {
  if (addresses.length === 0) wanted.delete(screen)
  else wanted.set(screen, addresses)
}
/** `wantCaps`, then asked at once rather than at the next round: for a list that must draw whole (the coin page's left lists). */
export function wantCapsNow(screen: string, addresses: readonly string[]): Promise<void> {
  wantCaps(screen, addresses)
  return addresses.length === 0 ? Promise.resolve() : loadWantedCaps().catch(() => {})
}
const CAPS_PER_ASK = 60
async function loadWantedCaps() {
  const now = Date.now()
  const due = [...new Set([...wanted.values()].flat())].filter((a) => {
    const at = capAt.get(a)
    return (liveCapUntil.get(a) ?? 0) <= now && (at === undefined || now - at >= LIVE_CAP_MS)
  })
  for (let i = 0; i < due.length; i += CAPS_PER_ASK) {
    const ids = due.slice(i, i + CAPS_PER_ASK)
    const w = await read(`/coins/caps?ids=${ids.map(encodeURIComponent).join(',')}`)
    const caps = w && typeof w.caps === 'object' && w.caps !== null ? w.caps : {}
    for (const id of ids) {
      const t = tokenById.get(id) ?? upsertCoin({ address: id })
      if (!t) continue
      const c = caps[id]
      /* Not priced by the source: a dash, never the old number and never 0. */
      if (c && typeof c.usd === 'number' && Number.isFinite(c.usd) && typeof c.atMs === 'number') setLiveCap(t, c.usd, c.atMs, false, c.by === 'market')
      else setLiveCap(t, null, now)
    }
  }
}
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
export function upsertCoin(w: W, opts: { readonly live?: boolean } = {}): Token | undefined {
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
  /* The cap: a live quote always lands; a projected one only once no live quote holds; the server's
     own dash clears it; a read that did not send it leaves it as it was (and `expireCaps` ages it). */
  const cap = num(w.marketCapUsd)
  /* CoinGecko's cap ages from when CoinGecko read it (services/read coin-about.ts `marketCapAt`), never from its arrival. */
  const capReadAt = w.marketCapBy === 'market' ? num(w.marketCapAt) : null
  if (opts.live === true && (cap !== null || dashed(w.marketCapUsd))) setLiveCap(t, cap, capReadAt === null ? arrival() : Math.min(capReadAt, arrival()), false, w.marketCapBy === 'market')
  else if ((liveCapUntil.get(address) ?? 0) <= arrival()) {
    if (cap !== null) {
      t.mcap = cap
      capAt.set(address, arrival())
      drawnByGecko.delete(address)
    } else if (dashed(w.marketCapUsd)) {
      t.mcap = null
      capAt.delete(address)
    }
  }
  if (!tradedRecently(address)) put('price', num(w.priceUsd))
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
export type MoreKind = 'feed' | 'trending' | 'mostViewed' | 'arrivals' | 'matches'
type More = { ids: string[]; cursor: string | null; started: boolean; ended: boolean; loading: boolean; lastAt: number }
const blankMore = (): More => ({ ids: [], cursor: null, started: false, ended: false, loading: false, lastAt: 0 })
const more: Record<MoreKind, More> = { feed: blankMore(), trending: blankMore(), mostViewed: blankMore(), arrivals: blankMore(), matches: blankMore() }
/** The least time between two pages of one list, so a bottom that stays in view cannot ask in a burst. */
const MORE_GAP_MS = 700
/** How long after a failed page before it is asked for again. */
const MORE_RETRY_MS = 8000
const SORTED: Record<'trending' | 'mostViewed', string> = { trending: 'by=trending&window=now', mostViewed: 'by=most_viewed&window=today' }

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
    if (kind === 'arrivals' || kind === 'matches') {
      page = await read(`/rising/fyp/${kind}?before=${encodeURIComponent(m.cursor!)}`)
      const ids = await takeDesktopPage(kind, page, false)
      m.ids = [...new Set([...m.ids, ...ids])]
      if (kind === 'arrivals') live.desktop.arrivals = [...new Set([...live.desktop.arrivals, ...ids])]
      else void askMatchCaps().catch(() => {})
      const next = page?.next
      m.cursor = typeof next === 'string' ? next : null
      if (m.cursor === null) m.ended = true
      return
    }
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
    if (kind === 'mostViewed') {
      live.mostViewed = [...new Set([...live.mostViewed, ...got])]
      keepGained(page)
    }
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

/** Most viewed's views gained today, from a page of the sorted list. */
function keepGained(page: W) {
  const g = page?.gained
  if (!g || typeof g !== 'object') return
  for (const [id, v] of Object.entries(g)) if (typeof v === 'number' && Number.isFinite(v)) live.gainedToday.set(id, v)
}

/*
 * THE WEBSITE'S DESKTOP COLUMNS No coin AND Just matched (the owner, 2026-12-09: "whichever post enters
 * the feed appears at the top"; "just matched should be coming in as soon as we receive a notification
 * about it or as soon as a coin is matched"). For You's own lists are ordered by when a post went up on
 * its source, and posts join For You a median of five hours after that, so a post that had just come in
 * sat 73rd. These two come from their own reads (services/read desktop-columns.ts): No coin by when each
 * post joined, Just matched by the moment of its match — the first notification about it or its coin's
 * first showing on a card. A pushed post that never joined For You has no card in the reply and its
 * sheet is read; a pushed coin the card no longer names is read too, so the row shows the coin that
 * was pushed.
 *
 * ★ READ ONLY WHILE THE DESKTOP COLUMNS ARE ON SCREEN (`wantDesktopColumns`). The phone's lists, its
 * reads and its order are untouched (the owner, 2026-12-09: "do not make any changes to mobile").
 */
const desktopSeeded = { arrivals: false, matches: false }

async function takeDesktopPage(kind: 'arrivals' | 'matches', page: W, first: boolean): Promise<string[]> {
  for (const w of Array.isArray(page?.posts) ? page.posts : []) upsertPost(w)
  const mark = (id: string) => {
    if (first && desktopSeeded[kind] && !live.desktop.arrived.has(id) && !(kind === 'arrivals' ? live.desktop.arrivals : live.desktop.matches.map((x) => x.id)).includes(id)) live.desktop.arrived.set(id, live.tick)
  }
  if (kind === 'arrivals') {
    const ids = (Array.isArray(page?.posts) ? page.posts : []).map((w: W) => w?.id).filter((id: unknown): id is string => typeof id === 'string')
    ids.forEach(mark)
    return ids
  }
  const got: { id: string; tokenId: string; at: number }[] = []
  const reads: Promise<unknown>[] = []
  for (const x of Array.isArray(page?.matches) ? page.matches : []) {
    if (typeof x?.id !== 'string' || typeof x?.address !== 'string' || typeof x?.at !== 'number') continue
    mark(x.id)
    got.push({ id: x.id, tokenId: x.address, at: x.at })
    if (!postById.has(x.id)) reads.push(ensurePost(x.id).catch(() => {}))
    const t = tokenById.get(x.address)
    if (!t || !t.ticker) reads.push(read(`/coin/solana:${encodeURIComponent(x.address)}`).then((w) => void upsertCoin(w)).catch(() => {}))
  }
  await Promise.all(reads)
  const seen = new Set(got.map((x) => x.id))
  if (first) live.desktop.matches = [...got, ...more.matches.ids.flatMap((id) => (seen.has(id) ? [] : live.desktop.matches.filter((x) => x.id === id)))]
  else live.desktop.matches = [...live.desktop.matches.filter((x) => !seen.has(x.id)), ...got]
  return got.map((x) => x.id)
}

async function loadDesktopColumns() {
  const [arrivals, matches] = await Promise.all([read('/rising/fyp/arrivals'), read('/rising/fyp/matches')])
  const firstArrivals = await takeDesktopPage('arrivals', arrivals, true)
  live.desktop.arrivals = [...new Set([...firstArrivals, ...more.arrivals.ids])]
  await takeDesktopPage('matches', matches, true)
  for (const [kind, page] of [['arrivals', arrivals], ['matches', matches]] as const) {
    const m = more[kind]
    if (!m.started) {
      m.cursor = typeof page?.next === 'string' ? page.next : null
      m.started = true
      if (m.cursor === null) m.ended = true
    }
    desktopSeeded[kind] = true
  }
  live.moreRev++
  await askMatchCaps().catch(() => {})
}

/*
 * ★ A JUST MATCHED ROW ALWAYS HAS ITS CAP (the owner, 2026-12-12: $DOOMSDAY "with no mc, that should never
 * happen"). The column's coin is often one no live list keeps fresh — a pushed coin the card no longer
 * names, a match an hour old — so its cap aged past the bar and stayed a dash. Its coins are asked of
 * /coins/caps like the wallet's and the watchlist's (`wantCaps`), at once after each read of the column
 * and every round after while it is on screen.
 */
async function askMatchCaps() {
  wantCaps('desktop matches', live.desktop.on ? [...new Set(live.desktop.matches.map((m) => m.tokenId))] : [])
  await loadWantedCaps()
}

/** The desktop columns came on screen (true) or left it (false). Coming on reads them at once. */
export function wantDesktopColumns(on: boolean) {
  live.desktop.on = on
  if (on) void loadDesktopColumns().catch(() => {})
  else wantCaps('desktop matches', [])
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
  keepGained(today)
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

/* The month, not the week: the Board's widest tab is a month and its day and week tabs are cut from the
   same list (features/board/BoardView.tsx). The read service keeps each window in memory, so the wider
   one costs it no extra database read. */
async function loadCalls() {
  const r = await read('/calls/month')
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
/*
 * ★ SOL'S PRICE FROM ANY READING THAT HAS ONE (the owner, 2026-12-13: the desktop wallet said her $xQc bag
 * was worth 0 SOL and $0, and the trades showed no SOL). SOL's chart read comes from the market source,
 * which on its free minute answers 429 and leaves SOL's candles unread; a desktop opened then never had a
 * SOL price, so every holding was valued at nothing and no trade could be put in SOL. The chart's close
 * stays first; the live line's price (chainwatch, from the chain) and the wallet read's (the keyless pair
 * source) fill in when it is unread. A price once read is kept until a newer one; it is never set to 0.
 */
function takeSolUsd(v: unknown) {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) live.solUsd = v
}

async function loadSol() {
  const m = await read(`/coin/solana:${SOL}/market?tf=1m`).catch(() => null)
  const last = Array.isArray(m?.candles) ? m.candles[m.candles.length - 1] : null
  if (last && typeof last.c === 'number' && last.c > 0) live.solUsd = last.c
  else if (live.solUsd === null) takeSolUsd(liveSolUsd())
  if (m === null && live.solUsd === null) throw new Error('SOL price unread')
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

/*
 * ★ THE LAST OPEN, DRAWN AT ONCE. The same reads `hydrate` makes, answered from what this browser
 * kept (read.ts `replaying`, kept.ts), so the app opens on the lists it last showed while the real
 * reads go out behind it. True when there was enough to open on (the posts at least).
 *
 * What it must not carry over: a price or cap older than the freshness bar (dashed below, and caps
 * stamped with their own time through `arrival`), the "asked recently" marks (or the real read of
 * an open post would wait out the throttle), and the next-page positions of the lists (a page
 * cursor from an old answer would continue the fresh list from the wrong place).
 */
/* The reads the app opens on (`hydrate`); kept.ts keeps each one's last answer. */
const OPEN_READS = [
  '/rising/fyp',
  '/rising/fyp/arrivals',
  '/rising/fyp/matches',
  '/rising/fyp/sorted?by=trending&window=now',
  '/rising/fyp/sorted?by=most_viewed&window=today',
  '/running/coins',
  '/calls/month',
  `/coin/solana:${SOL}/market?tf=1m`,
  ...Object.values(NARRATIVE_SORT).map((k) => `/narratives/default/all?sort=${k}&offset=0`),
]

export async function hydrateKept(pathname: string): Promise<boolean> {
  if (!hasKept()) return false
  /* Every number drawn is stamped with the oldest of the answers this open draws from: never younger than it is. */
  const [kind, raw] = pathname.split('/').filter(Boolean)
  const page = raw === undefined ? [] : kind === 'post' ? [`/post/${raw}/sheet`] : kind === 'narratives' ? [`/story/${raw}`, `/story/${raw}/sheet`] : kind === 'coin' ? ['', '/about', '/holders'].map((x) => `/coin/solana:${raw}${x}`) : []
  const times = [...OPEN_READS, ...page].map((p) => keptReply(p)?.at).filter((x): x is number => x !== undefined)
  if (times.length === 0) return false
  arrivedAt = Math.min(...times)
  let oldest: number | null = null
  try {
    oldest = await replaying(async () => {
      await Promise.allSettled([loadPosts(false), loadNarratives(), loadRunning(), loadCalls(), loadSol(), loadLanding(pathname), loadDesktopColumns()])
    })
  } finally {
    arrivedAt = null
  }
  asked.clear()
  for (const m of [more.trending, more.mostViewed, more.arrivals, more.matches]) Object.assign(m, blankMore())
  desktopSeeded.arrivals = desktopSeeded.matches = false
  live.desktop.arrived.clear()
  for (const m of Object.values(narrativeMore)) m.next = null
  expireCaps()
  if (oldest !== null && Date.now() - oldest > CAP_STALE_MS) {
    for (const t of TOKENS) Object.assign(t, { price: null, change24h: null, liquidity: null, vol24h: null, vol1h: null, trades1h: null })
  }
  if (live.newest.length === 0 && live.trending.length === 0) return false
  live.loadedAt = Date.now()
  live.ready = true
  retime()
  return true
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
    takeWallet(address, w, Date.now())
  } catch {
    if (walletAddress !== address) return
    live.walletRead = live.walletRead?.address === address ? { ...live.walletRead, failed: true } : { address, at: Date.now(), sol: null, positions: [], totalUsd: null, notShown: 0, failed: true }
  }
}

function takeWallet(address: string, w: W, at: number) {
  if (w?.kind !== 'read') throw new Error('unavailable')
  const positions: WalletRead['positions'] = []
  /* A holding CoinGecko priced (services/read wallet.ts `pricedBy`), or SOL: the wallet's credit line. Old reads say neither. */
  let byMarket = w.solPricedBy === 'market'
  for (const h of Array.isArray(w.holdings) ? w.holdings : []) {
    if (h?.pricedBy === 'market') byMarket = true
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
  live.walletRead = { address, at, sol: num(w.solBalance?.v), positions, totalUsd: num(w.totalUsd), notShown: num(w.notShown) ?? 0, failed: false, byMarket }
  /* The wallet's own SOL price (read wallet.ts `solPriceUsd`), only while the chart read has given none. */
  if (live.solUsd === null) takeSolUsd(num(w.solPriceUsd))
}

/** Whose wallet to keep read: the signed-in member's address, or null when nobody is signed in. */
export function watchWallet(address: string | null) {
  if (address === walletAddress) return
  walletAddress = address
  live.walletRead = null
  if (address === null) return
  /* The wallet as this browser last read it, while it is younger than the market freshness bar (its
     coins carry their value now): drawn at once, then read fresh. An older one waits for the read. */
  const kept = keptReply(`/wallet/${encodeURIComponent(address)}?range=24h`)
  if (kept !== undefined && Date.now() - kept.at < CAP_STALE_MS) {
    arrivedAt = kept.at
    try {
      takeWallet(address, kept.body, kept.at)
    } catch {
      live.walletRead = null
    } finally {
      arrivedAt = null
    }
  }
  void loadWallet()
}

let rounds = 0
export async function refresh() {
  if (typeof document !== 'undefined' && document.hidden) return
  rounds++
  expireCaps()
  const jobs: Record<string, Promise<unknown>> = { posts: loadPosts(true), 'running coins': loadRunning(), 'coin caps': loadWantedCaps() }
  if (live.desktop.on) jobs['desktop columns'] = loadDesktopColumns()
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

/*
 * ★ A READ ALREADY ON ITS WAY IS WAITED FOR, NOT SKIPPED (the owner, 2026-12-12: "everything should be loaded
 * together ... like bang when you go on a page"). A page now waits for all its reads before it draws
 * (lib/prepare.ts), and a read asked a moment earlier (by a hover, by the page before) used to answer
 * "already asked" at once, so the page drew before that read had landed. `once` hands back the read in
 * flight instead; a settled one is asked again only when `due`.
 */
const inFlight = new Map<string, Promise<void>>()
function once(key: string, everyMs: number, make: () => Promise<unknown>): Promise<void> {
  const going = inFlight.get(key)
  if (going !== undefined) return going
  if (!due(key, everyMs)) return Promise.resolve()
  const p = make().then(() => undefined)
  const clear = () => void inFlight.delete(key)
  p.then(clear, clear)
  inFlight.set(key, p)
  return p
}

export function ensurePost(id: string): Promise<void> {
  return once(`post:${id}`, 30_000, () => read(`/post/${encodeURIComponent(id)}/sheet`).then((r) => void takePostSheet(r)))
}

/** A post's sheet (GET /post/:id/sheet) as read, not yet taken into this session (`takePostSheet`). */
export function readPostSheet(id: string): Promise<W> {
  return read(`/post/${encodeURIComponent(id)}/sheet`)
}

/**
 * Takes a post's sheet into this session, whether just read or kept from an earlier open (a profile's catches keep
 * the sheets of their posts so they draw with no read, features/profile/ProfilePortfolio.tsx).
 */
export function takePostSheet(r: W): Post | undefined {
  const p = upsertPost(r?.post)
  if (!p) return undefined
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
  const listed = (Array.isArray(r.coins) ? r.coins : []).map((c: W) => upsertCoin(c, { live: true })?.id).filter(Boolean) as string[]
  p.similar = listed.filter((id) => id !== p.tokenId)
  return p
}

export function ensureNarrative(id: string): Promise<void> {
  return once(`story:${id}`, 60_000, () => readNarrative(id))
}
function readNarrative(id: string): Promise<void> {
  const sheet = read(`/story/${encodeURIComponent(id)}/sheet`).then((r) => {
    const n = narrativeById.get(id) ?? upsertNarrative({ id })
    if (!n) return
    for (const m of Array.isArray(r?.members) ? r.members : []) {
      const p = upsertPost({ ...m.post, authorPictureUrl: m.authorPictureUrl, authorPictureFile: m.authorPictureFile }, { narrativeId: id })
      if (p) addMember(n, p)
    }
    for (const c of Array.isArray(r?.coins) ? r.coins : []) {
      const coin = upsertCoin(c, { live: true })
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
  /** When Insidor first showed this coin (public.coin_notified, ms): the moment the chart's keyhole
      bubble marks and the Board counts a call from. Null for a coin we never showed. */
  notifiedAt: number | null
  /** Every push we sent about this coin that reached a phone, oldest first (services/read coin-about.ts `alerts`, 0228):
      the chart's pins after the keyhole. Empty on a page kept from before the read sent them. */
  alerts: CoinAlert[]
  /** The coin's posts as the about read lists them, each with its latest alert when we pushed it (design C). */
  posts: { postId: string; alerted: { at: number; marketCapUsd: number | null } | null }[]
}
const coinDetail = new Map<string, CoinDetail>()
export const getCoinDetail = (id: string): CoinDetail | undefined => coinDetail.get(id)

export function ensureCoin(id: string): Promise<void> {
  return once(`coin:${id}`, 15_000, () => readCoin(id))
}
function readCoin(id: string): Promise<void> {
  const key = `/coin/solana:${encodeURIComponent(id)}`
  const d: CoinDetail = coinDetail.get(id) ?? { holders: null, holdersWhy: null, supply: null, links: [], notifiedMcap: null, notifiedAt: null, alerts: [], posts: [] }
  coinDetail.set(id, d)
  const base = tokenById.has(id) && tokenById.get(id)!.ticker ? Promise.resolve() : read(key).then((w) => void upsertCoin(w))
  const about = read(`${key}/about`).then((w) => {
    const t = upsertCoin({ address: id, ...w, launchedAt: w.launchedAt }, { live: true })
    if (!t) return
    d.links = Array.isArray(w.links) ? w.links.filter((l: W) => l && typeof l.url === 'string') : []
    /* A linked X or TikTok account's picture (services/read coin-about.ts withLinkFaces), held as that account's, so the
       header's link pop-up shows the face beside the @handle (the owner, 2026-12-12). */
    for (const l of d.links as W[])
      if ((l.kind === 'x' || l.kind === 'tiktok') && typeof l.label === 'string' && l.label.startsWith('@') && (l.authorPictureUrl || l.authorPictureFile))
        upsertAccount(l.label, l.kind, l.authorPictureFile, l.authorPictureUrl)
    d.notifiedMcap = num(w.notified?.marketCapUsd)
    d.notifiedAt = num(w.notified?.at)
    /* ★ EVERY ALERT AND ITS POST (the owner, 2026-12-12, after $Grokia's comeback push). A kept page from before the
       read sent `alerts` has none: undefined is no alerts, never an error. A post the session does not hold yet is
       taken from the read (its poster's face and name with it); one it holds is left as its own sheet said. */
    const alerts = Array.isArray(w.alerts) ? (w.alerts as W[]) : []
    d.alerts = alerts.flatMap((a) => {
      const at = num(a?.at)
      if (at === null) return []
      const postId = typeof a.postId === 'string' ? a.postId : null
      if (a.post && typeof a.post.postId === 'string' && !postById.has(a.post.postId)) upsertPost({ ...a.post, id: a.post.postId })
      /* ★ A REPOST OR A QUOTE (services/read coin-about.ts `carries`): the post it carries, taken in beside it. A repost
         whose original the read does not hold has no id of its own; it is kept under the repost's, never read again. */
      const c = a.post?.carries
      let carries: CoinAlert['carries'] = null
      if ((c?.kind === 'repost' || c?.kind === 'quote') && c.post && postId !== null) {
        const id = typeof c.post.postId === 'string' && c.held === true ? c.post.postId : `${postId}#rt`
        if (!postById.has(id)) upsertPost({ ...c.post, id })
        carries = { kind: c.kind, postId: id }
      }
      return [{ at, marketCapUsd: num(a.marketCapUsd), postId, carries }]
    })
    d.posts = (Array.isArray(w.posts) ? (w.posts as W[]) : []).flatMap((x) => {
      if (typeof x?.postId !== 'string') return []
      if (!postById.has(x.postId)) upsertPost({ ...x, id: x.postId })
      const at = num(x.alerted?.at)
      return [{ postId: x.postId, alerted: at === null ? null : { at, marketCapUsd: num(x.alerted.marketCapUsd) } }]
    })
    if (typeof w.storyId === 'string' && !t.narrativeId) t.narrativeId = w.storyId
    /* ★ THE COIN'S OWN POST, WHEN NO FOR YOU CARD CLAIMED IT (the owner, 2026-12-09: $TWO was pushed on
       @imadvay's address post and its page said "Not linked to any post"). The about read puts first the
       post the coin's launch links, or the maker's address post we pushed it on (services/read
       coin-about.ts LINKED_POST_SQL), marked `linksPost`; a card's own match still wins. */
    const linked = Array.isArray(w.posts) ? w.posts.find((x: W) => x?.evidence?.linksPost === true && typeof x.postId === 'string') : undefined
    /* ★ EXCEPT A SUBJECT'S OWN POST (the owner, 2026-12-12: $Punch's Source should be the zoo's death notice, not a
       stranger's "RIP PUNCH"): marked `subjectPost` by services/read subject-source.ts, it takes the card's place. */
    if (linked && (!t.postId || linked.evidence.subjectPost === true)) {
      t.postId = linked.postId
      void ensurePost(linked.postId).catch(() => {})
    }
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
      /* A named wallet's label comes as { name, kind } (read known-wallets.ts), not words: only text reaches
         the row, or React throws on the object and the whole coin page goes blank (the owner, 2026-12-12, $Punch). */
      const known = h.label && typeof h.label === 'object' ? h.label.name : h.label
      const label = typeof h.name === 'string' && h.name ? h.name : typeof known === 'string' && known ? known : h.kind === 'dev' ? 'Creator' : undefined
      return { address: String(h.wallet), pct: share === null ? null : share * 100, label }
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
  return Promise.allSettled([base, about, holders]).then(() => undefined)
}

export type MarketTf = '1m' | '5m' | '15m' | '1h' | '4h' | '1D'
/** One fill at its dollar price and the dollars it moved (when known), for the 1s view's candles; t in ms. */
export type Fill = { t: number; p: number; u?: number }
export type Market = {
  /** Candles in USD per coin, oldest first; t in ms. The read's, with the live trades since laid over. */
  candles: { t: number; o: number; h: number; l: number; c: number; v?: number }[]
  /** Newest first, ages counted now. */
  trades: MarketTrade[]
  /** Every fill held (the read's and the live ones), oldest first. */
  fills: Fill[]
  /** How many candles the read itself returned: a full read has older history (the All view steps up). */
  readCandles: number
  /** Why there is nothing to draw, when there is nothing. */
  why: string | null
  at: number
  /** Whose data drew the candles and the trades (services/read market.ts `drawnBy`): 'market' or 'both' means the
      market source (CoinGecko's GeckoTerminal) drew some of it and is credited under the chart. Null when the read
      did not say (a read service from before it did): then no credit is claimed either way. */
  drawnBy: { candles: DrawnBy | null; trades: DrawnBy | null }
  /** CoinGecko's streamed price moved the last candle (services/read gecko-stream.ts): the chart's credit says "Live price". */
  streaming: boolean
}
export type DrawnBy = 'ours' | 'market' | 'both'
/** The read's `live` as a tick: a positive price at a time, else none. A cap CoinGecko did not send stays null, never 0. */
const liveTickOf = (x: W): StreamedPrice | null =>
  x && typeof x.priceUsd === 'number' && x.priceUsd > 0 && Number.isFinite(x.priceUsd) && typeof x.at === 'number' ? { p: x.priceUsd, c: num(x.capUsd), at: x.at } : null
const drawnByOf = (x: W): DrawnBy | null => (x === 'ours' || x === 'market' || x === 'both' ? x : null)
/** One trade as the read gave it, or as the live line laid it on. */
type HeldTrade = { tx: string | null; side: 'buy' | 'sell'; usd: number | null; tokens: number | null; priceUsd: number | null; capUsd: number | null; at: number | null; maker: string }
/** CoinGecko's latest streamed price for a coin our recording does not trade live (services/read gecko-stream.ts); p in USD, at in ms, CoinGecko's own time. */
type StreamedPrice = { p: number; c: number | null; at: number }
type MarketRead = { candles: Market['candles']; trades: HeldTrade[]; why: string | null; at: number; short: boolean; drawnBy: Market['drawnBy']; tick: StreamedPrice | null }
const marketReads = new Map<string, MarketRead>()
const marketBuilt = new Map<string, { read: MarketRead; live: number; built: Omit<Market, 'trades'> & { held: HeldTrade[] } }>()

/* ★ THE PHONE'S CADENCE (mobile TokenView.tsx): an open chart reads its market every 4 s (the read
   service keeps a read about 12 s, so faster shows nothing new), and every 1.5 s while the last read
   came back without its candles or trades, so a refused read is tried again at once. Between reads the
   live line (live-trades.ts) moves the last candle, the trades and the cap with every fill. */
const MARKET_READ_MS = 4_000
const MARKET_RETRY_MS = 1_500
const PERIOD_MS: Record<MarketTf, number> = { '1m': 60_000, '5m': 300_000, '15m': 900_000, '1h': 3_600_000, '4h': 14_400_000, '1D': 86_400_000 }
/*
 * ★ A CHART CUT SHORT IS ASKED FOR ONCE MORE BEFORE IT IS DRAWN (the owner, 2026-12-14: on $Punch the "Data by
 * Coingecko API" line came seconds after the chart). An older coin's read waits 1.5 s on the market source for the
 * whole history (services/read market.ts PARTIAL_WAIT_MS); a source slower than that (a cold cache, the free API's
 * pace) gets our own recording instead, from where it starts (`chartFrom`), and the source's answer only on the
 * next read, 4 s on. The chart drew our part, then redrew the whole life with the credit under it. The source's
 * read carries on behind that first answer, so a second read at once picks it up (or waits on it up to 1.5 s
 * more): only the first read of a view does this, and the page (data/live/prepare.ts) waits on both, so chart
 * and credit draw together. A coin the source never charts costs one extra read per view and keeps ours.
 * What breaks if changed carelessly: re-ask on every poll and such a coin doubles its reads for good; draw the
 * first answer before the second lands and the late credit is back.
 */
const cutShort = (w: W): boolean => w?.kind === 'read' && w?.chartFrom != null && w?.drawnBy?.candles === 'ours'
/** Trades kept from a read: the read sends up to 200, and the 1s view is built from them. */
const READ_TRADES = 200

/** The read with every live trade newer than it laid over: the last candle moves, a new one opens, the trade goes on top. */
function withLive(id: string, tf: MarketTf, r: MarketRead): Omit<Market, 'trades'> & { held: HeldTrade[] } {
  const newestRead = Math.max(0, ...r.trades.map((x) => x.at ?? 0))
  const seen = new Set(r.trades.flatMap((x) => (x.tx === null ? [] : [x.tx])))
  const fresh = liveTradesOf(id).filter((x) => x.t > newestRead && !seen.has(x.x) && x.p !== null && x.p > 0)
  const candles = [...r.candles]
  const period = PERIOD_MS[tf]
  for (const x of fresh) {
    const price = x.p as number
    const bucket = Math.floor(x.t / period) * period
    const last = candles[candles.length - 1]
    /* A live trade's dollars join its candle's volume only where the read recorded volume: a candle
       without it stays without it, never a volume of just the trades since. */
    const dollars = price * x.k
    if (last === undefined) candles.push({ t: bucket, o: price, h: price, l: price, c: price })
    else if (bucket === last.t) candles[candles.length - 1] = { ...last, h: Math.max(last.h, price), l: Math.min(last.l, price), c: price, ...(last.v === undefined ? {} : { v: last.v + dollars }) }
    else if (bucket > last.t) candles.push({ t: bucket, o: last.c, h: Math.max(last.c, price), l: Math.min(last.c, price), c: price, ...(last.v === undefined ? {} : { v: dollars }) })
  }
  const laid: HeldTrade[] = fresh
    .map((x) => ({ tx: x.x, side: x.s === 's' ? ('sell' as const) : ('buy' as const), usd: (x.p as number) * x.k, tokens: x.k, priceUsd: x.p, capUsd: x.c, at: x.t, maker: x.w }))
    .reverse()
  const held = [...laid, ...r.trades]
  /* ★ COINGECKO'S STREAMED PRICE MOVES THE LAST CANDLE of a coin no live trade reaches (services/read market.ts `live`):
     its close, and its high or low if it went past them, at CoinGecko's own time. Only on or after the newest candle,
     never rewriting one already drawn; it is a price, not a trade, so the tape and the volume are left alone. A chart
     we drew that it moved is credited as drawn by both. */
  let drawnBy = r.drawnBy
  let streaming = false
  const tick = r.tick
  const lastBar = candles[candles.length - 1]
  if (tick !== null && lastBar !== undefined && tick.at >= lastBar.t && tick.at > Math.max(newestRead, ...fresh.map((x) => x.t))) {
    const bucket = Math.floor(tick.at / period) * period
    if (bucket === lastBar.t) candles[candles.length - 1] = { ...lastBar, h: Math.max(lastBar.h, tick.p), l: Math.min(lastBar.l, tick.p), c: tick.p }
    /* A candle the price opened has no volume we know: left without one (never 0), so the view draws none (series.ts). */
    else candles.push({ t: bucket, o: lastBar.c, h: Math.max(lastBar.c, tick.p), l: Math.min(lastBar.c, tick.p), c: tick.p })
    if (drawnBy.candles === 'ours') drawnBy = { ...drawnBy, candles: 'both' }
    streaming = true
  }
  const fills: Fill[] = held.flatMap((x) => (x.at !== null && x.priceUsd !== null && x.priceUsd > 0 ? [{ t: x.at, p: x.priceUsd, ...(x.usd !== null && x.usd >= 0 ? { u: x.usd } : {}) }] : [])).sort((a, b) => a.t - b.t)
  return { candles, held, fills, readCandles: r.candles.length, why: r.why, at: r.at, drawnBy, streaming }
}

/* The market reads on their way, by `${id}|${tf}`: what `marketLanded` waits for. */
const marketInFlight = new Map<string, Promise<void>>()

/** Resolves once the coin's market for `tf` has been read (or the read failed); asks for it when it has not been. */
export function marketLanded(id: string, tf: MarketTf): Promise<void> {
  getMarket(id, tf)
  return marketInFlight.get(`${id}|${tf}`) ?? Promise.resolve()
}

/**
 * The coin's candles and last trades for a timeframe, as last read with the live trades since laid over; asks again every few seconds.
 * ★ `streamPrice`: only the open coin page's chart passes it (series.ts), and only its reads carry `&live=1`, the one thing that makes the
 * read service stream CoinGecko's price for the coin (services/read gecko-stream.ts). A hover's read ahead (prefetch.ts, prepare.ts)
 * and the trades list never do, so hovering down a list never takes one of its few places or spends its credits.
 */
export function getMarket(id: string, tf: MarketTf, streamPrice = false): Market | undefined {
  const key = `${id}|${tf}`
  const had = marketReads.get(key)
  if (!marketInFlight.has(key) && due(`market:${key}`, had === undefined || had.short ? MARKET_RETRY_MS : MARKET_READ_MS)) {
    const path = `/coin/solana:${encodeURIComponent(id)}/market?tf=${tf}${streamPrice ? '&live=1' : ''}`
    const going = read(path).then((w) => (had === undefined && cutShort(w) ? read(path).then((again) => (again?.kind === 'read' && !cutShort(again) ? again : w), () => w) : w)).then(
      (w) => {
        const t = tokenById.get(id)
        const candles = (Array.isArray(w?.candles) ? w.candles : [])
          .filter((c: W) => c && typeof c.t === 'number' && typeof c.c === 'number')
          .map((c: W) => ({ t: c.t, o: c.o, h: c.h, l: c.l, c: c.c, ...(typeof c.v === 'number' && c.v >= 0 ? { v: c.v } : {}) }))
        const trades: HeldTrade[] = (Array.isArray(w?.trades) ? w.trades : []).slice(0, READ_TRADES).map((x: W) => ({
          tx: typeof x.tx === 'string' ? x.tx : null,
          side: x.side === 'sell' ? 'sell' : 'buy',
          usd: num(x.usd),
          tokens: num(x.tokenAmount),
          priceUsd: num(x.priceUsd),
          capUsd: null,
          at: when(x.at),
          maker: String(x.maker ?? ''),
        }))
        const ok = w?.kind === 'read'
        marketReads.set(key, {
          candles,
          trades,
          why: ok ? null : String(w?.why ?? w?.kind ?? 'not read yet'),
          at: Date.now(),
          short: !ok || !Array.isArray(w?.candles) || !Array.isArray(w?.trades),
          drawnBy: { candles: drawnByOf(w?.drawnBy?.candles), trades: drawnByOf(w?.drawnBy?.trades) },
          tick: liveTickOf(w?.live),
        })
        if (t) {
          /* The newest trade's price is the coin's price now (its cap with it), else the last candle's close. */
          const newest = trades.find((x) => x.priceUsd !== null && x.priceUsd > 0 && x.at !== null)
          const last = candles.length ? candles[candles.length - 1] : null
          if (newest) setTradeCap(t, newest.priceUsd as number, null, newest.at as number, w?.drawnBy?.trades === 'market')
          else if (last && last.c > 0) setTradeCap(t, last.c, null, last.t, w?.drawnBy?.candles === 'market')
          /* CoinGecko's quote (services/read market.ts `quote`) and its streamed price, each when newer than what the
             page holds (setTradeCap keeps the newest by time), credited to CoinGecko while they stand. */
          /* Not over a coin whose trades are ours: its quote's time is when CoinGecko answered, which can be after a
             trade of ours it has not caught up with, and would set an older price as the newest. */
          const quote = w?.drawnBy?.trades === 'ours' ? null : liveTickOf(w?.quote)
          if (quote) setTradeCap(t, quote.p, quote.c, quote.at, true)
          const tick = liveTickOf(w?.live)
          if (tick) setTradeCap(t, tick.p, tick.c, tick.at, true)
          if (typeof w?.pair?.venue?.name === 'string') t.venue = w.pair.venue.name
          const liq = num(w?.pair?.liquidityUsd)
          if (liq !== null) t.liquidity = liq
        }
      },
      () => {
        const prev = marketReads.get(key)
        if (prev) prev.short = true
        else marketReads.set(key, { candles: [], trades: [], why: 'could not be read', at: Date.now(), short: true, drawnBy: { candles: null, trades: null }, tick: null })
      },
    )
    marketInFlight.set(key, going)
    void going.then(() => marketInFlight.delete(key))
  }
  const r = marketReads.get(key)
  if (!r) return undefined
  const v = liveVersion()
  let b = marketBuilt.get(key)
  if (!b || b.read !== r || b.live !== v) {
    b = { read: r, live: v, built: withLive(id, tf, r) }
    marketBuilt.set(key, b)
  }
  const now = Date.now()
  const t = tokenById.get(id)
  /* Each trade's cap at its own price: the live trade's own cap, else a launchpad coin's billion, else the
     cap over the price now (a coin of unknown supply). */
  const perCoin = t?.mcap != null && t.price ? t.mcap / t.price : null
  const trades: MarketTrade[] = b.built.held.map((x, i) => ({
    id: `${x.tx ?? i}:${i}`,
    side: x.side,
    sol: x.usd !== null && live.solUsd ? x.usd / live.solUsd : null,
    tokens: x.tokens,
    mcap: x.priceUsd === null ? null : (capAtTrade(id, x.priceUsd, x.capUsd) ?? (perCoin !== null ? x.priceUsd * perCoin : null)),
    trader: x.maker,
    secAgo: Math.max(0, Math.round((now - (x.at ?? now)) / 1000)),
  }))
  return { ...b.built, trades }
}

/** Market cap per dollar of price for `id`: the supply a live trade showed or a launchpad coin's billion, else its cap over its price; null unknown. */
export function supplyOf(id: string): number | null {
  const known = knownSupply(id)
  if (known !== null) return known
  const t = tokenById.get(id)
  return t?.mcap != null && t.price ? t.mcap / t.price : null
}

/* Each live trade moves its coin's price and cap at once, as the phone's chart page does. */
onLiveTrades((ticks) => {
  if (live.solUsd === null) takeSolUsd(liveSolUsd())
  const newest = new Map<string, LiveTick>()
  for (const x of ticks) if (x.p !== null && x.p > 0 && (newest.get(x.a)?.t ?? 0) <= x.t) newest.set(x.a, x)
  for (const [a, x] of newest) {
    const t = tokenById.get(a)
    if (t) setTradeCap(t, x.p as number, x.c, x.t)
  }
})

/* ---------------------------------------------------------------- search */

export type Found = { posts: string[]; coins: string[]; narratives: string[] }
const found = new Map<string, Found>()

/*
 * ★ SEARCH ANSWERS AS FAST AS THE SERVICE CAN (the owner, 2026-12-12: "search takes a long time to load a
 * coin and its info, it should do that instantly"). Three things made it slow, measured on the live app:
 *  - every letter typed asked the service again ("pu", "pun", "punc"…), five searches at once on one
 *    database, so the one that mattered waited behind the rest: coins showed 2.4-3.8 s after typing.
 *    A term is asked once typing has paused for `SEARCH_PAUSE_MS`.
 *  - the coins waited in one reply for the posts scan, the slow half. The two halves are asked side
 *    by side (`part=coins`, `part=posts`; services/read search.ts) and each is drawn as it lands.
 *  - an answer that had landed waited for the next screen tick (1.2 s). It is drawn at once
 *    (`onFound`).
 * What is already loaded (the feed's coins, every coin an earlier search brought) is still matched at
 * every keystroke, before any of this (services/searchService.ts).
 */
const SEARCH_PAUSE_MS = 150
const SEARCH_KEEP_MS = 60_000
let pausing: { key: string; timer: ReturnType<typeof setTimeout> } | null = null
const foundListeners = new Set<() => void>()
let foundRev = 0
/** Draw the search box again when a search answer lands. */
export function onFound(listener: () => void): () => void {
  foundListeners.add(listener)
  return () => void foundListeners.delete(listener)
}
export const foundVersion = () => foundRev

const fullParts = new Map<string, number>()
function takeFound(key: string, part: Partial<Found>) {
  found.set(key, { ...(found.get(key) ?? { posts: [], coins: [], narratives: [] }), ...part })
  fullParts.set(key, (fullParts.get(key) ?? 0) + 1)
  foundRev++
  for (const l of foundListeners) l()
}

/*
 * ★ AND AT EVERY KEY, FROM OUR OWN SEARCH ENGINE (the owner, 2026-12-12, "lets do it", after asking
 * where the others run theirs: each answers out of its own index). /search/instant answers in a few
 * milliseconds from the engine (services/read instant-search.ts) and is asked the moment a letter is
 * typed; the full search above still follows once typing pauses and adds what only it knows (the
 * market source's coins, live caps, past narratives). Its rows are listed first; the full search's
 * extras follow, so nothing already drawn jumps when it lands. An engine that is down answers 503 and
 * this simply waits for the full search, as before.
 */
const INSTANT_KEEP_MS = 15_000
const instantFound = new Map<string, Found>()

const searchedPostIds = (r: W): string[] =>
  (Array.isArray(r?.posts?.items) ? r.posts.items : [])
    .map((w: W) => {
      /* A searched post's id is its address on its own site; the feed's id is site:number. */
      const m = /(?:status|video)\/(\d+)/.exec(String(w.permalink ?? ''))
      const source = platformOf(w.sourceLabel)
      return m ? upsertPost({ ...w, id: `${source}:${m[1]}` })?.id : undefined
    })
    .filter(Boolean)

/* Terms the instant search could not answer (its engine down): only these are asked of the full search. */
const instantFailed = new Set<string>()
const SEARCH_PICTURES_MS = 700

function askInstant(q: string) {
  const key = q.toLowerCase()
  quiet(
    read(`/search/instant?q=${encodeURIComponent(q)}`).catch((e) => {
      instantFailed.add(key)
      foundRev++
      for (const l of foundListeners) l()
      throw e
    }).then((r) => {
      instantFailed.delete(key)
      const coins = (Array.isArray(r?.coins?.items) ? r.coins.items : []).map((w: W) => upsertCoin(w)?.id).filter(Boolean)
      const narratives = (Array.isArray(r?.narratives?.items) ? r.narratives.items : []).map((w: W) => upsertNarrative(w)?.id).filter(Boolean)
      const posts = searchedPostIds(r)
      /*
       * ★ THE ANSWER IS SHOWN WITH ITS PICTURES (the owner, 2026-12-12: "I need it fast"). The rows' coin logos and
       * posters' faces are fetched and decoded first, for at most SEARCH_PICTURES_MS, so the box swaps to an answer
       * whose pictures are already in the browser instead of rows whose pictures arrive after them.
       */
      const pictures = [
        ...coins.slice(0, 5).map((id: string) => preloadCoinLogo(tokenById.get(id))),
        ...posts.slice(0, 4).map((id: string) => preloadFace(accountById.get(postById.get(id)?.accountId ?? ''))),
      ]
      return preloadAll(pictures, SEARCH_PICTURES_MS).then(() => {
        instantFound.set(key, { coins, narratives, posts })
        foundRev++
        for (const l of foundListeners) l()
      })
    }),
  )
}


function askFound(q: string) {
  const key = q.toLowerCase()
  const term = encodeURIComponent(q)
  const narrativesOf = (r: W) => (Array.isArray(r?.narratives?.items) ? r.narratives.items : []).map((w: W) => upsertNarrative(w)?.id).filter(Boolean)
  /* A half that fails still counts as in, with nothing from it, so the other half is not held back for ever. */
  read(`/search?q=${term}&part=coins`).then(
    (r) => {
      const coins = (Array.isArray(r?.coins?.items) ? r.coins.items : []).map((w: W) => upsertCoin(w)?.id).filter(Boolean)
      /* The narratives come with the posts half too; these stand in only until it lands. */
      takeFound(key, found.get(key)?.narratives.length ? { coins } : { coins, narratives: narrativesOf(r) })
    },
    () => takeFound(key, {}),
  )
  read(`/search?q=${term}&part=posts`).then(
    (r) => takeFound(key, { posts: searchedPostIds(r), narratives: narrativesOf(r) }),
    () => takeFound(key, {}),
  )
}

/** What the service finds for a term, as last read (asked once typing pauses, once a minute per term; drawn when it lands). */
export function getFound(term: string): Found | undefined {
  const q = term.trim()
  if (q.length < 2) return undefined
  const key = q.toLowerCase()
  if (due(`instant:${key}`, INSTANT_KEEP_MS)) askInstant(q)
  const quick = instantFound.get(key)
  /* ★ ONE ANSWER PER TERM (the owner, 2026-12-12: "I need everything to load in one go"). The instant answer
     now carries every coin's cap and picture (services/read instant-search.ts), so it is drawn alone and
     nothing arrives after it to shift the rows. The full search is asked only when the instant one could not
     answer, and is then that term's one answer. */
  if (quick !== undefined) return quick
  if (!instantFailed.has(key)) return undefined
  const last = asked.get(`search:${key}`)
  const fresh = last !== undefined && Date.now() - last < SEARCH_KEEP_MS
  if (!fresh && pausing?.key !== key) {
    if (pausing !== null) clearTimeout(pausing.timer)
    pausing = {
      key,
      timer: setTimeout(() => {
        pausing = null
        if (due(`search:${key}`, SEARCH_KEEP_MS)) askFound(q)
      }, SEARCH_PAUSE_MS),
    }
  }
  const full = found.get(key)
  /* The full search lands in two halves; it is drawn only once both are in, as one answer. */
  return full !== undefined && (fullParts.get(key) ?? 0) >= 2 ? full : undefined
}
