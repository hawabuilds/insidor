/**
 * A wallet's answer is kept for `keepMs`, and `fresh` reads it again inside that window: after SOL moved in or out of
 * a wallet the phone asks for it, so the kept answer from before the move is not shown again (the owner, 2026-11-28).
 * The chain reader is a stand-in that counts its reads; nothing else of the wallet read matters here.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_POLICY } from '@insidor/contracts';

import { createWallet } from './wallet.ts';

const ADDRESS = 'CSYt9sY1nDqH5ag83U9YhmnT3XUvdu9rpNnFo9B9btKe';

function setup() {
  let reads = 0;
  let lamports = 400_000_000n;
  const w = createWallet({
    db: { query: async () => [] } as never,
    log: { info: () => undefined, error: () => undefined } as never,
    policy: DEFAULT_POLICY.wallet,
    reader: {
      balances: async () => {
        reads += 1;
        return { lamports, tokens: [] } as never;
      },
    },
    quotes: { quotes: async () => new Map() },
    images: null,
    creatorFees: null,
    now: () => 1_700_000_000_000,
  });
  return { w, reads: () => reads, move: (l: bigint) => (lamports = l) };
}

test('★ a kept answer is served inside keepMs, and `fresh` reads the chain again and keeps the new answer', async () => {
  const s = setup();
  const first = JSON.parse((await s.w.wallet(ADDRESS, '24h', 'c1')).body);
  s.move(5_000_000n);
  const kept = JSON.parse((await s.w.wallet(ADDRESS, '24h', 'c1')).body);
  assert.equal(s.reads(), 1, 'inside keepMs: the kept answer');
  assert.deepEqual(kept, first);
  const fresh = JSON.parse((await s.w.wallet(ADDRESS, '24h', 'c1', true)).body);
  assert.equal(s.reads(), 2, 'fresh: read again');
  assert.notDeepEqual(fresh.solBalance, first.solBalance, 'the balance after the move');
  const after = JSON.parse((await s.w.wallet(ADDRESS, '24h', 'c2')).body);
  assert.equal(s.reads(), 2, 'the fresh answer is the one kept for the next caller');
  assert.deepEqual(after.solBalance, fresh.solBalance);
});
