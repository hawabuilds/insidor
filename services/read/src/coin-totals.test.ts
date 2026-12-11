import assert from 'node:assert/strict';
import { test } from 'node:test';

import { roundsOf, totalWire } from './coin-totals.ts';

const t = (at: number, side: 'buy' | 'sell', amount: number, sol: number, mint = 'TWO') => ({ signature: `s${at}`, at, mint, side, amount, sol });

test('★ $TWO: sold a round for profit, bought back — the total is the sold profit plus the held gain', () => {
  const rounds = roundsOf([t(3, 'buy', 500, 10.44), t(1, 'buy', 1000, 0.275), t(2, 'sell', 1000, 10.34)]);
  const two = rounds.get('TWO');
  assert.ok(two !== undefined);
  assert.ok(Math.abs(two.realizedSol - 10.065) < 1e-9);
  assert.ok(Math.abs(two.spentSol - 10.715) < 1e-9);
  const total = totalWire(two, { kind: 'known', sol: 0.5, costSol: 10.44, partial: false }, 200);
  assert.ok(total !== null);
  assert.ok(Math.abs(total.sol - 10.565) < 1e-9);
  assert.equal(total.costSol, two.spentSol);
  assert.ok(total.usd.v !== null && Math.abs(total.usd.v - 2113) < 1e-6);
});

test('no sell yet: nothing beside the holding gain', () => {
  assert.equal(totalWire(roundsOf([t(1, 'buy', 10, 1)]).get('TWO'), { kind: 'known', sol: 1, costSol: 1, partial: false }, 200), null);
});

test('an unknown held gain gives no total rather than half of one', () => {
  const rounds = roundsOf([t(1, 'buy', 10, 1), t(2, 'sell', 5, 2), t(3, 'buy', 10, 1)]);
  assert.equal(totalWire(rounds.get('TWO'), { kind: 'none', why: 'no_buy_history' }, 200), null);
});

test('a sell larger than the recorded buys is measured on what is covered and marked partial', () => {
  const rounds = roundsOf([t(1, 'buy', 10, 1), t(2, 'sell', 20, 4)]);
  const r = rounds.get('TWO');
  assert.ok(r !== undefined && r.partial);
  assert.ok(Math.abs(r.realizedSol - 1) < 1e-9);
});
