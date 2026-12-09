/*
 * THE OWNER'S CALLS, AS THIS APP SENDS THEM: whether this sign-in is the owner, "Not a meme" and
 * "Is a meme" on a post, Right / Wrong / Which coin on a post's coin, a pasted coin checked and
 * labelled, "Not a narrative", the owner's lists (hidden posts, second chances) and the invite
 * numbers and controls. Every route and every body is the phone app's own, field for field
 * (mobile/src/shared/api/owner.ts, wire/owner.ts and invites.ts), against services/social.
 *
 * Its own file so the owner's controls can be found, and removed, in one place: nothing else in
 * this app sends an owner call. Each call goes through the same signed `call` as every member call
 * (social.ts); the service decides who the owner is from the sign-in token and refuses everyone
 * else, so this file only decides what is drawn.
 *
 * ★ THESE WRITES CHANGE THE LIVE FEED FOR EVERYONE. "Not a meme" takes a post off For You for every
 *   member on the projector's next run; a coin label makes a coin the post's own. Nothing here
 *   invents a route or a field the phone does not send.
 * ★ A REPLY THAT IS NOT THE SHAPE IS NOT AN ANSWER. `{ owner: true }` is the only yes; a missing
 *   number is null, never 0, and the screens draw a dash for it.
 *
 * What breaks if changed carelessly: `fetchIsOwner` returns null, not false, when the service
 * could not be asked. A no forgets the owner's held hides (features/owner/ownerStore.ts); a network
 * blip must not do that.
 */
import { call, SocialError } from './social'

const social = (method: string, path: string, body?: unknown) => call('social', method, path, body)

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const obj = (v: unknown): Obj => (isObj(v) ? v : {})
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null)
const link = (v: unknown): string | null => {
  const s = str(v)
  return s !== null && s.startsWith('https://') ? s : null
}
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/* ── who is the owner ─────────────────────────────────────────────── */

/** True or false as the service said; null when it could not be asked (network, 5xx). */
export async function fetchIsOwner(): Promise<boolean | null> {
  try {
    const raw = await social('GET', '/me/owner')
    return isObj(raw) && raw.owner === true
  } catch (e) {
    return e instanceof SocialError && e.status >= 400 && e.status < 500 ? false : null
  }
}

/* ── calls on posts, coins and names ──────────────────────────────── */

export type CallKind = 'post' | 'coin_match' | 'name'
/** `cleared` is "Remove my label": the owner takes back a coin call. */
export type CoinCall = 'right' | 'wrong' | 'none' | 'cleared'
const CALLS: Readonly<Record<CallKind, readonly string[]>> = {
  post: ['meme', 'not'],
  coin_match: ['right', 'wrong', 'none', 'cleared'],
  name: ['up', 'down'],
}

/** What the owner saw when making a call: the card's facts, or the coin line. */
export type Shown = Readonly<Record<string, string | number | boolean | null>>

export type SavedCall = {
  kind: CallKind
  itemId: string
  call: string
  coin: string | null
  name: string | null
  ticker: string | null
  betterName: string | null
  note: string | null
  at: number
}

export type NewCall = {
  kind: CallKind
  itemId: string
  call: string
  coin?: string | null
  name?: string | null
  ticker?: string | null
  betterName?: string | null
  note?: string | null
  shown?: Shown | null
}

export function savedCallOf(raw: unknown): SavedCall | null {
  if (!isObj(raw)) return null
  const kind = (['post', 'coin_match', 'name'] as const).find((k) => k === raw.kind)
  const itemId = str(raw.itemId)
  const c = str(raw.call)
  const at = num(raw.at)
  if (kind === undefined || itemId === null || c === null || at === null || !CALLS[kind].includes(c)) return null
  return { kind, itemId, call: c, coin: str(raw.coin), name: str(raw.name), ticker: str(raw.ticker), betterName: str(raw.betterName), note: str(raw.note), at }
}

/** POST /owner/feedback: the call as saved, or null when the reply did not carry it. */
export async function saveCall(c: NewCall): Promise<SavedCall | null> {
  return savedCallOf(obj(await social('POST', '/owner/feedback', c)).saved)
}

/** GET /owner/feedback?kind&items: the owner's saved calls on these items. */
export async function fetchCalls(kind: CallKind, itemIds: readonly string[]): Promise<SavedCall[]> {
  if (itemIds.length === 0) return []
  const raw = await social('GET', `/owner/feedback?kind=${kind}&items=${itemIds.map(encodeURIComponent).join(',')}`)
  const list = Array.isArray(obj(raw).calls) ? (obj(raw).calls as unknown[]) : []
  return list.flatMap((x) => {
    const c = savedCallOf(x)
    return c === null ? [] : [c]
  })
}

/* ── the owner's lists ────────────────────────────────────────────── */

export type HiddenPost = {
  itemId: string
  note: string | null
  at: number
  card: { excerpt: string | null; authorLabel: string | null; sourceLabel: string | null; permalink: string | null; thumbUrl: string | null }
}

/** GET /owner/hidden: every post whose newest call is "Not a meme", with the card as the owner saw it. */
export async function fetchHidden(): Promise<HiddenPost[]> {
  const raw = await social('GET', '/owner/hidden')
  const list = Array.isArray(obj(raw).posts) ? (obj(raw).posts as unknown[]) : []
  return list.flatMap((x): HiddenPost[] => {
    const r = obj(x)
    const itemId = str(r.itemId)
    const at = num(r.at)
    if (itemId === null || at === null) return []
    const s = obj(r.shown)
    return [{ itemId, note: str(r.note), at, card: { excerpt: str(s.excerpt), authorLabel: str(s.authorLabel), sourceLabel: str(s.sourceLabel), permalink: link(s.permalink), thumbUrl: link(s.thumbUrl) } }]
  })
}

