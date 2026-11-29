/**
 * `node --env-file=.env.local --experimental-strip-types tools/judge-scoreboard.ts [print | due | run | latest] [--days <n>] [--until <iso>] [--examples <n>]`
 *
 * THE DAILY SCOREBOARD OF OUR OWN MODEL AGAINST THE LIVE JUDGE (reports/model-judge-plan.md phase 3;
 * the owner, 2026-11-23: "build the scoreboard"). On every post both answered in the window (the
 * memeable target scores every post the judge answers, at its first answer), with the model's bar
 * set so it passes as many posts as the judge did:
 *
 *   1. Real runners (the owner's definition, 2026-11-09: peak $250k+ on two pool readings, or 10x the
 *      cap at minute 5, and still $50k+ between 6 and 12 hours after launch): which judge passed one
 *      of the runner's posts before the runner launched, by how many minutes, and every runner
 *      either one missed, BY NAME
 *   2. Junk: the owner's Not a meme among each judge's passes, with how many passes have any word
 *   3. Memes caught: his gold, meme taps and taught missed posts each judge passed
 *   4. Earliness: the model's scoring lag behind the judge's answer
 *   5. The newest disagreements each way, with words and link
 *
 *   print   the last `--days` (default 7) to `--until` (default now); prints, writes nothing
 *   due     what the projector's schedule asks every ten minutes: after 03:00 UTC (the model's refit
 *           runs from 00:00 London), if today's summary is not queued yet, `run`, detached under a
 *           lock file (the jobs lane runs one job at a time; the runner probe takes minutes)
 *   run     the seven whole UTC days to today 00:00: the report to the private archive bucket
 *           (judge-scoreboard/<day>.md) and one summary to the owner (owner alert `judge_scoreboard`)
 *   latest  print the newest report from the bucket
 *
 * The arithmetic is tools/lib/judge-scoreboard.ts (tested); this file is the reads.
 *
 * ★ FREE AND OWNER-ONLY. Stored rows only; nothing is asked of any vendor; nothing changes what For
 * You shows. The only write is the owner's summary and the bucket's report.
 *
 * ★ A RUNNER NEEDS ITS 12 HOURS. "Still $50k+ at 6–12 h" cannot be read for a coin launched less than
 * 12 hours ago, so runners are counted only to 12 hours before now: the last half day of `print`'s
 * window has posts and no runners yet. `run`'s window ends at 00:00 and is read after 03:00, so its
 * last day's runners are read again, complete, by the next night's report.
 *
 * ★ THE JUDGE'S YES IS FOR YOU'S. A first answer counts as a yes when core `postScoreReason` passes it
 * at its own model's cutoff (services/project judge-cutoff.ts), as For You and the shadow report hold
 * it — not the bare `coinable`. The held kinds and the picture boost are not applied (both need reads
 * the report does not make), so the judge's yes here is a little wider than For You's.
 *
 * What breaks if changed carelessly: the cutoff is matched over the window's posts. A window the
 * applied fit changed inside mixes two fits' scales; the report prints the fits it read so that is seen.
 */

import { spawn } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import process from 'node:process';

import { DEFAULT_POLICY as P } from '../contracts/src/policy.ts';
import { postScoreReason } from '../core/src/qualify/post-score.ts';
import { asDb, createPool, DB_ROLE, PgLearningRepo, PgOwnerAlertRepo, PgOwnerSeenRepo, type Db } from '../store/src/index.ts';
import { archiveGet, archiveList, archivePut, readArchiveConfig } from '../adapters/storage/supabase/src/r2-archive.ts';
import { loadAnswerPolicies } from '../services/project/src/judge-cutoff.ts';
import { loadSplit } from './lib/coin-model.ts';
import { postLink } from './lib/judge-shadow.ts';
import { loadJunkLabels } from './lib/junk-filter.ts';
import {
  disagreements, matchedCutoff, median, memesCaught, RUNNER_BUCKETS, runnerVerdict, tally,
  type OwnerWord, type Runner, type RunnerPost, type RunnerVerdict, type ScoredPost,
} from './lib/judge-scoreboard.ts';

