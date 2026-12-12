/**
 * When the token page's chart and trades come from our own data, and when the market source must
 * answer instead. Against a fake database and a fake chainwatch.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import type { Pool } from '@insidor/market-geckoterminal';

import { CANDLES_SQL, CHART_SQL, HOUR_LOWS_SQL, KEPT_HOURS_SQL, cleanSeries, covers, ownMarket, streamPool, tameWick, WANT_BARS, type HeldTrades } from './own-market.ts';
import type { Db } from './queries.ts';

const MINT = 'Cg9zDsrNUzkm7cUgrXyv5TaKpbH5dpnr4E7pFAZYpump';
const NOW = Date.UTC(2026, 9, 27, 12, 0, 0);
const MIN = 60_000;
const TRADE = { tx: 's1', side: 'buy' as const, tokenAmount: 10, usd: 1, priceUsd: 0.1, at: NOW - 1000, maker: 'w1' };

function fakeDb(chart: Record<string, unknown> | null, candles: Record<string, unknown>[], keptHours: Record<string, unknown>[] = [], hourLows: Record<string, unknown>[] = []): Db & { asked: unknown[][] } {
  const asked: unknown[][] = [];
  return {
    asked,
    query: async (sql: string, params: readonly unknown[] = []) => {
      asked.push([...params]);
      if (sql === CHART_SQL) return chart === null ? [] : [chart];
      if (sql === CANDLES_SQL) return candles;
      if (sql === KEPT_HOURS_SQL) return keptHours;
      if (sql === HOUR_LOWS_SQL) return hourLows;
      throw new Error('unexpected query');
    },
  } as unknown as Db & { asked: unknown[][] };
}

const launchRow = { recorded_from: NOW - 30 * MIN, from_launch: true, pool: 'pump', pool_address: 'curve1', quote_mint: 'So11111111111111111111111111111111111111112', symbol: 'LAURA', name: 'Laura', image_uri: null };
const minutes = [0, 1, 2, 3, 4, 5].map((i) => ({ t: NOW - 30 * MIN + i * MIN, o: 1 + i, h: 2 + i, l: 0.5 + i, c: 1.5 + i }));
const held = (h: HeldTrades) => async () => h;
const noPool = async (): Promise<Pool | null> => null;

test('a recording from launch covers every view; a mid-life one only views it reaches back far enough for', () => {
  assert.equal(covers({ recordedFromMs: NOW - MIN, fromLaunch: true }, '1D', NOW), true);
  assert.equal(covers({ recordedFromMs: NOW - WANT_BARS * MIN, fromLaunch: false }, '1m', NOW), true);
  assert.equal(covers({ recordedFromMs: NOW - WANT_BARS * MIN, fromLaunch: false }, '5m', NOW), false);
});

test('★ a coin we hold from launch is answered from our own rows and chainwatch\'s trades', async () => {
  const db = fakeDb(launchRow, minutes);
  const r = await ownMarket(MINT, '5m', { db, heldTrades: held({ held: true, whole: true, trades: [TRADE] }), pool: noPool, now: () => NOW });
  assert.ok(r !== null);
  assert.deepEqual(r.trades, [TRADE]);
  assert.equal(r.candles.length, 2, 'six minutes, in five-minute candles, aligned to the clock');
  assert.deepEqual(r.candles[0], { t: NOW - 30 * MIN, o: 1, h: 6, l: 0.5, c: 5.5 });
  assert.equal(r.pool?.dex, 'pump-fun', 'named from the stream when the market source has not answered');
  assert.equal(db.asked[1]?.[1], 1, '5m is built from minute rows');
});

test('the hour views read the hourly rows', async () => {
  const db = fakeDb(launchRow, minutes);
  await ownMarket(MINT, '4h', { db, heldTrades: held({ held: true, whole: true, trades: [] }), pool: noPool, now: () => NOW });
  assert.equal(db.asked[1]?.[1], 60);
});

test('the market source\'s pool is used when it answers in time', async () => {
  const pool: Pool = { address: 'P', dex: 'pumpswap', reserveUsd: 5, base: null, quote: null };
  const r = await ownMarket(MINT, '1m', { db: fakeDb(launchRow, minutes), heldTrades: held({ held: true, whole: true, trades: [] }), pool: async () => pool, now: () => NOW });
  assert.equal(r?.pool, pool);
});

test('★ not ours: a coin we never charted, no candles, or chainwatch silent', async () => {
  const deps = { heldTrades: held({ held: true, whole: true, trades: [] }), pool: noPool, now: () => NOW };
  assert.equal(await ownMarket(MINT, '1m', { ...deps, db: fakeDb(null, []) }), null);
  assert.equal(await ownMarket(MINT, '1m', { ...deps, db: fakeDb(launchRow, []) }), null);
  assert.equal(await ownMarket(MINT, '1m', { ...deps, heldTrades: async () => { throw new Error('down'); }, db: fakeDb(launchRow, minutes) }), null);
});

test('★ a coin paired with a token chainwatch does not price (a stock token) is not ours: the market source charts it (364, 2026-11-13)', async () => {
  const msftx = { ...launchRow, pool: 'pump-amm', pool_address: 'pool1', quote_mint: 'XspzcW1PRtgf6Wj92HCiZdjzKCyFekVD8P5Ueh3dRMX' };
  const own = await ownMarket('Mint1', '1h', { db: fakeDb(msftx, [{ t: NOW - 6 * 3_600_000, o: 1, h: 1, l: 1, c: 1 }]), heldTrades: async () => ({ held: true, whole: true, trades: [] }), pool: async () => null, now: () => NOW });
  assert.equal(own, null);
  const usdt = { ...launchRow, quote_mint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB' };
  const ours = await ownMarket('Mint1', '1h', { db: fakeDb(usdt, [{ t: NOW - 6 * 3_600_000, o: 1, h: 1, l: 1, c: 1 }]), heldTrades: async () => ({ held: true, whole: true, trades: [] }), pool: async () => null, now: () => NOW });
  assert.notEqual(ours, null, 'a dollar stablecoin is priced, so ours still answers');
});

test('★ recorded from mid-life for a long view: ours, saying where it starts (2026-10-29)', async () => {
  const r = await ownMarket(MINT, '1h', { db: fakeDb({ ...launchRow, from_launch: false }, minutes), heldTrades: held({ held: true, whole: false, trades: [TRADE] }), pool: noPool, now: () => NOW });
  assert.ok(r !== null);
  assert.ok(r.fromMs !== null);
  assert.equal(r.trades?.length, 1, 'the latest trades we hold');
});

test('a short list from a chainwatch that restarted is not the coin\'s trades: the market source lists them', async () => {
  const r = await ownMarket(MINT, '1m', { db: fakeDb(launchRow, minutes), heldTrades: held({ held: true, whole: false, trades: [TRADE] }), pool: noPool, now: () => NOW });
  assert.ok(r !== null);
  assert.equal(r.trades, null);
  assert.equal(r.candles.length, 6);
});

test('a pool from the stream: its dex by the market source\'s id, the coin\'s own side, liquidity not reported', () => {
  const p = streamPool(MINT, { pool: 'pump-amm', poolAddress: 'Pool1', quoteMint: 'So11111111111111111111111111111111111111112', symbol: 'LAURA', name: 'Laura', imageUrl: 'http://not-https' });
  assert.deepEqual(p, { address: 'Pool1', dex: 'pumpswap', dexName: 'PumpSwap', reserveUsd: null, base: { address: MINT, symbol: 'LAURA', name: 'Laura', imageUrl: null }, quote: { address: 'So11111111111111111111111111111111111111112', symbol: 'SOL', name: 'Wrapped SOL', imageUrl: null } });
  assert.equal(streamPool(MINT, { pool: null, poolAddress: null, quoteMint: null, symbol: null, name: null, imageUrl: null }), null);
});

test("★ a called coin recorded mid-life: the hours kept for it go in front of ours, and reaching its launch the chart is from launch ($Chubby, 0177)", async () => {
  const HOUR = 60 * MIN;
  const ownHours = [0, 1, 2].map((i) => ({ t: NOW - 3 * HOUR + i * HOUR, o: 2, h: 3, l: 1, c: 2 }));
  const minted = NOW - 400 * HOUR + 7 * MIN;
  const launchHour = minted - 7 * MIN;
  /* Minted at :07, its pool's first hour the next one, as $Chubby's (06:53, then 07:00). */
  const kept = [1, 2, 3].map((i) => ({ t: launchHour + i * HOUR, o: 5, h: 200, l: 4, c: 150 }));
  const row = { ...launchRow, from_launch: false, recorded_from: NOW - 3 * HOUR, minted_at: minted };
  const r = await ownMarket(MINT, '1h', { db: fakeDb(row, ownHours, kept), heldTrades: held({ held: true, whole: false, trades: [TRADE] }), pool: noPool, now: () => NOW });
  assert.ok(r !== null);
  assert.equal(r.fromMs, null, 'from launch: no "Chart from" label, no wait on the market source');
  const daily = await ownMarket(MINT, '1D', { db: fakeDb(row, ownHours, kept), heldTrades: held({ held: true, whole: false, trades: [TRADE] }), pool: noPool, now: () => NOW });
  assert.equal(daily?.fromMs, null, 'every hourly and daily view, however long');
  assert.deepEqual(r.candles.map((k) => k.t), [...kept.map((k) => k.t), ...ownHours.map((k) => k.t)]);
  const recent = [{ t: NOW - 10 * HOUR, o: 5, h: 6, l: 4, c: 5 }];
  const short = await ownMarket(MINT, '1h', { db: fakeDb(row, ownHours, recent), heldTrades: held({ held: true, whole: false, trades: [TRADE] }), pool: noPool, now: () => NOW });
  assert.equal(short?.fromMs, NOW - 10 * HOUR, 'kept hours that stop short of the launch say where they start');
  const minuteView = await ownMarket(MINT, '5m', { db: fakeDb(row, minutes, kept), heldTrades: held({ held: true, whole: false, trades: [TRADE] }), pool: noPool, now: () => NOW });
  assert.equal(minuteView?.fromMs, row.recorded_from, 'minute views are not drawn from hours');
});

