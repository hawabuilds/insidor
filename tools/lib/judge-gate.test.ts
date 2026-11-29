/** The judge gate's rule: junk pulls the bar up at once; a week as good as the judge steps it down to the fit's own bar, then "ready". */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { decide } from './judge-gate.ts';

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const side = (shown: number, seen: number, not: number) => ({ shown, seen, not });

test('★ worse than the judge: the bar goes up the same night, past the top back to shadow', () => {
  const d = decide({ stage: 'sample', bar: 0.95, sinceMs: NOW - DAY }, side(40, 25, 12), side(300, 200, 60), 0.5, NOW);
  assert.deepEqual([d.stage, d.bar, d.moved], ['sample', 0.99, true]);
  const top = decide({ stage: 'sample', bar: 0.99, sinceMs: NOW - DAY }, side(40, 25, 12), side(300, 200, 60), 0.5, NOW);
  assert.deepEqual([top.stage, top.bar, top.moved], ['shadow', null, true]);
});

test('★ as good for a week with enough seen: the bar steps down, never under the fit\'s own bar, then ready', () => {
  const good = [side(80, 40, 4), side(300, 200, 40)] as const;
  assert.equal(decide({ stage: 'sample', bar: 0.95, sinceMs: NOW - 3 * DAY }, ...good, 0.5, NOW).moved, false, 'not a week yet');
  const d = decide({ stage: 'sample', bar: 0.95, sinceMs: NOW - 8 * DAY }, ...good, 0.5, NOW);
  assert.deepEqual([d.bar, d.moved], [0.9, true]);
  const near = decide({ stage: 'sample', bar: 0.52, sinceMs: NOW - 8 * DAY }, ...good, 0.5, NOW);
  assert.equal(near.bar, 0.5);
  const at = decide({ stage: 'sample', bar: 0.5, sinceMs: NOW - 8 * DAY }, ...good, 0.5, NOW);
  assert.deepEqual([at.moved, at.ready], [false, true]);
});

test('too few seen, or nothing labelled: unchanged; shadow waits', () => {
  assert.equal(decide({ stage: 'sample', bar: 0.95, sinceMs: NOW - 8 * DAY }, side(20, 10, 0), side(300, 200, 40), 0.5, NOW).moved, false);
  assert.equal(decide({ stage: 'sample', bar: 0.95, sinceMs: NOW - 8 * DAY }, side(20, 0, 0), side(0, 0, 0), 0.5, NOW).moved, false);
  assert.equal(decide({ stage: 'shadow', bar: null, sinceMs: 0 }, side(0, 0, 0), side(0, 0, 0), 0.5, NOW).moved, false);
});
