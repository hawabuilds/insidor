import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_POLICY } from '@insidor/contracts';
import type { CoinSearch, CoinSearchHit } from '@insidor/contracts/ports/coin-search.ts';

import { SILENT } from './log.ts';
import type { Row } from './queries.ts';
import { handle } from './routes.ts';
import { NAME_IDEAS_SQL, TICKER_COINS_SQL } from './name-ideas.ts';
import { SAME_NAME_SQL } from './same-name.ts';
import { SCAM_AMONG_SQL } from './scam-coins.ts';
import { addressIn, ASSET_FACTS_SQL, ASSET_SEARCH_SQL, coinHitFromQuote, createSearch, normaliseTerm, POST_SEARCH_SQL, PUMP_FUN_ORIGIN_SQL, STORY_SEARCH_SQL, TICKER_COUNT_SQL, type CurvePlace, type NamedSearch } from './search.ts';

const POLICY = DEFAULT_POLICY.search;

const hit = (over: Partial<CoinSearchHit>): CoinSearchHit => ({
  address: 'A', name: 'Jimothy', ticker: 'JIM', venue: 'pool', marketAddress: 'poolA', createdAt: 1_000, marketCapUsd: 5_000, imageUrl: null, source: 's', ...over,
});

function source(answer: () => Promise<{ hits: readonly CoinSearchHit[]; capped: boolean }>): CoinSearch & { calls: number } {
  const s = { calls: 0, search: async () => { s.calls += 1; return answer(); } };
  return s;
}

const STORY_ROW: Row = {
  story_id: 'st_jim',
  live: false,
  payload: {
    title: 'Jimothy the cat',
    thumbUrl: null,
    provenance: { kind: 'observed' },
    earliestPost: { at: 500 },
    coins: { kind: 'one', coin: { coinId: 'solana:B', address: 'B', mintedAt: { at: 900 }, priceUsd: { v: 0.001 }, marketCapUsd: { v: 1_000_000 } } },
    evidence: [{ evidenceId: 'e1', permalink: 'https://x.com/a/status/1', authorLabel: '@a', excerpt: 'jim is back', postedAt: { at: 500 }, sourceLabel: 'X', thumbUrl: null }],
  },
};

/* `notPumpFun`: addresses our launch feed never indexed as pump.fun; every other one was. */
function harness(opts: { sources?: readonly NamedSearch[]; rows?: Partial<Record<string, readonly Row[]>>; curve?: (a: string) => Promise<number | null>; lookup?: (a: string) => Promise<CoinSearchHit | null>; notPumpFun?: readonly string[]; places?: (mints: readonly string[]) => Promise<ReadonlyMap<string, CurvePlace>> } = {}) {
  let now = 10_000;
  const queries: string[] = [];
  const db = {
    query: async (sql: string, params?: readonly unknown[]) => {
      queries.push(sql);
      if (sql === PUMP_FUN_ORIGIN_SQL) return (params?.[0] as string[]).filter((a) => !(opts.notPumpFun ?? []).includes(a)).map((address) => ({ address }));
      return opts.rows?.[sql] ?? [];
    },
  };
  const search = createSearch({
    db,
    log: SILENT,
    policy: POLICY,
    sources: opts.sources ?? [],
    curveProgress: opts.curve ?? null,
    images: async (mints) => new Map(mints.filter((m) => m === 'A').map((m) => [m, 'https://ipfs.io/ipfs/a'])),
    market: { coin: async () => ({ pool: null, candles: [{ t: 1, o: 1, h: 0.004, l: 1, c: 1 }], trades: [] }) } as never,
    ...(opts.lookup === undefined ? {} : { lookup: opts.lookup }),
    ...(opts.places === undefined ? {} : { curvePlaces: opts.places }),
    now: () => now,
  });
  return { search, queries, tick: (ms: number) => { now += ms; } };
}

const body = (r: { body: string }) => JSON.parse(r.body) as Record<string, any>;

test('a ticker is searched with or without its dollar sign, and a term too short or too long is refused', () => {
  assert.equal(normaliseTerm('  $jim ', POLICY), 'jim');
  assert.equal(normaliseTerm('j', POLICY), null);
  assert.equal(normaliseTerm('x'.repeat(POLICY.maxTermLength + 1), POLICY), null);
  assert.equal(normaliseTerm(null, POLICY), null);
});

