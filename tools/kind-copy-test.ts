/**
 * `SPEND=live node --env-file=.env.local --experimental-strip-types tools/kind-copy-test.ts --yes [--cap=1.5] [--labels=PLUSH,MASCOT,REALITY_TV] [--plan]`
 *
 * THE KIND QUESTION'S COPY TEST: the prompt files as they are on disk, asked of the posts that must
 * never be held and of the owner's recent "Not a meme" posts, before a new held kind goes live (the
 * owner's rule: a judge change is copy-tested first; memory "judge change safety").
 *
 * It asks ONLY the kind question (adapters/judge/anthropic/prompts/post-veto*.txt), through the same
 * open judge, model, batch size and picture size the live runner uses, and prints for each set how
 * many posts the new labels (`--labels`) would hold:
 *
 *   runners   up to four posts linked to each coin on the owner-reviewed real-runner list
 *             (reports/real-runners-2026-11-09.md) — every one held here is a runner the change
 *             would miss, named first;
 *   kept      posts the owner called "Is a meme" or listed as a meme (gold, missed, coined) in the
 *             last 40 days — every one held is a meme the change would hide;
 *   not       the owner's "Not a meme" posts of the last 10 days — the ones it is meant to catch.
 *
 * Nothing live changes: no setting, no table but the spend ledger (learning book, test line).
 *
 * Its own tool, not judge-open-eval's, because that one asks the post question first and the kind
 * question only of what passes; a new held kind must be measured on posts the post question would
 * pass AND on runners it might not, so every post here is asked the kind question directly.
 *
 * What breaks if changed carelessly: the sets. Drop the runner set and the test cannot show the one
 * failure the owner forbids (a runner held off For You).
 */

import { readFileSync } from 'node:fs';
import { createPool, DB_ROLE } from '../store/src/index.ts';
import { DEFAULT_POLICY as P } from '../contracts/src/policy.ts';
import { storyId } from '../contracts/src/ids.ts';
import { openChatClient, openJudge } from '../adapters/judge/openai-compatible/src/index.ts';
import { openGradeSetup } from './lib/pass-rates.ts';
import { openSharedMeter } from './lib/shared-meter.ts';

const arg = (k: string): string | undefined => process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=')[1];
const capUsd = Number(arg('cap') ?? '1.5');
const labels = new Set((arg('labels') ?? 'PLUSH,MASCOT,REALITY_TV').split(','));
const plan = process.argv.includes('--plan');
if (!plan && (process.env['SPEND'] !== 'live' || !process.argv.includes('--yes'))) throw new Error('spends money: run with SPEND=live and --yes (or --plan to see the sets)');

type Group = 'runners' | 'kept' | 'not';
interface Post { readonly group: Group; readonly id: string; readonly text: string; readonly pic: string | null; readonly note: string; readonly oldKind: string | null }

const addresses = [...readFileSync(new URL('../reports/real-runners-2026-11-09.md', import.meta.url), 'utf8').matchAll(/\| (\$[^|]+?) \|[^\n]*?`([1-9A-HJ-NP-Za-km-z]{32,44})`/g)].map((m) => ({ ticker: m[1]!.trim(), address: m[2]! }));

const pool = createPool(DB_ROLE.internal, { env: { DATABASE_URL_INTERNAL: process.env['DATABASE_URL_INTERNAL'] || process.env['DATABASE_URL'] }, applicationName: 'insidor-kind-copy-test' });
const db = await pool.connect();
await db.query('begin read only');
const pic = `coalesce(i.media->0->>'uri', null)`;
const runnerRows = (
  await db.query<{ id: string; text: string; pic: string | null; address: string; old: string | null }>(
    `select x.item_id id, x.body text, x.pic, x.address, (select kind from internal.kind_asked k where k.item_id = x.item_id order by asked_at desc limit 1) old
       from (select i.item_id, i.body, ${pic} pic, l.address,
                    row_number() over (partition by l.address order by i.posted_at) n
               from internal.coin_post_link l join public.item i on i.source = l.source and i.source_item_id = l.source_item_id
              where l.address = any($1::text[])) x
      where x.n <= 4`,
    [addresses.map((a) => a.address)],
  )
).rows;
const tickerOf = new Map(addresses.map((a) => [a.address, a.ticker]));
const keptRows = (
  await db.query<{ id: string; text: string; pic: string | null; old: string | null }>(
    `with cur as (select distinct on (item_id) item_id, verdict, created_at from internal.owner_feedback where subject_kind = 'post' order by item_id, created_at desc, id desc),
          k as (select item_id from cur where verdict = 'meme' and created_at > now() - interval '40 days'
                union select le.item_id from internal.label_embedding le where le.label = 'meme' and le.created_at > now() - interval '40 days'
                        and not exists (select 1 from cur where cur.item_id = le.item_id and cur.verdict = 'not'))
     select i.item_id id, i.body text, ${pic} pic, (select kind from internal.kind_asked ka where ka.item_id = i.item_id order by asked_at desc limit 1) old
       from k join public.item i on i.item_id = k.item_id order by i.item_id desc limit 500`,
  )
).rows;
const notRows = (
  await db.query<{ id: string; text: string; pic: string | null; old: string | null }>(
    `with cur as (select distinct on (item_id) item_id, verdict, created_at from internal.owner_feedback where subject_kind = 'post' order by item_id, created_at desc, id desc)
     select i.item_id id, i.body text, ${pic} pic, (select kind from internal.kind_asked ka where ka.item_id = i.item_id order by asked_at desc limit 1) old
       from cur join public.item i on i.item_id = cur.item_id
      where cur.verdict = 'not' and cur.created_at > now() - interval '10 days' order by cur.created_at desc limit 500`,
  )
).rows;
await db.query('rollback');
db.release();
await pool.end();

