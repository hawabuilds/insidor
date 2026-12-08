/*
 * THE MEMBER SERVICE, AS THIS APP ASKS IT: am I let in, is this invite code good, the waitlist,
 * the sign-up steps, my profile. The same routes the phone app calls (the repository's
 * services/social, and mobile/src/shared/api/{people,invites,onboarding}.ts for the phone's
 * client); this is the web UI's copy of that client, cut down to what its screens use.
 *
 * ★ WHO IS ASKING TRAVELS AS THE SIGN-IN TOKEN AND NOTHING ELSE. The service reads the person
 * from the signed token; no name, handle or wallet is ever sent as data. The token lives hours
 * and the session weeks, so each call takes it renewed when near its end, and a 401 is renewed
 * and asked once more, never in a loop.
 *
 * ★ "COULD NOT ASK" IS NEVER AN ANSWER. A request that failed is thrown. No caller may turn it
 * into "not invited", "code unknown" or "name taken": the screens say they could not check and
 * offer a retry.
 *
 * What breaks if changed carelessly: `redeemCode` and `takeUsername` read a refusal from the
 * status (409 used up or taken, 404 unknown, 400 breaks a rule). A changed status on the
 * service turns a plain refusal into "couldn't reach Insidor".
 */
import { wallet } from './wallet'

const SOCIAL = ((import.meta.env.VITE_SOCIAL_URL as string | undefined) ?? '') || '/api/social'
const NOTIFY = ((import.meta.env.VITE_NOTIFY_URL as string | undefined) ?? '') || '/api/notify'
const TRADE = ((import.meta.env.VITE_TRADE_URL as string | undefined) ?? '') || '/api/trade'
const BASES = { social: SOCIAL, notify: NOTIFY, trade: TRADE } as const
export type Service = keyof typeof BASES

export class SocialError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export const COULD_NOT_ASK = "Couldn't reach Insidor just now. Try again."

async function send(service: Service, path: string, method: string, token: string | null, body?: unknown) {
  const response = await fetch(`${BASES[service]}${path}`, {
    method,
    cache: 'no-store',
    headers: {
      accept: 'application/json',
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token === null ? {} : { authorization: `Bearer ${token}` }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text().catch(() => '')
  if (text.trim() === '') return { ok: response.ok, status: response.status, json: {} as unknown }
  try {
    return { ok: response.ok, status: response.status, json: JSON.parse(text) as unknown }
  } catch {
    /* Not JSON: the host answered with a page instead of the service. That is not an answer. */
    return { ok: false, status: 502, json: { error: COULD_NOT_ASK } as unknown }
  }
}

/** One signed call to a member service (social, notify or trade): the reply's JSON, or a thrown SocialError. */
export async function call(service: Service, method: string, path: string, body?: unknown): Promise<unknown> {
  const token = await wallet.freshSessionToken(false)
  let reply = await send(service, path, method, token, body)
  if (reply.status === 401 && token !== null) {
    const renewed = await wallet.freshSessionToken(true)
    if (renewed !== null && renewed !== token) reply = await send(service, path, method, renewed, body)
  }
  if (!reply.ok) {
    const said = (reply.json as { error?: unknown }).error
    throw new SocialError(reply.status, typeof said === 'string' ? said : 'That did not work. Try again.')
  }
  return reply.json
}

export const social = (method: string, path: string, body?: unknown) => call('social', method, path, body)

const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {})
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
const https = (v: unknown): string | null => (typeof v === 'string' && v.startsWith('https://') ? v : null)
const count = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null)

/* ── access, invite codes, the waitlist ───────────────────────────── */

export type Place = { position: number; joinedAt: number }
export type AccessAnswer = { access: boolean; waitlist: Place | null }

function accessOf(v: unknown): AccessAnswer {
  const o = obj(v)
  const w = obj(o.waitlist)
  const position = count(w.position)
  const joinedAt = typeof w.joinedAt === 'number' ? w.joinedAt : null
  return { access: o.access === true, waitlist: position !== null && position >= 1 && joinedAt !== null ? { position, joinedAt } : null }
}

export type InviteFrom =
  | { kind: 'member'; handle: string | null; name: string | null; pictureUrl: string | null }
  | { kind: 'partner'; label: string }
export type CodeCheck = { state: 'valid' | 'used_up' | 'unknown'; from: InviteFrom | null }

function codeCheckOf(v: unknown): CodeCheck {
  const o = obj(v)
  const f = obj(o.from)
  const label = str(f.label)
  const from: InviteFrom | null =
    f.kind === 'partner' && label !== null
      ? { kind: 'partner', label }
      : f.kind === 'member'
        ? { kind: 'member', handle: str(f.handle), name: str(f.name), pictureUrl: https(f.pictureUrl) }
        : null
  return { state: o.state === 'valid' || o.state === 'used_up' ? o.state : 'unknown', from }
}

/** A code as typed, cleaned exactly as the service stores codes; null when it cannot be one. */
export function cleanCode(raw: string): string | null {
  const c = raw.toUpperCase().replace(/[\s-]/g, '')
  return /^[A-Z0-9]{4,32}$/.test(c) ? c : null
}

export const fetchAccess = async () => accessOf(await social('GET', '/access'))
export const joinWaitlist = async () => accessOf(await social('POST', '/waitlist'))
/** Open to anyone, signed in or not: is this a code, and who is it from. */
export const checkCode = async (code: string) => codeCheckOf(await social('GET', `/invites/code/${encodeURIComponent(code)}`))

/** Bring a code: in, or the service's own reason it did not work. A failure to ask is thrown. */
export async function redeemCode(code: string): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    await social('POST', '/invites/redeem', { code })
    return { ok: true }
  } catch (e) {
    if (e instanceof SocialError && (e.status === 409 || e.status === 404)) return { ok: false, message: e.message }
    throw e
  }
}