test('★ one coin per address across the sources, biggest first, and only the pipeline\'s own coin says "matched"', async () => {
  const dex = source(async () => ({ hits: [hit({ address: 'A', marketCapUsd: 5_000 }), hit({ address: 'B', venue: 'pool', marketAddress: 'poolB', marketCapUsd: 900_000, imageUrl: 'https://cdn.vendor.example/b.png' })], capped: false }));
  const gecko = source(async () => ({ hits: [hit({ address: 'A', name: null, imageUrl: 'img' })], capped: false }));
  const { search } = harness({ sources: [{ name: 'dex', source: dex }, { name: 'gecko', source: gecko }], rows: { [STORY_SEARCH_SQL]: [STORY_ROW] }, curve: async () => 0.25 });
  const r = body(await search.search('jim', 'c1'));
  assert.equal(r.coins.kind, 'read');
  assert.deepEqual(r.coins.items.map((c: any) => c.address), ['B', 'A']);
  const [b, a] = r.coins.items;
  assert.deepEqual(b.matched, { storyId: 'st_jim', title: 'Jimothy the cat' });
  assert.equal(b.venue, 'pool');
  assert.equal(b.curveProgress, null, 'a bonded coin has no curve to be along');
  assert.equal(a.matched, null, 'a same-named coin is a coin with that name, nothing more');
  assert.equal(a.imageUrl, 'https://ipfs.io/ipfs/a', 'the coin\'s own picture, from its metadata');
  assert.equal(b.imageUrl, null, 'a source\'s hosted copy is never shown');
  assert.equal(a.curveProgress, null);
  assert.equal(r.coins.capped, false);
});

test('★ a post found by search carries no narrative and no coin, so nothing can put a Buy button on it', async () => {
  const live = { id: 'x:9', permalink: 'https://x.com/b/status/9', authorLabel: '@b', excerpt: 'JIM to the moon', postedAt: { at: 1_000 }, storyId: 'st_jim', coins: { kind: 'one' }, sourceLabel: 'X', thumbUrl: null };
  const { search } = harness({ rows: { [POST_SEARCH_SQL]: [{ payload: live, live: true }], [STORY_SEARCH_SQL]: [STORY_ROW] } });
  const r = body(await search.search('jim', 'c1'));
  assert.equal(r.posts.items.length, 2, 'one live from the feed, one historical from the narrative');
  for (const p of r.posts.items) {
    assert.equal('storyId' in p, false);
    assert.equal('coins' in p, false);
    assert.equal('coin' in p, false);
  }
  assert.deepEqual(r.posts.items.map((p: any) => p.live), [true, false]);
});

test('★ a post of any age is found, newest posted first, and only the frame\'s own is live', async () => {
  const card = (id: string, at: number) => ({ id, permalink: `https://x.com/a/status/${id}`, authorLabel: '@a', excerpt: `o rato caiu na ratoeira ${id}`, postedAt: { at }, sourceLabel: 'X', thumbUrl: null });
  const rows = [{ payload: card('old', 100), live: false }, { payload: card('now', 9_000), live: true }, { payload: null, live: false }];
  const { search } = harness({ rows: { [POST_SEARCH_SQL]: rows } });
  const r = body(await search.search('mousetrap', 'c1'));
  assert.deepEqual(r.posts.items.map((p: any) => [p.excerpt.split(' ').at(-1), p.live]), [['now', true], ['old', false]], 'a row with no card is left out, never sent half');
});

test('★ the post search reaches every For You post and every narrative\'s post, by its words or their English, never one the owner withdrew', () => {
  assert.match(POST_SEARCH_SQL, /from public\.feed_post f where f\.feed_id = 'fyp' and f\.withdrawn_at is null/);
  assert.match(POST_SEARCH_SQL, /from public\.story_post s/);
  assert.match(POST_SEARCH_SQL, /i\.body ilike \$1/);
  assert.match(POST_SEARCH_SQL, /t\.text_en ilike \$1/);
  assert.match(POST_SEARCH_SQL, /w\.withdrawn_at is not null/);
  assert.match(POST_SEARCH_SQL, /provenance,kind\}' = 'observed'/, 'a seeded narrative\'s posts are a fiction and are not searched');
  assert.match(POST_SEARCH_SQL, /limit \$2/);
});

test('★ a historical narrative\'s line: first post, first coin, and its peak from the price history', async () => {
  const { search } = harness({ rows: { [STORY_SEARCH_SQL]: [STORY_ROW] } });
  const [n] = body(await search.search('jim', 'c1')).narratives.items;
  assert.deepEqual(n.firstPostAt, { at: 500 });
  assert.deepEqual(n.firstCoinAt, { at: 900 });
  /* high 0.004 × (1,000,000 / 0.001) supply = 4,000,000 */
  assert.deepEqual(n.peakMarketCapUsd, { v: 4_000_000 });
  assert.equal(n.live, false);
});

test('only observed narratives and only chainwatch\'s own coins are searched — never a seed or a fixture', () => {
  assert.match(STORY_SEARCH_SQL, /provenance,kind\}' = 'observed'/);
  /* The name index admits only the mint stream's and a search's coins (0037's trigger); the
     e2e coin-keep test proves a seed never reaches it. */
  assert.match(ASSET_SEARCH_SQL, /from public\.coin_name/);
});

test('a ticker its creator wrote with a dollar sign is found by the ticker typed without one', () => {
  assert.match(ASSET_SEARCH_SQL, /upper\(ticker\) in \(\$1, '\$' \|\| \$1\)/);
});

