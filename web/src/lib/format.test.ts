/**
 * The market-cap formatter (format.ts `cap`): a cap the app does not hold is a dash, never a zero.
 * Separate from `usd` because a balance or a fee really can be $0, and a traded coin's cap cannot.
 * Run: node --test --experimental-strip-types web/src/lib/format.test.ts
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { cap, DASH, usd } from './format.ts'

test('a held cap reads as dollars ($TWO, desktop Just matched, 14 Dec)', () => {
  assert.equal(cap(3_400_000), '$3.4M')
  assert.equal(cap(3_180_000, 2), '$3.18M')
  assert.equal(cap(23_500), '$23.5K')
})

test('★ an unknown, aged, failed or zero cap is a dash, never "$0"', () => {
  for (const v of [null, undefined, 0, -5, NaN, Infinity]) assert.equal(cap(v), DASH, String(v))
})

test('money that can be zero keeps its zero', () => {
  assert.equal(usd(0), '$0')
})
