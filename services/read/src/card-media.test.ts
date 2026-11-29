/** A card's media (card-media.ts): the size of the picture the card shows, found by its link, and every picture of a post that holds several; never a guess, and a feed served as before without them. */

import test from 'node:test';
import assert from 'node:assert/strict';

import { CARD_MEDIA_SQL, GALLERY_MAX, galleryOf, listedMedia, pictureSize, withCardMedia } from './card-media.ts';

const missing = () => Object.assign(new Error('missing'), { code: '42P01' });
const PIC = 'https://pbs.twimg.com/media/a.jpg';
const SECOND = 'https://pbs.twimg.com/media/b.jpg';
const STILL = 'https://pbs.twimg.com/amplify_video_thumb/1/img/a.jpg';
const MP4 = 'https://video.twimg.com/amplify_video/1/vid/avc1/720x1280/a.mp4?tag=14';
const COVER = 'https://p16-common-sign.tiktokcdn-eu.com/tos/cover.jpeg?x-expires=1';
const picture = (n: number, width = 1200, height = 800) => ({ kind: 'image', uri: `https://pbs.twimg.com/media/p${n}.jpg`, width, height, durationMs: null });

test('a picture reports the size the source gave it', () => {
  assert.deepEqual(pictureSize([{ kind: 'image', uri: PIC, width: 1170, height: 1529, durationMs: null }], PIC), { width: 1170, height: 1529 });
});

test('a video\'s still and a GIF\'s report theirs, which is the video\'s own shape', () => {
  assert.deepEqual(pictureSize([{ kind: 'video', uri: STILL, width: 1280, height: 662, durationMs: 9264, playUri: MP4 }], STILL), { width: 1280, height: 662 });
  assert.deepEqual(pictureSize([{ kind: 'video', uri: STILL, width: 400, height: 480, durationMs: null, loops: true }], STILL), { width: 400, height: 480 });
});

test('★ the size is the shown picture\'s, found by its link, not the first entry\'s', () => {
  const media = [{ kind: 'image', uri: PIC, width: 1936, height: 1922 }, { kind: 'image', uri: SECOND, width: 1046, height: 2048 }];
  assert.deepEqual(pictureSize(media, SECOND), { width: 1046, height: 2048 });
  assert.equal(pictureSize(media, 'https://pbs.twimg.com/media/other.jpg'), null);
});

test('★ no size reported is no size: missing, zero, negative, text or not finite', () => {
  for (const [width, height] of [[null, null], [0, 0], [1200, 0], [-1, 800], ['1200', '800'], [Number.NaN, 800], [Number.POSITIVE_INFINITY, 800]] as const) {
    assert.equal(pictureSize([{ kind: 'image', uri: PIC, width, height }], PIC), null);
  }
  assert.equal(pictureSize([{ kind: 'image', uri: PIC }], PIC), null);
});

test('★ a cover standing in for a video (a picture with a length) reports none: its numbers are the player\'s', () => {
  assert.equal(pictureSize([{ kind: 'image', uri: COVER, width: 720, height: 720, durationMs: 15000 }], COVER), null);
});

test('media that is not a list, or a link that is not one, is no size', () => {
  assert.equal(pictureSize(null, PIC), null);
  assert.equal(pictureSize({ uri: PIC, width: 1, height: 1 }, PIC), null);
  assert.equal(pictureSize([null, 'x', { kind: 'image', uri: PIC, width: 10, height: 20 }], null), null);
  assert.deepEqual(pictureSize([null, 'x', { kind: 'image', uri: PIC, width: 10, height: 20 }], PIC), { width: 10, height: 20 });
});

test('★ a post with several pictures has a gallery, in its own order, each with its size; one picture has none', () => {
  assert.equal(galleryOf([picture(1)]), null);
  assert.equal(galleryOf([]), null);
  assert.equal(galleryOf(null), null);
  assert.deepEqual(galleryOf([picture(1, 1257, 1658), picture(2, 1484, 2047)]), {
    items: [
      { url: 'https://pbs.twimg.com/media/p1.jpg', isVideo: false, size: { width: 1257, height: 1658 } },
      { url: 'https://pbs.twimg.com/media/p2.jpg', isVideo: false, size: { width: 1484, height: 2047 } },
    ],
    more: 0,
  });
});

