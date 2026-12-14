/**
 * A one-day chart's days before the source's six-month range (older-history.ts): when a read counts as cut,
 * how older days are joined without duplicates, when paging back stops, keyless before the paid key, the paid
 * key only under the shared budget, the archive read back after a restart, and a slow fill never holding the
 * read. Against fake readers shaped like $Punch on 14 Dec 2026 (pool days 5 Feb..14 Dec, keyless read from 15 Jun).
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createGeckoBudget } from './gecko-budget.ts';
import { createOlderHistory, historyCut, joinOlder, lastingRefusal, mergeDays, reachedStart, type OlderStore } from './older-history.ts';
import { SILENT } from './log.ts';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 14, 12);
const MINT = 'NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump';
const POOL = 'A6KHMiFzn9AM7VKBtVP4fZNY9bCo2jP63R9dphaW1vrq';
const BORN = Date.UTC(2026, 1, 5);
const CUT = Date.UTC(2026, 5, 15);

const day = (t: number, c = 1) => ({ t, o: c, h: c, l: c, c });
const days = (from: number, to: number) => {
  const out = [];
  for (let t = from; t <= to; t += DAY) out.push(day(t, t / DAY));
  return out;
};
/** The pool's whole life, and what one request before `beforeMs` gives: up to the day holding it, six months at most. */
const LIFE = days(BORN, Date.UTC(2026, 11, 14));
const pageOf = (beforeMs: number) => LIFE.filter((c) => c.t <= beforeMs && c.t > beforeMs - 182 * DAY);
const READ = LIFE.filter((c) => c.t >= CUT);

test('a read that fills the six months is cut; a younger coin is not', () => {
  assert.equal(historyCut(READ, NOW), true);
  assert.equal(historyCut(days(Date.UTC(2026, 9, 1), Date.UTC(2026, 11, 14)), NOW), false);
  assert.equal(historyCut([], NOW), false);
});

test('older days go in front only before the read\'s first day; the read stands as it is', () => {
  const older = [day(CUT - 2 * DAY, 1), day(CUT - DAY, 2), day(CUT, 99)];
  const joined = joinOlder(older, READ);
  assert.equal(joined.length, READ.length + 2);
  assert.deepEqual(joined[2], READ[0]);
  assert.equal(new Set(joined.map((c) => c.t)).size, joined.length);
  assert.deepEqual(mergeDays([day(1, 1), day(2, 2)], [day(2, 5), day(3, 3)]).map((c) => c.c), [1, 5, 3]);
});

test('a page shorter than the range holds the start; a full one may not', () => {
  assert.equal(reachedStart(pageOf(CUT - 1000), CUT - 1000), true);
  assert.equal(reachedStart(days(CUT - 181 * DAY, CUT - DAY), CUT - 1000), false);
  assert.equal(reachedStart([], CUT), true);
});

function memoryStore() {
  const files = new Map<string, string>();
  const store: OlderStore = { get: async (p) => files.get(p) ?? null, put: async (p, b) => void files.set(p, b) };
  return { files, store };
}

test('$Punch: one keyless page gives 5 Feb..14 Jun, no paid call, kept for good', async () => {
  const asked: number[] = [];
  let paidCalls = 0;
  const { files, store } = memoryStore();
  const extend = createOlderHistory({
    keyless: async (_m, _p, before) => (asked.push(before), pageOf(before)),
    paid: async () => (paidCalls++, []),
    budget: createGeckoBudget({ perMinute: 12, perDay: 12_000, now: () => NOW }),
    store,
    now: () => NOW,
    log: SILENT,
    waitMs: 1_000,
  });
  const out = await extend(MINT, POOL, READ);
  assert.equal(out.length, LIFE.length);
  assert.equal(out[0]?.t, BORN);
  assert.equal(new Set(out.map((c) => c.t)).size, out.length);
  assert.deepEqual(asked, [CUT - 1000]);
  assert.equal(paidCalls, 0);
  assert.ok(files.has(`older-candles/${MINT}/${POOL}.json`));
  /* Read again: nothing asked. */
  await extend(MINT, POOL, READ);
  assert.equal(asked.length, 1);
});

