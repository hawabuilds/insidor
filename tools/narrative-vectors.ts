/**
 * `node --env-file=.env.local --experimental-strip-types tools/narrative-vectors.ts [dry]`
 * `node --env-file=.env.local --experimental-strip-types tools/narrative-vectors.ts live [--pace <ms>]`
 *
 * EACH NARRATIVE'S MEANING, FILLED ONCE (store 0185 internal.narrative_vector). From policy.v256 the
 * same-subject rule (core group/narrative-same.ts) reaches every shown narrative, however old, and
 * reads its meaning from its kept summed vector; the runner adds each post it places from then on. This
 * fills the sum for every open narrative made before: each post's words-and-picture vector, read where
 * the store still holds it (internal.post_embedding keeps three days) and embedded again on our own
 * embedding service (services/embed, no vendor spend) where it does not — the runner's own input (core
 * `embedInput` over the post's words and first picture), so a kept sum is the sum the runner would
 * have made.
 *
 *   dry   (the default) counts: narratives with no kept sum, their posts, how many need embedding
 *   live  embeds and writes, a batch at a time with `--pace` ms between batches (default 500), each
 *         hundred narratives' sums written as soon as their posts are embedded, so a stopped run keeps
 *         what it wrote and carries on; a dropped connection waits and asks again
 *
 * Run it BEFORE the runner that writes sums is deployed: a narrative filled here and then given posts by
 * a runner that adds them is right; one given posts by that runner first and then filled here would
 * count those posts twice. Safe to run again: a narrative with a kept sum is skipped.
 *
 * What breaks if changed carelessly: the input. A vector made from anything but `embedInput` over the
 * post's words and `postPicture` is in another place in the space, and the rule's 0.877 bar means
 * something else for it.
 */

import process from 'node:process';

import type { Millis } from '../contracts/src/vocabulary.ts';
import { DEFAULT_POLICY as P } from '../contracts/src/policy.ts';
import { embedInput, postPicture } from '../core/src/index.ts';
import { inMemoryMeter } from '../adapters/meter/spend/src/index.ts';
import { asDb, createPool, DB_ROLE, PgNarrativeRepo, withTransaction } from '../store/src/index.ts';
import { ownEmbed } from './lib/own-embed.ts';

