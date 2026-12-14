/**
 * CoinGecko's live price stream (gecko-stream.ts): which coins start and stop streaming (a closed page
 * stops, the cap holds, the coins already streaming keep their place), what a stream message is read as
 * (never a price of 0), and the socket's life against a fake: the key in a header, coins set only once
 * the channel is confirmed, the socket closed when nothing is wanted or the day's budget is spent, and a
 * tick not renewed served no longer. No network.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createGeckoStream, planStream, tickOf, type StreamSocket } from './gecko-stream.ts';
import { createDaySpend, type SpendStore } from './day-spend.ts';
import { SILENT } from './log.ts';

const PUNCH = 'NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump';
const DOOM = 'ENJWvWhje5rgKTpuQQZQq1zQG8QKVmr7mWbZSH6npump';
const T0 = 1_800_000_000_000;
/* A message as CoinGecko sent it for $Punch on 2026-12-14. */
const PUNCH_TICK = { c: 'G1', m: 1817951.8397618262, n: 'solana', p: 0.0018185423298039303, pa: 'A6KHMiFzn9AM7VKBtVP4fZNY9bCo2jP63R9dphaW1vrq', pp: -9.91, r: 299021.4749, t: 1797270150, ta: PUNCH, tr: 280682.2, v: 3539702.1 };

test('tickOf: CoinGecko\'s price and cap at its own time; anything else is no tick', () => {
  assert.deepEqual(tickOf(PUNCH_TICK), { mint: PUNCH, tick: { priceUsd: 0.0018185423298039303, capUsd: 1817951.8397618262, at: 1_797_270_150_000 } });
  assert.deepEqual(tickOf({ ...PUNCH_TICK, m: null })?.tick.capUsd, null, 'a missing cap stays missing');
  assert.equal(tickOf({ ...PUNCH_TICK, p: 0 }), null, 'a price of 0 is never a price');
  assert.equal(tickOf({ ...PUNCH_TICK, p: null }), null);
  assert.equal(tickOf({ ...PUNCH_TICK, n: 'bsc' }), null);
  assert.equal(tickOf({ ...PUNCH_TICK, t: undefined }), null);
  assert.equal(tickOf({ type: 'ping', message: 1797270158 }), null);
  assert.equal(tickOf(null), null);
});

test('planStream: a closed page stops, the cap holds, streaming coins keep their place, the newest asks fill the rest', () => {
  const limits = { idleMs: 60_000, max: 2 };
  const wanted = new Map([[PUNCH, T0 - 10_000], [DOOM, T0 - 5_000], ['C', T0 - 1_000], ['OLD', T0 - 61_000]]);
  assert.deepEqual(planStream(new Set(), wanted, T0, limits), { add: ['C', DOOM], drop: [] });
  assert.deepEqual(planStream(new Set([PUNCH]), wanted, T0, limits), { add: ['C'], drop: [] }, 'PUNCH keeps its place over an older-asked DOOM');
  assert.deepEqual(planStream(new Set([PUNCH, 'OLD']), wanted, T0, limits), { add: ['C'], drop: ['OLD'] });
  assert.deepEqual(planStream(new Set([PUNCH, DOOM]), wanted, T0, limits), { add: [], drop: [] }, 'full: a new coin waits');
  assert.deepEqual(planStream(new Set(['GONE']), new Map(), T0, limits), { add: [], drop: ['GONE'] });
});

function fakeSocket() {
  const sent: unknown[] = [];
  const opened: { url: string; headers: Readonly<Record<string, string>> }[] = [];
  let closed = 0;
  let current: StreamSocket | null = null;
  const connect = (url: string, headers: Readonly<Record<string, string>>): StreamSocket => {
    opened.push({ url, headers });
    current = { onopen: null, onmessage: null, onclose: null, onerror: null, send: (d) => void sent.push(JSON.parse(d)), close: () => void (closed += 1) };
    return current;
  };
  const say = (msg: unknown) => current?.onmessage?.({ data: JSON.stringify(msg) });
  return { sent, opened, connect, say, closedCount: () => closed };
}

const tokensOf = (sent: unknown[], action: string): string[][] =>
  sent.flatMap((m) => {
    const d = (m as { data?: string }).data;
    if (d === undefined) return [];
    const j = JSON.parse(d) as { action: string; 'network_id:token_addresses': string[] };
    return j.action === action ? [j['network_id:token_addresses']] : [];
  });

