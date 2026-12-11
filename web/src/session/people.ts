/*
 * PEOPLE, AS THIS APP ASKS FOR THEM: a member's profile card, who follows whom,
 * my invite codes, comments, and a wallet's portfolio and catches. The web UI's
 * copy of the phone's client (the repository's mobile/src/shared/api/{people,invites,catches}.ts
 * and wire/{people,wallet}.ts) against the same routes of services/social and services/read.
 *
 * Apart from social.ts because that file is the door (access, invite at the way in, sign-up, my
 * own words); this one is everything about OTHER people and what members write. Both send through
 * the same signed `call`, so who is asking still travels as the sign-in token and nothing else.
 *
 * ★ EVERY REPLY IS DECODED FIELD BY FIELD. A screen holds only what it draws, and a field the
 * service did not send is null or a typed reason, never a default that reads as a fact: a count
 * that is missing is null (a dash on screen), not 0.
 *
 * ★ A PORTFOLIO IS SHOWN ONLY ON THE SERVICE'S WORD. `portfolio` is one of three words and a
 * wallet is kept only with `shown` and a well-formed address. A card that says private yet
 * carries a wallet has the wallet dropped here, so a slip on the service cannot publish a
 * portfolio its owner hid. An unknown word reads as `unread`, never as shown.
 *
 * ★ "COULD NOT ASK" IS NEVER AN ANSWER. Every function here throws when the request fails; no
 * caller may turn that into "no such member", "no comments" or "no codes".
 *
 * What breaks if changed carelessly: a measured value on the wire is `{ v: number }` or
 * `{ v: null, why }`. Reading a missing `v` as 0 turns "no price now" into "worth nothing" and a
 * hit rate that could not be worked out into "every coin is down".
 */
import { read } from '@/data/live/read'
import { social } from './social'
import { freshWanted } from './trade-moves'

const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const count = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null)
const https = (v: unknown): string | null => (typeof v === 'string' && v.startsWith('https://') ? v : null)
/** A stored picture's file name: one path segment, so it can never walk out of its folder. */
const file = (v: unknown): string | null => (typeof v === 'string' && /^[A-Za-z0-9._-]{1,200}$/.test(v) && !v.includes('..') ? v : null)
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/

/* ── people ───────────────────────────────────────────────────────── */

export type RankId = 'intern' | 'analyst' | 'quant' | 'wolf' | 'goat'
const RANKS: readonly RankId[] = ['intern', 'analyst', 'quant', 'wolf', 'goat']
/** Null when the service sent no rank we know: the badge is then left off, not drawn as Intern. */
const rankOf = (v: unknown): RankId | null => RANKS.find((r) => r === v) ?? null

export type Person = {
  userId: string
  handle: string | null
  name: string | null
  /** Their sign-in's picture (https). */
  pictureUrl: string | null
  /** Their own uploaded picture, a file in author-pics (where the social service stores it), tried before `pictureUrl`. */
  pictureFile: string | null
  rank: RankId | null
}

function personOf(v: unknown): Person | null {
  const o = obj(v)
  const userId = str(o.userId)
  if (userId === null) return null
  return { userId, handle: str(o.handle), name: str(o.name), pictureUrl: https(o.pictureUrl), pictureFile: file(o.pictureFile), rank: rankOf(o.rank) }
}

export type ProfileCard = Person & {
  bio: string
  bannerFile: string | null
  xHandle: string | null
  /** Their wallet, only when `portfolio` is `shown`. */
  wallet: string | null
  /** `unread`: the service sent a word this app does not know, so nothing is shown and it says so. */
  portfolio: 'shown' | 'private' | 'no_wallet' | 'unread'
  rep: number | null
  next: { rank: RankId; repToGo: number } | null
  topOfSeason: boolean
  season: { id: number; endsAt: number } | null
  followers: number | null
  following: number | null
  iFollow: boolean
  followsMe: boolean
  isMe: boolean
  /** People I follow who follow them; null on my own profile or signed out. */
  mutuals: { count: number; people: Person[] } | null
}