test('★ an outage is not an empty list: every source down is "unavailable", one down is counted', async () => {
  const down = source(async () => { throw new Error('429'); });
  const up = source(async () => ({ hits: [hit({})], capped: true }));
  const both = harness({ sources: [{ name: 'dex', source: down }, { name: 'gecko', source: down }] });
  assert.deepEqual(body(await both.search.search('jim', 'c1')).coins, { kind: 'unavailable' });
  const one = harness({ sources: [{ name: 'dex', source: down }, { name: 'gecko', source: up }] });
  const coins = body(await one.search.search('jim', 'c1')).coins;
  assert.equal(coins.sourcesMissing, 1, 'counted, never named: a vendor name is not for the screen');
  assert.equal(coins.capped, true, 'a source that cut its list says "Showing top results"');
});

test('★ chainwatch\'s own zero-trade pump.fun coin is listed, with where it trades unknown rather than guessed', async () => {
  const { search } = harness({ sources: [{ name: 'dex', source: source(async () => ({ hits: [], capped: false })) }], rows: { [ASSET_SEARCH_SQL]: [{ address: 'Z', symbol: 'JIM', name: 'Jim', image_uri: null, minted_at: new Date(2_000) }] } });
  const [z] = body(await search.search('jim', 'c1')).coins.items;
  assert.equal(z.venue, null);
  assert.deepEqual(z.marketCapUsd, { v: null, why: 'no_market' });
  assert.deepEqual(z.launchedAt, { at: 2_000 });
});

test('★ only coins that went through pump.fun\'s curve: on it or graduated are kept; Meteora, another launchpad and a PumpSwap-only coin are dropped', async () => {
  const dex = source(async () => ({
    hits: [
      hit({ address: 'BONDED', marketAddress: 'swapB', marketCapUsd: 900_000 }),
      hit({ address: 'LAGGING', venue: 'curve', marketAddress: 'curveL', marketCapUsd: 70_000 }),
      hit({ address: 'CURVE', venue: 'curve', marketAddress: 'curveC', marketCapUsd: 8_000 }),
      hit({ address: 'METEORA', venue: 'curve', marketAddress: 'dbcM', marketCapUsd: 3_000_000 }),
      hit({ address: 'LAUNCHLAB', marketAddress: 'poolL', marketCapUsd: 2_000_000 }),
      hit({ address: 'SWAPONLY', marketAddress: 'swapS', marketCapUsd: 1_000_000 }),
    ],
    capped: false,
  }));
  const places = new Map<string, CurvePlace>([['BONDED', 'graduated'], ['LAGGING', 'graduated'], ['CURVE', 'curve'], ['METEORA', 'no_curve'], ['LAUNCHLAB', 'no_curve'], ['SWAPONLY', 'no_curve']]);
  const asked: string[][] = [];
  const h = harness({ sources: [{ name: 'dex', source: dex }], places: async (mints) => { asked.push([...mints]); return places; }, curve: async () => 0.5 });
  const r = body(await h.search.search('jim', 'c1'));
  assert.deepEqual(
    r.coins.items.map((c: any) => [c.address, c.venue, c.curveProgress]),
    [['BONDED', 'pool', null], ['LAGGING', 'pool', null], ['CURVE', 'curve', { v: 0.5 }]],
    'a listing that still says curve is behind the chain; a PumpSwap pool with no pump.fun curve is not a pump.fun coin',
  );
  assert.equal(r.coins.capped, false, 'coins left out are not "more results"');
  for (const a of ['METEORA', 'LAUNCHLAB', 'SWAPONLY']) assert.equal(h.search.recent(a), null, 'a dropped coin does not open as a search hit');
  assert.notEqual(h.search.recent('CURVE'), null);
  assert.equal(asked.length, 1, 'one chain read for the whole list');

  /* A graduation is forever; anything else is asked again once its answer is old. */
  h.tick(POLICY.keepMs);
  await h.search.search('jim', 'c1');
  assert.deepEqual(asked[1]?.sort(), ['CURVE', 'LAUNCHLAB', 'METEORA', 'SWAPONLY']);
});

test('★ the chain unreadable: our pump.fun launch index stands in, and a coin it does not name is left out', async () => {
  const dex = source(async () => ({
    hits: [
      hit({ address: 'BONDED', marketAddress: 'swapB', marketCapUsd: 900_000 }),
      hit({ address: 'CURVE', venue: 'curve', marketAddress: 'curveC', marketCapUsd: 8_000 }),
      hit({ address: 'ELSEWHERE', marketAddress: 'swapE', marketCapUsd: 2_000_000 }),
    ],
    capped: false,
  }));
  const { search, queries } = harness({ sources: [{ name: 'dex', source: dex }], notPumpFun: ['ELSEWHERE'], places: async () => { throw new Error('responded 429'); } });
  const r = body(await search.search('jim', 'c1'));
  assert.deepEqual(r.coins.items.map((c: any) => [c.address, c.venue]), [['BONDED', 'pool'], ['CURVE', 'curve']]);
  assert.ok(queries.includes(PUMP_FUN_ORIGIN_SQL), 'the launchpad is read from our own launch index');
});

