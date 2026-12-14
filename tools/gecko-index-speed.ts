/**
 * `node --env-file=.env.local --experimental-strip-types tools/gecko-index-speed.ts [--minutes 90] [--out file.jsonl]`
 * `node --experimental-strip-types tools/gecko-index-speed.ts --summarize file.jsonl`
 *
 * HOW FAST COINGECKO'S ONCHAIN DATA (GECKOTERMINAL) KNOWS A BRAND-NEW SOLANA COIN, measured against
 * our own launch clock. The question is asked for the hackathon write-up and the vendor feedback: when a
 * coin is minted, how long until the token endpoint has a price and a pool, until `/info` carries a GT
 * score, and until it carries a holder count. Nothing in the product reads this; it is a one-off
 * measurement that can be re-run, and its raw log is kept so the numbers can be recomputed.
 *
 * ★ THE CLOCK IS OURS, NOT THE VENDOR'S. A coin's start is `public.asset.minted_at` as chainwatch's
 * launch socket recorded it, and only rows whose bound is ±5 s (`minted_at_bound_s <= 5`) are enrolled.
 * The listing backfill rows carry a ±300 s bound; mixing them in would put a five-minute error bar on a
 * number whose answer may be seconds. The vendor's own `pool_created_at` is never used as the start: it
 * is the chain's time, and the question is when the vendor KNEW, not when the pool was born.
 *
 * ★ EVERY ANSWER IS AN INTERVAL. A poll only proves "not yet at the last miss, there by the first hit".
 * The log keeps both, and the summary reports the first hit (the conservative figure) with the last miss
 * beside it. A coin first checked after it was already indexed has no lower bound: it is reported as
 * "by age X", never as X. A coin never seen by the end of its window is "not indexed in N min", never a
 * time — it does not enter the median, and how many there were is printed beside it.
 *
 * ★ FREE, KEYLESS, AND PACED AT ONE REQUEST EVERY 12 s. This reads api.geckoterminal.com with no key.
 * The paid CoinGecko key in .env.local is shared with the live site and is never read here. Twelve
 * seconds per request is the pace that ran clean for hours on 14 November (tools/call-history.ts); the
 * stated free limit is higher but 429s arrive far below it. A 429 is logged and the coin's check is
 * simply not counted — a refused read is an outage, not a miss. To get 60+ coins under five requests a
 * minute, price checks go through the multi-token endpoint, 30 coins a request.
 *
 * ★ READ-ONLY ON THE DATABASE. Each read is its own `begin read only` transaction; nothing is SET on
 * the session (the pooler shares sessions — a session SET once broke the runner's writes).
 *
 * Cohorts:
 *   fresh-random   live-socket launches, a random few each minute, enrolled under 12 s after mint (our socket's own lag is ~5 s).
 *   fresh-notable  launches under 15 min old that already traded (our trade minutes) or that we pushed.
 *   recent-notable at start: up to 40 coins minted 1–2 h ago that we pushed or that traded most. One
 *                  check each — these say only "indexed by age X", since we were not watching at mint.
 *
 * What breaks if changed carelessly: PACE_MS (429s, and a burst can cool the address for minutes) and the
 * ±5 s enrolment filter (the clock silently gains a five-minute error).
 */

import { appendFileSync, readFileSync } from 'node:fs';
import process from 'node:process';

import { createPool, DB_ROLE } from '../store/src/index.ts';

const BASE = 'https://api.geckoterminal.com/api/v2/networks/solana/tokens';
/** Every request, not every coin (see the header). */
const PACE_MS = 12_000;
/** The multi-token endpoint's documented ceiling. */
const MULTI_MAX = 30;
const ENROL_EVERY_MS = 60_000;
/** Random fresh coins enrolled per enrolment round. */
const RANDOM_PER_ROUND = 2;
/** A coin is followed this long after its mint, then called "not indexed in the window". */
const WINDOW_MIN = 60;
/** Fresh launches that already moved this much SOL (or this many buys) count as notable. */
const NOTABLE_SOL = 3;
const NOTABLE_BUYS = 30;
const NOTABLE_MAX = 40;
const RECENT_MAX = 40;

