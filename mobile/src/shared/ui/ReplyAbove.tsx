/**
 * THE POST A REPLY ANSWERS, DRAWN ABOVE THE REPLY ON ITS CARD, AS X DRAWS A REPLY UNDER ITS PARENT (the
 * owner, 2026-12-02: replies on For You read as nonsense alone; "show it with its context").
 *
 * ★ X'S CONVERSATION LAYOUT, NOT A QUOTE BOX. In a timeline X shows a reply with the post it answers
 * above it: that post's face, name and time on one line, its words and picture indented under its name,
 * and a line from its face down to the reply's face. A reply shown with no post above gets only
 * "Replying to @…" over its words. This draws the first with the card's own head line (HeadLine.tsx), so
 * the two faces sit in one column and the line joins them; PostRow.tsx draws the second. A quote box
 * (QuoteInset.tsx) would say the reply quotes the post, which it does not.
 *
 * ★ WHAT THE POST ABOVE IS, SAID (`aboveIs`). The post the reply answers (`parent`) is joined straight
 * to it. The thread's first post with replies in between (`threadStart`) gets "More replies in this
 * thread" on the line between them, as X marks a gap in a thread. The thread's first post where the
 * server could not tell (`unsure`) is drawn the same as a parent but never called one: the card's
 * "Replying to" line (reply-words.ts) still names every account the reply answers.
 *
 * ★ ITS PICTURE IS LAID OUT AS EVERY FEED PICTURE IS (`media`, the card's own CardPictures, X's rules in
 * shared/media-box.ts): whole, in a box of its own shape, sized from `thumbSize` before it loads.
 *
 * What breaks if changed carelessly: the column. The line runs down the middle of HeadLine's 36px face
 * (`--reply-face`); a different face size there and the line misses both faces.
 */

import type { ReactNode } from 'react';

import type { ReplyAbove as Above, ReplyAboveIs } from '../api/wire/rising.ts';
import { formatAge } from '../format/duration.ts';
import type { Platform } from '../platform.ts';
import { HeadLine } from './HeadLine.tsx';
import styles from './reply-above.module.css';

export function ReplyAbove({ above, aboveIs, platform, sourceLabel, now, media }: {
  above: Above;
  aboveIs: ReplyAboveIs;
  platform: Platform | null;
  sourceLabel: string;
  now: number;
  /** The post above's picture, drawn by the caller as every card picture is (PostRow CardPictures). */
  media: ReactNode;
}) {
  const who = above.authorName ?? above.authorLabel;
  return (
    <div className={styles['above']} aria-label={aboveIs === 'parent' ? `Replying to ${who}'s post` : `The post that started this thread, by ${who}`}>
      <HeadLine
        face={{ file: above.authorPictureFile, url: above.authorPictureUrl }}
        label={above.authorLabel}
        platform={platform}
        sourceLabel={sourceLabel}
        sourceLink={above.permalink}
        age={formatAge(above.postedAt, now)}
      />
      <div className={styles['body']}>
        {above.excerpt !== '' ? <p className={styles['words']}>{above.excerpt}</p> : null}
        {media}
        {aboveIs === 'threadStart' ? <span className={styles['gap']}>More replies in this thread</span> : null}
      </div>
    </div>
  );
}
