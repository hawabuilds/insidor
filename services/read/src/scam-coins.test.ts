/** The scam marks as this service reads them: the SQL condition, the one read, and the launches rail and pairs using it. */

import test from 'node:test';
import assert from 'node:assert/strict';

import { LAUNCH_ROWS_SQL, PAIR_ROWS_SQL, type Row } from './queries.ts';
import { notScam, SCAM_AMONG_SQL, scamAmong } from './scam-coins.ts';

test('the condition is a primary-key probe of the public view, never the internal table', () => {
  assert.equal(notScam('a.address'), 'not exists (select 1 from public.scam_coin sc where sc.address = a.address)');
});

test('★ which of these addresses are marked: one read, repeats asked once, and no read for none', async () => {
  const asked: unknown[][] = [];
  const db = { query: async (sql: string, params: readonly unknown[]) => { asked.push([sql, params]); return [{ address: 'B' }, { address: 7 }] as Row[]; } };
  assert.deepEqual([...(await scamAmong(db, ['A', 'B', 'A']))], ['B']);
  assert.deepEqual(asked, [[SCAM_AMONG_SQL, [['A', 'B']]]]);
  assert.equal((await scamAmong(db, [])).size, 0);
  assert.equal(asked.length, 1);
});

test('★ a failed read fails the list, never "nothing is marked"', async () => {
  const db = { query: async () => { throw new Error('permission denied'); } };
  await assert.rejects(scamAmong(db, ['A']));
});

test('★ the launches rail and the pairs leave a scam coin out by the address in its key', () => {
  for (const sql of [LAUNCH_ROWS_SQL, PAIR_ROWS_SQL]) assert.ok(sql.includes(notScam("split_part(r.asset_key, ':', 2)")), sql);
});
