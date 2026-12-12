/**
 * A subject's own account is its coin's Source: the most-viewed post of the account naming the subject, over the
 * feed card the coin was matched to, and never a post of the account that does not name it.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { coinAbout } from './coin-about.ts';
import type { Logger } from './log.ts';
import { ASSET_SQL } from './market.ts';
import { SUBJECT_ACCOUNTS, SUBJECT_POSTS_SQL, subjectPostRow } from './subject-source.ts';

const SILENT: Logger = { info: () => {}, error: () => {} } as unknown as Logger;
const PUNCH = SUBJECT_ACCOUNTS[0]!;
const post = (id: string, body: string, reach: number | null) => ({
  item_id: id, body, media: [], posted_at: new Date('2026-12-11T08:13:24Z'), first_seen_at: new Date('2026-12-11T08:13:30Z'),
  reach, reach_at: reach === null ? null : 1, handle: 'ichikawa_zoo', picture_url: null, picture_copy: null,
});

test('★ the most-viewed post naming the subject; a bigger post not naming it is passed over', () => {
  const rows = [post('x:1', '【パンチについて】 autopsy', 6_958_448), post('x:2', '【お知らせ】パンチ… 死亡', 26_626_606), post('x:3', '開園時間のお知らせ', 90_000_000)];
  assert.equal(subjectPostRow(rows, PUNCH)?.['item_id'], 'x:2');
});

test('パンチ力 is not Punch, and a post with no count read never beats one with a count', () => {
  assert.equal(subjectPostRow([post('x:4', 'パンチ力', 5)], PUNCH), undefined);
  assert.equal(subjectPostRow([post('x:5', 'パンチ', null), post('x:6', 'パンチ', 10)], PUNCH)?.['item_id'], 'x:6');
});

test('★ the about read puts the subject post first, marked subjectPost; other coins never read the account', async () => {
  const asked: string[] = [];
  const answers: Record<string, unknown[]> = {
    [ASSET_SQL]: [{ chain: 'solana', address: PUNCH.address }],
    [SUBJECT_POSTS_SQL]: [post('x:2', 'パンチ。', 26_626_606)],
  };
  const deps = { db: { query: async (sql: string) => (asked.push(sql), answers[sql] ?? []) }, log: SILENT, profile: async () => null, holders: null };
  const res = await coinAbout(`solana:${PUNCH.address}`, deps as never);
  const first = (JSON.parse(res!.body).posts as { postId: string; evidence: Record<string, unknown> }[])[0]!;
  assert.equal(first.postId, 'x:2');
  assert.equal(first.evidence['subjectPost'], true);
  assert.equal(first.evidence['linksPost'], true);
  asked.length = 0;
  answers[ASSET_SQL] = [{ chain: 'solana', address: 'Other1111111111111111111111111111111111pump' }];
  await coinAbout('solana:Other1111111111111111111111111111111111pump', deps as never);
  assert.equal(asked.includes(SUBJECT_POSTS_SQL), false);
});
