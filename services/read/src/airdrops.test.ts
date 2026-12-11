import assert from 'node:assert/strict';
import { test } from 'node:test';

import { holdingsToHide, type HoldingFacts } from './airdrops.ts';

const h = (address: string, ticker: string | null, over: Partial<HoldingFacts> = {}): HoldingFacts => ({ address, ticker, amount: '1000', boughtHere: false, unpricedWhy: null, valueUsd: 50, ...over });

test('★ the fake $TWO rows beside the real one bought here are left out; the real one stays', () => {
  const hide = holdingsToHide([h('REAL', 'TWO', { boughtHere: true }), h('FAKE1', '$two'), h('FAKE2', 'TWO')], new Map(), new Set());
  assert.deepEqual([...hide].sort(), ['FAKE1', 'FAKE2']);
});

test('a coin copying a pushed coin is left out even when the real one is not held', () => {
  const hide = holdingsToHide([h('FAKE', 'BOB')], new Map([['bob', new Set(['REALBOB'])]]), new Set());
  assert.deepEqual([...hide], ['FAKE']);
  assert.equal(holdingsToHide([h('REALBOB', 'BOB')], new Map([['bob', new Set(['REALBOB'])]]), new Set()).size, 0, 'the pushed coin itself stays');
});

test('a coin bought here always stays, even marked or unpriced', () => {
  assert.equal(holdingsToHide([h('A', 'X', { boughtHere: true, unpricedWhy: 'no_market' })], new Map(), new Set(['A'])).size, 0);
});

test('marked, no market and empty rows go; an unanswered price source does not', () => {
  const hide = holdingsToHide(
    [h('M', 'M'), h('N', 'N', { unpricedWhy: 'no_market' }), h('Z', 'USDC', { amount: '0', boughtHere: true }), h('W', 'W', { unpricedWhy: 'not_read_yet' }), h('R', 'REAL')],
    new Map(),
    new Set(['M']),
  );
  assert.deepEqual([...hide].sort(), ['M', 'N', 'Z']);
});

test('dust never bought here goes; a small coin bought here stays', () => {
  const hide = holdingsToHide([h('USDC', 'USDC', { valueUsd: 0.085 }), h('MINE', 'MINE', { boughtHere: true, valueUsd: 0.2 })], new Map(), new Set());
  assert.deepEqual([...hide], ['USDC']);
});
