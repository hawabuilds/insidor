/**
 * `node --env-file=.env.local --experimental-strip-types tools/character-teach.ts [due | run] [--limit <n>]`
 *
 * THE NIGHTLY LESSON FOR OUR OWN CHARACTER MODEL (the owner, 2026-11-28: "lets do the extra dollar"). The live
 * same-character question (policy.v271, the `strong-vision` model) is asked only where a post could join, about
 * 190 times a day and some 40 "same" answers: months of labels before our own model can take over. Once a UTC
 * night this asks the same model the same question about up to `--limit` (default 350) more pairs from the last
 * day's pictures, the uncertain ones only:
 *
 *   inside     two different pictures of one narrative, 0.55-0.97 alike (the same character in new scenes, or not)
 *   across     a For You post in no narrative and the narrative picture it is most like, 0.62-0.97
 *
 * half of each, pairs already answered left out. The answers are stored beside the live ones
 * (internal.image_pair_check) under `teach:` + the live prompt id, so the live question's daily cap and its
 * cache never count or reuse them, and tools/character-labels.ts exports both as our model's training labels.
 *
 *   due   what the projector's schedule asks every ten minutes: after 01:00 UTC, if tonight's lesson has no
 *         answer yet, `run`
 *   run   tonight's lesson now
 *
 * ★ IT PAYS, AND STOPS ITSELF. About $0.003 a question, so about $1 a night. It asks nothing when the router
 * account holds under `KEEP_USD` (a day of the live app's own spend), stops at `MAX_USD` and at once on a
 * 402. The pictures go to the router as the live question sends them (the adapter reads each one first).
 *
 * What breaks if changed carelessly: the `teach:` prefix. Without it these answers would fill the live
 * question's day cap at night, and the joins would stop asking.
 */

import process from 'node:process';

import { DEFAULT_POLICY as P } from '../contracts/src/policy.ts';
import { inMemoryMeter } from '../adapters/meter/spend/src/index.ts';
import { openChatClient, openSameCharacter, routerModelFor, listModels } from '../adapters/judge/openai-compatible/src/index.ts';
import { readOpenJudgeSetup } from '../adapters/judge/openai-compatible/src/setup.ts';
import { createPool, DB_ROLE, PgImagePairRepo, asDb } from '../store/src/index.ts';

const MODE = process.argv[2] ?? 'run';
const arg = (name: string, d: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1]! : d;
};
const LIMIT = Number(arg('limit', '350'));
const DUE_HOUR_UTC = 1;
const KEEP_USD = 6;
const MAX_USD = 1.5;
const PARALLEL = 6;
const TEACH = 'teach:';
const SPACE = P.group.image.space;
const C = P.narrative.archive.character;

const pool = createPool(DB_ROLE.internal, { env: { DATABASE_URL_INTERNAL: process.env['DATABASE_URL_INTERNAL'] || process.env['DATABASE_URL'] }, applicationName: 'insidor-character-teach', max: 1 } as never);
const q = async <T,>(sql: string, params: unknown[] = []): Promise<T[]> => (await pool.query(sql, params)).rows as T[];
const dot = (a: Float32Array, b: Float32Array): number => {
  let s = 0;
  for (let i = 0; i < a.length; i += 1) s += a[i]! * b[i]!;
  return s;
};

async function vectors(ids: readonly string[]): Promise<Map<string, { uri: string; v: Float32Array }>> {
  const out = new Map<string, { uri: string; v: Float32Array }>();
  for (let i = 0; i < ids.length; i += 1000) {
    for (const r of await q<{ subject_id: string; uri: string; v: string }>(
      `select distinct on (subject_id) subject_id, uri, embedding::text as v from internal.image_embedding
        where subject_kind = 'item' and space = $2 and subject_id = any($1) order by subject_id, uri`,
      [ids.slice(i, i + 1000), SPACE])) out.set(r.subject_id, { uri: r.uri, v: Float32Array.from(JSON.parse(r.v) as number[]) });
  }
  return out;
}

