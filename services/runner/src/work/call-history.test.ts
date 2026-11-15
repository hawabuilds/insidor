/**
 * The calls' price history step (call-history.ts): which side of a pool is the coin, which hours are
 * kept, and what a read writes — hours and a 'read' row, a 'no_pool' row, or a 'failed' row that is
 * never mistaken for a coin with no history. Against a fake market and database.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import type { FullCandle, Pool } from '@insidor/market-geckoterminal';

import { COPY_OUR_MINUTES_SQL, DUE_SQL, MINUTES_BACK_MS, MINUTES_DUE_SQL, UPSERT_HOURS_SQL, UPSERT_MINUTES_READ_SQL, UPSERT_MINUTES_SQL, UPSERT_READ_SQL, cleanHours, readCallHistory, readMinutes, readOne, tickerIn } from './call-history.ts';

const MINT = 'Coin1111111111111111111111111111111111pump';
const SOL = 'So11111111111111111111111111111111111111112';
const pool = (base: string, symbol: string | null): Pool => ({
  address: 'Pool1',
  dex: 'pumpswap',
  reserveUsd: 1,
  base: { address: base, symbol, name: null, imageUrl: null },
  quote: { address: base === MINT ? SOL : MINT, symbol: base === MINT ? 'SOL' : '$FTR', name: null, imageUrl: null },
});
const hour = (t: number, h: number, over: Partial<FullCandle> = {}): FullCandle => ({ t, o: 1, h, l: 1, c: 1, v: 100, ...over });
const silent = { info: () => undefined, warn: () => undefined };
const noMinutes = async () => ({ pool: null, candles: [] as FullCandle[] });
const HOUR = 3_600_000;

function fakeDb(due: readonly Record<string, unknown>[] = [], owed: readonly Record<string, unknown>[] = []) {
  const calls: { sql: string; params: readonly unknown[] }[] = [];
  return {
    calls,
    db: {
      async query(sql: string, params: readonly unknown[] = []) {
        calls.push({ sql, params });
        return sql === DUE_SQL ? due : sql === MINUTES_DUE_SQL ? owed : [];
      },
    },
  };
}

test("the coin's ticker is whichever side of the pool is the coin, without its dollar sign", () => {
  assert.equal(tickerIn(pool(MINT, 'FTR'), MINT), 'FTR');
  assert.equal(tickerIn(pool(SOL, 'SOL'), MINT), 'FTR');
  assert.equal(tickerIn(pool(MINT, '  '), MINT), null);
  assert.equal(tickerIn(null, MINT), null);
});

test('an hour with a missing or impossible price is not kept', () => {
  const kept = cleanHours([hour(1, 2), hour(2, 0.5), { ...hour(3, 2), c: 0 }, hour(4, Number.POSITIVE_INFINITY)]);
  assert.deepEqual(kept.map((k) => k.t), [1]);
});

test('a read writes its hours, then a read row with the pool and ticker', async () => {
  const { db, calls } = fakeDb();
  const r = await readOne({ db, log: silent, now: () => 1_000, market: { minutes: noMinutes, hourly: async () => ({ pool: pool(MINT, 'FTR'), candles: [hour(3_600_000, 2), hour(7_200_000, 3)] }) } }, MINT);
  assert.equal(r, 'read');
  assert.equal(calls[0]?.sql, UPSERT_HOURS_SQL);
  assert.deepEqual(calls[0]?.params.slice(0, 3), [MINT, [3_600_000, 7_200_000], [1, 1]]);
  assert.equal(calls[1]?.sql, UPSERT_READ_SQL);
  assert.deepEqual(calls[1]?.params, [MINT, 1_000, 'read', 'Pool1', 'FTR']);
});

test('no pool is written as no_pool, a refusal as failed — never as a coin with no history', async () => {
  const none = fakeDb();
  assert.equal(await readOne({ db: none.db, log: silent, now: () => 1, market: { minutes: noMinutes, hourly: async () => ({ pool: null, candles: [] }) } }, MINT), 'no_pool');
  assert.deepEqual(none.calls.map((c) => c.params[2]), ['no_pool']);
  const refused = fakeDb();
  assert.equal(await readOne({ db: refused.db, log: silent, now: () => 1, market: { minutes: noMinutes, hourly: async () => { throw new Error('429'); } } }, MINT), 'failed');
  assert.deepEqual(refused.calls.map((c) => c.sql), [UPSERT_READ_SQL]);
  assert.equal(refused.calls[0]?.params[2], 'failed');
  const empty = fakeDb();
  assert.equal(await readOne({ db: empty.db, log: silent, now: () => 1, market: { minutes: noMinutes, hourly: async () => ({ pool: pool(MINT, 'X'), candles: [] }) } }, MINT), 'failed');
});

test('a pass reads the calls owed, at most perPass, and asks for failed reads again only after the retry wait', async () => {
  const { db, calls } = fakeDb([{ address: MINT }, { address: 'Other1pump' }]);
  const asked: string[] = [];
  const tally = await readCallHistory({ db, log: silent, now: () => 5, perPass: 2, market: { minutes: noMinutes, hourly: async (m) => { asked.push(m); return { pool: pool(m, 'A'), candles: [hour(1, 2)] }; } } });
  assert.deepEqual(asked, [MINT, 'Other1pump']);
  assert.deepEqual(tally, { read: 2, failed: 0, noPool: 0, minutes: 0 });
  assert.equal(calls[0]?.params[6], 2, 'the limit');
  assert.equal(calls[0]?.params[1], 3_600_000, 'failed reads wait an hour by default');
  const now = fakeDb([]);
  await readCallHistory({ db: now.db, log: silent, now: () => 5, retryMs: 0, market: { minutes: noMinutes, hourly: async () => ({ pool: null, candles: [] }) } });
  assert.equal(now.calls[0]?.params[1], 0, 'the backfill retries at once');
});

test("★ a call's minutes: ours copied when we charted it from the call, else its pool's, kept to the window (0174)", async () => {
  const hourMs = 100 * HOUR;
  const ours = fakeDb();
  assert.equal(await readMinutes({ db: ours.db, log: silent, now: () => 7, market: { hourly: noMinutes, minutes: async () => { throw new Error('not asked'); } } }, MINT, hourMs, true, null), 'ours');
  assert.deepEqual(ours.calls.map((c) => c.sql), [COPY_OUR_MINUTES_SQL, UPSERT_MINUTES_READ_SQL]);
  assert.deepEqual(ours.calls[0]?.params, [MINT, hourMs - MINUTES_BACK_MS, hourMs + HOUR]);

  const theirs = fakeDb();
  const asked: unknown[] = [];
  const r = await readMinutes({
    db: theirs.db, log: silent, now: () => 7,
    market: { hourly: noMinutes, minutes: async (m, before, o) => { asked.push([m, before, o?.poolAddress]); return { pool: 'Pool1', candles: [hour(hourMs - MINUTES_BACK_MS - 60_000, 2), hour(hourMs + 60_000, 2), hour(hourMs + HOUR, 2)] }; } },
  }, MINT, hourMs, false, 'Pool1');
  assert.equal(r, 'read');
  assert.deepEqual(asked, [[MINT, hourMs + HOUR, 'Pool1']], "one request, ending with the call's hour, on the pool its hourly read found");
  assert.equal(theirs.calls[0]?.sql, UPSERT_MINUTES_SQL);
  assert.deepEqual(theirs.calls[0]?.params[1], [hourMs + 60_000], 'only the minutes inside the window are kept');
  assert.deepEqual(theirs.calls[1]?.params, [MINT, hourMs, 7, 'read']);

  const refused = fakeDb();
  assert.equal(await readMinutes({ db: refused.db, log: silent, now: () => 7, market: { hourly: noMinutes, minutes: async () => { throw new Error('429'); } } }, MINT, hourMs, false, null), 'failed');
  assert.deepEqual(refused.calls.map((c) => c.params[3]), ['failed']);
});

test('a pass reads the minutes owed after the hours', async () => {
  const { db, calls } = fakeDb([], [{ address: MINT, hour: 360_000_000, ours: true, pool: null }]);
  const tally = await readCallHistory({ db, log: silent, now: () => 5, market: { hourly: noMinutes, minutes: noMinutes } });
  assert.equal(tally.minutes, 1);
  assert.deepEqual(calls.map((c) => c.sql), [DUE_SQL, MINUTES_DUE_SQL, COPY_OUR_MINUTES_SQL, UPSERT_MINUTES_READ_SQL]);
});
