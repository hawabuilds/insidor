/**
 * The subject's own news push: which posts of its account are news of it, the owner's six hours, and the words.
 * Replayed on the zoo's five Punch posts of 9-11 Dec, at the minute we stored each.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { decideNews, GAP_MS, newsKey, newsOf, WITHIN_MS, type NewsRow } from './subject-news.ts';
import { alertText } from './text.ts';

const PUNCH = 'NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump';
const at = (iso: string): number => Date.parse(iso);
const zoo = (itemId: string, seen: string, body: string): NewsRow => ({ itemId, handle: 'ichikawa_zoo', body, seenMs: at(seen) });

const POSTS = [
  zoo('x:2130528618778604018', '2026-12-09T05:04:26Z', '【パンチについて】 12/9(水)14:00 ご報告が遅くなりましたが'),
  zoo('x:2130593771519963557', '2026-12-09T09:50:00Z', '【パンチについて】 12/9(水)18:20 飼育員と獣医とで'),
  zoo('x:2130879870117040298', '2026-12-10T04:19:24Z', '【パンチについて】 12/10(木)13:15 状態は前日から大きく変わりません'),
  zoo('x:2130960780225032689', '2026-12-10T09:50:02Z', '【パンチについて】 12/10(木)18:40 今のところ状態に変化はありません'),
  zoo('x:2131301307634118886', '2026-12-11T08:13:53Z', 'https://t.co/tnyIArq9Ak\n\n【お知らせ】\n市川市動植物園で飼育されていたニホンザル\n「パンチ(１歳オス)」につきましては、\n死亡いたしました。'),
];

test('★ replayed on 9-11 Dec, a pass a minute: the illness, one routine update and the death are pushed, each within the minute', () => {
  const seen = new Set<string>();
  const last = new Map<string, number>();
  const pushed: string[] = [];
  for (const p of POSTS) {
    const nowMs = p.seenMs + 60_000;
    const { push, spend } = decideNews(POSTS.filter((q) => q.seenMs <= p.seenMs && nowMs - q.seenMs <= 2 * WITHIN_MS), seen, last, nowMs);
    for (const k of spend) seen.add(k);
    for (const x of push) {
      pushed.push(x.row.itemId);
      last.set(x.source.address, nowMs);
      assert.equal(x.source.address, PUNCH);
    }
  }
  assert.deepEqual(pushed, ['x:2130528618778604018', 'x:2130879870117040298', 'x:2131301307634118886']);
});

test('a post is decided once, and one stored too long ago is spent unpushed', () => {
  const p = POSTS[4]!;
  const late = decideNews([p], new Set(), new Map(), p.seenMs + WITHIN_MS + 1);
  assert.equal(late.push.length, 0);
  assert.deepEqual(late.spend, [newsKey(p.itemId, PUNCH)]);
  assert.equal(decideNews([p], new Set(late.spend), new Map(), p.seenMs).spend.length, 0);
  /* Within the six hours of the last push: spent, not pushed. */
  assert.equal(decideNews([p], new Set(), new Map([[PUNCH, p.seenMs - GAP_MS + 60_000]]), p.seenMs).push.length, 0);
});

test('only the subject\'s own account naming it: other accounts, other words and punching power are not news of him', () => {
  assert.equal(newsOf({ ...POSTS[0]!, handle: 'someone_else' }), null);
  assert.equal(newsOf({ ...POSTS[0]!, handle: 'Ichikawa_Zoo' })?.address, PUNCH);
  assert.equal(newsOf(zoo('x:1', '2026-12-11T00:00:00Z', '本日は休園日です')), null);
  assert.equal(newsOf(zoo('x:1', '2026-12-11T00:00:00Z', 'パンチ力のある打撃')), null);
  assert.equal(newsOf(zoo('x:1', '2026-12-11T00:00:00Z', 'Punch is resting today'))?.address, PUNCH);
});

test('the push says who posted, the subject and its coin, and never a zero cap', () => {
  const f = { subjectNews: true, subject: 'Punch', symbol: 'Punch', author: '@ichikawa_zoo', excerpt: '【お知らせ】 ニホンザル「パンチ」', mcUsd: 5_500_000 };
  const t = alertText('coin_launched', f);
  assert.equal(t.title, '@ichikawa_zoo posted about Punch: $Punch');
  assert.match(t.body, /\$5\.5M cap\.$/);
  assert.equal(alertText('coin_launched', { ...f, mcUsd: null }).body.includes('cap'), false);
});

test('a correction names the right coin by its address and the copy it replaces', () => {
  const t = alertText('coin_launched', { correction: true, symbol: 'Punch', address: PUNCH, wrongAddress: 'FXcYQKqFqH8HXLTvY7o1q8K4GgtpgP8p6tAZUfQEpump', mcUsd: 5_500_000 });
  assert.equal(t.title, `Correction: the right $Punch is ${PUNCH}`);
  assert.equal(t.body, 'Our earlier alert named a copy (FXcY…pump). $5.5M cap.');
});
