/** The TikTok player's decisions (tiktok-player.ts): which posts get it, its address, and what its messages mean. */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { feedPlayerUrl, isUsageLimit, LIMIT_REST_MS, noteUsageLimit, playerCommand, resting, viewerPlayerUrl, playerErrorOf, playerSays, playerUrl, tiktokVideoId } from './tiktok-player.ts';

const T = 'https://www.tiktok.com';

test('only a TikTok post id has a TikTok video id', () => {
  assert.equal(tiktokVideoId('tiktok:7696270351092944149'), '7696270351092944149');
  assert.equal(tiktokVideoId('x:2109995948407476369'), null);
  assert.equal(tiktokVideoId('tiktok:abc'), null);
});

test("★ the player never starts itself and is never told to be muted, so a tap on it plays with sound", () => {
  const url = playerUrl('7696270351092944149');
  assert.match(url, /^https:\/\/www\.tiktok\.com\/player\/v1\/7696270351092944149\?.*autoplay=0/);
  assert.doesNotMatch(url, /muted|autoplay=1/);
});

test("★ only the player's own messages count, and a playback error is a failure", () => {
  assert.equal(playerSays(T, '{"type":"onPlayerReady","x-tiktok-player":true}'), 'ready');
  assert.equal(playerSays(T, '{"type":"onPlayerError","value":{"errorCode":3001,"errorType":"PLAYBACK_ERROR"},"x-tiktok-player":true}'), 'failed');
  assert.equal(playerSays(T, '{"type":"onStateChange","value":1,"x-tiktok-player":true}'), 'playing');
  assert.equal(playerSays(T, '{"type":"onStateChange","value":3,"x-tiktok-player":true}'), 'alive', 'buffering is not playing');
  assert.equal(playerSays(T, '[tea-sdk]ready'), 'alive', "the page's own plain-text hello means the page is up");
  assert.equal(playerSays('https://evil.example', '{"type":"onPlayerReady","x-tiktok-player":true}'), null);
  assert.equal(playerSays(T, { type: 'onPlayerError' }), 'alive', 'without the player mark it is not the player');
});

test("★ the feed's player starts itself and loops with no controls (a tap opens full screen); the full-screen one carries on with its volume button, never forced muted", () => {
  const url = new URL(feedPlayerUrl('7696270351092944149'));
  assert.equal(url.origin + url.pathname, 'https://www.tiktok.com/player/v1/7696270351092944149');
  const q = Object.fromEntries(url.searchParams);
  assert.equal(q['autoplay'], '1');
  assert.equal(q['loop'], '1');
  for (const off of ['volume_control', 'progress_bar', 'play_button', 'timestamp', 'fullscreen_button', 'rel', 'description', 'music_info']) assert.equal(q[off], '0', off);
  assert.equal(q['force_muted'], undefined);
  const big = Object.fromEntries(new URL(viewerPlayerUrl('7696270351092944149')).searchParams);
  assert.equal(big['autoplay'], '1');
  for (const on of ['volume_control', 'progress_bar', 'play_button']) assert.equal(big[on], '1', on);
  for (const off of ['rel', 'description', 'music_info']) assert.equal(big[off], '0', off);
  assert.equal(big['force_muted'], undefined);
  assert.doesNotMatch(playerUrl('1234567'), /autoplay=1/, 'the sheet\'s player is unchanged: it never starts itself');
});

test("★ a browser refusing the player's own start is `refused`, not a failure; the commands carry the player's mark", () => {
  assert.equal(playerSays(T, '{"type":"onPlayerError","value":{"errorCode":3002,"errorType":"AUTOPLAY_ERROR"},"x-tiktok-player":true}'), 'refused');
  assert.equal(playerSays(T, '{"type":"onPlayerError","value":{"errorCode":2005,"errorType":"TOO_MANY_REQUESTS"},"x-tiktok-player":true}'), 'failed', 'TikTok\'s usage limit is a failure: the still comes back');
  assert.deepEqual(playerCommand('pause'), { type: 'pause', value: null, 'x-tiktok-player': true });
});

test("a player error is named by TikTok's own code and type; anything else is no error", () => {
  assert.equal(playerErrorOf('{"type":"onPlayerError","value":{"errorCode":2005,"errorType":"TOO_MANY_REQUESTS"},"x-tiktok-player":true}'), '2005 TOO_MANY_REQUESTS');
  assert.equal(playerErrorOf('{"type":"onStateChange","value":1,"x-tiktok-player":true}'), null);
  assert.equal(playerErrorOf('[tea-sdk]ready'), null);
});

test("★ TikTok's usage limit is waited out: once refused, no player loads for the rest time, then they load again", () => {
  assert.equal(isUsageLimit('2005 TOO_MANY_REQUESTS'), true);
  assert.equal(isUsageLimit('2001 SERVER_ERROR'), false, 'any other failure keeps its one reload');
  assert.equal(isUsageLimit(null), false);
  const now = 1_000_000;
  assert.equal(resting(now), false);
  noteUsageLimit(now);
  assert.equal(resting(now + 1), true);
  assert.equal(resting(now + LIMIT_REST_MS - 1), true);
  assert.equal(resting(now + LIMIT_REST_MS), false);
});
