/**
 * The running coins strip (running-coins.ts): which coins are on it, in what order, and what the
 * route answers. Against a fake query function; no database.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_POLICY } from '@insidor/contracts';

import { SILENT } from './log.ts';
import { NOTE_TAPE_SHOWN_SQL, RUNNING_COINS_SQL, createRunningCoins, runningCoins } from './running-coins.ts';
import type { Row } from './queries.ts';
import { handle } from './routes.ts';

const NOW = 1_800_000_000_000;
const MIN = 60_000;

const RULE = DEFAULT_POLICY.runningCoins;
/** An hour comfortably over both floors, unless a test says otherwise. */
const BUSY = { volume: RULE.minVolume1hUsd * 5, trades: RULE.minTrades1h * 5 };

type Over = { at?: number; venue?: string; origin?: string | null; tradable?: boolean; ticker?: string; volume?: number | null; trades?: number | null };

function row(address: string, cap: number | null, pct: number | null, over: Over = {}): Row {
  const volume = over.volume === undefined ? BUSY.volume : over.volume;
  const trades = over.trades === undefined ? BUSY.trades : over.trades;
  return {
    coin: {
      coinId: `solana:${address}`,
      address,
      ticker: over.ticker ?? address.toUpperCase(),
      imageUrl: null,
      tradable: over.tradable ?? true,
      marketCapUsd: cap === null ? { v: null, why: 'no_market' } : { v: cap },
      priceChange24h: pct === null ? { v: null, why: 'no_market' } : { v: pct },
      volume1hUsd: volume === null ? { v: null, why: 'not_read_yet' } : { v: volume },
      trades1h: trades === null ? { v: null, why: 'not_read_yet' } : { v: trades },
    },
    at_ms: String(over.at ?? NOW - MIN),
    venue_id: over.venue ?? 'solana:pumpfun',
    origin: over.origin === undefined ? 'live_stream' : over.origin,
  };
}

test('ordered by the last hour\'s dollars traded, not by the day\'s move or the cap', () => {
  const { coins } = runningCoins([
    row('yesterday', 2_000_000, 5_000, { volume: 1_500 }),
    row('busy', 30_000, -20, { volume: 90_000 }),
    row('big', 10_000_000, 30, { volume: 40_000 }),
  ], NOW);
  assert.deepEqual(coins.map((c) => c.address), ['busy', 'big', 'yesterday']);
  assert.deepEqual(coins[0], { coinId: 'solana:busy', address: 'busy', ticker: 'BUSY', imageUrl: null, marketCapUsd: 30_000, change24hPct: -20, volume1hUsd: 90_000, trades1h: BUSY.trades });
});

test('★ a coin that stopped trading is left out, however far it ran in the day', () => {
  const { coins } = runningCoins([
    row('dead', 40_000, 1_129, { volume: 0, trades: 0 }),
    row('thin', 40_000, 600, { volume: RULE.minVolume1hUsd - 1 }),
    row('few', 40_000, 600, { volume: 50_000, trades: RULE.minTrades1h - 1 }),
    row('edge', 40_000, 10, { volume: RULE.minVolume1hUsd, trades: RULE.minTrades1h }),
  ], NOW);
  assert.deepEqual(coins.map((c) => c.address), ['edge']);
});

test('★ an hour the card did not carry is not a quiet hour, and not a busy one: the coin is left out', () => {
  const { coins } = runningCoins([row('unread', 40_000, 10, { volume: null, trades: null }), row('half', 40_000, 10, { trades: null }), row('ok', 40_000, 10)], NOW);
  assert.deepEqual(coins.map((c) => c.address), ['ok']);
});

test('the fresher frame\'s hour decides, even when an older frame\'s was busier', () => {
  const { coins } = runningCoins([row('a', 29_000, 10, { at: NOW - 3 * MIN, volume: 80_000 }), row('a', 29_000, 10, { at: NOW - MIN, volume: 0, trades: 0 })], NOW);
  assert.deepEqual(coins, []);
});

