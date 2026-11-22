/**
 * HOW A POST'S PICTURES AND VIDEO ARE LAID OUT ON A FEED: THE WAY X LAYS THEM OUT, number for
 * number (the owner, 2026-11-22: "the videos and images are cropped on the feed and I would need to
 * open the image or video to see it in full size", then "I want it the same way X does it").
 * Before this every box was one fixed height and the media was cut to fill it.
 *
 * Read off X's own site that day, not guessed: its page for a dozen posts was measured in a
 * phone-sized browser, and the rule and every number below are the ones its page runs. Pure and
 * apart from the components (shared/ui/PostRow.tsx `CardMedia`, shared/ui/MediaStrip.tsx) so the
 * rule is tested against what X drew (media-box.test.ts): a wrong number here is every card.
 *
 * ★ ONE PICTURE OR VIDEO (`mediaBox`): the box is the media's own shape, whatever it is, and the
 * whole of it shows. A picture wider than it is tall, or square, takes the column's whole width. A
 * taller one is at most 510px tall: past that its box gets narrower instead, at the left, so an
 * upright video is a narrower box and never a wide one with its top and bottom cut off. Nothing is
 * cut at either end: X shows a panorama as a thin strip and a long screenshot as a narrow one.
 *
 * ★ SEVERAL (`stripLayout`): a row swiped sideways, every picture the same height. X no longer
 * crops these into a grid. Two pictures that can sit side by side whole do, filling the width.
 * Otherwise the row is 68% of the column's width tall and scrolls, no picture wider than 80% of the
 * column (only there is one cut, at its sides); and when the second picture would sit almost whole
 * beside the first, the row grows until a third of it is off the edge, up to 1.24 times the
 * column's width, so it is plain there is more to swipe to.
 *
 * ★ A SHAPE NOBODY TOLD US IS A STAND-IN, NOT A CLAIM. The server sends the size the source
 * reported (services/read card-media.ts). A single picture with none holds a likely shape
 * (`UPRIGHT` for a video we hold only the cover of, `SQUARE` otherwise) until it has loaded and
 * said its own, fitted inside whole meanwhile; a loaded picture that disagrees with what was sent
 * wins (`settledSize`). In a strip X draws a picture of unknown shape square, and so does this.
 *
 * What breaks if changed carelessly: these are X's numbers, and the tests hold them to the exact
 * strings X's page wrote for real posts; "improving" one is how the feed stops looking like the
 * feed people already scroll, which is the whole request. And every width here is a share of the
 * column or a cap in px, never the column's own px: the column is 340px on one phone, 430px on
 * another and 1,150px on a computer.
 */

import type { PictureSize } from './api/wire/rising.ts';

/* ── one picture or video ─────────────────────────────────────────────── */

export interface BoxLimits {
  /** The tallest a box that is taller than wide may be, in px. */
  readonly tallestPx: number;
  /** The widest any box may be, in px. */
  readonly widestPx: number;
}

/**
 * A For You card, and the narrative screen's card. 510px is X's own limit. 566px is the width of
 * X's own column on a computer: its boxes are never wider, and ours is a column twice that wide
 * there (tokens.css `--app-max`), where a square picture at the whole width would be taller than
 * the window. No phone's column reaches it.
 */
export const CARD_BOX: BoxLimits = { tallestPx: 510, widestPx: 566 };

/**
 * One post in a narrative's swipeable row (features/narratives/NarrativeRow.tsx): the same rule
 * with lower limits, so the next narrative still shows under the row.
 */
export const SLIDE_BOX: BoxLimits = { tallestPx: 300, widestPx: 420 };

/** The stand-in shape for a video we hold only the cover of, until the cover loads: upright, as nearly every one is. */
export const UPRIGHT = 9 / 16;
/** The stand-in shape for any other picture of unknown size. */
export const SQUARE = 1;

/** How far two shapes may differ and still be the same shape (rounding, a re-encoded copy). */
const SAME_SHAPE = 0.03;

export interface MediaBox {
  /** The box's shape, width over height: the media's own. */
  readonly ratio: number;
  /** The widest the box may be, in px; it is the column's width wherever that is less. */
  readonly maxWidthPx: number;
  /** True when `ratio` is the media's own shape; false while it is a stand-in and the media is fitted inside. */
  readonly exact: boolean;
}

/** A size's shape, width over height; null for anything that is not a real size. */
export function shapeOf(size: PictureSize | null | undefined): number | null {
  if (size === null || size === undefined) return null;
  const { width, height } = size;
  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 ? width / height : null;
}

/** Whether two shapes are the same shape, give or take rounding. */
export function sameShape(a: number, b: number): boolean {
  return Math.abs(a / b - 1) <= SAME_SHAPE;
}

/**
 * The size to lay the box out by: what the server sent, unless the loaded picture says otherwise.
 * A loaded picture that agrees keeps the sent size, so a box never moves by a pixel of rounding.
 */
