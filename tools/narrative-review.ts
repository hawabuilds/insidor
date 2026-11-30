/**
 * THE ONE-OFF CLEANUP OF THE NARRATIVES TAB (policy.v278, Policy.narrative.review): every narrative the tab
 * shows (a written page), every age, put through what the runner now does to each new one — For You's junk
 * rules, the review by character and event, and the merge of one character and one event.
 *
 * The owner, 2026-11-30: "I also want the current narrative feed to be fixed completely". The runner's pass
 * reads only narratives with a post in the last three days, at most `perDay` a day; the ~1,950 pages already
 * on the tab would take weeks and the older ones never. This reads them once, newest first.
 *
 *   node --experimental-strip-types tools/narrative-review.ts --junk-only    For You's junk rules alone: no model, no money
 *   node --experimental-strip-types tools/narrative-review.ts --max-usd 10   the whole review and merge, stopping at $10
 *   add --dry to write nothing
 *
 * ★ THE LIVE APP'S MONEY IS NEVER TOUCHED: the router account's balance is read before and every 25
 * narratives, and the run stops while it is under `--keep-usd` (default $10, about a day and a half of the
 * live app's own spend: 2026-11-15 a labelling job emptied the account and the judge stopped).
 *
 * What breaks if changed carelessly: the skip list. A narrative the pass looked at and left with unread
 * posts (an unusable answer) is still due; without the skip the loop would ask about it forever.
 */

import process from 'node:process';

import { DEFAULT_POLICY, type Policy } from '../contracts/src/policy.ts';
import type { Millis } from '../contracts/src/index.ts';
import { inMemoryMeter } from '../adapters/meter/spend/src/index.ts';
import { listModels, openChatClient, openNarrativeReview, routerModelFor } from '../adapters/judge/openai-compatible/src/index.ts';
import { readOpenJudgeSetup } from '../adapters/judge/openai-compatible/src/setup.ts';
import { asDb, createPool, DB_ROLE, PgJunkFilterRepo, PgNarrativeRepo, PgNarrativeReviewRepo, withTransaction } from '../store/src/index.ts';
import { createLogger } from '../services/runner/src/log.ts';
import { narrativeReviewer } from '../services/runner/src/work/narrative-review.ts';

const arg = (name: string, d: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1]! : d;
};
const JUNK_ONLY = process.argv.includes('--junk-only');
const DRY = process.argv.includes('--dry');
const MAX_USD = Number(arg('max-usd', '10'));
const KEEP_USD = Number(arg('keep-usd', '10'));
const PER_PASS = 25;

/* The day caps are the live runner's; this run is bounded by `--max-usd` instead. */
const policy: Policy = { ...DEFAULT_POLICY, narrative: { ...DEFAULT_POLICY.narrative, review: { ...DEFAULT_POLICY.narrative.review, perDay: 1_000_000, merge: { ...DEFAULT_POLICY.narrative.review.merge, perDay: 1_000_000 } } } };

