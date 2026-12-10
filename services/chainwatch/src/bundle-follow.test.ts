/**
 * The bundle follow (bundle-follow.ts, 0221): which launches are followed, what a bundle wallet's trade adds
 * to which minute, and when the row is handed over. The $SHIBAGETTI case (10 Dec) is the first test: a
 * bundle selling small amounts into buyers must show up minute by minute, before any dump.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';

import { BundleFollows } from './bundle-follow.ts';

const T0 = 1_800_000_000_000;
const P = DEFAULT_POLICY.launchSignals;
const SUPPLY = P.supplyTokens;
const MIN = 60_000;
const buy = (maker: string, atMs: number, tokens: number, coin = 'C') => ({ coin, side: 'buy' as const, maker, sol: 0.5, tokens, atMs });
const sell = (maker: string, atMs: number, tokens: number, sol: number | null = 1, coin = 'C') => ({ coin, side: 'sell' as const, maker, sol, tokens, atMs });

test('★ $SHIBAGETTI: a bundle selling into buyers is counted minute by minute, the creator and strangers left out', () => {
  const f = new BundleFollows();
  f.launched('C', T0, T0);
  f.trade(buy('dev', T0, 7_000_000));
  f.trade(buy('b1', T0 + 100, 400_000_000));
  f.trade(buy('b2', T0 + 200, 270_000_000));
  f.trade(buy('late', T0 + P.blockWindowMs + 1, 50_000_000));
  f.trade(sell('b1', T0 + 30_000, 10_000_000, 1.2));
  f.trade(sell('b2', T0 + 50_000, 5_000_000, 0.8));
  f.trade(sell('b1', T0 + 3 * MIN + 5_000, 20_000_000, 2));
  f.trade(buy('b2', T0 + 3 * MIN + 9_000, 1_000_000));
  f.trade(sell('dev', T0 + 3 * MIN, 7_000_000));
  f.trade(sell('late', T0 + 3 * MIN, 50_000_000));
  f.trade(sell('b1', T0 + 4 * MIN, 1_000, null));
  assert.equal(f.take(T0 + P.bundleFollow.windowMs - 1).length, 0, 'the window is still open');
  const rows = f.take(T0 + P.bundleFollow.windowMs);
  assert.equal(rows.length, 1);
  const r = rows[0]!;
  assert.equal(r.wallets, 2);
  assert.equal(r.bundleTokens, 670_000_000, 'the creator\'s opening buy is never the bundle\'s');
  assert.deepEqual(r.minutes, [0, 3, 4]);
  assert.deepEqual(r.soldTokens, [15_000_000, 20_000_000, 1_000]);
  assert.deepEqual(r.soldSol, [2, 2, 0], 'a sell in another token adds tokens, no SOL');
  assert.deepEqual(r.boughtTokens, [0, 1_000_000, 0]);
  assert.deepEqual(r.sells, [2, 1, 1]);
  assert.deepEqual(r.sellers, [2, 1, 1]);
  assert.equal(f.size(), 0, 'handed over and let go');
});

test('a launch under the share is let go when its block is over; a block nobody traded past, by the wall clock', () => {
  const f = new BundleFollows();
  f.launched('S', T0, T0);
  f.trade(buy('dev', T0, 1_000, 'S'));
  f.trade(buy('b1', T0 + 100, P.bundleFollow.minShare * SUPPLY - 1, 'S'));
  f.trade(sell('b1', T0 + 10_000, 5, 1, 'S'));
  assert.equal(f.size(), 0, 'under the share: not followed');

  f.launched('Q', T0, T0);
  f.trade(buy('dev', T0, 1_000, 'Q'));
  f.trade(buy('b1', T0 + 100, 0.5 * SUPPLY, 'Q'));
  f.launched('N', T0, T0);
  f.trade(buy('dev', T0, 1_000, 'N'));
  f.take(T0 + P.blockWindowMs + MIN + 1);
  assert.equal(f.size(), 1, 'the quiet bundled launch is followed, the unbundled one let go');
  const rows = f.take(T0 + P.bundleFollow.windowMs);
  assert.equal(rows[0]?.address, 'Q');
  assert.deepEqual(rows[0]?.minutes, [], 'a bundle that never traded is a row too: it held');
});

test('trades past the window are not counted, and a launch seen twice is followed once', () => {
  const f = new BundleFollows();
  f.launched('C', T0, T0);
  f.launched('C', T0 + 5, T0 + 5);
  f.trade(buy('dev', T0, 1_000));
  f.trade(buy('b1', T0 + 100, 0.3 * SUPPLY));
  f.trade(sell('b1', T0 + P.bundleFollow.windowMs + 1, 9));
  f.trade(sell('b1', T0 + MIN, 7));
  const rows = f.take(T0 + P.bundleFollow.windowMs);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0]?.soldTokens, [7]);
});

test('a launch whose first trade is not a buy has no creator: every block buyer is the bundle', () => {
  const f = new BundleFollows();
  f.launched('C', T0, T0);
  f.trade(sell('x', T0, 1));
  f.trade(buy('b1', T0 + 100, 0.2 * SUPPLY));
  f.trade(sell('b1', T0 + MIN, 3));
  const r = f.take(T0 + P.bundleFollow.windowMs)[0];
  assert.equal(r?.bundleTokens, 0.2 * SUPPLY);
  assert.deepEqual(r?.minutes, [1]);
});
