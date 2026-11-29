/**
 * THE NARRATIVES TAB'S SWIPEABLE ROW (the owner, 2026-11-11: "users want to doom scroll in
 * narratives"): under each narrative's title, its most viewed posts side by side, swiped sideways,
 * the way Netflix rows and Instagram carousels work. Scroll down through narratives, sideways through
 * each one's posts.
 *
 * ★ EACH POST IS THE FOR YOU CARD'S MEDIA, NOT A COPY OF IT (shared/ui/PostRow.tsx `CardPictures`):
 * a tap on a picture opens it full screen, an X video or GIF plays muted while it sits in the middle
 * of the screen (one video in the whole app at a time, FeedVideo.tsx) and a tap opens it full screen
 * with sound, a TikTok video plays in TikTok's own player. A post's views lie on its picture, bottom
 * left; the line under it is only who posted it, on which site, and when (the owner: the line was
 * "over crowded", and a post's own gain is not wanted here), drawn by the app's one head line
 * (shared/ui/HeadLine.tsx, small) so it aligns exactly as For You's does.
 *
 * ★ A POST'S MEDIA IS LAID OUT EXACTLY AS ON FOR YOU, X'S WAY (the owner, 2026-11-22: "optimize
 * narratives too"; shared/media-box.ts): whole, in a box of its own shape at the slide's width, a
 * tall one at most 510px and narrower rather than cut, and a post's several pictures as a row swiped
 * sideways inside its slide. For one day the row had lower limits of its own (300px, first picture
 * only) and its posts looked small beside For You's; the owner asked for the same here.
 *
 * ★ THE ROW IS AS TALL AS THE POST IT RESTS ON, and changes height as it is swiped to the next.
 * Each slide is as tall as its own post, its line and words right under its media as a card's are.
 * A row's posts are rarely one shape (measured 2026-11-23 over 257 rows: in half of them one post's
 * media is over 150px taller than another's, and a third hold a post with no picture), so a row as
 * tall as its tallest post left a short post over a block of empty card, and stretching every slide
 * to the tallest put a short picture in the middle of a tall dark box with its words far below. The
 * neighbour peeking in at the edge is cut at the row's height, so the row's edge stays level. The
 * height is a frame's around the rail, never the rail's own (narrative-row.module.css says why).
 *
 * ★ A ROW OF PICTURES INSIDE THE ROW OF POSTS: a swipe on a post's pictures moves through them, and
 * once at their end the next swipe moves on to the next post (narrative-row.module.css lets the
 * swipe pass on); a swipe on a post's line or words always moves between posts.
 *
 * ★ THE CARD OPENS NOTHING ITSELF (the owner, 2026-11-11). A narrative with more posts than its row
 * carries ends the row with "See all N posts", which opens the narrative's screen; that is the
 * tab's one way in.
 *
 * The posts come from the list itself (`Story.rowPosts`, services/read narrative-rows.ts); a card the
 * server sent none for draws no row and keeps its picture, as before.
 */

import { useLayoutEffect, useRef, useState } from 'react';

import type { RowPost, Story } from '../../shared/api/index.ts';
import { formatAge } from '../../shared/format/duration.ts';
import { compact } from '../../shared/format/number.ts';
import { platformOf } from '../../shared/platform.ts';
import { HeadLine } from '../../shared/ui/HeadLine.tsx';
import { ChevronIcon } from '../../shared/ui/icons.tsx';
import { CardPictures } from '../../shared/ui/PostRow.tsx';
import styles from './narrative-row.module.css';

