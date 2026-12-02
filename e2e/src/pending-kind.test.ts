/**
 * ★ A POST LET IN BEFORE ITS KIND CHECK FINISHED COMES OFF FOR YOU (policy.v283, Policy.rising.pendingKind,
 * services/project feed-members.ts `withdrawPendingKind`; the owner's 2 Dec Not a meme taps on a rain mascot,
 * a plush bear and a Sarkozy verdict), on the real schema (PGlite, every migration). Four posts the judge said
 * yes to join For You in a quick frame before the kind question has answered. Then: one is held PLUSH two
 * minutes after it joined and is withdrawn at the next frame; one is held the same way but the owner called it
 * a meme, and it stays; one is held PLUSH ninety minutes after it joined, past the hour, and stays in the
 * scroll (0075: the judge changing its mind takes nothing out); one is answered OTHER, and stays. Nothing is
 * fetched or spent.
 */

import { strict as assert } from 'node:assert';
import { before, test } from 'node:test';

import type { Millis } from '@insidor/contracts';
import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';
import { quickForYou } from '@insidor/project/src/quick-frame.ts';
import type { Db } from '@insidor/store';

import { migratedDb } from './db.ts';

const MIN = 60_000;
const NOW = Math.floor(Date.now() / MIN) * MIN;
const iso = (ms: number) => new Date(ms).toISOString();
const policy = { ...DEFAULT_POLICY, rising: { ...DEFAULT_POLICY.rising, varietyOn: false, authorShare: { ...DEFAULT_POLICY.rising.authorShare, on: false } } };

const TAKEN = 'x:8001';
const MEME = 'x:8002';
const LATE = 'x:8003';
const PLAIN = 'x:8004';
const ALL = [TAKEN, MEME, LATE, PLAIN];
const ANSWERED_AT = NOW - 60 * MIN;

let db: Db;

const kindAnswer = async (itemId: string, kind: string, atMs: number, held: boolean) => {
  /* A held kind is filed as the post's latest judgement (runner score-posts.ts); every kind answer is noted in 0095. */
  if (held) {
    await db.query(
      `insert into internal.post_judgement (item_id, judged_at, member_count, judge_id, prompt_id, looked_at, coinable, confidence, proposed_name, alternate_names, subject_spans, cost_usd)
       values ($1, $2, 1, 'judge:test', 'post-kind@test', 'picture', false, 0.95, $3, '[]', '[]', 0)`,
      [itemId, iso(atMs), kind],
    );
  }
  await db.query(`insert into internal.kind_asked (item_id, answer_judged_at, asked_at, kind) values ($1, $2, $3, $4)`, [itemId, iso(ANSWERED_AT), iso(atMs), kind]);
};

const members = async () =>
  new Map((await db.query<{ item_id: string; withdrawn: boolean }>(`select item_id, withdrawn_at is not null as withdrawn from public.feed_post where feed_id = 'fyp'`)).map((r) => [r.item_id, r.withdrawn] as const));

const frame = async (atMs: number, answerId: number, cursorAtMs: number) => {
  await db.query('begin');
  await quickForYou(db, atMs as Millis, { answerId, atMs: cursorAtMs }, policy);
  await db.query('commit');
};

before(async () => {
  db = await migratedDb();
  await db.query(`insert into public.rising_view (feed_id, tick) values ('fyp', 1)`);
  for (const [i, id] of ALL.entries()) {
    const n = i + 1;
    await db.query(`insert into public.author (author_key, source, source_author_id, handle) values ($1, 'x', $2, $3)`, [`x:p${n}`, `p${n}`, `poster${n}`]);
    await db.query(
      `insert into public.item (item_id, source, source_item_id, author_key, posted_at, first_seen_at, body, raw_ref, origin)
       values ($1, 'x', $2, $3, $4, $4, $5, 'r', 'observed')`,
      [id, id.slice(2), `x:p${n}`, iso(NOW - 90 * MIN), `a bear in the rain ${n}`],
    );
    await db.query(`insert into internal.item_found_by (item_id, lane, found_at) values ($1, 'all', $2)`, [id, iso(NOW - 80 * MIN)]);
    await db.query(
      `insert into internal.post_judgement (item_id, judged_at, member_count, judge_id, prompt_id, looked_at, coinable, confidence, proposed_name, alternate_names, subject_spans, cost_usd)
       values ($1, $2, 1, 'judge:test', 'post-v1', 'picture', true, 0.99, 'RAINNY', '[]', '[]', 0)`,
      [id, iso(ANSWERED_AT)],
    );
    for (const [ago, views] of [[30, 900], [1, 60_000]] as const) {
      await db.query(
        `insert into public.observation (item_id, kind, captured_at, value, fidelity_kind, observed_at, censored) values ($1, 'reach', $2, $3, 'exact', $2, 'no_prior')`,
        [id, iso(NOW - ago * MIN), views],
      );
    }
  }
});

test('★ the judge said yes and no kind answer is in yet: all four join For You', async () => {
  await frame(NOW, 0, NOW - 5 * MIN);
  const m = await members();
  for (const id of ALL) assert.equal(m.get(id), false, `${id} joined`);
});

test('★ the kind check then holds one within the hour: withdrawn at the next frame; the owner\'s meme, a check past the hour and OTHER stay', async () => {
  const before = Number((await db.query<{ id: string }>(`select max(id)::text as id from internal.post_judgement`))[0]?.id ?? 0);
  await kindAnswer(TAKEN, 'PLUSH', NOW + 2 * MIN, true);
  await kindAnswer(MEME, 'PLUSH', NOW + 2 * MIN, true);
  await db.query(
    `insert into internal.owner_feedback (owner_ref, user_id, subject_kind, item_id, verdict, created_at) values ('x:owner', 'did:owner', 'post', $1, 'meme', $2)`,
    [MEME, iso(NOW + 3 * MIN)],
  );
  await kindAnswer(LATE, 'PLUSH', NOW + 90 * MIN, true);
  await kindAnswer(PLAIN, 'OTHER', NOW + 2 * MIN, false);
  await frame(NOW + 91 * MIN, before, NOW + MIN);
  const m = await members();
  assert.equal(m.get(TAKEN), true, 'let in before its kind check, which held it two minutes later: withdrawn');
  assert.equal(m.get(MEME), false, "the owner's meme wins");
  assert.equal(m.get(LATE), false, 'held ninety minutes after it joined: past the hour, it stays in the scroll');
  assert.equal(m.get(PLAIN), false, 'OTHER holds nothing');
  const live = (await db.query<{ item_id: string }>(`select item_id from public.rising_row where feed_id = 'fyp'`)).map((r) => r.item_id);
  assert.ok(!live.includes(TAKEN) && !live.includes(LATE), 'both held posts are off the live list either way');
  assert.ok(live.includes(MEME), "the owner's meme keeps it on the live list");
});