test('★ a pasted address: a pump.fun coin on its curve or graduated is the hit; one created straight in a PumpSwap pool is not', async () => {
  const empty = source(async () => ({ hits: [], capped: false }));
  const lookup = async () => hit({ address: MEMEWAR, ticker: 'MEMEWAR', source: 'lookup' });
  const onCurve = source(async () => ({ hits: [hit({ address: MEMEWAR, venue: 'curve', marketAddress: 'curveM' })], capped: false }));
  const a = harness({ sources: [{ name: 'dex', source: onCurve }], places: async () => new Map([[MEMEWAR, 'curve' as const]]) });
  assert.deepEqual(body(await a.search.search(MEMEWAR, 'c1')).coins.items.map((x: any) => [x.address, x.venue]), [[MEMEWAR, 'curve']]);

  const b = harness({ sources: [{ name: 'dex', source: empty }], lookup, places: async () => new Map([[MEMEWAR, 'no_curve' as const]]) });
  assert.deepEqual(body(await b.search.search(MEMEWAR, 'c1')).coins.items, [], 'listed in a PumpSwap pool, but no pump.fun curve of its own');

  const c = harness({ sources: [{ name: 'dex', source: empty }], lookup, places: async () => new Map([[MEMEWAR, 'graduated' as const]]) });
  assert.deepEqual(body(await c.search.search(MEMEWAR, 'c1')).coins.items.map((x: any) => [x.address, x.venue]), [[MEMEWAR, 'pool']]);
});

test('the pump.fun origin read: our launch index, and no row of ours on another venue', () => {
  assert.match(PUMP_FUN_ORIGIN_SQL, /from public\.coin_name n/);
  assert.match(PUMP_FUN_ORIGIN_SQL, /a\.venue_id <> 'solana:pumpfun'/);
});

test('★ a term reaches the sources at most once a minute, and one client is told to slow down', async () => {
  const s = source(async () => ({ hits: [], capped: false }));
  const h = harness({ sources: [{ name: 's', source: s }] });
  await h.search.search('jim', 'c1');
  await h.search.search('JIM', 'c2');
  assert.equal(s.calls, 1, 'the same term within the minute is the kept answer');
  h.tick(POLICY.keepMs);
  await h.search.search('jim', 'c3');
  assert.equal(s.calls, 2);
  for (let i = 0; i < POLICY.perClient; i += 1) await h.search.search('jim', 'busy');
  assert.equal((await h.search.search('jim', 'busy')).status, 429);
  assert.equal((await h.search.search('jim', 'calm')).status, 200, 'one client\'s limit is not everyone\'s');
});

test('★ a coin a search returned opens as a token page for a while; an address nobody searched is a 404', async () => {
  const s = source(async () => ({ hits: [hit({ address: 'A' })], capped: false }));
  const h = harness({ sources: [{ name: 's', source: s }] });
  const db = { query: async () => [] as Row[] };
  const deps = { db, log: SILENT, search: h.search, market: { market: { coin: async () => ({ pool: null, candles: [], trades: [] }) } as never, curveProgress: null } };
  assert.equal((await handle('GET', '/coin/solana%3AA/market?tf=1h', deps)).status, 404);
  assert.equal((await handle('GET', '/coin/solana%3AA', deps)).status, 404);
  await handle('GET', '/search?q=jim', deps, 'c1');
  assert.equal((await handle('GET', '/coin/solana%3AA/market?tf=1h', deps)).status, 200);
  const facts = JSON.parse((await handle('GET', '/coin/solana%3AA', deps)).body);
  assert.equal(facts.ticker, 'JIM');
  assert.equal((await handle('GET', '/coin/solana%3AQ/market?tf=1h', deps)).status, 404);
  h.tick(POLICY.openableMs);
  assert.equal((await handle('GET', '/coin/solana%3AA/market?tf=1h', deps)).status, 404);
});

const LAURA = 'Cg9zDsrNUzkm7cUgrXyv5TaKpbH5dpnr4E7pFAZYpump';