test('a coin with no price, no move, or not tradable is left out, never shown as 0', () => {
  const { coins } = runningCoins([row('nocap', null, 10), row('nomove', 25_000, null), row('zero', 0, 10), row('locked', 29_000, 10, { tradable: false }), row('ok', 29_000, 10)], NOW);
  assert.deepEqual(coins.map((c) => c.address), ['ok']);
});

test('only launchpad coins seen launching', () => {
  const { coins } = runningCoins([row('pool', 29_000, 10, { venue: 'solana:raydium' }), row('guess', 29_000, 10, { origin: 'seed' }), row('none', 29_000, 10, { origin: null }), row('ok', 29_000, 10, { origin: 'backfill' })], NOW);
  assert.deepEqual(coins.map((c) => c.address), ['ok']);
});

test('a price from a stalled frame is left out', () => {
  const fresh = DEFAULT_POLICY.runningCoins.freshMs;
  const { coins } = runningCoins([row('old', 29_000, 10, { at: NOW - fresh - 1 }), row('edge', 29_000, 10, { at: NOW - fresh })], NOW);
  assert.deepEqual(coins.map((c) => c.address), ['edge']);
});

test('one coin once, with the fresher frame\'s numbers', () => {
  const { coins } = runningCoins([row('a', 29_000, 10, { at: NOW - 3 * MIN }), row('a', 32_000, 20, { at: NOW - MIN }), row('a', 21_000, 1, { at: NOW - 2 * MIN })], NOW);
  assert.equal(coins.length, 1);
  assert.equal(coins[0]?.marketCapUsd, 32_000);
});

test('at most maxCoins', () => {
  const rows = Array.from({ length: 30 }, (_, i) => row(`c${String(i).padStart(2, '0')}`, 30_000, 10, { volume: BUSY.volume + i }));
  const { coins } = runningCoins(rows, NOW);
  assert.equal(coins.length, DEFAULT_POLICY.runningCoins.maxCoins);
  assert.equal(coins[0]?.address, 'c29');
});

test('the route answers the list, read once per keepMs', async () => {
  let reads = 0;
  let t = NOW;
  const noted: unknown[] = [];
  const db = {
    async query(sql: string, params?: readonly unknown[]): Promise<readonly Row[]> {
      if (sql === NOTE_TAPE_SHOWN_SQL) {
        noted.push(params);
        return [];
      }
      if (sql !== RUNNING_COINS_SQL) throw new Error('unexpected statement');
      reads += 1;
      return [row('a', 29_000, 10)];
    },
  };
  const runningCoins = createRunningCoins(() => t);
  const deps = { db, log: SILENT, runningCoins };
  const first = await handle('GET', '/running/coins', deps);
  assert.equal(first.status, 200);
  assert.deepEqual(JSON.parse(first.body).coins.map((c: { address: string }) => c.address), ['a']);
  await handle('GET', '/running/coins', deps);
  assert.equal(reads, 1);
  t += DEFAULT_POLICY.runningCoins.keepMs;
  await handle('GET', '/running/coins', deps);
  assert.equal(reads, 2);
  assert.deepEqual(noted, [[['a'], [29_000]], [['a'], [29_000]]], 'each fresh strip notes its coins and the caps it showed, for the chart\'s bubble (0174)');
});

test('★ a strip whose moments cannot be noted still answers (0174)', async () => {
  const db = {
    async query(sql: string): Promise<readonly Row[]> {
      if (sql === NOTE_TAPE_SHOWN_SQL) throw new Error('permission denied');
      return [row('a', 29_000, 10)];
    },
  };
  const list = await createRunningCoins(() => NOW)(db);
  assert.deepEqual(list.coins.map((c) => c.address), ['a']);
});

