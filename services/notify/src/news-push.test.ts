/** The older coin's news push (policy.v324): which picks are pushed now, which wait, which are spent unpushed. */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';

import { newsDue, newsPushKey, type NewsRow } from './news-push.ts';

const P = DEFAULT_POLICY.notify.launch.newsPush;
const at = (iso: string): number => Date.parse(iso);
const HOUR = 3_600_000;

/* $BROK, 13 Dec: launched 12 Dec 08:08, the news post 17:41 (47K views), picked 19:51:58, answered yes 19:54:31. */
const brok = (over: Partial<NewsRow> = {}): NewsRow => ({
  itemId: 'x:2132169018555425041',
  address: 'BROK',
  pickedMs: at('2026-12-13T19:51:58Z'),
  launchedMs: at('2026-12-12T08:08:24Z'),
  postedMs: at('2026-12-13T17:41:00Z'),
  views: 47_000,
  answer: 'yes',
  asked: true,
  symbol: 'BROK',
  excerpt: 'JUST IN',
  author: '@news',
  ...over,
});
const NOW = at('2026-12-13T19:54:40Z');

test('★ $BROK: a day-and-a-half-old coin, a fresh 47K-view post, a "yes" — pushed', () => {
  const { due, spent } = newsDue([brok()], new Set(), NOW, P);
  assert.deepEqual(due.map((d) => d.address), ['BROK']);
  assert.deepEqual(spent, []);
});

test('★ before the answer, or under the views, the pick waits unspent; once the pick is past the window it is spent', () => {
  for (const r of [brok({ asked: false, answer: null }), brok({ views: 9_999 }), brok({ views: null })]) {
    const { due, spent } = newsDue([r], new Set(), NOW, P);
    assert.deepEqual([due.length, spent.length], [0, 0]);
  }
  const late = newsDue([brok({ asked: false, answer: null })], new Set(), at('2026-12-13T19:51:58Z') + P.withinMs + 1, P);
  assert.deepEqual(late.spent, [newsPushKey('x:2132169018555425041', 'BROK')]);
});

test('"no", "unsure" and a stored nothing-learned never push, and are spent', () => {
  for (const answer of ['no', 'unsure', null] as const) {
    const { due, spent } = newsDue([brok({ answer })], new Set(), NOW, P);
    assert.deepEqual([due.length, spent.length], [0, 1]);
  }
});

test('a coin under a day old at its pick is the launch push\'s, not this one; an unknown launch or post time is no claim', () => {
  for (const r of [brok({ launchedMs: at('2026-12-13T19:51:58Z') - 23 * HOUR }), brok({ launchedMs: null }), brok({ postedMs: null })]) {
    const { due, spent } = newsDue([r], new Set(), NOW, P);
    assert.deepEqual([due.length, spent.length], [0, 1]);
  }
});

test('a post over a day old is not news; a pair already spent is never looked at again; the most viewed goes first', () => {
  assert.equal(newsDue([brok({ postedMs: NOW - 25 * HOUR })], new Set(), NOW, P).due.length, 0);
  assert.equal(newsDue([brok()], new Set([newsPushKey('x:2132169018555425041', 'BROK')]), NOW, P).due.length, 0);
  const { due } = newsDue([brok({ itemId: 'x:a', views: 12_000 }), brok({ itemId: 'x:b', views: 900_000 })], new Set(), NOW, P);
  assert.deepEqual(due.map((d) => d.itemId), ['x:b', 'x:a']);
});
