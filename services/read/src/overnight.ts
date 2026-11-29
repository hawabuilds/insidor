/**
 * GET /overnight (also /api/overnight) — THE OWNER'S MORNING BRIEFING FEED (the owner, 2026-11-24:
 * an assistant reads it each morning and writes a short briefing: what went viral, whether we caught
 * any of it, and what is not coined yet). One JSON reply, read-only, behind one key.
 *
 *   posts        For You's posts first shown in the window, most viewed first: the post's link,
 *                author, source, views, when it was posted and when For You first had it, and its
 *                coin as the card says — a coin with its ticker, address, launch, whether it launched
 *                after the post, its market cap and last hour as of the card's last write, and our
 *                call on it if we made one; or `not_coined`, `unsure` (several coins share the name,
 *                none is the post's), `not_checked` (the coin check has not run yet), `scam`
 *   narratives   the live narratives by views gained today, each with its post count and its coin or
 *                none: the "not coined yet" list
 *   caught       our own calls (calls.ts) notified inside the window, with the cap we told people, the
 *                peak since and the multiple
 *   runningNow   the running coins strip (running-coins.ts) as the phone shows it now
 *
 * ★ BEHIND A KEY, SET BY THE OWNER (OVERNIGHT_KEY). This is a list of what Insidor found before
 * anyone coined it — the product's own edge — so it is not open like the phone's reads. Unset, the
 * route does not exist (404). The key is taken from `x-api-key`, `authorization: Bearer …` or `?key=`
 * (some assistants can only fetch a URL); it is compared in constant time and never logged. That is
 * why this route is answered in server.ts, before `handle`: `handle` never sees headers.
 *
 * ★ NEVER KEPT BY ANY CACHE BUT OURS. The reply is `no-store` and carries no ETag and no edge header,
 * so Vercel's rewrite cache in front of /api/read cannot hand it to someone without the key. Inside
 * this process one reply per window is kept KEEP_MS, so a key that leaks costs the database at most
 * one read a minute, not one per request.
 *
 * ★ FACTS ONLY, ABSENCES WITH A REASON. Every number is a reading of the world with the moment it was
 * read (`asOf`); a number we do not have is null beside a `why`, never 0. A coin's "launched after
 * the post" is the mint against the post's own timestamp, both facts. No rank key, judge reading or
 * narrative stage is sent.
 *
 * What breaks if changed carelessly: dropping notAdult or the scam check puts posts and coins the
 * owner banned from every surface into a briefing; caching at the edge or sending an ETag lets the
 * edge serve the feed keyless; reading calls with `read('all')` per request instead of the kept list
 * turns a briefing into a 27-second query.
 */

import { createHash, timingSafeEqual } from 'node:crypto';

import { notAdult } from './adult-posts.ts';
import type { CallRow, CallsReply, CallsWindow, Measured } from './calls.ts';
import type { Db, Row } from './queries.ts';
import type { RunningCoins } from './running-coins.ts';
import { verdictOf, type ScamCheck, type ScamHints, type ScamVerdict } from './scam-check.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** The window when the caller names none: one night and the day before it. */
const DEFAULT_HOURS = 24;
const MAX_HOURS = 72;
const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 100;
const NARRATIVES = 15;
/** One reply per window is kept this long: a leaked key cannot turn into a load on the database. */
const KEEP_MS = MINUTE;

export const OVERNIGHT_POSTS_SQL = `
select f.item_id, f.first_shown_at, f.payload_at,
       f.payload ->> 'permalink' as url,
       f.payload ->> 'authorLabel' as author,
       f.payload ->> 'sourceLabel' as source,
       f.payload ->> 'excerpt' as excerpt,
       (f.payload #>> '{reach,v}')::float8 as views,
       (f.payload #>> '{postedAt,at}')::float8 as posted_ms,
       f.payload -> 'coins' as coins
  from public.feed_post f
 where f.feed_id = 'fyp'
   and f.withdrawn_at is null
   and f.payload is not null
   and f.first_shown_at > $1::timestamptz
   and ${notAdult('f.item_id')}
 order by (f.payload #>> '{reach,v}')::float8 desc nulls last, f.item_id
 limit $2`;

