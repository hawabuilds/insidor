/**
 * The badge's cut of the phone's replies (badge.ts): every answer under the badge's 3.5 KB, the
 * card's coin row in the phone's words, absences with their reasons, and pictures as rows.
 */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { badgeChart, badgeFeed, coinRow, compact, createBadgePics, fold, MAX_BYTES, picUrl, price, STRIP_ROWS, toRows, xFaceOf, type Ask } from './badge.ts';

const post = (i: number, extra: Record<string, unknown> = {}) => ({
  id: `x:${i}`,
  authorLabel: `@poster${i}`,
  sourceLabel: 'X',
  postedAt: { at: 1_794_700_000_000 },
  reach: { v: 1000 },
  excerpt: `Post number ${i} says something long enough to take room on a badge card, `.repeat(3),
  thumbFile: 'a'.repeat(32),
  authorPictureFile: 'b'.repeat(32),
  coins: { kind: 'none' },
  ...extra,
});

const asking = (replies: Record<string, unknown>): Ask => async (path) => {
  const hit = Object.entries(replies).find(([prefix]) => path.startsWith(prefix));
  return hit === undefined ? { status: 404, body: '{"error":"not found"}' } : { status: 200, body: JSON.stringify(hit[1]) };
};

test('the feed is Most viewed Today, trimmed to one badge answer, with the cursor after the last post sent', async () => {
  const posts = Array.from({ length: 20 }, (_, i) => post(i));
  let asked = '';
  const ask: Ask = async (path) => {
    asked = path;
    return { status: 200, body: JSON.stringify({ posts, views: { 'x:0': 23_859_798 }, next: '20' }) };
  };
  const r = await badgeFeed('0', ask);
  assert.equal(asked, '/rising/fyp/sorted?by=most_viewed&window=today&cursor=0');
  assert.ok(r.body.length <= MAX_BYTES, `${r.body.length} bytes`);
  const body = JSON.parse(r.body);
  assert.ok(body.posts.length > 1 && body.posts.length < 20);
  assert.equal(body.next, String(body.posts.length));
  assert.equal(body.posts[0].views, '24M', 'the list total, not the card reach');
  assert.equal(body.posts[1].views, '1K');
  assert.equal(body.posts[0].at, 1_794_700_000);
});

test('the last page says so, and a bad cursor is refused', async () => {
  const r = await badgeFeed('40', asking({ '/rising': { posts: [post(1)], views: {}, next: null } }));
  assert.equal(JSON.parse(r.body).next, null);
  assert.equal((await badgeFeed('-1', asking({}))).status, 400);
  assert.equal((await badgeFeed('0', asking({}))).status, 404);
});

test('text the font cannot draw is a null with its reason; a translation is used first', async () => {
  const r = await badgeFeed('0', asking({ '/rising': { posts: [post(1, { excerpt: 'ようこそ🐸' }), post(2, { excerpt: 'ようこそ', translation: { text: 'Welcome 🐸', from: 'ja' } }), post(3, { excerpt: '' })], next: null } }));
  const [a, b, c] = JSON.parse(r.body).posts;
  assert.equal(a.text, null);
  assert.equal(a.why, 'not_in_font');
  assert.equal(b.text, 'Welcome');
  assert.equal(c.why, 'no_words');
});

test("the coin row is the card's, in words", () => {
  assert.deepEqual(coinRow({ kind: 'none' }), { note: 'No coin yet', create: true });
  assert.deepEqual(coinRow({ kind: 'pending' }), { note: '- still checking' });
  assert.deepEqual(coinRow({ kind: 'unsure', claimCount: 3 }), { note: '3 coins use this name' });
  assert.deepEqual(coinRow({ kind: 'unsure', claimCount: 1 }), { note: '1 coin uses this name' });
  const coin = { coinId: 'solana:abc', ticker: 'GTA', tradable: true, marketCapUsd: { v: 12_734 } };
  assert.deepEqual(coinRow({ kind: 'matched', coin }), { id: 'solana:abc', t: 'GTA', mc: '$13K', buy: true });
  /* A cap not read is a dash on the badge (null), never $0. */
  assert.equal((coinRow({ kind: 'one', coin: { ...coin, marketCapUsd: { v: null, why: 'not_read_yet' } } }) as { mc: unknown }).mc, null);
  assert.deepEqual(coinRow({ kind: 'one', coin: { ...coin, tradable: false } }), { id: 'solana:abc', t: 'GTA', mc: '$13K', buy: false, note: "Can't be traded yet" });
  /* A ticker the font lacks falls back to the name. */
  assert.equal((coinRow({ kind: 'one', coin: { ...coin, ticker: 'ニャジラ', name: 'Nyajira' } }) as { t: string }).t, 'Nyajira');
});

