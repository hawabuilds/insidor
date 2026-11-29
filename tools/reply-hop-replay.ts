/**
 * `node --env-file=.env.local --experimental-strip-types tools/reply-hop-replay.ts [--coin <mint>] [--thread <reply id>=<first post id>]`
 *
 * ONE COIN'S LAUNCH, REPLAYED THROUGH THE COIN-LINK STEP'S REPLY HOP (core match/coin-origin.ts
 * `promoPointsAt` 'reply', 0197): which post the coin's link would have named, whether we held that
 * post and the judge had passed it before the launch, when the coin first stood over the running
 * bar a pick needs, and what we actually did with the coin. Default coin: $JaoJiu (25 Nov 2026),
 * which named a @grok reply under @khaokheowzoo's baby-hippo post and reached the Tape at 09:02 at
 * $210k, 141 minutes after its launch.
 *
 * Its own tool, not a golden case: golden replays For You's frame (tools/golden.ts), and a coin's
 * link is decided seconds after its launch by the runner, before any frame. Run it beside
 * `pnpm golden` when the coin-link step or core coin-origin changes.
 *
 * ★ READ-ONLY AND FREE. It reads our own tables in a read-only transaction and asks no source. A
 * reply's thread comes from internal.post_thread (0197); for a launch before 0197 there is no row,
 * and `--thread <reply>=<first post>` states it (checked once by hand for $JaoJiu's reply: the source
 * names 2125478838293651888 as its conversation). Without either the reply is reported as unknown,
 * never guessed.
 *
 * ★ THE PICK TIME IS A BOUND, NOT A REPLAY OF THE PICK. The earliest minute the coin stood at
 * `oneCoin.minCapUsd` with `oneCoin.minUniqueBuyers` buyers in our trades is the soonest any pick
 * could be made; the pick the runner really made for the same coin on another post (when it made
 * one) is the latest. The rivals' lead test is not re-run here.
 *
 * What breaks if changed carelessly: the reach readings must be those at or before the launch, as
 * the step saw them; a later reading would follow posts the step could not have followed.
 */

import process from 'node:process';

import { DEFAULT_POLICY } from '../contracts/src/policy.ts';
import { promoFollows, promoPointsAt } from '../core/src/match/coin-origin.ts';
import { createPool, DB_ROLE } from '../store/src/index.ts';

const P = DEFAULT_POLICY;
const JAOJIU = '2UyrvgCRXiEwiKRVk96gs6B4myrBHZAfcLyMVLE8vSCy';
/* A pump-style launch mints a billion tokens: a minute candle's dollars a token × this is the cap. */
const SUPPLY = 1_000_000_000;

const args = process.argv.slice(2);
const value = (name: string): string | null => {
  const i = args.indexOf(name);
  return i >= 0 ? (args[i + 1] ?? null) : null;
};
const coin = value('--coin') ?? JAOJIU;
const stated = new Map<string, string>();
const t = value('--thread');
if (t !== null) {
  const [reply, first] = t.split('=');
  if (reply !== undefined && first !== undefined) stated.set(reply.includes(':') ? reply : `x:${reply}`, first.includes(':') ? first : `x:${first}`);
} else if (coin === JAOJIU) stated.set('x:2125479916686675995', 'x:2125478838293651888');

const url = process.env.DATABASE_URL_SERVICE ?? process.env.DATABASE_URL;
if (url === undefined) throw new Error('reply-hop-replay: DATABASE_URL_SERVICE or DATABASE_URL is needed');
const pool = createPool(DB_ROLE.service, { applicationName: 'reply-hop-replay', statementTimeoutMs: 120_000, env: { DATABASE_URL_SERVICE: url } } as never);
/* One client, one read-only transaction: never a session SET on the pooler. */
const db = await pool.connect();
await db.query('begin read only');

const q = async <T>(sql: string, params: unknown[] = []): Promise<T[]> => (await db.query(sql, params)).rows as T[];
const hhmm = (d: Date | string | null) => (d === null ? '—' : new Date(d).toISOString().slice(11, 19));
const usd = (n: number | null) => (n === null ? '—' : `$${Math.round(n).toLocaleString('en-US')}`);
const minsAfter = (a: Date | string | null, b: Date | string) => (a === null ? '—' : `${Math.round((new Date(a).getTime() - new Date(b).getTime()) / 60_000)} min`);

