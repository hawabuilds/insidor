/**
 * THE ONE THING THAT SCROLLS: the app's column (`#root`), never the page.
 *
 * ★ WHY (the owner, 2026-10-27, the fifth time: "navigation bar bug again keeps moving up, a lot of
 * users have complained"). When the page itself scrolled, an iPhone could leave the visible screen
 * and the page's own box apart — mid-scroll, after the keyboard, after coming back to the app — and
 * the tab bar and the Buy and Sell bars, fixed to the page's box, went with the box. Four fixes
 * measured the gap and moved the bars by it (shared/viewport.ts before 2026-10-27), and each time
 * iOS reported the gap wrong somewhere and a bar ended mid-screen. With the page never scrolling,
 * there is no gap: the page box is the screen, and only this column moves under the bars.
 * tokens.css holds the page still (`html, body` hidden overflow) and makes `#root` the scroller.
 *
 * Every reader of the scroll position, every write to it and every scroll listener goes through
 * here, so a screen never reads the page's scroll, which is now always 0.
 *
 * ★ THE COLUMN IS THE SCREEN ONLY WHILE THE PAGE'S BOX HOLDS IT THERE (`visibleHeight`, 2026-11-25).
 * The column's own height is the screen's because tokens.css passes `height: 100%` down to it from
 * the page. When that does not hold, the column is as tall as everything in it, tens of thousands
 * of points, and a long list (shared/ui/WindowList.tsx), which draws the rows "near the screen",
 * draws every row and asks for older posts at once; and since each row drawn changes that height,
 * the rows to draw never settle, and React stops the page with error #185.
 * That is what the owner's installed iPhone app (iOS 26.6.1) did on seven opens running on
 * 2026-11-25. What was seen: each of those loads began with the page not on screen, asked for older
 * posts within two seconds, at the top of sixty, and crashed in the list. What was not seen is the
 * phone's own sizes; a column let grow to its content, loaded in the background, does exactly the
 * same in a desktop browser, crash and all. So the height a list is given is never more than the
 * window's, nor more than a few of the device's own screens: a size that follows what is drawn is
 * never handed to the thing that decides what to draw.
 *
 * What breaks if changed carelessly: reading `window.scrollY` anywhere (it is always 0 now), or
 * listening for 'scroll' on `window` (it never fires for the column). And `viewHeight` must not
 * go back to the column's height alone: that is the 2026-11-25 crash.
 */

import { noteTap } from './tap-log.ts';

/** The scrolling column; the document's own scroller only before the app has mounted. */
export function scroller(): HTMLElement {
  return document.getElementById('root') ?? (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}

/** How far the column is scrolled, in px. */
export const scrollTopNow = (): number => scroller().scrollTop;

/** Scroll the column to `y`. */
export function scrollToY(y: number): void {
  scroller().scrollTo(0, y);
}

/** Scroll the column by `dy`. */
export function scrollByY(dy: number): void {
  scroller().scrollBy(0, dy);
}

/**
 * The most of the device's own screens a window is believed to show. A browser zoomed far out shows
 * more page than its screen has points, so the bound is generous; it is there for a window height
 * that is itself wrong, which nothing else here would catch.
 */
const MOST_SCREENS = 4;

/**
 * How much of the column can be on screen, from the three sizes the browser gives: the column's own
 * height, the window's, and the device screen's longer side (each 0 when not known). The smaller of
 * the column and the window, since the column never shows more than the window does, and never more
 * than `MOST_SCREENS` screens. Pure, for the tests.
 */
export function visibleHeight(column: number, win: number, device: number): number {
  const seen = column > 0 && win > 0 ? Math.min(column, win) : Math.max(column, win, 0);
  return device > 0 ? Math.min(seen, MOST_SCREENS * device) : seen;
}

const deviceLongSide = (): number => Math.max(window.screen?.height ?? 0, window.screen?.width ?? 0);

/**
 * The page's sizes as the browser gives them now, for the phone's trail and a crash report
 * (shared/tap-log.ts, main.tsx): the column, the window, the page's and the body's boxes, the
 * device's screen, and whether the page is off screen and installed. On 2026-11-25 they were the
 * one thing about the crashing phone nobody could read. Plain numbers and yes or no; never throws.
 */
export function pageSizes(): Readonly<Record<string, number | boolean>> {
  try {
    return {
      column: scroller().clientHeight,
      window: window.innerHeight,
      page: document.documentElement.clientHeight,
      body: document.body?.clientHeight ?? 0,
      screen: window.screen?.height ?? 0,
      hidden: document.visibilityState !== 'visible',
      installed: window.matchMedia?.('(display-mode: standalone)').matches === true,
    };
  } catch {
    return {};
  }
}

/** A column this many times the window's height is not being held to the screen (see the header). */
const NOT_HELD = 2;
let saidNotHeld = false;

/** The column's visible height: the screen less nothing, since the column is the screen (see the header for when it is not). */
export function viewHeight(): number {
  const column = scroller().clientHeight;
  const win = window.innerHeight;
  /* Said once a visit, into the trail the phone sends at its next signed-in start. */
  if (!saidNotHeld && win > 0 && column > NOT_HELD * win) {
    saidNotHeld = true;
    noteTap('page-size', pageSizes());
  }
  return visibleHeight(column, win, deviceLongSide());
}

/** The window's height alone, bounded the same way: for a first draw, before anything is laid out and without making the browser lay it out. */
export const windowHeight = (): number => visibleHeight(0, window.innerHeight, deviceLongSide());

/** Listen for the column's scrolling; returns the stop. */
export function onColumnScroll(listener: () => void): () => void {
  const el = scroller();
  el.addEventListener('scroll', listener, { passive: true });
  return () => el.removeEventListener('scroll', listener);
}
