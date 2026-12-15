/**
 * What the token page is told about the chart's pool: the token on its other side (and whether it
 * is a tokenised stock), the dex by name, and its liquidity; and the coin's own name as the market
 * lists it. Pure, against hand-built pools; the route is exercised in routes.test.ts.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { coinOf, pairOf, tokenisedStock } from './market.ts';

const LAURA = 'Cg9zDsrNUzkm7cUgrXyv5TaKpbH5dpnr4E7pFAZYpump';
const MSTRX = { address: 'XsP7xzNPvEHS1m6qfanPUGjNmdnmsLKEoNAnHjdxxyZ', symbol: 'MSTRx', name: 'MicroStrategy xStock', imageUrl: 'https://img.example/mstr.png' };
const SOL = { address: 'So11111111111111111111111111111111111111112', symbol: 'SOL', name: 'Wrapped SOL', imageUrl: null };
const LAURA_SIDE = { address: LAURA, symbol: 'Laura', name: 'Forever Laura', imageUrl: null };

test('★ Laura on PumpSwap: paired with MSTRx, a stock, with the pool\'s reserve as its liquidity', () => {
  const pair = pairOf({ address: 'Fv44', dex: 'pumpswap', dexName: 'PumpSwap', reserveUsd: 17_471.85, base: LAURA_SIDE, quote: MSTRX }, LAURA);
  assert.deepEqual(pair.token, { address: MSTRX.address, ticker: 'MSTRx', name: 'MicroStrategy xStock', imageUrl: MSTRX.imageUrl, stock: true });
  assert.deepEqual(pair.venue, { name: 'PumpSwap', launchpad: true, url: `https://pump.fun/coin/${LAURA}` });
  assert.deepEqual(pair.liquidityUsd, { v: 17_471.85 });
  assert.deepEqual(coinOf({ address: 'Fv44', dex: 'pumpswap', reserveUsd: 1, base: LAURA_SIDE, quote: MSTRX }, LAURA), { ticker: 'Laura', name: 'Forever Laura' });
});

test('a pool off the launchpad links to the pool on the explorer; a SOL pair is no stock', () => {
  const pair = pairOf({ address: 'Pool9', dex: 'meteora', dexName: 'Meteora', reserveUsd: 195.7, base: LAURA_SIDE, quote: SOL }, LAURA);
  assert.equal(pair.token?.stock, false);
  assert.equal(pair.token?.ticker, 'SOL');
  assert.deepEqual(pair.venue, { name: 'Meteora', launchpad: false, url: 'https://solscan.io/account/Pool9' });
});

test('★ an absent liquidity is a reason, never 0: unreported reserve, and a curve\'s reserve is not liquidity', () => {
  assert.deepEqual(pairOf({ address: 'P', dex: 'pumpswap', reserveUsd: null, base: LAURA_SIDE, quote: SOL }, LAURA).liquidityUsd, { v: null, why: 'not_reported' });
  assert.deepEqual(pairOf({ address: 'C', dex: 'pump-fun', reserveUsd: 4_000, base: LAURA_SIDE, quote: SOL }, LAURA).liquidityUsd, { v: null, why: 'not_reported' });
});

test('a pool whose sides were not included pairs the coin with nothing and names it nothing', () => {
  const pool = { address: 'P', dex: 'pumpswap', reserveUsd: 10 };
  assert.equal(pairOf(pool, LAURA).token, null);
  assert.equal(pairOf(pool, LAURA).venue.name, null);
  assert.equal(coinOf(pool, LAURA), null);
  assert.equal(coinOf(null, LAURA), null);
});

test('a tokenised stock is named so in both its name and its symbol', () => {
  assert.equal(tokenisedStock('MSTRx', 'MicroStrategy xStock'), true);
  assert.equal(tokenisedStock('NVDAx', 'NVIDIA xStock'), true);
  assert.equal(tokenisedStock('TSLAon', 'Tesla (Ondo Tokenized)'), true);
  assert.equal(tokenisedStock('XSTOCK', 'xStock'), false, 'a meme named xStock with a plain ticker');
  assert.equal(tokenisedStock('MSTRx', 'Junior USD*'), false);
  assert.equal(tokenisedStock(null, 'MicroStrategy xStock'), false);
  assert.equal(tokenisedStock('SOL', 'Wrapped SOL'), false);
});

test('★ served from our own data, the reply has the same shape, and the market source is not asked', async () => {
  const NOW = Date.now();
  const { coinMarket, ASSET_SQL } = await import('./market.ts');
  const { CHART_SQL, CANDLES_SQL } = await import('./own-market.ts');
  const db = {
    query: async (sql: string) => {
      if (sql === ASSET_SQL) return [{ chain: 'solana', address: LAURA }];
      if (sql === CHART_SQL) return [{ recorded_from: NOW - 600_000, from_launch: true, pool: 'pump', pool_address: 'curve1', quote_mint: SOL.address, symbol: 'Laura', name: 'Forever Laura', image_uri: null }];
      if (sql === CANDLES_SQL) return [{ t: NOW - 120_000, o: 1, h: 2, l: 0.5, c: 1.5 }];
      if (sql.includes('coin_hour_history')) return [];
      throw new Error('unexpected');
    },
  };
  let asked = 0;
  const trade = { tx: 's1', side: 'buy' as const, tokenAmount: 10, usd: null, priceUsd: 0.1, at: NOW - 1000, maker: 'w1' };
  const r = await coinMarket(`solana:${LAURA}`, '1m', {
    db: db as never,
    log: { info: () => undefined, error: () => undefined } as never,
    market: { coin: async () => { asked += 1; throw new Error('not asked'); }, pool: async () => null },
    curveProgress: async () => 0.42,
    heldTrades: async () => ({ held: true, whole: true, trades: [trade] }),
  });
  assert.equal(asked, 0);
  const body = JSON.parse(r!.body);
  assert.deepEqual(Object.keys(body), ['kind', 'timeframe', 'venue', 'candles', 'chartFrom', 'trades', 'curveProgress', 'pair', 'coin', 'drawnBy', 'live', 'quote', 'poolAddress']);
  assert.equal(body.chartFrom, null, 'recorded from launch: the chart says nothing about where it starts');
  assert.deepEqual(body.drawnBy, { candles: 'ours', trades: 'ours' }, 'no market source credit under a chart we drew');
  assert.equal(body.venue, 'curve');
  assert.deepEqual(body.curveProgress, { v: 0.42 });
  assert.deepEqual(body.trades[0], { tx: 's1', side: 'buy', tokenAmount: { v: 10 }, usd: { v: null, why: 'not_reported' }, priceUsd: { v: 0.1 }, at: { at: NOW - 1000 }, maker: 'w1' });
  assert.deepEqual(body.coin, { ticker: 'Laura', name: 'Forever Laura' });
  assert.equal(body.pair.token.ticker, 'SOL');
});

test('★ an older coin our candles do not cover is drawn by `olderCoins` (the free source), never the paid one', async () => {
  const { coinMarket, ASSET_SQL } = await import('./market.ts');
  const { CHART_SQL } = await import('./own-market.ts');
  const db = {
    query: async (sql: string) => {
      if (sql === ASSET_SQL) return [{ chain: 'solana', address: LAURA }];
      if (sql === CHART_SQL) return [];
      throw new Error('unexpected');
    },
  };
  const asked: string[] = [];
  const reply = { pool: null, candles: [{ t: 1, o: 1, h: 1, l: 1, c: 1 }], trades: [] };
  const r = await coinMarket(`solana:${LAURA}`, '1h', {
    db: db as never,
    log: { info: () => undefined, error: () => undefined } as never,
    market: { coin: async () => { asked.push('paid'); return reply as never; }, pool: async () => null },
    olderCoins: { coin: async () => { asked.push('free'); return reply as never; } },
    curveProgress: null,
    heldTrades: async () => ({ held: false, whole: false, trades: [] }),
  });
  assert.deepEqual(asked, ['free']);
  assert.deepEqual(JSON.parse(r!.body).drawnBy, { candles: 'market', trades: 'market' }, 'the market source drew it: the page credits it');
});

test('★ a coin the market source charts has its other views read behind the one asked for, in the background, once', async () => {
  const { coinMarket, readAheadAt } = await import('./market.ts');
  readAheadAt.clear();
  const db = { query: async (sql: string) => (sql.includes('public.asset') ? [{ chain: 'solana', address: LAURA }] : []) };
  const asked: { tf: string; background: boolean }[] = [];
  const deps = {
    db: db as never,
    log: { info: () => undefined, error: () => undefined } as never,
    market: { coin: async (_m: string, tf: string, o?: { background?: boolean }) => { asked.push({ tf, background: o?.background === true }); return { pool: null, candles: [], trades: [] } as never; }, pool: async () => null },
    curveProgress: null,
    heldTrades: async () => ({ held: false as const }),
    readAhead: true,
  };
  await coinMarket(`solana:${LAURA}`, '1h', deps);
  await new Promise((r) => setTimeout(r, 600));
  assert.deepEqual(asked, [{ tf: '1h', background: false }, { tf: '1m', background: true }, { tf: '5m', background: true }, { tf: '1D', background: true }]);
  await coinMarket(`solana:${LAURA}`, '1h', deps);
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(asked.length, 5, 'the page re-reading every few seconds sends no second round');
});

test('★ a coin the market source has nothing for (quoted in a token it does not price: DOOM in AMC) is charted from our own recording, labelled where it starts, with its trades', async () => {
  const NOW = Date.now();
  const { coinMarket, ASSET_SQL } = await import('./market.ts');
  const { CHART_SQL, CANDLES_SQL } = await import('./own-market.ts');
  const AMC = 'AMC1qwR9KhiyrQBRPrxnfo4JfMeMZqEBvt5tgTytNNoc';
  const db = {
    query: async (sql: string) => {
      if (sql === ASSET_SQL) return [{ chain: 'solana', address: LAURA }];
      if (sql === CHART_SQL) return [{ recorded_from: NOW - 86_400_000, from_launch: true, pool: 'pump-amm', pool_address: 'poolAmc', quote_mint: AMC, symbol: 'DOOM', name: 'Doom', image_uri: null }];
      if (sql === CANDLES_SQL) return [{ t: NOW - 180_000, o: 1, h: 2, l: 0.5, c: 1.5 }, { t: NOW - 120_000, o: 1.5, h: 2, l: 1, c: 1.8 }];
      if (sql.includes('coin_hour_history')) return [];
      throw new Error('unexpected');
    },
  };
  const pool = { address: 'poolAmc', dex: 'pumpswap', dexName: 'PumpSwap', reserveUsd: 35_000, base: { address: LAURA, symbol: 'DOOM', name: 'Doom', imageUrl: null }, quote: { address: AMC, symbol: 'AMC', name: 'AMC', imageUrl: null } };
  const trade = { tx: 's1', side: 'buy' as const, tokenAmount: 10, usd: 3, priceUsd: 0.3, at: NOW - 1000, maker: 'w1' };
  const r = await coinMarket(`solana:${LAURA}`, '1m', {
    db: db as never,
    log: { info: () => undefined, error: () => undefined } as never,
    market: { coin: async () => ({ pool, candles: [], trades: [] }) as never, pool: async () => pool as never },
    curveProgress: null,
    heldTrades: async () => ({ held: true, whole: false, trades: [trade] }),
  });
  const body = JSON.parse(r!.body);
  assert.equal(body.candles.length, 2);
  assert.deepEqual(body.chartFrom, { at: NOW - 180_000 }, 'labelled from our first priced candle, never the coin\'s launch');
  assert.equal(body.trades.length, 1, 'its trades, never "No trades yet"');
  assert.equal(body.poolAddress, 'poolAmc');
});

test('a coin quoted in a token the market source DOES price is still drawn by the market source', async () => {
  const NOW = Date.now();
  const { coinMarket, ASSET_SQL } = await import('./market.ts');
  const { CHART_SQL } = await import('./own-market.ts');
  const db = { query: async (sql: string) => (sql === ASSET_SQL ? [{ chain: 'solana', address: LAURA }] : sql === CHART_SQL ? [{ recorded_from: NOW - 1, from_launch: true, quote_mint: 'MSFTx' }] : []) };
  const r = await coinMarket(`solana:${LAURA}`, '1m', {
    db: db as never,
    log: { info: () => undefined, error: () => undefined } as never,
    market: { coin: async () => ({ pool: null, candles: [{ t: 1, o: 1, h: 1, l: 1, c: 1 }], trades: [] }) as never, pool: async () => null },
    curveProgress: null,
    heldTrades: async () => ({ held: true, whole: false, trades: [] }),
  });
  assert.equal(JSON.parse(r!.body).candles.length, 1);
  assert.equal(JSON.parse(r!.body).chartFrom, null);
});

test('★ an older coin our recording joined mid-life: our chart, labelled where it starts, when the source is slow or fails', async () => {
  const NOW = Date.now();
  const { coinMarket, ASSET_SQL } = await import('./market.ts');
  const { CHART_SQL, CANDLES_SQL } = await import('./own-market.ts');
  const from = NOW - 2 * 3_600_000;
  const db = {
    query: async (sql: string) => {
      if (sql === ASSET_SQL) return [{ chain: 'solana', address: LAURA }];
      if (sql === CHART_SQL) return [{ recorded_from: from, from_launch: false, pool: 'pump-amm', pool_address: 'pool1', quote_mint: SOL.address, symbol: 'Laura', name: 'Forever Laura', image_uri: null }];
      if (sql === CANDLES_SQL) return [{ t: NOW - 120_000, o: 1, h: 2, l: 0.5, c: 1.5 }];
      if (sql.includes('coin_hour_history')) return [];
      throw new Error('unexpected');
    },
  };
  const trade = { tx: 's1', side: 'buy' as const, tokenAmount: 10, usd: null, priceUsd: 0.1, at: NOW - 1000, maker: 'w1' };
  const r = await coinMarket(`solana:${LAURA}`, '1D', {
    db: db as never,
    log: { info: () => undefined, error: () => undefined } as never,
    market: { coin: async () => { throw new Error('refused'); }, pool: async () => null },
    curveProgress: null,
    heldTrades: async () => ({ held: true, whole: false, trades: [trade] }),
  });
  const body = JSON.parse(r!.body);
  assert.equal(body.kind, 'read');
  assert.ok(body.candles.length > 0);
  assert.deepEqual(body.chartFrom, { at: from });
  assert.equal(body.trades.length, 1, 'the latest trades we hold, though not the whole list');
  assert.deepEqual(body.drawnBy, { candles: 'ours', trades: 'ours' });
});

/* ★ A COIN SECONDS OLD (2026-11-03): no source names its pool, so its own curve does. */
const freshCoin = async (curve: { address: string; progress: number; complete: boolean; untouched: boolean } | null, sourceReply: unknown = { pool: null, candles: null, trades: null }) => {
  const { coinMarket, ASSET_SQL } = await import('./market.ts');
  const { CHART_SQL } = await import('./own-market.ts');
  const db = { query: async (sql: string) => (sql === ASSET_SQL ? [{ chain: 'solana', address: LAURA }] : sql === CHART_SQL ? [] : []) };
  const asked: string[] = [];
  const r = await coinMarket(`solana:${LAURA}`, '1m', {
    db: db as never,
    log: { info: () => undefined, error: () => undefined } as never,
    market: { coin: async () => sourceReply as never, pool: async () => null },
    curveProgress: async () => curve?.progress ?? null,
    curveOfMint: async (mint) => { asked.push(mint); return curve; },
    heldTrades: async () => ({ held: false, whole: false, trades: [] }),
  });
  return { body: JSON.parse((r as { body: string }).body), asked };
};

