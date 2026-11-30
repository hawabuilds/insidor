/** The young-coin hold (young-hold.ts): held only when young and priced, sent once it holds up, dropped if it falls. */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';

import { holdDecision, holdKey, holdOf, type CapMinute } from './young-hold.ts';

const R = DEFAULT_POLICY.notify.launch.youngHold;
const MIN = 60_000;
const NOW = 1_795_000_020_000 - (1_795_000_020_000 % MIN) + 20_000; // 20 s into a minute
const minute = (ago: number, capSol: number): CapMinute => ({ t: NOW - (NOW % MIN) - ago * MIN, capSol });

test('policy: on, under 20 minutes old, five minutes, half the price and 60% of the high', () => {
  assert.deepEqual(R, { on: true, youngerThanMs: 1_200_000, waitMs: 300_000, giveUpMs: 1_800_000, keepShare: 0.5, highShare: 0.6 });
});

test('★ an older coin, a coin of unknown launch, or one with no trade minute is sent as ever', () => {
  assert.deepEqual(holdDecision(R, NOW - 25 * MIN, null, [minute(1, 300)], NOW), { kind: 'send' }, '25 minutes old');
  assert.deepEqual(holdDecision(R, null, null, [minute(1, 300)], NOW), { kind: 'send' }, 'launch unknown');
  assert.deepEqual(holdDecision(R, NOW - 6 * MIN, null, [], NOW), { kind: 'send' }, 'not recorded is not judged');
  assert.deepEqual(holdDecision(R, NOW - 6 * MIN, null, [minute(5, 300)], NOW), { kind: 'send' }, 'its newest minute too old to price it now');
  assert.deepEqual(holdDecision({ ...R, on: false }, NOW - 6 * MIN, null, [minute(1, 300)], NOW), { kind: 'send' }, 'switched off');
});

test('★ a young coin is held at its last closed minute, and waits out the five minutes', () => {
  const d = holdDecision(R, NOW - 6 * MIN, null, [minute(2, 280), minute(1, 300), minute(0, 999)], NOW);
  assert.deepEqual(d, { kind: 'start', hold: { atMs: NOW, capSol: 300 } }, 'the open minute is not a price yet');
  assert.deepEqual(holdDecision(R, NOW - 6 * MIN, { atMs: NOW - 4 * MIN, capSol: 300 }, [minute(1, 900)], NOW), { kind: 'wait' });
});

test('★ after the wait: sent while it holds up, waits while it does not, dropped past half an hour', () => {
  const hold = { atMs: NOW - 6 * MIN, capSol: 300 };
  assert.deepEqual(holdDecision(R, NOW - 15 * MIN, hold, [minute(4, 330), minute(1, 290)], NOW), { kind: 'send' }, 'at 0.97 of its price and 0.88 of its high');
  assert.deepEqual(holdDecision(R, NOW - 15 * MIN, hold, [minute(4, 600), minute(1, 320)], NOW), { kind: 'wait' }, 'ran to 600 and fell to 320: under 60% of its high');
  assert.deepEqual(holdDecision(R, NOW - 15 * MIN, hold, [minute(1, 140)], NOW), { kind: 'wait' }, 'under half its price');
  assert.deepEqual(holdDecision(R, NOW - 15 * MIN, hold, [], NOW), { kind: 'send' }, 'no minute since the hold: not judged');
  const old = { atMs: NOW - 31 * MIN, capSol: 300 };
  assert.deepEqual(holdDecision(R, NOW - 40 * MIN, old, [minute(20, 500), minute(1, 120)], NOW), { kind: 'drop', capSol: 120, highSol: 500 });
});

test('the hold is kept as a key and read back', () => {
  const k = holdKey('Coin111pump', { atMs: 1_795_000_000_000, capSol: 312.5 });
  assert.equal(k, 'y:Coin111pump@1795000000000@312.5');
  assert.deepEqual(holdOf(new Set(['p:x:1', 'c:Coin111pump', k, 'y:Other@1@2']), 'Coin111pump'), { atMs: 1_795_000_000_000, capSol: 312.5 });
  assert.equal(holdOf(new Set(['y:Coin111pumpX@1@2']), 'Coin111pump'), null, 'another coin whose address starts the same');
  assert.equal(holdOf(new Set(['y:Coin111pump@nope@2']), 'Coin111pump'), null);
});
