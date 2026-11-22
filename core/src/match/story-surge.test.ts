import assert from 'node:assert/strict';
import { test } from 'node:test';

import { baselineOf, leaderOf, rivalsOf, storyKey, storyOf, surges, type StoryCap, type StorySurgeBars } from './story-surge.ts';

const BARS: StorySurgeBars = { minBuys: 100, minCapUsd: 15_000, riseRatio: 3, olderThanMs: 6 * 3_600_000, minPosts: 2, baselineMs: 7 * 3_600_000 };
const at = (iso: string): number => Date.parse(iso);

/* $FIONA "Fiona the Hippo" B34nX…, 19 Nov: launched 17 Nov 18:58, $4.9K at 20:42, 409 buys and $44K in 20:53's minute. */
const FIONA = { address: 'B34nXKzCgsJb9ChLuSHPRpXLE3WFSWyeT8Cqkzzmpump', launchedAtMs: at('2026-11-17T18:58:06Z'), posts: 7, story: 'FIONA' };
const FIONA_HOURS = [
  { bucketMs: at('2026-11-19T18:00:00Z'), capUsd: 4_791 },
  { bucketMs: at('2026-11-19T20:00:00Z'), capUsd: 300_000 },
];

test('★ $FIONA surges in its 20:53 minute: 409 buys, $44K, nine times its last hour', () => {
  const base = baselineOf(FIONA_HOURS, at('2026-11-19T20:53:00Z'), BARS.baselineMs);
  assert.equal(base, 4_791, 'the minute\'s own hour is never its baseline');
  assert.equal(surges(FIONA, { bucketMs: at('2026-11-19T20:53:00Z'), buys: 409, capUsd: 44_151 }, base, BARS), true);
  assert.equal(surges(FIONA, { bucketMs: at('2026-11-19T20:52:00Z'), buys: 8, capUsd: 7_475 }, base, BARS), false, 'eight buys is not a surge');
});

test('a coin in its launch hours, a coin tied to one post, a small cap and a coin only twice its baseline are not surges', () => {
  const minute = { bucketMs: at('2026-11-19T20:53:00Z'), buys: 409, capUsd: 44_151 };
  assert.equal(surges({ ...FIONA, launchedAtMs: at('2026-11-19T18:00:00Z') }, minute, 4_791, BARS), false);
  assert.equal(surges({ ...FIONA, launchedAtMs: null }, minute, 4_791, BARS), false);
  assert.equal(surges({ ...FIONA, posts: 1 }, minute, 4_791, BARS), false);
  assert.equal(surges({ ...FIONA, story: null }, minute, 4_791, BARS), false);
  assert.equal(surges(FIONA, { ...minute, capUsd: 12_000 }, 3_000, BARS), false);
  assert.equal(surges(FIONA, minute, 22_000, BARS), false);
  assert.equal(surges(FIONA, minute, null, BARS), true, 'no candle before it: the burst is all there is to say');
});

test('the baseline is the highest completed hour within the window, else the last hour it traded', () => {
  const hours = [
    { bucketMs: at('2026-11-19T10:00:00Z'), capUsd: 9_000 },
    { bucketMs: at('2026-11-19T15:00:00Z'), capUsd: 6_000 },
    { bucketMs: at('2026-11-19T17:00:00Z'), capUsd: 5_000 },
  ];
  assert.equal(baselineOf(hours, at('2026-11-19T20:53:00Z'), BARS.baselineMs), 6_000);
  assert.equal(baselineOf(hours.slice(0, 1), at('2026-11-19T20:53:00Z'), BARS.baselineMs), 9_000);
  assert.equal(baselineOf([], at('2026-11-19T20:53:00Z'), BARS.baselineMs), null);
});

test('a story is the name most of its posts were given, spelled any way', () => {
  assert.equal(storyKey('Fiona the Hippo'), 'FIONATHEHIPPO');
  assert.equal(storyOf(['FIONA', 'Fiona', 'HIPPOWIFHAT', null]), 'FIONA');
  assert.equal(storyOf([null, '']), null);
  assert.equal(storyOf(['B', 'A']), 'A', 'a tie goes the same way every time');
});

test('★ the PvP: the story\'s other coins beside the surge, and the lead changing hands at 21:00', () => {
  const now = at('2026-11-19T20:53:30Z');
  const caps: StoryCap[] = [
    { address: FIONA.address, story: 'FIONA', capUsd: 44_151, atMs: now },
    { address: 'B7ncNzYdp71UxqmMQZFL8o2idEZdC1ix9W79J1t8pump', story: 'FIONA', capUsd: 266_485, atMs: now },
    { address: 'BDJfdC6GfVdPMumuqg297D1FmzkHRz3FTH32UqZmpump', story: 'FIONA', capUsd: 2_616, atMs: now },
    { address: 'GoneQuietXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXpump', story: 'FIONA', capUsd: 90_000, atMs: now - 30 * 60_000 },
    { address: 'OtherStoryXXXXXXXXXXXXXXXXXXXXXXXXXXXXXpump', story: 'GTAVI', capUsd: 500_000, atMs: now },
  ];
  const fresh = now - 2 * 60_000;
  assert.deepEqual(rivalsOf(FIONA.address, 'FIONA', caps, fresh, 15_000).map((c) => c.address), ['B7ncNzYdp71UxqmMQZFL8o2idEZdC1ix9W79J1t8pump']);
  assert.equal(leaderOf('FIONA', caps, fresh, 15_000)?.address, 'B7ncNzYdp71UxqmMQZFL8o2idEZdC1ix9W79J1t8pump');
  const at2100 = at('2026-11-19T21:00:30Z');
  const later: StoryCap[] = [
    { address: FIONA.address, story: 'FIONA', capUsd: 169_038, atMs: at2100 },
    { address: 'B7ncNzYdp71UxqmMQZFL8o2idEZdC1ix9W79J1t8pump', story: 'FIONA', capUsd: 157_974, atMs: at2100 },
  ];
  assert.equal(leaderOf('FIONA', later, at2100 - 2 * 60_000, 15_000)?.address, FIONA.address);
  assert.equal(leaderOf('NOBODY', later, at2100 - 2 * 60_000, 15_000), null);
});