test('★ the stream: key in a header, coins set once the channel is confirmed, a tick served while fresh, closed once nothing is wanted', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  let now = T0;
  const f = fakeSocket();
  const day = createDaySpend({ store: null, now: () => now, log: SILENT, saveEveryMs: 30_000, prefix: 'p' }).counter('stream');
  const s = createGeckoStream({ apiKey: 'k3y', now: () => now, log: SILENT, connect: f.connect, max: 10, idleMs: 60_000, freshMs: 120_000, perDay: 1_000, day });
  s.want(PUNCH);
  assert.equal(f.opened.length, 1);
  assert.equal(f.opened[0]!.url.includes('k3y'), false, 'the key never rides in the URL');
  assert.deepEqual(f.opened[0]!.headers, { 'x-cg-pro-api-key': 'k3y' });
  assert.equal(f.sent.length, 0, 'nothing sent before the welcome');
  f.say({ type: 'welcome', sid: 'x' });
  assert.deepEqual(f.sent[0], { command: 'subscribe', identifier: '{"channel":"OnchainSimpleTokenPrice"}' });
  f.say({ type: 'confirm_subscription', identifier: '{"channel":"OnchainSimpleTokenPrice"}' });
  assert.deepEqual(tokensOf(f.sent, 'set_tokens'), [[`solana:${PUNCH}`]]);
  assert.equal(s.latest(PUNCH), null, 'no tick yet');
  f.say(PUNCH_TICK);
  assert.equal(s.latest(PUNCH)?.priceUsd, PUNCH_TICK.p);
  now += 119_000;
  assert.equal(s.latest(PUNCH)?.at, 1_797_270_150_000);
  now += 2_000;
  assert.equal(s.latest(PUNCH), null, 'a tick not renewed is not served');
  /* PUNCH's page closed two minutes ago: a new coin's ask stops it and starts the new one. */
  s.want(DOOM);
  assert.deepEqual(tokensOf(f.sent, 'unset_tokens'), [[`solana:${PUNCH}`]]);
  assert.deepEqual(tokensOf(f.sent, 'set_tokens'), [[`solana:${PUNCH}`], [`solana:${DOOM}`]]);
  assert.equal(f.closedCount(), 0);
  /* DOOM's page closes too: the next look-over closes the socket. */
  now += 61_000;
  t.mock.timers.tick(5_000);
  assert.equal(f.closedCount(), 1, 'nothing wanted: the socket is closed');
  s.stop();
});

test('★ past the day\'s budget the socket closes until the next UTC day; every message counts', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  let now = T0;
  const f = fakeSocket();
  const day = createDaySpend({ store: null, now: () => now, log: SILENT, saveEveryMs: 30_000, prefix: 'p' }).counter('stream');
  const s = createGeckoStream({ apiKey: 'k3y', now: () => now, log: SILENT, connect: f.connect, max: 10, idleMs: 60_000, freshMs: 120_000, perDay: 4, day });
  s.want(PUNCH);
  f.say({ type: 'welcome' });
  f.say({ type: 'confirm_subscription' });
  f.say(PUNCH_TICK);
  f.say({ type: 'ping', message: 1 });
  assert.equal(f.closedCount(), 1, 'four messages: the day is spent');
  s.want(DOOM);
  assert.equal(f.opened.length, 1, 'not reopened the same day');
  now += 86_400_000;
  s.want(DOOM);
  assert.equal(f.opened.length, 2, 'a new day opens it again');
  s.stop();
});

test('no key: nothing is ever opened', () => {
  const f = fakeSocket();
  const day = createDaySpend({ store: null, now: () => T0, log: SILENT, saveEveryMs: 30_000, prefix: 'p' }).counter('stream');
  const s = createGeckoStream({ apiKey: null, now: () => T0, log: SILENT, connect: f.connect, max: 10, idleMs: 60_000, freshMs: 120_000, perDay: 1_000, day });
  s.want(PUNCH);
  assert.equal(f.opened.length, 0);
  assert.equal(s.latest(PUNCH), null);
});

test('★ a restart does not hand out a fresh day: the socket stays shut until the day\'s spend is read, and a spent day stays spent', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  let release: (v: string | null) => void = () => undefined;
  const store: SpendStore = { get: () => new Promise((r) => { release = r; }), put: async () => undefined };
  const f = fakeSocket();
  const day = createDaySpend({ store, now: () => T0, log: SILENT, saveEveryMs: 30_000, prefix: 'gecko-spend' }).counter('stream');
  const s = createGeckoStream({ apiKey: 'k3y', now: () => T0, log: SILENT, connect: f.connect, max: 10, idleMs: 60_000, freshMs: 120_000, perDay: 15_000, day });
  s.want(PUNCH);
  assert.equal(f.opened.length, 0, 'not opened before the day is read');
  release(JSON.stringify({ stream: 15_000, rest: 300 }));
  await Promise.resolve();
  await Promise.resolve();
  t.mock.timers.tick(5_000);
  assert.equal(f.opened.length, 0, 'the day was spent before the restart: still shut');
  s.stop();
});
