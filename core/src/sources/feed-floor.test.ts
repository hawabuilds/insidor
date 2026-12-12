/**
 * The catch-all floor: what is sent, what each lane aims at, and how a pass moves it.
 */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';

import { bandFloor, bandWindow, effectiveFloor, langBandWindow, langEveryMs, langPostsPerDay, langShare, langSplitOn, langTarget, laneTargets, lateBandCatchUpMin, lateBandEveryMs, lateBandFloor, lateBands, lateLangs, nextFloor, sentFloors, sliceCoveredByBands, sliceCoveredByLateBand, sliceFloor, sliceWindow, slowLaneDue, startFloors } from './feed-floor.ts';

/* The lanes as they were before the fresh bands, so these tests keep pinning them whatever the live switch says.
   The late bands are pinned off too (also in FRESH, built from this); LATE below turns them on. */
const P = { ...DEFAULT_POLICY, feed: { ...DEFAULT_POLICY.feed, slow: { ...DEFAULT_POLICY.feed.slow, dailyUsd: null, langs: null }, fresh: { ...DEFAULT_POLICY.feed.fresh, enabled: false, cutStale: false, late: { ...DEFAULT_POLICY.feed.fresh.late, on: false } } } };

const at = (all: number, slow = all): { all: number; media: number; slow: number } => ({ all, media: all, slow });

test('a 10-minute window sends a sixth of the base floor, and never less than the effective minimum', () => {
  assert.equal(effectiveFloor('all', at(1_200), P), 200);
  assert.equal(effectiveFloor('all', at(100), P), P.feed.effectiveFloorMin);
  assert.equal(effectiveFloor('all', at(10), P), P.feed.effectiveFloorMin, 'a base below the minimum is lifted to it first');
  assert.equal(effectiveFloor('all', at(10_000_000), P), Math.round(P.feed.floorMax / 6));
});

test('★ the slow lane sends its own floor in full, and never less than 5x what the main lane sends', () => {
  assert.equal(effectiveFloor('slow', at(1_200, 5_000), P), 5_000, 'six hours is past the full window: no scaling');
  assert.equal(effectiveFloor('slow', at(1_200, 100), P), 200 * P.feed.slow.floorMultiple, 'adapted low, held at 5x main');
  assert.equal(effectiveFloor('slow', at(10_000_000, 10_000_000), P), P.feed.floorMax);
  assert.deepEqual(sentFloors(at(1_200, 5_000), P), { all: 200, media: 200, slow: 5_000 });
});

test('★ the targets spend the catch-all share of the day: a fifth on the slow lane, a quarter of the rest to media', () => {
  // $1 a day, $0.00015 a post, a pass every two minutes, the slow lane every fifteen.
  const t = laneTargets(1, 0.00015, 720, P);
  const posts = (1 * P.feed.budgetShare) / 0.00015;
  const main = (posts * (1 - P.feed.slow.share)) / 720;
  assert.ok(Math.abs(t.all + t.media - main) < 1e-9);
  assert.ok(Math.abs(t.media / main - P.feed.mediaShare) < 1e-9);
  assert.ok(Math.abs(t.slow * 96 - posts * P.feed.slow.share) < 1e-9);
  assert.ok(Math.abs(((t.all + t.media) * 720 + t.slow * 96) * 0.00015 - P.feed.budgetShare) < 1e-9, 'a day at target is the share, exactly');
});

test('★ the slow lane steers toward its own money a day when it has one', () => {
  const own = { ...P, feed: { ...P.feed, slow: { ...P.feed.slow, dailyUsd: 0.5 } } };
  const t = laneTargets(17, 0.00015, 720, own);
  assert.ok(Math.abs(t.slow * 96 * 0.00015 - 0.5) < 1e-9, 'a day of slow passes at target is its $0.50, whatever the line');
});

test('the slow lane is due on the first pass, then every fifteen minutes', () => {
  assert.equal(slowLaneDue(0, null, P), true);
  assert.equal(slowLaneDue(P.feed.slow.everyMs - 1, 0, P), false);
  assert.equal(slowLaneDue(P.feed.slow.everyMs, 0, P), true);
});