test('★ a held coin we never indexed opens by its address once a market source lists it; one nobody lists is still a 404', async () => {
  const asked: string[] = [];
  let down = false;
  const lookup = async (a: string) => {
    asked.push(a);
    if (down) throw new Error('responded 429');
    return a === LAURA ? hit({ address: LAURA, name: 'Forever Laura', ticker: 'Laura', venue: 'pool', marketAddress: 'Fv44ZP4nZa45cT7Vv2UaQ8o5jNdrZzjuE3jvT1jPYVDK', createdAt: null, source: 'lookup' }) : null;
  };
  const h = harness({ lookup });
  const pools: string[] = [];
  const deps = {
    db: { query: async () => [] as Row[] },
    log: SILENT,
    search: h.search,
    market: { market: { coin: async (m: string) => { pools.push(m); return { pool: { address: 'Fv44', dex: 'pumpswap', reserveUsd: 18_000 }, candles: [{ t: 1, o: 1, h: 1, l: 1, c: 1 }], trades: [] }; } } as never, curveProgress: null },
  };
  /* The page asks for its facts and its chart at once: both answer, from one lookup. */
  const [facts, market] = await Promise.all([handle('GET', `/coin/solana%3A${LAURA}`, deps), handle('GET', `/coin/solana%3A${LAURA}/market?tf=1h`, deps)]);
  assert.equal(facts.status, 200);
  assert.equal(body(facts).ticker, 'Laura');
  assert.equal(body(facts).venue, 'pool');
  assert.equal(market.status, 200);
  assert.equal(body(market).venue, 'pool', 'the chart is the pool it actually trades in');
  assert.deepEqual(pools, [LAURA]);
  assert.deepEqual(asked, [LAURA]);

  /* Unlisted anywhere: a 404, and the answer is kept, so asking again costs no call. */
  const NOBODY = 'So11111111111111111111111111111111111111113';
  assert.equal((await handle('GET', `/coin/solana%3A${NOBODY}`, deps)).status, 404);
  assert.equal((await handle('GET', `/coin/solana%3A${NOBODY}/market?tf=1h`, deps)).status, 404);
  assert.deepEqual(asked, [LAURA, NOBODY]);
  /* Not an address at all: never looked up. */
  assert.equal((await handle('GET', '/coin/solana%3Anot-an-address', deps)).status, 404);
  assert.equal(asked.length, 2);

  /* An outage is not remembered as "not listed": the next ask tries again. */
  h.tick(POLICY.openableMs);
  down = true;
  assert.equal((await handle('GET', `/coin/solana%3A${LAURA}`, deps)).status, 404);
  down = false;
  assert.equal((await handle('GET', `/coin/solana%3A${LAURA}`, deps)).status, 200);
});

test('a looked-up coin: its deepest pair\'s venue, and a launch time only where the pair\'s creation is the launch', () => {
  const q = { name: 'Forever Laura', ticker: 'Laura', priceUsd: null, priceSol: null, marketCapUsd: null, liquidityUsd: null, change: { h1: null, h6: null, h24: null }, bonded: true };
  const pool = coinHitFromQuote(LAURA, { ...q, pair: { address: 'Fv44', dex: 'pumpswap', createdAt: 1_792_498_067_000 } }, 'https://ipfs.io/ipfs/l');
  assert.deepEqual(pool, { address: LAURA, name: 'Forever Laura', ticker: 'Laura', venue: 'pool', marketAddress: 'Fv44', createdAt: null, marketCapUsd: null, imageUrl: 'https://ipfs.io/ipfs/l', source: 'lookup' });
  const curve = coinHitFromQuote(LAURA, { ...q, pair: { address: 'curve', dex: 'pumpfun', createdAt: 5 } }, null);
  assert.equal(curve?.venue, 'curve');
  assert.equal(curve?.createdAt, 5);
  assert.equal(coinHitFromQuote(LAURA, undefined, null), null, 'not listed');
});

test('the ticker check counts the coins we have seen with it, and nothing more', async () => {
  const { search } = harness({ rows: { [TICKER_COUNT_SQL]: [{ n: 3 }] } });
  assert.deepEqual(body(await search.ticker('$jim', 'c1')), { ticker: 'jim', seen: 3 });
  assert.equal((await search.ticker('', 'c1')).status, 400);
});

/* ── GET /post/:id/coins ─────────────────────────────────────────────── */

const held = (address: string, over: Partial<Row> = {}): Row => ({
  address, symbol: 'JIM', name: 'Jimothy', image_uri: null, minted_at: new Date(2_000), more: false, ...over,
});

test('★ an unsure post lists exactly the coins committed beside it, each as Search shows it', async () => {
  const dex = source(async () => ({
    hits: [
      hit({ address: 'A', venue: 'curve', marketCapUsd: 5_000, marketAddress: 'curveA' }),
      hit({ address: 'B', venue: 'pool', marketAddress: 'poolB', marketCapUsd: 900_000, imageUrl: 'https://cdn.vendor.example/b.png' }),
      hit({ address: 'Z', marketCapUsd: 1 }),
    ],
    capped: false,
  }));
  const { search } = harness({
    sources: [{ name: 'dex', source: dex }],
    rows: { [SAME_NAME_SQL]: [held('A'), held('B', { image_uri: 'https://ipfs.io/ipfs/b' }), held('C', { minted_at: null })] },
    curve: async () => 0.42,
  });
  const reply = await search.postCoins('x:1', 'c1');
  assert.equal(reply.status, 200);
  const r = body(reply);
  assert.deepEqual(r.items.map((c: any) => c.address), ['A', 'B', 'C'], 'the committed list, and a same-named coin not on it (Z) is not added');
  const [a, b, c] = r.items;
  assert.deepEqual(a.curveProgress, { v: 0.42 });
  assert.equal(a.coinId, 'solana:A');
  assert.equal(a.imageUrl, 'https://ipfs.io/ipfs/a', 'a picture from the coin\'s metadata when we hold none');
  assert.equal(b.venue, 'pool');
  assert.equal(b.curveProgress, null);
  assert.equal(b.imageUrl, 'https://ipfs.io/ipfs/b', 'our copy, never the source\'s');
  assert.deepEqual(b.marketCapUsd, { v: 900_000 });
  assert.equal(c.venue, null, 'a coin no source listed has no venue');
  assert.deepEqual(c.marketCapUsd, { v: null, why: 'no_market' }, 'and a dash with why, never zero');
  assert.deepEqual(c.launchedAt, { at: null, why: 'not_reported' }, 'an unknown launch is a dash, never "brand new"');
  assert.deepEqual(a.launchedAt, { at: 2_000 }, 'the launch we hold, not the source\'s market time');
  assert.equal(r.more, false);
  assert.equal(r.sourcesMissing, 0);
  assert.equal(dex.calls, 1, 'the coins share a name: one search finds them all');
});

