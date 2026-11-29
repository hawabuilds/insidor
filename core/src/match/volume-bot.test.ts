import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { dripRun, returningRun, steadyRun, volumeBot, washRun, type BotMinute, type DripBars, type VolumeBotBars, type WashBars } from './volume-bot.ts';

const BARS: VolumeBotBars = { minutes: 4, minBuyers: 100, newShareBelow: 0.3, steadyMinBuys: 30, steadyWithin: 2 };
const at = (i: number): number => 1_700_000_000_000 + i * 60_000;
const m = (i: number, buys: number, buyers: number, newBuyers: number): BotMinute => ({ t: at(i), buys, buyers, newBuyers });

test('★ $Grok, 9 Nov: the same wallets every minute and the same buy count is a volume bot', () => {
  /* 23:44-23:53 as recorded: 133, 133, 133, 129, 134, then 118, 112, 112, 112, 112 buys a minute. */
  const grok = [m(0, 133, 133, 40), m(1, 133, 133, 35), m(2, 133, 133, 37), m(3, 129, 129, 36), m(4, 134, 134, 31), m(5, 118, 115, 29), m(6, 112, 107, 33), m(7, 112, 109, 35), m(8, 112, 110, 33), m(9, 112, 109, 40)];
  assert.ok(volumeBot(grok, BARS));
});

test('★ both signs, never one: busy real trading with returning traders but a moving count is not a bot', () => {
  const real = [m(0, 640, 600, 120), m(1, 910, 850, 150), m(2, 720, 700, 130), m(3, 1180, 1100, 200), m(4, 860, 800, 140)];
  assert.ok(returningRun(real, BARS), 'returning traders alone');
  assert.equal(steadyRun(real, BARS), false);
  assert.equal(volumeBot(real, BARS), false);
  const steadyNew = [m(0, 60, 60, 50), m(1, 61, 61, 48), m(2, 60, 60, 52), m(3, 62, 62, 51)];
  assert.ok(steadyRun(steadyNew, BARS), 'a steady count alone');
  assert.equal(volumeBot(steadyNew, BARS), false);
});

test('a gap breaks a run, and a run needs its full length', () => {
  const gap = [m(0, 112, 110, 20), m(1, 112, 110, 20), m(3, 112, 110, 20), m(4, 112, 110, 20)];
  assert.equal(steadyRun(gap, BARS), false, 'minute 2 missing');
  assert.equal(returningRun(gap, BARS), false);
  const short = [m(0, 112, 110, 20), m(1, 112, 110, 20), m(2, 112, 110, 20)];
  assert.equal(volumeBot(short, BARS), false, 'three minutes is not four');
});

test('a steady run is measured from its first minute: a slow drift past the band ends it', () => {
  const drift = [m(0, 100, 100, 10), m(1, 102, 102, 10), m(2, 104, 104, 10), m(3, 106, 106, 10)];
  assert.equal(steadyRun(drift, BARS), false);
});

/* ── the slow drip (Policy.oneCoin.volumeBot.drip) ── */
const DRIP: DripBars = { minutes: 30, minBuys: 5, maxSells: 1, newShareBelow: 0.3, steadyWithin: 2 };
const d = (i: number, buys: number, sells: number | undefined, newBuyers = 0): BotMinute => ({ t: at(i), buys, buyers: buys, newBuyers, ...(sells === undefined ? {} : { sells }) });

test('★ $GTA6 A4BeF, 17-18 Nov: 9 buys a minute from returning wallets and no sells for half an hour is a drip', () => {
  const gta6 = Array.from({ length: 40 }, (_, i) => d(i, i % 7 === 0 ? 8 : 9, 0));
  assert.ok(dripRun(gta6, DRIP));
  assert.equal(volumeBot(gta6, BARS), false, 'far under the $Grok bars: the reason it was picked');
});

test('a drip needs no one selling, returning wallets, and a steady count, for its full length', () => {
  assert.equal(dripRun(Array.from({ length: 40 }, (_, i) => d(i, 9, 3)), DRIP), false, 'people sell');
  assert.equal(dripRun(Array.from({ length: 40 }, (_, i) => d(i, 9, 0, 5)), DRIP), false, 'new buyers');
  assert.equal(dripRun(Array.from({ length: 40 }, (_, i) => d(i, 6 + (i % 3) * 4, 0)), DRIP), false, 'a moving count');
  assert.equal(dripRun(Array.from({ length: 29 }, (_, i) => d(i, 9, 0)), DRIP), false, '29 minutes is not 30');
  assert.equal(dripRun(Array.from({ length: 40 }, (_, i) => d(i, 3, 0)), DRIP), false, 'too few buys to be a script');
});

test('a minute with no recorded sells is never a dripping one, and a gap breaks the run', () => {
  assert.equal(dripRun(Array.from({ length: 40 }, (_, i) => d(i, 9, undefined)), DRIP), false);
  const gap = Array.from({ length: 40 }, (_, i) => d(i < 20 ? i : i + 1, 9, 0));
  assert.equal(dripRun(gap, DRIP), false);
});

/* ── the wash script (Policy.oneCoin.volumeBot.wash) ── */
const WASH: WashBars = { minutes: 8, minBuys: 30, newShareBelow: 0.1, sidesWithin: 0.2, withinMs: 7_200_000, settleMs: 10_000 };
const MIN = 60_000;
/** One recorded minute: its start as "HH:MM" on `day`, then buys, sells, buyers and new buyers. */
const rec = (day: string) => (hhmm: string, buys: number, sells: number, buyers: number, newBuyers: number): BotMinute => ({ t: Date.parse(`${day}T${hhmm}:00Z`), buys, sells, buyers, newBuyers });