const runnerIds = new Set(runnerRows.map((r) => r.id));
const posts: Post[] = [
  ...runnerRows.map((r): Post => ({ group: 'runners', id: r.id, text: r.text ?? '', pic: r.pic, note: tickerOf.get(r.address) ?? r.address, oldKind: r.old })),
  ...keptRows.filter((r) => !runnerIds.has(r.id)).map((r): Post => ({ group: 'kept', id: r.id, text: r.text ?? '', pic: r.pic, note: '', oldKind: r.old })),
  ...notRows.map((r): Post => ({ group: 'not', id: r.id, text: r.text ?? '', pic: r.pic, note: '', oldKind: r.old })),
];
const count = (g: Group): number => posts.filter((p) => p.group === g).length;
console.log(`sets: runners ${count('runners')} posts of ${new Set(runnerRows.map((r) => r.address)).size}/${addresses.length} runner coins, kept ${count('kept')}, not ${count('not')}`);
if (plan) process.exit(0);

const { setup, model } = await openGradeSetup(process.env);
const client = openChatClient({
  vendor: setup.vendor, apiKey: setup.apiKey, baseUrl: setup.baseUrl, model: model.id, vision: model.vision, maxOutputTokens: P.judge.postBatchMaxOutputTokens,
  timeoutMs: P.judge.timeoutMs, maxAttempts: P.judge.maxAttempts, backoffMs: P.judge.backoffMs, maxWaitMs: P.judge.maxWaitMs,
  maxFrameBytes: P.judge.maxFrameBytes, pictureSize: 'small', providers: setup.providers, fetch: globalThis.fetch, sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  router: setup.router !== false,
});
const shared = await openSharedMeter(capUsd, process.env, 'learning');
const meter = shared.meter;
const maxBatch = P.qualify.batchSize;
const judge = openJudge({ client, meter, now: Date.now, model, vendor: setup.vendor, policy: { ...P.judge, maxOutputTokens: P.judge.postBatchMaxOutputTokens }, maxBatch, question: 'kind' });
const subjectOf = (p: Post) => ({
  storyId: storyId(`kind-${p.id.replaceAll(':', '-')}`),
  texts: p.text.trim() === '' ? [] : [p.text.slice(0, P.judge.maxCharsPerText)],
  media: p.pic === null ? [] : [{ kind: 'image' as const, uri: p.pic, width: null, height: null, durationMs: null }],
  distinctAuthors: 1,
  distinctSources: 1,
});
const budget = () => ({ capUsd: meter.line().capUsd, spentUsd: meter.line().spentUsd, maxCalls: null, deadline: Date.now() + 120_000 });
const answer = new Map<string, string>();
const chunks = Array.from({ length: Math.ceil(posts.length / maxBatch) }, (_, k) => posts.slice(k * maxBatch, (k + 1) * maxBatch));
let next = 0;
const lane = async (): Promise<void> => {
  while (next < chunks.length) {
    const part = chunks[next++]!;
    for (let attempt = 0; attempt < 2; attempt++) {
      const todo = part.filter((p) => !answer.has(p.id));
      if (todo.length === 0) break;
      const out = (await judge.judge(todo.map(subjectOf), budget())).value;
      out.forEach((o, i) => {
        if (o.kind === 'judged') answer.set(todo[i]!.id, (o.judgement.proposedName ?? '').trim().toUpperCase());
      });
    }
  }
};
await Promise.all(Array.from({ length: 4 }, lane));
console.log(`asked ${posts.length}, answered ${answer.size}, spent $${meter.line().spentUsd.toFixed(3)}`);

for (const g of ['runners', 'kept', 'not'] as const) {
  const of = posts.filter((p) => p.group === g);
  const held = of.filter((p) => labels.has(answer.get(p.id) ?? ''));
  const by: Record<string, number> = {};
  for (const p of held) by[answer.get(p.id)!] = (by[answer.get(p.id)!] ?? 0) + 1;
  console.log(`\n${g}: ${held.length} of ${of.length} held by the new labels ${JSON.stringify(by)}`);
  for (const p of held.slice(0, g === 'not' ? 25 : 200)) console.log(`  ${answer.get(p.id)}\t${p.id}\t${p.note}\twas ${p.oldKind ?? '-'}\t${p.text.replace(/\s+/g, ' ').slice(0, 110)}`);
}
await shared.close();
