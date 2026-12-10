import { test } from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';

import { launchEvents } from './launch.ts';
import { modelPicks, modelStoryKey, type ModelRow } from './model-push.ts';

const MIN = 60_000;
const NOW = 1_796_900_000_000;
const row = (itemId: string, address: string, over: Partial<ModelRow> = {}): ModelRow => ({
  itemId, root: itemId, firstSeenMs: NOW - 120 * MIN, probability: 0.9, address, symbol: address, launchedMs: NOW - 30 * MIN,
  picked: false, excerpt: 'words', author: '@a', image: null, ...over,
});
const caps = (m: Record<string, number>) => (a: string): number | null => m[a] ?? null;

test('★ one coin per post: the runner\'s pick first, else the biggest now, then the earliest launched', () => {
  const picked = modelPicks([row('x:1', 'SMALL', { picked: true }), row('x:1', 'BIG')], caps({ SMALL: 9_000, BIG: 90_000 }), new Set(), new Set());
  assert.deepEqual(picked.map((p) => p.address), ['SMALL'], 'the pick stands over a bigger coin');
  const biggest = modelPicks([row('x:1', 'SMALL'), row('x:1', 'BIG'), row('x:1', 'UNREAD')], caps({ SMALL: 9_000, BIG: 90_000 }), new Set(), new Set());
  assert.deepEqual(biggest.map((p) => p.address), ['BIG'], 'an unread cap is never ranked above a read one');
  const early = modelPicks([row('x:1', 'LATE', { launchedMs: NOW - 10 * MIN }), row('x:1', 'EARLY', { launchedMs: NOW - 50 * MIN })], caps({}), new Set(), new Set());
  assert.deepEqual(early.map((p) => p.address), ['EARLY']);
});

test('★ one post per story, the first we held; a story already pushed and a For You post are left out', () => {
  const rows = [row('x:2', 'A', { root: 'x:0', firstSeenMs: NOW - 60 * MIN }), row('x:3', 'B', { root: 'x:0', firstSeenMs: NOW - 90 * MIN }), row('x:4', 'C')];
  assert.deepEqual(modelPicks(rows, caps({}), new Set(), new Set()).map((p) => p.itemId).sort(), ['x:3', 'x:4']);
  assert.deepEqual(modelPicks(rows, caps({}), new Set([modelStoryKey('x:0')]), new Set()).map((p) => p.itemId), ['x:4'], 'the story was pushed');
  assert.deepEqual(modelPicks(rows, caps({}), new Set(), new Set(['x:4'])).map((p) => p.itemId), ['x:3'], 'For You\'s own pass pushes x:4');
});

test('★ the one push\'s rules hold: rule 2 counts from when we first held the post, and a coin is pushed once', () => {
  const L = DEFAULT_POLICY.notify.launch;
  const [after] = modelPicks([row('x:5', 'AFTER')], caps({}), new Set(), new Set());
  const [before] = modelPicks([row('x:6', 'BEFORE', { launchedMs: NOW - 200 * MIN, firstSeenMs: NOW - 120 * MIN })], caps({}), new Set(), new Set());
  const ev = launchEvents([after!, before!], [], new Set(['c:AFTER2']), NOW, L);
  assert.deepEqual(ev.due.map((d) => d.address), ['AFTER'], 'a coin launched before we held the post is never the model\'s push');
  assert.equal(ev.due[0]?.model?.root, 'x:5');
  const again = launchEvents([after!], [], new Set(['c:AFTER']), NOW, L);
  assert.deepEqual(again.due, [], 'a coin already pushed is not pushed again');
});