/* ── sign-up ──────────────────────────────────────────────────────── */

export type SignUpStatus = {
  handle: string | null
  handleChosen: boolean
  name: string | null
  pictureUrl: string | null
  pictureChosen: boolean
  done: boolean
  /** "Member 213": null before access, never 0. */
  memberNo: number | null
  /** What the username box starts with: the sign-in's name or X handle when it is free. */
  start: string | null
}

function statusOf(v: unknown): SignUpStatus {
  const o = obj(v)
  const no = count(o.memberNo)
  return {
    handle: str(o.handle),
    handleChosen: o.handleChosen === true,
    name: str(o.name),
    pictureUrl: https(o.pictureUrl),
    pictureChosen: o.pictureChosen === true,
    done: o.done === true,
    memberNo: no === null || no === 0 ? null : no,
    start: str(o.start),
  }
}

export type NameCheck = { name: string; state: 'free' | 'yours' | 'taken' | 'invalid'; problem: string | null; suggestions: string[] }

function nameCheckOf(v: unknown): NameCheck {
  const o = obj(v)
  const s = o.state
  return {
    name: str(o.name) ?? '',
    state: s === 'free' || s === 'yours' || s === 'taken' ? s : 'invalid',
    problem: str(o.problem),
    suggestions: Array.isArray(o.suggestions) ? o.suggestions.filter((x): x is string => typeof x === 'string' && /^[a-z0-9_]{3,15}$/.test(x)) : [],
  }
}

export const fetchSignUp = async () => statusOf(await social('GET', '/onboarding'))
export const checkUsername = async (name: string) => nameCheckOf(await social('GET', `/username/${encodeURIComponent(name)}`))
export const finishSignUp = async () => statusOf(await social('POST', '/onboarding/done'))

export async function takeUsername(name: string): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    await social('PUT', '/username', { username: name })
    return { ok: true }
  } catch (e) {
    if (e instanceof SocialError && (e.status === 409 || e.status === 400)) return { ok: false, message: e.message }
    throw e
  }
}

/** My photo, as a data URL of a square: saved, or the service's reason. */
export async function savePhoto(dataUrl: string): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    await social('POST', '/onboarding/picture', { image: dataUrl })
    return { ok: true }
  } catch (e) {
    return { ok: false, message: e instanceof SocialError ? e.message : COULD_NOT_ASK }
  }
}

/* ── my profile ───────────────────────────────────────────────────── */

export type Me = {
  handle: string | null
  name: string | null
  bio: string
  pictureUrl: string | null
  pictureFile: string | null
  bannerFile: string | null
  followers: number | null
  following: number | null
}

function meOf(v: unknown): Me {
  const o = obj(v)
  return {
    handle: str(o.handle),
    name: str(o.name),
    bio: typeof o.bio === 'string' ? o.bio : '',
    pictureUrl: https(o.pictureUrl),
    pictureFile: str(o.pictureFile),
    bannerFile: str(o.bannerFile),
    followers: count(o.followers),
    following: count(o.following),
  }
}

/** Brings the profile up to date from the sign-in; `pictureUrl` is the sign-in's own X picture. */
export const syncMe = async (pictureUrl: string | null) => meOf(await social('POST', '/me', pictureUrl === null ? undefined : { pictureUrl }))
export const saveProfile = async (p: { name: string; bio: string }) => meOf(await social('PUT', '/me', p))
export const uploadBanner = async (image: string) => void (await social('POST', '/me/banner', { image }))
export const uploadPicture = async (image: string) => void (await social('POST', '/me/picture', { image }))
