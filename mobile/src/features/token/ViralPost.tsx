/**
 * THE VIRAL POST CARD under the token page's chart, shown only when the coin has no narrative
 * (NarrativeCard.tsx is shown when it has one): the most-viewed feed post that names this coin, as
 * one slim tappable row the narrative card's size (slim.module.css, the owner 2026-10-17): its
 * picture, the post's text on one bold line, and under it the app's post head line — the poster's
 * face and @handle, the site's mark and the age — with its views; on the right, as the narrative
 * card says "Story coin", whether the coin links it. Tapping it opens the post sheet (features/post-sheet).
 * ★ WHO AND WHERE ARE ALWAYS SAID (the owner, 2026-11-24: the card must show which platform and
 * account made the post). The site's mark used to ride on the picture only, so a post with no
 * picture said neither; now the line says both whether or not there is a picture.
 *
 * Its own file because the page body (TokenView) only decides where it sits; what it says, and
 * that it says nothing more than the facts, lives here and in viral-post.ts.
 *
 * ★ PROVEN OR NOT, NEVER IN BETWEEN. "Linked" only when the post's evidence says so; otherwise
 * "Not proven" (the full words, "not proven as the origin", are in the button's label). A coin sharing a viral post's name is not that post's
 * coin, and the card must not let the views read as if it were.
 * ★ NO POST, NO CARD. A coin no feed post names has nothing here, not an empty box; a part of
 * the post we do not have (its picture, its views, its narrative) is left out, not zeroed.
 *
 * What breaks if changed carelessly: the post id handed to the sheet is the feed post's id from
 * the About read (`AboutPost.postId`); anything else opens a sheet that cannot find its post.
 */

import { useState } from 'react';

import type { AboutPost } from '../../shared/api/index.ts';
import { formatAge } from '../../shared/format/duration.ts';
import { formatCount } from '../../shared/format/number.ts';
import { useNow } from '../../shared/hooks.ts';
import { platformOf } from '../../shared/platform.ts';
import { HeadLine } from '../../shared/ui/HeadLine.tsx';
import { ChevronIcon } from '../../shared/ui/icons.tsx';
import { Thumb } from '../../shared/ui/Thumb.tsx';
import { Value } from '../../shared/ui/Value.tsx';
import { PostSheet } from '../post-sheet/index.ts';
import { viewsShown, viralPost } from './viral-post.ts';
import styles from './slim.module.css';

export function ViralPost({ posts, launchedAt = null }: { posts: readonly AboutPost[]; launchedAt?: number | null }) {
  const [open, setOpen] = useState(false);
  const now = useNow();
  const viral = viralPost(posts, { launchedAt });
  if (viral === null) return null;
  const { post, proven } = viral;
  const platform = platformOf(post.sourceLabel);
  return (
    <>
      <button
        type="button"
        className={styles['card']}
        onClick={() => setOpen(true)}
        aria-label={`Open the viral post with this name${post.authorLabel !== '' ? ` by ${post.authorLabel}` : ''}${post.sourceLabel !== '' ? ` on ${post.sourceLabel}` : ''}, ${proven ? 'linked by this coin' : 'not proven as the origin'}`}
      >
        {/* A post with no picture has no picture box (the owner, 2026-11-05), as on the narratives. */}
        {post.thumbUrl !== null ? (
          <span className={styles['pic']}>
            <Thumb url={post.thumbUrl} size={48} radius={12} hideEmpty />
          </span>
        ) : null}
        <span className={styles['text']}>
          <b className={styles['title']}>{post.excerpt !== '' ? post.excerpt : 'Viral post with this name'}</b>
          {/* Who posted it and where, as every post in the app says it (HeadLine). No link on the mark:
              it sits inside this button, and the sheet the tap opens carries the post's own link. */}
          <HeadLine
            size="small"
            face={{ file: post.authorPictureFile, url: post.authorPictureUrl }}
            label={post.authorLabel !== '' ? post.authorLabel : '—'}
            platform={platform}
            sourceLabel={post.sourceLabel}
            sourceLink={null}
            age={formatAge(post.postedAt, now)}
            right={
              <span className={styles['line']}>
                {platform === null && post.sourceLabel !== '' ? <span>{post.sourceLabel}</span> : null}
                {viewsShown(post, now) ? <span><Value r={formatCount(post.views)} /> views</span> : null}
              </span>
            }
          />
        </span>
        <span className={styles['end']}>
          {proven ? <span className={styles['story']}>Linked</span> : <span>Not proven</span>}
          <ChevronIcon size={14} />
        </span>
      </button>
      {open ? <PostSheet postId={post.postId} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
