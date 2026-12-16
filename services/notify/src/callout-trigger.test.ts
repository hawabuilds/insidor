/**
 * The callout's triggers and day rules on numbers alone: the push-moment rule ("vol100k"), the confirmation
 * rule on our own closes (baseline at or before the push, held for N minutes, inside the window), the day's
 * cap, the gap and one coin per post.
 */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { DEFAULT_POLICY } from '@insidor/contracts';
import type { PumpCalloutPolicy } from '@insidor/contracts/policy.ts';

import { AT_PUSH_TRIGGERS, atPushRule, confirmationRule, dayRule, e19AtPush, e19Stair, e19Watches, jitterMs, laneOf, priorHighCapUsd, VIRAL_EXEMPT, wantsAtPush, wantsConfirmation, wantsE19, type PushMoment } from './callout-trigger.ts';

const P: PumpCalloutPolicy = { ...DEFAULT_POLICY.notify.pumpCallout, maxPerDay: 3, minGapMinutes: 20, confirmation: { capMultiple: 2, holdMinutes: 2, withinMinutes: 60, minCapUsd: 30_000 } };
const M = 60_000;
const T = 1_765_700_000_000;

test('the modes', () => {
  assert.ok(wantsAtPush({ ...P, trigger: 'at_push' }) && !wantsConfirmation({ ...P, trigger: 'at_push' }));
  assert.ok(!wantsAtPush({ ...P, trigger: 'confirmation' }) && wantsConfirmation({ ...P, trigger: 'confirmation' }));
  assert.ok(wantsAtPush({ ...P, trigger: 'both' }) && wantsConfirmation({ ...P, trigger: 'both' }));
});

test('vol100k: $100K in the last hour and a $30K cap, on a fresh reading', () => {
  assert.deepEqual(atPushRule({ volume1hUsd: 120_000, capUsd: 45_000, takenMs: T - 5 * M }, T, P), { ok: true, capUsd: 45_000 });
  assert.equal(atPushRule({ volume1hUsd: 99_000, capUsd: 45_000, takenMs: T }, T, P).ok, false);
  assert.equal(atPushRule({ volume1hUsd: 120_000, capUsd: 29_000, takenMs: T }, T, P).ok, false);
  assert.equal(atPushRule({ volume1hUsd: 120_000, capUsd: 45_000, takenMs: T - 3 * 60 * M }, T, P).ok, false);
  /* No reading, or no volume in it, is no callout — never zero, never passed. */
  assert.equal(atPushRule(null, T, P).ok, false);
  assert.equal(atPushRule({ volume1hUsd: null, capUsd: 45_000, takenMs: T }, T, P).ok, false);
});

const closes = (pairs: [number, number][]) => pairs.map(([min, c]) => ({ bucketMs: T + min * M, c }));

test('confirmation fires when two closes in a row hold 2x the close at the push', () => {
  const v = confirmationRule(closes([[-1, 1], [0, 1.1], [5, 1.8], [8, 2.1], [9, 2.3], [10, 2.4]]), T + 30_000, 20_000, T + 11 * M, P);
  assert.equal(v.kind, 'fire');
  if (v.kind === 'fire') {
    /* Baseline is the close at or before the push (1.1): 2.3 and 2.4 both hold 2x of it. */
    assert.ok(Math.abs(v.capUsd - 20_000 * (2.4 / 1.1)) < 1e-6);
  }
});

test('confirmation waits on a single spike and on a cap under the floor', () => {
  assert.equal(confirmationRule(closes([[0, 1], [5, 1.2], [6, 3]]), T + 30_000, 20_000, T + 7 * M, P).kind, 'wait');
  assert.equal(confirmationRule(closes([[0, 1], [5, 2.5], [6, 2.5]]), T + 30_000, 10_000, T + 7 * M, P).kind, 'wait');
});

test('no close at the push, or no cap, is never proof; the window ends the watch', () => {
  assert.equal(confirmationRule(closes([[5, 3], [6, 3]]), T, 20_000, T + 7 * M, P).kind, 'wait');
  assert.equal(confirmationRule(closes([[0, 1], [5, 3], [6, 3]]), T, null, T + 7 * M, P).kind, 'wait');
  assert.equal(confirmationRule(closes([[0, 1], [5, 1.2], [6, 1.3]]), T, 20_000, T + 61 * M, P).kind, 'expired');
});

