/**
 * THE LAUNCHPAD'S CALLOUT BOARD, FROM A SERVER: sign in with our account's own key, ask whether a coin may be
 * called out, post the callout once — and sign a trade the trade service built, with that same key. The only
 * file that knows pump.fun's private web API (frontend-api-v3), its headers and its answer codes; the sender
 * (services/notify pump-callout.ts) only sees the typed outcomes below.
 *
 * The routes and shapes are not documented by pump.fun. They come from the open clients that post callouts
 * today (Hatchr, callit, megaphone; reports/pumpfun-callouts/posting-mechanism.md §2): a wallet-signature login
 * (`Sign in to pump.fun: <ms>`) gives a JWT, sent as the `auth_token` cookie and as a Bearer header; every
 * request claims `Origin: https://pump.fun`, which the API requires; `GET /callout/eligibility/{coin}` says
 * whether this account may call the coin (it must hold about a dollar of it); `POST /callout/create` posts.
 *
 * ★ A POST IS NEVER RETRIED BLINDLY. A timeout or a 5xx may have stored the callout: it is `unsure`, and the
 * caller must not post again. The one retry is after a 401, which refuses before anything is stored: sign in
 * again and post once more.
 *
 * ★ THE KEY NEVER LEAVES THIS FILE AS TEXT. It is decoded once into a node:crypto private key; no function
 * returns it, and no error message carries it or the JWT.
 *
 * ★ SIGNING A TRADE CHECKS WHO PAYS FIRST. A transaction is signed only if its fee payer (first account) is our
 * own address: a transaction built for another wallet would otherwise be signed blind.
 *
 * What breaks if changed carelessly: the `Origin` header (without it every call is a 403 "Not allowed by
 * CORS"), and the outcome mapping — reading a 5xx as `refused` invites a retry that can double-post.
 */

import { createPrivateKey, createPublicKey, sign as edSign, type KeyObject } from 'node:crypto';

export const CALLOUT_API = 'https://frontend-api-v3.pump.fun';
const ORIGIN = 'https://pump.fun';
/** Solana's chain id on the board's create body. */
const CHAIN_ID = 1_399_811_149;
const CREATE_VERSION = 2;
/** Signed in again this long before the token's own expiry. */
const REFRESH_EARLY_MS = 10 * 60_000;
/** A token with no readable expiry is used this long, then signed in again. */
const UNKNOWN_EXPIRY_MS = 30 * 60_000;

/* ── base58 ──────────────────────────────────────────────────────────── */

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

export function toBase58(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let out = '';
  while (n > 0n) {
    out = ALPHABET[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = '1' + out;
  }
  return out;
}

export function fromBase58(text: string): Uint8Array {
  let n = 0n;
  for (const ch of text) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) throw new Error('not base58');
    n = n * 58n + BigInt(i);
  }
  const bytes: number[] = [];
  while (n > 0n) {
    bytes.unshift(Number(n % 256n));
    n /= 256n;
  }
  for (const ch of text) {
    if (ch !== '1') break;
    bytes.unshift(0);
  }
  return Uint8Array.from(bytes);
}

/* ── the account's key ───────────────────────────────────────────────── */

export interface CalloutKey {
  /** The account's wallet address. */
  readonly address: string;
  sign(message: Uint8Array): Uint8Array;
}

const PKCS8_ED25519 = Buffer.from('302e020100300506032b657004220420', 'hex');

/**
 * The account's key from its base58 secret (64 bytes: seed then public key, the usual wallet export; a bare
 * 32-byte seed is taken too). Throws, without the secret in the message, if it is not one.
 */
