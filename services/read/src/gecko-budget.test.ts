/**
 * The one CoinGecko budget two spenders share (gecko-budget.ts): all or nothing, the minute frees as it passes,
 * the persisted day count stops both, and two spenders together never pass one cap.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createGeckoBudget } from './gecko-budget.ts';

test('all or nothing, and the minute frees as it passes', () => {
  let now = 0;
  const b = createGeckoBudget({ perMinute: 3, perDay: 100, now: () => now });
  assert.equal(b.take(2), true);
  assert.equal(b.take(2), false);
  assert.equal(b.take(1), true);
  assert.equal(b.take(1), false);
  now = 60_000;
  assert.equal(b.take(3), true);
});

test('the persisted day stops it; Infinity (day not read yet) spends nothing', () => {
  let used = 9;
  const day = { used: () => used, add: (n: number) => void (used += n) };
  const b = createGeckoBudget({ perMinute: 12, perDay: 10, now: () => 0, day });
  assert.equal(b.take(1), true);
  assert.equal(used, 10);
  assert.equal(b.take(1), false);
  const shut = createGeckoBudget({ perMinute: 12, perDay: 10, now: () => 0, day: { used: () => Infinity, add: () => undefined } });
  assert.equal(shut.take(1), false);
});

test('two spenders on one budget share one minute', () => {
  const b = createGeckoBudget({ perMinute: 12, perDay: 12_000, now: () => 0 });
  let taken = 0;
  for (let i = 0; i < 20; i++) if (b.take(1)) taken++;
  for (let i = 0; i < 20; i++) if (b.take(1)) taken++;
  assert.equal(taken, 12);
});

test('a spender that leaves room stops short of the minute; a person takes the rest', () => {
  const b = createGeckoBudget({ perMinute: 5, perDay: 100, now: () => 0 });
  let taken = 0;
  for (let i = 0; i < 10; i++) if (b.take(1, { leave: 2 })) taken++;
  assert.equal(taken, 3);
  assert.equal(b.take(2), true);
  assert.equal(b.take(1), false);
});

test('an hour\'s share stops a busy hour from spending the day; the next hour frees it', () => {
  let now = 0;
  const b = createGeckoBudget({ perMinute: 100, perDay: 1_000, perHour: 3, now: () => now });
  assert.equal(b.take(3), true);
  assert.equal(b.take(1), false);
  now = 3_600_000;
  assert.equal(b.take(1), true);
});
