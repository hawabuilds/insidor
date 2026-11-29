/**
 * A feed's pictures (media-box.ts) laid out as X lays them out. The cases marked "as X drew it" are
 * real posts measured on X's own page on 2026-11-22 in a 390px phone window (its column 358px):
 * the sizes are the posts' own, and the expected boxes are what X's page gave them.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { CARD_BOX, SQUARE, UPRIGHT, carriesLabel, mediaBox, sameShape, settledSize, shapeOf, stripHeightCss, stripLayout, tileWidthCss } from './media-box.ts';

const near = (a: number, b: number, within = 1e-9) => assert.ok(Math.abs(a - b) <= within, `${a} is not ${b}`);
/** X's column in a 390px phone window. */
const X_COLUMN = 358;
/** A box's size in a column: the column's width up to the box's limit, and its height from its shape. */
const drawn = (box: { ratio: number; maxWidthPx: number }, column: number) => {
  const width = Math.min(column, box.maxWidthPx);
  return { width, height: width / box.ratio };
};

/* ── one picture or video ─────────────────────────────────────────────── */

test('★ as X drew it: a picture or video taller than wide is at most 510px tall, in a narrower box of its own shape', () => {
  /* A 2:3 photo, a phone screenshot, a four-panel strip, an upright video: X's boxes, to a fifth of a pixel. */
  for (const [width, height, w, h] of [[833, 1250, 339.9, 510], [694, 1512, 234.1, 510], [668, 2048, 166.3, 510], [478, 850, 286.8, 510]] as const) {
    const box = mediaBox({ width, height }, CARD_BOX);
    near(box.ratio, width / height);
    assert.equal(box.exact, true);
    const at = drawn(box, X_COLUMN);
    near(at.width, w, 0.2);
    near(at.height, h, 0.2);
  }
});

test('★ as X drew it: a wide picture takes the whole width at its own shape, a panorama included; nothing is cut', () => {
  for (const [width, height, w, h] of [[1152, 481, 358, 149.5], [2048, 413, 358, 72.2]] as const) {
    const at = drawn(mediaBox({ width, height }, CARD_BOX), X_COLUMN);
    near(at.width, w, 0.2);
    near(at.height, h, 0.2);
  }
});

test('★ as X drew it: in the narrower column of a listed post, a tall picture under the limit keeps the whole width', () => {
  /* Three posts X listed under another, column 310px: two pictures and a video's still. */
  for (const [width, height, h] of [[800, 1200, 465], [207, 310, 464.3], [480, 320, 206.7]] as const) {
    const at = drawn(mediaBox({ width, height }, CARD_BOX), 310);
    near(at.width, 310, 0.2);
    near(at.height, h, 1);
  }
});

test('a square picture is the whole width and as tall; no box is wider than X\'s own column on a computer', () => {
  const box = mediaBox({ width: 1080, height: 1080 }, CARD_BOX);
  assert.deepEqual(drawn(box, 340), { width: 340, height: 340 });
  /* Our column on a computer is 1,150px: the box stops at X's 566px. */
  assert.deepEqual(drawn(box, 1150), { width: 566, height: 566 });
  near(drawn(mediaBox({ width: 1080, height: 1920 }, CARD_BOX), 1150).height, 510);
});

test('★ a narrative row\'s slide is only a narrower column: the same boxes, by the same limits', () => {
  /* A slide is 286px on a 390px phone. An upright video fills its width, under the 510px limit by a hair. */
  const upright = drawn(mediaBox({ width: 1080, height: 1920 }, CARD_BOX), 286);
  assert.equal(upright.width, 286);
  near(upright.height, 286 / (1080 / 1920));
  assert.ok(upright.height <= 510);
  assert.deepEqual(drawn(mediaBox({ width: 1280, height: 720 }, CARD_BOX), 286), { width: 286, height: 286 / (1280 / 720) });
  /* A phone screenshot is past the limit even there: 510px tall, and narrower than the slide. */
  near(drawn(mediaBox({ width: 694, height: 1512 }, CARD_BOX), 286).width, 234.1, 0.1);
});