export function settledSize(sent: PictureSize | null | undefined, loaded: PictureSize | null | undefined): PictureSize | null {
  const sentShape = shapeOf(sent);
  const loadedShape = shapeOf(loaded);
  if (loadedShape === null) return sentShape === null ? null : (sent ?? null);
  if (sentShape !== null && sameShape(sentShape, loadedShape)) return sent ?? null;
  return loaded ?? null;
}

/**
 * The box for one picture or video. Its shape is the media's own; only a box taller than wide has
 * a limit, on its height, kept by narrowing it. `standIn` is the shape held while the size is
 * unknown (UPRIGHT or SQUARE).
 */
export function mediaBox(size: PictureSize | null | undefined, limits: BoxLimits, standIn: number = SQUARE): MediaBox {
  const own = shapeOf(size);
  const ratio = own ?? standIn;
  const maxWidthPx = ratio < 1 ? Math.min(limits.widestPx, limits.tallestPx * ratio) : limits.widestPx;
  return { ratio, maxWidthPx, exact: own !== null };
}

/** The least room a label laid on a box needs: a box narrower or shorter than this would cut it. */
const LABEL_NEEDS_PX = { width: 150, height: 64 };
/** The narrowest column a card has on any phone, for judging a box's height from its shape alone. */
const NARROWEST_COLUMN_PX = 280;

/**
 * Whether a label can lie on the box (the narrative tag, a row post's views): not on a strip too
 * thin or a band too short to hold it whole, where it goes under the box instead. Judged from the
 * shape, on the narrowest phone, so the label does not move as a window is resized.
 */
export function carriesLabel(box: MediaBox): boolean {
  const width = Math.min(box.maxWidthPx, NARROWEST_COLUMN_PX);
  return width >= LABEL_NEEDS_PX.width && width / box.ratio >= LABEL_NEEDS_PX.height;
}

/* ── several pictures: the strip ──────────────────────────────────────── */

/** The strip's height when its pictures are wide, as a share of the column's width. */
const STRIP_BASE = 0.68;
/** The widest one picture may be in the strip, as a share of the column's width. */
const TILE_WIDEST = 0.8;
/** The tallest the strip may be, as a share of the column's width. */
const STRIP_TALLEST = 1.24446;
/** The gap between two pictures, in px. */
export const STRIP_GAP_PX = 4;
/** Two pictures are shrunk to sit side by side whole when at least this share of the second would show anyway. */
const FIT_TWO_WHEN_SHOWING = 0.33;
/** Three or more are left as they are when at least this share of the second is already off the edge. */
const ENOUGH_HIDDEN = 0.33;
/** Otherwise the strip grows until only this share of the second shows. */
const SECOND_SHOWS = 1 - ENOUGH_HIDDEN;

/** A height: `ratio` times the column's width, plus `offsetPx` (the gaps' share, never positive). */
interface Height {
  readonly ratio: number;
  readonly offsetPx: number;
}

export interface StripLayout {
  /** The strip's height is `heightRatio` times the column's width plus `heightOffsetPx`. */
  readonly heightRatio: number;
  readonly heightOffsetPx: number;
  /** Each picture's shape as drawn, width over height: its own, or the widest it may be at this height. */
  readonly tileShapes: readonly number[];
  /** Whether the pictures run past the column's width, so the strip scrolls. */
  readonly overflows: boolean;
}

const lower = (a: Height, b: Height): Height => (a.ratio <= b.ratio ? a : b);
const higher = (a: Height, b: Height): Height => (a.ratio >= b.ratio ? a : b);
const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);
const flat = (ratio: number): Height => ({ ratio, offsetPx: 0 });

/**
 * A picture's width in a strip of this height, both as shares of the column's width: its own shape
 * up to the widest it may be; one of unknown shape is as wide as the strip is tall.
 */
function tileWidth(height: number, shape: number | null): number {
  return shape === null ? height : Math.min(height * shape, TILE_WIDEST);
}

/** The height at which every picture side by side exactly fills the column; null when a shape is unknown. */
function fitsAll(shapes: readonly (number | null)[]): Height | null {
  const known = shapes.filter((s): s is number => s !== null);
  if (known.length < 2 || known.length !== shapes.length) return null;
  const gaps = STRIP_GAP_PX * (known.length - 1);
  /* Pictures that reach the widest at the fitting height are held there, and the rest share what is left. */
  let free: readonly number[] = known;
  let held = 0;
  while (free.length > 0) {
    const total = sum(free);
    if (total <= 0) return null;
    const ratio = (1 - held * TILE_WIDEST) / total;
    if (ratio <= 0) return null;
    const still = free.filter((s) => ratio * s <= TILE_WIDEST);
    if (still.length === free.length) return { ratio, offsetPx: -gaps * ratio };
    held += free.length - still.length;
    free = still;
  }
  return null;
}

/** The share of the second picture that shows beside the first in a strip of this height. */
function secondShowing(height: number, shapes: readonly (number | null)[]): number {
  const first = tileWidth(height, shapes[0] ?? null);
  const second = tileWidth(height, shapes[1] ?? null);
  return second <= 0 ? 0 : Math.min(Math.max(1 - first, 0), second) / second;
}