test('★ a curve never bought from: on the curve at 0%, and no trades is a fact (an empty chart and tape, not "could not be read")', async () => {
  const { body, asked } = await freshCoin({ address: 'Curve1', progress: 0, complete: false, untouched: true });
  assert.deepEqual(asked, [LAURA]);
  assert.equal(body.venue, 'curve');
  assert.deepEqual(body.candles, []);
  assert.deepEqual(body.trades, []);
  assert.deepEqual(body.curveProgress, { v: 0 });
  assert.equal(body.pair.venue.launchpad, true);
});

test('★ a curve that was bought from, with nothing held: on the curve, but its chart and tape stay "could not be read"', async () => {
  const { body } = await freshCoin({ address: 'Curve1', progress: 0.02, complete: false, untouched: false });
  assert.equal(body.venue, 'curve');
  assert.equal(body.candles, null);
  assert.equal(body.trades, null);
});

test('a coin whose pool a source named is never read from its curve, and a finished curve names no pool', async () => {
  const named = await freshCoin({ address: 'Curve1', progress: 0, complete: false, untouched: true }, { pool: { address: 'Pool9', dex: 'pumpswap', dexName: 'PumpSwap', reserveUsd: 10, base: { address: LAURA, symbol: null, name: null, imageUrl: null }, quote: SOL }, candles: [], trades: [] });
  assert.deepEqual(named.asked, []);
  assert.equal(named.body.venue, 'pool');
  const done = await freshCoin({ address: 'Curve1', progress: 1, complete: true, untouched: false });
  assert.equal(done.body.venue, null);
});

