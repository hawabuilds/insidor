/**
 * Insidor's calls (calls.ts): a call's start is the market cap we told people, how its peak and
 * multiple are read, how the list is ranked and counted, and what the route answers. Against fake
 * rows; no database.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { SILENT } from './log.ts';
import { CALLS_SQL, CALL_PRICES_SQL, KEPT_BOARD_SQL, SAVE_BOARD_SQL, board, callsFrom, createCalls, due, keptFrom, measure, settledAfter, type Call, type CallRow } from './calls.ts';
import type { Row } from './queries.ts';
import { SCAM_AMONG_SQL } from './scam-coins.ts';
import { handle } from './routes.ts';

const NOW = 1_800_000_000_000;
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

function call(over: Partial<Call> = {}): Call {
  const notifiedAt = over.notifiedAt ?? NOW - DAY;
  return { address: 'Coin1pump', ticker: 'COIN', imageUrl: null, notifiedAt, moved: false, foundAt: notifiedAt - 40 * MIN, notifiedCapUsd: 10_000, mintedAt: notifiedAt - 3 * MIN, ...over };
}

function row(c: Call, multiple: number | null): CallRow {
  const m = multiple === null ? { v: null, why: 'not_recorded' } : { v: multiple };
  return { ...c, startUsd: { v: 10_000 }, peakUsd: multiple === null ? m : { v: 10_000 * multiple }, multiple: m };
}

/** A price row with the coin's own pool history only (prices per coin; supply 1e9 → $1 a coin is $1B). */
const hist = (over: Row = {}): Row => ({ supply: 1e9, hist_after_peak: 0.0025, hist_after_traded: 900_000, hist_hour_high: 0.000012, hist_hour_close: 0.000011, charted: false, ...over });

test('a call starts at the market cap we told people, and runs to the peak in its own pool since', () => {
  const r = measure(call({ notifiedCapUsd: 12_500 }), hist());
  assert.deepEqual(r.startUsd, { v: 12_500 });
  assert.deepEqual(r.peakUsd, { v: 2_500_000 });
  assert.deepEqual(r.multiple, { v: 200 });
});

test("the peak is the higher of the pool's history and our own candles", () => {
  /* $Kim: our candles began after the run; the pool's history has it. */
  const kim = measure(call({ notifiedCapUsd: 571_000 }), hist({ hist_after_peak: 0.0156, hist_after_traded: 9e6, hist_hour_high: 0.0006, own_after_peak: 0.000588, charted: true }));
  assert.equal(Math.round(kim.multiple.v ?? 0), 27);
  const ours = measure(call(), hist({ hist_after_peak: 0.00004, own_after_peak: 0.0001, own_after_traded: 100_000, charted: true }));
  assert.deepEqual(ours.peakUsd, { v: 100_000 });
  const notOurs = measure(call(), hist({ hist_after_peak: 0.00004, own_after_peak: 0.0001, charted: false }));
  assert.deepEqual(notOurs.peakUsd, { v: 40_000 }, 'our candles count only when they cover the call');
});

test("a told cap far above its hour on the chart is not a price the coin traded at: the hour's high starts it", () => {
  /* $CHUNGUS: the card read $42K in an hour its pool traded no higher than $15K, and closed near $2K. */
  const chungus = measure(call({ notifiedCapUsd: 42_074 }), hist({ hist_after_peak: 0.000128, hist_after_traded: 2e6, hist_hour_high: 0.000015, hist_hour_close: 0.000002 }));
  assert.deepEqual(chungus.startUsd, { v: 15_000 }, 'the high, the most anyone could have paid — never the dumped close');
  assert.equal(Math.round(chungus.multiple.v ?? 0), 9);
  const fair = measure(call({ notifiedCapUsd: 70_000 }), hist({ hist_hour_high: 0.00004 }));
  assert.deepEqual(fair.startUsd, { v: 70_000 }, 'within twice the hour high, the told cap stands');
});