const arg = (name: string): string | null => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? (process.argv[i + 1] ?? null) : null;
};
const [cmd = 'print'] = process.argv.slice(2).filter((a, i, all) => !a.startsWith('--') && !(all[i - 1] ?? '').startsWith('--'));
if (!['print', 'due', 'run', 'latest'].includes(cmd)) throw new Error('usage: judge-scoreboard.ts [print | due | run | latest] [--days n] [--until iso] [--examples n]');

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const MIN_MS = 60_000;
const WINDOW_DAYS = Number(arg('--days') ?? '7');
const EXAMPLES = Number(arg('--examples') ?? '8');
const RUN_AFTER_UTC_HOUR = 3;
const CHUNK = 2000;
const STATEMENT_TIMEOUT_MS = 120_000;
/** The owner's real runner (2026-11-09; memory real-runner-list): */
const RUNNER_PEAK_USD = 250_000;
const RUNNER_PEAK_READINGS = 2;
const RUNNER_MULTIPLE = 10;
const RUNNER_MINUTE_MS = 5 * MIN_MS;
const RUNNER_HELD_USD = 50_000;
const RUNNER_HELD_FROM_MS = 6 * HOUR_MS;
const RUNNER_HELD_TO_MS = 12 * HOUR_MS;
const TEXT_CHARS = 120;
/** A breath between the runner probe's statements, so the runner's own writes are never queued behind it. */
const PROBE_PAUSE_MS = 250;
const ALERT_KIND = 'judge_scoreboard';
const ARCHIVE_PREFIX = 'judge-scoreboard/';
const LOCK = '/tmp/insidor-judge-scoreboard.lock';
/** A run has taken about four minutes; a lock this old is a crashed run's. */
const LOCK_STALE_MS = 3 * HOUR_MS;

const log = (msg: string, fields: Record<string, unknown> = {}): void => console.log(JSON.stringify({ level: 'info', svc: 'judge-scoreboard', msg, ...fields }));
const pool = createPool(DB_ROLE.internal, { env: { DATABASE_URL_INTERNAL: process.env['DATABASE_URL_INTERNAL'] || process.env['DATABASE_URL'] }, applicationName: 'insidor-judge-scoreboard', max: 1 });

async function inTx<T>(mode: 'begin read only' | 'begin', fn: (db: Db) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query(mode);
    await client.query(`set local statement_timeout = ${STATEMENT_TIMEOUT_MS}`);
    const out = await fn(asDb(client));
    await client.query('commit');
    return out;
  } catch (e) {
    await client.query('rollback').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

const chunks = <T>(xs: readonly T[]): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += CHUNK) out.push(xs.slice(i, i + CHUNK));
  return out;
};
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const pct = (n: number, d: number): string => (d === 0 ? '—' : `${Math.round((100 * n) / d)}%`);
const usd = (n: number): string => (n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : `$${Math.round(n / 1e3)}k`);
const mins = (m: number | null): string => (m === null ? '—' : m >= 120 ? `${(m / 60).toFixed(1)} h` : `${Math.round(m)} min`);
const linkOf = (itemId: string): string => {
  const [source = '', id = ''] = itemId.split(':');
  return postLink(source, id, null, itemId);
};

/* ── the reads ── */

interface FirstAnswerRow { item_id: string; judged_at: Date; judge_id: string; looked_at: 'text' | 'videoFrame'; coinable: boolean; confidence: number; proposed_name: string | null }

/** Each post's first live answer (no rule, no copy, no kind question), and whether For You's bar passes it. */
async function judgeYes(db: Db, ids: readonly string[]): Promise<Map<string, { at: number; yes: boolean }>> {
  const policies = await loadAnswerPolicies(db, P);
  const out = new Map<string, { at: number; yes: boolean }>();
  for (const c of chunks(ids)) {
    const rows = await db.query<FirstAnswerRow>(
      `select distinct on (item_id) item_id, judged_at, judge_id, looked_at, coinable, confidence, proposed_name
         from internal.post_judgement
        where item_id = any($1::text[]) and prompt_id not like 'post-kind%' and judge_id not like 'rule:%' and copied_from is null
        order by item_id, judged_at, id`, [c]);
    for (const r of rows) {
      const reason = postScoreReason({ coinable: r.coinable, confidence: Number(r.confidence), lookedAt: r.looked_at, proposedName: r.proposed_name }, policies.of(r.judge_id));
      out.set(r.item_id, { at: r.judged_at.getTime(), yes: reason === 'passes' });
    }
  }
  return out;
}

