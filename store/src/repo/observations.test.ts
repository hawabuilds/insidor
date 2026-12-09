/**
 * `PgObservationRepo.seriesForItems` holds each post's series and catches it up: after the first
 * read only the readings after the newest held cross the wire, and a post whose count in the
 * window disagrees with the table (post-slim's delete, a late reading) is read whole again. The
 * answer is the one the single statement gave. The count itself is asked only when something could
 * have changed: this process wrote a reading the series may lack, the window reaches further back, or
 * the last count is 30 minutes old (a change from outside the process waits that long, no longer).
 *
 * Against a fake `Db` holding readings in memory and answering the three statements by their text.
 * Also checked against the live store, read only: the same 32,949 readings for 400 posts on four
 * passes, ~15 KB a catch-up where the statement returned ~5.9 MB.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Millis } from '@insidor/contracts';
import type { ItemId } from '@insidor/contracts/ids.ts';

import type { Db } from '../client.ts';
import { PgObservationRepo } from './observations.ts';

interface Reading { item_id: string; kind: string; at: number }

function fakeDb(table: Reading[]): { db: Db; returned: () => number; counted: () => string[][] } {
  let returned = 0;
  const countCalls: string[][] = [];
  const row = (r: Reading) => ({
    item_id: r.item_id, kind: r.kind, captured_at: new Date(r.at), value: 1, fidelity_kind: 'exact', fidelity_digits: null,
    observed_at: new Date(r.at), lag_ms: null, rate_per_min: null, censored: 'no_prior', rate_over_ms: null, rate_level: null, rate_last_level: null,
  });
  const db: Db = {
    query: async <R>(sql: string, params?: readonly unknown[]): Promise<R[]> => {
      if (sql.includes('unnest($1::text[], $2::float8[])')) {
        const ids = (params?.[0] ?? []) as string[];
        const after = (params?.[1] ?? []) as number[];
        const rows = table.filter((r) => ids.some((id, i) => id === r.item_id && r.at > (after[i] ?? 0))).map(row);
        returned += rows.length;
        return rows as R[];
      }
      if (sql.includes('insert into public.observation')) {
        const ids = (params?.[0] ?? []) as string[];
        const kinds = (params?.[1] ?? []) as string[];
        const ats = (params?.[2] ?? []) as Date[];
        const written = ids.map((id, i) => ({ item_id: id, kind: kinds[i]!, at: ats[i]!.getTime() }))
          .filter((r) => !table.some((x) => x.item_id === r.item_id && x.kind === r.kind && x.at === r.at));
        table.push(...written);
        return written.map((r) => ({ item_id: r.item_id }) as R);
      }
      if (sql.includes('count(*)::int as n')) {
        const ids = (params?.[0] ?? []) as string[];
        countCalls.push([...ids]);
        const since = new Date(params?.[1] as string).getTime();
        return ids.map((id) => ({ item_id: id, n: table.filter((r) => r.item_id === id && r.at >= since).length }) as R).filter((r) => (r as { n: number }).n > 0);
      }
      if (sql.includes('from public.observation') && sql.includes('item_id = any($1::text[]) and captured_at >= $2')) {
        const ids = (params?.[0] ?? []) as string[];
        const since = new Date(params?.[1] as string).getTime();
        const rows = table.filter((r) => ids.includes(r.item_id) && r.at >= since).sort((a, b) => a.item_id.localeCompare(b.item_id) || a.at - b.at).map(row);
        returned += rows.length;
        return rows as R[];
      }
      throw new Error(`unexpected statement: ${sql}`);
    },
  } as Db;
  return { db, returned: () => returned, counted: () => countCalls };
}

const T = 1_800_000_000_000;
const flat = (m: ReadonlyMap<ItemId, readonly { kind: string; capturedAt: number }[]>) =>
  Object.fromEntries([...m].map(([k, v]) => [k, v.map((o) => `${o.kind}@${o.capturedAt - T}`)]));

test('a held series is caught up with new readings only, and re-read when its count disagrees', async () => {
  const table: Reading[] = [
    { item_id: 'x:1', kind: 'reach', at: T },
    { item_id: 'x:1', kind: 'approval', at: T },
    { item_id: 'x:1', kind: 'reach', at: T + 60_000 },
  ];
  const { db, returned } = fakeDb(table);
  let clock = T;
  const repo = new PgObservationRepo(db, () => clock);
  const ids = ['x:1', 'x:2'] as ItemId[];

  assert.deepEqual(flat(await repo.seriesForItems(ids, T as Millis)), { 'x:1': ['reach@0', 'approval@0', 'reach@60000'] });
  assert.equal(returned(), 3);

  /* A new reading: only it crosses the wire; x:2's first reading arrives too. */
  table.push({ item_id: 'x:1', kind: 'reach', at: T + 120_000 }, { item_id: 'x:2', kind: 'reach', at: T + 120_000 });
  assert.deepEqual(flat(await repo.seriesForItems(ids, T as Millis)), { 'x:1': ['reach@0', 'approval@0', 'reach@60000', 'reach@120000'], 'x:2': ['reach@120000'] });
  assert.equal(returned(), 5);

  /* A later window is served from what is held. */
  assert.deepEqual(flat(await repo.seriesForItems(['x:1'] as ItemId[], (T + 60_000) as Millis)), { 'x:1': ['reach@60000', 'reach@120000'] });
  assert.equal(returned(), 5);

  /* A reading deleted (post-slim, another process): seen once the last count is 30 minutes old —
     the count then disagrees and the post is read whole. */
  table.splice(2, 1);
  clock += 29 * 60_000;
  assert.deepEqual(flat(await repo.seriesForItems(['x:1'] as ItemId[], T as Millis)), { 'x:1': ['reach@0', 'approval@0', 'reach@60000', 'reach@120000'] });
  clock += 60_000;
  assert.deepEqual(flat(await repo.seriesForItems(['x:1'] as ItemId[], T as Millis)), { 'x:1': ['reach@0', 'approval@0', 'reach@120000'] });

  /* A late reading older than the newest held, written by another process: the same. */
  table.push({ item_id: 'x:1', kind: 'approval', at: T + 90_000 });
  clock += 30 * 60_000;
  assert.deepEqual(flat(await repo.seriesForItems(['x:1'] as ItemId[], T as Millis)), { 'x:1': ['reach@0', 'approval@0', 'approval@90000', 'reach@120000'] });

  /* An earlier window than held is read whole. */
  table.push({ item_id: 'x:1', kind: 'reach', at: T - 60_000 });
  assert.deepEqual(flat(await repo.seriesForItems(['x:1'] as ItemId[], (T - 60_000) as Millis))['x:1']?.[0], 'reach@-60000');
});

