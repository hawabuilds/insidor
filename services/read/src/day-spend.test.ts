/**
 * Today's CoinGecko spend kept across restarts (day-spend.ts): nothing spent before the day's file is read, a
 * restarted process carrying on from the stored count, one file per UTC day, a write only when something changed,
 * and an unreadable file counting from zero rather than shutting CoinGecko off for good. Against a fake store.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { countsOf, createDaySpend, dayKey, type SpendStore } from './day-spend.ts';
import { SILENT } from './log.ts';

const T0 = Date.UTC(2026, 11, 14, 23, 59, 0);

function memoryStore() {
  const files = new Map<string, string>();
  const puts: string[] = [];
  const store: SpendStore = { get: async (p) => files.get(p) ?? null, put: async (p, b) => { files.set(p, b); puts.push(p); } };
  return { files, puts, store };
}
const settle = () => new Promise((r) => setImmediate(r));

test('dayKey is the UTC date; countsOf keeps only counts', () => {
  assert.equal(dayKey(T0), '2026-12-14');
  assert.equal(dayKey(T0 + 60_000), '2026-12-15');
  assert.deepEqual([...countsOf('{"stream":12,"rest":3,"x":"no","y":-1}')], [['stream', 12], ['rest', 3]]);
  assert.equal(countsOf('not json').size, 0);
  assert.equal(countsOf(null).size, 0);
});

test('★ a restarted process carries on from the stored count; Infinity until read', async () => {
  const m = memoryStore();
  const a = createDaySpend({ store: m.store, now: () => T0, log: SILENT, saveEveryMs: 60_000, prefix: 'gecko-spend' });
  const rest = a.counter('rest');
  assert.equal(rest.used(), Infinity, 'nothing spent before the day is read');
  await settle();
  assert.equal(rest.used(), 0);
  rest.add(5);
  a.counter('stream').add(900);
  await a.stop();
  assert.deepEqual(JSON.parse(m.files.get('gecko-spend/2026-12-14.json')!), { rest: 5, stream: 900 });

  const b = createDaySpend({ store: m.store, now: () => T0, log: SILENT, saveEveryMs: 60_000, prefix: 'gecko-spend' });
  await settle();
  assert.equal(b.counter('rest').used(), 5, 'the restart did not hand out a fresh day');
  assert.equal(b.counter('stream').used(), 900);
  await b.flush();
  assert.equal(m.puts.length, 1, 'nothing changed: nothing written');
  await b.stop();
});

test('a new UTC day starts from its own file', async () => {
  let now = T0;
  const m = memoryStore();
  m.files.set('gecko-spend/2026-12-14.json', '{"rest":13999}');
  const d = createDaySpend({ store: m.store, now: () => now, log: SILENT, saveEveryMs: 60_000, prefix: 'gecko-spend' });
  await settle();
  assert.equal(d.counter('rest').used(), 13_999);
  now += 120_000;
  d.counter('rest').used();
  await settle();
  assert.equal(d.counter('rest').used(), 0);
  await d.stop();
});

test('an unreadable day counts from zero (CoinGecko is not shut off for good); no store counts in memory', async () => {
  const broken: SpendStore = { get: async () => { throw new Error('503'); }, put: async () => undefined };
  const d = createDaySpend({ store: broken, now: () => T0, log: SILENT, saveEveryMs: 60_000, prefix: 'p' });
  await settle();
  assert.equal(d.counter('rest').used(), 0);
  await d.stop();
  const mem = createDaySpend({ store: null, now: () => T0, log: SILENT, saveEveryMs: 60_000, prefix: 'p' });
  assert.equal(mem.counter('rest').used(), 0);
  await mem.stop();
});

test('★ after an unreadable boot read the stored day is re-read before any write and never lowered', async () => {
  const files = new Map<string, string>([['p/2026-12-14.json', '{"rest":9000,"stream":40}']]);
  let fails = 2;
  const written: string[] = [];
  const store: SpendStore = {
    get: async (p) => { if (fails > 0) { fails -= 1; throw new Error('503'); } return files.get(p) ?? null; },
    put: async (p, b) => { files.set(p, b); written.push(b); },
  };
  const d = createDaySpend({ store, now: () => T0, log: SILENT, saveEveryMs: 60_000, prefix: 'p' });
  await settle();
  const rest = d.counter('rest');
  assert.equal(rest.used(), 0, 'counted from zero while unread');
  rest.add(7);
  await d.flush();
  assert.equal(written.length, 0, 'the re-read failed too: nothing written');
  assert.equal(JSON.parse(files.get('p/2026-12-14.json')!).rest, 9000);
  await d.flush();
  assert.deepEqual(JSON.parse(files.get('p/2026-12-14.json')!), { rest: 9007, stream: 40 });
  assert.equal(rest.used(), 9007, 'the stored day now counts toward the cap');
  rest.add(1);
  await d.stop();
  assert.equal(JSON.parse(files.get('p/2026-12-14.json')!).rest, 9008);
  for (const b of written) assert.ok(JSON.parse(b).rest >= 9000, 'the file never went below the stored 9000');
});
