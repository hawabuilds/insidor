/**
 * `node --env-file=.env.local --experimental-strip-types tools/narrative-archive.ts [dry] [--out <file.md>]`
 * `node --env-file=.env.local --experimental-strip-types tools/narrative-archive.ts live [--out <file.md>]`
 *
 * ONE MEME, ONE NARRATIVE, BACK TO ITS FIRST POST (the owner, 2026-11-22: "a narrative could have
 * started a couple of months ago in our app, and the post needs to go to that same narrative … do
 * that for every single type of meme"). From policy.v252 the runner puts a new post of an old meme
 * into its old narrative (core group/narrative-archive.ts). This applies the same rule once to what
 * was made before it:
 *
 *   merges   every open narrative, oldest first, against every one that began before it: a narrative
 *            whose posts (half of them at least) carry an older one's uploaded video or picture at
 *            `narrative.archive.pictureBar` merges into it (core `archiveSweep`) — the cat in the red
 *            striped tie's four narratives were this
 *   posts    every stored good post in no narrative, back to the first day, that carries an open
 *            narrative's video or picture, joins it (core `archiveJoins`, one post at a time) — the
 *            cat's Spanish post of 2 Nov was this
 *
 *   dry   (the default) reads only and prints each merge and each post, with how it linked
 *   live  writes them in one transaction: the merges as automatic merges (0184 `merged_by`
 *         'same_picture', so they can be undone alone), the posts as the regroup's own adds
 *
 * Never a narrative the owner made a call on is merged away (he may still have one merged into his),
 * never one he hid, never a post back into a narrative he removed it from or beside a post he kept it
 * apart from. Free: stored pictures, videos and standings; nothing embedded, judged or titled. Safe to
 * run again: what is merged or placed is never planned again.
 *
 * What breaks if changed carelessly: run it after 0184 — before it the store's save drops a
 * 'same_picture' merge rather than write it as the owner's — and keep it on the runner's rule (core
 * `archiveJoins`), never a copy of it, or the history is cleaned to a rule nobody runs.
 */

import { writeFileSync } from 'node:fs';
import process from 'node:process';

import { DEFAULT_POLICY as P } from '../contracts/src/policy.ts';
import { answerPolicies, archiveJoins, archiveKeeps, archiveSweep, foldNarrativeCalls, hiddenByOwner, pairKey, type ArchiveEntry, type ArchivePost, type SweepNarrative } from '../core/src/index.ts';
import { videoKeyOf } from '../adapters/platform/registry/src/registry.ts';
import { createPool, DB_ROLE, PgLearningRepo, PgNarrativeRepo, withTransaction, type NarrativePass, type NarrativePostRow } from '../store/src/index.ts';
import { postStanding } from '../services/runner/src/work/narratives.ts';

const arg = (name: string): string | null => {
  const i = process.argv.indexOf(name);
  return i < 0 ? null : (process.argv[i + 1] ?? null);
};
const mode = process.argv[2] === 'live' ? 'live' : 'dry';
if (process.argv[2] !== undefined && !['dry', 'live', '--out'].includes(process.argv[2])) {
  console.error('usage: tools/narrative-archive.ts [dry|live] [--out <file.md>]');
  process.exit(2);
}
/* The first day posts were stored: the sweep reads back to it. */
const FIRST_DAY_MS = Date.parse('2026-10-01T00:00:00Z');
/* Far over every good post stored since: a bound on the read, not a sample. */
const MAX_STORED = 500_000;
const CHUNK = 2_000;

