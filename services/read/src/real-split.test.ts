/** The holders and the hour's volume split by what they are (real-split.ts). */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { splitHolders, splitVolume } from './real-split.ts';

test('★ holders: dust under $1 first, then five or more with one whole amount, the rest real', () => {
  const owners = new Map<string, number>([
    ['dust1', 10], ['dust2', 50],
    ...Array.from({ length: 6 }, (_, i) => [`split${i}`, 301_080.4] as [string, number]),
    ['whale', 5_000_000], ['fish', 200_000],
  ]);
  /* $0.00001 a token: 10 and 50 tokens are under $1; 301,080 tokens are $3. */
  assert.deepEqual(splitHolders(owners, 0.00001), { total: 10, dust: 2, equalSplit: 6, real: 2 });
});

test('no price, no split: dust cannot be told without one', () => {
  assert.equal(splitHolders(new Map([['a', 1]]), null), null);
});

test('volume: chainwatch\'s answer split, the rest real; a coin it does not hold is null', () => {
  assert.deepEqual(splitVolume({ held: true, since: 1, totalUsd: 100, roundTripUsd: 20, repeatUsd: 10, trades: 9 }), { since: 1, total: 100, roundTrip: 20, repeat: 10, real: 70 });
  assert.equal(splitVolume({ held: false }), null);
});
