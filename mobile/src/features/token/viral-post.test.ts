/**
 * The token page's viral post: the most-viewed post naming the coin, and "proven" only when that
 * post's evidence says the coin links it.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import type { AboutPost } from '../../shared/api/index.ts';
import { EARLY_FRESH_MS, EARLY_READ_MS, viewsShown, viralPost } from './viral-post.ts';

const LAUNCH = 100;
const p = (postId: string, views: number | null, linksPost: boolean | null, at = 1): AboutPost => ({
  postId, own: false, sourceLabel: 'X', authorLabel: '@a', authorPictureFile: null, authorPictureUrl: null, permalink: null, excerpt: '', thumbUrl: null,
  postedAt: { known: true, at: at as never },
  foundAt: null,
  views: views === null ? { known: false, pending: 'not_reported' } : { known: true, amount: views },
  viewsReadAt: null,
  story: null,
  evidence: { linksPost, samePicture: null, launchedAfterMs: null },
});

test('★ the most-viewed post leads; a post with no views read never beats one we can count', () => {
  assert.equal(viralPost([p('a', 12_000, null), p('b', 751_000, null), p('c', null, true)], { launchedAt: LAUNCH })?.post.postId, 'b');
  assert.equal(viralPost([p('c', null, null), p('a', 5, null)], { launchedAt: LAUNCH })?.post.postId, 'a');
  assert.equal(viralPost([p('c', null, null)], { launchedAt: LAUNCH })?.post.postId, 'c', 'the only post naming the coin is still shown');
});

test('★ proven only when the post\'s evidence says the coin links it; unknown is not proven', () => {
  assert.equal(viralPost([p('a', 1, true)])?.proven, true);
  assert.equal(viralPost([p('a', 1, null)], { launchedAt: LAUNCH })?.proven, false);
  assert.equal(viralPost([p('a', 1, false)], { launchedAt: LAUNCH })?.proven, false);
});

test('no post naming the coin, no card', () => {
  assert.equal(viralPost([]), null);
});

test('★ the post the coin links comes first, though another naming post has more views (2026-11-04)', () => {
  const post = (id: string, views: number, links: boolean) => ({ postId: id, postedAt: { known: true, at: 1 }, views: { known: true, amount: views }, evidence: { linksPost: links, launchedAfterMs: null } }) as never;
  assert.equal(viralPost([post('big', 9_000_000, false), post('linked', 400_000, true)])?.post.postId, 'linked');
  assert.equal(viralPost([post('big', 9_000_000, false), post('small', 10, false)], { launchedAt: LAUNCH })?.post.postId, 'big', 'no linked post: the most viewed');
});

test('★ never a promotion: with no linked post, only a post from before the launch is shown (2026-11-04)', () => {
  assert.equal(viralPost([p('og', 50_000, null, 10), p('promo', 9_000_000, null, 500)], { launchedAt: LAUNCH })?.post.postId, 'og', 'the bigger post came after the launch');
  assert.equal(viralPost([p('promo', 9_000_000, null, 500)], { launchedAt: LAUNCH }), null, 'only posts after the launch: none shown');
  assert.equal(viralPost([p('og', 5, null, 10)], { launchedAt: null }), null, 'launch time unknown: we cannot tell which came first');
  const after = { ...p('x', 9, null, 10), evidence: { linksPost: null, samePicture: null, launchedAfterMs: -60_000 } };
  assert.equal(viralPost([after], { launchedAt: LAUNCH }), null, 'the evidence says it was posted after the launch');
  assert.equal(viralPost([p('linked', 1, true, 500)], { launchedAt: LAUNCH })?.post.postId, 'linked', 'the linked post is shown whenever it was posted');
  assert.equal(viralPost([p('og', 50_000, null, 10), p('promo', 9_000_000, null, 500)])?.post.postId, 'promo', 'not shown (the narrative card\'s choice): the ranking alone, as before');
});

test('★ a linked post nobody saw does not lead under the chart: $JENSEN (2026-11-09)', () => {
  const at = (id: string, views: number, linksPost: boolean | null, launchedAfterMs: number): AboutPost => ({ ...p(id, views, linksPost), evidence: { linksPost, samePicture: null, launchedAfterMs } });
  const promo = { ...p('esotericpigeon', 0, true, 99), evidence: { linksPost: true, samePicture: null, launchedAfterMs: null } };
  const posts = [promo, at('nytimes', 3_917_157, false, 22_746_000), at('foxnews', 2_258_934, null, 16_053_000), at('cryptowalax', 64_933, false, -11_136_000)];
  const shown = viralPost(posts, { launchedAt: LAUNCH });
  assert.equal(shown?.post.postId, 'nytimes', 'the most-viewed post from before the launch');
  assert.equal(shown?.proven, false);
  assert.equal(viralPost([promo, at('cryptowalax', 64_933, false, -11_136_000)], { launchedAt: LAUNCH })?.post.postId, 'esotericpigeon', 'nothing from before the launch: the coin\'s own claim is still shown');
  assert.equal(viralPost([p('big', 9_000_000, false), p('linked', 400_000, true)], { launchedAt: LAUNCH })?.post.postId, 'linked', 'a linked post that was seen still leads ($Donkey)');
});

test('★ a count read in the post\'s first hour is shown only while fresh; a later count always; no time, as before', () => {
  const POSTED = 1_000_000;
  const read = (afterPostMs: number | null) => ({ ...p('a', 0, true, POSTED), viewsReadAt: afterPostMs === null ? null : POSTED + afterPostMs });
  /* The linked post read 18 seconds after it was posted: "0 views" a minute later, nothing a day later. */
  assert.equal(viewsShown(read(18_000), POSTED + 60_000), true);
  assert.equal(viewsShown(read(18_000), POSTED + 18_000 + EARLY_FRESH_MS + 1), false);
  assert.equal(viewsShown(read(18_000), POSTED + 86_400_000), false);
  /* Read again once the post was an hour old: shown whatever its age. */
  assert.equal(viewsShown(read(EARLY_READ_MS), POSTED + 30 * 86_400_000), true);
  assert.equal(viewsShown(read(null), POSTED + 86_400_000), true, 'an older server sends no time');
  const kept = { ...read(18_000) } as Record<string, unknown>;
  delete kept['viewsReadAt'];
  assert.equal(viewsShown(kept as never, POSTED + 86_400_000), true, 'a page kept on the phone from before has no such field');
  assert.equal(viewsShown({ ...read(18_000), views: { known: false, pending: 'not_reported' } }, POSTED + 60_000), false);
});

test('★ hiding a stale count never changes which post leads: the linked post keeps its card', () => {
  const only = { ...p('a', 0, true, 1), viewsReadAt: 2 };
  assert.equal(viralPost([only], { launchedAt: LAUNCH })?.post.postId, 'a');
});
