/**
 * Our copy of a post's video (post-video.ts): the statements, the fallback for a database without the
 * table, and the copy through the real media rule on every surface that plays a post: the card, the
 * narrative row, a listed post and the post sheet. And the source's signed file link, which must
 * never leave the service on any of them.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { CARD_MEDIA_SQL, galleryOf, listedMedia, pictureSize, withCardMedia } from './card-media.ts';
import { CARD_VIDEO, CARD_VIDEO_OWN_SQL, CARD_VIDEO_SQL, withCardVideos } from './card-video.ts';
import { linkedPostOf } from './coin-about.ts';
import { ROW_POSTS, withRowFaces } from './narrative-rows.ts';
import { createPostSheet, itemCard, SHEET_ITEM_SQL, SHEET_MEMBER, SHEET_POST, SHEET_QUOTED_MEDIA_SQL } from './post-sheet.ts';
import { copyJoin, copyRead, mediaWithCopy, readWithCopy, RECHECK_MS, type CopyRead } from './post-video.ts';
import type { Db, Row } from './queries.ts';
import { sheetMedia } from './sheet-media.ts';
import { STORY_MEMBERS, STORY_MEMBERS_FRAME, STORY_MEMBERS_OF, STORY_MEMBERS_OF_FRAME } from './story-sheet.ts';

const COPY = 'https://pub-x.r2.dev/post-videos/0123456789abcdef0123456789abcdef.mp4';
const COVER = 'https://p16.example/obj/cover.jpeg';
const STILL = 'https://pbs.twimg.com/ext_tw_video_thumb/1/pu/img/a.jpg';
const MP4 = 'https://video.twimg.com/ext_tw_video/1/pu/vid/720x1280/a.mp4?tag=12';
/** The source's own signed file link, as the stored entry will carry it for the copier. */
const SIGNED = 'https://v16.example/SIGNED-LINK/video/tos/?expires=1796600000&signature=abc';

/** A short video as it is stored: its cover and its length, no file of its own. */
const short = (extra: Row = {}): Row[] => [{ kind: 'image', uri: COVER, width: null, height: null, durationMs: 15_000, ...extra }];
const xVideo = (extra: Row = {}): Row[] => [{ kind: 'video', uri: STILL, width: 720, height: 1280, durationMs: 7_000, playUri: MP4, ...extra }];

const missing = () => Object.assign(new Error('relation "public.post_video" does not exist'), { code: '42P01' });

/**
 * What `mediaWithCopy` answers, in the test's own words. The expression itself was run on the real
 * database over these same shapes (2026-12-06, read only, no table touched) and answered the same.
 */
function laid(media: unknown, playUrl: string | null | undefined): unknown {
  if (typeof playUrl !== 'string' || !Array.isArray(media) || media.length === 0) return media;
  const first = media[0] as Row | null;
  if (typeof first !== 'object' || first === null || typeof first['durationMs'] !== 'number') return media;
  return [{ ...first, playUri: playUrl }, ...media.slice(1)];
}

interface World {
  /** Each post's stored media. */
  readonly items: Record<string, unknown>;
  /** post id → our copy's link (null: tried, no copy). `null` for the whole map: the table does not exist. */
  readonly copies: Record<string, string | null> | null;
  /** The cards the frame holds, the scroll holds, and the posts held only as rows. */
  readonly frame?: Record<string, Row>;
  readonly scroll?: Record<string, Row>;
  /** A narrative's listed posts, in order. */
  readonly listed?: readonly string[];
  /** The media of the post a post quotes. */
  readonly quoted?: unknown;
}