test('an old call moved to its For You moment is priced by the first reading after it', () => {
  /* $FTR: on For You a minute after launch at $12.5K; its first alert five hours later at $465K. */
  const ftr = measure(call({ moved: true, notifiedCapUsd: null }), hist({ start_reading: 12_505, hist_after_peak: 0.0065, hist_after_traded: 30e6, hist_hour_high: 0.00006 }));
  assert.deepEqual(ftr.startUsd, { v: 12_505 });
  assert.equal(Math.round(ftr.multiple.v ?? 0), 520);
  const noReading = measure(call({ moved: true, notifiedCapUsd: null }), hist({ start_reading: null }));
  assert.deepEqual(noReading.startUsd, { v: 12_000 }, "no reading: the hour's high");
});

test('no told cap and no chart for its hour is a dash with its reason, never a guess', () => {
  const r = measure(call({ notifiedCapUsd: null }), hist({ hist_hour_high: null, hist_hour_close: null }));
  assert.deepEqual(r.startUsd, { v: null, why: 'not_recorded' });
  assert.deepEqual(r.multiple, { v: null, why: 'not_recorded' });
  assert.deepEqual(measure(call(), undefined).multiple, { v: null, why: 'not_recorded' });
});

test("the coin's own supply makes a price a market cap; a coin off the launchpad without one is not recorded", () => {
  const own = measure(call(), hist({ supply: 2e9, hist_after_peak: 0.0001, hist_after_traded: 100_000 }));
  assert.deepEqual(own.peakUsd, { v: 200_000 });
  const off = measure(call({ address: 'Elsewhere111' }), hist({ supply: null, hist_after_peak: 0.0001 }));
  assert.deepEqual(off.multiple, { v: null, why: 'not_recorded' });
});

test('readings answer only for a coin no history covers', () => {
  const covered = measure(call(), hist({ hist_after_peak: 0.00002, hist_after_traded: 1e6, peak_reading: 13_800_000, reading_traded_usd: 9e9 }));
  assert.deepEqual(covered.peakUsd, { v: 20_000 });
  const uncovered = measure(call(), { supply: null, charted: false, hist_after_peak: null, peak_reading: 100_000, reading_traded_usd: 30_000 });
  assert.deepEqual(uncovered.multiple, { v: 10 });
});

test('a peak with little money behind it is thin trading, never a run', () => {
  /* $mihao: a $150M top on about $1M traded. */
  const scam = measure(call(), hist({ hist_after_peak: 0.15, hist_after_traded: 990_000 }));
  assert.deepEqual(scam.multiple, { v: null, why: 'thin_trading' });
  assert.deepEqual(scam.peakUsd, { v: null, why: 'thin_trading' });
  assert.deepEqual(scam.startUsd, { v: 10_000 });
  assert.deepEqual(measure(call(), hist({ hist_after_peak: 0.001, hist_after_traded: null })).multiple, { v: null, why: 'thin_trading' });
  assert.deepEqual(measure(call(), hist({ hist_after_peak: 0.001, hist_after_traded: 150_000 })).multiple, { v: 100 });
});

test('the peak is never under the start: the start was a price the coin traded at', () => {
  assert.deepEqual(measure(call(), hist({ hist_after_peak: 0.000002, hist_after_traded: 10, hist_hour_close: 0.000003 })).multiple, { v: 1 });
});

test('the spike guard is in the price query: an hour or a minute counts at its high only when it traded enough of it', () => {
  assert.match(CALL_PRICES_SQL, /\$4::double precision \* sup\.supply as share/);
  assert.equal(CALL_PRICES_SQL.match(/when k\.volume_usd >= g\.share \* k\.h then k\.h else k\.c end/g)?.length, 4);
});