/** The owner's word on each post, as the memeable fit reads it (tools/lib/coin-model.ts `labelOf`). */
async function ownerWords(db: Db, since: Date, now: Date): Promise<(id: string) => OwnerWord> {
  const split = loadSplit();
  const taught = new Set([...split.teach, ...split.test].map((t) => t.id));
  const owner = await loadJunkLabels(db, P);
  const taps = new Map((await new PgLearningRepo(db).postCalls()).map((t) => [t.itemId, t.verdict] as const));
  const K = P.learning.seenKept;
  const kept = await new PgOwnerSeenRepo(db).keptIds({ since, until: now, keepWindowMs: K.keepWindowMs, now, review: { notReviewing: K.notReviewing, guard: K.guard } });
  return (id) => {
    if (taps.get(id) === 'not') return 'not';
    if (taught.has(id)) return 'missed';
    const g = owner.get(id);
    if (g === 'gold' || g === 'meme' || g === 'missed' || g === 'not') return g;
    return kept.has(id) ? 'kept' : null;
  };
}

interface ScoreRow { item_id: string; fit_id: string; probability: number; would_add: boolean; answer_judged_at: Date; scored_at: Date }

async function scored(db: Db, since: Date, until: Date): Promise<ScoreRow[]> {
  return db.query<ScoreRow>(
    `select item_id, fit_id::text, probability, would_add, answer_judged_at, scored_at from internal.coin_model_score
      where target = 'memeable' and scored_at >= $1 and answer_judged_at >= $1 and answer_judged_at < $2`, [since, until]);
}

interface RunnerRow { address: string; symbol: string | null; name: string | null; launched_at: Date; peak: number }

/**
 * The owner's real runners launched in [since, until) among the coins tied to `itemIds` (the posts
 * both judges answered), each with every post tied to it.
 *
 * ★ LIGHT ON A DISK-BOUND DATABASE. About 98% of a week's ~100k coins tied to posts are bot copies
 * with no reading at all; one statement over all of them ran past two minutes (23 Nov). So: the coins
 * first (the link's own index), then "any $50k reading at 6–12 h" probed on the readings' cover index
 * 2,000 coins a statement, each its own short read-only transaction with a pause after it, and the
 * full peak test only for the few that pass. Coins tied to a post only by the owner's coin call or a
 * pick are added too: they are few, and a runner he confirmed must never be lost to the link table.
 */