/** A database that answers each media read as the real one would, with or without the copies' table. */
function database(w: World): Db & { readonly asked: string[] } {
  const asked: string[] = [];
  const one = (read: CopyRead, sql: string) => sql === read.sql || sql === read.own;
  return {
    asked,
    async query(sql: string, params: readonly unknown[]): Promise<readonly Row[]> {
      asked.push(sql);
      const withCopy = sql.includes('public.post_video');
      if (withCopy && w.copies === null) throw missing();
      const media = (id: string) => (withCopy ? laid(w.items[id], w.copies?.[id]) : w.items[id]);
      const ids = (Array.isArray(params[0]) ? params[0] : []) as string[];
      const id = String(params[0]);
      if (one(CARD_VIDEO, sql)) return ids.filter((x) => x in w.items).map((x) => ({ item_id: x, media: media(x) }));
      if (one(ROW_POSTS, sql)) return ids.filter((x) => x in w.items).map((x) => ({ item_id: x, media: media(x), picture_url: null, picture_copy: null }));
      if (sql === CARD_MEDIA_SQL) return ids.filter((x) => x in w.items).map((x) => ({ item_id: x, media: w.items[x], copy_media: w.items[x] }));
      if (one(SHEET_POST, sql)) return w.frame?.[id] === undefined ? [] : [{ payload: w.frame[id], first_seen_at: new Date(500), media: media(id) }];
      if (one(SHEET_MEMBER, sql)) return w.scroll?.[id] === undefined ? [] : [{ payload: w.scroll[id], first_seen_at: new Date(500), media: media(id) }];
      if (sql === SHEET_ITEM_SQL) return id in w.items && id.startsWith('x:') ? [{ item_id: id, body: 'words', media: w.items[id], posted_at: new Date(100), first_seen_at: new Date(500), counters: {}, handle: 'a' }] : [];
      if (sql === SHEET_QUOTED_MEDIA_SQL) return [{ media: w.quoted ?? null }];
      if (one(STORY_MEMBERS, sql) || one(STORY_MEMBERS_OF, sql) || one(STORY_MEMBERS_FRAME, sql) || one(STORY_MEMBERS_OF_FRAME, sql)) {
        return (w.listed ?? []).map((x) => ({ item_id: x, posted_at: 100, thumb_url: (w.items[x] as Row[] | undefined)?.[0]?.['uri'] ?? null, media: media(x), post: w.frame?.[x] ?? null, listed: w.listed?.length, coins: { kind: 'none' } }));
      }
      return [];
    },
  };
}

const sheetOf = (db: Db) => createPostSheet({ db, log: { info: () => undefined, error: () => undefined } as never, quotes: null, images: null, keepMs: 60_000, now: () => 1_000 });
const card = (id: string, thumbUrl: string): Row => ({ id, thumbUrl, thumbIsVideo: true, coins: { kind: 'none' }, storyId: null });

/* ------------------------------------------------------------------ the statements */

test('the expression and its join are written in the statement\'s own names', () => {
  assert.match(mediaWithCopy('i', 'vc'), /^case when vc\.play_url is not null and jsonb_typeof\(i\.media\) = 'array' and jsonb_array_length\(i\.media\) > 0 /);
  assert.match(mediaWithCopy('p', 'c'), /then jsonb_set\(p\.media, '\{0,playUri\}', to_jsonb\(c\.play_url\)\) else p\.media end$/);
  assert.equal(copyJoin('p', 'c'), 'left join public.post_video c on c.item_id = p.item_id');
  assert.deepEqual(copyRead('p', 'c', (media, join) => `select ${media} from public.item p ${join}`), {
    sql: `select ${mediaWithCopy('p', 'c')} from public.item p left join public.post_video c on c.item_id = p.item_id`,
    own: 'select p.media from public.item p ',
  });
});