export function calloutKey(secretBase58: string): CalloutKey {
  let raw: Uint8Array;
  try {
    raw = fromBase58(secretBase58.trim());
  } catch {
    throw new Error('the callout key is not base58');
  }
  if (raw.length !== 64 && raw.length !== 32) throw new Error(`the callout key is ${raw.length} bytes, not 64`);
  const priv: KeyObject = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, Buffer.from(raw.subarray(0, 32))]), format: 'der', type: 'pkcs8' });
  const spki = createPublicKey(priv).export({ format: 'der', type: 'spki' });
  const pub = Uint8Array.from(spki.subarray(spki.length - 32));
  if (raw.length === 64 && Buffer.compare(Buffer.from(raw.subarray(32)), Buffer.from(pub)) !== 0) throw new Error('the callout key does not match its own public half');
  return { address: toBase58(pub), sign: (m) => Uint8Array.from(edSign(null, m, priv)) };
}

/* ── signing a built trade ───────────────────────────────────────────── */

function compactU16(b: Uint8Array, at: number): { readonly value: number; readonly size: number } {
  let value = 0;
  for (let i = 0; i < 3; i++) {
    const byte = b[at + i];
    if (byte === undefined) throw new Error('short transaction');
    value |= (byte & 0x7f) << (7 * i);
    if ((byte & 0x80) === 0) return { value, size: i + 1 };
  }
  throw new Error('bad length');
}

/** The fee payer of a serialised message (legacy or v0): its first static account. */
export function payerOfMessage(message: Uint8Array): string {
  const versioned = ((message[0] ?? 0) & 0x80) !== 0;
  const header = versioned ? 1 : 0;
  const keys = compactU16(message, header + 3);
  const start = header + 3 + keys.size;
  if (keys.value < 1 || message.length < start + 32) throw new Error('no accounts');
  return toBase58(message.subarray(start, start + 32));
}

/** Signs an unsigned transaction (base64) as its fee payer; refuses one another wallet pays for. */
export function signAsPayer(transactionBase64: string, key: CalloutKey): string {
  const tx = Uint8Array.from(Buffer.from(transactionBase64, 'base64'));
  const sigs = compactU16(tx, 0);
  if (sigs.value < 1) throw new Error('the transaction takes no signature');
  const messageAt = sigs.size + 64 * sigs.value;
  const message = tx.subarray(messageAt);
  if (payerOfMessage(message) !== key.address) throw new Error('the transaction is paid by another wallet');
  tx.set(key.sign(message), sigs.size);
  return Buffer.from(tx).toString('base64');
}

/* ── the board ───────────────────────────────────────────────────────── */

export type Eligibility =
  | { readonly kind: 'eligible' }
  /** Not yet: the board has not seen the position (wait and ask again). */
  | { readonly kind: 'not_holding' }
  /** This account already called this coin. */
  | { readonly kind: 'already' }
  /** The account is limited: stop all callouts until the owner looks (RESTRICTED). */
  | { readonly kind: 'restricted'; readonly code: string }
  /** Slow down (429, COOLDOWN, ATTEMPT_LIMIT). */
  | { readonly kind: 'rate_limited'; readonly code: string }
  /** Any other answer, as received (status and code). */
  | { readonly kind: 'other'; readonly code: string };

export type CreateOutcome =
  | { readonly kind: 'posted'; readonly calloutId: string | null }
  | { readonly kind: 'already' }
  | { readonly kind: 'restricted'; readonly code: string }
  | { readonly kind: 'rate_limited'; readonly code: string }
  | { readonly kind: 'refused'; readonly code: string }
  /** Timed out or a server error: it may be live. Never post this coin again. */
  | { readonly kind: 'unsure'; readonly code: string };

export interface CalloutBoard {
  eligibility(coin: string): Promise<Eligibility>;
  create(coin: string, thesis: string): Promise<CreateOutcome>;
}

export interface CalloutBoardDeps {
  readonly key: CalloutKey;
  readonly fetch: typeof globalThis.fetch;
  readonly now: () => number;
  readonly timeoutMs: number;
  readonly baseUrl?: string;
}

const RESTRICTED = new Set(['RESTRICTED', 'BANNED', 'SUSPENDED', 'ACCOUNT_RESTRICTED']);
const SLOW = new Set(['COOLDOWN', 'ATTEMPT_LIMIT', 'RATE_LIMITED', 'TOO_MANY_REQUESTS']);
const HELD = new Set(['INSUFFICIENT_BALANCE', 'NO_ELIGIBLE_WALLET']);