test('★ a post that is not unsure on a feed has nothing to list: a 404, through the route too', async () => {
  const { search } = harness();
  assert.equal((await search.postCoins('x:gone', 'c1')).status, 404);
  const routed = await handle('GET', '/post/x%3Agone/coins', { db: { query: async () => [] }, log: SILENT, search }, 'c1');
  assert.equal(routed.status, 404);
});

test('an unsure post with nothing we can list is an empty list, told apart from "not here"', async () => {
  const { search } = harness({ rows: { [SAME_NAME_SQL]: [{ address: null, symbol: null, name: null, image_uri: null, minted_at: null, more: false }] } });
  const r = await search.postCoins('x:1', 'c1');
  assert.equal(r.status, 200);
  assert.deepEqual(body(r).items, []);
});

test('★ a list the search cut short says so, so the screen can say "10+" and not a smaller count', async () => {
  const { search } = harness({ rows: { [SAME_NAME_SQL]: [held('A', { more: true }), held('B', { more: true })] } });
  assert.equal(body(await search.postCoins('x:1', 'c1')).more, true);
});

test('★ an outage is said, and a coin it left unlisted is "not read", never "no market"', async () => {
  const down = source(async () => { throw new Error('down'); });
  const { search } = harness({ sources: [{ name: 'dex', source: down }], rows: { [SAME_NAME_SQL]: [held('A')] } });
  const r = body(await search.postCoins('x:1', 'c1'));
  assert.equal(r.sourcesMissing, 1);
  assert.deepEqual(r.items[0].marketCapUsd, { v: null, why: 'not_read_yet' });
  assert.equal(r.items.length, 1, 'the coins are still listed with what we hold of them');
});

test('a listed coin is remembered as a search hit, so its page shows the same facts', async () => {
  const dex = source(async () => ({ hits: [hit({ address: 'A', marketCapUsd: 7_000 })], capped: false }));
  const { search } = harness({ sources: [{ name: 'dex', source: dex }], rows: { [SAME_NAME_SQL]: [held('A')] } });
  await search.postCoins('x:1', 'c1');
  const facts = body((await search.facts('solana:A'))!);
  assert.deepEqual(facts.marketCapUsd, { v: 7_000 });
  assert.deepEqual(facts.launchedAt, { at: 2_000 });
});

test('the list is kept a minute and counted against the per-client limit like a search', async () => {
  const dex = source(async () => ({ hits: [], capped: false }));
  const { search, tick } = harness({ sources: [{ name: 'dex', source: dex }], rows: { [SAME_NAME_SQL]: [held('A')] } });
  await search.postCoins('x:1', 'c1');
  await search.postCoins('x:1', 'c1');
  assert.equal(dex.calls, 1, 'opened twice, read once');
  tick(POLICY.keepMs);
  for (let i = 0; i < POLICY.perClient; i += 1) await search.postCoins(`x:${i + 2}`, 'c2');
  assert.equal((await search.postCoins('x:99', 'c2')).status, 429);
});

const MEMEWAR = '58YoqjCKAdp9W7bPq16P2YvfTsxM8h7eqos3hUuMpump';
const PAIR = '9KxknuL6Vb1eBkYdDZ5Vt3yUqYb7JkqXo1m2cSx4Ae7Q';

test('★ an address is read bare, with a dollar sign, or out of a market page\'s link; words are words', () => {
  assert.equal(addressIn(`  ${MEMEWAR} `), MEMEWAR);
  assert.equal(addressIn(`$${MEMEWAR}`), MEMEWAR);
  assert.equal(addressIn(`https://pump.fun/coin/${MEMEWAR}`), MEMEWAR);
  assert.equal(addressIn(`pump.fun/coin/${MEMEWAR}?include-nsfw=true`), MEMEWAR);
  assert.equal(addressIn(`https://pump.fun/${MEMEWAR}`), MEMEWAR);
  assert.equal(addressIn(`https://dexscreener.com/solana/${PAIR}`), PAIR);
  assert.equal(addressIn('jim'), null);
  assert.equal(addressIn('cat meme'), null);
  assert.equal(addressIn('https://pump.fun/board'), null);
  assert.equal(addressIn(null), null);
});