test('★ every read that plays a post\'s media is one template written twice, and the plain one never names the table', () => {
  const reads = { CARD_VIDEO, ROW_POSTS, SHEET_POST, SHEET_MEMBER, STORY_MEMBERS, STORY_MEMBERS_FRAME, STORY_MEMBERS_OF, STORY_MEMBERS_OF_FRAME };
  for (const [name, read] of Object.entries(reads)) {
    assert.equal(read.sql.split('public.post_video').length - 1, 1, `${name} reads the copy once`);
    assert.ok(read.sql.includes(copyJoin('i', 'vc')), `${name} reads it by the post's id`);
    assert.ok(!read.own.includes('post_video') && !read.own.includes('jsonb_set'), `${name} without it is the post's own media`);
    assert.equal(read.sql.replace(mediaWithCopy('i', 'vc'), 'i.media').replace(copyJoin('i', 'vc'), ''), read.own, `${name} differs in the copy alone`);
  }
  assert.equal(CARD_VIDEO_SQL, CARD_VIDEO.sql);
  assert.equal(CARD_VIDEO_OWN_SQL, CARD_VIDEO.own, 'what the badge reads');
});

/* ------------------------------------------------------------------ a database without the table */

const READ: CopyRead = { sql: 'with copy', own: 'plain' };

test('with the table there, a read is one statement', async () => {
  const asked: string[] = [];
  const db: Db = { query: async (sql) => { asked.push(sql); return [{ n: 1 }]; } };
  assert.deepEqual(await readWithCopy(db, READ, ['a']), [{ n: 1 }]);
  await readWithCopy(db, READ, ['a']);
  assert.deepEqual(asked, ['with copy', 'with copy']);
});

test('★ a database without the table answers the plain statement, remembers the miss, and looks again about once a minute', async () => {
  const asked: [string, readonly unknown[]][] = [];
  let there = false;
  let at = 1_000_000;
  const now = () => at;
  const db: Db = { query: async (sql, params) => { asked.push([sql, params]); if (sql === READ.sql && !there) throw missing(); return [{ from: sql }]; } };

  assert.deepEqual(await readWithCopy(db, READ, ['a'], now), [{ from: 'plain' }]);
  assert.deepEqual(asked, [['with copy', ['a']], ['plain', ['a']]], 'the miss costs the second statement, with the same parameters');

  asked.length = 0;
  at += RECHECK_MS - 1;
  assert.deepEqual(await readWithCopy(db, READ, ['b'], now), [{ from: 'plain' }]);
  assert.deepEqual(asked.map((q) => q[0]), ['plain'], 'inside the minute the table is not looked for');

  asked.length = 0;
  at += 1;
  await readWithCopy(db, READ, ['c'], now);
  assert.deepEqual(asked.map((q) => q[0]), ['with copy', 'plain'], 'a minute on, one read looks again');
  asked.length = 0;
  at += 5;
  await readWithCopy(db, READ, ['d'], now);
  assert.deepEqual(asked.map((q) => q[0]), ['plain'], 'and the next minute starts from that look');

  /* The migration lands: the next look finds the table, and every read after it is one statement. */
  there = true;
  asked.length = 0;
  at += RECHECK_MS;
  assert.deepEqual(await readWithCopy(db, READ, ['e'], now), [{ from: 'with copy' }]);
  await readWithCopy(db, READ, ['f'], now);
  assert.deepEqual(asked.map((q) => q[0]), ['with copy', 'with copy']);
});

test('reads side by side when the minute is up: one looks, the rest do not wait on it', async () => {
  const asked: string[] = [];
  let at = 0;
  const db: Db = { query: async (sql) => { asked.push(sql); await Promise.resolve(); if (sql === READ.sql) throw missing(); return []; } };
  await readWithCopy(db, READ, [], () => at);
  asked.length = 0;
  at = RECHECK_MS;
  await Promise.all([readWithCopy(db, READ, [], () => at), readWithCopy(db, READ, [], () => at), readWithCopy(db, READ, [], () => at)]);
  assert.equal(asked.filter((s) => s === 'with copy').length, 1);
  assert.equal(asked.filter((s) => s === 'plain').length, 3);
});