async function runners(itemIds: readonly string[], since: Date, until: Date): Promise<{ rows: RunnerRow[]; posts: Map<string, string[]> }> {
  const coins = new Map<string, number>();
  for (const c of chunks(itemIds)) {
    const found = await inTx('begin read only', (db) => db.query<{ asset_key: string; launched_at: Date }>(
      `select l.asset_key, min(l.minted_at) as launched_at from internal.coin_post_link l
        join unnest($1::text[]) as k(item_id) on l.source = split_part(k.item_id, ':', 1) and l.source_item_id = substr(k.item_id, length(split_part(k.item_id, ':', 1)) + 2)
        where l.minted_at >= $2 and l.minted_at < $3 group by l.asset_key
       union all
       select a.asset_key, coalesce(a.minted_at, a.first_seen_at) from public.asset a
        where a.address in (select f.coin_address from internal.owner_feedback f where f.subject_kind = 'coin_match' and f.verdict = 'right' and f.item_id = any($1::text[])
                            union select p.address from internal.post_coin_pick p where p.outcome = 'picked' and p.item_id = any($1::text[]))
          and coalesce(a.minted_at, a.first_seen_at) >= $2 and coalesce(a.minted_at, a.first_seen_at) < $3`, [c, since, until]));
    for (const f of found) if (!coins.has(f.asset_key) || f.launched_at.getTime() < coins.get(f.asset_key)!) coins.set(f.asset_key, f.launched_at.getTime());
  }
  const all = [...coins.entries()];
  const held: string[] = [];
  for (const c of chunks(all)) {
    const r = await inTx('begin read only', (db) => db.query<{ asset_key: string }>(
      `select k.asset_key from unnest($1::text[], $2::timestamptz[]) as k(asset_key, launched_at)
        where exists (select 1 from public.market_reading m where m.asset_key = k.asset_key
                         and m.taken_at >= k.launched_at + make_interval(secs => $3 / 1000.0) and m.taken_at <= k.launched_at + make_interval(secs => $4 / 1000.0)
                         and m.market_cap_usd >= $5 and (m.liquidity_usd is null or m.liquidity_usd >= $6))`,
      [c.map(([k]) => k), c.map(([, at]) => new Date(at)), RUNNER_HELD_FROM_MS, RUNNER_HELD_TO_MS, RUNNER_HELD_USD, P.oneCoin.minLiquidityUsd]));
    held.push(...r.map((x) => x.asset_key));
    await new Promise((res) => setTimeout(res, PROBE_PAUSE_MS));
  }
  log('runner probe', { coins: all.length, heldAt6to12h: held.length });
  if (held.length === 0) return { rows: [], posts: new Map() };
  return inTx('begin read only', async (db) => {
    const rows = await db.query<RunnerRow>(
      `with coin as (select a.address, a.asset_key, a.symbol, a.name, k.launched_at from unnest($1::text[], $2::timestamptz[]) as k(asset_key, launched_at) join public.asset a on a.asset_key = k.asset_key),
       r as (
         select c.address, c.symbol, c.name, c.launched_at,
                max(m.market_cap_usd)::double precision as peak,
                count(*) filter (where m.market_cap_usd >= $4) as peak_n,
                (array_agg(m.market_cap_usd order by m.taken_at desc) filter (where m.taken_at <= c.launched_at + make_interval(secs => $6 / 1000.0)))[1]::double precision as cap5
           from coin c join public.market_reading m on m.asset_key = c.asset_key
          where m.liquidity_usd is null or m.liquidity_usd >= $3
          group by c.address, c.symbol, c.name, c.launched_at
       )
       select address, symbol, name, launched_at, peak from r where peak_n >= $5 or (cap5 > 0 and peak >= $7 * cap5)`,
      [held, held.map((k) => new Date(coins.get(k)!)), P.oneCoin.minLiquidityUsd, RUNNER_PEAK_USD, RUNNER_PEAK_READINGS, RUNNER_MINUTE_MS, RUNNER_MULTIPLE]);
    const addresses = rows.map((r) => r.address);
    const posts = new Map<string, string[]>();
    if (addresses.length > 0) {
      const links = await db.query<{ item_id: string; address: string }>(
        `select l.source || ':' || l.source_item_id as item_id, l.address from internal.coin_post_link l where l.address = any($1::text[])
         union
         select f.item_id, f.coin_address from internal.owner_feedback f where f.subject_kind = 'coin_match' and f.verdict = 'right' and f.coin_address = any($1::text[])
         union
         select p.item_id, p.address from internal.post_coin_pick p where p.outcome = 'picked' and p.address = any($1::text[])`, [addresses]);
      for (const l of links) posts.set(l.address, [...(posts.get(l.address) ?? []), l.item_id]);
    }
    return { rows, posts };
  });
}

/* ── the report ── */

interface Board {
  readonly text: string;
  readonly facts: Record<string, unknown>;
}