test('★ a coin seconds old that the market source fails on outright is still read from its curve', async () => {
  const { coinMarket, ASSET_SQL } = await import('./market.ts');
  const { CHART_SQL } = await import('./own-market.ts');
  const db = { query: async (sql: string) => (sql === ASSET_SQL ? [{ chain: 'solana', address: LAURA }] : sql === CHART_SQL ? [] : []) };
  const deps = (curve: { address: string; progress: number; complete: boolean; untouched: boolean } | null) => ({
    db: db as never,
    log: { info: () => undefined, error: () => undefined } as never,
    market: { coin: async () => { throw new Error('source does not know the coin'); }, pool: async () => null },
    curveProgress: async () => 0,
    curveOfMint: async () => curve,
    heldTrades: async () => ({ held: false, whole: false, trades: [] }),
  });
  const fresh = JSON.parse(((await coinMarket(`solana:${LAURA}`, '1m', deps({ address: 'Curve1', progress: 0, complete: false, untouched: true }))) as { body: string }).body);
  assert.equal(fresh.kind, 'read');
  assert.equal(fresh.venue, 'curve');
  assert.deepEqual(fresh.candles, []);
  const none = JSON.parse(((await coinMarket(`solana:${LAURA}`, '1m', deps(null))) as { body: string }).body);
  assert.equal(none.kind, 'unavailable');
});