test('any other failure is the caller\'s, unchanged, and is not taken for a missing table', async () => {
  const boom = Object.assign(new Error('timeout'), { code: '57014' });
  const asked: string[] = [];
  const db: Db = { query: async (sql) => { asked.push(sql); throw boom; } };
  await assert.rejects(readWithCopy(db, READ, []), (e) => e === boom);
  await assert.rejects(readWithCopy(db, READ, []), (e) => e === boom);
  assert.deepEqual(asked, ['with copy', 'with copy'], 'the plain statement is not tried, and nothing is remembered');
});

test('★ some other table missing is not this one: the error reaches the caller\'s own fallback and nothing is remembered', async () => {
  const asked: string[] = [];
  let scroll = false;
  /* Both statements name the scroll's table; only the first names the copies'. */
  const db: Db = { query: async (sql) => { asked.push(sql); if (!scroll) throw Object.assign(new Error('relation "public.feed_post" does not exist'), { code: '42P01' }); return []; } };
  await assert.rejects(readWithCopy(db, READ, []), (e) => (e as { code?: string }).code === '42P01');
  assert.deepEqual(asked, ['with copy', 'plain']);
  scroll = true;
  asked.length = 0;
  await readWithCopy(db, READ, []);
  assert.deepEqual(asked, ['with copy'], 'the copies\' table was never the missing one');
});

test('a miss is remembered for the database that answered it, not for another', async () => {
  const without: Db = { query: async (sql) => { if (sql === READ.sql) throw missing(); return []; } };
  await readWithCopy(without, READ, []);
  const asked: string[] = [];
  await readWithCopy({ query: async (sql) => { asked.push(sql); return []; } }, READ, []);
  assert.deepEqual(asked, ['with copy']);
});

/* ------------------------------------------------------------------ the copy on every surface */

test('★ a short video with our copy plays as a video, never a GIF: the card, the narrative row, a listed post and the sheet', async () => {
  const world: World = {
    items: { 'tiktok:1': short(), 'tiktok:2': short() },
    copies: { 'tiktok:1': COPY, 'tiktok:2': COPY },
    frame: { 'tiktok:1': card('tiktok:1', COVER) },
    scroll: { 'tiktok:2': card('tiktok:2', COVER) },
    /* tiktok:2 is on no frame, so the narrative page draws it from its listing. */
    listed: ['tiktok:1', 'tiktok:2'],
  };
  const video = { playUrl: COPY, loops: false };

  /* The rule itself, on what the statement hands it. */
  const m = sheetMedia(laid(short(), COPY));
  assert.deepEqual(m, { kind: 'video', posterUrl: COVER, playUrl: COPY, loops: false, width: null, height: null, durationMs: 15_000 });
  assert.deepEqual(listedMedia(laid(short(), COPY), COVER), { thumbIsVideo: true, video });

  /* A feed card. */
  const [onCard] = await withCardVideos<Row>(database(world), [card('tiktok:1', COVER)]);
  assert.deepEqual(onCard?.['video'], video);

  /* The Narratives tab's row. */
  const [row] = await withRowFaces(database(world), [{ id: 's1', rowPosts: [{ id: 'tiktok:1', thumbUrl: COVER }] }]) as { rowPosts: Row[] }[];
  assert.deepEqual([row?.rowPosts[0]?.['thumbIsVideo'], row?.rowPosts[0]?.['video']], [true, video]);

  /* The narrative page: a post with a card, and one drawn from its listing. */
  const story = JSON.parse((await sheetOf(database(world)).story('st_1')).body);
  assert.deepEqual(story.members[0].post.video, video, 'a card on the narrative page');
  assert.deepEqual([story.members[1].post, story.members[1].thumbIsVideo, story.members[1].video], [null, true, video], 'a listed post no feed holds');

  /* The post sheet, from the frame and from the scroll. */
  for (const id of ['tiktok:1', 'tiktok:2']) {
    const body = JSON.parse((await sheetOf(database(world)).sheet(id)).body);
    assert.deepEqual(body.media, { kind: 'video', posterUrl: COVER, playUrl: COPY, loops: false, width: null, height: null, durationMs: 15_000 }, id);
  }
});