test('the day: cap, gap, one coin per post', () => {
  const none = { calledToday: 0, lastCalledMs: null, itemsToday: new Set<string>() };
  assert.equal(dayRule(none, 'x:1', T, P).ok, true);
  assert.equal(dayRule({ ...none, calledToday: 3 }, 'x:1', T, P).ok, false);
  assert.equal(dayRule({ ...none, calledToday: 1, lastCalledMs: T - 10 * M }, 'x:1', T, P).ok, false);
  assert.equal(dayRule({ ...none, calledToday: 1, lastCalledMs: T - 25 * M }, 'x:1', T, P).ok, true);
  assert.equal(dayRule({ ...none, calledToday: 1, lastCalledMs: T - 25 * M, itemsToday: new Set(['x:1']) }, 'x:1', T, P).ok, false);
});

test('the jitter stays inside its bounds', () => {
  assert.equal(jitterMs(P, 0), P.jitterSeconds.min * 1000);
  assert.ok(jitterMs(P, 0.999) <= P.jitterSeconds.max * 1000);
});

/* ── e19 ── */

const E: PumpCalloutPolicy = DEFAULT_POLICY.notify.pumpCallout;
/* $TWO at its 9 Dec push: $51.7K, the quoted original's 281.9M views, posted 5 days before. */
const TWO: PushMoment = { fresh: true, capUsd: 51_747, lane: 'maker_coin', views: 281_913_921, viewsPostAgeMinutes: 5 * 1440, sameSymbol24h: 3, priorHighCapUsd: 40_000, makerVolume1hUsd: null };

test('e19 is the default trigger', () => {
  assert.ok(wantsE19(E));
  assert.ok(!wantsAtPush(E) && !wantsConfirmation(E));
});

test('e19 social: a fresh push in the band with a big post against its cap', () => {
  const v = e19AtPush(TWO, E);
  assert.ok(v.ok && v.door === 'social');
  const no = (x: Partial<PushMoment>) => e19AtPush({ ...TWO, ...x }, E);
  assert.match((no({ fresh: false }) as { why: string }).why, /not fresh/);
  assert.match((no({ capUsd: 4_000 }) as { why: string }).why, /outside/);
  assert.match((no({ capUsd: 120_000 }) as { why: string }).why, /outside/);
  assert.match((no({ capUsd: null }) as { why: string }).why, /no cap/);
  assert.match((no({ views: null }) as { why: string }).why, /no view count/);
  assert.match((no({ views: 19_000 }) as { why: string }).why, /under 20000/);
  assert.match((no({ viewsPostAgeMinutes: 30 }) as { why: string }).why, /min old/);
  assert.match((no({ views: 1_000_000 }) as { why: string }).why, /views per dollar/);
  /* The copy count is off in the live policy (v330: $LUCI had 31 copies and went 16x); the screen still works when set. */
  assert.equal(no({ sameSymbol24h: 400 }).ok, true);
  const crowd = { ...E, e19: { ...E.e19, social: { ...E.e19.social, maxSameSymbol24h: 20 } } };
  assert.match((e19AtPush({ ...TWO, sameSymbol24h: 21 }, crowd) as { why: string }).why, /took the ticker/);
  /* Unknown screens pass as the replay scored them, and say so. */
  const u = e19AtPush({ ...TWO, sameSymbol24h: null, priorHighCapUsd: null }, E);
  assert.ok(u.ok && u.notes.length === 2);
});

