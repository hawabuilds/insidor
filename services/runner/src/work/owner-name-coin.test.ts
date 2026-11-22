/**
 * The owner's coin for a name: which names reach it, how many of a narrative's posts must carry it, and that it
 * beats whatever the rule judged.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import type { OneCoinOutcome } from '@insidor/core';
import type { CandidateRow } from '@insidor/store';

import { ownerCoinFor, ownerCoinOf, ownerRow, withOwnerCoin } from './owner-name-coin.ts';

const GTA = 'BsbsB3WLq7vbY5En3MBCAsTrcwaCxNKY2Mp5pGuLpump';
const row = (itemId: string, address: string): CandidateRow => ({ itemId, address, path: 'launch', evidence: { ties: ['name_guess'] }, launchedAtMs: 0, foundAtMs: 0 });

test('every way a post names GTA reaches the owner\'s coin; a name that only starts with it does not', () => {
  for (const n of ['GTA', 'GTA6', 'GTA 6', 'GTA VI', '$GTAVI', 'gta v', 'Grand Theft Auto VI', 'grand theft auto']) assert.equal(ownerCoinFor([n]), GTA, n);
  for (const n of ['GTAX', 'Gtaco', 'Vice City', 'Rockstar']) assert.equal(ownerCoinFor([n]), null, n);
  assert.equal(ownerCoinFor([]), null);
});

test('a narrative takes the owner\'s coin when at least half its posts carry it', () => {
  assert.equal(ownerCoinOf([row('a', 'X'), ownerRow('a', GTA, 0)]), GTA, 'a post of one');
  assert.equal(ownerCoinOf([ownerRow('a', GTA, 0), row('b', 'X')]), GTA, 'one of two');
  assert.equal(ownerCoinOf([ownerRow('a', GTA, 0), row('b', 'X'), row('c', 'X')]), null, 'one of three');
  assert.equal(ownerCoinOf([]), null);
});

test('★ the owner\'s coin beats the rule\'s pick and keeps its time; without it the rule stands', () => {
  const rule = (): OneCoinOutcome => ({ kind: 'picked', address: 'BOT', sinceMs: 5, confirmed: true, handedOverFrom: null, underShareSinceMs: null, basis: 'trades', standings: [] });
  const judge = withOwnerCoin(rule, 100);
  const o = judge([row('a', 'BOT'), ownerRow('a', GTA, 0)], undefined);
  assert.equal(o.kind === 'picked' && o.address, GTA);
  assert.equal(o.kind === 'picked' && o.sinceMs, 100);
  const kept = judge([ownerRow('a', GTA, 0)], { subjectId: 'a', address: GTA, outcome: 'picked', decidedAtMs: 40, evidence: {} });
  assert.equal(kept.kind === 'picked' && kept.sinceMs, 40);
  assert.equal(judge([row('a', 'BOT')], undefined).kind === 'picked' && (judge([row('a', 'BOT')], undefined) as { address: string }).address, 'BOT');
});