test('★ with no copy nothing changes: not copied yet, tried without a copy, and an X video with its own file', async () => {
  const world: World = {
    items: { 'tiktok:1': short(), 'tiktok:2': short(), 'x:9': xVideo() },
    copies: { 'tiktok:2': null },
    frame: { 'tiktok:1': card('tiktok:1', COVER), 'tiktok:2': card('tiktok:2', COVER), 'x:9': card('x:9', STILL) },
    listed: ['tiktok:1', 'x:9'],
  };
  const cards = [card('tiktok:1', COVER), card('tiktok:2', COVER), card('x:9', STILL)];
  const out = await withCardVideos<Row>(database(world), cards);
  assert.equal(out[0], cards[0], 'a short video not copied yet is the same card');
  assert.equal(out[1], cards[1], 'so is one whose copy was tried and not made');
  assert.deepEqual(out[2]?.['video'], { playUrl: MP4, loops: false }, 'an X video plays its own file');

  const [row] = await withRowFaces(database(world), [{ id: 's1', rowPosts: [{ id: 'tiktok:1', thumbUrl: COVER }, { id: 'x:9', thumbUrl: STILL }] }]) as { rowPosts: Row[] }[];
  assert.deepEqual(row?.rowPosts[0], { id: 'tiktok:1', thumbUrl: COVER, authorPictureUrl: null, authorPictureFile: null, thumbIsVideo: true });
  assert.deepEqual(row?.rowPosts[1]?.['video'], { playUrl: MP4, loops: false });

  const tt = JSON.parse((await sheetOf(database(world)).sheet('tiktok:1')).body);
  assert.deepEqual(tt.media, { kind: 'video', posterUrl: COVER, playUrl: null, loops: false, width: null, height: null, durationMs: 15_000 });
  const x = JSON.parse((await sheetOf(database(world)).sheet('x:9')).body);
  assert.deepEqual(x.media, { kind: 'video', posterUrl: STILL, playUrl: MP4, loops: false, width: 720, height: 1280, durationMs: 7_000 });

  /* And each answer is the one the plain statement gives. */
  const plain: World = { ...world, copies: null };
  assert.deepEqual(await withCardVideos<Row>(database(plain), cards), out);
  assert.equal((await sheetOf(database(plain)).sheet('x:9')).body, JSON.stringify(x));
  assert.equal((await sheetOf(database(plain)).story('st_1')).body, (await sheetOf(database(world)).story('st_1')).body);
});

test('★ a database without the table: every X video still plays, a short video is its still, and no read fails', async () => {
  const world: World = {
    items: { 'tiktok:1': short(), 'x:9': xVideo(), 'x:8': xVideo() },
    copies: null,
    frame: { 'tiktok:1': card('tiktok:1', COVER), 'x:9': card('x:9', STILL) },
    scroll: { 'x:8': card('x:8', STILL) },
    listed: ['x:9', 'x:8', 'tiktok:1'],
  };
  const video = { playUrl: MP4, loops: false };
  const db = database(world);

  const cards = [card('tiktok:1', COVER), card('x:9', STILL)];
  const out = await withCardVideos<Row>(db, cards);
  assert.equal(out[0], cards[0]);
  assert.deepEqual(out[1]?.['video'], video, 'the card read used to drop every video on this error');
  assert.deepEqual(db.asked, [CARD_VIDEO.sql, CARD_VIDEO.own]);

  /* The miss is remembered: every read after it is the plain statement alone. */
  db.asked.length = 0;
  const [row] = await withRowFaces(db, [{ id: 's1', rowPosts: [{ id: 'x:9', thumbUrl: STILL }] }]) as { rowPosts: Row[] }[];
  assert.deepEqual(row?.rowPosts[0]?.['video'], video);
  const sheet = sheetOf(db);
  assert.equal(JSON.parse((await sheet.sheet('x:9')).body).media.playUrl, MP4, 'the sheet, from the frame');
  assert.equal(JSON.parse((await sheet.sheet('x:8')).body).media.playUrl, MP4, 'the sheet, from the scroll');
  const story = JSON.parse((await sheet.story('st_1')).body);
  assert.deepEqual(story.members[0].post.video, video, 'a card on the narrative page');
  assert.deepEqual(story.members[1].video, video, 'a listed post no feed holds');
  assert.equal('video' in story.members[2].post, false);
  assert.ok(!db.asked.some((sql) => sql.includes('post_video')), 'the table is not asked for again inside the minute');
});