function seasonOf(v: unknown): { id: number; endsAt: number } | null {
  const s = obj(v)
  const id = count(s.id)
  const endsAt = num(s.endsAt)
  return id === null || endsAt === null ? null : { id, endsAt }
}

function cardOf(v: unknown): ProfileCard {
  const o = obj(v)
  const who = personOf(o)
  if (who === null) throw new Error('profile came without its member')
  const said = o.portfolio
  const portfolio: ProfileCard['portfolio'] = said === 'shown' || said === 'private' || said === 'no_wallet' ? said : 'unread'
  const address = typeof o.wallet === 'string' && ADDRESS.test(o.wallet) ? o.wallet : null
  const n = obj(o.next)
  const nextRank = rankOf(n.rank)
  const toGo = num(n.repToGo)
  const m = o.mutuals === null || o.mutuals === undefined ? null : obj(o.mutuals)
  const mutualCount = m === null ? null : count(m.count)
  return {
    ...who,
    bio: typeof o.bio === 'string' ? o.bio : '',
    bannerFile: file(o.bannerFile),
    xHandle: typeof o.xHandle === 'string' && /^[A-Za-z0-9_]{1,15}$/.test(o.xHandle) ? o.xHandle : null,
    /* Shown, and no address to read: that is a portfolio we cannot read, not an empty one. */
    wallet: portfolio === 'shown' ? address : null,
    portfolio: portfolio === 'shown' && address === null ? 'unread' : portfolio,
    rep: num(o.rep),
    next: nextRank !== null && toGo !== null ? { rank: nextRank, repToGo: toGo } : null,
    topOfSeason: o.topOfSeason === true,
    season: seasonOf(o.season),
    followers: count(o.followers),
    following: count(o.following),
    iFollow: o.iFollow === true,
    followsMe: o.followsMe === true,
    isMe: o.isMe === true,
    mutuals: m === null || mutualCount === null ? null : { count: mutualCount, people: list(m.people).flatMap((p) => personOf(p) ?? []) },
  }
}

/** A member by handle or id. A 404 is thrown as a SocialError with status 404: "no such member". */
export async function fetchProfile(key: string): Promise<{ profile: ProfileCard; comments: Comment[] }> {
  const o = obj(await social('GET', `/profile/${encodeURIComponent(key)}`))
  return { profile: cardOf(o.profile), comments: list(o.comments).flatMap((c) => commentOf(c) ?? []) }
}

/** My own card with its rank and rep: the door's `Me` (social.ts) carries only the words and counts. */
export const fetchMyCard = async (): Promise<ProfileCard> => cardOf(await social('GET', '/me'))

/**
 * Members whose handle, name or X handle matches, from the member service's own search (GET
 * /people/search: exact handle first, then most followed; the one asking marked `isMe`). Under two
 * characters there is nothing to ask, and the answer is an empty list, not a failure.
 */
export async function searchMembers(q: string): Promise<(Person & { followers: number; isMe: boolean })[]> {
  const term = q.trim().replace(/^@+/, '')
  if (term.length < 2 || term.length > 40) return []
  return list(obj(await social('GET', `/people/search?q=${encodeURIComponent(term)}`)).people).flatMap((p) => {
    const person = personOf(p)
    return person === null ? [] : [{ ...person, followers: num(obj(p).followers) ?? 0, isMe: obj(p).isMe === true }]
  })
}

export const fetchFollows = async (key: string, which: 'followers' | 'following'): Promise<Person[]> =>
  list(obj(await social('GET', `/profile/${encodeURIComponent(key)}/${which}`)).people).flatMap((p) => personOf(p) ?? [])

/** Follow or unfollow, by member id; what the service says the state now is. */
export async function setFollow(userId: string, on: boolean): Promise<boolean> {
  const o = obj(await social(on ? 'POST' : 'DELETE', `/follow/${encodeURIComponent(userId)}`))
  if (typeof o.following !== 'boolean') throw new Error('follow came back without its state')
  return o.following
}

