/**
 * The coin row's hold on recorded minutes (coin-row-hold.fixture.json: four of the owner's `fyp_coin` rows of 2-9 Dec
 * 2026 and each coin's minutes on our own chart). The two runners a floor on the cap would have lost must be shown
 * before their peaks; the coin nobody bought must never be; an outage must neither show nor give up.
 *
 * ★ THE REPLAY SEES CLOSED MINUTES ONLY. Live, the open minute counts too (its candle is written within seconds),
 * so a row can only come sooner than these times, never later.
 */

import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';

import { buyMinutes, coinRowHoldPass, realBuying, rowDecision, type BuyMinute } from './coin-row-hold.ts';
import type { Db } from './deliver.ts';

const RULE = DEFAULT_POLICY.notify.coinRowHold;
const MIN = 60_000;
const HOUR = 60 * MIN;
const PASS_MS = DEFAULT_POLICY.notify.pipelineLoopMs;

interface Recorded {
  readonly name: string;
  readonly address: string;
  readonly rowAtMs: number;
  readonly saidCapUsd: number;
  /** [minute start ms, close as a cap in dollars, dollars traded, buys, sells] */
  readonly minutes: readonly [number, number, number, number, number][];
}
const fixture = JSON.parse(readFileSync(new URL('./coin-row-hold.fixture.json', import.meta.url), 'utf8')) as Record<'jesus' | 'doom' | 'elephant' | 'gary', Recorded>;
const minutesOf = (c: Recorded): BuyMinute[] => c.minutes.map(([t, capUsd, volumeUsd, buys]) => ({ t, capUsd, volumeUsd, buys }));

/**
 * The row's life, pass by pass from the moment it would have been written: what a pass at `now` could read is the
 * closed minutes of the window (the chart's read is "since now - windowMs"); none while `down(now)`.
 */
function replay(c: Recorded, untilMs: number, down: (nowMs: number) => boolean = () => false): { readonly kind: 'shown'; readonly atMs: number; readonly capUsd: number; readonly atOnce: boolean } | { readonly kind: 'gave_up'; readonly atMs: number } | { readonly kind: 'held' } {
  const all = minutesOf(c);
  let giveUpAtMs: number | null = null;
  for (let now = c.rowAtMs; now <= untilMs; now += PASS_MS) {
    const read = down(now) ? null : all.filter((m) => m.t + MIN <= now && m.t >= now - RULE.windowMs);
    const d = rowDecision(RULE, giveUpAtMs, read, now);
    if (d.kind === 'show') return { kind: 'shown', atMs: now, capUsd: d.capUsd, atOnce: giveUpAtMs === null };
    if (d.kind === 'give_up') return { kind: 'gave_up', atMs: now };
    /* Held at first sight; an outage moves the give-up on by the pass it cost (coin-row-hold.ts's pass does this in the table). */
    if (giveUpAtMs === null) giveUpAtMs = now + RULE.giveUpMs;
    else if (read === null) giveUpAtMs += PASS_MS;
  }
  return { kind: 'held' };
}
const highestCloseAfter = (c: Recorded, atMs: number): { readonly capUsd: number; readonly t: number } => {
  let best = { capUsd: 0, t: 0 };
  for (const [t, capUsd] of c.minutes) if (t >= atMs && capUsd > best.capUsd) best = { capUsd, t };
  return best;
};

test('the bar: twenty buys and $500 traded inside ten minutes, said at the newest minute\'s cap', () => {
  const now = Date.UTC(2026, 11, 6, 20, 31);
  const m = (minutesAgo: number, buys: number, volumeUsd: number, capUsd = 2_000): BuyMinute => ({ t: now - minutesAgo * MIN, capUsd, volumeUsd, buys });
  assert.deepEqual(realBuying(RULE, [m(3, 12, 300), m(1, 8, 200, 2_945)], now), { capUsd: 2_945 }, 'both halves, across minutes; the cap is the newest minute\'s');
  assert.equal(realBuying(RULE, [m(3, 12, 300), m(1, 7, 200)], now), null, '19 buys');
  assert.equal(realBuying(RULE, [m(3, 12, 300), m(1, 8, 199)], now), null, '$499');
  assert.equal(realBuying(RULE, [m(1, 2, 5_000)], now), null, 'two large fills are not buying by many');
  assert.equal(realBuying(RULE, [m(11, 40, 4_000), m(1, 3, 20)], now), null, 'a burst eleven minutes ago is over');
  assert.equal(realBuying(RULE, [m(-1, 40, 4_000)], now), null, 'a minute after now is not read');
  assert.deepEqual(realBuying(RULE, [m(0, 21, 799, 2_300)], now), { capUsd: 2_300 }, 'the open minute counts: its candle is written as it fills');
  assert.equal(realBuying(RULE, [], now), null);
});

