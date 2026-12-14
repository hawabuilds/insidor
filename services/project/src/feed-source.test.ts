/**
 * The launch feed's liveness is measured from when the feed was asked, not from when the frame
 * started. The 14 Dec case: a frame started 19:36, asked at 19:48:47, feed last heard 19:48:43 —
 * published not live. See feed-source.ts.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Millis } from '@insidor/contracts';

import { readFeedSource } from './feed-source.ts';
import type { ProjectOptions } from './project.ts';

const MIN = 60_000;
const FRAME_START = Date.parse('2026-12-14T19:36:00Z');
const options: ProjectOptions = { nowMs: FRAME_START as Millis, sparkWindowMs: 60 * MIN, marketFreshnessMs: 10 * MIN, feedFreshnessMs: 15 * MIN };

const reads = (heard: Record<string, number | null>, askedAt: number) => ({
  chains: async () => Object.keys(heard),
  lastHeardAt: async (c: string) => heard[c] ?? null,
  clock: () => askedAt,
});

test('a feed heard during a long frame is live, not a future instant', async () => {
  const asked = Date.parse('2026-12-14T19:48:47Z');
  const s = await readFeedSource(reads({ solana: Date.parse('2026-12-14T19:48:43Z') }, asked), options);
  assert.equal(s.live, true);
  assert.equal(s.lastHeardAt.at, Date.parse('2026-12-14T19:48:43Z'));
});

test('a feed silent past the freshness bar at the asking is not live', async () => {
  const asked = Date.parse('2026-12-14T19:48:47Z');
  const s = await readFeedSource(reads({ solana: asked - 16 * MIN }, asked), options);
  assert.equal(s.live, false);
});

test('a hearing after the clock (a skewed clock) is still not live', async () => {
  const asked = Date.parse('2026-12-14T19:48:47Z');
  const s = await readFeedSource(reads({ solana: asked + 5_000 }, asked), options);
  assert.equal(s.live, false);
});

test('the stalest chain decides, and a chain never heard makes it absent', async () => {
  const asked = Date.parse('2026-12-14T19:48:47Z');
  const stale = await readFeedSource(reads({ a: asked - 1_000, b: asked - 20 * MIN }, asked), options);
  assert.equal(stale.live, false);
  assert.equal(stale.lastHeardAt.at, asked - 20 * MIN);
  const never = await readFeedSource(reads({ a: asked - 1_000, b: null }, asked), options);
  assert.equal(never.live, false);
  assert.equal(never.lastHeardAt.at, null);
});

test('the clock is read after every chain was asked', async () => {
  const order: string[] = [];
  await readFeedSource(
    {
      chains: async () => ['solana'],
      lastHeardAt: async () => { order.push('asked'); return FRAME_START; },
      clock: () => { order.push('clock'); return FRAME_START; },
    },
    options,
  );
  assert.deepEqual(order, ['asked', 'clock']);
});