test('the gallery carries the first four and says how many more the post holds', () => {
  const g = galleryOf([1, 2, 3, 4, 5, 6, 7].map((n) => picture(n)));
  assert.equal(g?.items.length, GALLERY_MAX);
  assert.equal(g?.more, 3);
  assert.deepEqual(g?.items.map((i) => i.url.slice(-6)), ['p1.jpg', 'p2.jpg', 'p3.jpg', 'p4.jpg']);
});

test('★ a video in a gallery carries its still, its own size and the file the post sheet would play; a GIF loops', () => {
  const g = galleryOf([
    { kind: 'video', uri: STILL, width: 1080, height: 1960, durationMs: 7226, playUri: MP4 },
    picture(2, 1046, 2048),
    { kind: 'video', uri: 'https://pbs.twimg.com/tweet_video_thumb/g.jpg', width: 400, height: 480, durationMs: null, loops: true, playUri: 'https://video.twimg.com/tweet_video/g.mp4' },
    { kind: 'video', uri: 'https://pbs.twimg.com/ext_tw_video_thumb/2/pu/img/n.jpg', width: 720, height: 720, durationMs: 4000, playUri: 'https://video.twimg.com/n.m3u8' },
  ]);
  assert.deepEqual(g?.items[0], { url: STILL, isVideo: true, size: { width: 1080, height: 1960 }, video: { playUrl: MP4, loops: false } });
  assert.deepEqual(g?.items[1], { url: 'https://pbs.twimg.com/media/p2.jpg', isVideo: false, size: { width: 1046, height: 2048 } });
  assert.deepEqual(g?.items[2]?.video, { playUrl: 'https://video.twimg.com/tweet_video/g.mp4', loops: true });
  /* A file the phone cannot play is no file: the tile shows the still. */
  assert.deepEqual(g?.items[3], { url: 'https://pbs.twimg.com/ext_tw_video_thumb/2/pu/img/n.jpg', isVideo: true, size: { width: 720, height: 720 } });
});

test('★ only real pictures count: no link, a link that is not https, a video file where a still should be, or another kind is left out', () => {
  const g = galleryOf([
    picture(1),
    { kind: 'image', uri: 'http://insecure.example/a.jpg', width: 5, height: 5 },
    { kind: 'video', uri: 'https://video.twimg.com/a.mp4', width: 5, height: 5 },
    { kind: 'audio', uri: 'https://example.com/a.mp3' },
    { kind: 'image', width: 5, height: 5 },
    'x',
    null,
    { kind: 'image', uri: SECOND },
  ]);
  assert.deepEqual(g, { items: [{ url: 'https://pbs.twimg.com/media/p1.jpg', isVideo: false, size: { width: 1200, height: 800 } }, { url: SECOND, isVideo: false }], more: 0 });
  /* With only one real picture left there is no gallery. */
  assert.equal(galleryOf([picture(1), { kind: 'video', uri: 'https://video.twimg.com/a.mp4' }]), null);
});

test('★ a post drawn from its listing carries what a card would: the shown picture\'s size, the gallery, whether it is a video and its file', () => {
  assert.deepEqual(listedMedia([{ kind: 'video', uri: STILL, width: 720, height: 1280, durationMs: 4000, playUri: MP4 }], STILL), { thumbIsVideo: true, thumbSize: { width: 720, height: 1280 }, video: { playUrl: MP4, loops: false } });
  assert.deepEqual(listedMedia([picture(1, 900, 1200)], 'https://pbs.twimg.com/media/p1.jpg'), { thumbIsVideo: false, thumbSize: { width: 900, height: 1200 } });
  /* A cover standing in for a video with no file here: a video, of no known size, with nothing to play. */
  assert.deepEqual(listedMedia([{ kind: 'image', uri: COVER, width: 720, height: 720, durationMs: 15000 }], COVER), { thumbIsVideo: true });
  /* Nothing stored: not a video, and nothing else said. */
  assert.deepEqual(listedMedia(null, PIC), { thumbIsVideo: false });
  assert.deepEqual(Object.keys(listedMedia([picture(1), picture(2)], 'https://pbs.twimg.com/media/p1.jpg')).sort(), ['gallery', 'thumbIsVideo', 'thumbSize']);
});