export type SecondChancePost = { itemId: string; at: number; text: string | null; link: string | null }

/** GET /owner/safety-net: For You posts that came in after a "no", the owner's check list. */
export async function fetchSecondChance(): Promise<SecondChancePost[]> {
  const raw = await social('GET', '/owner/safety-net')
  const list = Array.isArray(obj(raw).posts) ? (obj(raw).posts as unknown[]) : []
  return list.flatMap((x): SecondChancePost[] => {
    const r = obj(x)
    const itemId = str(r.itemId)
    const at = num(r.at)
    if (itemId === null || at === null) return []
    return [{ itemId, at, text: typeof r.text === 'string' ? r.text : null, link: typeof r.link === 'string' ? r.link : null }]
  })
}

/* ── a pasted coin ────────────────────────────────────────────────── */

/** Which post a pasted coin is for: the card's own id, or the link the owner pasted. */
export type PostRef = { itemId: string } | { postUrl: string }

export type PastedCoin = {
  address: string
  name: string | null
  ticker: string | null
  logoUrl: string | null
  marketCapUsd: number | null
  highestMarketCapUsd: number | null
  /** Why the highest is missing, in words; null when it is there. */
  highestWhy: string | null
  launchedAt: number | null
}

export type CoinCheckResult = { found: false } | { found: true; coin: PastedCoin; launchedAfterMs: number | null; postStored: boolean }

/** POST /owner/coin-check: is the address a coin, and what is it. Nothing is saved. */
export async function checkCoin(coin: string, post: PostRef): Promise<CoinCheckResult> {
  const raw = await social('POST', '/owner/coin-check', { coin, ...post })
  if (!isObj(raw) || raw.found !== true || !isObj(raw.coin)) return { found: false }
  const c = raw.coin
  const address = str(c.address)
  if (address === null) return { found: false }
  return {
    found: true,
    coin: {
      address,
      name: str(c.name),
      ticker: str(c.ticker),
      logoUrl: link(c.logoUrl),
      marketCapUsd: num(c.marketCapUsd),
      highestMarketCapUsd: num(c.highestMarketCapUsd),
      highestWhy: str(c.highestWhy),
      launchedAt: num(c.launchedAt),
    },
    launchedAfterMs: num(raw.launchedAfterMs),
    postStored: obj(raw.post).stored === true,
  }
}

/** POST /owner/coin-label: "This is the coin"; a post we do not hold is queued too. */
export async function saveCoinLabel(coin: string, post: PostRef): Promise<SavedCall | null> {
  return savedCallOf(obj(await social('POST', '/owner/coin-label', { coin, ...post })).saved)
}

/* ── narratives ───────────────────────────────────────────────────── */

/** POST /owner/narrative { action: 'not_narrative', storyId }. A 404 is a server without the route yet, said in words. */
export async function saveNotNarrative(storyId: string): Promise<void> {
  try {
    await social('POST', '/owner/narrative', { action: 'not_narrative', storyId })
  } catch (e) {
    if (e instanceof SocialError && e.status === 404) throw new SocialError(404, "Not saved: the server doesn't take narrative calls yet")
    throw e
  }
}

/* ── invites ──────────────────────────────────────────────────────── */

export type InvitePerson = { userId: string; handle: string | null; name: string | null; pictureUrl: string | null }

export type InviteStats = {
  members: number | null
  joinedWithCode: number | null
  letInFromWaitlist: number | null
  waiting: number | null
  memberCodes: { allowed: number | null; made: number | null; used: number | null }
  perMember: number | null
  topInviters: (InvitePerson & { joined: number | null })[]
  partners: { code: string; label: string; uses: number | null; maxUses: number | null }[]
}

const personOf = (v: unknown): InvitePerson => {
  const o = obj(v)
  return { userId: str(o.userId) ?? '', handle: str(o.handle), name: str(o.name), pictureUrl: link(o.pictureUrl) }
}

export function statsOf(v: unknown): InviteStats {
  const o = obj(v)
  const mc = obj(o.memberCodes)
  return {
    members: num(o.members),
    joinedWithCode: num(o.joinedWithCode),
    letInFromWaitlist: num(o.letInFromWaitlist),
    waiting: num(o.waiting),
    memberCodes: { allowed: num(mc.allowed), made: num(mc.made), used: num(mc.used) },
    perMember: num(o.perMember),
    topInviters: (Array.isArray(o.topInviters) ? o.topInviters : []).map((t) => ({ ...personOf(t), joined: num(obj(t).joined) })),
    partners: (Array.isArray(o.partners) ? o.partners : []).flatMap((p) => {
      const r = obj(p)
      const code = str(r.code)
      return code === null ? [] : [{ code, label: str(r.label) ?? code, uses: num(r.uses), maxUses: num(r.maxUses) }]
    }),
  }
}

/** GET /owner/invites: the numbers. Each control below answers with the numbers after it. */
export const fetchInviteStats = async (): Promise<InviteStats> => statsOf(await social('GET', '/owner/invites'))
export const letInNext = async (count: number): Promise<InviteStats> => statsOf(obj(await social('POST', '/owner/invites', { action: 'let_in', count })).stats)
export const giveEveryone = async (count: number): Promise<InviteStats> => statsOf(obj(await social('POST', '/owner/invites', { action: 'give', count })).stats)
/** `maxUses` null is the server's usual cap. */
export const makePartnerCode = async (p: { code: string; label: string; maxUses: number | null }): Promise<InviteStats> =>
  statsOf(obj(await social('POST', '/owner/invites', { action: 'partner', ...p })).stats)

/** The service's refusal in its own words, or a plain retry line. */
export const ownerSaid = (e: unknown): string => (e instanceof SocialError ? e.message : 'That did not save. Try again.')