test('★ an unknown size holds the stand-in shape and is never said to be exact', () => {
  const cover = mediaBox(null, CARD_BOX, UPRIGHT);
  near(cover.ratio, 9 / 16);
  assert.equal(cover.exact, false);
  const picture = mediaBox(undefined, CARD_BOX);
  assert.equal(picture.ratio, SQUARE);
  assert.equal(picture.exact, false);
});

test('a size that is not one has no shape: zero, negative, not finite', () => {
  for (const size of [{ width: 0, height: 0 }, { width: 720, height: 0 }, { width: -1, height: 5 }, { width: Number.NaN, height: 5 }, { width: Number.POSITIVE_INFINITY, height: 5 }]) {
    assert.equal(shapeOf(size), null);
    assert.equal(mediaBox(size, CARD_BOX).exact, false);
  }
  assert.equal(shapeOf(null), null);
});

test('the sent size is kept when the loaded picture agrees, so the box does not move by a pixel', () => {
  const sent = { width: 1170, height: 1529 };
  assert.equal(settledSize(sent, { width: 1080, height: 1411 }), sent);
  assert.equal(settledSize(sent, null), sent);
  assert.equal(sameShape(1170 / 1529, 1080 / 1411), true);
});

test('★ a loaded picture that disagrees with the sent size wins, and stands alone when none was sent', () => {
  const loaded = { width: 576, height: 1024 };
  assert.equal(settledSize({ width: 720, height: 720 }, loaded), loaded);
  assert.equal(settledSize(null, loaded), loaded);
  assert.equal(settledSize(undefined, undefined), null);
  assert.equal(settledSize({ width: 0, height: 0 }, null), null);
});

test('a label lies on a box with room for it, and goes under a strip too thin or a band too short', () => {
  for (const [width, height] of [[1080, 1080], [1280, 720], [1080, 1920], [694, 1512], [1152, 481]] as const) assert.equal(carriesLabel(mediaBox({ width, height }, CARD_BOX)), true, `${width}x${height}`);
  /* A long strip 122 by 1920 is 32px wide at X's limit; a 10:1 banner is 28px tall on a small phone. */
  assert.equal(carriesLabel(mediaBox({ width: 122, height: 1920 }, CARD_BOX)), false);
  assert.equal(carriesLabel(mediaBox({ width: 949, height: 95 }, CARD_BOX)), false);
});

/* ── several pictures: the strip ──────────────────────────────────────── */

const shapes = (sizes: readonly (readonly [number, number])[]) => sizes.map(([w, h]) => w / h);
/** The strip's height and each picture's width in a column, in px. */
const strip = (sizes: readonly (readonly [number, number])[], column: number) => {
  const layout = stripLayout(shapes(sizes));
  const height = layout.heightRatio * column + layout.heightOffsetPx;
  return { layout, height, widths: layout.tileShapes.map((s) => s * height) };
};

test('★ as X drew it: three tall pictures, the strip at its tallest, 124.446% of the column', () => {
  const layout = stripLayout(shapes([[540, 1333], [750, 1755], [750, 1899]]));
  assert.equal(stripHeightCss(layout), '124.446%');
  assert.equal(layout.overflows, true);
  const s = strip([[540, 1333], [750, 1755], [750, 1899]], X_COLUMN);
  near(s.height, 445.52, 0.01);
  /* Each at its own shape, whole: X's three were 180.5, 190.4 and 176 wide. */
  for (const [i, w] of [180.5, 190.4, 176].entries()) near(s.widths[i] ?? 0, w, 0.2);
});

test('★ as X drew it: four pictures, the strip grown until a third of the second is off the edge', () => {
  const sizes = [[532, 800], [1006, 2048], [1014, 2048], [1006, 2048]] as const;
  assert.equal(stripHeightCss(stripLayout(shapes(sizes))), 'calc(100.5924% - 4.024px)');
  const s = strip(sizes, X_COLUMN);
  near(s.height, 356.09, 0.02);
  for (const [i, w] of [236.8, 174.91, 176.3, 174.91].entries()) near(s.widths[i] ?? 0, w, 0.1);
  /* The same strip in other columns, as X's page resized: 328, 398 and 566px. */
  near(strip(sizes, 328).height, 325.91, 0.02);
  near(strip(sizes, 398).height, 396.33, 0.02);
  near(strip(sizes, 566).height, 565.33, 0.02);
});

