/**
 * The Info tab's holders (coin-holders.ts): names from the chain's own facts, the bundle and the rest
 * as shares of the supply, an unwatched launch block said as such, a silent chain never a list of
 * nobody, and one chain read a coin a minute.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { coinHolders, forgetKeptHolders, holderKind, holdersWire } from './coin-holders.ts';

const PUMPSWAP = 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA';
const SYSTEM = '11111111111111111111111111111111';
const MINT = '38M2z4UCfZEkUHFzD48vhKQhFhNyRGto8pZbLjNipump';

test('a holder is named only by what the chain shows: a pool by its program, the creator, a launch-block buyer', () => {
  const bundle = new Set(['b1']);
  assert.deepEqual(holderKind({ owner: 'poolPda', ownerProgram: PUMPSWAP }, 'dev1', bundle), { kind: 'pool', name: 'PumpSwap pool' });
  assert.deepEqual(holderKind({ owner: '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1', ownerProgram: null }, 'dev1', bundle), { kind: 'pool', name: 'Raydium pool' });
  assert.deepEqual(holderKind({ owner: 'dev1', ownerProgram: SYSTEM }, 'dev1', bundle), { kind: 'dev', name: 'Dev' });
  assert.deepEqual(holderKind({ owner: 'b1', ownerProgram: SYSTEM }, 'dev1', bundle), { kind: 'bundle', name: 'Bundle' });
  assert.deepEqual(holderKind({ owner: 'someone', ownerProgram: SYSTEM }, 'dev1', bundle), { kind: null, name: null });
});

test('★ the bundle against the rest: what it bought, what it holds now, and organic as what no pool, bundle or dev holds', () => {
  const w = holdersWire({
    supply: 1_000,
    top: [
      { owner: 'poolPda', ownerProgram: PUMPSWAP, tokens: 400 },
      { owner: 'b1', ownerProgram: SYSTEM, tokens: 100 },
      { owner: 'whale', ownerProgram: SYSTEM, tokens: 80 },
      { owner: 'dev1', ownerProgram: SYSTEM, tokens: 20 },
    ],
    creator: 'dev1',
    devBought: 40,
    bundle: { wallets: ['b1', 'b2'], tokens: 300 },
    snipers: null,
    first: null,
    held: new Map([['b1', 100], ['b2', 50], ['dev1', 20]]),
    sol: new Map(),
  });
  assert.deepEqual(w.bundle, { v: { wallets: 2, bought: { v: 0.3 }, holds: { v: 0.15 } } });
  assert.deepEqual(w.dev, { v: 0.02 });
  assert.deepEqual(w.pools, { v: 0.4 });
  assert.deepEqual(w.organic, { v: 430 / 600 }, 'of the 600 outside the pool: 600 - 150 bundle - 20 dev');
  assert.deepEqual(w.top10, { v: 0.2 }, 'the pool is not a holder for the top-ten share');
  assert.deepEqual(w.top.map((t) => t.name), ['PumpSwap pool', 'Bundle', null, 'Dev']);
});

test('★ a launch block we did not watch is said so, never a bundle of 0; an empty block is no bundle', () => {
  const base = { supply: 1_000, top: [{ owner: 'whale', ownerProgram: SYSTEM, tokens: 80 }], creator: 'dev1', devBought: null, snipers: null, first: null, held: new Map<string, number | null>([['dev1', 0]]), sol: new Map() };
  const unwatched = holdersWire({ ...base, bundle: null });
  assert.deepEqual(unwatched.bundle, { v: null, why: 'not_recorded' });
  assert.deepEqual(unwatched.organic, { v: null, why: 'not_recorded' });
  const empty = holdersWire({ ...base, bundle: { wallets: [], tokens: 0 } });
  assert.deepEqual(empty.bundle, { v: { wallets: 0, bought: { v: 0 }, holds: { v: 0 } } });
  /* One bundle wallet unread: the bundle's holding is unknown, not a smaller number. */
  const unread = holdersWire({ ...base, bundle: { wallets: ['b1'], tokens: 10 }, held: new Map([['dev1', 0], ['b1', null]]) });
  assert.deepEqual((unread.bundle.v as { holds: unknown }).holds, { v: null, why: 'unreadable' });
});

test('the route: one chain read a coin a minute, unavailable when the chain is silent, 404 for no coin', async () => {
  forgetKeptHolders();
  let reads = 0;
  let now = 1_000_000;
  const deps = {
    db: { query: async (sql: string) => (sql.includes('coin_launch_bundle') ? [{ block_buyers: ['b1'], bundle_tokens: 10 }] : [{ creator: 'dev1' }]) } as never,
    log: { info: () => undefined } as never,
    now: () => now,
    read: async (_mint: string, wallets: readonly string[]) => {
      reads += 1;
      assert.deepEqual([...wallets].sort(), ['b1', 'dev1'], 'the bundle and the creator are asked for');
      return { supply: 1_000, top: [{ account: 'a', owner: 'b1', ownerProgram: SYSTEM, tokens: 5 }], held: new Map([['b1', 5], ['dev1', 0]]), sol: new Map(), decimals: 6 };
    },
  };
  const first = await coinHolders(`solana:${MINT}`, deps);
  assert.equal(first.status, 200);
  assert.equal(JSON.parse(first.body).kind, 'read');
  await coinHolders(`solana:${MINT}`, deps);
  assert.equal(reads, 1, 'kept a minute');
  now += 61_000;
  await coinHolders(`solana:${MINT}`, deps);
  assert.equal(reads, 2);
  forgetKeptHolders();
  const silent = await coinHolders(`solana:${MINT}`, { ...deps, read: async () => { throw new Error('rpc 429'); } });
  assert.equal(silent.status, 503);
  assert.equal((await coinHolders('solana:not-a-coin', deps)).status, 404);
});