test('numbers are words the way the phone prints them', () => {
  assert.equal(compact(950), '950');
  assert.equal(compact(9_540), '9.5K');
  assert.equal(compact(92_000), '92K');
  assert.equal(compact(1_234_567), '1.2M');
  assert.equal(price(0.0000121440859), '$0.000012');
  assert.equal(price(1.5), '$1.50');
  assert.equal(fold('Café “quoted” — done… https://t.co/x'), 'Cafe "quoted" - done...');
});

test('the chart is the token page market in market cap, scaled for the badge, under one answer', async () => {
  const candles = Array.from({ length: 60 }, (_, i) => ({ t: i, o: 1e-5 + i * 1e-7, h: 1.2e-5 + i * 1e-7, l: 0.9e-5 + i * 1e-7, c: 1.05e-5 + i * 1e-7 }));
  const r = await badgeChart('solana:abc', '5m', asking({
    '/coin/solana%3Aabc/market?tf=5m': { kind: 'read', candles, coin: { ticker: 'Mentat', name: 'Human SuperIntelligence' } },
    '/coin/solana%3Aabc/about': { marketCapUsd: { v: 16_400 }, liquidityUsd: { v: 7_900 } },
  }));
  const body = JSON.parse(r.body);
  assert.ok(r.body.length <= MAX_BYTES);
  assert.equal(body.kind, 'read');
  assert.equal(body.axis, 'cap');
  assert.equal(body.mc, '$16K');
  assert.equal(body.now, '16K');
  assert.equal(body.c.length, 44);
  assert.ok(body.c.flat().every((v: number) => v >= 0 && v <= 999));
});

test('a chart with no market read is unavailable with its reason, and keeps the cap it has', async () => {
  const r = await badgeChart('solana:abc', '1D', asking({
    '/coin/solana%3Aabc/market': { kind: 'read', candles: null, coin: { ticker: 'Mentat' } },
    '/coin/solana%3Aabc/about': { marketCapUsd: { v: 13_000 }, liquidityUsd: { v: null, why: 'not_read' } },
  }));
  const body = JSON.parse(r.body);
  assert.equal(body.kind, 'unavailable');
  assert.equal(body.why, 'market_not_read');
  assert.equal(body.mc, '$13K');
  assert.equal(body.liq, null);
  assert.equal((await badgeChart('solana:abc', '5m', asking({}))).status, 404);
});

test('pictures: only our own files are read, and rows name each colour once', async () => {
  assert.equal(picUrl('https://b', 'post', 'f'.repeat(32)), `https://b/post-pics/${'f'.repeat(32)}`);
  assert.equal(picUrl('https://b', 'face', '../x'), null);
  assert.equal(picUrl('https://b', 'coin', '8MkPonw1EsCVyPjdVF31BnTBFzPHHMZdrvZwk6aipump'), 'https://b/coin-logos/64/8MkPonw1EsCVyPjdVF31BnTBFzPHHMZdrvZwk6aipump');
  const px = new Uint8Array([255, 0, 0, 255, 0, 0, 255, 255, 255, 0, 0, 255, 0, 0, 0, 0]);
  assert.deepEqual(toRows(px, 2, 2, false), { w: 2, h: 2, pal: { A: 0xff0000, B: 0x0000ff }, rows: ['AB', 'A.'] });
  let fetched = 0;
  const pics = createBadgePics({ base: null, fetch: async () => (fetched++, { ok: true, arrayBuffer: async () => new ArrayBuffer(0) }) });
  assert.equal((await pics('post', 'a'.repeat(32))).status, 404);
  assert.equal(fetched, 0, 'no bucket, no fetch');
});

test("a poster's X picture is named for when our copy fails, and only an X profile picture path is ever read", () => {
  assert.equal(xFaceOf('https://pbs.twimg.com/profile_images/2105759759336923136/Dr-y8Esk_400x400.jpg'), '2105759759336923136.Dr-y8Esk_400x400.jpg');
  assert.equal(xFaceOf('https://evil.example/profile_images/1/a.jpg'), null);
  assert.equal(xFaceOf(null), null);
  assert.equal(picUrl('https://b', 'face', '2105759759336923136.Dr-y8Esk_400x400.jpg'), 'https://pbs.twimg.com/profile_images/2105759759336923136/Dr-y8Esk_400x400.jpg');
  assert.equal(picUrl('https://b', 'face', '1.../x.jpg'), null);
  assert.equal(picUrl('https://b', 'post', '2105759759336923136.Dr-y8Esk_400x400.jpg'), null, 'only faces may come from X');
});

