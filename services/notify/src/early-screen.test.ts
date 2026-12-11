/** The early pick's push, screened at the deliverer (early-screen.ts), on $CHILLBORN and $ASTRA of 11 Dec and $WADDLE of 7 Dec. */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';
import type { PushSender } from '@insidor/contracts/ports/people.ts';

import { deliverQueued, isEarlyPush, type Db, type EarlyScreen } from './deliver.ts';
import { earlyScreen, earlyVerdict } from './early-screen.ts';

const P = DEFAULT_POLICY.notify;
const SUPPLY = DEFAULT_POLICY.launchSignals.supplyTokens;
const MIN = 60_000;
const NOW = Date.parse('2026-12-11T14:04:02Z');

const EARLY = { what: 'early-pick', early: true, symbol: 'CHILLBORN', address: '9ygr3T', mcUsd: 14_397 };

test('only the early pick to everyone is screened here; the owner-only early pick and every other push are not', () => {
  assert.equal(isEarlyPush('coin_launched', EARLY), true);
  assert.equal(isEarlyPush('coin_launched', { ...EARLY, early: undefined }), false, 'the launch push, screened where it is made');
  assert.equal(isEarlyPush('outage', { what: 'early-pick' }), false, "the owner's own early-pick alarm");
  assert.equal(isEarlyPush('coin_picked', EARLY), false);
});

test('a refusal, a chart that is down, or a fresh cap under the floor drops it; else it says the fresh cap', () => {
  assert.deepEqual(earlyVerdict(false, 'stale_price', 1_610, P.launch.minPushCapUsd), { kind: 'drop', why: 'stale_price' });
  assert.deepEqual(earlyVerdict(true, null, 14_397, P.launch.minPushCapUsd), { kind: 'drop', why: 'chart_down' });
  /* $짤코인 (11 Dec 12:29): pushed saying $12.7K, our own trades $7.5K. */
  assert.deepEqual(earlyVerdict(false, null, 7_480, P.launch.minPushCapUsd), { kind: 'drop', why: 'under_floor' });
  assert.deepEqual(earlyVerdict(false, null, 15_814, P.launch.minPushCapUsd), { kind: 'send', capUsd: 15_814 });
  assert.deepEqual(earlyVerdict(false, null, null, P.launch.minPushCapUsd), { kind: 'send', capUsd: null }, 'not charted: not judged');
});

/** A database holding one coin's last candle (cap in dollars, at `bucketMs`) and a live chart. */
function chartDb(capUsd: number, bucketMs: number, reads: { n: number }): Db {
  return {
    query: async <R>(sql: string): Promise<R[]> => {
      reads.n += 1;
      if (sql.includes('push_chart_newest')) return [{ newest: new Date(NOW - 30_000) }] as R[];
      if (sql.includes('push_last_candle')) return [{ address: '9ygr3T', bucket: new Date(bucketMs), c: capUsd / SUPPLY }] as R[];
      return [];
    },
  };
}

test('★ $CHILLBORN: crashed at 14:03 to $1.6K, its 14:04 push saying $14.4K is refused on our own candle', async () => {
  const reads = { n: 0 };
  const screen = earlyScreen(chartDb(1_610, NOW - 62_000, reads), P, () => NOW);
  assert.deepEqual(await screen('9ygr3T', 14_397), { kind: 'drop', why: 'stale_price' });
  /* One verdict per coin: the other 144 rows of the same push read nothing. */
  const before = reads.n;
  assert.deepEqual(await screen('9ygr3T', 14_397), { kind: 'drop', why: 'stale_price' });
  assert.equal(reads.n, before);
});

test('★ $ASTRA: no candle since its creator sold at 20:58, so its last one is its price (dead coin)', async () => {
  const screen = earlyScreen(chartDb(1_584, NOW - 4 * MIN, { n: 0 }), P, () => NOW);
  assert.deepEqual(await screen('9ygr3T', 18_972), { kind: 'drop', why: 'dead_coin' });
});

test('★ $WADDLE (7 Dec, a runner to $457K): sent, saying our own fresh cap', async () => {
  const screen = earlyScreen(chartDb(15_814, NOW - 62_000, { n: 0 }), P, () => NOW);
  const v = await screen('9ygr3T', 13_863);
  assert.equal(v.kind, 'send');
  assert.equal(v.kind === 'send' ? Math.round(v.capUsd ?? 0) : null, 15_814);
});

test('the deliverer drops a screened early pick before it is claimed or listed, and sends a good one at the fresh cap', async () => {
  const calls: string[] = [];
  const inserted: unknown[][] = [];
  const queued = (address: string) => ({ queueId: 1, userId: 'u1', kind: 'coin_launched', subject: address, rung: 0, facts: { ...EARLY, address }, href: '/' });
  const db = (address: string): Db => ({
    query: async <R>(sql: string, params?: readonly unknown[]): Promise<R[]> => {
      calls.push(sql.slice(0, 40));
      if (sql.startsWith('delete from people.alert_queue')) return [queued(address)] as R[];
      if (sql.includes('alert_claim')) return [1] as R[];
      if (sql.startsWith('insert into people.alert ')) inserted.push([...(params ?? [])]);
      if (sql.includes('count(')) return [{ n: 0, ago: null }] as R[];
      return [];
    },
  });
  const push: PushSender = { configured: false, send: async () => ({ ok: true }) } as unknown as PushSender;
  const screen: EarlyScreen = async (a) => (a === 'dead' ? { kind: 'drop', why: 'stale_price' } : { kind: 'send', capUsd: 15_814 });

  const dropped = await deliverQueued({ db: db('dead'), push, pushOn: false, policy: P, now: () => NOW, earlyScreen: screen });
  assert.deepEqual(dropped, [{ queueId: 1, outcome: 'screened:stale_price' }]);
  assert.equal(calls.some((c) => c.includes('alert_claim')), false, 'unclaimed: the launch push may still take the coin');
  assert.equal(inserted.length, 0, 'not listed');

  await deliverQueued({ db: db('good'), push, pushOn: false, policy: P, now: () => NOW, earlyScreen: screen });
  assert.equal(inserted.length, 1);
  assert.equal(JSON.parse(String(inserted[0]?.[7]))['mcUsd'], 15_814, 'the cap said is our own trades, not the old reading');
});