test('★ a pasted address is that one coin, listed even though we never indexed it, and its page then opens', async () => {
  const neighbour = hit({ address: 'HAYa4qgzMKoWGvCYTQFDD5U3HUxjnC2EtzGT7dhmpump', ticker: 'japan', marketAddress: 'GDSw' });
  const terms: string[] = [];
  const dex = source(async () => ({ hits: [hit({ address: MEMEWAR, ticker: 'MEMEWAR', name: 'France vs Japan', venue: 'pool', marketAddress: '2FJe', marketCapUsd: 250_000 }), neighbour], capped: true }));
  const spy: NamedSearch = { name: 'dex', source: { search: async (t) => { terms.push(t); return dex.search(t); } } };
  const { search, queries } = harness({ sources: [spy] });
  const r = await search.search(`https://pump.fun/coin/${MEMEWAR}`, 'c1');
  assert.equal(r.status, 200, 'an address is longer than a word may be, and is never "bad request"');
  const b = body(r);
  assert.equal(b.term, MEMEWAR);
  assert.deepEqual(terms, [MEMEWAR], 'the sources are asked for the address, not the link');
  assert.deepEqual(b.coins.items.map((c: any) => c.coinId), [`solana:${MEMEWAR}`], 'a source\'s fuzzy neighbour is not the coin');
  assert.equal(b.coins.capped, false);
  assert.equal(queries.includes(STORY_SEARCH_SQL), false, 'no narrative is named by an address');
  assert.equal(queries.includes(ASSET_FACTS_SQL), true, 'our own row of it, by address');
  assert.ok(queries.includes(POST_SEARCH_SQL), 'posts that quote the address are found too');
  assert.notEqual(search.recent(MEMEWAR), null, 'its token page opens, with Buy');

  /* The same address again inside the minute: one call; the client's limit still counts it. */
  await search.search(MEMEWAR, 'c1');
  assert.equal(terms.length, 1);
});

test('★ a market page\'s link names a pair: the pair\'s coin is the hit', async () => {
  const dex = source(async () => ({ hits: [hit({ address: MEMEWAR, ticker: 'MEMEWAR', marketAddress: PAIR })], capped: false }));
  const { search } = harness({ sources: [{ name: 'dex', source: dex }] });
  const b = body(await search.search(`https://dexscreener.com/solana/${PAIR}`, 'c1'));
  assert.deepEqual(b.coins.items.map((c: any) => c.address), [MEMEWAR]);
});

test('★ an address no search source lists is looked up as a token page would, once, and shown when listed', async () => {
  const asked: string[] = [];
  const lookup = async (a: string) => { asked.push(a); return a === MEMEWAR ? hit({ address: MEMEWAR, ticker: 'MEMEWAR', venue: 'pool', marketCapUsd: 250_000, source: 'lookup' }) : null; };
  const empty = source(async () => ({ hits: [], capped: false }));
  const { search } = harness({ sources: [{ name: 'dex', source: empty }], lookup });
  const b = body(await search.search(MEMEWAR, 'c1'));
  assert.equal(b.coins.kind, 'read');
  assert.deepEqual(b.coins.items.map((c: any) => [c.ticker, c.venue, c.marketCapUsd]), [['MEMEWAR', 'pool', { v: 250_000 }]]);
  assert.deepEqual(asked, [MEMEWAR]);
  assert.equal(await search.open(`solana:${MEMEWAR}`), true, 'its page opens without a second lookup');
  assert.deepEqual(asked, [MEMEWAR]);

  const NOBODY = 'So11111111111111111111111111111111111111113';
  const none = body(await search.search(NOBODY, 'c1'));
  assert.deepEqual(none.coins, { kind: 'read', capped: false, sourcesMissing: 0, items: [] }, 'listed nowhere: no coin, said as an empty list');
});

test('★ every source down, and the lookup lists it: still the coin, with the outage counted', async () => {
  const down = source(async () => { throw new Error('429'); });
  const lookup = async () => hit({ address: MEMEWAR, ticker: 'MEMEWAR', source: 'lookup' });
  const { search } = harness({ sources: [{ name: 'dex', source: down }], lookup });
  const b = body(await search.search(MEMEWAR, 'c1'));
  assert.equal(b.coins.kind, 'read');
  assert.equal(b.coins.sourcesMissing, 1);
  assert.equal(b.coins.items.length, 1);
});

/* ── A scam coin is shown nowhere (the owner, 2026-11-18; scam-coins.ts) ── */

test('★ a scam coin is left out of a search, whichever source listed it, and its page is a 404 like a coin nobody lists', async () => {
  const dex = source(async () => ({ hits: [hit({ address: 'A', marketCapUsd: 5_000 }), hit({ address: 'B', marketAddress: 'poolB', marketCapUsd: 900_000 })], capped: false }));
  const { search, queries } = harness({ sources: [{ name: 'dex', source: dex }], rows: { [SCAM_AMONG_SQL]: [{ address: 'B' }], [ASSET_FACTS_SQL]: [{ address: 'B', symbol: 'JIM', name: 'Jimothy', image_uri: null, minted_at: null }] } });
  const r = body(await search.search('jim', 'c1'));
  assert.deepEqual(r.coins.items.map((c: any) => c.address), ['A'], 'the biggest coin is the scam one, and it is gone');
  assert.ok(queries.includes(SCAM_AMONG_SQL));
  assert.equal(search.recent('B'), null, 'and never remembered as openable');
  assert.equal(await search.facts('solana:B'), null, 'its page: not found, though we hold its row');
  assert.equal(await search.open('solana:B'), false, 'and no lookup by address reopens it');
  const db = { query: async () => [] as Row[] };
  assert.equal((await handle('GET', '/coin/solana%3AB', { db, log: SILENT, search })).status, 404);
});