test('a free source or no passes has no target rather than an infinite one', () => {
  assert.deepEqual(laneTargets(1, 0, 720, P), { all: 0, media: 0, slow: 0 });
});

test('★ a lane that returned nothing lowers its floor by 40% at once, never below the minimum', () => {
  assert.deepEqual(nextFloor(1_000, 0, 10, false, P), { floor: 600, move: 'empty' });
  assert.equal(nextFloor(120, 0, 10, false, P).floor, P.feed.floorMin);
});

test('over target raises 20%; under 60% of target lowers 20%; in between holds', () => {
  assert.deepEqual(nextFloor(1_000, 20, 10, false, P), { floor: 1_200, move: 'raised' });
  assert.deepEqual(nextFloor(1_000, 5, 10, false, P), { floor: 800, move: 'lowered' });
  assert.deepEqual(nextFloor(1_000, 8, 10, false, P), { floor: 1_000, move: 'held' });
});

test('★ no lane is raised while the other one is starving', () => {
  assert.deepEqual(nextFloor(1_000, 20, 10, true, P), { floor: 1_000, move: 'held_other_lane_empty' });
});

test('the floors never pass the ceiling', () => {
  assert.equal(nextFloor(P.feed.floorMax, 99, 1, false, P).floor, P.feed.floorMax);
});

test('every lane starts where policy says; the slow lane at 5x the main start', () => {
  assert.deepEqual(startFloors(P), { all: P.feed.startFloor, media: P.feed.mediaStartFloor, slow: P.feed.startFloor * P.feed.slow.floorMultiple });
});

/* ── fresh bands (feed.fresh) ── */

const FRESH = { ...P, feed: { ...P.feed, fresh: { ...P.feed.fresh, enabled: true } } };
const MIN = 60_000;

test('fresh off changes no target and covers no slow slice', () => {
  const t = laneTargets(1, 0.00015, 720, P);
  assert.ok(t.media > 0);
  assert.equal(sliceCoveredByBands(45, P), false);
});

test('a band floor scales the base to the band age, in full from the full window on', () => {
  assert.equal(bandFloor(30, at(600), P), 300);
  assert.equal(bandFloor(6, at(600), P), 60);
  assert.equal(bandFloor(120, at(600), P), 600);
  assert.equal(bandFloor(1, at(600), P), P.feed.effectiveFloorMin);
});

test('band windows tile posting time: each starts where the last ended, never further back than the cap', () => {
  const now = 1_000 * MIN;
  const first = bandWindow(25, null, now, P);
  assert.deepEqual(first, { since: now - (25 + P.feed.fresh.maxWindowMin) * MIN, until: now - 25 * MIN });
  const next = bandWindow(25, first!.until, now + 2 * MIN, P);
  assert.deepEqual(next, { since: first!.until, until: now - 23 * MIN }, 'no gap, no overlap');
  assert.equal(bandWindow(25, now - 25 * MIN, now, P), null, 'nothing new to ask');
  const late = bandWindow(25, now - 200 * MIN, now, P);
  assert.equal(late!.since, now - (25 + P.feed.fresh.maxWindowMin) * MIN, 'a long outage reaches back the cap only');
});

test('fresh on: the media lane gets no target, the all lane both lanes\' money times the scale, the slow lane its own', () => {
  const off = laneTargets(1, 0.00015, 720, P);
  const on = laneTargets(1, 0.00015, 720, FRESH);
  assert.equal(on.media, 0);
  assert.ok(Math.abs(on.all - (off.all + off.media) * P.feed.fresh.targetScale) < 1e-9);
  assert.equal(on.slow, off.slow);
});

test('fresh on: a slow slice whose youngest age is inside the oldest band is covered', () => {
  const oldest = Math.max(...P.feed.fresh.bandAgesMin);
  assert.equal(sliceCoveredByBands(oldest - 5, FRESH), true);
  assert.equal(sliceCoveredByBands(oldest + 55, FRESH), false);
});