test('★ $GTA 6 Coin Fn8nii, 24 Nov: the recorded minutes wash from 21:29 and the run is complete when 21:36 closes', () => {
  const r = rec('2026-11-24');
  const launched = Date.parse('2026-11-24T21:21:01.433Z');
  const ms = [
    r('21:22', 231, 263, 94, 94), r('21:23', 612, 614, 114, 24), r('21:24', 620, 591, 109, 6), r('21:25', 222, 257, 95, 3),
    r('21:26', 211, 212, 90, 2), r('21:27', 212, 219, 96, 7), r('21:28', 219, 204, 102, 13), r('21:29', 213, 206, 95, 3),
    r('21:30', 190, 226, 92, 2), r('21:31', 218, 191, 96, 1), r('21:32', 227, 200, 101, 6), r('21:33', 205, 213, 95, 3),
    r('21:34', 211, 207, 95, 3), r('21:35', 211, 207, 96, 2), r('21:36', 205, 210, 89, 0), r('21:37', 207, 223, 90, 3),
  ];
  const closed = Date.parse('2026-11-24T21:37:00Z');
  assert.equal(washRun(ms, WASH, launched, closed + WASH.settleMs), closed);
  assert.equal(washRun(ms, WASH, launched, closed + WASH.settleMs - 1), null, 'the eighth minute has not settled');
  assert.equal(washRun(ms.slice(0, 15), WASH, launched, closed - MIN + WASH.settleMs), null, 'at 21:36 the run was seven minutes (21:24-21:27 had been four, ended by 13 new buyers of 102 at 21:28)');
});

test('★ the nearest real runner in its first two hours ($Something, 27 Oct): its crowd bought ahead of selling, and its three balanced minutes ended on new buyers', () => {
  const r = rec('2026-10-27');
  const launched = Date.parse('2026-10-27T21:23:36Z');
  const ms = [
    r('21:25', 108, 69, 93, 93), r('21:26', 99, 71, 56, 11), r('21:27', 106, 44, 66, 7), r('21:28', 116, 83, 81, 5),
    r('21:29', 109, 77, 68, 4), r('21:30', 119, 44, 72, 8), r('21:31', 119, 77, 81, 5), r('21:32', 104, 39, 68, 3),
    r('21:33', 137, 59, 89, 6), r('21:34', 119, 63, 67, 1), r('21:35', 110, 51, 72, 0), r('21:36', 114, 78, 80, 3),
    r('21:37', 115, 47, 70, 2), r('21:38', 111, 77, 75, 4), r('21:39', 89, 38, 52, 1), r('21:40', 122, 68, 85, 3),
    r('21:41', 104, 121, 76, 4), r('21:42', 118, 141, 72, 1), r('21:43', 125, 138, 68, 1), r('21:44', 125, 128, 85, 10),
    r('21:45', 86, 157, 72, 2), r('21:46', 64, 119, 47, 1), r('21:47', 7, 58, 7, 5), r('21:48', 22, 36, 20, 0),
  ];
  assert.equal(washRun(ms, WASH, launched, Date.parse('2026-10-28T00:00:00Z')), null);
  assert.equal(washRun(ms, { ...WASH, minutes: 3 }, launched, Date.parse('2026-10-28T00:00:00Z')), Date.parse('2026-10-27T21:44:00Z'), 'three in a row, 21:41-21:43');
});

/** `n` minutes from `from` minutes after `launched`, each `buys` buys and `sells` sells from `buyers` wallets, `fresh` of them new. */
const run = (launched: number, from: number, n: number, buys: number, sells: number, buyers: number, fresh: number): BotMinute[] =>
  Array.from({ length: n }, (_, i) => ({ t: launched + (from + i) * MIN, buys, sells, buyers, newBuyers: fresh }));

test('a wash needs both sides, returning wallets and its full length, minute after minute', () => {
  const L = 1_700_000_000_000;
  const late = L + 60 * MIN;
  assert.equal(washRun(run(L, 2, 8, 210, 205, 95, 2), WASH, L, late), L + 10 * MIN, 'eight minutes from minute 2 close at minute 10');
  assert.equal(washRun(run(L, 2, 8, 300, 120, 140, 6), WASH, L, late), null, 'buying far ahead of selling is a crowd, not a script');
  assert.equal(washRun(run(L, 2, 8, 120, 300, 140, 6), WASH, L, late), null, 'selling far ahead of buying');
  assert.equal(washRun(run(L, 2, 8, 210, 205, 95, 10), WASH, L, late), null, 'one buyer in ten new');
  assert.equal(washRun(run(L, 2, 7, 210, 205, 95, 2), WASH, L, late), null, 'seven minutes is not eight');
  assert.equal(washRun(run(L, 2, 8, 25, 25, 20, 0), WASH, L, late), null, 'too few buys to be a script');
  const gap = [...run(L, 2, 4, 210, 205, 95, 2), ...run(L, 7, 4, 210, 205, 95, 2)];
  assert.equal(washRun(gap, WASH, L, late), null, 'minute 6 missing');
});

test('★ only the first two hours after launch count, and a minute with no recorded sells is never a wash minute', () => {
  const L = 1_700_000_000_000;
  const late = L + 600 * MIN;
  assert.equal(washRun(run(L, 112, 8, 210, 205, 95, 2), WASH, L, late), L + 120 * MIN, 'the run ends as the second hour does');
  assert.equal(washRun(run(L, 113, 8, 210, 205, 95, 2), WASH, L, late), null, 'one minute past it');
  assert.equal(washRun(run(L, 540, 8, 210, 205, 95, 2), WASH, L, late), null, 'a market maker on an older coin');
  const unrecorded = run(L, 2, 8, 210, 205, 95, 2).map(({ sells: _s, ...m }) => m);
  assert.equal(washRun(unrecorded, WASH, L, late), null);
});