test('the creator falls back to the launch\'s opening buyer when the coin has none recorded (0195)', async () => {
  forgetKeptHolders();
  let asked: readonly string[] = [];
  const deps = {
    db: { query: async (sql: string) => (sql.includes('coin_launch_bundle') ? [{ block_buyers: [], bundle_tokens: 0, dev: 'opener1' }] : [{ creator: null }]) } as never,
    log: { info: () => undefined } as never,
    read: async (_mint: string, wallets: readonly string[]) => {
      asked = wallets;
      return { supply: 1_000, top: [{ account: 'a', owner: 'opener1', ownerProgram: SYSTEM, tokens: 50 }], held: new Map([['opener1', 50]]), sol: new Map(), decimals: 6 };
    },
  };
  const body = JSON.parse((await coinHolders(`solana:${MINT}`, deps)).body);
  assert.deepEqual(asked, ['opener1']);
  assert.deepEqual(body.dev, { v: 0.05 });
  assert.equal(body.top[0].name, 'Dev');
});

test('★ snipers, the dev\'s detail and the first buyers: bought against held, SOL, and the dev\'s sold share', () => {
  const w = holdersWire({
    supply: 1_000,
    top: [{ owner: 'poolPda', ownerProgram: PUMPSWAP, tokens: 500 }, { owner: 's1', ownerProgram: SYSTEM, tokens: 30 }],
    creator: 'dev1',
    devBought: 100,
    bundle: { wallets: ['b1'], tokens: 200 },
    snipers: { wallets: ['s1'], tokens: 50 },
    first: [{ wallet: 'dev1', tokens: 100 }, { wallet: 'b1', tokens: 200 }, { wallet: 's1', tokens: 50 }],
    held: new Map([['dev1', 25], ['b1', 0], ['s1', 30]]),
    sol: new Map([['dev1', 116.1], ['b1', 10.7], ['s1', null]]),
  });
  assert.deepEqual(w.snipers, { v: { wallets: 1, bought: { v: 0.05 }, holds: { v: 0.03 } } });
  assert.deepEqual(w.devInfo, { v: { wallet: 'dev1', bought: { v: 0.1 }, holds: { v: 0.025 }, sold: { v: 0.75 }, sol: { v: 116.1 } } });
  const first = (w.first as { v: { bought: unknown; holds: unknown; buyers: { kind: string | null; sol: unknown }[] } }).v;
  assert.deepEqual(first.bought, { v: 0.35 });
  assert.deepEqual(first.holds, { v: 0.055 });
  assert.deepEqual(first.buyers.map((b) => b.kind), ['dev', 'bundle', 'sniper']);
  assert.deepEqual(first.buyers[2]?.sol, { v: null, why: 'unreadable' });
  assert.deepEqual(w.top[1]?.name, 'Sniper');
  assert.deepEqual(w.organic, { v: 445 / 500 }, 'of the 500 outside the pool: 500 - 0 bundle - 30 snipers - 25 dev');
});

test('★ the holder count from the chain, the holders and the hour split, each unknown said with its reason', async () => {
  forgetKeptHolders();
  const deps = {
    db: { query: async (sql: string) => (sql.includes('coin_launch_bundle') ? [] : [{ creator: null }]) } as never,
    log: { info: () => undefined } as never,
    read: async () => ({ supply: 1_000_000, top: [], held: new Map(), sol: new Map(), decimals: 6 }),
    list: async () => ({ owners: new Map([['a', 10], ['b', 500_000], ['c', 500_000.2], ['d', 500_000], ['e', 500_000], ['f', 500_000], ['g', 9_000]]), truncated: false }),
    price: async () => 0.001,
    volume: async () => ({ held: true, since: 5, totalUsd: 1_000, roundTripUsd: 150, repeatUsd: 50, trades: 40 }),
  };
  const body = JSON.parse((await coinHolders(`solana:${MINT}`, deps)).body);
  assert.deepEqual(body.holderCount, { v: 7, atLeast: false });
  assert.deepEqual(body.realHolders, { v: { total: 7, dust: 1, equalSplit: 5, real: 1 } });
  assert.deepEqual(body.volume1h, { v: { since: 5, total: 1_000, roundTrip: 150, repeat: 50, real: 800 } });
  forgetKeptHolders();
  const big = JSON.parse((await coinHolders(`solana:${MINT}`, { ...deps, list: async () => ({ owners: new Map([['a', 1]]), truncated: true }), volume: async () => ({ held: false }) })).body);
  assert.deepEqual(big.holderCount, { v: 1, atLeast: true });
  assert.deepEqual(big.realHolders, { v: null, why: 'too_many' });
  assert.deepEqual(big.volume1h, { v: null, why: 'not_watched' });
});
