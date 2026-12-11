/**
 * ONE-OFF: PUT THE OWNER'S COIN FOR A NAME ON THE POSTS AND NARRATIVES ALREADY JUDGED.
 *
 * The runner gives a post the owner's coin for its name (services/runner work/owner-name-coin.ts) when it
 * first reads the post, and judges it again only while the post is in its window. A GTA post read before
 * that rule shipped, and judged outside the window since, keeps the coin it was given — on 18 Nov, 256 GTA
 * posts on a $GTA6 volume bot. This tool does for them once what the runner does for new posts:
 *
 *   - every post with a pick from the last `--days` whose judge names one of the owner's names gets his
 *     coin as a candidate (the same row the runner writes), and its pick moved to his coin;
 *   - every narrative named after such a post (`n-<post>`) has its pick moved too.
 *
 * Picks go through the store's own `writePicks` (each change recorded in internal.coin_pick_change), with
 * the runner's own `pickWrite` and `withOwnerCoin`, so the rows are the ones the runner would write. A move
 * to an old coin is never pushed (notify launch.ts: only a post's first pick, only a coin just launched).
 *
 * `--judged` (11 Dec, $Punch) also takes every post JUDGED in the window that has no pick at all: 36 of the 39
 * posts named "punch" in the 30 days before had none, so the pick table alone never met them.
 *
 * Dry by default: prints what it would change. `--write` writes. Safe to run twice: an unchanged pick is
 * only stamped.
 *
 *   node --env-file=.env.local --experimental-strip-types tools/owner-name-coin-backfill.ts [--days 2] [--judged] [--coin <address>] [--write]
 */

import process from 'node:process';

import { DEFAULT_POLICY as P } from '../contracts/src/policy.ts';
import type { OneCoinOutcome } from '../core/src/index.ts';
import { asDb, createPool, DB_ROLE, PgOneCoinRepo, type PickWrite } from '../store/src/index.ts';
import { pickWrite } from '../services/runner/src/work/one-coin.ts';
import { ownerCoinFor, ownerRow, withOwnerCoin } from '../services/runner/src/work/owner-name-coin.ts';

const DAY_MS = 86_400_000;
const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? (process.argv[i + 1] ?? fallback) : fallback;
};
const days = Number(arg('--days', '2'));
const write = process.argv.includes('--write');
const judged = process.argv.includes('--judged');
/* Only this coin's names (`--coin <address>`): a backfill for a new name leaves every other name's posts as they are. */
const only = arg('--coin', '');

const pool = createPool(DB_ROLE.internal, { env: { DATABASE_URL_INTERNAL: process.env['DATABASE_URL_INTERNAL'] || process.env['DATABASE_URL'] }, applicationName: 'insidor-owner-name-coin-backfill' });
const db = asDb(pool);
const repo = new PgOneCoinRepo(db);
const now = Date.now();
const since = new Date(now - days * DAY_MS).toISOString();

try {
  /* The posts with a pick in the window, and their newest judge names. */
  const rows = await db.query<{ item_id: string; proposed_name: string | null; alternate_names: string[] | null }>(
    `select p.item_id, j.proposed_name, j.alternate_names
       from internal.post_coin_pick p
       join lateral (select proposed_name, alternate_names from internal.post_judgement
                      where item_id = p.item_id and prompt_id not like 'post-kind%' order by judged_at desc limit 1) j on true
      where p.updated_at >= $1
     union
     select j.item_id, j.proposed_name, j.alternate_names
       from (select distinct on (item_id) item_id, proposed_name, alternate_names from internal.post_judgement
              where $2::boolean and judged_at >= $1 and prompt_id not like 'post-kind%' order by item_id, judged_at desc) j
      where not exists (select 1 from internal.post_coin_pick p where p.item_id = j.item_id)`,
    [since, judged],
  );
  const owned = new Map<string, string>();
  for (const r of rows) {
    const own = ownerCoinFor([...(r.proposed_name === null ? [] : [r.proposed_name]), ...(r.alternate_names ?? [])]);
    if (own !== null && (only === '' || own === only)) owned.set(r.item_id, own);
  }
  const narrativeIds = (await db.query<{ narrative_id: string }>(`select narrative_id from internal.narrative_coin_pick where narrative_id = any($1::text[])`, [[...owned.keys()].map((id) => `n-${id}`)])).map((r) => r.narrative_id);

  const prevPosts = await repo.picks('post', [...owned.keys()]);
  const prevNarratives = await repo.picks('narrative', narrativeIds);
  /* The rule's own outcome is never needed here: every subject below carries the owner's coin. */
  const judge = withOwnerCoin((): OneCoinOutcome => ({ kind: 'none' }), now);
  const postWrites: PickWrite[] = [...owned].map(([id, own]) => pickWrite(id, judge([ownerRow(id, own, now)], prevPosts.get(id)), prevPosts.get(id), now, P.oneCoin.mode));
  const narrativeWrites: PickWrite[] = narrativeIds.map((id) => {
    const own = owned.get(id.slice(2))!;
    return pickWrite(id, judge([ownerRow(id.slice(2), own, now)], prevNarratives.get(id)), prevNarratives.get(id), now, P.oneCoin.mode);
  });

  const moving = (ws: readonly PickWrite[], prev: ReadonlyMap<string, { address: string | null }>) => ws.filter((w) => prev.get(w.subjectId)?.address !== w.address);
  const from = new Map<string, number>();
  for (const w of moving(postWrites, prevPosts)) {
    const a = prevPosts.get(w.subjectId)?.address ?? '(none)';
    from.set(a, (from.get(a) ?? 0) + 1);
  }
  console.log(`posts with a pick since ${since}: ${rows.length}; named by an owner's name: ${owned.size}; moving: ${moving(postWrites, prevPosts).length}`);
  console.log('moving from:', [...from].sort((a, b) => b[1] - a[1]).map(([a, n]) => `${a.slice(0, 6)}… ${n}`).join(', '));
  console.log(`narratives named after them: ${narrativeIds.length}; moving: ${moving(narrativeWrites, prevNarratives).length}`);

  if (!write) {
    console.log('dry run: nothing written (add --write)');
  } else {
    await repo.upsertCandidates([...owned].map(([id, own]) => ownerRow(id, own, now)), now);
    const changedPosts = await repo.writePicks('post', postWrites, prevPosts, P.oneCoin.mode, now);
    const changedNarratives = await repo.writePicks('narrative', narrativeWrites, prevNarratives, P.oneCoin.mode, now);
    console.log(`written: ${changedPosts} post picks, ${changedNarratives} narrative picks changed`);
  }
} finally {
  await pool.end();
}