export const OVERNIGHT_NARRATIVES_SQL = `
select story_id,
       payload ->> 'title' as title,
       (payload ->> 'postCount')::int as posts,
       (payload #>> '{viewsGainedDay,v}')::float8 as views_today,
       (payload #>> '{viewsTotal,v}')::float8 as views_total,
       (payload #>> '{firstSeenAt,at}')::float8 as first_post_ms,
       payload #>> '{earliestPost,permalink}' as first_post_url,
       payload #>> '{coins,kind}' as coin_kind,
       payload #>> '{coins,coin,ticker}' as ticker,
       payload #>> '{coins,coin,address}' as address
  from public.story_view
 where coalesce((payload ->> 'dead')::boolean, false) = false
   and payload #>> '{provenance,kind}' = 'observed'
 order by (payload #>> '{viewsGainedDay,v}')::float8 desc nulls last, story_id
 limit $1`;

/** Of `$1`, the addresses on our scam list (public.scam_coin, 0178) and why each is there. */
export const OVERNIGHT_SCAM_KINDS_SQL = `select address, kind from public.scam_coin where address = any($1::text[])`;

export interface OvernightDeps {
  readonly db: Db;
  /** OVERNIGHT_KEY. Null: the route does not exist. */
  readonly key: string | null;
  readonly calls?: { read(window: CallsWindow): CallsReply };
  readonly runningCoins?: (db: Db) => Promise<RunningCoins>;
  /** Each coin's scam check (scam-check.ts). Absent: every coin carries `scam: null`, `not_configured`. */
  readonly scamCheck?: ScamCheck;
  readonly now?: () => number;
}

/**
 * Scam checks run at once. Each is several chain calls on the key the phone's Info tab and six other
 * services share: six at once drew the provider's 429 on 24 Nov 2026, two does not.
 */
const CHECKS_AT_ONCE = 2;
/** The longest the feed waits on its scam checks; one still running answers `not_checked_in_time` and keeps going, so the next request has it. */
const CHECK_BUDGET_MS = 45_000;

export interface OvernightReply {
  readonly status: number;
  readonly body: string;
}

const iso = (ms: number | null): string | null => (ms === null || !Number.isFinite(ms) ? null : new Date(ms).toISOString());
const num = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const msOf = (v: unknown): number | null => (v instanceof Date ? v.getTime() : num(v));
/** A card's `{ v }` reading. */
const reading = (m: unknown): number | null => (typeof m === 'object' && m !== null ? num((m as Record<string, unknown>)['v']) : null);
const measured = (m: Measured): { value: number | null; why?: string } => (m.v === null ? { value: null, why: m.why } : { value: m.v });

/** The path this route answers, or null. `/api/read/overnight` reaches this service as `/overnight`. */
export function isOvernightPath(rawUrl: string): boolean {
  const path = (rawUrl.split('?')[0] ?? '').replace(/\/+$/, '');
  return path === '/overnight' || path === '/api/overnight';
}

/** The key the caller sent, from a header or the query. */
export function keyFrom(rawUrl: string, headers: Readonly<Record<string, string | string[] | undefined>>): string | null {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const header = one(headers['x-api-key']);
  if (header !== undefined && header !== '') return header.trim();
  const auth = one(headers['authorization']);
  if (auth !== undefined && /^bearer\s+/i.test(auth)) return auth.replace(/^bearer\s+/i, '').trim();
  return new URLSearchParams(rawUrl.split('?')[1] ?? '').get('key');
}