test('★ a holder opens a scam coin\'s page from their Portfolio (`?held=1`); nobody else does', async () => {
  const { search } = harness({ rows: { [SCAM_AMONG_SQL]: [{ address: 'B' }], [ASSET_FACTS_SQL]: [{ address: 'B', symbol: 'JIM', name: 'Jimothy', image_uri: null, minted_at: null }] } });
  const db = { query: async () => [] as Row[] };
  const held = await handle('GET', '/coin/solana%3AB?held=1', { db, log: SILENT, search });
  assert.equal(held.status, 200);
  assert.equal(body(held).ticker, 'JIM');
  assert.equal((await handle('GET', '/coin/solana%3AB', { db, log: SILENT, search })).status, 404, 'without the flag: still not found');
  assert.equal((await handle('GET', '/coin/solana%3AB?held=0', { db, log: SILENT, search })).status, 404);
});

test('★ a scam coin is off an unsure post\'s "See N coins" list', async () => {
  const dex = source(async () => ({ hits: [hit({ address: 'A' }), hit({ address: 'B' })], capped: false }));
  const { search } = harness({ sources: [{ name: 'dex', source: dex }], rows: { [SAME_NAME_SQL]: [held('A'), held('B')], [SCAM_AMONG_SQL]: [{ address: 'B' }] } });
  const r = body(await search.postCoins('x:1', 'c1'));
  assert.deepEqual(r.items.map((c: any) => c.address), ['A']);
});

test('★ Create: a scam coin is neither listed under its ticker nor counted as taking it', async () => {
  const dex = source(async () => ({ hits: [hit({ address: 'A' }), hit({ address: 'B' })], capped: false }));
  const { search } = harness({
    sources: [{ name: 'dex', source: dex }],
    rows: { [TICKER_COINS_SQL]: [held('C')], [NAME_IDEAS_SQL]: [{ position: 0, name: 'Jimothy', ticker: 'JIM' }], [SCAM_AMONG_SQL]: [{ address: 'B' }] },
  });
  const listed = body(await search.tickerCoins('JIM', 'c1'));
  assert.deepEqual(listed.items.map((c: any) => c.address).sort(), ['A', 'C']);
  const names = body(await search.postNames('x:1', 'c2'));
  assert.deepEqual(names.items[0].use, { kind: 'taken', count: 2, more: false }, 'the count and the list it opens agree');
});

test("★ coins do not wait for the posts scan: part=coins skips it, part=posts skips the coin sources, each kept on its own (2026-12-12)", async () => {
  const dex = source(async () => ({ hits: [hit({ address: 'A' })], capped: false }));
  const postRow: Row = { payload: { id: 'p1', permalink: 'https://x.com/a/status/9', authorLabel: '@a', excerpt: 'jim again', postedAt: { at: 700 }, sourceLabel: 'X' }, live: true };
  const { search, queries } = harness({ sources: [{ name: 'dex', source: dex }], rows: { [POST_SEARCH_SQL]: [postRow], [STORY_SEARCH_SQL]: [STORY_ROW] } });

  const coins = body(await search.search('jim', 'c1', 'coins'));
  assert.deepEqual(coins.coins.items.map((c: any) => c.address), ['A']);
  assert.deepEqual(coins.posts.items, []);
  assert.equal(queries.includes(POST_SEARCH_SQL), false, 'no posts scan for the coins part');

  const posts = body(await search.search('jim', 'c1', 'posts'));
  assert.equal(dex.calls, 1, 'no coin source for the posts part');
  assert.equal(queries.includes(ASSET_SEARCH_SQL) && queries.filter((q) => q === ASSET_SEARCH_SQL).length, 1);
  assert.deepEqual(posts.coins, { kind: 'read', capped: false, sourcesMissing: 0, items: [] });
  assert.deepEqual(posts.posts.items.map((p: any) => p.id), ['https://x.com/a/status/9', 'https://x.com/a/status/1']);
  assert.equal(posts.narratives.items.length, 1);

  const whole = body(await search.search('jim', 'c1'));
  assert.equal(dex.calls, 2, 'the whole search is its own answer, as the phone asks it');
  assert.equal(whole.coins.items.length, 1);
  assert.equal(whole.posts.items.length, 2);
});

test('the route reads `part`; anything else is the whole search', async () => {
  const { searchPartOf } = await import('./search.ts');
  assert.equal(searchPartOf('coins'), 'coins');
  assert.equal(searchPartOf('posts'), 'posts');
  assert.equal(searchPartOf(null), 'all');
  assert.equal(searchPartOf('everything'), 'all');
});
