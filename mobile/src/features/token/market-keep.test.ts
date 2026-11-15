/**
 * The token page's kept market: a short read never takes down a drawn chart or a filled Trades list,
 * and kept parts never cross from one timeframe to another.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import type { CoinMarket } from '../../shared/api/index.ts';
import { steady, stillWaiting } from './market-keep.ts';

const read = (over: Partial<Extract<CoinMarket, { kind: 'read' }>> = {}): CoinMarket => ({
  kind: 'read', timeframe: '1m', venue: 'pool', candles: [{ t: 1, o: 1, h: 1, l: 1, c: 1 }, { t: 2, o: 1, h: 2, l: 1, c: 2 }], chartFrom: null, trades: [], curveProgress: null, pair: null, coin: null, ...over,
}) as CoinMarket;

test('★ a read with the candles unread keeps the candles last read for the view', () => {
  const first = steady(null, read(), '1m');
  const next = steady(first.kept, read({ candles: null }), '1m');
  assert.equal(next.shown?.kind === 'read' ? next.shown.candles?.length : -1, 2);
});

test('★ a read with the trades unread keeps the trades last read', () => {
  const t = [{ tx: 'a' }] as unknown as Extract<CoinMarket, { kind: 'read' }>['trades'];
  const first = steady(null, read({ trades: t }), '1m');
  const next = steady(first.kept, read({ trades: null }), '1m');
  assert.equal(next.shown?.kind === 'read' ? next.shown.trades : null, t);
});

test('★ a failed or unavailable read leaves the last read of the view on screen', () => {
  const first = steady(null, read(), '1m');
  assert.equal(steady(first.kept, null, '1m').shown, first.shown);
  assert.equal(steady(first.kept, { kind: 'unavailable', timeframe: '1m' }, '1m').shown, first.shown);
});

test('★ never another timeframe\'s candles: a new view starts with nothing kept', () => {
  const first = steady(null, read(), '1m');
  const other = steady(first.kept, read({ timeframe: '1h', candles: null }), '1h');
  assert.equal(other.shown?.kind === 'read' ? other.shown.candles : 'x', null);
});

test('a whole read replaces what was kept', () => {
  const first = steady(null, read(), '1m');
  const fresh = read({ candles: [{ t: 5, o: 1, h: 1, l: 1, c: 1 }] });
  assert.equal(steady(first.kept, fresh, '1m').shown, fresh);
});

test('missing is "loading" until the give-up wait has passed', () => {
  assert.equal(stillWaiting(1_000, 5_000, 15_000), true);
  assert.equal(stillWaiting(1_000, 17_000, 15_000), false);
  assert.equal(stillWaiting(null, 5_000, 15_000), false);
});
