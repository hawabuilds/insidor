/** A narrative's sheet as its page reads it (story-sheet.ts): a post no feed holds says what its media is; a post with a card leaves that to the card. */

import test from 'node:test';
import assert from 'node:assert/strict';

import { decodeStorySheet } from './story-sheet.ts';

const STILL = 'https://pbs.twimg.com/amplify_video_thumb/1/img/a.jpg';
const MP4 = 'https://video.twimg.com/amplify_video/1/vid/avc1/720x1280/a.mp4';
const A = 'https://pbs.twimg.com/media/a.jpg';
const B = 'https://pbs.twimg.com/media/b.jpg';
const member = (over: Record<string, unknown>) => ({ itemId: 'x:1', postedAt: { at: 100 }, post: null, views: [], authorPictureUrl: null, authorPictureFile: null, ...over });
const sheet = (members: readonly unknown[]) => decodeStorySheet({ storyId: 'st_1', foundAt: { at: 1 }, members, more: false, coins: [], sourcesMissing: 0 });

test('★ a post with no card carries what a card would say of its media: a video, its size and its file', () => {
  const [m] = sheet([member({ thumbIsVideo: true, thumbSize: { width: 720, height: 1280 }, video: { playUrl: MP4, loops: false } })]).members;
  assert.deepEqual(m?.media, { thumbIsVideo: true, thumbSize: { width: 720, height: 1280 }, video: { playUrl: MP4, loops: false } });
});

test('★ a post with no card and several pictures carries them all', () => {
  const [m] = sheet([member({ thumbIsVideo: false, thumbSize: { width: 1200, height: 800 }, gallery: { items: [{ url: A, isVideo: false, size: { width: 1200, height: 800 } }, { url: B, isVideo: false }], more: 0 } })]).members;
  assert.equal(m?.media?.thumbIsVideo, false);
  assert.deepEqual(m?.media?.gallery, { items: [{ url: A, isVideo: false, size: { width: 1200, height: 800 } }, { url: B, isVideo: false }], more: 0 });
});

test('what does not read is left out, never guessed: a size of zero, a file that is not an https mp4, one picture as a gallery', () => {
  const [m] = sheet([member({ thumbIsVideo: true, thumbSize: { width: 0, height: 0 }, video: { playUrl: 'https://video.twimg.com/a.m3u8' }, gallery: { items: [{ url: STILL, isVideo: true }], more: 0 } })]).members;
  assert.deepEqual(m?.media, { thumbIsVideo: true });
});

test('a post from an older server, or one with nothing said of its media, has none', () => {
  const [old, nothing] = sheet([member({}), member({ itemId: 'x:2', thumbSize: { width: 5, height: 5 } })]).members;
  assert.equal(old?.media, undefined);
  assert.equal(nothing?.media, undefined, 'the server says thumbIsVideo with the rest; without it nothing is read');
});