async function build(since: Date, until: Date, now: Date): Promise<Board> {
  {
    const ro = <T>(fn: (db: Db) => Promise<T>): Promise<T> => inTx('begin read only', fn);
    const scores = await ro((db) => scored(db, since, until));
    const ids = scores.map((s) => s.item_id);
    const answers = await ro((db) => judgeYes(db, ids));
    const wordOf = await ro((db) => ownerWords(db, new Date(since.getTime() - DAY_MS), now));
    const posts: ScoredPost[] = scores.flatMap((s) => {
      const a = answers.get(s.item_id);
      return a === undefined ? [] : [{ itemId: s.item_id, judgedAtMs: a.at, scoredAtMs: s.scored_at.getTime(), probability: Number(s.probability), judgeYes: a.yes, fitYes: s.would_add, word: wordOf(s.item_id) }];
    });
    const fits = [...new Set(scores.map((s) => s.fit_id))];
    const cutoff = matchedCutoff(posts);
    const L: string[] = [];
    const hours = (until.getTime() - since.getTime()) / HOUR_MS;
    L.push(`# Our model against the judge, ${since.toISOString().slice(0, 16)} to ${until.toISOString().slice(0, 16)} UTC`);
    L.push('');
    if (cutoff === null) {
      L.push(`${posts.length} posts scored by both; the judge passed none, so there is no volume to match. Nothing to compare.`);
      return { text: L.join('\n'), facts: { posts: posts.length } };
    }
    const judgeT = tally(posts, (p) => p.judgeYes);
    const modelT = tally(posts, (p) => p.probability >= cutoff);
    const fitPasses = posts.filter((p) => p.fitYes).length;
    const bothPass = posts.filter((p) => p.judgeYes && p.probability >= cutoff).length;
    L.push(`${posts.length.toLocaleString('en-US')} posts answered by the judge and scored by our model (fit${fits.length === 1 ? '' : 's'} ${fits.join(', ')}). The judge passed ${judgeT.passes.toLocaleString('en-US')} (${(judgeT.passes / hours).toFixed(1)} an hour); the model is held to the same number, a bar of ${cutoff.toFixed(3)} (at its fit's own bar it would pass ${fitPasses.toLocaleString('en-US')}). Both passed ${bothPass.toLocaleString('en-US')}: they agree on ${pct(bothPass, judgeT.passes)} of each one's passes.`);

    /* 1. runners */
    const runnerUntil = new Date(Math.min(until.getTime(), now.getTime() - RUNNER_HELD_TO_MS));
    const R = await runners(ids, since, runnerUntil);
    const runnerItems = [...new Set([...R.posts.values()].flat())];
    const rAnswers = await ro((db) => judgeYes(db, runnerItems));
    const rScores = new Map<string, { p: number; at: number }>();
    const shown = new Map<string, number>();
    for (const c of chunks(runnerItems)) await ro(async (db) => {
      for (const s of await db.query<{ item_id: string; probability: number; scored_at: Date }>(`select item_id, probability, scored_at from internal.coin_model_score where target = 'memeable' and item_id = any($1::text[])`, [c])) rScores.set(s.item_id, { p: Number(s.probability), at: s.scored_at.getTime() });
      for (const f of await db.query<{ item_id: string; first_shown_at: Date }>(`select item_id, first_shown_at from public.feed_post where feed_id = 'fyp' and item_id = any($1::text[]) and first_shown_at is not null`, [c])) shown.set(f.item_id, f.first_shown_at.getTime());
    });
    const verdicts: RunnerVerdict[] = R.rows.map((r) => {
      const ps: RunnerPost[] = (R.posts.get(r.address) ?? []).flatMap((id) => {
        const a = rAnswers.get(id);
        if (a === undefined) return [];
        const s = rScores.get(id);
        return [{ itemId: id, judgedAtMs: a.at, scoredAtMs: s?.at ?? null, probability: s?.p ?? null, judgeYes: a.yes, shownAtMs: shown.get(id) ?? null }];
      });
      const runner: Runner = { address: r.address, label: r.symbol !== null && r.symbol !== '' ? `$${r.symbol}` : (r.name ?? r.address.slice(0, 6)), launchedAtMs: r.launched_at.getTime(), peakUsd: Number(r.peak), posts: ps };
      return runnerVerdict(runner, cutoff);
    });
    const judged = verdicts.filter((v) => v.bucket !== 'not judged before launch');
    const judgeBefore = verdicts.filter((v) => v.judgeLeadMin !== null);
    const modelBefore = verdicts.filter((v) => v.modelLeadMin !== null);
    const shownBefore = verdicts.filter((v) => v.shownLeadMin !== null);
    const name = (v: RunnerVerdict): string => `${v.runner.label} (${usd(v.runner.peakUsd)}, ${dayOf(v.runner.launchedAtMs)})`;
    L.push('');
    L.push(`## 1. Real runners passed before they launched`);
    L.push(`Runners launched ${since.toISOString().slice(0, 16)} to ${runnerUntil.toISOString().slice(0, 16)} UTC (peak $250k+ on two pool readings or 10x minute 5, and $50k+ at 6–12 h): **${verdicts.length}**. ${judged.length} had a post judged before launch; ${verdicts.length - judged.length} did not (a finding miss, neither judge's).`);
    L.push('');
    L.push(`| | runners passed before launch | median minutes ahead |`);
    L.push(`|---|---|---|`);
    L.push(`| the judge | ${judgeBefore.length} of ${judged.length} | ${mins(median(judgeBefore.map((v) => v.judgeLeadMin!)))} |`);
    L.push(`| our model, same volume | ${modelBefore.length} of ${judged.length} | ${mins(median(modelBefore.map((v) => v.modelLeadMin!)))} |`);
    L.push(`| For You actually showed it | ${shownBefore.length} of ${verdicts.length} | ${mins(median(shownBefore.map((v) => v.shownLeadMin!)))} |`);
    L.push('');
    for (const b of RUNNER_BUCKETS) {
      const xs = verdicts.filter((v) => v.bucket === b).sort((a, c) => c.runner.peakUsd - a.runner.peakUsd);
      L.push(`- **${b}** (${xs.length})${xs.length === 0 ? '' : `: ${xs.map(name).join(', ')}`}`);
    }

    /* 2. junk */
    L.push('');
    L.push(`## 2. Your Not a meme among each one's passes`);
    L.push(`| | passes | with a word of yours | Not a meme | rate |`);
    L.push(`|---|---|---|---|---|`);
    L.push(`| the judge | ${judgeT.passes} | ${judgeT.labelled} | ${judgeT.not} | ${pct(judgeT.not, judgeT.labelled)} |`);
    L.push(`| our model | ${modelT.passes} | ${modelT.labelled} | ${modelT.not} | ${pct(modelT.not, modelT.labelled)} |`);
    L.push(`You are shown the judge's passes, so the model's ${modelT.passes - bothPass} passes the judge did not make almost never carry a word: its rate rests on the posts it shares with the judge, and its own picks' junk is unknown until you see some.`);

    /* 3. memes */
    const mc = memesCaught(posts, cutoff);
    L.push('');
    L.push(`## 3. Your memes each one passed`);
    L.push(`Of ${mc.of} posts you marked meme, gold or missed: the judge passed ${mc.judge}, the model ${mc.model}, both ${mc.both}. (Seen-and-kept is left out: those are the judge's passes by construction — judge ${judgeT.kept}, model ${modelT.kept}.)`);

    /* 4. earliness */
    const lag = median(posts.map((p) => (p.scoredAtMs - p.judgedAtMs) / 1000));
    L.push('');
    L.push(`## 4. Earliness`);
    L.push(`Both answer at the judge's first answer; the model's score is written a median ${lag === null ? '—' : `${Math.round(lag)} s`} after it (its loop's lag). Live, the model needs no batch wait, so it could answer sooner than the judge — not measured here.`);

    /* 5. disagreements */
    const d = disagreements(posts, cutoff, EXAMPLES);
    const bodies = new Map<string, string>();
    const want = [...d.judgeOnly, ...d.modelOnly].map((p) => p.itemId);
    if (want.length > 0) for (const r of await ro((db) => db.query<{ item_id: string; body: string | null }>(`select item_id, body from public.item where item_id = any($1::text[])`, [want]))) bodies.set(r.item_id, (r.body ?? '').replace(/\s+/g, ' ').slice(0, TEXT_CHARS));
    const line = (p: ScoredPost): string => `- ${p.probability.toFixed(2)}${p.word === null ? '' : ` [${p.word}]`} ${bodies.get(p.itemId) ?? ''} — ${linkOf(p.itemId)}`;
    L.push('');
    L.push(`## 5. Newest disagreements`);
    L.push(`Judge yes, model no:`);
    L.push(...d.judgeOnly.map(line));
    L.push(`Model yes, judge no:`);
    L.push(...d.modelOnly.map(line));

    const judgeOnlyRunners = verdicts.filter((v) => v.bucket === 'judge only').sort((a, c) => c.runner.peakUsd - a.runner.peakUsd).map((v) => v.runner.label);
    const modelOnlyRunners = verdicts.filter((v) => v.bucket === 'model only').sort((a, c) => c.runner.peakUsd - a.runner.peakUsd).map((v) => v.runner.label);
    return {
      text: L.join('\n'),
      facts: {
        posts: posts.length, judgePasses: judgeT.passes,
        runners: verdicts.length, runnersJudged: judged.length, judgeRunners: judgeBefore.length, modelRunners: modelBefore.length,
        judgeOnly: judgeOnlyRunners.slice(0, 5), modelOnly: modelOnlyRunners.slice(0, 5),
        judgeNot: judgeT.not, judgeLabelled: judgeT.labelled, modelNot: modelT.not, modelLabelled: modelT.labelled,
        memes: mc.of, judgeMemes: mc.judge, modelMemes: mc.model,
      },
    };
  }
}

