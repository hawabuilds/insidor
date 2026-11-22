/**
 * THE SIZE EACH POST'S PICTURE SAID IT WAS WHEN IT LOADED, remembered for this visit to the app, so
 * a card whose size the server did not send takes its real shape at once the second time it is
 * drawn. A long feed only keeps the cards near the screen drawn (shared/ui/WindowList.tsx): a card
 * scrolled away and back is drawn afresh, and without this its box would open at the stand-in shape
 * and jump to the picture's own every time.
 *
 * Kept by post, not by link: one card shows one picture, and the short-video source signs a new
 * link on every read of the same cover. In memory only, and bounded: it is a convenience for the
 * few pictures with no size sent (media-box.ts), not a record of anything, and a new visit simply
 * measures again.
 *
 * What breaks if changed carelessly: a size that is not one (a picture that reported 0 by 0, as a
 * broken one does) must never be kept, or the box for that post is laid out from it for the rest
 * of the visit.
 */

import type { PictureSize } from './api/wire/rising.ts';
import { shapeOf } from './media-box.ts';

/** How many posts' sizes are kept; past it the one noted longest ago goes. */
const KEPT = 2000;

const sizes = new Map<string, PictureSize>();

/** The size the post's picture said when it loaded; null when it has not loaded in this visit. */
export function loadedSize(postId: string): PictureSize | null {
  return sizes.get(postId) ?? null;
}

/**
 * Keep the size a loaded picture reported, and hand back what is kept. The same object comes back
 * for the same size, so a caller holding it in state does not draw again; null for a size that is
 * not one, which is not kept.
 */
export function noteLoadedSize(postId: string, width: number, height: number): PictureSize | null {
  if (shapeOf({ width, height }) === null) return null;
  const was = sizes.get(postId);
  if (was !== undefined && was.width === width && was.height === height) return was;
  const size: PictureSize = { width, height };
  sizes.delete(postId);
  sizes.set(postId, size);
  if (sizes.size > KEPT) {
    const oldest = sizes.keys().next();
    if (oldest.done !== true) sizes.delete(oldest.value);
  }
  return size;
}

/** Forget everything (the tests' clean start). */
export function forgetLoadedSizes(): void {
  sizes.clear();
}