/* ── my invite codes ──────────────────────────────────────────────── */

export type MyInvites = {
  codes: { code: string; used: boolean }[]
  /** Who joined with them, newest first; `at` null when the service sent no time. */
  joined: (Person & { at: number | null })[]
}

export async function fetchMyInvites(): Promise<MyInvites> {
  const o = obj(await social('GET', '/invites/mine'))
  return {
    codes: list(o.codes).flatMap((c) => {
      const code = str(obj(c).code)
      return code === null ? [] : [{ code, used: obj(c).used === true }]
    }),
    joined: list(o.joined).flatMap((j) => {
      const who = personOf(j)
      return who === null ? [] : [{ ...who, at: num(obj(j).at) }]
    }),
  }
}

/* ── comments ─────────────────────────────────────────────────────── */

export type Comment = {
  id: number
  parentId: number | null
  subject: string
  author: Person
  body: string
  proofUrl: string | null
  /** True only when the service checked the link: the commenter's own X post, or a transaction that moved the coin. */
  proof: boolean
  likes: number | null
  likedByMe: boolean
  mine: boolean
  at: number | null
}

function commentOf(v: unknown): Comment | null {
  const o = obj(v)
  const id = count(o.id)
  const author = personOf(o.author)
  const body = str(o.body)
  if (id === null || author === null || body === null) return null
  return {
    id,
    parentId: count(o.parentId),
    subject: str(o.subject) ?? '',
    author,
    body,
    proofUrl: https(o.proofUrl),
    proof: o.proof === true,
    likes: count(o.likes),
    likedByMe: o.likedByMe === true,
    mine: o.mine === true,
    at: num(o.at),
  }
}

export type CommentThread = {
  /** The coin whose holders may like; null when likes are closed for this subject. */
  coin: string | null
  comments: Comment[]
}

/** What a thread is about, as the service names it: "post:x:123", "coin:<address>", "story:<id>". */
export type Subject = `post:${string}` | `coin:${string}` | `story:${string}`

export async function fetchComments(subject: Subject): Promise<CommentThread> {
  const o = obj(await social('GET', `/comments?subject=${encodeURIComponent(subject)}`))
  if (!Array.isArray(o.comments)) throw new Error('comments came back without a list')
  return { coin: str(o.coin), comments: o.comments.flatMap((c) => commentOf(c) ?? []) }
}

export async function postComment(c: { subject: Subject; parentId: number | null; body: string; proofUrl: string | null }): Promise<Comment | null> {
  return commentOf(obj(await social('POST', '/comments', c)).comment)
}

/** Like or take a like back; the count as the service now has it, null when it sent none. */
export async function likeComment(id: number, on: boolean): Promise<{ liked: boolean; likes: number | null }> {
  const o = obj(await social(on ? 'POST' : 'DELETE', `/comments/${id}/like`))
  return { liked: o.liked === true, likes: count(o.likes) }
}

export const reportComment = async (id: number): Promise<void> => void (await social('POST', `/comments/${id}/report`, { reason: 'reported from the web app' }))
export const hideComment = async (id: number): Promise<void> => void (await social('POST', `/comments/${id}/hide`))

/* ── a wallet's portfolio and catches (the read service) ──────────── */

/** A number the read service measured, or why it has none. */
export type Measured = { known: true; amount: number } | { known: false; why: string }

function measured(v: unknown): Measured {
  const o = obj(v)
  const n = num(o.v)
  return n !== null ? { known: true, amount: n } : { known: false, why: str(o.why) ?? 'not_read_yet' }
}

export type Gain =
  | { kind: 'known'; sol: number; costSol: number; pct: number; usd: Measured; partial: boolean }
  | { kind: 'none'; why: 'not_bought_here' | 'history_unread' }