test("★ a minute that dived to a tenth and came back inside the minute is drawn at its body ($Punch, 2026-12-11)", async () => {
  const rows = [
    { t: NOW - 3 * MIN, o: 0.00287, h: 0.0032, l: 0.000281, c: 0.00279 },
    /* A real crash: it closed at its low and the next minute opened down there, so it stays as it is. */
    { t: NOW - 2 * MIN, o: 0.00279, h: 0.0028, l: 0.0002, c: 0.00021 },
    { t: NOW - MIN, o: 0.00021, h: 0.00025, l: 0.00019, c: 0.0002 },
  ];
  const r = await ownMarket(MINT, '1m', { db: fakeDb(launchRow, rows), heldTrades: held({ held: true, whole: true, trades: [] }), pool: noPool, now: () => NOW });
  assert.equal(r?.candles[0]?.l, 0.00279, 'the misread low is drawn at the lower of its open and close');
  assert.equal(r?.candles[1]?.l, 0.0002, 'a crash that held is a price');
  assert.equal(r?.candles[1]?.c, 0.00021);
  assert.equal(r?.candles[2]?.l, 0.00019);
});

test("★ a minute that closed on a misread and the next opened back at the price is drawn at that open ($Punch 08:05, 2026-12-12)", () => {
  const rows = [
    { t: NOW - 4 * MIN, o: 0.0027, h: 0.00272, l: 0.00269, c: 0.002686 },
    { t: NOW - 3 * MIN, o: 0.002686, h: 0.002706, l: 0.00027961, c: 0.00027961 },
    { t: NOW - 2 * MIN, o: 0.00269, h: 0.0027, l: 0.00268, c: 0.00269 },
    /* One trade, misread: it opened and closed a tenth down, and the price came back. */
    { t: NOW - MIN, o: 0.00027, h: 0.00027, l: 0.00027, c: 0.00027 },
    { t: NOW, o: 0.0027, h: 0.0027, l: 0.0027, c: 0.0027 },
  ];
  const out = cleanSeries(rows);
  assert.deepEqual(out[1], { t: NOW - 3 * MIN, o: 0.002686, h: 0.002706, l: 0.002686, c: 0.00269 });
  assert.deepEqual(out[3], { t: NOW - MIN, o: 0.00269, h: 0.0027, l: 0.00269, c: 0.0027 });
  assert.deepEqual(out[0], rows[0]);
  assert.deepEqual(out[4], rows[4]);
});