const arg = (name: string): string | null => {
  const i = process.argv.indexOf(name);
  return i < 0 ? null : (process.argv[i + 1] ?? null);
};
const live = process.argv[2] === 'live';
const PACE_MS = Number(arg('--pace') ?? 500);
const SPACE = P.group.image.postSpace;
const WRITE_EVERY = 100;
const RETRIES = 30;
const RETRY_MS = 10_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const pool = createPool(DB_ROLE.internal, { env: { DATABASE_URL_INTERNAL: process.env['DATABASE_URL_INTERNAL'] || process.env['DATABASE_URL'] }, applicationName: 'insidor-narrative-vectors' });
/* An idle client dropped by the pooler or the network is not an error that ends the run. */
pool.on('error', (e) => console.warn(`  pool: ${e.message.slice(0, 80)}`));
try {
  const plan = await withTransaction(pool, async (tx) => {
    await tx.query('set transaction read only');
    const repo = new PgNarrativeRepo(tx);
    const open = new Map<string, string[]>();
    for (const r of await repo.openMembers()) open.set(r.narrativeId, [...(open.get(r.narrativeId) ?? []), r.itemId]);
    const have = new Set((await tx.query<{ narrative_id: string }>(`select narrative_id from internal.narrative_vector where space = $1`, [SPACE])).map((r) => r.narrative_id));
    const todo = [...open].filter(([id]) => !have.has(id));
    const posts = [...new Set(todo.flatMap(([, m]) => m))];
    const held = new Map<string, Float32Array>();
    for (let i = 0; i < posts.length; i += 2_000) for (const [k, v] of await repo.vectors(posts.slice(i, i + 2_000), SPACE, 'post')) held.set(k, v);
    return { todo, posts, held, had: have.size };
  });
  console.log(`${plan.todo.length} open narratives with no kept sum (${plan.had} have one); ${plan.posts.length} posts, ${plan.held.size} with a vector held, ${plan.posts.length - plan.held.size} to embed.`);
  if (!live) process.exit(0);

  const meter = inMemoryMeter({ dailyCapUsd: 0.5, softStop: 1, now: () => Date.now() });
  const embed = ownEmbed(meter);
  const repo = new PgNarrativeRepo(asDb(pool));
  /* A dropped connection (the laptop's network, the pooler) waits and asks again, never ends the run. */
  const patient = async <T>(what: string, run: () => Promise<T>): Promise<T> => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await run();
      } catch (e) {
        if (attempt >= RETRIES) throw e;
        console.warn(`  ${what} failed (${e instanceof Error ? e.message.slice(0, 80) : String(e)}); again in ${attempt * RETRY_MS / 1000}s`);
        await sleep(attempt * RETRY_MS);
      }
    }
  };
  const vectorOf = new Map(plan.held);
  let embedded = 0;
  let failed = 0;
  let written = 0;
  let empty = 0;
  /* Narratives a hundred at a time: their posts embedded, then their sums written, so a stopped run keeps every finished hundred. */
  for (let n = 0; n < plan.todo.length; n += WRITE_EVERY) {
    const part = plan.todo.slice(n, n + WRITE_EVERY);
    const missing = [...new Set(part.flatMap(([, m]) => m))].filter((id) => !vectorOf.has(id));
    for (let i = 0; i < missing.length; i += embed.maxBatch) {
      const ids = missing.slice(i, i + embed.maxBatch);
      const rows = await patient('post read', () => repo.standingRows(ids));
      const byId = new Map(rows.map((r) => [r.itemId, r] as const));
      const asked = ids.flatMap((id) => {
        const r = byId.get(id);
        if (r === undefined) return [];
        const input = embedInput(r.body, postPicture(r.media), P);
        return input.text === '' && input.picture === null ? [] : [{ id, input }];
      });
      if (asked.length > 0) {
        try {
          const got = await patient('embed', () => {
            const line = meter.line();
            return embed.embedPosts!(asked.map((a) => a.input), { capUsd: line.capUsd, spentUsd: line.spentUsd, maxCalls: null, deadline: (Date.now() + 120_000) as Millis });
          });
          got.value.forEach((v, j) => {
            const a = asked[j];
            if (a !== undefined && v !== null && v.space === SPACE) {
              vectorOf.set(a.id, Float32Array.from(v.values));
              embedded += 1;
            } else failed += 1;
          });
        } catch (e) {
          failed += asked.length;
          console.warn(`  a batch not embedded: ${e instanceof Error ? e.message.slice(0, 120) : String(e)}`);
        }
      }
      await sleep(PACE_MS);
    }
    const sums = part.flatMap(([narrativeId, members]) => {
      const vs = members.map((m) => vectorOf.get(m)).filter((v): v is Float32Array => v !== undefined);
      if (vs.length === 0) {
        empty += 1;
        return [];
      }
      const sum = new Array<number>(vs[0]?.length ?? 0).fill(0);
      for (const v of vs) for (let k = 0; k < sum.length; k += 1) sum[k] = (sum[k] ?? 0) + (v[k] ?? 0);
      return [{ narrativeId, space: SPACE, sum, posts: vs.length }];
    });
    await patient('write', () => repo.addVectors(sums));
    written += sums.length;
    /* Each finished hundred's posts are not needed again: memory stays one hundred narratives' worth. */
    for (const [, m] of part) for (const id of m) vectorOf.delete(id);
    console.log(`  ${Math.min(n + WRITE_EVERY, plan.todo.length)}/${plan.todo.length} narratives: ${written} written, ${embedded} posts embedded, ${failed} not`);
  }
  console.log(`written: ${written} narratives with a kept sum; ${empty} with no post that could be embedded; ${embedded} posts embedded, ${failed} not.`);
} finally {
  await pool.end();
}