/** Constant time over the digests, so neither the key's length nor its prefix leaks through timing. */
export function keyMatches(given: string | null, expected: string): boolean {
  if (given === null) return false;
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

function bounded(raw: string | null, fallback: number, max: number): number | null {
  if (raw === null) return fallback;
  if (!/^\d+$/.test(raw)) return null;
  const n = parseInt(raw, 10);
  return n >= 1 && n <= max ? n : null;
}

type CallFacts = {
  caughtAt: string | null;
  launchedToCaughtMin: number | null;
  capWhenCaughtUsd: number | null;
  peakCapUsd: { value: number | null; why?: string };
  multiple: { value: number | null; why?: string };
};

function callFacts(c: CallRow): CallFacts {
  return {
    caughtAt: iso(c.notifiedAt),
    launchedToCaughtMin: Math.round((c.notifiedAt - c.mintedAt) / MINUTE),
    capWhenCaughtUsd: c.startUsd.v ?? c.notifiedCapUsd,
    peakCapUsd: measured(c.peakUsd),
    multiple: measured(c.multiple),
  };
}

/** One post's coin, as its card says it. */
function coinOf(
  coins: unknown,
  postedMs: number | null,
  asOfMs: number | null,
  scams: ReadonlySet<string>,
  calls: ReadonlyMap<string, CallRow>,
  running: ReadonlySet<string>,
): Record<string, unknown> {
  const c = (typeof coins === 'object' && coins !== null ? coins : {}) as Record<string, unknown>;
  const kind = str(c['kind']);
  if (kind === 'none') return { status: 'not_coined' };
  if (kind === 'unsure') return { status: 'unsure', why: 'several coins share the name; none is clearly this post’s' };
  if (kind !== 'one' && kind !== 'matched') return { status: 'not_checked' };
  const coin = (typeof c['coin'] === 'object' && c['coin'] !== null ? c['coin'] : {}) as Record<string, unknown>;
  const address = str(coin['address']);
  if (address === null) return { status: 'not_checked' };
  if (scams.has(address)) return { status: 'scam' };
  const minted = reading(coin['mintedAt']) ?? num((coin['mintedAt'] as Record<string, unknown> | undefined)?.['at']);
  const call = calls.get(address);
  return {
    status: 'coined',
    ticker: str(coin['ticker']),
    address,
    launchpad: str(coin['venueLabel']),
    launchedAt: iso(minted),
    launchedAfterPost: minted === null || postedMs === null ? null : minted > postedMs,
    postToLaunchMin: minted === null || postedMs === null ? null : Math.round((minted - postedMs) / MINUTE),
    market: {
      asOf: iso(asOfMs),
      marketCapUsd: reading(coin['marketCapUsd']),
      volume1hUsd: reading(coin['volume1hUsd']),
      trades1h: reading(coin['trades1h']),
      change24hPct: reading(coin['priceChange24h']),
    },
    onRunningStripNow: running.has(address),
    ourCall: call === undefined ? null : callFacts(call),
  };
}

/** A verdict as the reply carries it; a coin with no verdict says why. */
function verdictWire(v: ScamVerdict | undefined): ScamVerdict {
  return v ?? { scam: null, scamScore: null, scamReasons: [], scamNotChecked: ['not_configured'], scamCheckedAt: new Date().toISOString() };
}

/**
 * Every asked check, CHECKS_AT_ONCE at a time, within CHECK_BUDGET_MS. A coin on our list needs no chain
 * read: its verdict is the list's. A check still running at the budget is answered `not_checked_in_time`
 * and left to finish into the check's own cache.
 */
async function checkAll(asks: ReadonlyMap<string, { address: string; hints: ScamHints }>, check: ScamCheck | undefined, atMs: number): Promise<Map<string, ScamVerdict>> {
  const out = new Map<string, ScamVerdict>();
  for (const [id, { hints }] of asks) if (hints.listed === true) out.set(id, verdictOf(null, null, hints, atMs));
  if (check === undefined) return out;
  const queue = [...asks.entries()].filter(([id]) => !out.has(id));
  const worker = async () => {
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      const [id, { address, hints }] = next;
      out.set(id, await check(address, hints));
    }
  };
  const all = Promise.all(Array.from({ length: CHECKS_AT_ONCE }, worker));
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([all, new Promise((resolve) => (timer = setTimeout(resolve, CHECK_BUDGET_MS)))]);
  clearTimeout(timer);
  for (const id of asks.keys()) {
    if (!out.has(id)) out.set(id, { scam: null, scamScore: null, scamReasons: [], scamNotChecked: ['not_checked_in_time'], scamCheckedAt: new Date(atMs).toISOString() });
  }
  return new Map(out);
}