/* Late bands (`feed.fresh.late`): a fixed floor at an age in hours, asked only with both switches on. */
const LATE = { ...FRESH, feed: { ...FRESH.feed, fresh: { ...FRESH.feed.fresh, late: { on: true, bands: [{ ageMin: 300, minApproval: 6_500 }] } } } };

test('late bands are asked only with the fresh bands and the late switch both on', () => {
  assert.deepEqual(lateBands(P), [], 'fresh off');
  assert.deepEqual(lateBands({ ...LATE, feed: { ...LATE.feed, fresh: { ...LATE.feed.fresh, late: { ...LATE.feed.fresh.late, on: false } } } }), [], 'late off');
  assert.deepEqual(lateBands(LATE), [{ ageMin: 300, minApproval: 6_500 }]);
});

test('★ a late band sends its fixed floor, never above what the slow lane sends', () => {
  assert.equal(lateBandFloor(6_500, at(1_120, 7_412), LATE), 6_500);
  assert.equal(lateBandFloor(6_500, at(1_120, 4_382), LATE), 4_382, 'the slow lane adapted lower: its slice is dropped, so the band asks no more than it would have');
  assert.equal(lateBandFloor(1, at(1_120, 7_412), LATE), LATE.feed.effectiveFloorMin);
});

test('the slow slice holding a late band\'s age is covered, its neighbours are not', () => {
  assert.equal(sliceCoveredByLateBand(285, 15, LATE), true, 'ages 285 to 300 hold 300');
  assert.equal(sliceCoveredByLateBand(225, 15, LATE), false);
  assert.equal(sliceCoveredByLateBand(300, 15, LATE), false, 'ages 300 to 315: the band asked at 300, the slice\'s youngest edge');
  assert.equal(sliceCoveredByLateBand(285, 15, FRESH), false, 'late off: nothing covered');
});

test('★ with the slice\'s own floor given, a late band covers it only when the band asks no more', () => {
  /* The five-hour slice at 5/6 of the lane's floor: 9,000 → 7,500, over the band's 6,500 — covered. */
  assert.equal(sliceCoveredByLateBand(285, 15, LATE, at(1_120, 9_000), 7_500), true);
  /* 7,200 → 6,000, under the band's 6,500: the band would lose the posts between, so the slice is asked. */
  assert.equal(sliceCoveredByLateBand(285, 15, LATE, at(1_120, 7_200), 6_000), false);
});

/* ── the slow slices: a floor by age and a window by clock (policy.v181) ── */

test('★ a slice\'s floor is the slow lane\'s scaled to its age over the six hours; off, the lane\'s own', () => {
  const scaled = { ...P, feed: { ...P.feed, slow: { ...P.feed.slow, ageScaledFloor: true } } };
  assert.equal(sliceFloor(9_000, 120, scaled), 3_000, 'two hours: a third');
  assert.equal(sliceFloor(9_000, 360, scaled), 9_000, 'six hours: whole');
  assert.equal(sliceFloor(9_000, 720, scaled), 9_000, 'never more than whole');
  assert.equal(sliceFloor(40, 60, scaled), P.feed.effectiveFloorMin, 'never under the effective minimum');
  assert.equal(sliceFloor(9_000, 120, P), 9_000);
});

test('★ policy.v183: the slow lane\'s slices are back on one floor, the lane\'s own, whatever their age', () => {
  assert.equal(DEFAULT_POLICY.feed.slow.ageScaledFloor, false);
  for (const age of [60, 120, 240, 360]) assert.equal(sliceFloor(9_000, age, DEFAULT_POLICY), 9_000);
});