test('e19 social: the run-before screen, and the viral exemption from it', () => {
  /* 40x views a dollar but a 1.66x high before the push: already had its run. */
  const ran = e19AtPush({ ...TWO, views: 3_000_000, capUsd: 50_000, priorHighCapUsd: 83_000 }, E);
  assert.ok(!ran.ok && /already ran/.test(ran.why));
  /* $TWO: 281.9M views on the original against $51.7K is far past 200 a dollar: called at the push, noted. */
  const two = e19AtPush({ ...TWO, priorHighCapUsd: 1.66 * TWO.capUsd! }, E);
  assert.ok(two.ok && two.door === 'social' && two.notes.includes(VIRAL_EXEMPT));
  /* Exactly at the ratio is exempt; under it is not. */
  assert.ok(e19AtPush({ ...TWO, views: 200 * 50_000, capUsd: 50_000, priorHighCapUsd: 90_000 }, E).ok);
  assert.ok(!e19AtPush({ ...TWO, views: 199 * 50_000, capUsd: 50_000, priorHighCapUsd: 90_000 }, E).ok);
});

test('e19 comeback: a fresh comeback in the band at the push, whatever its views', () => {
  const v = e19AtPush({ ...TWO, lane: 'comeback', views: null }, E);
  assert.ok(v.ok && v.door === 'comeback');
});

test('e19 lanes and the staircase watch', () => {
  assert.equal(laneOf({ early: true }, false), 'early_pick');
  assert.equal(laneOf({ makerPost: true }, false), 'maker_coin');
  assert.equal(laneOf({ comeback: true }, false), 'comeback');
  assert.equal(laneOf({}, true), 'launch_model');
  assert.equal(laneOf({}, false), 'other');
  assert.ok(e19Watches(TWO, E));
  assert.ok(!e19Watches({ ...TWO, lane: 'other' }, E));
  assert.ok(!e19Watches({ ...TWO, fresh: false }, E));
});

test('e19 staircase: a held 1.5x from 20 min, ended by a deep pullback or the window', () => {
  const up = closes([[-1, 1], [0, 1], [5, 1.2], [12, 1.4], [21, 1.6]]);
  assert.equal(e19Stair(up, T + 30_000, 20_000, T + 10 * M, E).kind, 'wait');
  const f = e19Stair(up, T + 30_000, 20_000, T + 22 * M, E);
  assert.ok(f.kind === 'fire' && Math.abs(f.capUsd - 32_000) < 1e-6);
  /* 2x then back to 1.4x is a 30% pullback: never. */
  assert.equal(e19Stair(closes([[0, 1], [5, 2], [10, 1.4]]), T + 30_000, 20_000, T + 22 * M, E).kind, 'expired');
  assert.equal(e19Stair(closes([[0, 1], [5, 1.1]]), T, 20_000, T + 1_441 * M, E).kind, 'expired');
  assert.equal(e19Stair(closes([[5, 3]]), T, 20_000, T + 22 * M, E).kind, 'wait');
});

test('the high before the push, scaled to its cap, on our closes; none is null', () => {
  assert.equal(priorHighCapUsd(closes([[-200, 9], [-60, 2], [-1, 1]]), T, 50_000, E), 100_000);
  assert.equal(priorHighCapUsd([], T, 50_000, E), null);
  assert.equal(priorHighCapUsd(closes([[-1, 1]]), T, null, E), null);
});

test('e19 hot maker coin: the maker-side hour at 2x the cap calls it at the push', () => {
  const hot = { ...TWO, views: null, makerVolume1hUsd: 2 * TWO.capUsd! };
  const v = e19AtPush(hot, E);
  assert.ok(v.ok && v.door === 'maker');
  const cool = e19AtPush({ ...hot, makerVolume1hUsd: 1.9 * TWO.capUsd! }, E);
  assert.ok(!cool.ok);
  assert.ok(!e19AtPush({ ...hot, lane: 'early_pick' }, E).ok);
  assert.ok(!e19AtPush({ ...hot, fresh: false }, E).ok);
  assert.ok(!e19AtPush({ ...hot, capUsd: 150_000, makerVolume1hUsd: 400_000 }, E).ok);
});

test('a call decided at the push waits at most 3 s; a later one keeps 4-25 s', () => {
  assert.ok(['social', 'comeback', 'maker', 'at_push'].every((t) => AT_PUSH_TRIGGERS.has(t as never)) && !AT_PUSH_TRIGGERS.has('stair'));
  assert.ok(jitterMs(E, 0.999, true) <= 3_000);
  assert.ok(jitterMs(E, 0, false) >= 4_000 && jitterMs(E, 0.999, false) <= 25_000);
});