type Cohort = 'fresh-random' | 'fresh-notable' | 'recent-notable';
type What = 'price' | 'info' | 'holders';

interface Coin {
  readonly mint: string;
  readonly cohort: Cohort;
  readonly mintedMs: number;
  /** For each thing measured: when it was last missing, when it was first there. */
  readonly last: Partial<Record<What, number>>;
  readonly hit: Partial<Record<What, number>>;
  readonly next: Record<What, number>;
}

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* ─────────────────────────── summary (also usable alone on a saved log) ─────────────────────────── */

interface Ev { t: number; kind: string; mint?: string; cohort?: Cohort; mintedMs?: number; what?: What; found?: boolean; status?: number; endpoint?: string; n?: number; detail?: unknown }

function pct(xs: readonly number[], p: number): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.max(0, Math.min(s.length - 1, Math.ceil(p * s.length) - 1))] ?? null;
}
const fmt = (s: number | null): string => (s === null ? '—' : s < 120 ? `${Math.round(s)} s` : `${(s / 60).toFixed(1)} min`);

function summarize(events: readonly Ev[]): string {
  const coins = new Map<string, { cohort: Cohort; mintedMs: number; enrolMs: number; last: Partial<Record<What, number>>; hit: Partial<Record<What, number>>; lastCheck: number }>();
  for (const e of events) {
    if (e.kind === 'enrol' && e.mint && e.cohort && e.mintedMs !== undefined) coins.set(e.mint, { cohort: e.cohort, mintedMs: e.mintedMs, enrolMs: e.t, last: {}, hit: {}, lastCheck: e.t });
    if (e.kind === 'check' && e.mint && e.what) {
      const c = coins.get(e.mint);
      if (!c) continue;
      c.lastCheck = Math.max(c.lastCheck, e.t);
      if (e.found) { if (c.hit[e.what] === undefined) c.hit[e.what] = e.t; }
      else if (c.hit[e.what] === undefined) c.last[e.what] = e.t;
    }
  }
  const reqs = events.filter((e) => e.kind === 'req');
  const byStatus = new Map<number, number>();
  for (const r of reqs) byStatus.set(r.status ?? 0, (byStatus.get(r.status ?? 0) ?? 0) + 1);
  const probes = events.filter((e) => e.kind === 'probe');
  const t0 = events[0]?.t ?? 0;
  const t1 = events.at(-1)?.t ?? 0;
  const out: string[] = [];
  out.push(`Run ${new Date(t0).toISOString()} → ${new Date(t1).toISOString()} (${((t1 - t0) / 60_000).toFixed(0)} min), ${reqs.length} requests: ${[...byStatus].map(([s, n]) => `${s}×${n}`).join(', ')}.`);
  for (const p of probes) out.push(`Probe ${p.endpoint}: HTTP ${p.status}.`);
  for (const cohort of ['fresh-random', 'fresh-notable', 'recent-notable'] as const) {
    const cs = [...coins.values()].filter((c) => c.cohort === cohort);
    if (cs.length === 0) continue;
    out.push('', `## ${cohort} — ${cs.length} coins`);
    if (cohort === 'recent-notable') {
      const ages = cs.map((c) => (c.enrolMs - c.mintedMs) / 1000);
      out.push(`Checked once at age ${fmt(pct(ages, 0.5))} median (${fmt(Math.min(...ages))}–${fmt(Math.max(...ages))}).`);
    }
    for (const what of ['price', 'info', 'holders'] as const) {
      const firstHit: number[] = [];
      const lastMiss: number[] = [];
      let leftCensored = 0;
      let never = 0;
      let notAsked = 0;
      for (const c of cs) {
        const h = c.hit[what];
        if (h !== undefined) {
          firstHit.push((h - c.mintedMs) / 1000);
          const l = c.last[what];
          if (l === undefined) leftCensored += 1; else lastMiss.push((l - c.mintedMs) / 1000);
        } else if (c.last[what] !== undefined) never += 1;
        else notAsked += 1;
      }
      const asked = cs.length - notAsked;
      out.push(`- ${what}: ${firstHit.length} of ${asked} asked were found. First hit after mint: median ${fmt(pct(firstHit, 0.5))}, p90 ${fmt(pct(firstHit, 0.9))}, fastest ${fmt(pct(firstHit, 0))}, slowest ${fmt(pct(firstHit, 1))}. ` +
        `Last miss before it (lower bound, ${lastMiss.length} coins): median ${fmt(pct(lastMiss, 0.5))}, p90 ${fmt(pct(lastMiss, 0.9))}. ` +
        `${leftCensored} already there at the first look (time is an upper bound only); ${never} never seen while watched` +
        (cohort === 'recent-notable' ? '.' : ` (up to ${WINDOW_MIN} min after mint).`) + (notAsked ? ` ${notAsked} not asked (an earlier step never came).` : ''));
    }
  }
  return out.join('\n');
}

