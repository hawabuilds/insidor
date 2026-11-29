/** A wallet read with a just-made move added: SOL, total SOL and dollars at the read's own rate; nothing invented. */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { withMove } from './with-move.ts';

const read = (sol: number, usd: number | null, totalSol: number | null) =>
  ({ kind: 'read', address: 'A', range: '24h', solBalance: { known: true, amount: sol }, totalUsd: usd === null ? { known: false, pending: 'not_read_yet' } : { known: true, amount: usd }, totalSol: totalSol === null ? { known: false, pending: 'not_read_yet' } : { known: true, amount: totalSol }, holdings: [], notShown: 0, created: { unclaimedFeesSol: { known: true, amount: 0 }, coins: [] } }) as never;

test('★ a withdrawal of 0.4 SOL into a wallet raises its SOL and its dollars at once, at the read\'s own rate', () => {
  const p = withMove(read(0.0035, 0.84, 0.0035), 400_000_000) as any;
  assert.equal(p.solBalance.amount.toFixed(4), '0.4035');
  assert.equal(p.totalUsd.amount.toFixed(2), '96.84', '$240 a SOL, from 0.84 / 0.0035');
});

test('nothing invented: no dollars stay unknown, nothing goes below zero, nothing pending returns the read itself', () => {
  const r = read(0.1, null, 0.1);
  assert.equal((withMove(r, 50_000_000) as any).totalUsd.known, false);
  assert.equal((withMove(read(0.1, 24, 0.1), -500_000_000) as any).solBalance.amount, 0);
  assert.equal(withMove(r, 0), r);
});