async function lessonAnswered(dayStart: Date): Promise<boolean> {
  const r = await q<{ n: number }>(`select count(*)::int as n from internal.image_pair_check where checked_at >= $1 and starts_with(prompt_id, $2)`, [dayStart.toISOString(), TEACH]);
  return (r[0]?.n ?? 0) > 0;
}

async function run(): Promise<void> {
  const setup = readOpenJudgeSetup(process.env) as Record<string, unknown> & { state: string; vendor: string; apiKey: string; baseUrl: string };
  if (setup.state !== 'configured' || C.model === null) {
    console.log('character-teach: no router key or no model for the question; nothing asked');
    return;
  }
  /* A day of the live app's own spend is never touched (2026-11-15: a labelling job emptied the account and the judge stopped). */
  const credits = await fetch(`${setup.baseUrl}/credits`, { headers: { authorization: `Bearer ${setup.apiKey}` } }).then((r) => r.json()).catch(() => null) as { data?: { total_credits?: number; total_usage?: number } } | null;
  const left = credits?.data?.total_credits !== undefined && credits.data.total_usage !== undefined ? credits.data.total_credits - credits.data.total_usage : null;
  if (left === null || left < KEEP_USD) {
    console.log(`character-teach: the router account holds ${left === null ? 'an unknown amount' : `$${left.toFixed(2)}`}, under $${KEEP_USD}; nothing asked`);
    return;
  }
  const modelId = routerModelFor(C.model);
  const model = (await listModels(globalThis.fetch, setup.baseUrl, P.judge.timeoutMs)).find((m) => m.id === modelId);
  if (model === undefined || model.usdPerInputToken === null) {
    console.log(`character-teach: the router lists no priced ${modelId}; nothing asked`);
    return;
  }

  /* The last day's pictures: For You posts in no narrative, and the pictures of narratives grown in the last week. */
  const members = await q<{ narrative_id: string; item_id: string }>(
    `select m.narrative_id, m.item_id from internal.narrative_member m join internal.narrative n using (narrative_id)
      where n.state = 'open' and n.shown and n.posts_changed_at > now() - interval '7 days'`);
  const loose = (await q<{ item_id: string }>(
    `select distinct f.item_id from public.feed_post f where f.feed_id = 'fyp' and f.first_shown_at > now() - interval '1 day'
        and not exists (select 1 from internal.narrative_member x where x.item_id = f.item_id)`)).map((r) => r.item_id);
  const mv = await vectors([...new Set(members.map((m) => m.item_id))]);
  const lv = await vectors(loose);
  const byNarrative = new Map<string, { uri: string; v: Float32Array }[]>();
  for (const m of members) {
    const v = mv.get(m.item_id);
    if (v !== undefined) byNarrative.set(m.narrative_id, [...(byNarrative.get(m.narrative_id) ?? []), v]);
  }
  const inside: [string, string][] = [];
  for (const list of byNarrative.values()) {
    const found: [string, string][] = [];
    for (let i = 0; i < list.length && found.length < 2; i += 1) {
      for (let j = i + 1; j < list.length && found.length < 2; j += 1) {
        const s = dot(list[i]!.v, list[j]!.v);
        if (s >= 0.55 && s < 0.97 && list[i]!.uri !== list[j]!.uri) found.push([list[i]!.uri, list[j]!.uri]);
      }
    }
    inside.push(...found);
  }
  const all = [...mv.values()];
  const across: [string, string][] = [];
  for (const v of lv.values()) {
    let best: { s: number; uri: string } | null = null;
    for (const m of all) {
      const s = dot(v.v, m.v);
      if (s < 0.97 && (best === null || s > best.s)) best = { s, uri: m.uri };
    }
    if (best !== null && best.s >= 0.62 && best.uri !== v.uri) across.push([v.uri, best.uri]);
  }
  /* Left out: any pair already answered under any prompt (the live question's or an earlier night's).
     The database orders each pair (least/greatest under its own collation, as the stored rows are);
     JavaScript's `<` disagrees with it on mixed-case ids, so the answered set is matched in both orders. */
  const wanted = [...inside, ...across];
  const done = new Set((await q<{ k: string }>(
    `select uri_a || '|' || uri_b as k from internal.image_pair_check
      where (uri_a, uri_b) in (select least(x, y), greatest(x, y) from unnest($1::text[], $2::text[]) as t(x, y))`,
    [wanted.map((p) => p[0]), wanted.map((p) => p[1])])).map((r) => r.k));
  const unanswered = ([a, b]: [string, string]) => !done.has(`${a}|${b}`) && !done.has(`${b}|${a}`);
  const ordered = (a: string, b: string): [string, string] => (a < b ? [a, b] : [b, a]);
  const freshInside = inside.map(([a, b]) => ordered(a, b)).filter(unanswered);
  const freshAcross = across.map(([a, b]) => ordered(a, b)).filter(unanswered);
  const half = Math.floor(LIMIT / 2);
  const lesson = [...freshInside.slice(0, half), ...freshAcross.slice(0, LIMIT - Math.min(half, freshInside.length))].slice(0, LIMIT);
  console.log(`character-teach: ${freshInside.length} inside and ${freshAcross.length} across pairs unanswered; asking ${lesson.length}`);

  const client = openChatClient({ vendor: setup.vendor, apiKey: setup.apiKey, baseUrl: setup.baseUrl, model: model.id, vision: model.vision, maxOutputTokens: C.maxOutputTokens, timeoutMs: P.judge.timeoutMs, maxAttempts: 2, backoffMs: 1_000, maxWaitMs: 10_000, maxFrameBytes: P.judge.maxFrameBytes, pictureSize: 'small', providers: [], router: true, fetch: globalThis.fetch, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) });
  const meter = inMemoryMeter({ dailyCapUsd: MAX_USD, softStop: 1, now: () => Date.now() as never });
  const question = openSameCharacter({ client, meter, now: () => Date.now() as never, model, vendor: setup.vendor, providers: [], router: true, judge: P.judge }, C.maxOutputTokens);
  const promptId = `${TEACH}${question.sameSubjectPromptId}`;
  const pairs = new PgImagePairRepo(asDb(pool));
  const img = (uri: string) => ({ kind: 'image' as const, uri, width: null, height: null, durationMs: null });
  let spent = 0;
  let next = 0;
  let stop: string | null = null;
  const tally = { yes: 0, no: 0, unsure: 0, none: 0 };
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    while (stop === null && next < lesson.length) {
      const [a, b] = lesson[next++]!;
      if (spent >= MAX_USD) {
        stop = `the night's $${MAX_USD} is spent`;
        break;
      }
      try {
        const r = await question.sameSubject(img(a), img(b), { capUsd: MAX_USD, spentUsd: spent, maxCalls: 1, deadline: (Date.now() + 90_000) as never } as never);
        spent += r.spend.usd;
        if (r.value === null) {
          tally.none += 1;
          continue;
        }
        tally[r.value] += 1;
        await pairs.record(a, b, promptId, r.value, question.id, Date.now() as never, r.spend.usd);
      } catch (e) {
        const text = e instanceof Error ? e.message : String(e);
        if (/402|credit/i.test(text)) stop = `the router refused for credit: ${text}`;
        tally.none += 1;
      }
    }
  }));
  console.log(`character-teach: asked ${Math.min(next, lesson.length)}, yes ${tally.yes}, no ${tally.no}, unsure ${tally.unsure}, no answer ${tally.none}, spent $${spent.toFixed(3)}${stop === null ? '' : `; stopped: ${stop}`}`);
}

async function main(): Promise<void> {
  try {
    if (MODE === 'due') {
      const now = new Date();
      if (now.getUTCHours() < DUE_HOUR_UTC) return;
      const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
      if (await lessonAnswered(dayStart)) return;
    }
    await run();
  } finally {
    await pool.end();
  }
}

main().catch((e: unknown) => {
  console.error(`character-teach failed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