if (arg('summarize')) {
  const lines = readFileSync(arg('summarize') as string, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Ev);
  console.log(summarize(lines));
  process.exit(0);
}

/* ─────────────────────────────────────────── the run ─────────────────────────────────────────── */

const RUN_MIN = Number(arg('minutes') ?? 90);
/* Enrolment stops early enough that every fresh coin is watched for its whole window. */
const ENROL_MIN = Math.max(5, RUN_MIN - WINDOW_MIN);
const OUT = arg('out') ?? `gecko-index-speed-${new Date().toISOString().slice(0, 16).replace(/:/g, '')}.jsonl`;
const log = (e: Omit<Ev, 't'>): void => appendFileSync(OUT, `${JSON.stringify({ t: Date.now(), ...e })}\n`);

const pool = createPool(DB_ROLE.internal, { env: { DATABASE_URL_INTERNAL: process.env['DATABASE_URL_INTERNAL'] || process.env['DATABASE_URL'] }, applicationName: 'insidor-gecko-index-speed', max: 1 });

async function readOnly<T>(sql: string, params: readonly unknown[]): Promise<T[]> {
  const client = await pool.connect();
  try {
    await client.query('begin read only');
    const r = await client.query(sql, params as unknown[]);
    await client.query('commit');
    return r.rows as T[];
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

let lastReq = 0;
async function gecko(path: string, endpoint: string, n: number): Promise<{ status: number; body: unknown }> {
  const wait = lastReq + PACE_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastReq = Date.now();
  try {
    const res = await fetch(`${BASE}${path}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
    const body: unknown = res.status === 200 ? await res.json() : await res.text().catch(() => '');
    log({ kind: 'req', endpoint, status: res.status, n });
    return { status: res.status, body };
  } catch (err) {
    log({ kind: 'req', endpoint, status: 0, n, detail: String(err) });
    return { status: 0, body: null };
  }
}

const coins = new Map<string, Coin>();
function enrol(mint: string, cohort: Cohort, mintedMs: number, detail?: unknown): void {
  if (coins.has(mint)) return;
  const now = Date.now();
  coins.set(mint, { mint, cohort, mintedMs, last: {}, hit: {}, next: { price: now, info: Infinity, holders: Infinity } });
  log({ kind: 'enrol', mint, cohort, mintedMs, detail });
}

/** Re-check sooner while a coin is young, so the interval around a young coin's answer stays narrow. */
const gap = (ageMin: number): number => (ageMin < 10 ? 30_000 : ageMin < 30 ? 180_000 : 300_000);

function record(c: Coin, what: What, found: boolean, detail?: unknown): void {
  if (c.hit[what] !== undefined) return;
  const now = Date.now();
  log({ kind: 'check', mint: c.mint, what, found, detail });
  if (found) {
    c.hit[what] = now;
    c.next[what] = Infinity;
    if (what === 'price') c.next.info = now;
    if (what === 'info') c.next.holders = now;
  } else {
    c.last[what] = now;
    c.next[what] = c.cohort === 'recent-notable' ? Infinity : now + gap((now - c.mintedMs) / 60_000);
  }
}

/* A recent coin is asked once per step (a miss sets its next check to never); a fresh one for its window. */
const live = (c: Coin, now: number): boolean => c.cohort === 'recent-notable' || now - c.mintedMs < WINDOW_MIN * 60_000;

async function priceBatch(batch: Coin[]): Promise<void> {
  const r = await gecko(`/multi/${batch.map((c) => c.mint).join(',')}?include=top_pools`, 'multi', batch.length);
  if (r.status !== 200 && r.status !== 404) return; // an outage, not a miss
  const data = (r.body as { data?: { attributes?: { address?: string; price_usd?: string | null }; relationships?: { top_pools?: { data?: unknown[] } } }[] } | null)?.data ?? [];
  const seen = new Map(data.map((d) => [d.attributes?.address ?? '', d]));
  for (const c of batch) {
    const d = seen.get(c.mint);
    const price = d?.attributes?.price_usd ?? null;
    const pools = d?.relationships?.top_pools?.data?.length ?? 0;
    record(c, 'price', price !== null && pools > 0, d ? { listed: true, price, pools } : undefined);
  }
}

/** One /info read answers both the GT score and the holder count. */
async function infoCheck(c: Coin): Promise<void> {
  const r = await gecko(`/${c.mint}/info`, 'info', 1);
  if (r.status !== 200 && r.status !== 404) return;
  const a = (r.body as { data?: { attributes?: { gt_score?: number | null; holders?: { count?: number | null } } } } | null)?.data?.attributes;
  const score = a?.gt_score ?? null;
  const holders = a?.holders?.count ?? null;
  if (c.hit.info === undefined) record(c, 'info', score !== null, { score });
  if (c.hit.info !== undefined) record(c, 'holders', holders !== null, { holders });
}

async function enrolRound(started: number): Promise<void> {
  const now = Date.now();
  if (now - started < ENROL_MIN * 60_000) {
    const fresh = await readOnly<{ address: string; ms: string }>(
      `select address, (extract(epoch from minted_at) * 1000)::bigint::text ms from public.asset
        where chain = 'solana' and minted_at_bound_s <= 5 and minted_at > now() - interval '12 seconds'
        order by random() limit $1`,
      [RANDOM_PER_ROUND * 3],
    );
    let added = 0;
    for (const f of fresh) if (!coins.has(f.address) && added < RANDOM_PER_ROUND) { enrol(f.address, 'fresh-random', Number(f.ms)); added += 1; }
    const notableCount = [...coins.values()].filter((c) => c.cohort === 'fresh-notable').length;
    if (notableCount < NOTABLE_MAX) {
      const hot = await readOnly<{ address: string; ms: string; sol: string; buys: string; picked: boolean }>(
        `with a as (select address, minted_at from public.asset
                     where chain = 'solana' and minted_at_bound_s <= 5 and minted_at > now() - interval '15 minutes'),
              t as (select t.address, sum(t.buy_sol + t.sell_sol) sol, sum(t.buys) buys from internal.coin_trade_minute t
                     join a using (address) group by 1),
              p as (select distinct coalesce(nullif(facts ->> 'address', ''), subject) address from people.alert
                     where kind = 'coin_picked' and at > now() - interval '20 minutes')
         select a.address, (extract(epoch from a.minted_at) * 1000)::bigint::text ms, coalesce(t.sol, 0)::text sol,
                coalesce(t.buys, 0)::text buys, (p.address is not null) picked
           from a left join t using (address) left join p using (address)
          where p.address is not null or t.sol >= $1 or t.buys >= $2`,
        [NOTABLE_SOL, NOTABLE_BUYS],
      );
      for (const h of hot.slice(0, NOTABLE_MAX - notableCount)) enrol(h.address, 'fresh-notable', Number(h.ms), { sol: Number(h.sol), buys: Number(h.buys), picked: h.picked });
    }
  }
}

async function main(): Promise<void> {
  const started = Date.now();
  console.log(`gecko-index-speed: ${RUN_MIN} min, enrolling for ${ENROL_MIN} min, log ${OUT}`);

  const recent = await readOnly<{ address: string; ms: string; sol: string; picked: boolean }>(
    `with a as (select address, minted_at from public.asset
                 where chain = 'solana' and minted_at_bound_s <= 5 and minted_at between now() - interval '2 hours' and now() - interval '1 hour'),
          t as (select t.address, sum(t.buy_sol + t.sell_sol) sol from internal.coin_trade_minute t join a using (address) group by 1),
          p as (select distinct coalesce(nullif(facts ->> 'address', ''), subject) address from people.alert
                 where kind = 'coin_picked' and at > now() - interval '3 hours')
     select a.address, (extract(epoch from a.minted_at) * 1000)::bigint::text ms, coalesce(t.sol, 0)::text sol, (p.address is not null) picked
       from a left join t using (address) left join p using (address)
      where p.address is not null or t.sol > 0
      order by (p.address is not null) desc, t.sol desc nulls last limit $1`,
    [RECENT_MAX],
  );
  for (const r of recent) enrol(r.address, 'recent-notable', Number(r.ms), { sol: Number(r.sol), picked: r.picked });

  /* Top traders and top holders: asked once, keyless, to record whether the free host serves them at all. */
  const probeMint = recent[0]?.address;
  if (probeMint) {
    for (const ep of ['top_traders', 'top_holders'] as const) {
      const r = await gecko(`/${probeMint}/${ep}`, ep, 1);
      log({ kind: 'probe', endpoint: ep, status: r.status });
    }
  }

  let nextEnrol = 0;
  while (Date.now() - started < RUN_MIN * 60_000) {
    const now = Date.now();
    if (now >= nextEnrol) {
      nextEnrol = now + ENROL_EVERY_MS;
      await enrolRound(started).catch((err) => log({ kind: 'db-error', detail: String(err) }));
    }
    const all = [...coins.values()].filter((c) => live(c, now));
    /* Priority: price for fresh coins (one request covers 30), then info, then holders, then the recent cohort. */
    const duePrice = all.filter((c) => c.cohort !== 'recent-notable' && c.hit.price === undefined && c.next.price <= now).sort((a, b) => a.next.price - b.next.price);
    const dueRecentPrice = all.filter((c) => c.cohort === 'recent-notable' && c.hit.price === undefined && c.next.price <= now);
    const dueInfo = all.filter((c) => c.hit.price !== undefined && c.hit.info === undefined && c.next.info <= now).sort((a, b) => a.next.info - b.next.info);
    const dueHolders = all.filter((c) => c.hit.info !== undefined && c.hit.holders === undefined && c.next.holders <= now).sort((a, b) => a.next.holders - b.next.holders);
    const freshFirst = (xs: Coin[]) => [...xs.filter((c) => c.cohort !== 'recent-notable'), ...xs.filter((c) => c.cohort === 'recent-notable')];
    if (duePrice.length > 0) await priceBatch(duePrice.slice(0, MULTI_MAX));
    else if (dueRecentPrice.length > 0) await priceBatch(dueRecentPrice.slice(0, MULTI_MAX));
    else if (freshFirst(dueInfo)[0]) await infoCheck(freshFirst(dueInfo)[0] as Coin);
    else if (freshFirst(dueHolders)[0]) await infoCheck(freshFirst(dueHolders)[0] as Coin);
    else await sleep(2_000);
  }
  await pool.end();
  const lines = readFileSync(OUT, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Ev);
  console.log(summarize(lines));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