test('a fresh process on a database without the table: the sheet and the narrative page each fall back on their first read', async () => {
  const world: World = { items: { 'x:8': xVideo() }, copies: null, scroll: { 'x:8': card('x:8', STILL) }, listed: ['x:8'] };
  assert.equal(JSON.parse((await sheetOf(database(world)).sheet('x:8')).body).media.playUrl, MP4);
  assert.deepEqual(JSON.parse((await sheetOf(database(world)).story('st_1')).body).members[0].video, { playUrl: MP4, loops: false });
  assert.deepEqual(JSON.parse((await sheetOf(database(world)).storyPosts('st_1', ['x:8'])).body).members[0].video, { playUrl: MP4, loops: false });
});

test('★ two tables may be missing, each with its own fallback: the scroll\'s (0075) and the copies\'', async () => {
  for (const copies of [true, false]) {
    const asked: string[] = [];
    const db: Db = { query: async (sql) => {
      asked.push(sql);
      if (sql.includes('public.feed_post')) throw Object.assign(new Error('relation "public.feed_post" does not exist'), { code: '42P01' });
      if (sql.includes('public.post_video') && !copies) throw missing();
      if (sql === STORY_MEMBERS_FRAME.sql) return [{ item_id: 'tiktok:1', posted_at: 100, thumb_url: COVER, media: laid(short(), COPY), post: null, listed: 1, coins: { kind: 'none' } }];
      if (sql === STORY_MEMBERS_FRAME.own) return [{ item_id: 'tiktok:1', posted_at: 100, thumb_url: COVER, media: short(), post: null, listed: 1, coins: { kind: 'none' } }];
      return [];
    } };
    const [member] = JSON.parse((await sheetOf(db).story('st_1')).body).members;
    const members = asked.filter((sql) => sql.includes('jsonb_array_elements'));
    if (copies) {
      assert.deepEqual(members, [STORY_MEMBERS.sql, STORY_MEMBERS.own, STORY_MEMBERS_FRAME.sql], 'the plain statement failing too says the scroll is the missing one');
      assert.deepEqual(member.video, { playUrl: COPY, loops: false }, 'and the frame\'s read still carries the copy');
    } else {
      assert.deepEqual(members, [STORY_MEMBERS.sql, STORY_MEMBERS.own, STORY_MEMBERS_FRAME.sql, STORY_MEMBERS_FRAME.own]);
      assert.deepEqual([member.thumbIsVideo, 'video' in member], [true, false]);
    }
    /* The post sheet's scroll read on such a database is a 404 for a post no frame holds, as before. */
    assert.equal((await sheetOf(db).sheet('tiktok:404')).status, 404);
  }
});

