import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_POLICY } from '@insidor/contracts';

import { SILENT } from './log.ts';
import type { Row } from './queries.ts';
import { handle } from './routes.ts';
import { SCAM_AMONG_SQL } from './scam-coins.ts';
import { ASSET_IMAGES_SQL, POSTS_BY_ID_SQL, PUMP_FUN_ORIGIN_SQL, STORIES_BY_ID_SQL } from './search.ts';
import { CAP_SHOWN_MS, capsFrom, COINS, coinDoc, createInstantSearch, NARRATIVES, POSTS, postDoc, postDocId, type Engine } from './instant-search.ts';

const NOW = Date.UTC(2026, 11, 12, 15, 0, 0);
const PUNCH = 'NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump';
const COPY = 'FXcYQKs5VfHk4rJ5Yfe6ZbCjbJqC3D5yH2mTQw8Wpump';
const SCAM = 'DYxN4rtm6pdVpW523M2Pn9Ero3Rm6Wu3ciN49BcRpump';

test('a cap is the newest close, never a misread low print; only pump.fun mints get one', () => {
  const caps = capsFrom([
    { address: PUNCH, t: NOW - 120_000, c: 0.0027 },
    { address: PUNCH, t: NOW - 60_000, c: 0.00027 },
    { address: COPY, t: NOW - 60_000, c: 0.00001 },
    { address: 'So11111111111111111111111111111111111111112', t: NOW - 60_000, c: 150 },
  ]);
  assert.deepEqual(caps.get(PUNCH), { capUsd: 2_700_000, capAt: NOW - 60_000 });
  assert.deepEqual(caps.get(COPY), { capUsd: 10_000, capAt: NOW });
  assert.equal(caps.has('So11111111111111111111111111111111111111112'), false);
});

test('another venue\'s coin, or a coin with no name at all, is never written; a post keeps its English too', () => {
  assert.deepEqual(coinDoc({ address: PUNCH, ticker: 'Punch', name: 'パンチ', launched_at: 1, other: false }), { id: PUNCH, ticker: 'Punch', name: 'パンチ', launchedAt: 1 });
  assert.equal(coinDoc({ address: PUNCH, ticker: 'Punch', name: null, other: true }), null);
  assert.equal(coinDoc({ address: PUNCH, ticker: null, name: null, other: false }), null);
  assert.equal(coinDoc({ address: 'So11111111111111111111111111111111111111112', ticker: 'SOL', name: 'Wrapped SOL' }), null);
  assert.equal(postDocId('x:2131720732585627919'), 'x__2131720732585627919');
  assert.deepEqual(postDoc({ item_id: 'x:1', body: 'Punch sevgilisi', text_en: "Punch's girlfriend", at: 5 }), { id: 'x__1', itemId: 'x:1', text: "Punch sevgilisi\nPunch's girlfriend", at: 5 });
  assert.equal(postDoc({ item_id: 'x:2', body: '', text_en: '' }), null);
});

function fakeEngine(hits: { coins?: Row[]; narratives?: Row[]; posts?: Row[] }, down = false): Engine & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    async search(queries) {
      if (down) throw new Error('engine down');
      asked.push(...queries.map((q) => `${q.index}:${q.q}`));
      return queries.map((q) => (q.index === COINS ? hits.coins : q.index === NARRATIVES ? hits.narratives : q.index === POSTS ? hits.posts : []) ?? []);
    },
    async get(_index, id) {
      return (hits.coins ?? []).find((c) => c['id'] === id) ?? null;
    },
    async put() {},
    async prepare() {},
  };
}

/* Unless a test says otherwise, every coin asked about was launched on pump.fun and nowhere else. */
function fakeDb(rows: Partial<Record<string, Row[]>>, elsewhere: string[] = []) {
  const asked: string[] = [];
  return {
    asked,
    query: async (sql: string, params: readonly unknown[] = []): Promise<readonly Row[]> => {
      asked.push(sql);
      if (sql === PUMP_FUN_ORIGIN_SQL && rows[sql] === undefined) {
        return (params[0] as string[]).filter((a) => !elsewhere.includes(a)).map((address) => ({ address }));
      }
      return rows[sql] ?? [];
    },
  };
}

const body = (r: { body: string }) => JSON.parse(r.body) as Record<string, any>;

