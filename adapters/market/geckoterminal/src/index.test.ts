/**
 * The source, with its fetch replaced by recorded replies: one coin's pool, candles and trades
 * in one call each, kept so a second look costs nothing, and the last good answer served when
 * the vendor refuses.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { GRADUATED_MINT, OHLCV_5M, POOLS, TRADES } from './__fixtures__/replies.ts';
import { BASE_URLS, geckoterminal } from './index.ts';

function source(fail = { now: false }) {
  const asked: string[] = [];
  let now = 1_000_000;
  const fetch = (async (url: string) => {
    asked.push(url);
    if (fail.now) return new Response('slow down', { status: 429 });
    const body = url.includes('/tokens/') ? POOLS : url.includes('/ohlcv/') ? OHLCV_5M : TRADES;
    return new Response(JSON.stringify(body), { status: 200 });
  }) as unknown as typeof globalThis.fetch;
  const market = geckoterminal({ baseUrl: 'https://gecko.invalid/api/v2', fetch, timeoutMs: 1_000, now: () => now });
  return { market, asked, advance: (ms: number) => (now += ms) };
}

test('★ one coin: its pool, candles (priced as OUR coin) and trades, one call each', async () => {
  const { market, asked } = source();
  const coin = await market.coin(GRADUATED_MINT, '5m');
  assert.equal(coin.pool?.dex, 'pumpswap');
  assert.equal(coin.candles?.length, 5);
  assert.equal(asked.length, 3);
  assert.ok(asked.some((u) => u.includes(`/ohlcv/minute?aggregate=5&limit=1000&token=${GRADUATED_MINT}`)), 'the candle request names our coin');
});

test('★ 15m and 4h are built from the 5m and 1h reads: no request of their own, and one read serves both views', async () => {
  const { market, asked } = source();
  const fine = await market.coin(GRADUATED_MINT, '15m');
  assert.ok(asked.some((u) => u.includes('/ohlcv/minute?aggregate=5&')), '15m asks the 5m candles');
  assert.ok(!asked.some((u) => u.includes('aggregate=15')), 'never the vendor\'s 15m');
  assert.ok((fine.candles?.length ?? 0) > 0);
  for (const c of fine.candles ?? []) assert.equal(c.t % (15 * 60_000), 0, 'each candle starts on a quarter hour');
  const before = asked.length;
  const five = await market.coin(GRADUATED_MINT, '5m');
  assert.equal(five.candles?.length, 5);
  assert.equal(asked.filter((u) => u.includes('/ohlcv/')).length, 1, 'the 5m view reuses the read the 15m view made');
  assert.equal(asked.length, before, 'nothing is read again');
  await market.coin(GRADUATED_MINT, '4h');
  assert.ok(asked.some((u) => u.includes('/ohlcv/hour?aggregate=1&')) && !asked.some((u) => u.includes('aggregate=4')), '4h asks the 1h candles');
});

test('★ candles and trades fail apart: a refusal of one never costs the other', async () => {
  let refuseTrades = false;
  const fetch = (async (url: string) => {
    if (refuseTrades && url.includes('/trades')) return new Response('slow down', { status: 429 });
    const body = url.includes('/tokens/') ? POOLS : url.includes('/ohlcv/') ? OHLCV_5M : TRADES;
    return new Response(JSON.stringify(body), { status: 200 });
  }) as unknown as typeof globalThis.fetch;
  refuseTrades = true;
  const coin = await geckoterminal({ baseUrl: 'https://gecko.invalid', fetch, timeoutMs: 1_000, now: () => 1 }).coin(GRADUATED_MINT, '5m');
  assert.equal(coin.candles?.length, 5);
  assert.equal(coin.trades, null, 'unread, never an empty tape');
});

test('★ it stays under the free limit: past 25 requests a minute, nothing more is sent', async () => {
  let sent = 0;
  const fetch = (async (url: string) => {
    sent += 1;
    return new Response(JSON.stringify(url.includes('/tokens/') ? POOLS : url.includes('/ohlcv/') ? OHLCV_5M : TRADES), { status: 200 });
  }) as unknown as typeof globalThis.fetch;
  const market = geckoterminal({ baseUrl: 'https://gecko.invalid', fetch, timeoutMs: 1_000, now: () => 1 });
  let heldBack = 0;
  for (let i = 0; i < 30; i++) await market.coin(`Mint${i}`, '5m').catch(() => (heldBack += 1));
  assert.equal(sent, 25);
  assert.ok(heldBack > 0, 'a coin with nothing kept, past the cap, is unavailable rather than sent');
});

test('★ a person before a round of reading ahead: background reads stop at half the minute, a person still gets the rest', async () => {
  let sent = 0;
  const fetch = (async (url: string) => {
    sent += 1;
    return new Response(JSON.stringify(url.includes('/tokens/') ? POOLS : url.includes('/ohlcv/') ? OHLCV_5M : TRADES), { status: 200 });
  }) as unknown as typeof globalThis.fetch;
  const market = geckoterminal({ baseUrl: 'https://gecko.invalid', fetch, timeoutMs: 1_000, now: () => 1 });
  for (let i = 0; i < 30; i++) await market.coin(`Ahead${i}`, '5m', { background: true }).catch(() => undefined);
  assert.equal(sent, 12, 'the read-ahead spends at most half of the free 25');
  const opened = await market.coin(GRADUATED_MINT, '5m');
  assert.equal(sent, 13, 'the coin somebody opens is still sent (its pool; the fixture pool\'s candles and trades are kept)');
  assert.notEqual(opened.candles, null);
  assert.notEqual(opened.trades, null);
});

test('★ a pool finder, when set, names the coin\'s pool: this vendor is asked for candles and trades only', async () => {
  const asked: string[] = [];
  const fetch = (async (url: string) => {
    asked.push(url);
    return new Response(JSON.stringify(url.includes('/tokens/') ? POOLS : url.includes('/ohlcv/') ? OHLCV_5M : TRADES), { status: 200 });
  }) as unknown as typeof globalThis.fetch;
  const found = { address: 'PoolFromElsewhere', dex: 'pumpswap', reserveUsd: 1_000 };
  const market = geckoterminal({ baseUrl: 'https://gecko.invalid', fetch, timeoutMs: 1_000, now: () => 1, poolOf: async () => found });
  const coin = await market.coin(GRADUATED_MINT, '5m');
  assert.equal(coin.pool?.address, 'PoolFromElsewhere');
  assert.equal(asked.some((u) => u.includes('/tokens/')), false, 'no pool lookup here');
  assert.ok(asked.some((u) => u.includes('/pools/PoolFromElsewhere/ohlcv/')));
  assert.ok(asked.some((u) => u.includes('/pools/PoolFromElsewhere/trades')));
  assert.equal((await market.pool('OtherMint'))?.address, 'PoolFromElsewhere', '`pool` asks it too');
});

test('★ the pool finder failing or naming no pool: this vendor finds the pool, as before', async () => {
  for (const poolOf of [async () => { throw new Error('down'); }, async () => null]) {
    const asked: string[] = [];
    const fetch = (async (url: string) => {
      asked.push(url);
      return new Response(JSON.stringify(url.includes('/tokens/') ? POOLS : url.includes('/ohlcv/') ? OHLCV_5M : TRADES), { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    const coin = await geckoterminal({ baseUrl: 'https://gecko.invalid', fetch, timeoutMs: 1_000, now: () => 1, poolOf }).coin(GRADUATED_MINT, '5m');
    assert.equal(coin.pool?.dex, 'pumpswap');
    assert.ok(asked.some((u) => u.includes('/tokens/')));
  }
});

test('history keeps this vendor\'s own pool, whatever finder is set', async () => {
  const asked: string[] = [];
  const fetch = (async (url: string) => {
    asked.push(url);
    return new Response(JSON.stringify(url.includes('/tokens/') ? POOLS : OHLCV_5M), { status: 200 });
  }) as unknown as typeof globalThis.fetch;
  await geckoterminal({ baseUrl: 'https://gecko.invalid', fetch, timeoutMs: 1_000, now: () => 1, poolOf: async () => ({ address: 'Elsewhere', dex: 'x', reserveUsd: 1 }) }).history(GRADUATED_MINT, 1_000_000, 1, 10);
  assert.ok(asked.some((u) => u.includes('/tokens/')));
  assert.equal(asked.some((u) => u.includes('Elsewhere')), false);
});

test('★ with a key, the same paths go to CoinGecko\'s on-chain API with the key in a header; without one, none is sent', async () => {
  const seen: { url: string; headers: Record<string, string> }[] = [];
  const fetch = (async (url: string, init: { headers: Record<string, string> }) => {
    seen.push({ url, headers: init.headers });
    return new Response(JSON.stringify(url.includes('/tokens/') ? POOLS : url.includes('/ohlcv/') ? OHLCV_5M : TRADES), { status: 200 });
  }) as unknown as typeof globalThis.fetch;
  await geckoterminal({ plan: 'pro', apiKey: 'cg-key', baseUrl: BASE_URLS.pro, fetch, timeoutMs: 1_000, now: () => 1 }).coin(GRADUATED_MINT, '5m');
  assert.ok(seen[0]?.url.startsWith('https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/'));
  assert.equal(seen[0]?.headers['x-cg-pro-api-key'], 'cg-key');
  seen.length = 0;
  await geckoterminal({ plan: 'pro', apiKey: '', baseUrl: BASE_URLS.free, fetch, timeoutMs: 1_000, now: () => 1 }).coin(GRADUATED_MINT, '5m');
  assert.equal(Object.keys(seen[0]?.headers ?? {}).some((h) => h.startsWith('x-cg')), false, 'a plan with no key is the free API, and sends no key');
});

test('★ a second look inside the keep time costs nothing; a refusal serves the last good answer', async () => {
  const fail = { now: false };
  const { market, asked, advance } = source(fail);
  await market.coin(GRADUATED_MINT, '5m');
  await market.coin(GRADUATED_MINT, '5m');
  assert.equal(asked.length, 3, 'kept');
  advance(60_000);
  fail.now = true;
  const coin = await market.coin(GRADUATED_MINT, '5m');
  assert.equal(coin.candles?.length, 5, 'the vendor refused; the last good candles were served');
});

test('★ past the keep time the last answer comes back at once, and a fresh one is fetched behind it', async () => {
  const { market, asked, advance } = source();
  await market.coin(GRADUATED_MINT, '5m');
  const first = asked.length;
  advance(60_000);
  const coin = await market.coin(GRADUATED_MINT, '5m');
  assert.equal(coin.candles?.length, 5, 'served from the last answer');
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(asked.length > first, 'refreshed in the background');
});

test("★ a call's minutes: one request on the pool the caller holds, ending where it says (0174)", async () => {
  const { market, asked } = source();
  const r = await market.minutes(GRADUATED_MINT, 1_762_000_000_000, { poolAddress: 'PoolKnown' });
  assert.equal(r.pool, 'PoolKnown');
  assert.deepEqual(asked, [`https://gecko.invalid/api/v2/networks/solana/pools/PoolKnown/ohlcv/minute?aggregate=1&before_timestamp=1762000000&limit=1000&token=${GRADUATED_MINT}&currency=usd`]);
  const looked = source();
  await looked.market.minutes(GRADUATED_MINT, 1_762_000_000_000);
  assert.equal(looked.asked.length, 2, 'without a pool: its pool, then its minutes');
});

test("★ a pool's days before a time: one request on that pool, the day holding it, the vendor's thousand (older-history.ts)", async () => {
  const { market, asked } = source();
  await market.daysBefore(GRADUATED_MINT, 'PoolKnown', 1_781_481_599_000);
  assert.deepEqual(asked, [`https://gecko.invalid/api/v2/networks/solana/pools/PoolKnown/ohlcv/day?aggregate=1&limit=1000&before_timestamp=1781481599&token=${GRADUATED_MINT}&currency=usd`]);
});