test('★ the pool\'s other token with no picture gets its own from the chain; one slow to answer is left for the next read (MSFTx, 2026-11-13)', async () => {
  const { coinMarket, ASSET_SQL } = await import('./market.ts');
  const { CHART_SQL } = await import('./own-market.ts');
  const db = { query: async (sql: string) => (sql === ASSET_SQL ? [{ chain: 'solana', address: LAURA }] : sql === CHART_SQL ? [] : []) };
  const pool = { address: 'Pool1', dex: 'pumpswap', dexName: 'PumpSwap', reserveUsd: 10_000, base: { address: LAURA, symbol: '364', name: 'Microsoft 364', imageUrl: null }, quote: { address: 'Msftx1', symbol: 'MSFTx', name: 'Microsoft xStock', imageUrl: null } };
  const deps = (picture: (mint: string) => Promise<string | null>) => ({
    db: db as never,
    log: { info: () => undefined, error: () => undefined } as never,
    market: { coin: async () => ({ pool, candles: [], trades: [] }), pool: async () => pool },
    curveProgress: null,
    picture,
  });
  const read = async (picture: (mint: string) => Promise<string | null>) => JSON.parse(((await coinMarket(`solana:${LAURA}`, '1h', deps(picture))) as { body: string }).body);
  const asked: string[] = [];
  const found = await read(async (mint) => { asked.push(mint); return 'https://logos.example/MSFTx.png'; });
  assert.deepEqual(asked, ['Msftx1'], 'only the other token is asked about');
  assert.equal(found.pair.token.imageUrl, 'https://logos.example/MSFTx.png');
  const slow = await read(() => new Promise((r) => setTimeout(() => r('https://late.example/x.png'), 2_000).unref()));
  assert.equal(slow.pair.token.imageUrl, null, 'the page is not held for a picture');
  const none = await read(async () => { throw new Error('rpc down'); });
  assert.equal(none.pair.token.imageUrl, null);
});