test('the newest minute closing low has no next minute to tell it from a crash, so it is drawn as written', () => {
  const rows = [
    { t: NOW - MIN, o: 0.0027, h: 0.0027, l: 0.0027, c: 0.0027 },
    { t: NOW, o: 0.0027, h: 0.0027, l: 0.00027, c: 0.00027 },
  ];
  assert.deepEqual(cleanSeries(rows), rows);
});

test('a real pump from the last close is a price, not a misread open', () => {
  const rows = [
    { t: NOW - MIN, o: 0.001, h: 0.001, l: 0.001, c: 0.001 },
    { t: NOW, o: 0.001, h: 0.003, l: 0.001, c: 0.0029 },
  ];
  assert.deepEqual(cleanSeries(rows), rows);
});

test("★ an hour with a misread low is drawn with its cleaned minutes' low; one with nothing to clean asks nothing", async () => {
  const H = 3_600_000;
  const hours = [
    { t: NOW - 2 * H, o: 0.00295, h: 0.00296, l: 0.000281, c: 0.00283 },
    { t: NOW - H, o: 0.00283, h: 0.0029, l: 0.0027, c: 0.0028 },
  ];
  const db = fakeDb(launchRow, hours, [], [{ t: NOW - 2 * H, l: 0.0025 }]);
  const r = await ownMarket(MINT, '1h', { db, heldTrades: held({ held: true, whole: true, trades: [] }), pool: noPool, now: () => NOW });
  assert.equal(r?.candles[0]?.l, 0.0025, 'how far its minutes really went');
  assert.equal(r?.candles[1]?.l, 0.0027);
  assert.deepEqual(db.asked[2]?.[1], [NOW - 2 * H], 'only the suspect hour is asked for');
  const quiet = fakeDb(launchRow, [hours[1]!]);
  await ownMarket(MINT, '1h', { db: quiet, heldTrades: held({ held: true, whole: true, trades: [] }), pool: noPool, now: () => NOW });
  assert.equal(quiet.asked.length, 2, 'no minute read for a chart with no misread hour');
});

