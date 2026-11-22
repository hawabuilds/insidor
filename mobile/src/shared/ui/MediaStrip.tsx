/**
 * A POST'S SEVERAL PICTURES AS A ROW SWIPED SIDEWAYS, THE WAY X SHOWS THEM (the owner, 2026-11-22:
 * "I want it the same way X does it", and yes to this row as well). Until now a card showed only a
 * post's first picture, cut to a fixed box, and about a fifth of pictured posts hold more. X no
 * longer crops several pictures into a grid: each is shown at its own shape, all one height, and
 * the row scrolls when they do not fit side by side.
 *
 * ★ THE ROW'S HEIGHT AND EACH PICTURE'S WIDTH ARE X'S OWN (shared/media-box.ts `stripLayout`, held
 * by its tests to what X's page drew), written as shares of the card's width so the row has its
 * size before any picture loads and nothing under it jumps. A picture is whole unless it would be
 * wider than 80% of the card, where its sides are cut; a tap opens it full screen, whole.
 *
 * ★ EVERY PICTURE IS ITS OWN TILE WITH ITS OWN RECOVERY. Our stored copy first for the one picture
 * we keep a copy of (the card's lead picture, shared/post-pic.ts), then the source's picture at a
 * list's size, then its link as it came (shared/ui/usePictureTries.ts). A picture that will not
 * load leaves its tile empty rather than closing the row up: the others must not move under a
 * thumb. A video plays in its tile as it does in a single box (FeedVideo.tsx), one video in the
 * whole app at a time.
 *
 * ★ "+N" ON THE LAST TILE SAYS HOW MANY MORE THE POST HOLDS, as X's does. The row carries four at
 * most (services/read card-media.ts); the rest are on the post itself.
 *
 * Its own file, apart from the single box (PostRow.tsx `CardMedia`), because a row has its own
 * layout, its own scrolling and one viewer for whichever tile was tapped.
 *
 * What breaks if changed carelessly: a tile's width must stay a share of the row's own width
 * (never px), or the row made for one phone overflows or falls short on the next. And every tap
 * here stops at the row: on a card that is itself a tap target, a tap on a picture must not also
 * open the card.
 */

import { useState } from 'react';

import type { Gallery, GalleryItem, RisingPost } from '../api/wire/rising.ts';
import { shapeOf, stripHeightCss, stripLayout, tileWidthCss } from '../media-box.ts';
import { postPicSources } from '../post-pic.ts';
import { Viewer, type Full } from '../../features/post-sheet/PostMedia.tsx';
import { FeedVideo } from './FeedVideo.tsx';
import { PlayIcon } from './icons.tsx';
import { cardPictureUrl } from './picture-size.ts';
import { POST_PIC_BASE } from './post-pic-base.ts';
import { usePictureTries } from './usePictureTries.ts';
import styles from './media-strip.module.css';

/** The source's picture at a list's size: a tile is at most 80% of the card wide. */
const TILE_PICTURE = 'small';

/** What full screen shows: which tile, and how. */
interface Opened {
  readonly item: GalleryItem;
  readonly poster: string;
  readonly full: Full;
}

/** `post`: the card's post, for the one picture we hold a copy of (`thumbUrl`, `thumbFile`). */
export function MediaStrip({ post, gallery }: { post: Pick<RisingPost, 'thumbUrl' | 'thumbFile'>; gallery: Gallery }) {
  const [opened, setOpened] = useState<Opened | null>(null);
  const layout = stripLayout(gallery.items.map((item) => shapeOf(item.size)));
  const last = gallery.items.length - 1;
  return (
    <>
      {/* The viewer sits beside the row, not in it, and its taps stop here: its X must not reach the card. */}
      {opened !== null ? (
        <span onClick={(e) => e.stopPropagation()}>
          <Viewer media={{ playUrl: opened.item.video?.playUrl ?? null, posterUrl: opened.poster }} full={opened.full} onClose={() => setOpened(null)} />
        </span>
      ) : null}
      <div className={styles['column']}>
        <div className={styles['strip']} style={{ paddingBottom: stripHeightCss(layout) }}>
          <div className={styles['scroller']} onClick={(e) => e.stopPropagation()}>
            {gallery.items.map((item, i) => (
              <Tile
                key={item.url}
                item={item}
                width={tileWidthCss(layout, i)}
                file={item.url === post.thumbUrl ? post.thumbFile : null}
                more={i === last ? gallery.more : 0}
                held={opened !== null}
                onOpen={(poster, full) => setOpened({ item, poster, full })}
              />
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

/**
 * One picture or video of the row. `file`: our stored copy's name, for the picture we keep one of.
 * `more`: how many further pictures the post holds, said on this tile. `held`: full screen is open
 * over the row, so a playing video pauses.
 */
function Tile({ item, width, file, more, held, onOpen }: { item: GalleryItem; width: string; file: string | null; more: number; held: boolean; onOpen: (poster: string, full: Full) => void }) {
  const sources = postPicSources(file, [cardPictureUrl(item.url, TILE_PICTURE), item.url], POST_PIC_BASE, 'sheet');
  const { src, tryKey, fail } = usePictureTries(sources);
  const [videoFailed, setVideoFailed] = useState(false);
  const video = item.video !== undefined && !videoFailed ? item.video : null;
  return (
    <div className={styles['tile']} style={{ width }} onClick={src !== null ? () => onOpen(src, { kind: 'picture' }) : undefined}>
      {src !== null ? <img key={tryKey} className={styles['tileImg']} src={src} alt="" loading="lazy" decoding="async" onError={() => fail(src)} /> : null}
      {video !== null ? (
        <FeedVideo
          src={video.playUrl}
          poster={src}
          silent={video.loops}
          hold={held}
          onOpen={(at) => onOpen(src ?? '', { kind: 'video', at, muted: video.loops, loop: video.loops })}
          onFail={() => setVideoFailed(true)}
        />
      ) : null}
      {video === null && item.isVideo && src !== null ? (
        <span className={styles['play']} aria-label="Video">
          <PlayIcon size={18} />
        </span>
      ) : null}
      {more > 0 ? <span className={styles['more']} aria-label={`${more} more`}>+{more}</span> : null}
    </div>
  );
}
