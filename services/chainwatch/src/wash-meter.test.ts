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

test('★ a leg counted as a round trip is not counted again as a repeat, and a repeat is not a round trip', () => {
  /* The two rules share each leg's "counted" mark; a quiet wallet keeps its sizes as numbers (2026-12-02), so this holds the tie. */
  const m = new WashMeter(T0 - 3_600_000);
  m.trade('C', 'w', true, 100, 10, T0);
  m.trade('C', 'w', false, 100, 10, T0 + 10_000);
  m.trade('C', 'w', true, 300, 10, T0 + 20_000);
  m.trade('C', 'w', true, 700, 10, T0 + 30_000);
  const a = m.read('C', T0 + 40_000);
  assert.deepEqual({ round: a?.roundTripUsd, repeat: a?.repeatUsd, total: a?.totalUsd }, { round: 20, repeat: 20, total: 40 });

  const n = new WashMeter(T0 - 3_600_000);
  for (let i = 0; i < 4; i += 1) n.trade('C', 'v', true, 100, 10, T0 + i * 1_000);
  n.trade('C', 'v', false, 100, 12, T0 + 5_000);
  const b = n.read('C', T0 + 10_000);
  assert.deepEqual({ round: b?.roundTripUsd, repeat: b?.repeatUsd, total: b?.totalUsd }, { round: 0, repeat: 40, total: 52 });
});

test('★ a wallet quiet past the round-trip window keeps its sizes for the hour, and is forgotten after it', () => {
  const m = new WashMeter(T0 - 3_600_000);
  const at = (min: number): number => T0 + min * 60_000;
  for (let i = 0; i < 3; i += 1) m.trade('C', 'slow', true, 100 + i, 10, at(0) + i * 1_000);
  for (let i = 0; i < 3; i += 1) m.trade('C', 'gone', true, 100 + i, 20, at(0) + i * 1_000);
  /* Another wallet keeps the coin trading, and the meter is pruned every minute as chart.ts does. */
  const minutes = (from: number, to: number): void => {
    for (let min = from; min <= to; min += 1) {
      m.trade('C', `other${min}`, true, 5, 1 + min, at(min));
      m.prune(at(min));
    }
  };
  minutes(1, 29);
  m.trade('C', 'slow', true, 100, 10, at(30));
  assert.equal(m.read('C', at(30))?.repeatUsd, 40, 'thirty minutes on, the same size again is a repeat: four trades of $10');
  minutes(30, 61);
  m.trade('C', 'gone', true, 100, 20, at(61) + 30_000);
  assert.equal(m.read('C', at(62))?.repeatUsd, 40, 'past the hour its sizes were forgotten: $20 again is not a repeat');
});