test('★ a listed pool the source has nothing for, and we hold nothing for, is unread: never "no trades yet"', async () => {
  const { coinMarket, ASSET_SQL } = await import('./market.ts');
  const db = { query: async (sql: string) => (sql === ASSET_SQL ? [{ chain: 'solana', address: LAURA }] : []) };
  const pool = { address: 'poolAmc', dex: 'pumpswap', dexName: 'PumpSwap', reserveUsd: 35_000, base: { address: LAURA, symbol: 'DOOM', name: 'Doom', imageUrl: null }, quote: null };
  const r = await coinMarket(`solana:${LAURA}`, '1m', {
    db: db as never,
    log: { info: () => undefined, error: () => undefined } as never,
    market: { coin: async () => ({ pool, candles: [], trades: [] }) as never, pool: async () => pool as never },
    curveProgress: null,
    heldTrades: async () => ({ held: false as const }),
  });
  const body = JSON.parse(r!.body);
  assert.equal(body.candles, null);
  assert.equal(body.trades, null);
});

test('joinStaleSource: the source up to our first candle then ours, only when ours runs later', async () => {
  const { joinStaleSource } = await import('./market.ts');
  const c = (t: number, p = 1) => ({ t, o: p, h: p, l: p, c: p });
  /* The source stopped at 1; ours runs 3..5: its history before 3, then ours. */
  assert.deepEqual(joinStaleSource([c(1, 40)], [c(3, 2), c(4, 2), c(5, 2)])?.map((x) => x.t), [1, 3, 4, 5]);
  /* Overlap: the source's candles from our first one on give way to ours. */
  assert.deepEqual(joinStaleSource([c(1), c(3), c(4)], [c(3), c(6)])?.map((x) => x.t), [1, 3, 6]);
  /* The source as current as we are, or newer: it stands. */
  assert.equal(joinStaleSource([c(1), c(5)], [c(3), c(5)]), null);
  assert.equal(joinStaleSource([c(1), c(9)], [c(3), c(5)]), null);
  /* No candles of ours: the source stands. */
  assert.equal(joinStaleSource([c(1)], []), null);
});

test('★ a coin whose source stopped charting it (TRENCHER, 24 Nov): 1h ends at our newest candle, on the pool that trades', async () => {
  const NOW = Date.now();
  const H = 3_600_000;
  const { coinMarket, ASSET_SQL } = await import('./market.ts');
  const { CHART_SQL, CANDLES_SQL } = await import('./own-market.ts');
  const from = NOW - 48 * H;
  const db = {
    query: async (sql: string) => {
      if (sql === ASSET_SQL) return [{ chain: 'solana', address: LAURA }];
      if (sql === CHART_SQL) return [{ recorded_from: from, from_launch: false, pool: 'pump-amm', pool_address: 'livePool', quote_mint: SOL.address, symbol: 'TRENCHER', name: 'Trencher', image_uri: null }];
      if (sql === CANDLES_SQL) return [{ t: NOW - 3 * H, o: 2.4e-6, h: 2.4e-6, l: 2.4e-6, c: 2.4e-6 }, { t: NOW - H, o: 2.4e-6, h: 2.5e-6, l: 2.4e-6, c: 2.44e-6 }];
      if (sql.includes('coin_hour_history')) return [];
      throw new Error('unexpected');
    },
  };
  /* The source answers fast, with the launch curve's one candle five days back. */
  const curvePool = { address: 'curvePool', dex: 'pump-fun', dexName: 'Pump.fun', reserveUsd: 0, base: { address: LAURA, symbol: 'TRENCHER', name: 'Trencher', imageUrl: null }, quote: { address: SOL.address, symbol: 'SOL', name: 'Solana', imageUrl: null } };
  const r = await coinMarket(`solana:${LAURA}`, '1h', {
    db: db as never,
    log: { info: () => undefined, error: () => undefined } as never,
    market: { coin: async () => ({ pool: curvePool, candles: [{ t: NOW - 120 * H, o: 3.8e-6, h: 4.16e-5, l: 3.3e-6, c: 4.16e-5 }], trades: [] }) as never, pool: async () => null },
    curveProgress: null,
    heldTrades: async () => ({ held: true, whole: false, trades: [] }),
  });
  const body = JSON.parse(r!.body);
  assert.equal(body.candles.length, 3, 'the curve candle, then our two');
  assert.equal(body.candles[0].c, 4.16e-5);
  assert.equal(body.candles.at(-1).c, 2.44e-6, 'ends at the price the coin trades at now');
  assert.equal(body.poolAddress, 'livePool', 'the pool that trades, not the curve it left');
  assert.equal(body.drawnBy.candles, 'both', 'the source drew the start: still credited');
});

test('staleCandles: older than two of the view\'s candles, and an hour at least', async () => {
  const { staleCandles } = await import('./market.ts');
  const H = 3_600_000;
  assert.equal(staleCandles([{ t: 0 }], '1h', 2 * H), false);
  assert.equal(staleCandles([{ t: 0 }], '1h', 2 * H + 1), true);
  assert.equal(staleCandles([{ t: 0 }], '1m', 59 * 60_000), false, 'never under an hour');
  assert.equal(staleCandles([{ t: 0 }], '1D', 47 * H), false);
  assert.equal(staleCandles([], '1h', 10 * H), false);
});

