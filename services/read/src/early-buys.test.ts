/**
 * A launch's first buyers (early-buys.ts): $JIMMY's real first buys from the launch archive (23 Nov,
 * 21:06). The curve replay must give the launch block the share chainwatch recorded live (27.18%), and
 * the groups must be the ones the terminal it is measured against shows: its creator, a bundle in the
 * block, no sniper (nobody bought between the block and 4.4 s), the creator first of
 * the first twenty.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createEarlyBuys, earlyFacts, withTokens } from './early-buys.ts';

const CREATOR = 'MQBqWQWNfv5SWqXbUmKw6zyyvj3XQcHXNvmkcps13z5';
const JIMMY = [
  { w: CREATOR, sol: 3.0375, ms: 0 },
  { w: 'Cx44fWySyhQhtY2FJ5L1X2ZZDdFXrGgU9x4m8SrogY9g', sol: 1.72125, ms: 0 },
  { w: '8Us88r2MJ5dVJp4m2arWVpsmCMrCXGMAFrvRsYeghpBK', sol: 2.12625, ms: 0 },
  { w: '3TTnxJ8raPQGjVEL4bfQ7jMLxWUHG7YNaTznx44zg9dL', sol: 1.4175, ms: 1 },
  { w: 'AqMoKz922NEWTfqHankMJBYK6iKqe6CqLasVf85hfRsW', sol: 2, ms: 43 },
  { w: 'DRbBUDgGCU6GhqrUEM9B1wQs1nBGAd1bsQjadz61Vk17', sol: 0.0001, ms: 218 },
  { w: '2Ra2ZZ1YaqCyopNuSaBhi4fa61S9zo6gms8ZrTFTjNfT', sol: 1.554443186, ms: 5348 },
  { w: 'HVDyeC7kC3iCqf5TEncLk5b2rKcqfXtBBhSqnLmQeXZC', sol: 2.252925801, ms: 5349 },
];

test('★ the curve replay gives $JIMMY\'s launch block the share recorded live (27.18%), to a tenth of a point', () => {
  const buys = withTokens(JIMMY, 'pump');
  const block = buys.filter((b) => b.ms <= 400).reduce((s, b) => s + (b.tokens ?? 0), 0);
  assert.ok(Math.abs(block / 1e9 - 0.27176) < 0.001, `replayed ${block / 1e9}`);
});

test('tokens as recorded are kept; another pool with none recorded is unknown, never replayed', () => {
  assert.deepEqual(withTokens([{ w: 'a', sol: 1, ms: 0, tok: 5 }], 'pump').map((b) => b.tokens), [5]);
  assert.deepEqual(withTokens([{ w: 'a', sol: 1, ms: 0 }], 'bonk').map((b) => b.tokens), [null]);
});

test('★ $JIMMY\'s groups: the creator, a five-wallet bundle in the block, no sniper, the creator first of the first buyers', () => {
  const f = earlyFacts({ creator: CREATOR, pool: 'pump', buys: withTokens(JIMMY, 'pump') });
  assert.equal(f.dev?.wallet, CREATOR);
  assert.equal(f.bundle.wallets.length, 5);
  assert.ok(!f.bundle.wallets.includes(CREATOR));
  assert.deepEqual(f.snipers.wallets, [], 'the next buy came 5.3 s after the launch');
  assert.equal(f.first[0]?.wallet, CREATOR);
  assert.equal(f.first.length, 8);
});

test('a buy after the block within 4.4 s is a sniper; a bundle wallet buying again is not', () => {
  const f = earlyFacts({ creator: 'dev', pool: 'pump', buys: withTokens([{ w: 'dev', sol: 1, ms: 0 }, { w: 'b', sol: 1, ms: 100 }, { w: 'b', sol: 1, ms: 600 }, { w: 's', sol: 1, ms: 700 }, { w: 's2', sol: 1, ms: 4_300 }, { w: 'late', sol: 1, ms: 4_500 }], 'pump') });
  assert.deepEqual(f.bundle.wallets, ['b']);
  assert.deepEqual(f.snipers.wallets, ['s', 's2'], 'the first second alone counted none of the snipers on SOLACE or MANDY');
});

test('chainwatch first, then the archive hour of the launch; neither holding it is null', async () => {
  const asked: string[] = [];
  const early = createEarlyBuys({
    chainwatchUrl: 'http://chainwatch.internal',
    archive: null,
    fetch: (async (url: string | URL) => {
      asked.push(String(url));
      return new Response(JSON.stringify(String(url).includes('HELD') ? { held: true, pool: 'pump', creator: 'dev', minuteBuys: [{ w: 'dev', sol: 1, ms: 0, tok: 10 }] } : { held: false }));
    }) as typeof fetch,
  });
  const held = await early('HELD1111111111111111111111111111111', null);
  assert.equal(held?.buys[0]?.tokens, 10);
  assert.equal(await early('GONE1111111111111111111111111111111', Date.now()), null, 'no archive configured: not recorded');
  assert.ok(asked[0]?.startsWith('http://chainwatch.internal/launch?coin='));
});