/** $Jesus (4 Dec): told at 06:17 at $160K on the chart; a misread trade drew a $7.0M high at 10:09; its real top was ~$1.49M. */
const jesus = (over: Row = {}): Row => ({ supply: 1e9, charted: true, minute_bars: 43, minute_start: 0.00015984, minute_peak: 0.000356, minute_traded: 1_000_000, own_after_peak: 0.0014874, own_bare_peak: null, own_after_traded: 9_000_000, ...over });

test("★ our hour's high is only as high as its minutes back: a lone misread trade is not a peak ($Jesus)", () => {
  assert.match(CALL_PRICES_SQL, /when k\.h <= \$6::double precision \* k\.l then k\.h\s+when \(select v\.volume_usd from public\.coin_candle v\s+where v\.address = \$1 and v\.minutes = 1 and v\.bucket = k\.bucket\) >= g\.share \* k\.h then k\.h\s+else least\(k\.o, k\.c\) end/);
  assert.match(CALL_PRICES_SQL, /coalesce\(m\.h, k\.h\) as h/, 'an hour without its minutes keeps its own high');
  const r = measure(call({ notifiedCapUsd: 103_943 }), jesus());
  assert.deepEqual(r.startUsd, { v: 159_840 });
  assert.equal(Math.round(r.peakUsd.v ?? 0), 1_487_400);
  assert.equal(Math.round((r.multiple.v ?? 0) * 10) / 10, 9.3);
});

test('★ a peak checked by its minutes stays checked once the minutes are gone (settled)', () => {
  /* A week on, the 10:00 hour has lost its minutes and is back to its raw $7.0M high. */
  const later = jesus({ own_after_peak: 0.0004, own_bare_peak: 0.0070298 });
  assert.equal(Math.round(measure(call(), later).peakUsd.v ?? 0), 7_029_800, 'never checked: the raw hour stands, as before');
  assert.equal(Math.round(measure(call(), later, 1_487_400).peakUsd.v ?? 0), 1_487_400);
  const higher = jesus({ own_after_peak: 0.003, own_bare_peak: 0.0070298 });
  assert.equal(Math.round(measure(call(), higher, 1_487_400).peakUsd.v ?? 0), 3_000_000, 'a later run on hours we still hold counts');

  const checked = measure(call(), jesus());
  assert.equal(settledAfter(jesus(), checked, undefined), checked.peakUsd.v, 'every hour had its minutes: settled');
  assert.equal(settledAfter(later, measure(call(), later), undefined), undefined, 'a raw hour in it: not settled');
  assert.equal(settledAfter(later, measure(call(), later, 1_487_400), 1_487_400), 1_487_400, 'built on a settled read: still settled');
  const thin = { ...checked, peakUsd: { v: null, why: 'thin_trading' }, multiple: { v: null, why: 'thin_trading' } } as const;
  assert.equal(settledAfter(jesus(), thin, 1_487_400), 1_487_400, 'a read with no peak keeps the last settled one');
});

test('★ the settled peak is kept on the saved board and used when the minutes are gone', async () => {
  let t = NOW;
  let prices: Row = jesus();
  const listed = () => [{ address: 'Coin1pump', notified: NOW - DAY, notified_cap: 103_943, minted: NOW - DAY - MIN, ticker: 'J', image_url: null }];
  let saved: unknown = null;
  const db = {
    async query(sql: string, params?: readonly unknown[]): Promise<readonly Row[]> {
      if (sql === KEPT_BOARD_SQL) return saved === null ? [] : [{ rows: saved }];
      if (sql === SAVE_BOARD_SQL) {
        saved = JSON.parse(String(params?.[0]));
        return [];
      }
      return sql === CALLS_SQL ? listed() : [prices];
    },
  };
  await createCalls({ db, log: SILENT, now: () => t, origins: ['live_stream'] }).passNow();
  assert.equal(Math.round(keptFrom(saved)[0]?.settledPeak ?? 0), 1_487_400);
  /* A restart a week later, the hour's minutes gone. */
  t = NOW + 7 * DAY;
  prices = jesus({ own_after_peak: 0.0004, own_bare_peak: 0.0070298 });
  const calls = createCalls({ db, log: SILENT, now: () => t, origins: ['live_stream'] });
  calls.read('all');
  await new Promise((r) => setTimeout(r, 0));
  await calls.passNow();
  const b = calls.read('all');
  assert.equal(b.state, 'ready');
  if (b.state === 'ready') assert.equal(Math.round(b.rows[0]?.peakUsd.v ?? 0), 1_487_400);
});