test('★ $Jesus, a copycat (row 4 Dec 04:51 at $1.9K): held, shown 06:28 at $5.8K once over the v305 floor, still 23x before its highest close', () => {
  const c = fixture.jesus;
  assert.equal(rowDecision(RULE, null, minutesOf(c).filter((m) => m.t < c.rowAtMs), c.rowAtMs).kind, 'wait', 'nobody was buying when the post got its coin');
  const r = replay(c, c.rowAtMs + 13 * HOUR);
  assert.ok(r.kind === 'shown' && !r.atOnce);
  assert.equal(new Date(r.atMs - (r.atMs % MIN)).toISOString(), '2026-12-04T06:28:00.000Z');
  assert.equal(r.capUsd, 5_828, 'the cap of that minute, never the $1,942 the row would have said; under $5K it waited (v305)');
  const peak = highestCloseAfter(c, r.atMs);
  assert.equal(peak.capUsd, 134_925);
  assert.ok(peak.t > r.atMs + 10 * HOUR && peak.capUsd / r.capUsd > 23);
});

test('★ $DOOM (row 6 Dec 02:03 at $1.6K): held 18.5 hours, shown 20:36 at $5.1K once over the v305 floor, 9x before its highest close', () => {
  const c = fixture.doom;
  const r = replay(c, c.rowAtMs + 20 * HOUR);
  assert.ok(r.kind === 'shown' && !r.atOnce);
  assert.equal(new Date(r.atMs - (r.atMs % MIN)).toISOString(), '2026-12-06T20:36:00.000Z');
  assert.equal(r.capUsd, 5_128, 'five minutes after it had buying at $2.9K, the first minute at the floor');
  assert.ok(r.atMs - c.rowAtMs > 18 * HOUR && r.atMs - c.rowAtMs < RULE.giveUpMs, 'an eighteen-hour sleeper is inside the give-up');
  const peak = highestCloseAfter(c, r.atMs);
  assert.equal(peak.capUsd, 47_162);
  assert.ok(peak.t > r.atMs && peak.capUsd / r.capUsd > 9);
});

test('★ a coin nobody bought ($ELEPHANT: 28 minutes with a trade in three days, never over five buys in ten) is never shown, and given up at two days', () => {
  const c = fixture.elephant;
  const r = replay(c, c.rowAtMs + 72 * HOUR);
  assert.ok(r.kind === 'gave_up');
  assert.ok(r.atMs >= c.rowAtMs + RULE.giveUpMs && r.atMs < c.rowAtMs + RULE.giveUpMs + PASS_MS, 'on the first pass past its give-up, not before');
});

test('★ a large quoted cap with no trade behind it ($GARY: said $49.4K, last trade 2 h 38 min before) is held like any other, and never shown', () => {
  const c = fixture.gary;
  assert.ok(c.saidCapUsd > 49_000);
  assert.equal(rowDecision(RULE, null, minutesOf(c).filter((m) => m.t >= c.rowAtMs - RULE.windowMs && m.t <= c.rowAtMs), c.rowAtMs).kind, 'wait');
  assert.equal(replay(c, c.rowAtMs + 72 * HOUR).kind, 'gave_up');
});

test('★ an outage is not a claim: with the chart unread a row is neither shown on a guess nor given up, however long', () => {
  const now = Date.UTC(2026, 11, 6, 12);
  assert.equal(rowDecision(RULE, null, null, now).kind, 'wait', 'first seen with the chart down: held');
  assert.equal(rowDecision(RULE, now + HOUR, null, now).kind, 'wait');
  assert.equal(rowDecision(RULE, now - HOUR, null, now).kind, 'wait', 'past its give-up, and still not given up');
  assert.equal(rowDecision(RULE, now - HOUR, [], now).kind, 'give_up', 'the chart read and empty is a quiet coin');
  /* $DOOM with the chart down from an hour after its row until 20:40, ten minutes into its run: late, not lost. */
  const c = fixture.doom;
  const back = Date.UTC(2026, 11, 6, 20, 40);
  const r = replay(c, c.rowAtMs + 20 * HOUR, (t) => t >= c.rowAtMs + HOUR && t < back);
  assert.ok(r.kind === 'shown');
  assert.equal(r.atMs - (r.atMs % PASS_MS), back - (back % PASS_MS), 'on the first pass that could read the chart');
  assert.equal(r.capUsd, 6_593, 'saying the cap of 20:39, the newest closed minute then');
  /* And a dead coin through a day-long outage is given up a day later than it would have been, not at its first date. */
  const e = fixture.elephant;
  const late = replay(e, e.rowAtMs + 96 * HOUR, (t) => t >= e.rowAtMs + HOUR && t < e.rowAtMs + 25 * HOUR);
  assert.ok(late.kind === 'gave_up' && late.atMs >= e.rowAtMs + RULE.giveUpMs + 24 * HOUR - PASS_MS);
});

