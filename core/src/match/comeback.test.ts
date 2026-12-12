import { test } from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';

import { capAtPost, comebackPostFits, comebackWake, type ComebackMinute } from './comeback.ts';

const B = DEFAULT_POLICY.runnerLink.comeback;
const MIN = 60_000;
const at = (iso: string): number => Date.parse(iso);
const m = (iso: string, capUsd: number, buys: number): ComebackMinute => ({ bucketMs: at(iso), capUsd, buys });

test('★ $LAURA 5 Dec: Saylor posts at 15:30, the old coin wakes from $6K and is told at 15:40, $16.5K', () => {
  const post = at('2026-12-05T15:30:25Z');
  const minutes = [m('2026-12-05T13:10:00Z', 6_410, 1), m('2026-12-05T15:35:00Z', 13_286, 15), m('2026-12-05T15:36:00Z', 14_239, 14), m('2026-12-05T15:40:00Z', 16_526, 13), m('2026-12-05T15:41:00Z', 18_920, 20)];
  const w = comebackWake(minutes, post, B);
  assert.equal(w?.bucketMs, at('2026-12-05T15:40:00Z'));
  assert.equal(w?.capUsd, 16_526);
  assert.equal(w?.baselineUsd, 6_410);
});

test('★ $LAURA 6 Dec: Saylor posts at 18:58; 19:46 closes at $15.9K (a wick to $36K) and is not yet double, 19:47 at $29K is', () => {
  const post = at('2026-12-06T18:58:00Z');
  const minutes = [m('2026-12-06T18:40:00Z', 14_022, 1), m('2026-12-06T19:45:00Z', 17_111, 4), m('2026-12-06T19:46:00Z', 15_900, 75), m('2026-12-06T19:47:00Z', 29_081, 77)];
  const w = comebackWake(minutes, post, B);
  assert.equal(w?.bucketMs, at('2026-12-06T19:47:00Z'));
  assert.equal(w?.capUsd, 29_081);
});

test('no close before the post, or a coin already busy the hour before it, is not a comeback', () => {
  const post = at('2026-12-05T10:00:00Z');
  const wake = m('2026-12-05T10:20:00Z', 90_000, 90);
  assert.equal(comebackWake([wake], post, B), null, 'a coin we did not watch was not seen asleep');
  const busy = [m('2026-12-05T09:30:00Z', 5_000, B.maxQuietBuys), m('2026-12-05T09:50:00Z', 5_000, 1), wake];
  assert.equal(comebackWake(busy, post, B), null, 'already moving');
  assert.equal(comebackWake(busy.slice(1), post, B)?.capUsd, 90_000);
});

test('nothing before the post counts, nor after the window, nor a thin minute, nor a small cap', () => {
  const post = at('2026-12-05T10:00:00Z');
  const asleep = m('2026-12-05T08:00:00Z', 5_000, 1);
  assert.equal(comebackWake([asleep, m('2026-12-05T10:05:00Z', 90_000, 90)], post, B)?.capUsd, 90_000, 'the control wakes');
  assert.equal(comebackWake([m('2026-12-05T09:59:00Z', 90_000, 90)], post, B), null, 'before the post');
  assert.equal(comebackWake([asleep, { bucketMs: post + B.withinMs + MIN, capUsd: 90_000, buys: 90 }], post, B), null, 'past the window');
  assert.equal(comebackWake([asleep, m('2026-12-05T10:05:00Z', 90_000, B.minBuys - 1)], post, B), null, 'too few buys');
  assert.equal(comebackWake([asleep, m('2026-12-05T10:05:00Z', B.minCapUsd - 1, 90)], post, B), null, 'under the cap bar');
});

test('the baseline is the newest close at the post, within its look-back', () => {
  const post = at('2026-12-05T10:00:00Z');
  const minutes = [m('2026-12-05T09:00:00Z', 5_000, 1), m('2026-12-05T09:50:00Z', 8_000, 1), m('2026-12-05T10:01:00Z', 99_000, 1)];
  assert.equal(capAtPost(minutes, post, B.baselineMs), 8_000);
  assert.equal(capAtPost(minutes, post, 5 * MIN), null, 'nothing in the last five minutes');
});

const A = DEFAULT_POLICY.attention;
const fits = (authorPosts: number, text: string, symbol: string | null = 'Grokia') =>
  comebackPostFits({ authorPosts, text, symbol, address: '4htgg1WaAis8nui7d5PrHiou6YyNykzzA35yA53Vpump' }, B.maxAuthorPosts, A);

test('★ $GROKIA 12 Dec: @genyrational (21 posts that day) and its Roblox "$Man" post are not a comeback', () => {
  assert.equal(fits(21, "WE'RE RUNNING ROBLOX MEMES\n\nTHE 'MAN' FACE IS LITERALLY THE BIGGEST MEME IN ROBLOX\n\n$Man https://t.co/dp87OYcTsi"), 'busy_author');
  assert.equal(fits(3, "THE 'MAN' FACE IS LITERALLY THE BIGGEST MEME IN ROBLOX $Man"), 'other_coin');
});

test('★ news accounts posting all day are never a comeback (@MarioNawfal 358, @Polymarket 108, @bpthaber 11)', () => {
  for (const n of [358, 108, 11]) assert.equal(fits(n, 'JUST IN: Indian Prime Minister Narendra Modi hosts rally in Toronto.', 'Solve'), 'busy_author');
});

test('★ $LAURA 5 Dec: Saylor (3 posts that day) posting "Déjà FUD" is weighed, as before', () => {
  assert.equal(fits(3, '"Déjà FUD" https://t.co/r35vAuA39P', 'LAURA'), null);
  assert.equal(fits(B.maxAuthorPosts, 'One dot at a time.', 'LAURA'), null);
});

test('a post naming the coin itself, by ticker or address, still fits', () => {
  assert.equal(fits(2, 'still holding $GROKIA'), null);
  assert.equal(fits(2, 'CA 4htgg1WaAis8nui7d5PrHiou6YyNykzzA35yA53Vpump'), null);
});
