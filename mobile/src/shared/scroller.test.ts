/** How much of the column a list is told is on screen (scroller.ts `visibleHeight`): never a height that follows the column's own content. */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { visibleHeight } from './scroller.ts';

test('the column held to the screen is the screen', () => {
  assert.equal(visibleHeight(844, 844, 844), 844);
  assert.equal(visibleHeight(844, 797, 844), 797, 'the installed iPhone app: a page box short of the stretched column by the status bar');
  assert.equal(visibleHeight(900, 900, 1440), 900, 'a desktop window');
});

test('★ a column as tall as its content is not the screen: the window is (2026-11-25, error #185)', () => {
  assert.equal(visibleHeight(34_069, 844, 844), 844);
  assert.equal(visibleHeight(416_762, 797, 844), 797);
});

test('a size the browser does not have yet falls back to the other', () => {
  assert.equal(visibleHeight(0, 844, 844), 844, 'before the column is laid out');
  assert.equal(visibleHeight(844, 0, 844), 844);
  assert.equal(visibleHeight(0, 0, 844), 0, 'neither known: only the margin beyond the screen is drawn');
});

test('★ a window height that is itself wrong is held to a few of the device\'s screens', () => {
  assert.equal(visibleHeight(0, 26_000, 844), 4 * 844);
  assert.equal(visibleHeight(30_000, 26_000, 844), 4 * 844);
  assert.equal(visibleHeight(2_000, 2_000, 1_080), 2_000, 'a browser zoomed out to half shows two screens of page, and is believed');
  assert.equal(visibleHeight(30_000, 26_000, 0), 26_000, 'no screen size to hold it to');
});