/** The answer's code word, from the shapes the open clients read (`code`, `error`, `reason.type`, `message`). */
export function codeOf(status: number, body: unknown): string {
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  const reason = typeof b['reason'] === 'object' && b['reason'] !== null ? (b['reason'] as Record<string, unknown>)['type'] : b['reason'];
  for (const v of [b['code'], b['errorCode'], reason, b['error'], b['message']]) {
    if (typeof v === 'string' && /^[A-Z][A-Z_]{2,40}$/.test(v)) return v;
  }
  for (const v of [b['error'], b['message']]) if (typeof v === 'string' && v.trim() !== '') return `${status} ${v.trim().slice(0, 80)}`;
  return String(status);
}

/** The JWT's expiry in ms, from its payload; null when it has none we can read. */
export function tokenExpiryMs(jwt: string): number | null {
  try {
    const part = jwt.split('.')[1];
    if (part === undefined) return null;
    const payload = JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>;
    return typeof payload['exp'] === 'number' ? payload['exp'] * 1000 : null;
  } catch {
    return null;
  }
}

/** The eligibility answer, typed. Exported for the tests. */
export function readEligibility(status: number, body: unknown): Eligibility {
  if (status === 429) return { kind: 'rate_limited', code: '429' };
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  const pre = (typeof b['preflight'] === 'object' && b['preflight'] !== null ? b['preflight'] : {}) as Record<string, unknown>;
  const create = (typeof pre['create'] === 'object' && pre['create'] !== null ? pre['create'] : {}) as Record<string, unknown>;
  const verdict = typeof create['verdict'] === 'string' ? create['verdict'] : null;
  if (status >= 200 && status < 300) {
    if (verdict === 'ELIGIBLE' || (verdict === null && b['eligible'] === true)) return { kind: 'eligible' };
    const reason = typeof b['reason'] === 'object' && b['reason'] !== null ? (b['reason'] as Record<string, unknown>)['type'] : null;
    const code = verdict ?? (typeof reason === 'string' ? reason : 'NOT_ELIGIBLE');
    if (code === 'EXISTING_CALLOUT') return { kind: 'already' };
    if (HELD.has(code)) return { kind: 'not_holding' };
    if (RESTRICTED.has(code)) return { kind: 'restricted', code };
    if (SLOW.has(code)) return { kind: 'rate_limited', code };
    return { kind: 'other', code };
  }
  const code = codeOf(status, body);
  if (RESTRICTED.has(code)) return { kind: 'restricted', code };
  if (SLOW.has(code)) return { kind: 'rate_limited', code };
  return { kind: 'other', code };
}

/** The create answer, typed. Exported for the tests. */
export function readCreate(status: number, body: unknown): CreateOutcome {
  const code = codeOf(status, body);
  if (status >= 200 && status < 300) {
    const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
    const c = (typeof b['callout'] === 'object' && b['callout'] !== null ? b['callout'] : b) as Record<string, unknown>;
    return { kind: 'posted', calloutId: typeof c['calloutId'] === 'string' ? c['calloutId'] : typeof c['id'] === 'string' ? c['id'] : null };
  }
  if (status === 409 || code === 'DUPLICATE_CALLOUT' || code === 'EXISTING_CALLOUT') return { kind: 'already' };
  if (status === 429 || SLOW.has(code)) return { kind: 'rate_limited', code };
  if (RESTRICTED.has(code)) return { kind: 'restricted', code };
  if (status >= 500) return { kind: 'unsure', code };
  return { kind: 'refused', code };
}

async function bodyOf(res: Response): Promise<unknown> {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { message: text.slice(0, 200) };
  }
}

