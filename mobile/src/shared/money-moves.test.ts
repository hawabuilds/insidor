/**
 * SOL this phone moved is shown at once on both wallets, asked fresh, and dropped the moment a read shows it: never counted twice.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { freshWanted, noteMove, pendingDelta, reportBalance, resetMoves } from './money-moves.ts';

test('★ a move shows on both wallets at once and is dropped from each as soon as its read shows it', () => {
  resetMoves();
  reportBalance('MAIN', 3_000_000);
  reportBalance('POT', 401_000_000);
  noteMove('POT', 'MAIN', 400_000_000);
  assert.equal(pendingDelta('POT'), -400_000_000);
  assert.equal(pendingDelta('MAIN'), 400_000_000);
  assert.equal(freshWanted('POT'), true);
  reportBalance('MAIN', 3_000_000);
  assert.equal(pendingDelta('MAIN'), 400_000_000, 'a read from before the move (the kept answer) keeps it shown');
  reportBalance('MAIN', 403_000_000);
  assert.equal(pendingDelta('MAIN'), 0, 'the read shows the move: dropped, never added twice');
  assert.equal(pendingDelta('POT'), -400_000_000, 'the other wallet keeps its own until its read shows it');
  reportBalance('POT', 1_000_000);
  assert.equal(pendingDelta('POT'), 0);
});

test('a move nobody confirmed is dropped after a minute, and fresh reads stop being asked after 40 s', () => {
  resetMoves();
  noteMove('A', 'B', 5);
  const later = Date.now() + 61_000;
  assert.equal(pendingDelta('A', later), 0);
  assert.equal(freshWanted('A', Date.now() + 41_000), false);
});