export function createOvernight(deps: OvernightDeps) {
  const now = deps.now ?? Date.now;
  const kept = new Map<string, { at: number; reply: OvernightReply }>();

  async function build(hours: number, limit: number): Promise<OvernightReply> {
    const at = now();
    const from = at - hours * HOUR;
    const [postRows, narrativeRows, running] = await Promise.all([
      deps.db.query(OVERNIGHT_POSTS_SQL, [new Date(from).toISOString(), limit]),
      deps.db.query(OVERNIGHT_NARRATIVES_SQL, [NARRATIVES]),
      deps.runningCoins === undefined ? Promise.resolve(null) : deps.runningCoins(deps.db),
    ]);

    const callsReply = deps.calls?.read('week') ?? null;
    const callRows = callsReply !== null && callsReply.state === 'ready' ? callsReply.rows : [];
    const callsByAddress = new Map(callRows.map((c) => [c.address, c]));
    const runningSet = new Set((running?.coins ?? []).map((c) => c.address));

    const cardAddress = (r: Row): string | null => {
      const coins = r['coins'] as Record<string, unknown> | null;
      const coin = coins?.['coin'] as Record<string, unknown> | undefined;
      return str(coin?.['address']);
    };
    const addresses = [...postRows.map(cardAddress), ...narrativeRows.map((r) => str(r['address']))].filter((a): a is string => a !== null);
    /* Our scam list with why each coin is on it; the same table scam-coins.ts reads, failing the same way. */
    const scamKinds = new Map(
      (addresses.length === 0 ? [] : await deps.db.query(OVERNIGHT_SCAM_KINDS_SQL, [[...new Set(addresses), ...callRows.map((c) => c.address), ...(running?.coins ?? []).map((c) => c.address)]])).map((r) => [String(r['address']), str(r['kind'])] as const),
    );
    const scams = new Set(scamKinds.keys());

    const posts = postRows.map((r) => {
      const postedMs = num(r['posted_ms']);
      return {
        url: str(r['url']),
        author: str(r['author']),
        source: str(r['source']),
        text: str(r['excerpt']),
        views: num(r['views']),
        viewsAsOf: iso(msOf(r['payload_at'])),
        postedAt: iso(postedMs),
        onInsidorAt: iso(msOf(r['first_shown_at'])),
        coin: coinOf(r['coins'], postedMs, msOf(r['payload_at']), scams, callsByAddress, runningSet),
      };
    });

    const narratives = narrativeRows.map((r) => {
      const address = str(r['address']);
      const kind = str(r['coin_kind']);
      const coin =
        kind === 'one' && address !== null
          ? scams.has(address)
            ? { status: 'scam' }
            : { status: 'coined', ticker: str(r['ticker']), address }
          : kind === 'none'
            ? { status: 'not_coined' }
            : { status: 'not_checked' };
      return {
        title: str(r['title']),
        posts: num(r['posts']),
        viewsToday: num(r['views_today']),
        viewsTotal: num(r['views_total']),
        firstPostAt: iso(num(r['first_post_ms'])),
        firstPostUrl: str(r['first_post_url']),
        coin,
      };
    });

    const caught =
      callsReply === null
        ? { list: null, why: 'not_configured' }
        : callsReply.state !== 'ready'
          ? { list: null, why: 'counting' }
          : {
              list: callRows
                .filter((c) => c.notifiedAt >= from)
                .map((c) => ({ ticker: c.ticker, address: c.address, launchedAt: iso(c.mintedAt), ...callFacts(c) })),
            };

    /* ★ The scam check on every coin the reply names (scam-check.ts), additive: each coin keeps every field
       it had and gains scam, scamScore, scamReasons, scamNotChecked, scamCheckedAt. A post's coin the check
       calls a scam becomes status "scam" with its fields kept; one on our list was "scam" already. */
    const asks = new Map<string, { address: string; hints: ScamHints }>();
    const ask = (address: string, hints: ScamHints): string => {
      const id = `${address}|${hints.listed === true ? 1 : 0}|${hints.listedAs ?? ''}|${hints.thinTrading === true ? 1 : 0}|${hints.liquidityUsd ?? ''}`;
      asks.set(id, { address, hints });
      return id;
    };
    const postAsks = postRows.map((r, i) => {
      const address = cardAddress(r);
      const status = posts[i]?.coin['status'];
      if (address === null || (status !== 'coined' && status !== 'scam')) return null;
      const call = callsByAddress.get(address);
      const coin = ((r['coins'] as Record<string, unknown> | null)?.['coin'] ?? {}) as Record<string, unknown>;
      return ask(address, { listed: scams.has(address), listedAs: scamKinds.get(address) ?? null, thinTrading: call?.multiple.v === null && call.multiple.why === 'thin_trading', liquidityUsd: reading(coin['liquidityUsd']) });
    });
    const caughtAsks = (caught.list ?? []).map((c) => ask(c.address, { thinTrading: c.multiple.value === null && c.multiple.why === 'thin_trading' }));
    const runningAsks = (running?.coins ?? []).map((c) => ask(c.address, {}));
    const verdicts = await checkAll(asks, deps.scamCheck, at);
    const withVerdict = <T extends object>(row: T, id: string | null): T => (id === null ? row : { ...row, ...verdictWire(verdicts.get(id)) });
    posts.forEach((p, i) => {
      const id = postAsks[i] ?? null;
      if (id === null) return;
      const verdict = verdicts.get(id);
      p.coin = { ...p.coin, ...verdictWire(verdict), ...(verdict?.scam === true ? { status: 'scam' } : {}) };
    });
    const caughtOut = caught.list === null ? caught : { list: caught.list.map((c, i) => withVerdict(c, caughtAsks[i] ?? null)) };
    const runningOut = running === null ? null : running.coins.map((c, i) => withVerdict({ ticker: c.ticker, address: c.address, marketCapUsd: c.marketCapUsd, volume1hUsd: c.volume1hUsd, trades1h: c.trades1h, change24hPct: c.change24hPct }, runningAsks[i] ?? null));

    const coinStatus = (s: string) => posts.filter((p) => p.coin['status'] === s).length;
    const body = {
      generatedAt: iso(at),
      window: { hours, from: iso(from), to: iso(at) },
      summary: {
        posts: posts.length,
        coined: coinStatus('coined'),
        coinedAfterPost: posts.filter((p) => p.coin['launchedAfterPost'] === true).length,
        notCoined: coinStatus('not_coined'),
        unsure: coinStatus('unsure'),
        notChecked: coinStatus('not_checked'),
        caught: caught.list === null ? null : caught.list.length,
        caughtTwoXOrMore: caught.list === null ? null : caught.list.filter((c) => (c.multiple.value ?? 0) >= 2).length,
      },
      posts,
      narratives,
      caught: caughtOut,
      runningNow: runningOut,
    };
    return { status: 200, body: JSON.stringify(body) };
  }

  /** The reply for one request, or null when the route is not configured (the caller answers 404). */
  return async function answer(rawUrl: string, headers: Readonly<Record<string, string | string[] | undefined>>): Promise<OvernightReply | null> {
    if (deps.key === null) return null;
    if (!keyMatches(keyFrom(rawUrl, headers), deps.key)) return { status: 401, body: '{"error":"unauthorized"}' };
    const q = new URLSearchParams(rawUrl.split('?')[1] ?? '');
    const hours = bounded(q.get('hours'), DEFAULT_HOURS, MAX_HOURS);
    const limit = bounded(q.get('limit'), DEFAULT_LIMIT, MAX_LIMIT);
    if (hours === null || limit === null) return { status: 400, body: '{"error":"bad request"}' };
    const id = `${hours}:${limit}`;
    const had = kept.get(id);
    if (had !== undefined && now() - had.at < KEEP_MS) return had.reply;
    const reply = await build(hours, limit);
    kept.set(id, { at: now(), reply });
    return reply;
  };
}
