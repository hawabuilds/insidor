/** The last look before a coin push reaches a phone (send-crash.ts), on $Leu of 14 Dec. */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';

import { crashedWhileSending, sendCrash } from './send-crash.ts';

const R = DEFAULT_POLICY.notify.launch.sendCrash;
const P = DEFAULT_POLICY.notify;

test('★ $Leu: told "$14.2K" while its minute closed at $1.5K on 633 sells to 130 buys: the rest of the push is dropped', () => {
  assert.equal(crashedWhileSending(14_182, { capUsd: 1_545, buys: 130, sells: 639 }, R), true);
});

test('★ a halving alone is not a rug: a misread print or a dip on balanced trading is sent', () => {
  assert.equal(crashedWhileSending(14_182, { capUsd: 1_545, buys: 300, sells: 639 }, R), false, 'sells not 3x the buys');
  assert.equal(crashedWhileSending(14_182, { capUsd: 1_545, buys: 5, sells: 12 }, R), false, 'too few sells: one misread trade');
  assert.equal(crashedWhileSending(14_182, { capUsd: 7_200, buys: 130, sells: 639 }, R), false, 'not under half');
  assert.equal(crashedWhileSending(1_200_000, { capUsd: 100_000, buys: 13, sells: 144 }, R), false, 'over $1M: only misread prints did this');
  assert.equal(crashedWhileSending(null, { capUsd: 1_545, buys: 130, sells: 639 }, R), false);
  assert.equal(crashedWhileSending(14_182, null, R), false, 'no candle: sent as before');
});

test('★ the check reads this minute and the last, sums their trades, prices the newest; a failed read sends the push', async () => {
  const now = Date.UTC(2026, 11, 14, 23, 3, 20);
  const asked: unknown[][] = [];
  const db = {
    query: async <T,>(_sql: string, params?: readonly unknown[]): Promise<T[]> => {
      asked.push([...(params ?? [])]);
      return [
        { bucket: new Date(Date.UTC(2026, 11, 14, 23, 2)), c: 1_560.8 / 1e9, buys: 130, sells: 633 },
        { bucket: new Date(Date.UTC(2026, 11, 14, 23, 3)), c: 1_545 / 1e9, buys: 0, sells: 6 },
      ] as T[];
    },
  };
  const check = sendCrash(db, P, () => now);
  assert.equal(await check('77Hfv3', 14_182), true);
  assert.equal(asked[0]?.[1], new Date(Date.UTC(2026, 11, 14, 23, 2)).toISOString());
  assert.equal(await check('77Hfv3', 14_182), true);
  assert.equal(asked.length, 1, 'kept for keepMs: one read for the phones of one pass');
  const broken = sendCrash({ query: async () => { throw new Error('timeout'); } }, P, () => now);
  assert.equal(await broken('77Hfv3', 14_182), false);
});
