import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseLink, postLink } from './post-link.ts';

test('every public post form gives the same shortcode', () => {
  for (const url of [
    'https://www.instagram.com/p/DRk3x9AjQ2B/',
    'https://instagram.com/reel/DRk3x9AjQ2B/?igsh=abc',
    'https://www.instagram.com/reels/DRk3x9AjQ2B',
    'https://m.instagram.com/tv/DRk3x9AjQ2B/',
    'https://www.instagram.com/catsofworld/reel/DRk3x9AjQ2B/',
  ]) {
    const link = parseLink(url);
    assert.equal(link?.kind, 'post', url);
    assert.equal(link?.kind === 'post' ? link.sourceItemId : null, 'DRk3x9AjQ2B', url);
  }
  const named = parseLink('https://www.instagram.com/catsofworld/p/DRk3x9AjQ2B/');
  assert.deepEqual(named, { kind: 'post', sourceItemId: 'DRk3x9AjQ2B', handle: 'catsofworld' });
});

test('an account page is an account; the site\'s own pages and other hosts are nothing', () => {
  assert.deepEqual(parseLink('https://www.instagram.com/catsofworld/'), { kind: 'account' });
  assert.equal(parseLink('https://www.instagram.com/explore/tags/cat/'), null);
  assert.equal(parseLink('https://www.instagram.com/stories/catsofworld/123/'), null);
  assert.equal(parseLink('https://www.instagram.com/p/'), null);
  assert.equal(parseLink('https://www.notinstagram.com/p/DRk3x9AjQ2B/'), null);
  assert.equal(parseLink('not a url'), null);
});

test('the link a person opens round-trips', () => {
  const link = parseLink(postLink('DRk3x9AjQ2B'));
  assert.equal(link?.kind === 'post' ? link.sourceItemId : null, 'DRk3x9AjQ2B');
});
