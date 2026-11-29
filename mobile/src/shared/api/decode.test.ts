import { test } from 'node:test';
import assert from 'node:assert/strict';

import { WireLeakError, decodeBoardTick, decodeCoinLink, decodeNarratives, decodeStory, decodeWarCoin } from './decode.ts';
import { fixtureBoard, fixtureStory, sampleNarrativeIds } from '../../test-fixtures/fixtures.ts';

const row = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 'r1',
  title: 't',
  summary: ['a', 'b'],
  thumbUrl: null,
  reach: { v: null, why: 'not_reported' },
  spark: { points: [{ atMs: 1, value: null }], windowMs: 10 },
  momentum: 'rising',
  marketCapUsd: { v: null },
  priceChange24h: { v: null },
  firstSeenAt: { at: null },
  coins: { kind: 'none' },
  isNew: false,
  ...extra,
});

test('an internal word in a payload throws at the boundary rather than being dropped', () => {
  assert.throws(() => decodeBoardTick({ tick: 1, order: [], rows: [row({ score: 0.9 })] }), WireLeakError);
  assert.throws(() => decodeBoardTick({ tick: 1, order: [], rows: [row({ narrative: 'x' })] }), WireLeakError);
});

test('an absence decodes to pending with its reason, and a censored point stays null', () => {
  const tick = decodeBoardTick({ tick: 1, order: ['r1'], rows: [row()] });
  const r = tick.rows[0];
  assert.deepEqual(r?.reach, { known: false, pending: 'not_reported' });
  assert.deepEqual(r?.firstSeenAt, { known: false, pending: 'not_read_yet' });
  assert.equal(r?.spark.points[0]?.value, null);
});

test('an unsure match carries no coin, even if the server sends one', () => {
  const link = decodeCoinLink({ kind: 'unsure', claimCount: 3, coin: { coinId: 'x' } });
  assert.deepEqual(link, { kind: 'unsure', claimCount: 3 });
  assert.deepEqual(decodeCoinLink({ kind: 'unsure', claimCount: 10, more: true }), { kind: 'unsure', claimCount: 10, more: true }, '"at least", only from a literal true');
  assert.deepEqual(decodeCoinLink({ kind: 'unsure', claimCount: 3, more: 'yes' }), { kind: 'unsure', claimCount: 3 });
});

test('a board that does not state its provenance is unstated, never observed', () => {
  assert.deepEqual(decodeBoardTick({ tick: 1, order: [], rows: [] }).provenance, { kind: 'unstated' });
});

test('every fixture decodes through the same decoder as the network', () => {
  const tick = decodeBoardTick(fixtureBoard());
  assert.ok(tick.rows.length >= 8);
  for (const id of [...tick.order, ...sampleNarrativeIds()]) decodeStory(fixtureStory(id));
  assert.equal(fixtureStory('nope'), null);
});

test('the fixtures cover the hard cases, not just the happy one', () => {
  const kinds = new Set(decodeBoardTick(fixtureBoard()).rows.map((r) => r.coins.kind));
  assert.deepEqual([...kinds].sort(), ['none', 'one', 'several', 'unsure']);
  const rows = decodeBoardTick(fixtureBoard()).rows;
  assert.ok(rows.some((r) => !r.reach.known), 'a row with no view count');
  assert.ok(rows.some((r) => !r.firstSeenAt.known), 'a row with no known age');
  assert.ok(rows.some((r) => r.coins.kind === 'one' && !r.coins.coin.tradable), 'a coin that cannot be traded');
});

test('no sample address could be mistaken for a real one', () => {
  for (const id of [...decodeBoardTick(fixtureBoard()).order, ...sampleNarrativeIds()]) {
    const s = decodeStory(fixtureStory(id));
    const coins = s.coins.kind === 'one' ? [s.coins.coin] : s.coins.kind === 'several' ? s.coins.coins : [];
    for (const c of coins) assert.match(c.address, /^SAMPLE/);
  }
});

