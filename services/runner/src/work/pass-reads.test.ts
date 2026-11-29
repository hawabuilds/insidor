/**
 * TRACK's per-pass reads are spent by the posts that are read, not by every post in the queue
 * (`withPassReads`, 2026-11-24). On 23 Nov a pass read 29 posts and held 316 for "budget", behind
 * 185 that were not due; one of the held was a judged-yes post whose coin ran ~12x. Here: a queue
 * of posts not due ahead of one that is due still leaves the due one its read.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { withPassReads } from './stages.ts';

interface Q { readonly id: string; readonly due: boolean; readonly readsAvailable: number }

const wouldRead = (q: Q) => q.due && q.readsAvailable >= 1;

test('posts that are not due take none of the pass budget', () => {
  const queue: Q[] = [...Array.from({ length: 300 }, (_, i) => ({ id: `notdue${i}`, due: false, readsAvailable: 0 })), { id: 'yes', due: true, readsAvailable: 0 }];
  const out = withPassReads(queue, 250, wouldRead);
  assert.equal(out.at(-1)?.readsAvailable, 250);
});

test('the budget still ends: past it, a due post has none left', () => {
  const queue: Q[] = Array.from({ length: 260 }, (_, i) => ({ id: `due${i}`, due: true, readsAvailable: 0 }));
  const out = withPassReads(queue, 250, wouldRead);
  assert.equal(out.filter(wouldRead).length, 250);
  assert.equal(out[250]?.readsAvailable, 0);
  assert.equal(out[249]?.readsAvailable, 1);
});

test('the queue order and the posts themselves are kept', () => {
  const queue: Q[] = [{ id: 'a', due: true, readsAvailable: 0 }, { id: 'b', due: false, readsAvailable: 0 }];
  assert.deepEqual(withPassReads(queue, 1, wouldRead).map((q) => q.id), ['a', 'b']);
});