test('★ a slice\'s window starts where its last ask ended, so passes further apart than its width leave no gap', () => {
  const now = 1_800_000_000_000;
  const MIN = 60_000;
  assert.deepEqual(sliceWindow(345, 15, null, now, P), { since: now - 360 * MIN, until: now - 345 * MIN }, 'a start: its own width');
  /* The last ask ended 17 minutes of posting time ago (a pass 17 minutes late against a 15-minute slice). */
  const last = now - 345 * MIN - 17 * MIN;
  assert.deepEqual(sliceWindow(345, 15, last, now, P), { since: last, until: now - 345 * MIN });
  /* Held back for two hours: it reaches back one slice's spacing (an hour), no further. */
  assert.deepEqual(sliceWindow(345, 15, now - 345 * MIN - 120 * MIN, now, P), { since: now - 405 * MIN, until: now - 345 * MIN });
  assert.equal(sliceWindow(345, 15, now - 345 * MIN, now, P), null, 'nothing new');
});

test('★ a language cut short by a day raises its floor, whatever its truncated count says', () => {
  assert.deepEqual(nextFloor(1_000, 3, 10, false, P, true), { floor: 1_200, move: 'cut' }, 'under its target only because the money stopped it');
  assert.deepEqual(nextFloor(1_000, 3, 10, false, P), { floor: 800, move: 'lowered' }, 'not cut: lowered as before');
  assert.equal(nextFloor(P.feed.floorMax, 3, 10, false, P, true).floor, P.feed.floorMax);
});

/* ── each language its own floor and share (feed.langSplit) ── */

const SPLIT = { ...DEFAULT_POLICY, feed: { ...DEFAULT_POLICY.feed, langs: ['en', 'ja', 'ko'], fresh: { ...DEFAULT_POLICY.feed.fresh, enabled: true, bandAgesMin: [6, 50], maxWindowMin: 15 }, langSplit: { on: true, shares: { en: 0.8, ja: 0.15, ko: 0.04, de: 0.5 }, bandsDailyUsd: 3, minPostsPerAsk: 2, maxEveryMs: 3_600_000 } } };

test('★ a share is over the searched languages only, and a language not listed has none', () => {
  assert.ok(Math.abs(langShare('en', SPLIT) - 0.8 / 0.99) < 1e-12, 'normalised over en, ja and ko; de is listed but not searched and counts for nothing');
  assert.equal(langShare('fr', SPLIT), 0);
  assert.equal(langSplitOn(SPLIT), true);
  assert.equal(langSplitOn({ ...SPLIT, feed: { ...SPLIT.feed, fresh: { ...SPLIT.feed.fresh, enabled: false } } }), false, 'no fresh bands, no split');
});

test('★ a language is spaced so each ask buys minPostsPerAsk posts a band, never slower than maxEveryMs', () => {
  const ko = langPostsPerDay('ko', 0.00015, SPLIT);
  assert.equal(Math.round(ko), 808, '$3 a day x 4/99 at $0.00015 a post');
  assert.equal(langEveryMs('ko', 0.00015, SPLIT), Math.ceil((86_400_000 * 2 * 2) / ko));
  assert.ok(langEveryMs('en', 0.00015, SPLIT) < 60_000, 'English is asked every pass');
  assert.equal(langEveryMs('fr', 0.00015, SPLIT), 3_600_000, 'no share: the slowest spacing, not never');
  assert.equal(langEveryMs('ko', 0, SPLIT), 3_600_000, 'unpriced: the slowest spacing');
});

test('★ a language window goes once it spans the spacing, and reaches back that far beyond the cap', () => {
  const now = 1_000 * MIN;
  assert.deepEqual(langBandWindow(6, null, now, 30 * MIN, SPLIT), { since: now - 51 * MIN, until: now - 6 * MIN }, 'a first ask (a restart) goes at once, back the spacing plus the cap: no hole behind a restart');
  assert.equal(langBandWindow(6, now - 30 * MIN, now, 30 * MIN, SPLIT), null, '24 minutes of posting time: not yet');
  assert.deepEqual(langBandWindow(6, now - 40 * MIN, now, 30 * MIN, SPLIT), { since: now - 40 * MIN, until: now - 6 * MIN });
  assert.deepEqual(langBandWindow(6, now - 120 * MIN, now, 30 * MIN, SPLIT), { since: now - 51 * MIN, until: now - 6 * MIN }, 'after a gap, the spacing plus the cap and no more');
});

