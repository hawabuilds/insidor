/**
 * The swarm's winner D04 in shadow, on numbers alone and end to end on stand-ins: its at-push doors (strong post,
 * hot maker coin, comeback and the delayed companions), its path doors (the HELD staircase, reach surge, sleeper),
 * the day lock (a companion never opens a day, no lead past the mood), and that it only logs and keeps — it never
 * writes people.pump_callout.
 */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { DEFAULT_POLICY } from '@insidor/contracts';

import { admits, atPushDoors, createShadow, liveMultiple, newPathState, pathDoor, type Bar, type ShadowPush } from './callout-shadow.ts';
import type { Db } from './deliver.ts';

const S = DEFAULT_POLICY.notify.pumpCallout.shadowD04;
const T = Date.parse('2026-12-13T10:00:00Z');
const M = 60_000;

const push = (over: Partial<ShadowPush> = {}): ShadowPush => ({
  fresh: true, capUsd: 20_000, lane: 'early_pick', views: 1_000, viewsPostAgeMinutes: 90, sameSymbol24h: 1, priorHighCapUsd: null, makerVolume1hUsd: null,
  address: 'PRNT'.padEnd(44, 'x'), subject: 's', itemId: 'x:1', symbol: 'PRINTER', pushedMs: T, rivals: null, ...over,
});
const bars = (pairs: [number, number, number?][]): Bar[] => pairs.map(([min, c, v]) => ({ bucketMs: T + min * M, c, v: v ?? 500 }));

test('at-push doors: strong post, hot maker coin, comeback, and the delayed companions', () => {
  assert.deepEqual(atPushDoors(push({ views: 1_000_000, priorHighCapUsd: 25_000 }), S).map((e) => [e.door, e.role]), [['strong', 'lead']]);
  /* D04 keeps the run-before screen with no exemption. */
  assert.deepEqual(atPushDoors(push({ views: 1_000_000, priorHighCapUsd: 31_000 }), S), []);
  assert.deepEqual(atPushDoors(push({ lane: 'maker_coin', makerVolume1hUsd: 40_000 }), S).map((e) => e.door), ['maker']);
  assert.deepEqual(atPushDoors(push({ lane: 'comeback' }), S).map((e) => [e.door, e.role]), [['comeback', 'comp']]);
  const nr = atPushDoors(push({ rivals: 0 }), S);
  assert.deepEqual(nr.map((e) => [e.door, e.dueMs - T, e.floor]), [['norival', 60_000, true]]);
  assert.deepEqual(atPushDoors(push({ lane: 'pvp_switch' }), S).map((e) => [e.door, e.dueMs - T]), [['pvp', 300_000]]);
  assert.deepEqual(atPushDoors(push({ fresh: false, views: 1_000_000 }), S), []);
  assert.deepEqual(atPushDoors(push({ capUsd: 120_000, views: 1e9 }), S), []);
});

test('the staircase needs 2x HELD on two closes; one 3x print never fires it', () => {
  const st = newPathState();
  assert.equal(pathDoor(push(), bars([[0, 1], [10, 1.2], [21, 1.5], [22, 3]]), [], T + 23 * M, st, S), null);
  assert.equal(pathDoor(push(), bars([[0, 1], [10, 1.2], [21, 2.1], [22, 2.2]]), [], T + 23 * M, newPathState(), S), 'stair');
  const dead = newPathState();
  assert.equal(pathDoor(push({ lane: 'other' as never }), bars([[0, 1], [21, 2.1], [22, 2.2]]), [], T + 23 * M, dead, S), null);
});

test('reach surge: the post gains 3x the cap now in an hour while the coin sits near its push price', () => {
  /* Thin trading (under the sleeper's $100 a minute), so only the surge can fire. */
  const b = bars([[0, 1, 50], [5, 1, 50], [30, 1.1, 50], [60, 1.2, 50]]);
  const reach = [{ atMs: T - 5 * M, value: 10_000 }, { atMs: T + 60 * M, value: 90_000 }];
  assert.equal(pathDoor(push(), b, reach, T + 61 * M, newPathState(), S), 'surge');
  assert.equal(pathDoor(push(), b, [{ atMs: T - 5 * M, value: 10_000 }, { atMs: T + 60 * M, value: 50_000 }], T + 61 * M, newPathState(), S), null);
});

test('sleeper: slept within 0.8-1.5x for 45 min, then the first traded minute at or over the push', () => {
  const st = newPathState();
  const b = bars([[0, 1], [20, 0.9, 50], [44, 0.95, 50], [50, 1.05, 400]]);
  assert.equal(pathDoor(push({ views: 1_000 }), b, [], T + 51 * M, st, S), 'sleeper');
  const woke = newPathState();
  assert.equal(pathDoor(push(), bars([[0, 1], [20, 1.7, 50], [50, 1.05, 400]]), [], T + 51 * M, woke, S), null);
  assert.equal(woke.sleep, 'dead');
});

test('the day lock: a companion never opens a day; no lead once the mood reaches 4', () => {
  assert.equal(admits([], 'comp', 0, S).ok, false);
  assert.equal(admits([], 'lead', 0, S).ok, true);
  const one = [{ address: 'a', role: 'lead' as const, door: 'strong' as const, calledMs: T, close: 1 }];
  assert.equal(admits(one, 'comp', 2.5, S).ok, true);
  assert.equal(admits(one, 'comp', 3, S).ok, false);
  assert.equal(admits(one, 'lead', 4, S).ok, false);
  /* The mood is the best HELD close since the call: a lone print does not count. */
  assert.equal(liveMultiple(one[0]!, bars([[1, 5], [2, 1.2], [3, 1.3]]), T + 4 * M), 1.2);
});

test('live: a strong post is kept as a shadow call with its time and cap; nothing touches the real table', async () => {
  const sql: string[] = [];
  const kept: unknown[][] = [];
  const db: Db = {
    query: async <R>(q: string, p: readonly unknown[] = []): Promise<R[]> => {
      sql.push(q);
      if (q.includes('insert into people.pump_callout_shadow')) kept.push([...p]);
      if (q.includes('push_candle_minutes')) return [{ address: push().address, bucket: new Date(T - M), c: 1, volume_usd: 100 }] as R[];
      return [];
    },
  };
  const logs: string[] = [];
  let now = T + 2_000;
  const sh = createShadow({ db, policy: S, maxLateMinutes: 10, now: () => now, log: (_l, m) => logs.push(m) });
  sh.take(push({ views: 1_000_000 }));
  sh.take(push({ address: 'OTHR'.padEnd(44, 'x'), lane: 'comeback' }));
  await sh.step();
  assert.deepEqual([kept[0]![0], kept[0]![7], kept[0]![8], kept[0]![10], kept[0]![12]], ['d04', 'strong', 'lead', new Date(T).toISOString(), 20_000]);
  /* The comeback is a companion: the day already has its strong call, at a mood of 1 (under 3), so it joins. */
  assert.deepEqual([kept[1]![7], kept[1]![8]], ['comeback', 'comp']);
  assert.equal(kept.length, 2);
  assert.equal(logs.filter((l) => l.includes('would call')).length, 2);
  /* Called once: a later pass keeps nothing more. */
  now += M;
  await sh.step();
  assert.equal(kept.length, 2);
  assert.ok(sql.every((q) => !/people\.pump_callout\b(?!_shadow)/.test(q)));
});