try {
  const [asset] = await q<{ symbol: string; minted_at: Date }>(`select symbol, minted_at from public.asset where address = $1`, [coin]);
  if (asset === undefined) throw new Error(`reply-hop-replay: no coin ${coin}`);
  const launch = asset.minted_at;
  console.log(`$${asset.symbol} ${coin}\n  launched ${hhmm(launch)} UTC`);

  const links = await q<{ item_id: string; found_at: Date }>(
    `select source || ':' || source_item_id as item_id, found_at from internal.coin_post_link where address = $1 order by found_at`,
    [coin],
  );
  if (links.length === 0) console.log('  names no post: the reply hop has nothing to follow');

  /* Before 0197 is applied there is no thread table: every reply's thread is then unknown or stated. */
  const [kept] = await q<{ t: string | null }>(`select to_regclass('internal.post_thread')::text as t`);
  const threadSql = kept?.t ? '(select t.thread_of from internal.post_thread t where t.item_id = i.item_id)' : 'null::text';

  /* The facts the step had at the launch: the post, its media, its newest reach at or before the launch. */
  const facts = async (id: string) => {
    const [r] = await q<{ item_id: string; author_key: string; first_seen_at: Date; rebroadcast_of: string | null; reproduction_of: string | null; media: unknown[]; body: string; reach: number | null; thread: string | null; refs: string[] | null }>(
      `select i.item_id, i.author_key, i.first_seen_at, i.rebroadcast_of, i.reproduction_of, i.media, left(i.body, 90) as body,
              (select o.value from public.observation o where o.item_id = i.item_id and o.kind = 'reach' and o.captured_at <= $2 order by o.captured_at desc limit 1) as reach,
              ${threadSql} as thread,
              (select r.refers_to from internal.post_reference r where r.item_id = i.item_id) as refs
         from public.item i where i.item_id = $1`,
      [id, new Date(new Date(launch).getTime() + 30_000)],
    );
    return r ?? null;
  };

  let original: string | null = null;
  for (const l of links) {
    const named = await facts(l.item_id);
    if (named === null) {
      console.log(`  names ${l.item_id}: not held`);
      continue;
    }
    const threadOf = named.thread ?? stated.get(named.item_id) ?? null;
    const p = {
      itemId: named.item_id, authorKey: named.author_key, reach: named.reach, rebroadcastOf: named.rebroadcast_of, reproductionOf: named.reproduction_of,
      links: named.refs ?? [], threadOf, hasOwnMedia: Array.isArray(named.media) && named.media.length > 0,
    };
    const before = promoPointsAt({ ...p, threadOf: null });
    const next = promoPointsAt(p);
    console.log(`  names ${named.item_id} (found ${hhmm(l.found_at)}): "${named.body.replace(/\s+/g, ' ')}"`);
    console.log(`    thread: ${threadOf ?? 'unknown (no 0197 row; pass --thread)'}${named.thread === null && threadOf !== null ? ' (stated)' : ''}, own media: ${p.hasOwnMedia}`);
    if (next === null || (before !== null && before.itemId === next.itemId)) {
      console.log(`    reply hop: no change (${next === null ? 'points at nothing' : `already ${next.hop} → ${next.itemId}`})`);
      continue;
    }
    const to = await facts(next.itemId);
    if (to === null) {
      console.log(`    reply hop: → ${next.itemId}, not held: the step would read it by id (one priced read)`);
      continue;
    }
    let reach = to.reach;
    console.log(`    reply hop: → ${next.itemId} by ${to.author_key}, reach held at launch ${reach ?? '—'} vs the reply's ${named.reach ?? '—'}`);
    /* The step reads a thread that reads smaller than the reply once more (coin-links.ts). That read is not
       stored for a launch before the change: our next stored reading stands in for it, and is said to. */
    if (reach !== null && named.reach !== null && reach < named.reach) {
      const [n] = await q<{ value: number; captured_at: Date }>(
        `select value, captured_at from public.observation where item_id = $1 and kind = 'reach' and captured_at > $2 order by captured_at limit 1`,
        [next.itemId, new Date(new Date(launch).getTime() + 30_000)],
      );
      reach = n?.value ?? null;
      console.log(`    smaller than the reply: the step re-reads it (one read); not stored here, our next reading stands in: ${n === undefined ? 'none' : `${n.value} at ${hhmm(n.captured_at)}`}`);
    }
    const ok = promoFollows(p, { authorKey: to.author_key, reach }, next.hop);
    console.log(`    → ${ok ? 'FOLLOWED: the coin is the thread\'s first post\'s' : 'not followed'}`);
    if (ok) original = next.itemId;
  }

  if (original !== null) {
    const [o] = await q<{ first_seen_at: Date; judged_at: Date | null; coinable: boolean | null; confidence: number | null; fyp: Date | null }>(
      `select i.first_seen_at,
              (select j.judged_at from internal.post_judgement j where j.item_id = i.item_id and j.prompt_id not like 'post-kind%' order by j.judged_at limit 1) as judged_at,
              (select j.coinable from internal.post_judgement j where j.item_id = i.item_id and j.prompt_id not like 'post-kind%' order by j.judged_at limit 1) as coinable,
              (select j.confidence from internal.post_judgement j where j.item_id = i.item_id and j.prompt_id not like 'post-kind%' order by j.judged_at limit 1) as confidence,
              (select f.first_shown_at from public.feed_post f where f.item_id = i.item_id and f.feed_id = 'fyp') as fyp
         from public.item i where i.item_id = $1`,
      [original],
    );
    console.log(`\n  the coin's post would be ${original}`);
    console.log(`    held ${hhmm(o?.first_seen_at ?? null)} (${new Date(o?.first_seen_at ?? 0) < new Date(launch) ? 'before' : 'AFTER'} the launch), judged ${o?.coinable ? 'a meme' : 'not a meme'} ${o?.confidence ?? ''} at ${hhmm(o?.judged_at ?? null)}, on For You ${hhmm(o?.fyp ?? null)}`);
  }

  /* The soonest a pick could stand: cap and buyers over the running bar, by minute. */
  const minutes = await q<{ minute: Date; cap: number | null; buyers: number | null }>(
    `select c.bucket as minute, c.c * ${SUPPLY} as cap, t.buyers
       from internal.coin_call_minute c left join internal.coin_trade_minute t on t.address = c.address and t.minute = c.bucket
      where c.address = $1 and c.bucket < $2::timestamptz + interval '4 hours' order by c.bucket`,
    [coin, launch],
  );
  const bar = minutes.find((m) => (m.cap ?? 0) >= P.oneCoin.minCapUsd && (m.buyers ?? 0) >= P.oneCoin.minUniqueBuyers);
  const peak = minutes.reduce((a, m) => Math.max(a, m.cap ?? 0), 0);
  console.log(`\n  running bar (cap ${usd(P.oneCoin.minCapUsd)}, ${P.oneCoin.minUniqueBuyers} buyers in a minute): first stood ${hhmm(bar?.minute ?? null)}, ${minsAfter(bar?.minute ?? null, launch)} after launch, at ${usd(bar?.cap ?? null)}`);

  const picks = await q<{ item_id: string; decided_at: Date }>(`select item_id, decided_at from internal.post_coin_pick where address = $1 and outcome = 'picked' order by decided_at`, [coin]);
  for (const p of picks) console.log(`  picked for ${p.item_id} at ${hhmm(p.decided_at)} (${minsAfter(p.decided_at, launch)} after launch)`);
  const shown = await q<{ shown_at: Date; mc_usd: number; source: string }>(`select shown_at, mc_usd, source from internal.coin_shown where address = $1 order by shown_at limit 1`, [coin]);
  const s = shown[0];
  console.log(`  actually first shown: ${s === undefined ? 'never' : `${hhmm(s.shown_at)} on the ${s.source} at ${usd(s.mc_usd)}, ${minsAfter(s.shown_at, launch)} after launch`}`);
  console.log(`  peak in the first four hours: ${usd(peak)}${bar?.cap ? ` (${(peak / bar.cap).toFixed(1)}x from the running bar)` : ''}${s ? `, ${(peak / s.mc_usd).toFixed(1)}x from what we showed` : ''}`);
} finally {
  await db.query('rollback');
  db.release();
  await pool.end();
}