test("★ the call's own hour counts only from the call on: its high can come before the call ($Kim, 0174)", () => {
  /* $Kim: ran to $65K and was dumped to $1.9K at 14:46; our alert went out at 14:47 at $1,887. */
  const kim = { supply: 1e9, hist_hour_high: 0.0000653, hist_hour_close: 0.00000175, hist_hour_traded: 117_000, hist_after_peak: 0.00000174, hist_after_traded: 30, charted: false };
  const noMinutes = measure(call({ notifiedCapUsd: 1_887 }), kim);
  assert.deepEqual(noMinutes.multiple, { v: 1 }, "without minutes the hour counts at its close, never its high");
  const withMinutes = measure(call({ notifiedCapUsd: 1_887 }), { ...kim, minute_bars: 13, minute_start: 0.00000333, minute_peak: 0.00000332, minute_traded: 90 });
  assert.deepEqual(withMinutes.startUsd, { v: 3_330 }, "the start is the chart's price in the call's minute, not the alert's figure");
  assert.deepEqual(withMinutes.multiple, { v: 1 });
});

test('★ the minute vetting reads only what the chart index holds: the dollars are looked up for a wide minute alone', () => {
  const ownMin = /own_min as materialized \(([\s\S]*?)\n\),/.exec(CALL_PRICES_SQL)?.[1] ?? '';
  assert.notEqual(ownMin, '', 'own_min is computed once, not once per hour of the join');
  assert.doesNotMatch(ownMin.replace(/\(select v\.volume_usd[\s\S]*?\)/, ''), /volume_usd|trades|k\.buys|k\.sells/, 'any other candle column sends the scan back to the table');
  assert.match(ownMin, /k\.bucket >= date_trunc\('hour', to_timestamp\(\$2::double precision \/ 1000\)\)/, 'the call hour bounds the index scan');
});

test("the start is the call's own minute or the next, never a later one ($FTR: its pool's minutes begin eight minutes after the call)", () => {
  assert.match(CALL_PRICES_SQL, /k\.bucket <= s\.mn \+ interval '1 minute' order by k\.bucket limit 1\) as minute_start/);
});

test('★ a run inside the call hour after the call counts from its minutes ($Maxxing, 0174)', () => {
  /* On the Tape at 14:26 at $19.4K; its pool ran to $339K by 14:56. */
  const r = measure(call({ notifiedCapUsd: 19_443 }), { supply: 1e9, hist_hour_high: 0.000339, hist_hour_close: 0.000203, hist_hour_traded: 690_000, minute_bars: 29, minute_start: null, minute_peak: 0.000339, minute_traded: 600_000, charted: false });
  assert.deepEqual(r.startUsd, { v: 19_443 }, 'no minute at the call (the coin was still on its curve): the told cap stands');
  assert.equal(Math.round(r.multiple.v ?? 0), 17);
});

test('a row the database sends without a notified moment is not a call', () => {
  const calls = callsFrom([
    { address: 'A1pump', notified: NOW, notified_cap: 9_000, minted: NOW - MIN, ticker: 'A', image_url: 'https://x/a.png' },
    { address: 'B1pump', notified: null, notified_cap: 9_000, minted: NOW, ticker: 'B', image_url: null },
    { address: 'C1pump', notified: NOW, notified_cap: 0, minted: NOW, ticker: 'C', image_url: 'http://not-https' },
  ]);
  assert.deepEqual(calls.map((c) => c.address), ['A1pump', 'C1pump']);
  assert.equal(calls[1]?.notifiedCapUsd, null, 'a zero cap is not a cap');
  assert.equal(calls[1]?.imageUrl, null, 'a picture not on https is left out');
});

