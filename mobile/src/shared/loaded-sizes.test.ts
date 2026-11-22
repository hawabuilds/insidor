/** The sizes loaded pictures reported (loaded-sizes.ts): kept by post for the visit, never a size that is not one, and bounded. */

import test from 'node:test';
import assert from 'node:assert/strict';

import { forgetLoadedSizes, loadedSize, noteLoadedSize } from './loaded-sizes.ts';

test('a loaded picture\'s size is kept for its post and read back', () => {
  forgetLoadedSizes();
  assert.equal(loadedSize('x:1'), null);
  assert.deepEqual(noteLoadedSize('x:1', 576, 1024), { width: 576, height: 1024 });
  assert.deepEqual(loadedSize('x:1'), { width: 576, height: 1024 });
  assert.equal(loadedSize('x:2'), null);
});

test('the same size noted again is the same object, so nothing is drawn again', () => {
  forgetLoadedSizes();
  const first = noteLoadedSize('x:1', 1200, 800);
  assert.equal(noteLoadedSize('x:1', 1200, 800), first);
  assert.notEqual(noteLoadedSize('x:1', 1200, 900), first);
  assert.deepEqual(loadedSize('x:1'), { width: 1200, height: 900 });
});

test('★ a size that is not one is never kept: a broken picture reports 0 by 0', () => {
  forgetLoadedSizes();
  assert.equal(noteLoadedSize('x:1', 0, 0), null);
  assert.equal(noteLoadedSize('x:1', 800, 0), null);
  assert.equal(noteLoadedSize('x:1', Number.NaN, 600), null);
  assert.equal(loadedSize('x:1'), null);
  /* And it does not wipe a good size already kept. */
  noteLoadedSize('x:1', 800, 600);
  assert.equal(noteLoadedSize('x:1', 0, 0), null);
  assert.deepEqual(loadedSize('x:1'), { width: 800, height: 600 });
});

test('the list is bounded: past its limit the post noted longest ago goes, and a post noted again is the newest', () => {
  forgetLoadedSizes();
  for (let i = 0; i < 2000; i++) noteLoadedSize(`p:${i}`, 4, 3);
  noteLoadedSize('p:0', 4, 5);
  noteLoadedSize('p:new', 1, 1);
  assert.equal(loadedSize('p:1'), null);
  assert.deepEqual(loadedSize('p:0'), { width: 4, height: 5 });
  assert.deepEqual(loadedSize('p:new'), { width: 1, height: 1 });
});