test('an hour older than the kept minutes is drawn as written: there is nothing to clean it from', async () => {
  const H = 3_600_000;
  const old = [{ t: NOW - 8 * 24 * H, o: 0.00295, h: 0.00296, l: 0.000281, c: 0.00283 }];
  const db = fakeDb(launchRow, old);
  const r = await ownMarket(MINT, '1h', { db, heldTrades: held({ held: true, whole: true, trades: [] }), pool: noPool, now: () => NOW });
  assert.equal(r?.candles[0]?.l, 0.000281);
  assert.equal(db.asked.length, 2);
});

test("★ an hour older than the kept minutes with a wick wildly off its body is drawn at that body ($Punch 15 Nov, 2026-12-12)", async () => {
  const H = 3_600_000;
  const old = [
    { t: NOW - 27 * 24 * H, o: 0.000237, h: 1.17, l: 0.000237, c: 0.000248 },
    { t: NOW - 26 * 24 * H, o: 0.000325, h: 0.000325, l: 0.00000421, c: 0.000315 },
    { t: NOW - 25 * 24 * H, o: 0.000315, h: 0.0009, l: 0.0001, c: 0.0003 },
  ];
  const db = fakeDb(launchRow, old);
  const r = await ownMarket(MINT, '1h', { db, heldTrades: held({ held: true, whole: true, trades: [] }), pool: noPool, now: () => NOW });
  assert.equal(r?.candles[0]?.h, 0.000248, 'the $1.17B high is drawn at its close');
  assert.equal(r?.candles[1]?.l, 0.000315, 'a low 75x under the body is drawn at its close');
  assert.deepEqual(r?.candles[2], old[2], 'a real 3x wick is left as written');
});

test('a high under a hundredfold over its body, or a low under twentyfold under it, is a price', () => {
  const k = { t: NOW, o: 0.001, h: 0.099, l: 0.0000501, c: 0.001 };
  assert.equal(tameWick(k), k);
  assert.deepEqual(tameWick({ ...k, h: 0.11, l: 0.0000499 }), { ...k, h: 0.001, l: 0.001 });
});