test('a card with a sized picture carries it; a card with no picture, or nothing known, is the same object', async () => {
  const db = { query: async () => [
    { item_id: 'x:1', media: [{ kind: 'image', uri: PIC, width: 1200, height: 800 }], copy_media: null },
    { item_id: 'x:3', media: [{ kind: 'image', uri: SECOND }], copy_media: null },
  ] };
  const cards = [{ id: 'x:1', thumbUrl: PIC }, { id: 'x:2', thumbUrl: null }, { id: 'x:3', thumbUrl: SECOND }];
  const out = await withCardMedia(db, cards);
  assert.deepEqual(out[0], { id: 'x:1', thumbUrl: PIC, thumbSize: { width: 1200, height: 800 } });
  assert.equal(out[1], cards[1]);
  assert.equal(out[2], cards[2]);
});

test('★ a card of a post with several pictures carries its gallery beside the shown picture\'s size', async () => {
  const media = [picture(1, 2048, 1537), picture(2, 1536, 2048), picture(3, 1536, 2048)];
  const db = { query: async () => [{ item_id: 'x:1', media, copy_media: null }] };
  const [card] = await withCardMedia<Record<string, unknown>>(db, [{ id: 'x:1', thumbUrl: 'https://pbs.twimg.com/media/p1.jpg' }]);
  assert.deepEqual(card?.['thumbSize'], { width: 2048, height: 1537 });
  assert.deepEqual((card?.['gallery'] as { items: unknown[]; more: number }).items.length, 3);
  assert.equal((card?.['gallery'] as { more: number }).more, 0);
});

test('★ a card that leads with its quoted post\'s picture takes that post\'s size, from its row or the copy its quote carried, and never its gallery', async () => {
  const asked: unknown[][] = [];
  const db = { query: async (sql: string, params: readonly unknown[]) => {
    assert.equal(sql, CARD_MEDIA_SQL);
    asked.push([...params]);
    return [
      { item_id: 'x:1', media: [], copy_media: null },
      { item_id: 'x:9', media: [{ kind: 'image', uri: PIC, width: 900, height: 1200 }, picture(2)], copy_media: null },
      { item_id: 'x:2', media: [], copy_media: null },
      { item_id: 'x:8', media: null, copy_media: [{ kind: 'video', uri: STILL, width: 720, height: 1280, durationMs: 4000 }] },
    ];
  } };
  const out = await withCardMedia<Record<string, unknown>>(db, [
    { id: 'x:1', thumbUrl: PIC, quote: { id: 'x:9', thumbUrl: PIC } },
    { id: 'x:2', thumbUrl: STILL, quote: { id: 'x:8', thumbUrl: STILL } },
  ]);
  assert.deepEqual(asked, [[['x:1', 'x:9', 'x:2', 'x:8']]]);
  assert.deepEqual(out[0]?.['thumbSize'], { width: 900, height: 1200 });
  assert.equal('gallery' in (out[0] ?? {}), false);
  assert.deepEqual(out[1]?.['thumbSize'], { width: 720, height: 1280 });
});

test('a card with a picture of its own never takes its quoted post\'s size', async () => {
  let asked: unknown[] = [];
  const db = { query: async (_sql: string, params: readonly unknown[]) => {
    asked = [...params];
    return [{ item_id: 'x:1', media: [{ kind: 'image', uri: PIC }], copy_media: null }, { item_id: 'x:9', media: [{ kind: 'image', uri: SECOND, width: 5, height: 5 }], copy_media: null }];
  } };
  const cards = [{ id: 'x:1', thumbUrl: PIC, quote: { id: 'x:9', thumbUrl: SECOND } }];
  const out = await withCardMedia(db, cards);
  assert.deepEqual(asked, [['x:1']]);
  assert.equal(out[0], cards[0]);
});

test('a feed with no pictures asks nothing', async () => {
  let asked = false;
  const db = { query: async () => { asked = true; return []; } };
  const cards = [{ id: 'x:1', thumbUrl: null }, { id: 'x:2' }, 'not a card', null];
  assert.equal(await withCardMedia(db, cards), cards);
  assert.equal(asked, false);
});

test('a database without the tables serves the feed as before; any other failure is not swallowed', async () => {
  const cards = [{ id: 'x:1', thumbUrl: PIC }];
  assert.equal(await withCardMedia({ query: async () => { throw missing(); } }, cards), cards);
  await assert.rejects(withCardMedia({ query: async () => { throw new Error('down'); } }, cards), /down/);
});