test('the list is ranked by multiple, unmeasured calls last and newest first, and they still count as calls', () => {
  const rows = [
    row(call({ address: 'a', notifiedAt: NOW - 2 * DAY }), 3),
    row(call({ address: 'b', notifiedAt: NOW - 3 * DAY }), null),
    row(call({ address: 'c', notifiedAt: NOW - DAY }), 250),
    row(call({ address: 'd', notifiedAt: NOW - DAY / 2 }), null),
    row(call({ address: 'e', notifiedAt: NOW - 4 * DAY }), 12),
    row(call({ address: 'f', notifiedAt: NOW - 4 * DAY }), 1.4),
  ];
  const b = board(rows, 'week', NOW);
  assert.deepEqual(b.rows.map((r) => r.address), ['c', 'e', 'a', 'f', 'd', 'b']);
  assert.deepEqual(b.record, { calls: 6, twoX: 3, tenX: 2, best: { v: 250 } });
});

test('a window keeps the calls notified inside it; an empty one says so instead of a zero best', () => {
  const rows = [row(call({ address: 'old', notifiedAt: NOW - 20 * DAY }), 50), row(call({ address: 'new', notifiedAt: NOW - DAY }), 2)];
  assert.deepEqual(board(rows, 'week', NOW).rows.map((r) => r.address), ['new']);
  assert.equal(board(rows, 'month', NOW).rows.length, 2);
  assert.equal(board(rows, 'all', NOW).rows.length, 2);
  assert.deepEqual(board([], 'week', NOW).record, { calls: 0, twoX: 0, tenX: 0, best: { v: null, why: 'no_calls' } });
});

test('a recent call is read again within minutes; an old one a few times a day', () => {
  const recent = call({ notifiedAt: NOW - DAY });
  const old = call({ notifiedAt: NOW - 10 * DAY });
  assert.equal(due(recent, undefined, NOW), true);
  assert.equal(due(recent, NOW - 5 * MIN, NOW), false);
  assert.equal(due(recent, NOW - 11 * MIN, NOW), true);
  assert.equal(due(old, NOW - 60 * MIN, NOW), false);
  assert.equal(due(old, NOW - 7 * 60 * MIN, NOW), true);
});

function fakeDb(listed: () => readonly Row[], prices: Row, start: unknown = null) {
  const asked: string[] = [];
  let saved: unknown = start;
  return {
    asked,
    saved: () => saved,
    db: {
      async query(sql: string, params?: readonly unknown[]): Promise<readonly Row[]> {
        if (sql === KEPT_BOARD_SQL) return saved === null ? [] : [{ rows: saved }];
        if (sql === SAVE_BOARD_SQL) {
          saved = JSON.parse(String(params?.[0]));
          return [];
        }
        asked.push(sql === CALLS_SQL ? 'list' : 'prices');
        return sql === CALLS_SQL ? listed() : [prices];
      },
    },
  };
}

test('the first ask is answered "counting"; after a pass the board is served from memory; a moved notified moment is read again', async () => {
  let notified = NOW - DAY;
  const listed = () => [{ address: 'Coin1pump', notified, notified_cap: 5_000, minted: NOW - DAY - MIN, ticker: 'COIN', image_url: null }];
  const { db, asked } = fakeDb(listed, hist({ hist_after_peak: 0.00005, hist_after_traded: 40_000 }));
  const calls = createCalls({ db, log: SILENT, now: () => NOW, origins: ['live_stream'] });
  assert.deepEqual(calls.read('week'), { state: 'counting' });
  await calls.passNow();
  const b = calls.read('week');
  assert.equal(b.state, 'ready');
  if (b.state !== 'ready') return;
  assert.deepEqual(b.rows[0]?.multiple, { v: 10 });
  const before = asked.length;
  await calls.passNow();
  assert.equal(asked.length, before + 1, 'a call read minutes ago is not read again');
  notified = NOW - DAY - 30 * MIN;
  await calls.passNow();
  assert.equal(asked.length, before + 3, 'an earlier notification makes it a new call, read again');
});