test('after a restart the archive answers; the day the window slid is one page', async () => {
  const { store } = memoryStore();
  const mk = (keyless: (m: string, p: string, b: number) => Promise<ReturnType<typeof pageOf>>, now: number) =>
    createOlderHistory({ keyless, paid: null, budget: null, store, now: () => now, log: SILENT, waitMs: 1_000 });
  await mk(async (_m, _p, b) => pageOf(b), NOW)(MINT, POOL, READ);
  const asked: number[] = [];
  /* Next day: the keyless read starts a day later, so the kept days end a day short. */
  const tomorrow = READ.slice(1);
  const out = await mk(async (_m, _p, b) => (asked.push(b), pageOf(b)), NOW + DAY)(MINT, POOL, tomorrow);
  assert.equal(out.length, LIFE.length);
  assert.equal(asked.length, 1);
  const again: number[] = [];
  const out2 = await mk(async (_m, _p, b) => (again.push(b), pageOf(b)), NOW)(MINT, POOL, READ);
  assert.equal(out2.length, LIFE.length);
  assert.equal(again.length, 0);
});

test('keyless with nothing older: the paid key, once, under the budget; no budget left: the six months as they are', async () => {
  let paidCalls = 0;
  const paid = async (_m: string, _p: string, b: number) => (paidCalls++, pageOf(b));
  const budget = createGeckoBudget({ perMinute: 12, perDay: 12_000, now: () => NOW });
  const extend = createOlderHistory({ keyless: async () => [], paid, budget, store: null, now: () => NOW, log: SILENT, waitMs: 1_000 });
  const out = await extend(MINT, POOL, READ);
  assert.equal(out[0]?.t, BORN);
  assert.equal(paidCalls, 1);

  const spent = createGeckoBudget({ perMinute: 12, perDay: 0, now: () => NOW });
  const none = createOlderHistory({ keyless: async () => [], paid, budget: spent, store: null, now: () => NOW, log: SILENT, waitMs: 1_000 });
  const plain = await none(MINT, POOL, READ);
  assert.equal(plain.length, READ.length);
  assert.equal(paidCalls, 1);
});

test('a young coin and an outage cost nothing and change nothing', async () => {
  let calls = 0;
  const young = days(Date.UTC(2026, 9, 1), Date.UTC(2026, 11, 14));
  const extend = createOlderHistory({ keyless: async () => (calls++, Promise.reject(new Error('429'))), paid: null, budget: null, store: null, now: () => NOW, log: SILENT, waitMs: 1_000 });
  assert.equal((await extend(MINT, POOL, young)).length, young.length);
  assert.equal(calls, 0);
  assert.equal((await extend(MINT, POOL, READ)).length, READ.length);
  assert.equal(calls, 1);
  /* Not asked again on the next poll. */
  await extend(MINT, POOL, READ);
  assert.equal(calls, 1);
});

test('the launch curve\'s days before the pool are put in front, keyless only', async () => {
  const CURVE = 'curve-address';
  const curveDays = [day(BORN - 2 * DAY, 7), day(BORN - DAY, 8), day(BORN, 9)];
  const asked: string[] = [];
  const extend = createOlderHistory({
    keyless: async (_m, p, b) => (asked.push(p), p === CURVE ? curveDays.filter((c) => c.t <= b) : pageOf(b)),
    paid: null,
    budget: null,
    store: null,
    now: () => NOW,
    log: SILENT,
    waitMs: 1_000,
    earlierPool: () => CURVE,
  });
  const out = await extend(MINT, POOL, READ);
  assert.equal(out[0]?.t, BORN - 2 * DAY);
  assert.equal(out.length, LIFE.length + 2);
  assert.equal(out.find((c) => c.t === BORN)?.c, BORN / DAY, 'the pool\'s day stands on the day both traded');
  assert.deepEqual(asked, [POOL, CURVE]);
});

test('a slow fill never holds the read past waitMs', async () => {
  const extend = createOlderHistory({ keyless: () => new Promise(() => undefined), paid: null, budget: null, store: null, now: () => NOW, log: SILENT, waitMs: 50 });
  const started = Date.now();
  const out = await extend(MINT, POOL, READ);
  assert.equal(out.length, READ.length);
  assert.ok(Date.now() - started < 1_000);
});

