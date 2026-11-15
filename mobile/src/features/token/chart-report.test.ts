import test from 'node:test';
import assert from 'node:assert/strict';

import { GIVE_UP_MS, chartOutcome } from './chart-report.ts';
import type { CoinMarket } from '../../shared/api/index.ts';

const read = { kind: 'read', candles: [], trades: [] } as unknown as CoinMarket;
const none = { kind: 'read', candles: null, trades: [] } as unknown as CoinMarket;
const off = { kind: 'unavailable' } as unknown as CoinMarket;
const base = { state: 'ready', market: read, candles: 40, drawn: false, waitedMs: 1_000 } as const;

test('drawn is the canvas speaking, whatever else is true', () => {
  assert.equal(chartOutcome({ ...base, drawn: true }), 'drawn');
  assert.equal(chartOutcome({ ...base, state: 'loading', drawn: true }), 'drawn');
});

test('candles here but nothing painted: wait, then report it as not drawn', () => {
  assert.equal(chartOutcome(base), null);
  assert.equal(chartOutcome({ ...base, waitedMs: GIVE_UP_MS }), 'not_drawn');
});

test('a read that failed or had nothing is unreadable, at once', () => {
  assert.equal(chartOutcome({ ...base, state: 'failed', market: null }), 'unreadable');
  assert.equal(chartOutcome({ ...base, market: off }), 'unreadable');
  assert.equal(chartOutcome({ ...base, market: none, candles: 0 }), 'unreadable');
});

test('no candles is too little history, at once; one candle is a chart (a coin hours old on 1D)', () => {
  assert.equal(chartOutcome({ ...base, candles: 0 }), 'too_little_history');
  assert.notEqual(chartOutcome({ ...base, candles: 1 }), 'too_little_history');
});

test('still loading is reported only after the wait', () => {
  assert.equal(chartOutcome({ ...base, state: 'loading', market: null, candles: 0 }), null);
  assert.equal(chartOutcome({ ...base, state: 'loading', market: null, candles: 0, waitedMs: GIVE_UP_MS }), 'still_loading');
});