test('★ the engine finds, our tables say: a scam coin is dropped, a cap is shown only while it is minutes old, posts and narratives come from their rows', async () => {
  const engine = fakeEngine({
    coins: [
      { id: PUNCH, ticker: 'Punch', name: 'パンチ', capUsd: 2_700_000, capAt: NOW - 30_000, launchedAt: 1_770_282_065_000 },
      { id: SCAM, ticker: 'Punch', name: 'Punch', capUsd: 63_000, capAt: NOW - 30_000 },
      { id: COPY, ticker: 'PUNCH', name: 'Punch', capUsd: 9_000, capAt: NOW - CAP_SHOWN_MS - 1 },
      /* A "pump" ending another venue launched: dropped when shown, by key. */
      { id: 'GsuNESwmb1Hwcr8bJYdDVgMSBEtkDq9MEgGnkyyGpump', ticker: 'PUNCH', name: 'Punch', capUsd: 50_000, capAt: NOW },
      /* A cap written for a coin we hold no name for: never a row. */
      { id: 'AsZXSAegZSJu9SS5qJrRLWzC2WArxeiKrEkA6Spmpump', capUsd: 2_450, capAt: NOW },
    ],
    narratives: [{ id: 'n-x__2123317440742658292', storyId: 'n-x:2123317440742658292', title: 'Punch the Monkey' }],
    posts: [{ id: 'x__9', itemId: 'x:9' }, { id: 'x__8', itemId: 'x:8' }],
  });
  const db = fakeDb({
    [SCAM_AMONG_SQL]: [{ address: SCAM }],
    [ASSET_IMAGES_SQL]: [{ address: PUNCH, image_uri: 'https://metadata.example/punch.png' }],
    [STORIES_BY_ID_SQL]: [{ story_id: 'n-x:2123317440742658292', live: true, payload: { title: 'Punch the Monkey', provenance: { kind: 'observed' }, coins: { kind: 'none' } } }],
    /* x:8 was withdrawn since it was indexed: the by-id read no longer returns it. */
    [POSTS_BY_ID_SQL]: [{ live: true, payload: { permalink: 'https://x.com/a/status/9', authorLabel: '@a', excerpt: 'punch again', postedAt: { at: 7 }, sourceLabel: 'X' } }],
  }, ['GsuNESwmb1Hwcr8bJYdDVgMSBEtkDq9MEgGnkyyGpump']);
  const search = createInstantSearch({ db, engine, log: SILENT, policy: DEFAULT_POLICY.search, now: () => NOW });
  const r = body(await search.search('$punch'));
  assert.deepEqual(engine.asked, ['coins:punch', 'narratives:punch', 'posts:punch']);
  assert.deepEqual(r.coins.items.map((c: any) => c.address), [PUNCH, COPY]);
  assert.deepEqual(r.coins.items[0].marketCapUsd, { v: 2_700_000 });
  assert.equal(r.coins.items[0].imageUrl, 'https://metadata.example/punch.png');
  assert.equal('marketCapUsd' in r.coins.items[1], false, 'an old cap is not sent');
  assert.deepEqual(r.narratives.items.map((n: any) => [n.storyId, n.live]), [['n-x:2123317440742658292', true]]);
  assert.deepEqual(r.posts.items.map((p: any) => p.id), ['https://x.com/a/status/9']);

  /* Asked again at once: the kept answer, nothing read twice. */
  await search.search('PUNCH');
  assert.equal(engine.asked.length, 3);

  /* Another word finding the same coins: their venues are remembered, not read again. */
  await search.search('punch monkey');
  assert.equal(engine.asked.length, 6);
  assert.equal(db.asked.filter((q) => q === PUMP_FUN_ORIGIN_SQL).length, 1);
});

test('a pasted address is that coin\'s own document; the engine down or unset is a 503, never an empty list', async () => {
  const engine = fakeEngine({ coins: [{ id: PUNCH, ticker: 'Punch', name: 'パンチ' }] });
  const search = createInstantSearch({ db: fakeDb({}), engine, log: SILENT, policy: DEFAULT_POLICY.search, now: () => NOW });
  assert.deepEqual(body(await search.search(PUNCH)).coins.items.map((c: any) => c.address), [PUNCH]);
  assert.equal(engine.asked.length, 0);

  const down = createInstantSearch({ db: fakeDb({}), engine: fakeEngine({}, true), log: SILENT, policy: DEFAULT_POLICY.search, now: () => NOW });
  assert.equal((await down.search('punch')).status, 503);
  const off = createInstantSearch({ db: fakeDb({}), engine: null, log: SILENT, policy: DEFAULT_POLICY.search, now: () => NOW });
  assert.equal((await off.search('punch')).status, 503);
  assert.equal((await search.search('p')).status, 400);
});

test('the route: /search/instant is the instant search, /search is still the full one', async () => {
  const engine = fakeEngine({ coins: [{ id: PUNCH, ticker: 'Punch', name: 'パンチ' }] });
  const instantSearch = createInstantSearch({ db: fakeDb({}), engine, log: SILENT, policy: DEFAULT_POLICY.search, now: () => NOW });
  const r = await handle('GET', '/search/instant?q=punch', { db: fakeDb({}), log: SILENT, instantSearch } as never, 'c1');
  assert.equal(r.status, 200);
  assert.deepEqual(body(r).coins.items.map((c: any) => c.address), [PUNCH]);
});