/** The tallest strip at which neither of the first two pictures has reached the widest. */
function tallestUnheld(shapes: readonly (number | null)[]): number | null {
  const known = shapes.slice(0, 2).filter((s): s is number => s !== null);
  return known.length === 0 ? null : Math.min(...known.map((s) => TILE_WIDEST / s));
}

/** The lowest height at which exactly SECOND_SHOWS of the second picture shows beside the first. */
function secondCutHeight(shapes: readonly (number | null)[]): Height | null {
  const firstKnown = shapes[0] !== null && shapes[0] !== undefined;
  const secondKnown = shapes[1] !== null && shapes[1] !== undefined;
  const first = shapes[0] ?? 1;
  const second = shapes[1] ?? 1;
  const found: Height[] = [];
  const add = (width: number, per: number) => {
    if (per <= 0) return;
    const ratio = width / per;
    if (ratio > 0) found.push({ ratio, offsetPx: -STRIP_GAP_PX * ratio });
  };
  /* Neither held at the widest: the first and that share of the second make the column. */
  const both = first + SECOND_SHOWS * second;
  const plain = both > 0 ? 1 / both : 0;
  if (plain > 0 && (!firstKnown || plain * first <= TILE_WIDEST) && (!secondKnown || plain * second <= TILE_WIDEST)) add(1, both);
  /* The first held at the widest. */
  if (firstKnown) {
    const per = SECOND_SHOWS * second;
    const height = per > 0 ? (1 - TILE_WIDEST) / per : 0;
    if (height > 0 && height * first >= TILE_WIDEST && (!secondKnown || height * second <= TILE_WIDEST)) add(1 - TILE_WIDEST, per);
  }
  /* The second held at the widest. */
  if (secondKnown) {
    const height = (1 - SECOND_SHOWS * TILE_WIDEST) / first;
    if (height > 0 && height * second >= TILE_WIDEST && (!firstKnown || height * first <= TILE_WIDEST)) add(1 - SECOND_SHOWS * TILE_WIDEST, first);
  }
  return found.length === 0 ? null : found.reduce(lower);
}

/**
 * The strip for a post's pictures, from their shapes (width over height; null for one of unknown
 * size), in the post's order.
 */
export function stripLayout(given: readonly (number | null | undefined)[]): StripLayout {
  const shapes = given.map((s) => (s !== null && s !== undefined && Number.isFinite(s) && s > 0 ? s : null));
  /* With a shape unknown the strip stays lower, so the square that stands in for it is not huge. */
  const tallest = shapes.includes(null) ? lower(flat(STRIP_TALLEST), flat(TILE_WIDEST)) : flat(STRIP_TALLEST);
  const base = lower(flat(STRIP_BASE), tallest);
  /* Every picture side by side at the base height or taller: that height. Otherwise the base, and it scrolls. */
  const fit = fitsAll(shapes);
  const start = fit === null || fit.ratio < base.ratio ? base : lower(fit, tallest);
  let height = start;
  if (shapes.length === 2) {
    /* Two that would nearly fit at the base are shrunk to fit; two that would not are left to scroll. */
    if (fit !== null && fit.ratio < start.ratio && secondShowing(start.ratio, shapes) >= FIT_TWO_WHEN_SHOWING) height = fit;
  } else if (shapes.length > 2 && 1 - secondShowing(start.ratio, shapes) < ENOUGH_HIDDEN) {
    /* Three or more with the second nearly whole in view: taller, until a third of it is off the edge. */
    const cut = secondCutHeight(shapes);
    if (cut !== null) {
      let grown = lower(cut, tallest);
      const unheld = tallestUnheld(shapes);
      if (unheld !== null) grown = lower(grown, higher(flat(unheld), start));
      if (grown.ratio > start.ratio) height = grown;
    }
  }
  const tileShapes = shapes.map((s) => tileWidth(height.ratio, s) / height.ratio);
  return { heightRatio: height.ratio, heightOffsetPx: height.offsetPx, tileShapes, overflows: height.ratio * sum(tileShapes) > 1.000001 };
}

const rounded = (n: number, places: number): number => Math.round(n * 10 ** places) / 10 ** places;

/** A length that is a share of the column's width plus some px, as CSS: "68%", "calc(100.5924% - 4.024px)". */
export function shareCss(ratio: number, offsetPx: number): string {
  const percent = rounded(ratio * 100, 4);
  const px = rounded(offsetPx, 3);
  return px === 0 ? `${percent}%` : `calc(${percent}% ${px < 0 ? '-' : '+'} ${Math.abs(px)}px)`;
}

/** The strip's height, as CSS. */
export function stripHeightCss(layout: StripLayout): string {
  return shareCss(layout.heightRatio, layout.heightOffsetPx);
}

/** Picture `index`'s width in the strip, as CSS: its shape times the strip's height. */
export function tileWidthCss(layout: StripLayout, index: number): string {
  const shape = layout.tileShapes[index] ?? 1;
  return shareCss(shape * layout.heightRatio, shape * layout.heightOffsetPx);
}