test('★ a held-back late ask reads back to where it stopped, up to its catch-up (policy.v321)', () => {
  const now = 10 * 24 * 60 * MIN;
  const ten = 10 * MIN;
  /* 12 Dec: the eight-hour band asked at 15:25 (window to 07:25), then not until 16:09: 07:25-07:44 was skipped. */
  assert.deepEqual(langBandWindow(480, now - 524 * MIN, now, ten, SPLIT), { since: now - 505 * MIN, until: now - 480 * MIN }, 'without a catch-up: the last 25 minutes, the hole behind it lost');
  assert.deepEqual(langBandWindow(480, now - 524 * MIN, now, ten, SPLIT, 240), { since: now - 524 * MIN, until: now - 480 * MIN }, 'with one: from where the last ask ended');
  assert.deepEqual(langBandWindow(480, now - 900 * MIN, now, ten, SPLIT, 240), { since: now - 720 * MIN, until: now - 480 * MIN }, 'never further back than the catch-up');
  assert.deepEqual(langBandWindow(480, now - 495 * MIN, now, ten, SPLIT, 240), { since: now - 495 * MIN, until: now - 480 * MIN }, 'an ask on time is unchanged');
  assert.equal(langBandWindow(480, now - 485 * MIN, now, ten, SPLIT, 240), null, 'still waits for its spacing');
  assert.deepEqual(langBandWindow(480, null, now, ten, SPLIT, 240), langBandWindow(480, null, now, ten, SPLIT), 'a restart reaches back as before');
  assert.deepEqual(langBandWindow(480, now - 524 * MIN, now, ten, SPLIT, Number.NaN), langBandWindow(480, now - 524 * MIN, now, ten, SPLIT), 'an unreadable catch-up is none');
});

test('the late catch-up is read only while the late bands are on, and 0 when unset', () => {
  assert.equal(lateBandCatchUpMin(DEFAULT_POLICY), 240);
  assert.equal(lateBandCatchUpMin(P), 0, 'late bands off');
  const { catchUpMin: _dropped, ...late } = DEFAULT_POLICY.feed.fresh.late;
  const unset = { ...DEFAULT_POLICY, feed: { ...DEFAULT_POLICY.feed, fresh: { ...DEFAULT_POLICY.feed.fresh, late } } };
  assert.equal(lateBandCatchUpMin(unset), 0);
});

test('a language target is its posts a day over the posting minutes its asks covered, each band tiling the day once', () => {
  assert.equal(langTarget(2_880, 30, SPLIT), 30);
  assert.equal(langTarget(2_880, 0, SPLIT), 0);
});

test('★ the late bands ask their own languages on their own spacing (policy.v185), the slow lane\'s and every pass when unset', () => {
  const unset = { ...LATE, feed: { ...LATE.feed, slow: { ...LATE.feed.slow, langs: ['en', 'ja'] } } };
  assert.deepEqual(lateLangs(unset), ['en', 'ja']);
  assert.equal(lateBandEveryMs(unset), 0);
  const own = { ...unset, feed: { ...unset.feed, fresh: { ...unset.feed.fresh, late: { ...unset.feed.fresh.late, langs: ['en', 'ja', 'ar'], everyMs: 600_000 } } } };
  assert.deepEqual(lateLangs(own), ['en', 'ja', 'ar']);
  assert.equal(lateBandEveryMs(own), 600_000);
  assert.equal(lateBandEveryMs({ ...own, feed: { ...own.feed, fresh: { ...own.feed.fresh, late: { ...own.feed.fresh.late, everyMs: -5 } } } }), 0);
});

test('a late band covers a slice only when it asks every language the slice would', () => {
  const both = { ...LATE, feed: { ...LATE.feed, slow: { ...LATE.feed.slow, langs: ['en', 'ja'] } } };
  assert.equal(sliceCoveredByLateBand(285, 15, both), true);
  const short = { ...both, feed: { ...both.feed, fresh: { ...both.feed.fresh, late: { ...both.feed.fresh.late, langs: ['en'] } } } };
  assert.equal(sliceCoveredByLateBand(285, 15, short), false, 'Japanese would go unasked at five hours');
});
