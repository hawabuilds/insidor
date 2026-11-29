/**
 * The briefing feed (overnight.ts): the key, the paths it answers, and how a card's coin becomes a
 * status. Against a fake query function; no database.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { OVERNIGHT_NARRATIVES_SQL, OVERNIGHT_POSTS_SQL, OVERNIGHT_SCAM_KINDS_SQL, createOvernight, isOvernightPath, keyFrom, keyMatches } from './overnight.ts';
import type { Db, Row } from './queries.ts';

const KEY = 'k'.repeat(32);
const NOW = 1_800_000_000_000;
const MIN = 60_000;

function fakeDb(posts: Row[], narratives: Row[] = [], scams: string[] = []): Db & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    async query(sql: string) {
      asked.push(sql);
      if (sql === OVERNIGHT_POSTS_SQL) return posts;
      if (sql === OVERNIGHT_NARRATIVES_SQL) return narratives;
      if (sql === OVERNIGHT_SCAM_KINDS_SQL) return scams.map((address) => ({ address, kind: 'bundle' }));
      throw new Error(`unexpected sql: ${sql.slice(0, 60)}`);
    },
  };
}

function post(id: string, coins: unknown, postedMs = NOW - 5 * 60 * MIN): Row {
  return {
    item_id: id,
    first_shown_at: new Date(NOW - 4 * 60 * MIN),
    payload_at: new Date(NOW - MIN),
    url: `https://x.com/a/status/${id}`,
    author: '@a',
    source: 'X',
    excerpt: 'a cat',
    views: 1_000_000,
    posted_ms: postedMs,
    coins,
  };
}

test('only the two paths answer, with or without a trailing slash or query', () => {
  assert.equal(isOvernightPath('/overnight'), true);
  assert.equal(isOvernightPath('/api/overnight/?hours=12'), true);
  assert.equal(isOvernightPath('/overnightx'), false);
  assert.equal(isOvernightPath('/board/overnight'), false);
});

test('the key is read from x-api-key, then a bearer token, then ?key=', () => {
  assert.equal(keyFrom('/overnight', { 'x-api-key': 'a' }), 'a');
  assert.equal(keyFrom('/overnight', { authorization: 'Bearer b' }), 'b');
  assert.equal(keyFrom('/overnight?key=c', {}), 'c');
  assert.equal(keyFrom('/overnight', {}), null);
  assert.equal(keyMatches(KEY, KEY), true);
  assert.equal(keyMatches(KEY.slice(1), KEY), false);
  assert.equal(keyMatches(null, KEY), false);
});

test('no key configured: the route does not exist; a wrong key is a 401 that reads nothing', async () => {
  const db = fakeDb([]);
  assert.equal(await createOvernight({ db, key: null })('/overnight', {}), null);
  const r = await createOvernight({ db, key: KEY })('/overnight?key=nope', {});
  assert.equal(r?.status, 401);
  assert.deepEqual(db.asked, []);
});

test('a bad window is a 400', async () => {
  const answer = createOvernight({ db: fakeDb([]), key: KEY, now: () => NOW });
  assert.equal((await answer('/overnight?hours=0', { 'x-api-key': KEY }))?.status, 400);
  assert.equal((await answer('/overnight?hours=500', { 'x-api-key': KEY }))?.status, 400);
  assert.equal((await answer('/overnight?limit=abc', { 'x-api-key': KEY }))?.status, 400);
});

test('each card coin becomes a status; a coin launched after the post says so; a scam coin shows no address', async () => {
  const minted = NOW - 3 * 60 * MIN;
  const coin = (address: string) => ({ kind: 'matched', coin: { ticker: 'CAT', address, mintedAt: { at: minted }, marketCapUsd: { v: 50_000 }, volume1hUsd: { v: 9_000 }, trades1h: { v: 120 }, priceChange24h: { v: 300 } } });
  const db = fakeDb(
    [post('1', coin('Good1111')), post('2', { kind: 'none' }), post('3', { kind: 'unsure' }), post('4', { kind: 'pending' }), post('5', coin('Scam2222'))],
    [{ title: 'Cat', posts: 3, views_today: 10, views_total: 20, first_post_ms: NOW - HOURS(5), first_post_url: 'u', coin_kind: 'none' }],
    ['Scam2222'],
  );
  const r = await createOvernight({ db, key: KEY, now: () => NOW })('/overnight', { 'x-api-key': KEY });
  assert.equal(r?.status, 200);
  const body = JSON.parse(r!.body);
  assert.deepEqual(body.posts.map((p: { coin: { status: string } }) => p.coin.status), ['coined', 'not_coined', 'unsure', 'not_checked', 'scam']);
  const c = body.posts[0].coin;
  assert.equal(c.launchedAfterPost, true);
  assert.equal(c.postToLaunchMin, 120);
  assert.equal(c.market.marketCapUsd, 50_000);
  assert.equal(c.ourCall, null);
  assert.equal(body.posts[4].coin.address, undefined);
  assert.equal(body.posts[4].coin.scam, true);
  assert.deepEqual(body.posts[4].coin.scamReasons, ['on Insidor scam list (dev bundled supply)']);
  assert.equal(c.scam, null, 'no check configured: unknown, never false');
  assert.deepEqual(c.scamNotChecked, ['not_configured']);
  assert.equal(body.summary.coined, 1);
  assert.equal(body.summary.notCoined, 1);
  assert.equal(body.narratives[0].coin.status, 'not_coined');
  assert.deepEqual(body.caught, { list: null, why: 'not_configured' });
});

test('one reply per window is kept a minute: a second request reads nothing', async () => {
  let t = NOW;
  const db = fakeDb([post('1', { kind: 'none' })]);
  const answer = createOvernight({ db, key: KEY, now: () => t });
  await answer('/overnight', { 'x-api-key': KEY });
  const asked = db.asked.length;
  await answer('/overnight', { 'x-api-key': KEY });
  assert.equal(db.asked.length, asked);
  t += 2 * MIN;
  await answer('/overnight', { 'x-api-key': KEY });
  assert.ok(db.asked.length > asked);
});

function HOURS(n: number): number {
  return n * 60 * MIN;
}