/* ── the pass, on a database that answers only what a case needs ───── */

const ROW = { itemId: 'x:1', address: 'Coin1', facts: { symbol: 'ONE', address: 'Coin1', author: '@a', launchedAfterMs: 60_000, mcUsd: 1_900 } };
const PORTS = { rule: RULE, nowMs: Date.UTC(2026, 11, 6, 12), chartStaleMs: DEFAULT_POLICY.notify.launch.screens.outageHold.staleMs, proven: new Set<string>() };

test('before store 0217 is applied the row is written at first sight, as it always was', async () => {
  const logged: string[] = [];
  const db = { query: async (sql: string) => (sql.includes('people.coin_row_hold') ? Promise.reject(Object.assign(new Error('relation "people.coin_row_hold" does not exist'), { code: '42P01' })) : []) } as unknown as Db;
  const pass = await coinRowHoldPass(db, [ROW], { ...PORTS, log: (m) => logged.push(m) });
  assert.deepEqual(pass, { show: [ROW], shown: [] });
  assert.match(logged[0] ?? '', /0217/);
});

test('switched off, with nothing held: the row goes at once and the chart is not read', async () => {
  const asked: string[] = [];
  const db = { query: async (sql: string) => (asked.push(sql), []) } as unknown as Db;
  const pass = await coinRowHoldPass(db, [ROW], { ...PORTS, rule: { ...RULE, on: false } });
  assert.deepEqual(pass, { show: [ROW], shown: [] });
  assert.equal(asked.length, 1, 'the open holds, and nothing else');
});

test('the chart is asked for at most 200 coins a call (store 0206 answers for the first 200 only), and a failed read is "not read", never "no buying"', async () => {
  const calls: number[] = [];
  const db = { query: async (_sql: string, params?: readonly unknown[]) => (calls.push((params?.[0] as string[]).length), []) } as unknown as Db;
  const got = await buyMinutes(db, Array.from({ length: 450 }, (_, i) => `Coin${i}`), 0);
  assert.deepEqual(calls, [200, 200, 50]);
  assert.equal(got?.size, 0);
  const failing = { query: async () => Promise.reject(new Error('function public.push_candle_minutes(text[], timestamp with time zone) does not exist')) } as unknown as Db;
  assert.equal(await buyMinutes(failing, ['Coin1'], 0), null);
});

test('the open holds are read once and kept between this file\'s writes, read again after one, and at least every ten minutes', async () => {
  const t = PORTS.nowMs;
  let reads = 0;
  const db = {
    query: async (sql: string) => {
      if (sql.includes('where outcome is null order by held_at')) reads += 1;
      return sql.includes('push_chart_newest') ? [{ newest: new Date(t) }] : [];
    },
  } as unknown as Db;
  for (const after of [0, PASS_MS, 2 * PASS_MS, 9 * MIN]) await coinRowHoldPass(db, [], { ...PORTS, nowMs: t + after });
  assert.equal(reads, 1, 'nothing written: the set the pass before was given is still the set');
  await coinRowHoldPass(db, [], { ...PORTS, nowMs: t + 10 * MIN });
  assert.equal(reads, 2, 'ten minutes on it is read whole again, whatever was written');
  assert.deepEqual(await coinRowHoldPass(db, [ROW], { ...PORTS, nowMs: t + 10 * MIN + PASS_MS }), { show: [], shown: [] }, 'a coin with no minute on a live chart: held');
  assert.equal(reads, 2);
  await coinRowHoldPass(db, [], { ...PORTS, nowMs: t + 10 * MIN + 2 * PASS_MS });
  assert.equal(reads, 3, 'a hold was started: the next pass reads the table');
});
