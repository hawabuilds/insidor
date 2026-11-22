/** The coin gate: a launchpad coin, launched after we had the post; anything unknown is a no. */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { coinGate, coinGateFacts, LAUNCHPAD_VENUE, scamCoins } from './coin-gate.ts';
import { withoutScamCoin } from './blowing-up.ts';
import { onLaunchpad } from './launch.ts';

const HAD = 1_792_500_000_000;
const ok = { venueId: LAUNCHPAD_VENUE, origin: 'live_stream', launchedMs: HAD + 60_000, hadPostMs: HAD };

test('★ a launchpad coin launched after we had the post passes', () => {
  assert.equal(coinGate(ok), null);
  assert.equal(coinGate({ ...ok, origin: 'backfill', launchedMs: HAD }), null, 'the same instant counts as after');
});

test('★ a coin older than our post ("$ANATOLY launched 7d before @mert\'s post") is refused', () => {
  assert.equal(coinGate({ ...ok, launchedMs: HAD - 7 * 86_400_000 }), 'launched_before_the_post');
});

test('★ an unknown launch ("$Warhound has the name of…") or an unknown sighting is refused, never let through', () => {
  assert.equal(coinGate({ ...ok, launchedMs: null }), 'launch_unknown');
  assert.equal(coinGate({ ...ok, hadPostMs: null }), 'launch_unknown');
});

test('★ a coin with no launchpad row, another venue, or a row that is not a seen launch is refused', () => {
  assert.equal(coinGate({ ...ok, venueId: null, origin: null }), 'not_launchpad');
  assert.equal(coinGate({ ...ok, venueId: 'solana:meteora' }), 'not_launchpad');
  assert.equal(coinGate({ ...ok, origin: 'paired_token' }), 'not_launchpad');
  assert.equal(coinGate({ ...ok, origin: 'fixture' }), 'not_launchpad');
});

/* ── A scam coin is never announced (the owner, 2026-11-18; public.scam_coin, store 0178) ── */

const GOOD = { venueId: LAUNCHPAD_VENUE, origin: 'live_stream', launchedMs: 2_000, hadPostMs: 1_000 };

test('★ a scam coin fails the gate first, whatever its launch; the launch push\'s launchpad check refuses it too', () => {
  assert.equal(coinGate(GOOD), null);
  assert.equal(coinGate({ ...GOOD, scam: true }), 'scam');
  assert.equal(coinGate({ ...GOOD, scam: false }), null);
  assert.equal(onLaunchpad({ ...GOOD, launchedMs: 500 }), true, 'rule 2 keeps the timing, not this check');
  assert.equal(onLaunchpad({ ...GOOD, scam: true }), false);
});

test('★ the gate reads the marks with the rest of its facts; a failed read fails the pass, never "none marked"', async () => {
  const asked: string[] = [];
  const db = {
    query: async (sql: string) => {
      asked.push(sql);
      if (sql.includes('public.scam_coin')) return [{ address: 'BAD' }];
      if (sql.includes('public.asset')) return [{ address: 'BAD', venue_id: LAUNCHPAD_VENUE, origin: 'live_stream', minted_at: new Date(2_000) }, { address: 'OK', venue_id: LAUNCHPAD_VENUE, origin: 'live_stream', minted_at: new Date(2_000) }];
      return [{ item_id: 'x:1', at: new Date(1_000) }];
    },
  } as never;
  const facts = await coinGateFacts(db, [{ itemId: 'x:1', address: 'BAD' }, { itemId: 'x:1', address: 'OK' }]);
  assert.equal(coinGate(facts.get('x:1|BAD')!), 'scam');
  assert.equal(coinGate(facts.get('x:1|OK')!), null);
  const down = { query: async () => { throw new Error('permission denied for view scam_coin'); } } as never;
  await assert.rejects(scamCoins(down, ['A']));
  assert.equal((await scamCoins(down, [])).size, 0, 'no addresses: no read');
});

test('★ a post blowing up is still news, but never names its scam coin', () => {
  const facts = { what: 'post', author: '@a', symbol: 'GTA6', address: 'BAD', mcUsd: 1_000 };
  assert.deepEqual(withoutScamCoin(facts, new Set(['BAD'])), { what: 'post', author: '@a' });
  assert.equal(withoutScamCoin(facts, new Set(['OTHER'])), facts);
});