/* ── the commands ── */

const now = new Date();
try {
  if (cmd === 'latest') {
    const A = readArchiveConfig(process.env);
    if (A === null) throw new Error('archive not configured');
    const last = (await archiveList(A, fetch, ARCHIVE_PREFIX)).sort().at(-1);
    console.log(last === undefined ? 'no report yet' : Buffer.from(await archiveGet(A, fetch, last) ?? new Uint8Array()).toString('utf8'));
  } else if (cmd === 'print') {
    const until = arg('--until') === null ? now : new Date(arg('--until')!);
    const b = await build(new Date(until.getTime() - WINDOW_DAYS * DAY_MS), until, now);
    console.log(b.text);
  } else {
    const today = dayOf(now.getTime());
    const subject = `${ALERT_KIND}|${today}`;
    if (cmd === 'due') {
      if (now.getUTCHours() < RUN_AFTER_UTC_HOUR) process.exit(0);
      const done = await inTx('begin read only', (db) => db.query<{ n: string }>(
        `select (select count(*) from people.alert where kind = $1 and subject = $2) + (select count(*) from people.alert_queue where kind = $1 and subject = $2) as n`, [ALERT_KIND, subject]));
      if (Number(done[0]?.n ?? 0) > 0) process.exit(0);
      /* Detached under a lock, like the model's refit: the jobs lane runs one job at a time, and minutes of
         runner probe would hold every other job up. A crashed run's lock goes stale and the next ask starts again. */
      let lockedAt: number | null = null;
      try { lockedAt = Number(readFileSync(LOCK, 'utf8')); } catch { lockedAt = null; }
      if (lockedAt !== null && Number.isFinite(lockedAt) && now.getTime() - lockedAt < LOCK_STALE_MS) process.exit(0);
      writeFileSync(LOCK, String(now.getTime()));
      spawn(process.execPath, [...process.execArgv, process.argv[1] ?? '', 'run'], { detached: true, stdio: 'inherit' }).unref();
      log('scoreboard started, detached', { day: today });
      process.exit(0);
    }
    const until = new Date(`${today}T00:00:00Z`);
    const b = await build(new Date(until.getTime() - WINDOW_DAYS * DAY_MS), until, now);
    console.log(b.text);
    const A = readArchiveConfig(process.env);
    if (A !== null) await archivePut(A, fetch, `${ARCHIVE_PREFIX}${today}.md`, b.text, 'text/markdown; charset=utf-8');
    await inTx('begin', async (db) => {
      const alerts = new PgOwnerAlertRepo(db);
      for (const userId of await alerts.ownerIds(P.owner.wallets)) await alerts.queue(userId, { kind: ALERT_KIND, subject, rung: 1, href: '/#/alerts', facts: { day: today, days: WINDOW_DAYS, ...b.facts } });
    });
    log('scoreboard written', { day: today, archived: A !== null, ...b.facts });
    rmSync(LOCK, { force: true });
  }
} finally {
  await pool.end();
}