test('★ a coin quoted in a token (TRENCHER in TTWO): a stale source candle is joined to our recording, a current one stands', async () => {
  const NOW = Date.now();
  const H = 3_600_000;
  const { coinMarket, ASSET_SQL } = await import('./market.ts');
  const { CHART_SQL, CANDLES_SQL } = await import('./own-market.ts');
  const db = {
    query: async (sql: string) => {
      if (sql === ASSET_SQL) return [{ chain: 'solana', address: LAURA }];
      /* Quoted in a token the market source does not price: our chart answers only with anyQuote. */
      if (sql === CHART_SQL) return [{ recorded_from: NOW - 48 * H, from_launch: false, pool: 'pump-amm', pool_address: 'livePool', quote_mint: 'TTWOstock', symbol: 'TRENCHER', name: 'Trencher', image_uri: null }];
      if (sql === CANDLES_SQL) return [{ t: NOW - 3 * H, o: 2.4e-6, h: 2.4e-6, l: 2.4e-6, c: 2.4e-6 }, { t: NOW - H, o: 2.4e-6, h: 2.5e-6, l: 2.4e-6, c: 2.44e-6 }];
      if (sql.includes('coin_hour_history')) return [];
      return [];
    },
  };
  const ask = (candles: unknown[]) => coinMarket(`solana:${LAURA}`, '1h', {
    db: db as never,
    log: { info: () => undefined, error: () => undefined } as never,
    market: { coin: async () => ({ pool: null, candles, trades: [] }) as never, pool: async () => null },
    curveProgress: null,
    heldTrades: async () => ({ held: true, whole: false, trades: [] }),
  });
  const stale = JSON.parse((await ask([{ t: NOW - 120 * H, o: 3.8e-6, h: 4.16e-5, l: 3.3e-6, c: 4.16e-5 }]))!.body);
  assert.equal(stale.candles.length, 3);
  assert.equal(stale.candles.at(-1).c, 2.44e-6);
  const current = JSON.parse((await ask([{ t: NOW - H, o: 1, h: 1, l: 1, c: 1 }]))!.body);
  assert.equal(current.candles.length, 1, 'a source charting the coin up to now stands as it is');
});

test('★ the source refusing a coin we recorded in a token quote: our recording answers, never "unavailable"', async () => {
  const NOW = Date.now();
  const H = 3_600_000;
  const { coinMarket, ASSET_SQL } = await import('./market.ts');
  const { CHART_SQL, CANDLES_SQL } = await import('./own-market.ts');
  const db = {
    query: async (sql: string) => {
      if (sql === ASSET_SQL) return [{ chain: 'solana', address: LAURA }];
      if (sql === CHART_SQL) return [{ recorded_from: NOW - 48 * H, from_launch: false, pool: 'pump-amm', pool_address: 'livePool', quote_mint: 'TTWOstock', symbol: 'TRENCHER', name: 'Trencher', image_uri: null }];
      if (sql === CANDLES_SQL) return [{ t: NOW - H, o: 2.4e-6, h: 2.5e-6, l: 2.4e-6, c: 2.44e-6 }];
      return [];
    },
  };
  const r = await coinMarket(`solana:${LAURA}`, '1h', {
    db: db as never,
    log: { info: () => undefined, error: () => undefined } as never,
    market: { coin: async () => { throw new Error('geckoterminal unavailable: responded 429'); }, pool: async () => null },
    curveProgress: null,
    heldTrades: async () => ({ held: true, whole: false, trades: [] }),
  });
  const body = JSON.parse(r!.body);
  assert.equal(body.kind, 'read');
  assert.equal(body.candles.at(-1).c, 2.44e-6);
});

test('★ a coin whose trades are not ours is streamed from CoinGecko while its page reads, and its tick is sent at CoinGecko\'s time', async () => {
  const { coinMarket, ASSET_SQL } = await import('./market.ts');
  const { CHART_SQL } = await import('./own-market.ts');
  const db = { query: async (sql: string) => (sql === ASSET_SQL ? [{ chain: 'solana', address: LAURA }] : sql === CHART_SQL ? [] : []) };
  const wanted: string[] = [];
  const pool = { address: 'Fv44', dex: 'pumpswap', dexName: 'PumpSwap', reserveUsd: 1, base: LAURA_SIDE, quote: MSTRX };
  const deps = {
    db: db as never,
    log: { info: () => undefined, error: () => undefined } as never,
    market: { coin: async () => ({ pool, candles: [{ t: 1, o: 1, h: 1, l: 1, c: 1 }], trades: [] }) as never, pool: async () => null },
    curveProgress: null,
    heldTrades: async () => ({ held: false as const }),
    liveStream: { want: (m: string) => void wanted.push(m), latest: () => ({ priceUsd: 0.0018, capUsd: null, at: 1_797_270_150_000 }) },
  };
  await coinMarket(`solana:${LAURA}`, '1m', deps);
  assert.deepEqual(wanted, [], 'a read without `live` (a hover\'s read ahead) never starts the stream');
  const body = JSON.parse((await coinMarket(`solana:${LAURA}`, '1m', deps, { live: true }))!.body);
  assert.deepEqual(wanted, [LAURA]);
  assert.deepEqual(body.live, { priceUsd: 0.0018, capUsd: { v: null, why: 'not_reported' }, at: 1_797_270_150_000, by: 'market' }, 'a missing cap is a reason, never 0');
  const none = JSON.parse((await coinMarket(`solana:${LAURA}`, '1m', { ...deps, liveStream: { want: () => undefined, latest: () => null } }, { live: true }))!.body);
  assert.equal(none.live, null, 'nothing streamed yet: no live price');
});