test('the route answers a window, and a 404 for anything else', async () => {
  const { db } = fakeDb(() => [], {});
  const calls = createCalls({ db, log: SILENT, now: () => NOW, origins: ['live_stream'] });
  await calls.passNow();
  const ok = await handle('GET', '/calls/month', { db, log: SILENT, calls }, '');
  assert.equal(ok.status, 200);
  assert.equal(JSON.parse(ok.body).state, 'ready');
  assert.equal((await handle('GET', '/calls/year', { db, log: SILENT, calls }, '')).status, 404);
});

test('★ a restart answers at once from the saved board, then measures again behind it (0176)', async () => {
  const listed = () => [{ address: 'Coin1pump', notified: NOW - DAY, notified_cap: 5_000, minted: NOW - DAY - MIN, ticker: 'COIN', image_url: null }];
  const first = fakeDb(listed, hist({ hist_after_peak: 0.00005, hist_after_traded: 40_000 }));
  await createCalls({ db: first.db, log: SILENT, now: () => NOW, origins: ['live_stream'] }).passNow();
  assert.equal(keptFrom(first.saved()).length, 1, 'a finished pass is saved');

  const second = fakeDb(listed, hist(), first.saved());
  const calls = createCalls({ db: second.db, log: SILENT, now: () => NOW, origins: ['live_stream'] });
  calls.read('week');
  await new Promise((r) => setTimeout(r, 0));
  const b = calls.read('week');
  assert.equal(b.state, 'ready', 'never "counting" when a board was saved');
  if (b.state === 'ready') assert.deepEqual(b.rows[0]?.multiple, { v: 10 });
});

test('a saved board with a malformed entry keeps the rest', () => {
  const good = { row: { ...row(call(), 2) }, at: NOW, notifiedAt: NOW };
  assert.equal(keptFrom([good, { row: { address: 'x' }, at: 1, notifiedAt: 1 }, null, 'x']).length, 1);
  assert.deepEqual(keptFrom(null), []);
});

test('★ a scam coin is never a call: the list leaves it out, and so does a restart\'s saved board (scam-coins.ts)', async () => {
  assert.match(CALLS_SQL, /not exists \(select 1 from public\.scam_coin sc where sc\.address = x\.address\)/);
  const listed = () => [{ address: 'Coin1pump', notified: NOW - DAY, notified_cap: 5_000, minted: NOW - DAY - MIN, ticker: 'COIN', image_url: null }];
  const first = fakeDb(listed, hist({ hist_after_peak: 0.00005, hist_after_traded: 40_000 }));
  await createCalls({ db: first.db, log: SILENT, now: () => NOW, origins: ['live_stream'] }).passNow();
  const second = fakeDb(() => [], hist(), first.saved());
  /* The list itself cannot be read this time, so what is served is the saved board alone. */
  const db = (scam: readonly Row[]) => ({
    query: async (sql: string, params?: readonly unknown[]) => {
      if (sql === SCAM_AMONG_SQL) return scam;
      if (sql === CALLS_SQL) throw new Error('down');
      return second.db.query(sql, params);
    },
  });
  const served = async (scam: readonly Row[]) => {
    const calls = createCalls({ db: db(scam), log: SILENT, now: () => NOW, origins: ['live_stream'] });
    calls.read('week');
    await new Promise((r) => setTimeout(r, 0));
    return calls.read('week');
  };
  const clean = await served([]);
  assert.equal(clean.state === 'ready' ? clean.rows.length : -1, 1, 'unmarked, the saved board answers');
  const marked = await served([{ address: 'Coin1pump' }]);
  assert.equal(marked.state, 'counting', 'marked, its only call is left off the saved board');
});