export function calloutBoard(deps: CalloutBoardDeps): CalloutBoard {
  const base = deps.baseUrl ?? CALLOUT_API;
  let token: { readonly jwt: string; readonly untilMs: number } | null = null;

  const headers = (json: boolean): Record<string, string> => ({
    origin: ORIGIN,
    referer: `${ORIGIN}/`,
    accept: 'application/json',
    'x-pump-platform': 'web',
    'x-pump-source': 'WEB',
    ...(json ? { 'content-type': 'application/json' } : {}),
    ...(token === null ? {} : { authorization: `Bearer ${token.jwt}`, cookie: `auth_token=${token.jwt}` }),
  });

  async function login(): Promise<void> {
    const timestamp = deps.now();
    const signature = toBase58(deps.key.sign(new TextEncoder().encode(`Sign in to pump.fun: ${timestamp}`)));
    token = null;
    const res = await deps.fetch(`${base}/auth/login`, { method: 'POST', headers: headers(true), body: JSON.stringify({ address: deps.key.address, signature, timestamp }), signal: AbortSignal.timeout(deps.timeoutMs) });
    const body = await bodyOf(res);
    if (!res.ok) throw new Error(`sign-in refused: ${codeOf(res.status, body)}`);
    const cookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [res.headers.get('set-cookie') ?? ''];
    const fromCookie = cookies.map((c) => /(?:^|;\s*)auth_token=([^;]+)/.exec(c)?.[1] ?? null).find((v) => v !== null) ?? null;
    const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
    const fromBody = [b['access_token'], b['accessToken'], b['token'], b['auth_token']].find((v): v is string => typeof v === 'string' && v.length > 20) ?? null;
    const jwt = fromCookie ?? fromBody;
    if (jwt === null) throw new Error('sign-in answered without a token');
    const exp = tokenExpiryMs(jwt);
    token = { jwt, untilMs: exp === null ? deps.now() + UNKNOWN_EXPIRY_MS : exp - REFRESH_EARLY_MS };
  }

  async function signedIn(): Promise<void> {
    if (token === null || deps.now() >= token.untilMs) await login();
  }

  return {
    async eligibility(coin) {
      await signedIn();
      const ask = () => deps.fetch(`${base}/callout/eligibility/${coin}`, { headers: headers(false), signal: AbortSignal.timeout(deps.timeoutMs) });
      let res = await ask();
      if (res.status === 401) {
        await login();
        res = await ask();
      }
      return readEligibility(res.status, await bodyOf(res));
    },
    async create(coin, thesis) {
      await signedIn();
      const post = () => deps.fetch(`${base}/callout/create`, { method: 'POST', headers: headers(true), body: JSON.stringify({ coinMint: coin, thesis, chainId: CHAIN_ID, version: CREATE_VERSION }), signal: AbortSignal.timeout(deps.timeoutMs) });
      let res: Response;
      try {
        res = await post();
        /* A 401 refuses before anything is stored: the one post that may be sent again. */
        if (res.status === 401) {
          await login();
          res = await post();
        }
      } catch (e) {
        return { kind: 'unsure', code: e instanceof Error && e.name === 'TimeoutError' ? 'timeout' : 'network' };
      }
      return readCreate(res.status, await bodyOf(res));
    },
  };
}

/**
 * Whether the board can be reached from here at all, signed in or not: one unauthenticated read, answered with
 * its status and the start of its body. A 401 means reachable; a 403 page from the edge means blocked.
 */
export async function probeBoard(fetchFn: typeof globalThis.fetch, coin: string, timeoutMs: number, baseUrl: string = CALLOUT_API): Promise<{ readonly status: number; readonly snippet: string }> {
  try {
    const res = await fetchFn(`${baseUrl}/callout/eligibility/${coin}`, { headers: { origin: ORIGIN, referer: `${ORIGIN}/`, accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
    return { status: res.status, snippet: (await res.text()).replace(/\s+/g, ' ').slice(0, 160) };
  } catch (e) {
    return { status: 0, snippet: e instanceof Error ? e.message.slice(0, 160) : 'error' };
  }
}