test('★ a copy is never a GIF: an entry stored without its length reads as if it had no copy', async () => {
  /* The rule reads a file with no length as a looping, silent clip; that is what laying it would send. */
  assert.deepEqual([sheetMedia([{ kind: 'image', uri: COVER, durationMs: null, playUri: COPY }])?.kind, sheetMedia([{ kind: 'image', uri: COVER, durationMs: null, playUri: COPY }])?.loops], ['image', true]);
  assert.match(mediaWithCopy('i', 'vc'), /and jsonb_typeof\(i\.media #> '\{0,durationMs\}'\) = 'number'\s+then jsonb_set/);

  const world: World = { items: { 'tiktok:1': short({ durationMs: null }) }, copies: { 'tiktok:1': COPY }, frame: { 'tiktok:1': card('tiktok:1', COVER) } };
  const cards = [card('tiktok:1', COVER)];
  assert.deepEqual(await withCardVideos<Row>(database(world), cards), cards);
  const body = JSON.parse((await sheetOf(database(world)).sheet('tiktok:1')).body);
  assert.deepEqual([body.media.kind, body.media.playUrl, body.media.loops], ['image', null, false]);
});

/* ------------------------------------------------------------------ the signed link stays here */

test('★ the source\'s signed file link never leaves the service: not on a card, a row, a gallery, a sheet, a narrative page or a coin\'s linked post', async () => {
  const PIC = 'https://pbs.twimg.com/media/second.jpg';
  const several = [...xVideo({ fileUri: SIGNED }), { kind: 'image', uri: PIC, width: 900, height: 1200, fileUri: SIGNED }];
  for (const copies of [{ 'tiktok:1': COPY }, null]) {
    const world: World = {
      items: { 'tiktok:1': short({ fileUri: SIGNED }), 'x:9': several, 'x:7': several, 'x:6': [] },
      copies,
      frame: { 'tiktok:1': card('tiktok:1', COVER), 'x:6': { ...card('x:6', STILL), thumbIsVideo: false, quote: { id: 'x:9', thumbUrl: STILL } } },
      scroll: { 'x:9': card('x:9', STILL) },
      listed: ['tiktok:1', 'x:9', 'x:7'],
      quoted: several,
    };
    const cards = [card('tiktok:1', COVER), card('x:9', STILL)];
    const sent = JSON.stringify([
      await withCardVideos(database(world), cards),
      await withCardMedia(database(world), cards),
      await withRowFaces(database(world), [{ id: 's1', rowPosts: [{ id: 'tiktok:1', thumbUrl: COVER }, { id: 'x:9', thumbUrl: STILL }] }]),
      /* The sheet: from the frame, from the scroll, the stored X post no feed held, and a post showing its quoted post's media. */
      ...(await Promise.all(['tiktok:1', 'x:9', 'x:7', 'x:6'].map(async (id) => (await sheetOf(database(world)).sheet(id)).body))),
      (await sheetOf(database(world)).story('st_1')).body,
      (await sheetOf(database(world)).storyPosts('st_1', ['x:7'])).body,
      linkedPostOf({ item_id: 'x:9', body: 'words', media: several, posted_at: new Date(100), first_seen_at: new Date(500), reach: 5, reach_at: 600, handle: 'a' }),
      itemCard({ item_id: 'x:9', body: 'words', media: several, counters: {} }),
      [sheetMedia(world.items['tiktok:1']), sheetMedia(several), listedMedia(several, STILL), galleryOf(several), pictureSize(several, PIC)],
    ]);
    /* The reads did answer with media (the test is not passing on empty replies)… */
    assert.ok(sent.includes(MP4) && sent.includes(PIC) && sent.includes(COVER));
    assert.equal(sent.includes(COPY), copies !== null, 'our copy goes out when we hold one');
    /* …and neither the link nor its field's name is anywhere in them. */
    assert.ok(!sent.includes('SIGNED-LINK') && !sent.includes('fileUri') && !sent.includes('v16.example'));
  }
});

test('a signed link is never mistaken for the playable file, whatever it ends in', () => {
  const m = sheetMedia([{ kind: 'image', uri: COVER, durationMs: 15_000, fileUri: 'https://v16.example/SIGNED-LINK/a.mp4' }]);
  assert.deepEqual([m?.kind, m?.playUrl], ['video', null]);
  assert.deepEqual(listedMedia([{ kind: 'image', uri: COVER, durationMs: 15_000, fileUri: 'https://v16.example/SIGNED-LINK/a.mp4' }], COVER), { thumbIsVideo: true });
});