test('★ the earliest post decodes with its author; "started by" only from a known proof', () => {
  const id = decodeBoardTick(fixtureBoard()).order[0] ?? '';
  const raw = fixtureStory(id) as Record<string, unknown>;
  const at = 1_800_000_000_000;
  const started = decodeStory({ ...raw, earliestPost: { at, authorLabel: '@firstpost', permalink: 'https://example.invalid/1', startedBy: 'quoted' } });
  assert.deepEqual(started.earliestPost, { known: true, at, authorLabel: '@firstpost', permalink: 'https://example.invalid/1', startedBy: 'quoted' });
  const guessed = decodeStory({ ...raw, earliestPost: { at, authorLabel: '@x', permalink: null, startedBy: 'probably' } });
  assert.equal(guessed.earliestPost.known && guessed.earliestPost.startedBy, null, 'an unknown proof is dropped, never shown');
  assert.deepEqual(decodeStory({ ...raw, earliestPost: { at: null, why: 'not_reported' } }).earliestPost, { known: false, pending: 'not_reported' });
  assert.deepEqual(decodeStory({ ...raw, earliestPost: undefined }).earliestPost, { known: false, pending: 'not_read_yet' }, 'an older server: a dash, not a post');
});

test('★ a coin\'s origin decodes with its post; a post after launch stays "after launch"; anything unknown is a dash', () => {
  const coin = (origin: unknown) => decodeCoinLink({ kind: 'one', coin: { coinId: 'c', ticker: 'T', name: 'T', address: 'a', venueLabel: 'v', imageUrl: null, mintedAt: { at: 1 }, priceUsd: { v: 1 }, marketCapUsd: { v: 1 }, marketCapBasis: null, liquidityUsd: { v: 1 }, priceChange24h: { v: 1 }, tradable: true, origin } });
  const one = (origin: unknown) => {
    const link = coin(origin);
    return link.kind === 'one' ? link.coin.origin : null;
  };
  const after = one({ kind: 'afterLaunch', post: { authorLabel: '@whitehouse', permalink: null, postedAt: { at: 5 } }, offset: { v: 7_200_000 } });
  assert.equal(after?.kind, 'afterLaunch');
  assert.deepEqual(after?.kind === 'afterLaunch' ? after.offset : null, { known: true, amount: 7_200_000 });
  assert.deepEqual(one({ kind: 'probably', post: {} }), { kind: 'unknown', pending: 'not_read_yet' }, 'an unknown kind is never shown as an origin');
  assert.deepEqual(one(undefined), { kind: 'unknown', pending: 'not_read_yet' }, 'an older server: a dash');
});

test('★ the Twitter World War coin: the coin\'s facts, an absence keeps its reason, and no coin is null', () => {
  const coin = decodeWarCoin({ address: 'COIN1111111111111111111111111111111', ticker: 'MWW', name: 'Meme World War', imageUrl: 'ipfs://x', marketCapUsd: { v: 13987 }, priceChange24h: { v: null, why: 'not_read_yet' }, tradable: false });
  assert.deepEqual(coin, { address: 'COIN1111111111111111111111111111111', ticker: 'MWW', name: 'Meme World War', imageUrl: null, marketCapUsd: { known: true, amount: 13987 }, changePct: { known: false, pending: 'not_read_yet' }, tradable: false });
  assert.equal(decodeWarCoin(null), null);
  assert.equal(decodeNarratives({ tick: 1, stories: [], provenance: { kind: 'observed' } }).warCoin, null, 'an older server sends none: no coin, not an error');
});