const pool = createPool(DB_ROLE.internal, { env: { DATABASE_URL_INTERNAL: process.env['DATABASE_URL_INTERNAL'] || process.env['DATABASE_URL'] }, applicationName: 'insidor-narrative-archive' });
try {
  const plan = await withTransaction(pool, async (tx) => {
    await tx.query('set transaction read only');
    const repo = new PgNarrativeRepo(tx);
    const callRows = await repo.calls();
    const calls = foldNarrativeCalls(callRows);
    const open = new Map<string, string[]>();
    for (const r of await repo.openMembers()) open.set(r.narrativeId, [...(open.get(r.narrativeId) ?? []), r.itemId]);
    const hidden = new Set([...open].filter(([id, members]) => hiddenByOwner(id, members, calls, P)).map(([id]) => id));
    const memberIds = [...open].filter(([id]) => !hidden.has(id)).flatMap(([, m]) => m);
    const rows = new Map<string, NarrativePostRow>();
    const pictures = new Map<string, Float32Array>();
    for (let i = 0; i < memberIds.length; i += CHUNK) {
      const ids = memberIds.slice(i, i + CHUNK);
      for (const r of await repo.standingRows(ids)) rows.set(r.itemId, r);
      for (const [k, v] of await repo.vectors(ids, P.group.image.space, 'picture')) pictures.set(k, v);
    }
    const asPost = (id: string): ArchivePost => ({ itemId: id, picture: pictures.get(id) ?? null, video: videoKeyOf(rows.get(id)?.media) });
    const narratives: SweepNarrative[] = [...open].filter(([id]) => !hidden.has(id)).map(([id, members]) => ({
      id,
      posts: members.map(asPost),
      oldestMs: Math.min(...members.map((m) => rows.get(m)?.atMs ?? Number.POSITIVE_INFINITY)),
    }));
    const membersOf = new Map([...open].map(([id, m]) => [id, new Set(m)] as const));
    const blocked = (itemId: string, narrativeId: string): boolean =>
      [...(calls.removed.get(itemId) ?? [])].some((m) => membersOf.get(narrativeId)?.has(m) ?? false) || [...(membersOf.get(narrativeId) ?? [])].some((m) => calls.apart.has(pairKey(itemId, m)));
    const ownerCalled = new Set(callRows.flatMap((c) => [c.narrativeId, ...(c.otherId === null ? [] : [c.otherId])]));
    const merges = archiveSweep(narratives, ownerCalled, blocked, P);

    /* The narratives after the merges, as the runner's archive holds them, for the loose posts. */
    const into = new Map(merges.map((m) => [m.from, m.into] as const));
    const after = new Map<string, { members: Set<string>; entries: ArchiveEntry[] }>();
    for (const n of [...narratives].sort((a, b) => a.oldestMs - b.oldestMs)) {
      const id = into.get(n.id) ?? n.id;
      const t = after.get(id) ?? { members: new Set<string>(), entries: [] };
      for (const x of n.posts) {
        t.members.add(x.itemId);
        if (archiveKeeps(x, t.entries, P)) t.entries.push({ ...x, seq: 0 });
      }
      after.set(id, t);
    }
    for (const [id, t] of after) membersOf.set(id, t.members);

    /* Every stored good post in no narrative, back to the first day, held to the runner's standing. */
    const learning = new PgLearningRepo(tx);
    const applied = await learning.latestApplied();
    const standingOf = postStanding(answerPolicies(P, { cutoff: applied?.cutoff ?? null, chosenOn: applied?.cutoffModel ?? null }), P);
    const stored = (await repo.storedGood(FIRST_DAY_MS, Date.now(), MAX_STORED, P.narrative.searchedPosts)).filter((r) => standingOf(r) === 'good');
    const inOne = new Set<string>();
    for (let i = 0; i < stored.length; i += 5_000) for (const id of (await repo.ofPosts(stored.slice(i, i + 5_000).map((r) => r.itemId))).keys()) inOne.add(id);
    const loose = stored.filter((r) => !inOne.has(r.itemId));
    const loosePictures = new Map<string, Float32Array>();
    for (let i = 0; i < loose.length; i += CHUNK) for (const [k, v] of await repo.vectors(loose.slice(i, i + CHUNK).map((r) => r.itemId), P.group.image.space, 'picture')) loosePictures.set(k, v);
    const candidates = loose
      .map((r) => ({ key: r.itemId, posts: [{ itemId: r.itemId, picture: loosePictures.get(r.itemId) ?? null, video: videoKeyOf(r.media) }], since: -1 }))
      .filter((c) => c.posts[0]?.picture !== null || c.posts[0]?.video !== null);
    const archive = [...after].map(([id, t]) => ({ id, members: t.members, entries: t.entries }));
    const joins = archiveJoins(candidates, archive, blocked, P);
    const stored2 = await repo.byIds([...new Set([...merges.flatMap((m) => [m.from, m.into]), ...[...joins.values()].map((j) => j.into)])]);
    const looseById = new Map(loose.map((r) => [r.itemId, r] as const));
    return { narratives: new Map(stored2.map((s) => [s.id, s] as const)), sizes: new Map([...open].map(([id, m]) => [id, m.length] as const)), merges, joins, looseById, considered: { narratives: narratives.length, hidden: hidden.size, loose: loose.length, looseWithPicture: candidates.length } };
  });

  if (mode === 'live' && (plan.merges.length > 0 || plan.joins.size > 0)) {
    await withTransaction(pool, async (tx) => {
      const repo = new PgNarrativeRepo(tx);
      /* The merges first, so each post joins where its narrative's posts now are. */
      await repo.save({ narratives: [], retired: plan.merges.map((m) => ({ id: m.from, into: m.into, by: 'same_picture' as const })), removed: [] });
      const added = new Map<string, string[]>();
      for (const [itemId, j] of plan.joins) added.set(j.into, [...(added.get(j.into) ?? []), itemId]);
      const now = await repo.byIds([...added.keys()]);
      const narratives: NarrativePass['narratives'][number][] = now.map((s) => {
        const add = added.get(s.id) ?? [];
        const own = s.members.filter((m) => !(s.early ?? []).includes(m));
        const newest = Math.max(s.newestPostAtMs ?? 0, ...add.map((m) => plan.looseById.get(m)?.atMs ?? 0));
        return { id: s.id, members: [...own, ...add], added: add, early: [], anchor: s.anchor, newestPostAtMs: newest > 0 ? newest : null, shown: s.shown, changed: true };
      });
      await repo.save({ narratives, retired: [], removed: [] });
    });
  }

  const t = (id: string) => {
    const x = plan.narratives.get(id);
    return `"${x?.title ?? '(no title yet)'}" ${id} (${plan.sizes.get(id) ?? x?.members.length ?? 0} posts)`;
  };
  const lines = [
    `# One meme, one narrative (${mode}): ${plan.merges.length} merges, ${plan.joins.size} posts placed`,
    '',
    `Read: ${plan.considered.narratives} open narratives (${plan.considered.hidden} hidden by the owner, left alone); ${plan.considered.loose} good posts in no narrative, ${plan.considered.looseWithPicture} with a picture or video.`,
    `Rule (policy ${P.version} narrative.archive): the same uploaded video, or a picture at least ${P.narrative.archive.pictureBar} alike, on at least ${P.narrative.archive.minShare} of the newer narrative's posts. Never an owner-called narrative merged away.`,
    '',
    '## Merges (newer → older)',
    '',
    ...plan.merges.map((m) => `- ${t(m.from)} → ${t(m.into)} — ${m.join.how} ${m.join.score.toFixed(3)}, ${m.join.matched.length} posts carry it`),
    '',
    '## Posts placed',
    '',
    ...[...plan.joins].map(([itemId, j]) => `- ${itemId} "${(plan.looseById.get(itemId)?.body ?? '').replace(/\s+/g, ' ').slice(0, 80)}" → ${t(j.into)} — ${j.how} ${j.score.toFixed(3)}`),
  ];
  console.log(lines.join('\n'));
  const out = arg('--out');
  if (out !== null) writeFileSync(out, lines.join('\n') + '\n');
} finally {
  await pool.end();
}
