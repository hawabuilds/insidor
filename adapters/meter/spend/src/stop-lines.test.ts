import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { inMemoryMeter } from './in-memory.ts';

const NOON = Date.parse('2026-12-06T12:00:00Z');
const spend = (vendor: string, usd: number, at = NOON) => ({ vendor, endpoint: 'e', unit: 'per-call' as const, units: 1, usd, at });

test('★ a stop line refuses even when every other vendor line only warns', () => {
  const m = inMemoryMeter({ dailyCapUsd: 50, softStop: 1, vendorLinesWarnOnly: true, defaultVendorCapUsd: 1, stopLinesUsd: { gate: 3 }, now: () => NOON });
  m.record(spend('gate', 2.999));
  assert.equal(m.mayspend('gate', 0.002), false);
  /* Another vendor over its own (warn-only) line is still let through: nothing else changed. */
  m.record(spend('other', 5));
  assert.equal(m.mayspend('other', 1), true);
});

test('a stop line is paced: at noon only half the day and the head start are open', () => {
  const m = inMemoryMeter({ dailyCapUsd: 50, softStop: 1, vendorLinesWarnOnly: true, stopLinesUsd: { gate: 3 }, stopLinesPaceAheadMs: 3_600_000, now: () => NOON });
  m.record(spend('gate', 1.6));
  assert.equal(m.mayspend('gate', 0.001), true);
  m.record(spend('gate', 0.03));
  assert.equal(m.mayspend('gate', 0.001), false, '13 hours of a $3 day is $1.625');
  const line = m.line('gate');
  assert.equal(line.capUsd, 3);
  assert.equal(line.remainingUsd, 0);
});

test('the total still binds a vendor under its stop line', () => {
  const m = inMemoryMeter({ dailyCapUsd: 1, softStop: 1, vendorLinesWarnOnly: true, stopLinesUsd: { gate: 3 }, now: () => NOON });
  m.record(spend('other', 0.999));
  assert.equal(m.mayspend('gate', 0.002), false);
});
