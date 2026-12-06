/**
 * A video's signed file link: the time it stops loading is read from the links the gateway sent on
 * 2026-12-06 (queries shortened), and a link of any other shape has no time rather than a wrong one.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { fileLink, fileLinkExpiresAtMs } from './file-link.ts';

/* Read at 16:02 UTC on 6 Dec by a search, at 16:05 from a creator's page, and at 16:04 by id. */
const SEARCH = 'https://v19.tiktokcdn.com/024262a15e5b8502bc8b7c88a0c193ea/6b16d883/video/tos/alisg/tos-alisg-pve-0037c001/o02qFeWrGGVqLjfR95IHRbQneFwI6KvA9fGh4A/?a=1233&bt=228&mime_type=video_mp4&vvpl=1';
const CREATOR = 'https://v77.tiktokcdn-eu.com/29a1f9347ceaf4ca5b5501c11a47069c/6b16d9a3/video/tos/alisg/tos-alisg-ve-37c799-sg/oMHjUDlQULFSDilfEgxqFSrOVYRQFAfhEIcBgD/?a=1233&bt=742&mime_type=video_mp4';
const BY_ID = 'https://v16m.tiktokcdn-us.com/685bf9254dbc0d59bbf69f43b409de54/6b15dc0e/video/tos/useast2a/tos-useast2a-ve-68c810-euttp/ocERDEgAQAoga6EIIBfRSkFDNnsUgFf34uAk5Z/?a=1233&bt=210&mime_type=video_mp4';

test('★ the second path segment is the second the link stops loading: a day after a search, six hours after a by-id read', () => {
  assert.equal(fileLinkExpiresAtMs(SEARCH), Date.parse('2026-12-07T16:02:11Z'));
  assert.equal(fileLinkExpiresAtMs(CREATOR), Date.parse('2026-12-07T16:06:59Z'));
  assert.equal(fileLinkExpiresAtMs(BY_ID), Date.parse('2026-12-06T22:05:02Z'));
});

test('★ a link of any other shape has no time, so it is tried rather than believed dead', () => {
  assert.equal(fileLinkExpiresAtMs('https://v19.example/play'), null);
  assert.equal(fileLinkExpiresAtMs('https://v19.example/video/tos/6b16d883/file.mp4'), null, 'eight hex digits elsewhere in the path are not a time');
  assert.equal(fileLinkExpiresAtMs('https://v19.example/024262a15e5b8502bc8b7c88a0c193ea/6B16D883x/video/'), null);
  assert.equal(fileLinkExpiresAtMs('https://sf16.example/obj/tos-alisg-ve-2774/sound?x-expires=1796659331'), null, 'a cover or a sound signs in its query, not here');
  assert.equal(fileLinkExpiresAtMs('not a link'), null);
});

test('only a plain https link is kept', () => {
  assert.equal(fileLink(SEARCH), SEARCH);
  assert.equal(fileLink(` ${BY_ID} `), BY_ID);
  assert.equal(fileLink('http://v19.example/024262a15e5b8502bc8b7c88a0c193ea/6b16d883/video/'), null);
  assert.equal(fileLink('//v19.example/play'), null);
  assert.equal(fileLink(''), null);
  assert.equal(fileLink(null), null);
  assert.equal(fileLink({ url: SEARCH }), null);
});
