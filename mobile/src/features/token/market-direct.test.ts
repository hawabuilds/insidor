/**
 * The phone's own read of the market source: candles and trades come out exactly as the read service
 * would have sent them, so a chart filled from here draws the same fact.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { candlesOf, tradesOf } from './market-direct.ts';

const ohlcv = (rows: number[][]) => ({ data: { attributes: { ohlcv_list: rows } } });

test('candles come out oldest first, in ms, whatever order the source sends', () => {
  const c = candlesOf(ohlcv([[1_200, 2, 3, 1, 2.5, 9], [900, 1, 2, 1, 2, 9]]), null);
  assert.deepEqual(c.map((x) => x.t), [900_000, 1_200_000]);
  assert.equal(c[1]?.c, 2.5);
});

test('★ 15m merged from 5m candles: first open, highest high, lowest low, last close, on the quarter hour', () => {
  const c = candlesOf(ohlcv([[0, 1, 2, 0.5, 1.5, 1], [300, 1.5, 4, 1, 3, 1], [600, 3, 3, 0.2, 2, 1], [900, 2, 2, 2, 2, 1]]), 15 * 60_000);
  assert.deepEqual(c, [{ t: 0, o: 1, h: 4, l: 0.2, c: 2 }, { t: 900_000, o: 2, h: 2, l: 2, c: 2 }]);
});

test('a malformed answer is no candles, never a crash', () => {
  assert.deepEqual(candlesOf(null, null), []);
  assert.deepEqual(candlesOf({ data: { attributes: { ohlcv_list: [[1, 'x']] } } }, null), []);
});

test('★ trades: only this coin\'s side, buy when the coin was received, priced for this coin', () => {
  const raw = { data: [
    { attributes: { tx_hash: 'a', to_token_address: 'MINT', from_token_address: 'SOL', to_token_amount: '100', volume_in_usd: '5', price_to_in_usd: '0.05', price_from_in_usd: '200', block_timestamp: '2026-11-14T15:00:00Z', tx_from_address: 'W1' } },
    { attributes: { tx_hash: 'b', to_token_address: 'SOL', from_token_address: 'MINT', from_token_amount: '50', volume_in_usd: '2', price_to_in_usd: '200', price_from_in_usd: '0.04', block_timestamp: '2026-11-14T15:01:00Z', tx_from_address: 'W2' } },
    { attributes: { tx_hash: 'c', to_token_address: 'OTHER', from_token_address: 'SOL' } },
  ] };
  const t = tradesOf(raw, 'MINT');
  assert.equal(t.length, 2);
  assert.equal(t[0]?.side, 'buy');
  assert.deepEqual(t[0]?.priceUsd, { known: true, amount: 0.05 });
  assert.equal(t[1]?.side, 'sell');
  assert.deepEqual(t[1]?.tokenAmount, { known: true, amount: 50 });
  assert.equal(t[1]?.maker, 'W2');
});
