import assert from 'node:assert/strict';
import { test } from 'node:test';

import { raceKey, racesDue, raceSubject, type RaceRow } from './pvp-race-push.ts';
import { alertText } from './text.ts';

const at = (iso: string): number => Date.parse(iso);
const row = (address: string, kind: RaceRow['kind'], when: string, itemId = 'x:thanos'): RaceRow => ({ itemId, address, kind, against: 'OURS', atMs: at(when), capUsd: 30_000, againstCapUsd: 5_000, symbol: address, againstSymbol: 'OURS', excerpt: null, author: '@someone' });

test('★ each moment is told once, oldest first (a heads-up before its pass); one too old is spent untold', () => {
  const now = at('2026-12-06T12:10:00Z');
  const rows = [row('THANOS', 'passed', '2026-12-06T12:06:00Z'), row('THANOS', 'heads_up', '2026-12-06T12:02:00Z'), row('OLD', 'passed', '2026-12-06T11:00:00Z')];
  const { due, stale } = racesDue(rows, new Set(), now, 15 * 60_000);
  assert.deepEqual(due.map((r) => r.kind), ['heads_up', 'passed']);
  assert.deepEqual(stale, [raceKey('x:thanos', 'OLD', 'passed')]);
  const after = racesDue(rows, new Set([raceKey('x:thanos', 'THANOS', 'heads_up'), ...stale]), now, 15 * 60_000);
  assert.deepEqual(after.due.map((r) => r.kind), ['passed']);
});

test('the subject carries the post, the kind and the coin, so a post\'s second rival is its own alert', () => {
  assert.equal(raceSubject('x:1', 'A', 'passed'), 'x:1|#pvp|A');
  assert.equal(raceSubject('x:1', 'A', 'heads_up'), 'x:1|#pvpup|A');
  assert.notEqual(raceSubject('x:1', 'A', 'passed'), raceSubject('x:1', 'B', 'passed'));
});

test('★ the heads-up in plain words: who, which two coins, both caps of the minute', () => {
  const t = alertText('coin_launched', { pvpHeadsUp: true, symbol: 'NEW', mcUsd: 30_000, firstSymbol: 'OLD', firstMcUsd: 45_000, author: '@cb_doge', excerpt: 'x' });
  assert.match(t.title, /PvP on @cb_doge's post: \$NEW is catching up with \$OLD/);
  assert.match(t.body, /\$NEW \$30K, \$OLD \$45K/);
});
