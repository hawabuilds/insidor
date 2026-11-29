/**
 * The last hour's volume split by what its trades were (wash-meter.ts): round trips under a minute, a
 * wallet trading one dollar size again and again, and the rest; each trade counted in one kind at most.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { WashMeter } from './wash-meter.ts';

const T0 = 1_800_000_000_000;

test('★ a buy and a sell of about the same tokens within a minute are a round trip, both legs', () => {
  const m = new WashMeter(T0 - 3_600_000);
  m.trade('C', 'w', true, 1_000, 50, T0);
  m.trade('C', 'w', false, 990, 49, T0 + 20_000);
  m.trade('C', 'real', true, 5_000, 200, T0 + 30_000);
  const r = m.read('C', T0 + 60_000);
  assert.deepEqual({ total: r?.totalUsd, round: r?.roundTripUsd, repeat: r?.repeatUsd, trades: r?.trades }, { total: 299, round: 99, repeat: 0, trades: 3 });
});

test('a sell after more than a minute, or for a different amount, is not a round trip', () => {
  const m = new WashMeter(T0 - 3_600_000);
  m.trade('C', 'w', true, 1_000, 50, T0);
  m.trade('C', 'w', false, 1_000, 60, T0 + 61_000);
  m.trade('C', 'x', true, 1_000, 50, T0);
  m.trade('C', 'x', false, 500, 25, T0 + 10_000);
  assert.equal(m.read('C', T0 + 70_000)?.roundTripUsd, 0);
});

test('★ a wallet trading one dollar size again and again: the run counts from its fourth trade, each once', () => {
  const m = new WashMeter(T0 - 3_600_000);
  for (let i = 0; i < 6; i += 1) m.trade('C', 'bot', true, 100 + i, 10 + (i % 2) * 0.05, T0 + i * 5_000);
  m.trade('C', 'real', true, 999, 37, T0 + 40_000);
  const r = m.read('C', T0 + 60_000);
  assert.ok(Math.abs((r?.repeatUsd ?? 0) - 60.15) < 1e-9, 'all six bot trades, none twice');
  assert.ok(Math.abs((r?.totalUsd ?? 0) - 97.15) < 1e-9);
});

test('a round trip is never also a repeat; the window is an hour, or since the meter started', () => {
  const m = new WashMeter(T0 + 10 * 60_000);
  for (let i = 0; i < 4; i += 1) {
    m.trade('C', 'w', true, 100, 10, T0 + 11 * 60_000 + i * 2_000);
    m.trade('C', 'w', false, 100, 10, T0 + 11 * 60_000 + i * 2_000 + 1_000);
  }
  const r = m.read('C', T0 + 12 * 60_000);
  /* A bot that round-trips one size is counted in full, each trade once: as the trades arrive a leg may be
     taken by the repeat rule before its round-trip partner comes, so the split between the two kinds
     follows the order, never the total. */
  assert.equal((r?.roundTripUsd ?? 0) + (r?.repeatUsd ?? 0), 80);
  assert.equal(r?.totalUsd, 80);
  assert.equal(r?.since, T0 + 10 * 60_000, 'started ten minutes in: says so, not an hour');
  m.prune(T0 + 200 * 60_000);
  assert.equal(m.read('C', T0 + 200 * 60_000), null, 'a coin quiet past the window is forgotten');
});