test('★ as X drew it: two pictures that fit side by side whole are shrunk to fill the width exactly', () => {
  const a = strip([[1257, 1658], [1484, 2047]], X_COLUMN);
  near(a.height, 238.7, 0.1);
  near(a.widths[0] ?? 0, 181, 0.1);
  near(a.widths[1] ?? 0, 173, 0.1);
  near((a.widths[0] ?? 0) + (a.widths[1] ?? 0) + 4, X_COLUMN, 0.01);
  assert.equal(a.layout.overflows, false);
  /* Two tall ones fit at more than the base height, and take it. */
  const b = strip([[943, 2048], [943, 2048]], X_COLUMN);
  near(b.height, 384.4, 0.1);
  near(b.widths[0] ?? 0, 177, 0.1);
  assert.equal(b.layout.overflows, false);
});

test('★ as X drew it: wide pictures scroll at 68% of the column, none wider than 80% of it, cut only there', () => {
  for (const sizes of [[[1868, 836], [1806, 784]], [[758, 527], [1000, 398], [757, 530]]] as const) {
    const s = strip(sizes, X_COLUMN);
    assert.equal(stripHeightCss(s.layout), '68%');
    near(s.height, 243.44, 0.01);
    for (const w of s.widths) near(w, 286.4, 0.01);
    assert.equal(s.layout.overflows, true);
  }
});

test('★ as X drew it: a wide picture with two tall ones: the wide one held at 80%, the tall ones whole', () => {
  const s = strip([[2048, 1537], [1536, 2048], [1536, 2048]], X_COLUMN);
  assert.equal(stripHeightCss(s.layout), '68%');
  near(s.widths[0] ?? 0, 286.4, 0.01);
  near(s.widths[1] ?? 0, 182.6, 0.1);
  near(s.layout.tileShapes[1] ?? 0, 0.75);
});

test('a picture\'s width is its shape times the strip\'s height, written as a share of the column and px', () => {
  const layout = stripLayout(shapes([[532, 800], [1006, 2048], [1014, 2048], [1006, 2048]]));
  assert.equal(tileWidthCss(layout, 0), 'calc(66.8939% - 2.676px)');
  assert.equal(tileWidthCss(stripLayout([2, 2]), 0), '80%');
});

test('★ a picture of unknown shape is drawn square, and the strip then stays at most 80% of the column tall', () => {
  const layout = stripLayout([0.4, null, 0.4]);
  assert.ok(layout.heightRatio <= 0.8 + 1e-9);
  near(layout.tileShapes[1] ?? 0, 1);
  /* Nothing known at all: the base height, every picture square. */
  const none = stripLayout([null, undefined, Number.NaN, 0, -1]);
  near(none.heightRatio, 0.68);
  assert.deepEqual(none.tileShapes, [1, 1, 1, 1, 1]);
});

test('no strip is taller than 1.24446 times the column or shorter than a fit of two allows, and no picture wider than 80%', () => {
  for (const set of [[0.1, 0.1, 0.1], [0.3, 0.9], [5, 0.2, 5, 0.2], [1, 1, 1, 1], [0.56, 0.56, 0.56], [3, 0.3], [0.75, 1.33], [1.9, 1.9, 1.9, 1.9]]) {
    const layout = stripLayout(set);
    assert.ok(layout.heightRatio > 0 && layout.heightRatio <= 1.24446 + 1e-9, `${set}: ${layout.heightRatio}`);
    for (const shape of layout.tileShapes) assert.ok(shape * layout.heightRatio <= 0.8 + 1e-9, `${set}: a picture ${shape * layout.heightRatio} wide`);
    assert.ok(layout.heightOffsetPx <= 0);
  }
});