test('an empty strip is an empty list', async () => {
  const db = { async query(): Promise<readonly Row[]> { return []; } };
  const reply = await handle('GET', '/running/coins', { db, log: SILENT });
  assert.deepEqual(JSON.parse(reply.body), { coins: [] });
});

test('★ a coin under the cap floor is not on the tape, however busy its hour (the owner, 2026-10-26)', () => {
  const floor = DEFAULT_POLICY.runningCoins.minCapUsd;
  const { coins } = runningCoins([row('copy', floor - 1, 10, { volume: BUSY.volume * 10 }), row('runner', floor, 10)], NOW);
  assert.deepEqual(coins.map((c) => c.address), ['runner']);
});

test('★ viral-post coins trending over the day: ordered by the day\'s dollars, a quiet day left out (the owner, 2026-10-26)', () => {
  const dayRow = (address: string, cap: number, day: number | null): Row => {
    const r = row(address, cap, 10);
    return { ...r, coin: { ...(r['coin'] as Record<string, unknown>), volume24hUsd: day === null ? { v: null } : { v: day } } };
  };
  const floor = DEFAULT_POLICY.runningCoins.minVolume24hUsd;
  const { coins } = runningCoins([dayRow('small-day', 50_000, floor * 2), dayRow('big-day', 40_000, floor * 50), dayRow('quiet', 900_000, floor - 1)], NOW);
  assert.deepEqual(coins.map((c) => c.address), ['big-day', 'small-day']);
});

test('a viral-post coin that halved over the day is left off the tape, however busy', () => {
  const dumped = row('dumped', 50_000, -60);
  const r = { ...dumped, coin: { ...(dumped['coin'] as Record<string, unknown>), volume24hUsd: { v: 5_000_000 } } };
  assert.deepEqual(runningCoins([r], NOW).coins, []);
});

test('a coin over the cap ceiling is not on the tape (the owner, 2026-10-26: $50M)', () => {
  const ceiling = DEFAULT_POLICY.runningCoins.maxCapUsd;
  const big = row('big', ceiling + 1, 10);
  const ok = row('ok', ceiling, 10);
  assert.deepEqual(runningCoins([big, ok], NOW).coins.map((c) => c.address), ['ok']);
});

test('★ requests that arrive while the strip is being read wait for that read, not a second one (2026-12-09)', async () => {
  let reads = 0;
  let notes = 0;
  let release: (rows: readonly Row[]) => void = () => undefined;
  const db = {
    query(sql: string): Promise<readonly Row[]> {
      if (sql === NOTE_TAPE_SHOWN_SQL) {
        notes += 1;
        return Promise.resolve([]);
      }
      reads += 1;
      return new Promise((resolve) => (release = resolve));
    },
  };
  const read = createRunningCoins(() => NOW);
  const waiting = [read(db), read(db), read(db)];
  assert.equal(reads, 1, 'three requests at once are one read');
  release([row('a', 29_000, 10)]);
  const lists = await Promise.all(waiting);
  for (const l of lists) assert.deepEqual(l.coins.map((c) => c.address), ['a']);
  assert.equal(notes, 1, 'one list, noted once');
  await read(db);
  assert.equal(reads, 1, 'the kept list answers after the read lands');
});

test('★ a failed read fails its waiters and keeps nothing: the next request reads again', async () => {
  let reads = 0;
  const db = {
    async query(sql: string): Promise<readonly Row[]> {
      if (sql === NOTE_TAPE_SHOWN_SQL) return [];
      reads += 1;
      if (reads === 1) throw new Error('canceling statement due to statement timeout');
      return [row('a', 29_000, 10)];
    },
  };
  const read = createRunningCoins(() => NOW);
  const failed = await Promise.allSettled([read(db), read(db)]);
  assert.deepEqual(failed.map((f) => f.status), ['rejected', 'rejected']);
  assert.equal(reads, 1);
  assert.deepEqual((await read(db)).coins.map((c) => c.address), ['a']);
  assert.equal(reads, 2);
});