test("the feed fills a coin row's unread cap in one read, and an outage keeps the dash", async () => {
  const coin = (addr: string) => ({ kind: 'matched', coin: { coinId: `solana:${addr}`, ticker: 'GTA', tradable: true, marketCapUsd: { v: null, why: 'not_read_yet' } } });
  const ask = asking({ '/rising': { posts: [post(1, { coins: coin('A1') }), post(2, { coins: coin('B2') }), post(3, { coins: { ...coin('C3'), coin: { ...coin('C3').coin, marketCapUsd: { v: 5_000 } } } })], next: null } });
  const asked: string[][] = [];
  const r = await badgeFeed('0', ask, async (a) => (asked.push([...a]), new Map([['A1', 625_000]])));
  const rows = JSON.parse(r.body).posts.map((p: { coin: { mc: unknown } }) => p.coin.mc);
  assert.deepEqual(rows, ['$625K', null, '$5K']);
  assert.deepEqual(asked, [['A1', 'B2']], 'one call, only the unread');
  const down = await badgeFeed('0', ask, async () => { throw new Error('outage'); });
  assert.deepEqual(JSON.parse(down.body).posts.map((p: { coin: { mc: unknown } }) => p.coin.mc), [null, null, '$5K']);
});

test('a full-screen picture is 64 x 43 and still fits one badge answer', async () => {
  const { default: sharp } = await import('sharp');
  /* A noisy picture: the worst case for the answer's size. */
  const noise = Buffer.from(Array.from({ length: 200 * 150 * 3 }, (_, i) => (i * 7919) % 256));
  const png = await sharp(noise, { raw: { width: 200, height: 150, channels: 3 } }).png().toBuffer();
  const pics = createBadgePics({ base: 'https://b', fetch: async () => ({ ok: true, arrayBuffer: async () => png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) as ArrayBuffer }) });
  const full = await pics('post', 'a'.repeat(32), 'full');
  const body = JSON.parse(full.body);
  assert.deepEqual([body.w, body.h], [64, 43]);
  assert.ok(full.body.length <= MAX_BYTES, `${full.body.length} bytes`);
  assert.deepEqual([JSON.parse((await pics('post', 'a'.repeat(32))).body).w], [75], 'the card size is kept apart');
});

test('a sharp picture comes in strips that each fit one badge answer and share one palette', async () => {
  const { default: sharp } = await import('sharp');
  const noise = Buffer.from(Array.from({ length: 400 * 300 * 3 }, (_, i) => (i * 7919) % 256));
  const png = await sharp(noise, { raw: { width: 400, height: 300, channels: 3 } }).png().toBuffer();
  let reads = 0;
  const pics = createBadgePics({ base: 'https://b', fetch: async () => (reads++, { ok: true, arrayBuffer: async () => png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) as ArrayBuffer }) });
  for (const [size, w, h] of [['sharp', 160, 108], ['cardsharp', 150, 60]] as const) {
    const first = JSON.parse((await pics('post', 'a'.repeat(32), size, 0)).body);
    assert.deepEqual([first.w, first.h, first.n], [w, h, Math.ceil(h / STRIP_ROWS)]);
    let rows = 0;
    for (let part = 0; part < first.n; part++) {
      const r = await pics('post', 'a'.repeat(32), size, part);
      assert.ok(r.body.length <= MAX_BYTES, `${size} part ${part}: ${r.body.length} bytes`);
      const b = JSON.parse(r.body);
      assert.deepEqual(b.pal, first.pal);
      assert.equal(b.y, part * STRIP_ROWS);
      rows += b.rows.length;
    }
    assert.equal(rows, h);
    assert.equal((await pics('post', 'a'.repeat(32), size, first.n)).status, 404);
  }
  assert.equal(reads, 2, 'one bucket read a size, however many strips');
});

test('faces and coin logos come in full colour at the size they are drawn, round, under one answer', async () => {
  const { default: sharp } = await import('sharp');
  const raw = Buffer.from(Array.from({ length: 400 * 400 * 3 }, (_, i) => (i * 7919 + (i % 400) * 31) % 256));
  const png = await sharp(raw, { raw: { width: 400, height: 400, channels: 3 } }).png().toBuffer();
  const pics = createBadgePics({ base: 'https://b', fetch: async () => ({ ok: true, arrayBuffer: async () => png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) as ArrayBuffer }) });
  for (const [kind, id, side] of [['face', 'f'.repeat(32), 32], ['coin', '8MkPonw1EsCVyPjdVF31BnTBFzPHHMZdrvZwk6aipump', 20]] as const) {
    const r = await pics(kind, id);
    assert.ok(r.body.length <= MAX_BYTES, `${kind}: ${r.body.length} bytes`);
    const b = JSON.parse(r.body) as { w: number; rows: string[]; pal: Record<string, number> };
    assert.equal(b.w, side);
    assert.ok(Object.keys(b.pal).length > 16, `${kind}: ${Object.keys(b.pal).length} colours`);
    assert.equal(b.rows[0]![0], '.', 'corners cut round');
    assert.ok(!('.' in b.pal));
  }
});
