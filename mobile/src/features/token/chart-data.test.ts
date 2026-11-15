/**
 * The chart's quiet periods (chart-data.ts withQuietPeriodsFilled): a period with no trade between two
 * candles is a flat candle at the last price, never a hole, and a long-dead coin is filled only back to
 * the cap.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { withQuietPeriodsFilled, type ChartPoint } from './chart-data.ts';

const H = 3_600_000;
const k = (t: number, price: number): ChartPoint => ({ t, price, open: price, high: price + 1, low: price - 1 });

test('★ each quiet period between two candles is a flat candle at the last price (the owner, 2026-11-14)', () => {
  const out = withQuietPeriodsFilled([k(0, 10), k(3 * H, 20)], H);
  assert.deepEqual(out.map((p) => p.t), [0, H, 2 * H, 3 * H]);
  assert.deepEqual(out[1], { t: H, price: 10, open: 10, high: 10, low: 10 });
  assert.deepEqual(out[3], k(3 * H, 20), 'the real candles are untouched');
});

test('candles one period apart are left as they are', () => {
  const pts = [k(0, 1), k(H, 2), k(2 * H, 3)];
  assert.deepEqual(withQuietPeriodsFilled(pts, H), pts);
});

test('a long silence is filled only back to the cap from the newest candle', () => {
  const out = withQuietPeriodsFilled([k(0, 1), k(100 * H, 2)], H, 10);
  assert.equal(out.length, 1 + 10 + 1, 'the old candle, the ten periods before the newest, the newest');
  assert.equal(out[1]?.t, 90 * H);
});

test('nothing to fill: an empty list or no period', () => {
  assert.deepEqual(withQuietPeriodsFilled([], H), []);
  const one = [k(0, 1)];
  assert.deepEqual(withQuietPeriodsFilled(one, 0), one);
});
