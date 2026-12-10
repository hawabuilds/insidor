import { test } from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';

import { postRace, trustedMinutes, type RaceMinute } from './pvp-race.ts';

const P = DEFAULT_POLICY.runnerLink.pvpRace;
const B = { headsUp: P.headsUp, passed: P.passed, printBand: P.printBand };
const MIN = 60_000;
const T0 = Date.parse('2026-12-06T11:00:00Z');
const m = (minute: number, capUsd: number, buys = 5): RaceMinute => ({ bucketMs: T0 + minute * MIN, capUsd, buys });
const race = (coins: Record<string, RaceMinute[]>, from: Record<string, number> = {}) =>
  postRace('OURS', new Map(Object.entries(coins)), new Map(Object.entries({ OURS: T0, ...Object.fromEntries(Object.keys(coins).map((k) => [k, T0])), ...from })), B);

test('★ $Thanos 6 Dec: our coin dead at $5K, the rival above it two minutes running at $27K then $30K passes at the second', () => {
  const e = race({ OURS: [m(0, 6_000), m(60, 5_000)], THANOS: [m(64, 12_000), m(65, 27_000, 40), m(66, 30_000, 35), m(67, 31_000)] });
  const passed = e.filter((x) => x.kind === 'passed');
  assert.equal(passed.length, 1);
  assert.equal(passed[0]?.address, 'THANOS');
  assert.equal(passed[0]?.atMs, T0 + 66 * MIN);
  assert.equal(passed[0]?.oursCapUsd, 5_000);
  assert.equal(e.some((x) => x.kind === 'heads_up'), false, 'already above ours when bought hard: the pass is the news');
});

test('★ against the leader: once a rival passes a dead coin, a copy under the new leader does not "pass" too (@s/acc 6 Dec)', () => {
  const e = race({
    OURS: [m(0, 20_000), m(5, 12_000), m(10, 6_000), m(11, 5_000)],
    SINGULARITY: [m(20, 45_000, 60), m(21, 49_000, 50), m(22, 60_000), m(40, 70_000)],
    SI: [m(25, 25_000, 40), m(26, 27_000, 40), m(30, 31_000)],
  });
  assert.deepEqual(e.filter((x) => x.kind === 'passed').map((x) => x.address), ['SINGULARITY']);
  assert.equal(e.find((x) => x.kind === 'passed')?.against, 'OURS');
});

test('★ a heads-up while the rival is still behind, then the pass ($UEI-style)', () => {
  const e = race({ OURS: [m(0, 60_000), m(30, 58_000), m(50, 40_000)], RIVAL: [m(20, 33_000, 40), m(21, 34_000), m(55, 45_000), m(56, 50_000)] });
  assert.deepEqual(e.map((x) => `${x.kind}@${(x.atMs - T0) / MIN}`), ['heads_up@20', 'passed@56']);
  assert.equal(e[0]?.oursCapUsd, 60_000);
});

test('a heads-up needs the buying, the floor and half the leader', () => {
  assert.equal(race({ OURS: [m(0, 60_000)], R: [m(5, 33_000, 29), m(6, 33_500)] }).length, 0, 'under 30 buys');
  assert.equal(race({ OURS: [m(0, 60_000)], R: [m(5, 14_000, 90), m(6, 14_500)] }).length, 0, 'under $15K');
  assert.equal(race({ OURS: [m(0, 100_000)], R: [m(5, 40_000, 90), m(6, 41_000)] }).length, 0, 'under half the leader');
});

test('★ a one-minute misread print is never a cap: $8K, $60K, $8K says nothing', () => {
  assert.equal(race({ OURS: [m(0, 10_000)], R: [m(10, 8_000), m(11, 60_000, 80), m(12, 60_500, 3), m(13, 8_000)] }).length, 0);
  assert.deepEqual(trustedMinutes([m(0, 8_000), m(1, 60_000), m(2, 8_100), m(3, 8_200)], B.printBand).map((x) => x.capUsd), [8_100, 8_200]);
});

test('the newest minute counts when it is in the band of the one before, and waits a minute when it is not', () => {
  assert.deepEqual(trustedMinutes([m(0, 10_000), m(1, 15_000)], B.printBand).map((x) => x.capUsd), [10_000, 15_000]);
  assert.deepEqual(trustedMinutes([m(0, 10_000), m(1, 30_000), m(2, 31_000)], B.printBand).map((x) => x.capUsd), [30_000, 31_000], 'a real jump is confirmed by the minute after');
  assert.deepEqual(trustedMinutes([m(0, 10_000), m(1, 11_000), m(2, 30_000)], B.printBand).map((x) => x.capUsd), [10_000], 'the newest jump waits for the next minute (and the minute before it waits with it)');
});

test('one minute above is not a pass, nor two under the $20K floor', () => {
  assert.equal(race({ OURS: [m(0, 10_000)], R: [m(5, 25_000), m(6, 9_000), m(7, 26_000), m(8, 9_500)] }).filter((x) => x.kind === 'passed').length, 0);
  assert.equal(race({ OURS: [m(0, 5_000)], R: [m(5, 15_000), m(6, 18_000)] }).filter((x) => x.kind === 'passed').length, 0);
});

test('no close of ours since the push: nothing is said (an unknown is not a zero)', () => {
  assert.equal(race({ OURS: [], R: [m(5, 50_000, 90), m(6, 55_000, 90)] }).length, 0);
});

test('a rival is raced only from its tie: minutes before it was found are not a pass', () => {
  const e = race({ OURS: [m(0, 5_000)], R: [m(5, 50_000), m(6, 52_000), m(100, 40_000), m(101, 41_000)] }, { R: T0 + 90 * MIN });
  assert.deepEqual(e.map((x) => (x.atMs - T0) / MIN), [101]);
});

test('★ the pushed coin can take the lead back; a coin that has led is never a heads-up', () => {
  const e = race({
    OURS: [m(0, 30_000), m(20, 25_000), m(40, 45_000), m(60, 70_000, 90), m(61, 75_000, 90)],
    R: [m(10, 40_000), m(11, 45_000), m(30, 50_000)],
  });
  assert.deepEqual(e.map((x) => `${x.kind}:${x.address}>${x.against}`), ['passed:R>OURS', 'passed:OURS>R']);
});