async function main(): Promise<void> {
  const pool = createPool(DB_ROLE.internal, { env: { DATABASE_URL_INTERNAL: process.env['DATABASE_URL_INTERNAL'] || process.env['DATABASE_URL'] }, applicationName: 'insidor-narrative-review', max: 2 } as never);
  const db = asDb(pool);
  const log = createLogger({ service: 'narrative-review-tool' });
  const setup = readOpenJudgeSetup(process.env) as Record<string, unknown> & { state: string; vendor: string; apiKey: string; baseUrl: string };
  const balance = async (): Promise<number | null> => {
    if (setup.state !== 'configured') return null;
    const c = (await fetch(`${setup.baseUrl}/credits`, { headers: { authorization: `Bearer ${setup.apiKey}` } }).then((r) => r.json()).catch(() => null)) as { data?: { total_credits?: number; total_usage?: number } } | null;
    return c?.data?.total_credits !== undefined && c.data.total_usage !== undefined ? c.data.total_credits - c.data.total_usage : null;
  };
  let port = null;
  if (!JUNK_ONLY) {
    const left = await balance();
    if (left === null || left < KEEP_USD) {
      console.log(`narrative-review: the router account holds ${left === null ? 'an unknown amount' : `$${left.toFixed(2)}`}, under the $${KEEP_USD} kept for the live app; nothing asked. Run with --junk-only for the free part.`);
      await pool.end();
      return;
    }
    const modelId = routerModelFor(policy.narrative.review.model);
    const model = (await listModels(globalThis.fetch, setup.baseUrl, policy.judge.timeoutMs)).find((m) => m.id === modelId);
    if (model === undefined || model.usdPerInputToken === null) {
      console.log(`narrative-review: the router lists no priced ${modelId}; nothing asked`);
      await pool.end();
      return;
    }
    const tokens = policy.narrative.review.maxOutputTokens;
    const client = openChatClient({ vendor: setup.vendor, apiKey: setup.apiKey, baseUrl: setup.baseUrl, model: model.id, vision: model.vision, maxOutputTokens: tokens, timeoutMs: policy.judge.timeoutMs, maxAttempts: 2, backoffMs: 1_000, maxWaitMs: 10_000, maxFrameBytes: policy.judge.maxFrameBytes, pictureSize: 'small', providers: [], router: true, fetch: globalThis.fetch, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) });
    const meter = inMemoryMeter({ dailyCapUsd: MAX_USD, softStop: 1, now: () => Date.now() as never });
    port = openNarrativeReview({ client, meter, now: () => Date.now() as Millis, model, vendor: setup.vendor, providers: [], router: true, judge: policy.judge }, tokens, policy.narrative.title.maxTitleChars);
  }
  const reviewer = narrativeReviewer({
    reviews: new PgNarrativeReviewRepo(db),
    narratives: new PgNarrativeRepo(db),
    junk: new PgJunkFilterRepo(db),
    merge: (from, into) =>
      withTransaction(pool, async (tx) => {
        if (!(await new PgNarrativeRepo(tx).save({ narratives: [], retired: [{ id: from, into, by: 'same_subject' }] }))) return false;
        const [state] = await new PgNarrativeRepo(tx).states([from]);
        if (state?.state !== 'merged') return false;
        await new PgNarrativeReviewRepo(tx).moveVerdicts(from, into);
        return true;
      }),
    port,
    meter: inMemoryMeter({ dailyCapUsd: MAX_USD, softStop: 1, now: () => Date.now() as never }),
    mode: DRY ? 'dry' : 'live',
    policy,
    log: { ...log, info: () => {}, child: () => ({ ...log, info: () => {} }) } as never,
    now: () => Date.now() as Millis,
  });
  const seen: string[] = [];
  const hiddenAll: { id: string; reason: string; junk: Readonly<Record<string, number>> }[] = [];
  const total = { reviewed: 0, postsRead: 0, outliers: 0, junk_bar: 0, owner_repeat: 0, promotion: 0, hidden: 0, asked: 0, merged: 0, usd: 0 };
  for (let round = 0; ; round += 1) {
    if (!JUNK_ONLY && total.usd >= MAX_USD) {
      console.log(`narrative-review: the run's $${MAX_USD} is spent`);
      break;
    }
    if (!JUNK_ONLY && round > 0) {
      const left = await balance();
      if (left !== null && left < KEEP_USD) {
        console.log(`narrative-review: the router account is down to $${left.toFixed(2)}; stopping to keep $${KEEP_USD} for the live app`);
        break;
      }
    }
    const r = await reviewer.pass({ everyAge: true, pagedOnly: true, perPass: PER_PASS, junkOnly: JUNK_ONLY, skip: seen });
    seen.push(...r.seen);
    hiddenAll.push(...r.hiddenNow);
    total.reviewed += r.reviewed;
    total.postsRead += r.postsRead;
    total.outliers += r.outliers;
    total.junk_bar += r.junk.junk_bar;
    total.owner_repeat += r.junk.owner_repeat;
    total.promotion += r.junk.promotion;
    total.hidden += r.hidden;
    total.asked += r.asked;
    total.merged += r.merged;
    total.usd += r.usd;
    console.log(`round ${round + 1}: looked at ${r.seen.length}; so far ${JSON.stringify({ ...total, usd: Math.round(total.usd * 1000) / 1000 })}${r.skipped === null ? '' : ` (${r.skipped})`}`);
    if (r.seen.length === 0 || (r.skipped !== null && r.skipped !== `reviews at the day's cap (${policy.narrative.review.perDay})`)) break;
  }
  if (hiddenAll.length > 0) {
    const titles = new Map((await pool.query(`select narrative_id, coalesce(title, '') as title, member_count from internal.narrative where narrative_id = any($1::text[])`, [hiddenAll.map((h) => h.id)])).rows.map((r: { narrative_id: string; title: string; member_count: number }) => [r.narrative_id, `${r.title} (${r.member_count} posts)`] as const));
    console.log(`${DRY ? 'would hide' : 'hid'} ${hiddenAll.length}:`);
    for (const h of hiddenAll) console.log(`  ${h.reason}  ${titles.get(h.id) ?? h.id}  ${JSON.stringify(h.junk)}  ${h.id}`);
  }
  await pool.end();
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