const obs = (itemId: string, kind: string, at: number) => ({
  itemId, kind, capturedAt: at,
  counter: { value: 1, fidelity: { kind: 'exact' }, observedAt: at, lagMs: null },
  rate: { kind: 'censored', reason: 'no_prior', lastLevel: null },
}) as never;

test('a late reading this process writes is seen on the next call; nothing changed asks no count', async () => {
  const table: Reading[] = [
    { item_id: 'x:1', kind: 'reach', at: T },
    { item_id: 'x:1', kind: 'reach', at: T + 120_000 },
    { item_id: 'x:2', kind: 'reach', at: T },
  ];
  const { db, counted } = fakeDb(table);
  const clock = T + 200_000;
  const repo = new PgObservationRepo(db, () => clock);
  const ids = ['x:1', 'x:2'] as ItemId[];

  await repo.seriesForItems(ids, T as Millis);
  /* Held and unchanged: caught up, but no post counted. */
  await repo.seriesForItems(ids, T as Millis);
  assert.deepEqual(counted(), []);

  /* A newer reading needs no count: the catch-up brings it. */
  await repo.append([obs('x:2', 'reach', T + 180_000)]);
  assert.deepEqual(flat(await repo.seriesForItems(ids, T as Millis))['x:2'], ['reach@0', 'reach@180000']);
  assert.deepEqual(counted(), []);

  /* A late one (older than the newest held) is counted and read whole on the very next call. */
  await repo.append([obs('x:1', 'approval', T + 60_000)]);
  assert.deepEqual(flat(await repo.seriesForItems(ids, T as Millis))['x:1'], ['reach@0', 'approval@60000', 'reach@120000']);
  assert.deepEqual(counted(), [['x:1']]);

  /* Once settled, no count again; a window further back than the last count is counted. */
  await repo.seriesForItems(ids, T as Millis);
  assert.equal(counted().length, 1);
  await repo.seriesForItems(ids, (T + 100_000) as Millis);
  assert.equal(counted().length, 1);
  await repo.seriesForItems(ids, T as Millis);
  assert.equal(counted().length, 1);
});

test('a reading written while a read of the post is in flight is counted on the next call', async () => {
  const table: Reading[] = [
    { item_id: 'x:1', kind: 'reach', at: T },
    { item_id: 'x:1', kind: 'reach', at: T + 120_000 },
  ];
  const { db, counted } = fakeDb(table);
  /* The fake answers a statement as the table stands when it is sent, so the first read's answer is
     taken before the write below commits — as a real read's snapshot would be — and that answer
     arrives only after the write has committed and been flagged. */
  let slowFirst = true;
  const repo = new PgObservationRepo({
    query: async <R>(sql: string, params?: readonly unknown[]): Promise<R[]> => {
      const answer = (db.query as (s: string, p?: readonly unknown[]) => Promise<R[]>)(sql, params);
      if (slowFirst && sql.includes('order by item_id, captured_at asc')) {
        slowFirst = false;
        await new Promise((r) => setTimeout(r, 5));
      }
      return answer;
    },
  } as Db, () => T + 200_000);
  const firstRead = repo.seriesForItems(['x:1'] as ItemId[], T as Millis);
  const written = repo.append([obs('x:1', 'approval', T + 60_000)]);
  await Promise.all([firstRead, written]);
  assert.deepEqual(flat(await repo.seriesForItems(['x:1'] as ItemId[], T as Millis))['x:1'], ['reach@0', 'approval@60000', 'reach@120000']);
  assert.deepEqual(counted(), [['x:1']]);
});