const refused = (status?: number) => Object.assign(new Error('refused'), status === undefined ? {} : { status });

test('a quiet coin (nobody traded the days before the window): five polls, one keyless page', async () => {
  const quiet = LIFE.filter((c) => c.t < CUT - 3 * DAY || c.t >= CUT);
  let calls = 0;
  const extend = createOlderHistory({
    keyless: async (_m, _p, b) => (calls++, quiet.filter((c) => c.t <= b && c.t > b - 182 * DAY)),
    paid: null, budget: null, store: null, now: () => NOW, log: SILENT, waitMs: 1_000,
  });
  for (let i = 0; i < 5; i++) assert.equal((await extend(MINT, POOL, READ))[0]?.t, BORN);
  assert.equal(calls, 1);
});

test('held back, 429 and timeouts never spend the paid key; asked keyless again later', async () => {
  let paidCalls = 0;
  let keyless = 0;
  let now = NOW;
  for (const failure of [refused(), refused(429), refused(503)]) {
    const extend = createOlderHistory({
      keyless: async () => (keyless++, Promise.reject(failure)),
      paid: async (_m, _p, b) => (paidCalls++, pageOf(b)),
      budget: createGeckoBudget({ perMinute: 12, perDay: 12_000, now: () => now }),
      store: null, now: () => now, log: SILENT, waitMs: 1_000,
    });
    assert.equal((await extend(MINT, POOL, READ)).length, READ.length);
    await extend(MINT, POOL, READ);
    now += 61_000;
    await extend(MINT, POOL, READ);
  }
  assert.equal(paidCalls, 0);
  assert.equal(keyless, 6, 'once, not on the next poll, again after a minute');
});

test('a lasting refusal (403/404) goes to the paid key', async () => {
  assert.equal(lastingRefusal(refused(403)), true);
  assert.equal(lastingRefusal(refused(429)), false);
  assert.equal(lastingRefusal(refused()), false);
  let paidCalls = 0;
  const extend = createOlderHistory({
    keyless: async () => Promise.reject(refused(403)),
    paid: async (_m, _p, b) => (paidCalls++, pageOf(b)),
    budget: createGeckoBudget({ perMinute: 12, perDay: 12_000, now: () => NOW }),
    store: null, now: () => NOW, log: SILENT, waitMs: 1_000,
  });
  assert.equal((await extend(MINT, POOL, READ))[0]?.t, BORN);
  assert.equal(paidCalls, 1);
});

test('an unknown curve (404) or an empty one is "no curve days", never asked again; a 429 is asked again', async () => {
  let now = NOW;
  for (const [answer, expected] of [[refused(404), 1], [[], 1], [refused(429), 2]] as const) {
    let curveCalls = 0;
    const extend = createOlderHistory({
      keyless: async (_m, p, b) => (p === 'curve' ? (curveCalls++, Array.isArray(answer) ? [] : Promise.reject(answer)) : pageOf(b)),
      paid: null, budget: null, store: null, now: () => now, log: SILENT, waitMs: 1_000,
      earlierPool: () => 'curve',
    });
    for (let i = 0; i < 3; i++) await extend(MINT, POOL, READ);
    now += 61_000;
    await extend(MINT, POOL, READ);
    assert.equal(curveCalls, expected);
  }
});

test('the archive keeps `through`: after a restart a caught-up coin asks nothing', async () => {
  const { files, store } = memoryStore();
  await createOlderHistory({ keyless: async (_m, _p, b) => pageOf(b), paid: null, budget: null, store, now: () => NOW, log: SILENT, waitMs: 1_000 })(MINT, POOL, READ);
  assert.equal(JSON.parse(files.get(`older-candles/${MINT}/${POOL}.json`)!).through, CUT);
  let calls = 0;
  await createOlderHistory({ keyless: async () => (calls++, []), paid: null, budget: null, store, now: () => NOW, log: SILENT, waitMs: 1_000 })(MINT, POOL, READ);
  assert.equal(calls, 0);
});