test('★ a coin our recording trades live is never streamed: the live line moves it', async () => {
  const NOW = Date.now();
  const { coinMarket, ASSET_SQL } = await import('./market.ts');
  const { CHART_SQL, CANDLES_SQL } = await import('./own-market.ts');
  const db = {
    query: async (sql: string) => {
      if (sql === ASSET_SQL) return [{ chain: 'solana', address: LAURA }];
      if (sql === CHART_SQL) return [{ recorded_from: NOW - 600_000, from_launch: true, pool: 'pump', pool_address: 'curve1', quote_mint: SOL.address, symbol: 'Laura', name: 'Forever Laura', image_uri: null }];
      if (sql === CANDLES_SQL) return [{ t: NOW - 120_000, o: 1, h: 2, l: 0.5, c: 1.5 }];
      return [];
    },
  };
  let asked = 0;
  const trade = { tx: 's1', side: 'buy' as const, tokenAmount: 10, usd: null, priceUsd: 0.1, at: NOW - 1000, maker: 'w1' };
  const r = await coinMarket(`solana:${LAURA}`, '1m', {
    db: db as never,
    log: { info: () => undefined, error: () => undefined } as never,
    market: { coin: async () => { throw new Error('not asked'); }, pool: async () => null },
    curveProgress: null,
    heldTrades: async () => ({ held: true, whole: true, trades: [trade] }),
    liveStream: { want: () => void (asked += 1), latest: () => { asked += 1; return { priceUsd: 9, capUsd: 9, at: NOW }; } },
  }, { live: true });
  assert.equal(asked, 0);
  assert.equal(JSON.parse(r!.body).live, null);
});

test('★ SOL itself is never streamed: every page reads its market for the SOL price', async () => {
  const { coinMarket, ASSET_SQL } = await import('./market.ts');
  const db = { query: async (sql: string) => (sql === ASSET_SQL ? [{ chain: 'solana', address: SOL.address }] : []) };
  const pool = { address: 'Pool9', dex: 'meteora', dexName: 'Meteora', reserveUsd: 1, base: SOL, quote: SOL };
  let asked = 0;
  const r = await coinMarket(`solana:${SOL.address}`, '1m', {
    db: db as never,
    log: { info: () => undefined, error: () => undefined } as never,
    market: { coin: async () => ({ pool, candles: [{ t: 1, o: 1, h: 1, l: 1, c: 1 }], trades: [] }) as never, pool: async () => null },
    curveProgress: null,
    heldTrades: async () => ({ held: false as const }),
    liveStream: { want: () => void (asked += 1), latest: () => { asked += 1; return { priceUsd: 9, capUsd: 9, at: 1 }; } },
  }, { live: true });
  assert.equal(asked, 0);
  assert.equal(JSON.parse(r!.body).live, null);
});

test('★ $Punch (14 Dec): the one-day view has the pool\'s older days in front, still credited to the market; other views never ask', async () => {
  const { coinMarket, ASSET_SQL } = await import('./market.ts');
  const db = { query: async (sql: string) => (sql === ASSET_SQL ? [{ chain: 'solana', address: LAURA }] : []) };
  const pool = { address: 'poolPunch', dex: 'pumpswap', reserveUsd: 1, base: LAURA_SIDE, quote: SOL };
  const recent = [{ t: 200, o: 1, h: 1, l: 1, c: 1 }, { t: 300, o: 1, h: 1, l: 1, c: 1 }];
  const asked: string[] = [];
  const deps = {
    db: db as never,
    log: { info: () => undefined, error: () => undefined } as never,
    market: { coin: async () => ({ pool, candles: recent, trades: [] }) as never },
    curveProgress: null,
    olderHistory: async (_mint: string, p: string, candles: readonly { t: number }[]) => (asked.push(p), [{ t: 100, o: 2, h: 2, l: 2, c: 2 }, ...candles] as never),
  };
  const day = JSON.parse((await coinMarket(`solana:${LAURA}`, '1D', deps))!.body);
  assert.deepEqual(day.candles.map((c: { t: number }) => c.t), [100, 200, 300]);
  assert.equal(day.drawnBy.candles, 'market');
  assert.deepEqual(asked, ['poolPunch']);
  const hour = JSON.parse((await coinMarket(`solana:${LAURA}`, '1h', deps))!.body);
  assert.equal(hour.candles.length, 2);
  assert.equal(asked.length, 1);
  /* A failing older read leaves the six months as they are. */
  const failing = JSON.parse((await coinMarket(`solana:${LAURA}`, '1D', { ...deps, olderHistory: async () => Promise.reject(new Error('down')) }))!.body);
  assert.equal(failing.candles.length, 2);
});