test('★ one answer, whole: each coin carries its cap now and its picture; exact names first, biggest cap first', async () => {
  const BIG = 'Bigg1111111111111111111111111111111111pump';
  const engine = fakeEngine({
    coins: [
      { id: COPY, ticker: 'PUNCHMAS', name: 'Punch Christmas' },
      { id: SCAM, ticker: 'PUNCH', name: 'Punch' },
      { id: PUNCH, ticker: 'Punch', name: 'パンチ' },
      { id: BIG, ticker: 'PUNCH', name: 'Big punch' },
    ],
  });
  const askedPictures: string[][] = [];
  const search = createInstantSearch({
    db: fakeDb({}),
    engine,
    log: SILENT,
    policy: DEFAULT_POLICY.search,
    now: () => NOW,
    caps: async (a) => {
      const usd: Record<string, number> = { [PUNCH]: 2_300_000, [BIG]: 40_000, [COPY]: 9_000_000 };
      return new Map(a.flatMap((x) => (usd[x] === undefined ? [] : [[x, { usd: usd[x]!, atMs: NOW }] as [string, { usd: number; atMs: number }]])));
    },
    images: async (a) => (askedPictures.push([...a]), new Map(a.map((x) => [x, `https://pic.example/${x}.png`] as const))),
  });
  const r = body(await search.search('punch'));
  /* The two named PUNCH come first, the bigger cap first; the bigger coin whose name only starts with it follows. */
  assert.deepEqual(r.coins.items.map((c: any) => c.address), [PUNCH, BIG, SCAM, COPY]);
  assert.deepEqual(r.coins.items.map((c: any) => c.marketCapUsd?.v ?? null), [2_300_000, 40_000, null, 9_000_000]);
  assert.equal(r.coins.items[0].imageUrl, `https://pic.example/${PUNCH}.png`);
  /* A picture is read from the chain once; a later search for the same coins does not ask again. */
  await search.search('punch christmas');
  assert.equal(askedPictures.length, 1);
});

test('a slow cap read never holds the answer: the coin goes without its cap', async () => {
  const engine = fakeEngine({ coins: [{ id: PUNCH, ticker: 'Punch', name: 'パンチ' }] });
  const search = createInstantSearch({ db: fakeDb({}), engine, log: SILENT, policy: DEFAULT_POLICY.search, now: () => NOW, caps: () => new Promise(() => {}) });
  const started = Date.now();
  const r = body(await search.search('punch'));
  assert.ok(Date.now() - started < 2_000);
  assert.equal('marketCapUsd' in r.coins.items[0], false);
});

test('★ the market\'s coins join the engine\'s: a real coin our engine ranked below its copies comes first with its cap', async () => {
  const REAL = '9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump';
  const engine = fakeEngine({ coins: [{ id: COPY, ticker: 'FARTCOIN', name: 'Fartcoin' }, { id: SCAM, ticker: 'FARTCOIN', name: 'Fartcoin' }] });
  const market = async () => [
    { coinId: `solana:${REAL}`, address: REAL, ticker: 'Fartcoin ', name: 'Fartcoin ', imageUrl: 'https://pic.example/real.png', marketCapUsd: { v: 57_600_000 }, venue: 'pool' },
  ];
  const search = createInstantSearch({ db: fakeDb({ [SCAM_AMONG_SQL]: [{ address: SCAM }] }), engine, log: SILENT, policy: DEFAULT_POLICY.search, now: () => NOW, market });
  const r = body(await search.search('fartcoin'));
  assert.deepEqual(r.coins.items.map((c: any) => c.address), [REAL, COPY]);
  assert.equal(r.coins.items[0].marketCapUsd.v, 57_600_000);
  assert.equal(r.coins.items[0].venue, 'pool');
});

test('★ a market coin\'s { v } cap ranks it: the real $3M coin comes before copies whose small cap the engine knows', async () => {
  const REAL = 'NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump';
  const engine = fakeEngine({ coins: [{ id: COPY, ticker: 'punch', name: 'Punch death', capUsd: 10_900, capAt: NOW - 30_000 }] });
  const market = async () => [
    { coinId: `solana:${REAL}`, address: REAL, ticker: 'Punch', name: 'パンチ', imageUrl: null, marketCapUsd: { v: 3_271_677 }, venue: 'pool' },
  ];
  const search = createInstantSearch({ db: fakeDb({}), engine, log: SILENT, policy: DEFAULT_POLICY.search, now: () => NOW, market });
  const r = body(await search.search('punch'));
  assert.deepEqual(r.coins.items.map((c: any) => c.address), [REAL, COPY]);
});

test('a market read slower than its limit is left out of that answer, and that answer is not kept', async () => {
  let asked = 0;
  const engine = fakeEngine({ coins: [{ id: PUNCH, ticker: 'Punch', name: 'パンチ' }] });
  const search = createInstantSearch({ db: fakeDb({}), engine, log: SILENT, policy: DEFAULT_POLICY.search, now: () => NOW, market: () => (asked++, new Promise(() => {})) });
  assert.deepEqual(body(await search.search('punch')).coins.items.map((c: any) => c.address), [PUNCH]);
  await search.search('punch');
  assert.equal(asked, 2, 'asked again: the first answer was not kept');
});