test('a narrative card\'s row posts decode with their views, face and video; a broken one is dropped, never the card', () => {
  const raw = fixtureStory(decodeBoardTick(fixtureBoard()).order[0] ?? '');
  const mp4 = 'https://video.twimg.com/a.mp4';
  const s = decodeStory({ ...(raw as object), rowPosts: [
    { id: 'x:1', sourceLabel: 'X', authorLabel: '@a', permalink: 'https://x.com/a/status/1', excerpt: 'words', thumbUrl: 'https://pbs.twimg.com/a.jpg', postedAt: { at: 5 }, views: 1200, authorPictureUrl: 'https://pbs.twimg.com/p.jpg', thumbIsVideo: true, video: { playUrl: mp4, loops: false }, thumbSize: { width: 720, height: 1280 }, gallery: { items: [{ url: 'https://pbs.twimg.com/a.jpg', isVideo: true, video: { playUrl: mp4, loops: false } }, { url: 'https://pbs.twimg.com/b.jpg', isVideo: false, size: { width: 800, height: 600 } }], more: 2 } },
    { id: 'tt:2', sourceLabel: 'TikTok', authorLabel: '@b', excerpt: 'more', postedAt: 'nonsense', views: null, thumbSize: { width: 720, height: 0 } },
    { id: '', sourceLabel: 'X', authorLabel: '@c', excerpt: 'no id' },
  ] });
  assert.equal(s.rowPosts.length, 2);
  assert.equal(s.rowPosts[0]?.views, 1200);
  assert.deepEqual(s.rowPosts[0]?.video, { playUrl: mp4, loops: false });
  assert.equal(s.rowPosts[0]?.authorPictureUrl, 'https://pbs.twimg.com/p.jpg');
  assert.equal(s.rowPosts[1]?.views, null);
  assert.equal(s.rowPosts[1]?.postedAt.known, false);
  assert.equal(s.rowPosts[1]?.video, undefined);
  /* Its picture's size, as a For You card's; a size that is not one is none. */
  assert.deepEqual(s.rowPosts[0]?.thumbSize, { width: 720, height: 1280 });
  assert.equal(s.rowPosts[1]?.thumbSize, undefined);
  /* And its several pictures, as a For You card's; a post with one has no gallery. */
  assert.deepEqual(s.rowPosts[0]?.gallery, { items: [{ url: 'https://pbs.twimg.com/a.jpg', isVideo: true, video: { playUrl: mp4, loops: false } }, { url: 'https://pbs.twimg.com/b.jpg', isVideo: false, size: { width: 800, height: 600 } }], more: 2 });
  assert.equal(s.rowPosts[1]?.gallery, undefined);
  assert.deepEqual(decodeStory(raw).rowPosts, []);
});

test('★ a coin paired with a token whose own name is one of our value words still decodes (SKYNET / ANTHROPIC, 2026-11-14)', async () => {
  const { decodeCoinMarket } = await import('./decode.ts');
  const m = decodeCoinMarket({
    kind: 'read', timeframe: '1h', venue: 'pool', candles: [{ t: 1, o: 1, h: 1, l: 1, c: 1 }], chartFrom: null, trades: [], curveProgress: null,
    pair: { token: { address: 'Pren1FvFX6J3E4kXhJuCiAD5aDmGEb7qJRncwA8Lkhw', ticker: 'ANTHROPIC', name: 'Anthropic PreStocks', imageUrl: 'https://prestocks.com/logos/anthropic.png', stock: false }, venue: { name: 'Raydium CPMM', launchpad: false, url: null }, liquidityUsd: { v: 38432 } },
    coin: { ticker: 'SKYNET', name: 'Skynet' }, poolAddress: 'FVGTd1d9B14Pru6siQvPaHtAp1qmDKjthZgK6aBoU5r9',
  });
  assert.equal(m.kind === 'read' ? m.candles?.length : -1, 1);
  assert.equal(m.kind === 'read' ? m.pair?.token?.ticker : null, 'ANTHROPIC');
  assert.equal(m.kind === 'read' ? m.poolAddress : null, 'FVGTd1d9B14Pru6siQvPaHtAp1qmDKjthZgK6aBoU5r9');
});

test('the market reply still refuses one of our own field names', async () => {
  const { decodeCoinMarket } = await import('./decode.ts');
  assert.throws(() => decodeCoinMarket({ kind: 'read', timeframe: '1h', candles: [], trades: [], score: 3 }));
});