function gainOf(v: unknown): Gain {
  const o = obj(v)
  const s = num(o.sol)
  const cost = num(o.costSol)
  const pct = num(o.pct)
  if (o.kind === 'known' && s !== null && cost !== null && pct !== null) return { kind: 'known', sol: s, costSol: cost, pct, usd: measured(o.usd), partial: o.partial === true }
  /* Anything else we cannot stand behind is "the record was not read", never "not bought here". */
  return { kind: 'none', why: o.kind === 'none' && o.why === 'not_bought_here' ? 'not_bought_here' : 'history_unread' }
}

export type Holding = {
  address: string
  ticker: string | null
  name: string | null
  imageUrl: string | null
  valueUsd: Measured
  /** The price move over the last 24 hours, in percent. */
  change: Measured
  gain: Gain
  /** Every round on the coin (what earlier sells made plus what is held now), when it was sold before; else null. */
  total?: Extract<Gain, { kind: 'known' }> | null
  /** The narrative whose page names this coin as its one coin. */
  narrative: { id: string; title: string } | null
}

export type Portfolio =
  | { kind: 'read'; totalUsd: Measured; solBalance: Measured; holdings: Holding[]; notShown: number | null; unpriced: number | null }
  | { kind: 'unavailable' }

/** What a wallet holds, over the last 24 hours. A failed request is thrown; a read the service could not make is `unavailable`. */
export async function fetchPortfolio(address: string): Promise<Portfolio> {
  /* Right after this browser traded, past the read service's kept answer (trade-moves.ts). */
  const o = obj(await read(`/wallet/${encodeURIComponent(address)}?range=24h${freshWanted() ? '&fresh=1' : ''}`))
  if (o.kind !== 'read' || !Array.isArray(o.holdings)) return { kind: 'unavailable' }
  return {
    kind: 'read',
    totalUsd: measured(o.totalUsd),
    solBalance: measured(o.solBalance),
    holdings: o.holdings.flatMap((h): Holding[] => {
      const x = obj(h)
      const a = typeof x.address === 'string' && ADDRESS.test(x.address) ? x.address : null
      if (a === null) return []
      const n = obj(x.story)
      const narrativeId = str(n.storyId)
      const title = str(n.title)
      return [{
        address: a,
        ticker: str(x.ticker),
        name: str(x.name),
        imageUrl: https(x.imageUrl),
        valueUsd: measured(x.valueUsd),
        change: measured(x.change),
        gain: gainOf(x.profit),
        /* Sold before and bought back: the whole result on the coin, every round; absent when it adds nothing. */
        total: x.total === null || x.total === undefined ? null : ((g) => (g.kind === 'known' ? g : null))(gainOf(x.total)),
        narrative: narrativeId !== null && title !== null ? { id: narrativeId, title } : null,
      }]
    }),
    notShown: count(o.notShown),
    unpriced: count(o.unpriced),
  }
}

export type CatchWhy = 'none_caught' | 'no_entry' | 'no_market' | 'not_read_yet'
export type CatchStat = { known: true; amount: number } | { known: false; why: CatchWhy }
const WHYS: readonly CatchWhy[] = ['none_caught', 'no_entry', 'no_market', 'not_read_yet']

function catchStat(v: unknown): CatchStat {
  const o = obj(v)
  const n = num(o.v)
  /* 0 is a fact here (no coin caught, or every coin down) and is kept as one. */
  if (n !== null && n >= 0) return { known: true, amount: n }
  return { known: false, why: WHYS.find((w) => w === o.why) ?? 'not_read_yet' }
}

export type Catches =
  | {
      kind: 'read'
      /** Held coins that were on For You before they were minted. */
      caughtEarly: CatchStat
      /** The best multiple from entry to peak among them (164 is 164x). */
      bestCatch: CatchStat
      /** The share of them up from their entry, 0 to 1. */
      hitRate: CatchStat
      /** The held coins caught early, by address. */
      early: ReadonlySet<string>
    }
  | { kind: 'unavailable' }

