/** The long list's arithmetic (window-range.ts): offsets, which rows are drawn, the hold, and that drawing again always ends. */

import test from 'node:test';
import assert from 'node:assert/strict';

import { visibleHeight } from '../scroller.ts';
import { MAX_REDRAWS, anchorShift, rowAt, rowOffsets, rowsNear, settleStep } from './window-range.ts';

test('a row not yet measured counts as the average of those that are', () => {
  const offsets = rowOffsets(['a', 'b', 'c'], new Map([['a', 100], ['b', 300]]), 50);
  assert.deepEqual(offsets, [0, 100, 400, 600]);
  assert.deepEqual(rowOffsets(['a', 'b'], new Map(), 50), [0, 50, 100], 'the guess before any is measured');
});

test('the rows drawn are the ones within the margin of the screen', () => {
  const offsets = rowOffsets(Array.from({ length: 100 }, (_, i) => i), new Map(), 200);
  assert.equal(rowAt(offsets, 0), 0);
  assert.equal(rowAt(offsets, 199), 0);
  assert.equal(rowAt(offsets, 200), 1);
  assert.equal(rowAt(offsets, 1e9), 99, 'past the end is the last row');
  assert.deepEqual(rowsNear(offsets, 2000, 800, 400), { start: 8, end: 17 });
  assert.deepEqual(rowsNear(offsets, -300, 800, 0), { start: 0, end: 3 }, 'a list still below the top draws its first rows');
  assert.deepEqual(rowsNear([0], 0, 800, 400), { start: 0, end: 0 });
});

test('a post arriving above the row on screen moves the page by its height, found by key', () => {
  const before = rowOffsets(['a', 'b', 'c'], new Map([['a', 100], ['b', 100], ['c', 100]]), 100);
  const after = rowOffsets(['new', 'a', 'b', 'c'], new Map([['new', 150], ['a', 100], ['b', 100], ['c', 100]]), 100);
  assert.equal(anchorShift('b', before[1] ?? 0, ['new', 'a', 'b', 'c'], after), 150);
  assert.equal(anchorShift('gone', 0, ['a'], [0, 100]), 0);
});

test('★ the list draws again a few times running at most, then waits, and starts afresh after', () => {
  const a = { start: 0, end: 4 };
  const b = { start: 0, end: 47 };
  assert.deepEqual(settleStep(a, a, 2), { redraw: false, redrawn: 0 }, 'the same rows: settled, the count is cleared');
  assert.deepEqual(settleStep(a, b, 0), { redraw: true, redrawn: 1 });
  assert.deepEqual(settleStep(a, b, MAX_REDRAWS - 1), { redraw: true, redrawn: MAX_REDRAWS });
  assert.deepEqual(settleStep(a, b, MAX_REDRAWS), { redraw: false, redrawn: 0 }, 'given up: the next scroll may correct again');
});

/*
 * The open of 2026-11-25, as numbers: the installed iPhone app loaded in the background, so no card
 * had been measured (each counts as the guess), and the column was as tall as everything in it.
 * Sixty cards shorter than the guess, with the head of the screen above the list and a little under.
 */
const GUESS = 560;
const BEYOND = 1200;
const ABOVE = 250;
const UNDER = 240;
const WINDOW = 844;
const CARDS = Array.from({ length: 60 }, () => 200);

/** Draws until the rows settle, the list gives up, or (unbounded) sixty draws have gone by. `screenOf` says how tall the screen reads for a column `content` tall. */
function open(screenOf: (content: number) => number, bounded: boolean): { readonly draws: number; readonly end: number; readonly forEver: boolean } {
  const offsets = rowOffsets(CARDS.map((_, i) => i), new Map(), GUESS);
  const whole = offsets[offsets.length - 1] ?? 0;
  const content = (r: { readonly start: number; readonly end: number }) =>
    ABOVE + (offsets[r.start] ?? 0) + CARDS.slice(r.start, r.end).reduce((a, h) => a + h, 0) + (whole - (offsets[r.end] ?? 0)) + UNDER;
  let drawn = rowsNear(offsets, 0, WINDOW, BEYOND);
  let redrawn = 0;
  for (let draws = 1; ; draws += 1) {
    const near = rowsNear(offsets, -ABOVE, screenOf(content(drawn)), BEYOND);
    if (bounded) {
      const step = settleStep(drawn, near, redrawn);
      redrawn = step.redrawn;
      if (!step.redraw) return { draws, end: drawn.end, forEver: false };
    } else if (near.start === drawn.start && near.end === drawn.end) return { draws, end: drawn.end, forEver: false };
    else if (draws > 60) return { draws, end: drawn.end, forEver: true };
    drawn = near;
  }
}

test('★ a column as tall as its content, read as the screen, never settles: what it draws changes the reading', () => {
  assert.equal(open((content) => content, false).forEver, true, 'the rule as it was: past the fifty draws at which React stops the page');
});

test('★ with the screen never taller than the window, the same open draws its first rows once and asks for nothing older', () => {
  const r = open((content) => visibleHeight(content, WINDOW, WINDOW), false);
  assert.deepEqual(r, { draws: 1, end: 4, forEver: false });
  assert.ok(r.end < CARDS.length - 10, 'nowhere near the end, so no older page is read');
});

test('★ and whatever the reading, the list stops drawing again after its few corrections', () => {
  const r = open((content) => content, true);
  assert.equal(r.forEver, false);
  assert.equal(r.draws, 1 + MAX_REDRAWS);
});
