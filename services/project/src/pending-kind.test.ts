/**
 * A For You member let in before its kind check finished (feed-members.ts `withdrawPendingKind`,
 * Policy.rising.pendingKind, policy.v283): withdrawn only when that check, answering within the window
 * after the join, names a held kind the live frame holds it for now, and the owner has not called it a
 * meme. Everything else stays where it is, as 0075 says. The real schema's run is e2e/src/pending-kind.test.ts.
 */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';
import type { Db } from '@insidor/store';

import { pendingKindWithdraws, withdrawPendingKind, type PendingKindFact } from './feed-members.ts';
import { heldOffForYou, postHeldKind } from './rising.ts';

const MIN = 60_000;
const JOINED = 1_000 * MIN;
const fact = (over: Partial<PendingKindFact> = {}): PendingKindFact => ({ firstShownMs: JOINED, kind: 'PLUSH', kindAtMs: JOINED + 2 * MIN, ownerCall: null, ...over });

test('★ joined, then its kind check held it within the window, and the frame holds it for that kind: withdrawn', () => {
  assert.equal(pendingKindWithdraws(fact(), 'PLUSH', DEFAULT_POLICY), true);
  assert.equal(pendingKindWithdraws(fact({ kind: ' mascot ' }), 'MASCOT', DEFAULT_POLICY), true, 'the label read as the frame reads it');
  assert.equal(pendingKindWithdraws(fact({ ownerCall: 'not' }), 'PLUSH', DEFAULT_POLICY), true);
  assert.equal(pendingKindWithdraws(fact({ kindAtMs: JOINED + DEFAULT_POLICY.rising.pendingKind.windowMs }), 'PLUSH', DEFAULT_POLICY), true, 'at the window is inside it');
});

test('★ the same held test as the frame: every kind postHeldKind holds, and none it does not', () => {
  for (const kind of ['PLUSH', 'MASCOT', 'POLITICS', 'SPORT', 'REALITY_TV', 'ADULT', 'OTHER', 'CORP_NEWS', 'FANDOM', 'AD', null]) {
    const held = postHeldKind({ kind_label: kind }, DEFAULT_POLICY);
    assert.equal(pendingKindWithdraws(fact({ kind }), held ?? undefined, DEFAULT_POLICY), held !== null, String(kind));
  }
});

test('★ stays: the owner\'s meme, a kind answer outside the window or before the join, or a frame that lets it through', () => {
  assert.equal(pendingKindWithdraws(fact({ ownerCall: 'meme' }), 'PLUSH', DEFAULT_POLICY), false, "the owner's call wins");
  assert.equal(pendingKindWithdraws(fact({ kindAtMs: JOINED + DEFAULT_POLICY.rising.pendingKind.windowMs + 1 }), 'PLUSH', DEFAULT_POLICY), false, 'long after: not this rule');
  assert.equal(pendingKindWithdraws(fact({ kindAtMs: JOINED - MIN }), 'PLUSH', DEFAULT_POLICY), false, 'checked before it joined: the frame showed it knowing');
  assert.equal(pendingKindWithdraws(fact({ kindAtMs: JOINED }), 'PLUSH', DEFAULT_POLICY), false);
  assert.equal(pendingKindWithdraws(fact(), undefined, DEFAULT_POLICY), false, 'the frame does not hold it now (the viral exception, say)');
  assert.equal(pendingKindWithdraws(fact(), 'OWNER_REPEAT', DEFAULT_POLICY), false, 'held now for another reason: not this rule');
  const OFF = { ...DEFAULT_POLICY, rising: { ...DEFAULT_POLICY.rising, pendingKind: { ...DEFAULT_POLICY.rising.pendingKind, on: false } } };
  assert.equal(pendingKindWithdraws(fact(), 'PLUSH', OFF), false, 'off');
});

test('heldOffForYou: the frame\'s holds, less the posts on the list it writes', () => {
  const held = heldOffForYou(new Map([['x:1', 'PLUSH'], ['x:2', 'POLITICS']] as const), [{ id: 'x:2' }]);
  assert.deepEqual([...held], [['x:1', 'PLUSH']]);
});

/** A Db that answers the members read with `rows` and records every statement. */
const fakeDb = (rows: readonly Record<string, unknown>[]) => {
  const seen: { sql: string; params: readonly unknown[] }[] = [];
  const db = {
    query: async (sql: string, params: readonly unknown[] = []) => {
      seen.push({ sql, params });
      if (sql.includes('to_regclass')) return [{ t: 'public.feed_post' }];
      if (sql.includes('join internal.kind_asked')) return rows;
      return [];
    },
  } as unknown as Db;
  return { db, seen };
};

test('★ the SQL path: reads only the frame\'s held posts, withdraws only the ones the rule takes, from For You alone', async () => {
  const at = (ms: number) => new Date(ms).toISOString();
  const { db, seen } = fakeDb([
    { item_id: 'x:take', first_shown_at: at(JOINED), kind: 'PLUSH', asked_at: at(JOINED + 2 * MIN), owner_call: null },
    { item_id: 'x:meme', first_shown_at: at(JOINED), kind: 'PLUSH', asked_at: at(JOINED + 2 * MIN), owner_call: 'meme' },
    { item_id: 'x:late', first_shown_at: at(JOINED), kind: 'PLUSH', asked_at: at(JOINED + 3 * 60 * MIN), owner_call: null },
  ]);
  const out = await withdrawPendingKind(db, JOINED + 5 * MIN, new Map([['x:take', 'PLUSH'], ['x:meme', 'PLUSH'], ['x:late', 'PLUSH']] as const), DEFAULT_POLICY);
  assert.deepEqual(out, ['x:take']);
  const read = seen.find((s) => s.sql.includes('join internal.kind_asked'));
  assert.deepEqual(read?.params[0], ['x:take', 'x:meme', 'x:late']);
  assert.match(read?.sql ?? '', /pj\.judged_at <= f\.first_shown_at/, 'the answer that let it in, never a later one');
  const update = seen.find((s) => s.sql.startsWith('update public.feed_post'));
  assert.match(update?.sql ?? '', /feed_id = 'fyp'/);
  assert.deepEqual(update?.params[1], ['x:take']);
});

test('nothing held, or the rule off: not a single read', async () => {
  const { db, seen } = fakeDb([]);
  assert.deepEqual(await withdrawPendingKind(db, JOINED, new Map(), DEFAULT_POLICY), []);
  const OFF = { ...DEFAULT_POLICY, rising: { ...DEFAULT_POLICY.rising, pendingKind: { on: false, windowMs: 3_600_000 } } };
  assert.deepEqual(await withdrawPendingKind(db, JOINED, new Map([['x:1', 'PLUSH']] as const), OFF), []);
  assert.equal(seen.length, 0);
});
