/**
 * CoinGecko first, ours the moment it cannot answer (gecko-primary.ts): per coin not per person, thirty a call,
 * never slower than `waitMs`, absences never a number, and the budget decides whether anything is asked.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createGeckoBudget } from './gecko-budget.ts';
import { createGeckoPrimary, readQuotes } from './gecko-primary.ts';

const PUMP = 'AbCdEfGhJkLmNpQrStUvWxYz123456789abcpump';
const OTHER = 'So11111111111111111111111111111111111111112';

function harness(opts: { perMinute?: number; reply?: (url: string) => Promise<Response> } = {}) {
  let now = 1_000_000;
  const urls: string[] = [];
  const reply = opts.reply ?? (async (url: string) => {
    if (url.includes('/tokens/multi/')) {
      const ids = decodeURIComponent(url.split('/tokens/multi/')[1] ?? '').split(',');
      return Response.json({ data: ids.map((address) => ({ attributes: { address, price_usd: '0.0001', market_cap_usd: null, fdv_usd: '100000' } })) });
    }
    return Response.json({ data: { attributes: { ohlcv_list: [[1_700_000_000, 1, 2, 0.5, 1.5, 10], [1_700_000_060, 1.5, 2, 1, 1.8, 5]] } } });
  });
  const budget = createGeckoBudget({ perMinute: opts.perMinute ?? 12, perDay: 1_000, now: () => now });
  const g = createGeckoPrimary({
    apiKey: 'k',
    fetch: (async (url: string) => {
      urls.push(url);
      return reply(url);
    }) as typeof fetch,
    now: () => now,
    log: { info: () => undefined },
    budget,
    timeoutMs: 1_000,
    waitMs: 200,
    quoteKeepMs: 60_000,
    absentKeepMs: 30_000,
    failKeepMs: 15_000,
    quoteLeave: 3,
    chartLeave: 0,
  });
  assert.ok(g !== null);
  return { g, urls, advance: (ms: number) => void (now += ms) };
}

test('no key: no CoinGecko reads at all', () => {
  const budget = createGeckoBudget({ perMinute: 12, perDay: 1, now: () => 0 });
  assert.equal(createGeckoPrimary({ apiKey: null, fetch, now: () => 0, log: { info: () => undefined }, budget, timeoutMs: 1, waitMs: 1, quoteKeepMs: 1, absentKeepMs: 1, failKeepMs: 1, quoteLeave: 0, chartLeave: 0 }), null);
});

test('a cap is market_cap_usd, else a launchpad coin’s fdv; never 0, and a coin without a price is left out', () => {
  const q = readQuotes({ data: [
    { attributes: { address: PUMP, price_usd: '0.0002', market_cap_usd: null, fdv_usd: '200000' } },
    { attributes: { address: OTHER, price_usd: '140', market_cap_usd: null, fdv_usd: '80000000000' } },
    { attributes: { address: 'dead', price_usd: '0', market_cap_usd: '5' } },
  ] }, 7);
  assert.deepEqual(q.get(PUMP), { priceUsd: 0.0002, capUsd: 200_000, at: 7 });
  assert.deepEqual(q.get(OTHER), { priceUsd: 140, capUsd: null, at: 7 });
  assert.equal(q.has('dead'), false);
});

test('quotes: thirty coins a call, each coin kept and shared, so a second screen asks nothing', async () => {
  const { g, urls } = harness();
  const mints = Array.from({ length: 45 }, (_, i) => `${'M'.repeat(30)}${String(i).padStart(4, '0')}pump`);
  const first = await g.quotes(mints);
  assert.equal(first.size, 45);
  assert.equal(urls.length, 2);
  const again = await g.quotes(mints.slice(0, 10));
  assert.equal(again.size, 10);
  assert.equal(urls.length, 2);
});

test('quotes leave room in the minute for a chart a person waits on', async () => {
  const { g, urls } = harness({ perMinute: 4 });
  for (let i = 0; i < 5; i++) await g.quotes([`${'Q'.repeat(36)}${i}pump`]);
  assert.equal(urls.length, 1);
  assert.notEqual(await g.candles(PUMP, 'pool1', '1m'), null);
});

test('a coin CoinGecko has not indexed is left out (ours answers) and asked again after absentKeepMs', async () => {
  const { g, urls, advance } = harness({ reply: async () => Response.json({ data: [] }) });
  assert.equal((await g.quotes([PUMP])).size, 0);
  assert.equal((await g.quotes([PUMP])).size, 0);
  assert.equal(urls.length, 1);
  advance(31_000);
  await g.quotes([PUMP]);
  assert.equal(urls.length, 2);
});

test('candles: a 404 pool is not drawn here; a refusal keeps the last answer', async () => {
  let mode: 'ok' | '404' | '500' = '404';
  const { g, advance } = harness({
    reply: async () => (mode === '404' ? new Response('', { status: 404 }) : mode === '500' ? new Response('', { status: 500 }) : Response.json({ data: { attributes: { ohlcv_list: [[1_700_000_000, 1, 2, 0.5, 1.5, 1]] } } })),
  });
  assert.equal(await g.candles(PUMP, 'pool1', '1m'), null);
  advance(31_000);
  mode = 'ok';
  assert.equal((await g.candles(PUMP, 'pool1', '1m'))?.length, 1);
  advance(61_000);
  mode = '500';
  assert.equal((await g.candles(PUMP, 'pool1', '1m'))?.length, 1);
});

test('candles: never waits past waitMs; the late answer is kept for the next poll', async () => {
  let release: () => void = () => undefined;
  const { g } = harness({
    reply: () => new Promise<Response>((resolve) => {
      release = () => resolve(Response.json({ data: { attributes: { ohlcv_list: [[1_700_000_000, 1, 2, 0.5, 1.5, 1]] } } }));
    }),
  });
  const started = Date.now();
  assert.equal(await g.candles(PUMP, 'pool1', '5m'), null);
  assert.ok(Date.now() - started < 1_000);
  release();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal((await g.candles(PUMP, 'pool1', '5m'))?.length, 1);
});

test('candles: 15m is built from the kept 5m answer, at no call of its own', async () => {
  const { g, urls } = harness();
  await g.candles(PUMP, 'pool1', '5m');
  const n = urls.length;
  assert.notEqual(await g.candles(PUMP, 'pool1', '15m'), null);
  assert.equal(urls.length, n);
});

test('a spent budget asks nothing and draws nothing', async () => {
  const { g, urls } = harness({ perMinute: 0 });
  assert.equal(await g.candles(PUMP, 'pool1', '1m'), null);
  assert.equal((await g.quotes([PUMP])).size, 0);
  assert.equal(urls.length, 0);
});

test('★ a long outage ages the last answer out to ours; it is never renewed as current by a failed ask', async () => {
  let fail = false;
  const { g, advance } = harness({
    reply: async (url) => {
      if (fail) return new Response('', { status: 500 });
      return Response.json({ data: [{ attributes: { address: decodeURIComponent(url.split('/tokens/multi/')[1] ?? ''), price_usd: '1', market_cap_usd: '1000' } }] });
    },
  });
  assert.equal((await g.quotes([PUMP])).size, 1);
  fail = true;
  for (let i = 0; i < 25; i++) {
    advance(16_000);
    await g.quotes([PUMP]);
  }
  assert.equal((await g.quotes([PUMP])).size, 0, 'past five keeps of its own age, ours answers');
});

test('a coin never listed is asked less often each time', async () => {
  const { g, urls, advance } = harness({ reply: async () => Response.json({ data: [] }) });
  await g.quotes([PUMP]);
  advance(31_000);
  await g.quotes([PUMP]);
  advance(31_000);
  await g.quotes([PUMP]);
  assert.equal(urls.length, 2, 'the second absence waits a minute');
  advance(30_000);
  await g.quotes([PUMP]);
  assert.equal(urls.length, 3);
});

test('coins asked apart within the batch window go out in one call', async () => {
  const { g, urls } = harness();
  await Promise.all([g.quotes([`${'A'.repeat(36)}1pump`]), g.quotes([`${'A'.repeat(36)}2pump`]), g.quotes([`${'A'.repeat(36)}3pump`])]);
  assert.equal(urls.length, 1);
});
