import assert from 'node:assert/strict';
import { test } from 'node:test';

import { comebackKey, comebacksDue, type ComebackRow } from './comeback-push.ts';

const at = (iso: string): number => Date.parse(iso);
const row = (itemId: string, address: string, woke: string, capUsd: number): ComebackRow => ({ itemId, address, wokeMs: at(woke), capUsd, baselineUsd: 6_410, symbol: 'LAURA', excerpt: null, author: 'saylor' });

test('★ a comeback is pushed once per (post, coin), biggest first; one woken too long ago is spent unpushed', () => {
  const now = at('2026-12-05T15:41:00Z');
  const rows = [row('x:5dec', 'LAURA', '2026-12-05T15:40:00Z', 16_526), row('x:5dec', 'OTHER', '2026-12-05T15:39:00Z', 40_000), row('x:old', 'LAURA', '2026-12-05T14:00:00Z', 20_000)];
  const { due, stale } = comebacksDue(rows, new Set(), now, 15 * 60_000);
  assert.deepEqual(due.map((r) => r.address), ['OTHER', 'LAURA']);
  assert.deepEqual(stale, [comebackKey('x:old', 'LAURA')]);
  const after = comebacksDue(rows, new Set([comebackKey('x:5dec', 'LAURA'), ...stale]), now, 15 * 60_000);
  assert.deepEqual(after.due.map((r) => r.address), ['OTHER']);
  assert.deepEqual(after.stale, []);
});

test('the same coin woken by the next day\'s post is a new push', () => {
  const now = at('2026-12-06T19:48:00Z');
  const seen = new Set([comebackKey('x:5dec', 'LAURA')]);
  const { due } = comebacksDue([row('x:5dec', 'LAURA', '2026-12-05T15:40:00Z', 16_526), row('x:6dec', 'LAURA', '2026-12-06T19:47:00Z', 29_081)], seen, now, 15 * 60_000);
  assert.deepEqual(due.map((r) => r.itemId), ['x:6dec']);
});