const ownCoin = async (primary: unknown, poolAddress: string | null = 'curve1') => {
  const NOW = Date.now();
  const { coinMarket, ASSET_SQL } = await import('./market.ts');
  const { CHART_SQL, CANDLES_SQL } = await import('./own-market.ts');
  const db = {
    query: async (sql: string) => {
      if (sql === ASSET_SQL) return [{ chain: 'solana', address: LAURA }];
      if (sql === CHART_SQL) return [{ recorded_from: NOW - 600_000, from_launch: true, pool: 'pump', pool_address: 'curve1', quote_mint: SOL.address, symbol: 'Laura', name: 'Forever Laura', image_uri: null }];
      if (sql === CANDLES_SQL) return [{ t: NOW - 120_000, o: 1, h: 2, l: 0.5, c: 1.5 }];
      if (sql.includes('coin_hour_history')) return [];
      throw new Error('unexpected');
    },
  };
  const trade = { tx: 's1', side: 'buy' as const, tokenAmount: 10, usd: null, priceUsd: 0.1, at: NOW - 1000, maker: 'w1' };
  const r = await coinMarket(`solana:${LAURA}`, '1m', {
    db: db as never,
    log: { info: () => undefined, error: () => undefined } as never,
    market: { coin: async () => { throw new Error('not asked'); }, pool: async () => (poolAddress === 'slow' ? new Promise<null>((r) => setTimeout(() => r(null), 3_000).unref()) : poolAddress === null ? null : { address: poolAddress, dex: 'pump-fun', reserveUsd: null }) },
    curveProgress: async () => 0.42,
    heldTrades: async () => ({ held: true, whole: true, trades: [trade] }),
    primary: primary as never,
  });
  return JSON.parse(r!.body);
};

test('★ CoinGecko first: its candles draw the chart (credited), our trades stay the tape, its quote goes with the reply', async () => {
  const at = Date.now() - 5_000;
  const body = await ownCoin({
    candles: async (mint: string, pool: string, tf: string) => (mint === LAURA && pool === 'curve1' && tf === '1m' ? [{ t: at - 120_000, o: 1, h: 1, l: 1, c: 1 }, { t: at - 60_000, o: 1, h: 3, l: 1, c: 2 }] : null),
    quotes: async () => new Map([[LAURA, { priceUsd: 0.0002, capUsd: 200_000, at }]]),
  });
  assert.equal(body.candles.length, 2);
  assert.deepEqual(body.drawnBy, { candles: 'market', trades: 'ours' });
  assert.equal(body.trades[0].tx, 's1');
  assert.deepEqual(body.quote, { priceUsd: 0.0002, capUsd: { v: 200_000 }, at, by: 'market' });
});

test('★ no pool from the lookup: CoinGecko is asked for the pool our own read named', async () => {
  const at = Date.now() - 5_000;
  const body = await ownCoin({
    candles: async (_mint: string, pool: string) => (pool === 'curve1' ? [{ t: at - 120_000, o: 1, h: 1, l: 1, c: 1 }, { t: at - 60_000, o: 1, h: 3, l: 1, c: 2 }] : null),
    quotes: async () => new Map(),
  }, null);
  assert.equal(body.drawnBy.candles, 'market');
  assert.equal(body.candles.length, 2);
});

test('★ a pool lookup still out when our read answered: CoinGecko is asked for our pool beside it', async () => {
  const at = Date.now() - 5_000;
  const body = await ownCoin({
    candles: async (_mint: string, pool: string) => (pool === 'curve1' ? [{ t: at - 120_000, o: 1, h: 1, l: 1, c: 1 }, { t: at - 60_000, o: 1, h: 3, l: 1, c: 2 }] : null),
    quotes: async () => new Map(),
  }, 'slow');
  assert.equal(body.drawnBy.candles, 'market');
});

test('★ a pool CoinGecko stopped charting: its history joined to ours, credited as both', async () => {
  const stale = await ownCoin({ candles: async () => [{ t: 1_000, o: 1, h: 1, l: 1, c: 1 }], quotes: async () => new Map() });
  assert.equal(stale.candles.length, 2);
  assert.equal(stale.drawnBy.candles, 'both');
});

test('★ CoinGecko not answering (not indexed, slow, budget spent): our chart stands exactly as before, no quote, no credit', async () => {
  const body = await ownCoin({ candles: async () => null, quotes: async () => new Map() });
  assert.equal(body.candles.length, 1);
  assert.deepEqual(body.drawnBy, { candles: 'ours', trades: 'ours' });
  assert.equal(body.quote, null);
  const thrown = await ownCoin({ candles: async () => { throw new Error('down'); }, quotes: async () => { throw new Error('down'); } });
  assert.equal(thrown.candles.length, 1);
  assert.deepEqual(thrown.drawnBy, { candles: 'ours', trades: 'ours' });
});

test('withOurTail: CoinGecko\'s candles, then ours after its newest; null when CoinGecko is as current', async () => {
  const { withOurTail } = await import('./market.ts');
  const c = (t: number) => ({ t, o: 1, h: 1, l: 1, c: 1 });
  assert.deepEqual(withOurTail([c(1), c(2)], [c(2), c(3), c(4)])?.map((x) => x.t), [1, 2, 3, 4]);
  const open = withOurTail([c(1), { t: 2, o: 1, h: 1, l: 1, c: 1 }], [{ t: 2, o: 1, h: 5, l: 1, c: 5 }, c(3)]);
  assert.equal(open?.[1]?.c, 5, 'the bucket CoinGecko read still open takes our later close');
  assert.equal(withOurTail([c(1), c(4)], [c(2), c(3)]), null);
  assert.equal(withOurTail([], [c(1)]), null);
});