export async function fetchCatches(address: string): Promise<Catches> {
  const o = obj(await read(`/wallet/${encodeURIComponent(address)}/catches`))
  if (o.kind !== 'read') return { kind: 'unavailable' }
  return {
    kind: 'read',
    caughtEarly: catchStat(o.caughtEarly),
    bestCatch: catchStat(o.bestCatch),
    hitRate: catchStat(o.hitRate),
    early: new Set(list(o.early).flatMap((e) => str(obj(e).address) ?? [])),
  }
}

/**
 * Coins this wallet bought in Insidor and has since sold all of, newest sale first, from its trade
 * record (GET /wallet/:address/trades, the same record the share card reads).
 *
 * ★ A SOLD CATCH STAYS A CATCH (the owner, 2026-12-10: the post left her profile when she sold).
 *   The wallet read lists only what is held, so a sold coin is found here instead. Its gain is the
 *   SOL the sells returned against the cost of the coins sold, from confirmed trades only.
 * ★ ONLY TRADES MADE IN INSIDOR ARE IN THIS RECORD, so every coin here was bought here: there is
 *   no "not bought here" case to show.
 *
 * ★ ONLY SALES FROM 10 DEC 2026 ON (the owner's choice that day): a catch now stays after it is
 *   sold, but coins sold before this existed do not come back. Their buys are still read, older
 *   than the cutoff, so a coin bought before it and sold after has its cost.
 *
 * Read at most `pages` pages; a record longer than that lists its newest sales. A failed read is
 * thrown, so the caller can say the list could not be read rather than show nothing as a fact.
 */
export type SoldCatch = { address: string; ticker: string | null; name: string | null; soldAt: number; gain: Extract<Gain, { kind: 'known' }> }

const SOLD_FROM = Date.UTC(2026, 11, 10)

export async function fetchSold(address: string, pages = 5): Promise<SoldCatch[]> {
  type Book = { ticker: string | null; name: string | null; solIn: number; coinsIn: number; solOut: number; coinsOut: number; lastSell: number }
  const books = new Map<string, Book>()
  let before: number | null = null
  for (let page = 0; page < pages; page++) {
    const o = obj(await read(`/wallet/${encodeURIComponent(address)}/trades${before === null ? '' : `?before=${before}`}`))
    if (o.kind !== 'read' || !Array.isArray(o.trades)) throw new Error('trade record unavailable')
    for (const t of o.trades) {
      const x = obj(t)
      const mint = str(x.mint)
      const kind = x.kind
      const at = num(x.at)
      const inAmount = Number(str(x.inAmount) ?? NaN)
      const outAmount = Number(str(x.outAmount) ?? NaN)
      if (mint === null || x.status !== 'confirmed' || (kind !== 'buy' && kind !== 'sell') || at === null || !Number.isFinite(inAmount) || !Number.isFinite(outAmount)) continue
      const b = books.get(mint) ?? { ticker: str(x.ticker), name: str(x.name), solIn: 0, coinsIn: 0, solOut: 0, coinsOut: 0, lastSell: 0 }
      if (kind === 'buy') {
        b.solIn += inAmount / 1e9
        b.coinsIn += outAmount
      } else {
        b.coinsOut += inAmount
        b.solOut += outAmount / 1e9
        b.lastSell = Math.max(b.lastSell, at)
      }
      books.set(mint, b)
    }
    before = num(o.next) !== null && (o.next as number) > 0 ? (o.next as number) : null
    if (before === null) break
  }
  const sold: SoldCatch[] = []
  for (const [mint, b] of books) {
    if (b.coinsIn <= 0 || b.coinsOut <= 0 || b.solIn <= 0 || b.lastSell < SOLD_FROM) continue
    const costSol = b.solIn * Math.min(1, b.coinsOut / b.coinsIn)
    const gainSol = b.solOut - costSol
    sold.push({
      address: mint,
      ticker: b.ticker,
      name: b.name,
      soldAt: b.lastSell,
      gain: { kind: 'known', sol: gainSol, costSol, pct: (gainSol / costSol) * 100, usd: { known: false, why: 'not_read_yet' }, partial: false },
    })
  }
  return sold.sort((a, b) => b.soldAt - a.soldAt)
}
