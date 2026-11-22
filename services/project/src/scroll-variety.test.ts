/**
 * For You's scroll keeps the live list's balance (scroll-variety.ts): a week of members, one game
 * named for its jokes, at most three of it in any twenty, the rest marked crowded.
 */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { DEFAULT_POLICY } from '@insidor/contracts';

import { crowdedOf } from './scroll-variety.ts';

const row = (id: string, atMs: number, name: string, body: string, author: string, views = 1000) => ({
  item_id: id, at_ms: atMs, views, source: 'x', source_author_id: author, body, proposed_name: name, guess: null, story_id: null,
});

test('★ a launch weekend in the scroll: the game keeps three in twenty, everything else stays (2026-11-22)', () => {
  /* 40 members newest first: every other one the game, half of those named for their joke. */
  const rows = Array.from({ length: 40 }, (_, i) =>
    i % 2 === 0
      ? row(`g${i}`, 10_000 - i, i % 4 === 0 ? 'GTA6' : `JOKE${i}`, 'clip from GTA VI', `a${i}`, 1000 + i)
      : row(`o${i}`, 10_000 - i, `OTHER${i}`, 'a raccoon steals makeup', `a${i}`));
  const crowded = crowdedOf(rows, DEFAULT_POLICY);
  for (const r of rows.filter((r) => r.item_id.startsWith('o'))) assert.ok(!crowded.has(r.item_id), r.item_id);
  const kept = rows.filter((r) => !crowded.has(r.item_id));
  for (let i = 0; i < kept.length; i += 1) assert.ok(kept.slice(i, i + 20).filter((r) => r.item_id.startsWith('g')).length <= 3, `window at ${i}`);
  assert.ok(crowded.size >= 14, `crowded ${crowded.size}`);
});

test('off: nothing is crowded', () => {
  const P = { ...DEFAULT_POLICY, rising: { ...DEFAULT_POLICY.rising, varietyOn: false, authorShare: { ...DEFAULT_POLICY.rising.authorShare, on: false } } };
  const rows = Array.from({ length: 10 }, (_, i) => row(`g${i}`, 100 - i, 'GTA6', '', 'same'));
  assert.equal(crowdedOf(rows, P).size, 0);
});
