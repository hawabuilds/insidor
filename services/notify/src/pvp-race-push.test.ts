import assert from 'node:assert/strict';
import { test } from 'node:test';

import { liveCaps, raceKey, racesDue, raceSubject, type RaceRow } from './pvp-race-push.ts';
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

test('★ the caps said are our own trades now: $CHILLBORN 11 Dec 14:28 said $24.3K at $13.1K; a pass no longer ahead is dropped', () => {

  const moment = { kind: 'passed' as const, capUsd: 24_318, againstCapUsd: 1_612 };
  assert.deepEqual(liveCaps(moment, 13_142, { tradeCapUsd: null, lastTradeCapUsd: 1_610 }), { capUsd: 13_142, againstCapUsd: 1_610 });
  /* Nothing fresh on either side: the moment's own caps, as before. */
  assert.deepEqual(liveCaps(moment, null, { tradeCapUsd: null, lastTradeCapUsd: null }), { capUsd: 24_318, againstCapUsd: 1_612 });
  /* The first coin took it back by the push: not news. A heads-up only says its caps. */
  assert.equal(liveCaps(moment, 20_000, { tradeCapUsd: 22_000, lastTradeCapUsd: null }), null);
  assert.deepEqual(liveCaps({ ...moment, kind: 'heads_up' }, 20_000, { tradeCapUsd: 22_000, lastTradeCapUsd: null }), { capUsd: 20_000, againstCapUsd: 22_000 });
});