export function NarrativeRow({ story, now, onSeeAll }: { story: Story; now: number; onSeeAll: () => void }) {
  const rail = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);
  const posts = story.rowPosts;
  const total = story.postCount ?? posts.length;
  const more = total > posts.length;
  /* Which post the row rests on, for the position bar: the slide nearest the rail's left edge. */
  const onScroll = () => {
    const el = rail.current;
    const first = el?.firstElementChild as HTMLElement | null | undefined;
    if (el === null || first === null || first === undefined) return;
    setAt(Math.round(el.scrollLeft / (first.offsetWidth + 8)));
  };
  /* ★ The row's height: the slide it rests on (on "See all", the last post's, which that stop then
     matches). Measured before the first paint and again whenever that slide changes size (its
     picture arriving, its words wrapping), so the row never shows at its tallest slide's height
     first. With nothing measured the row is as tall as its tallest slide, as it would be anyway. */
  const resting = Math.min(at, posts.length - 1);
  /* By the post, not only its place: a row whose posts changed under it rests on another element. */
  const restingId = posts[resting]?.id;
  const [height, setHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    const slide = rail.current?.children[resting];
    if (!(slide instanceof HTMLElement)) return;
    /* A hidden tab's row measures nothing (App.tsx keeps the tabs open): it keeps the height it had,
       rather than closing to nothing and growing back when the tab shows again. */
    const measure = () => {
      const tall = slide.offsetHeight;
      if (tall > 0) setHeight(tall);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const watcher = new ResizeObserver(measure);
    watcher.observe(slide);
    return () => watcher.disconnect();
  }, [resting, restingId]);
  return (
    <div className={styles['row']}>
      <div className={styles['frame']} style={height === null ? undefined : { height }}>
        <div ref={rail} className={styles['rail']} onScroll={onScroll}>
          {posts.map((p) => <Slide key={p.id} post={p} now={now} />)}
          {more ? (
            <button type="button" className={styles['seeAll']} style={height === null ? undefined : { height }} onClick={onSeeAll}>
              <b>See all {total.toLocaleString('en')} posts</b>
              <ChevronIcon size={18} />
            </button>
          ) : null}
        </div>
      </div>
      {posts.length + (more ? 1 : 0) > 1 ? (
        <div className={styles['position']} aria-hidden="true">
          {[...posts.map((p) => p.id), ...(more ? ['all'] : [])].map((k, i, all) => <i key={k} className={i === Math.min(at, all.length - 1) ? styles['on'] : ''} />)}
        </div>
      ) : null}
    </div>
  );
}

function Slide({ post, now }: { post: RowPost; now: number }) {
  const platform = platformOf(post.sourceLabel);
  const hasMedia = post.thumbUrl !== null || post.thumbFile !== null || post.video !== undefined || post.gallery !== undefined;
  /* A post whose views were never read shows no number, never 0. */
  const views = post.views !== null ? `${compact(post.views)} views` : null;
  return (
    <article className={styles['slide']}>
      {hasMedia ? (
        /* The slide's width for the post's media: a box narrower than it sits in the middle (narrative-row.module.css). */
        <div className={styles['mediaArea']}>
          <CardPictures
            post={{
              id: post.id, sourceLabel: post.sourceLabel, thumbUrl: post.thumbUrl, thumbFile: post.thumbFile, thumbIsVideo: post.thumbIsVideo,
              ...(post.video !== undefined ? { video: post.video } : {}),
              ...(post.thumbSize !== undefined ? { thumbSize: post.thumbSize } : {}),
              ...(post.gallery !== undefined ? { gallery: post.gallery } : {}),
            }}
            badge={views !== null ? <span className={styles['views']}>{views}</span> : null}
          />
        </div>
      ) : null}
      <div className={styles['cap']}>
        <HeadLine
          size="small"
          face={{ file: post.authorPictureFile, url: post.authorPictureUrl }}
          label={post.authorLabel}
          platform={platform}
          sourceLabel={post.sourceLabel}
          sourceLink={post.permalink}
          age={formatAge(post.postedAt, now)}
        />
        <p className={hasMedia ? styles['text'] : styles['textOnly']}>{post.excerpt}</p>
        {/* The views lie on a single picture; a row of pictures and a post with none say them here. */}
        {(!hasMedia || post.gallery !== undefined) && views !== null ? <span className={styles['viewsLine']}>{views}</span> : null}
      </div>
    </article>
  );
}
