/**
 * One single post on the For You or Popular feed, as a card, laid out like the feeds people already
 * scroll (the owner, 2026-11-10, feed-best): a head line, the post's words across the card's whole
 * width, its picture or video at full width, then the coin and Buy.
 *
 * ★ THE HEAD IS ONE LINE: the poster's picture, their @handle, the platform's mark, "·" and the
 * age on the left, and the views number on the right, all centred on the same line. A long handle
 * ends in "…"; the mark, the age and the views are never cut. Nothing hangs under the views: a
 * second line there is what made the head look misaligned in every earlier try.
 *
 * ★ THE WORDS GET THE CARD'S FULL WIDTH, up to three lines, then "Show more", which opens the rest
 * inside the card (it never opens the sheet). "Translated from …" sits under the words because it
 * is about the words, and the list's own line (today's gain, Trending's speed) under that.
 *
 * ★ THE MEDIA SHOWS WHOLE, LAID OUT THE WAY X LAYS IT OUT (the owner, 2026-11-22: "the videos and
 * images are cropped on the feed and I would need to open the image or video to see it in full
 * size", then "I want it the same way X does it"; until then every box was one fixed height and the
 * media was cut to fill it). One picture or video is a box of its own shape: the card's width for a
 * wide or square one, and for a tall one a box no taller than 510px, narrower at the left rather
 * than wide and cut. A post's several pictures are a row swiped sideways, each whole
 * (MediaStrip.tsx, the server's `gallery`). The rules and numbers are X's own
 * (shared/media-box.ts). The box has its shape before the picture loads, from the size the server
 * sends (`thumbSize`), so the cards under it do not jump. An X video or GIF plays in it, muted,
 * while it is on screen (FeedVideo.tsx, the server's `video`); a TikTok video plays the same way,
 * from our own copy of its file (the server sends it as `video` like any other), and one we hold no
 * copy of is its cover with a play icon. A tap on any video opens it full screen; a TikTok with no
 * copy opens in TikTok's player there (with a link to TikTok if that player cannot play it). The narrative tag sits on the media's
 * bottom left, or under it where the media is a row or too small to carry it; a card with no media
 * shows it under the words. A post with no picture, or one that will not load, has no media box.
 *
 * A post written in another language shows its English, with "Translated from <language>" and
 * "Show original" under it (shared/ui/Translated.tsx); a tap there swaps the words and never opens
 * the sheet.
 *
 * ★ TWO WAYS OUT, THE WAY SOCIAL APPS DO THEM: the platform's mark beside the handle opens the post
 * on its source (as pump.fun's callouts do; a deleted post's mark is no link), and Share in the foot
 * row sends the post's page in the app (shared/share-link.ts, the sheet's own share).
 *
 * ★ THE CARD IS READ IN THE FEED; A TAP ON IT OPENS NOTHING (the owner, 2026-11-10: "get rid of the
 * view pop up", for For You cards only). Its words open with Show more, its video plays in place and
 * a tap on a video opens it full screen with its sound, a TikTok's in TikTok's player (its sound
 * from that player's own volume button). Buy
 * opens the buy ticket at once (`buy`, BuyOpen.tsx), never the post sheet; the coin's name opens its
 * chart. The post sheet is still where a PvP's Buy, View coins and See N coins go (a choice between
 * coins, with its warnings), and where shared links and alerts open. Create coin opens the create
 * flow. The button's WORDS come from the coin line below, so the card says what the post's coin is
 * before anyone taps.
 * ★ A TAP ON THE CARD'S COIN (its logo and ticker, when the card names one coin) OPENS THAT COIN'S
 * TOKEN PAGE (`openCoin`, the owner 2026-10-14): every coin tap in the app opens the coin.
 *
 * ★ EVERY CARD ENDS IN ONE ROW, AND IT IS THE SERVER'S ANSWER, NOT OURS (coin-status.ts `cardRow`; the
 * owner's cards-clean.html, 2026-10-31): at the foot of the card (no divider), the coin (logo, ticker,
 * market cap) or a few grey words, then Share and the Watch star as plain icons with no box (the owner's
 * option E, 2026-11-10: Buy is the only solid shape on the card), then its buttons, 44px, last:
 *
 *   matched / one → the coin and Buy; no sentence and no tie line ("Links this post, Same picture…"
 *              is said in the post pop-up, PostSheet, never lost)
 *   unsure   → "3 coins use this name" and See 3 coins (the real count, "10+" when the search found
 *              more than it kept); never Buy on an unsure match
 *   none     → "No coin yet" and Create coin
 *   pending  → "— still checking", no button; unchecked → "Couldn't check", no button
 *   several  → how many, and View coins
 *
 * ★ ON TRENDING THE CARD SAYS HOW FAST IT IS GAINING (`sortLine`): "394 views a minute, up 2.1x in the last hour"
 * under its views, green when up, from its own readings as the read service counted them (the owner,
 * 2026-10-18). It is the fact the list is about, never the list's own key, which is not sent. On
 * Most viewed there is no line: the big views number is what the list is ordered by.
 *
 * ★ A POST THAT QUOTES ANOTHER SHOWS IT INSIDE THE CARD (QuoteInset.tsx, the owner 2026-10-24): the
 * quoted account's picture, name and @handle, its words and its picture. A quote with no picture of
 * its own leads with the quoted post's picture (the server's `thumbUrl`), so the meme shows at a
 * glance, and the box then shows no second copy of it.
 *
 * ★ A REPLY SHOWS WHAT IT ANSWERS, AS X SHOWS A REPLY (ReplyAbove.tsx, reply-words.ts; the owner
 * 2026-12-02: replies alone read as nonsense): the post it answers above the head, its face joined to
 * the reply's by a line, its words and picture under its name; the accounts the reply answers come off
 * the head of its words into one "Replying to" line, each with its face. With no post held above, the
 * line alone says who it answers. Its thread's first post, drawn when the post it answers is not held,
 * is never called the post it answers.
 *
 * ★ A POST IN A REAL NARRATIVE CARRIES A SMALL TAG ("GTA 6 story, 12 posts", the read service's
 * `inStory`) that opens the narrative, when the screen passes `openStory`; the narrative's own page
 * does not, since the post is already in front of its narrative there.
 *
 * ★ A POST DELETED FROM ITS SOURCE SAYS SO ("Deleted on X", the owner 2026-10-24) under the byline,
 * and keeps everything we stored: its words, picture and views as last read. The server sends
 * `deletedAt` only with proof (services/runner work/gone-posts.ts); a post we merely could not read
 * again carries nothing and shows as before.
 *
 * ★ A POST A HUGE ACCOUNT JUST SHARED SAYS WHO ("Quoted by @elonmusk · 2h", the server's
 * `sharedBy`), with that account's face, under the byline. It is why an older post is on For You,
 * said as a fact; the byline keeps the post's own age.
 *
 * ★ A POST WITH A PVP (two or more coins made for it being bought at once, shared/pvp.ts) has the same
 * row (the owner's option B, 2026-10-31): the leading coin (highest read cap), a quiet grey "PvP +N"
 * (N the other racing coins) that opens the sheet on its coins as "See N coins" does, and Buy, which
 * opens the post sheet like every card Buy. A tap on the coin opens its page.
 *
 * What breaks if changed carelessly: a button that skips `stopPropagation` fires the card's tap
 * as well, and a card that opens anything but the post sheet sends the person out of the flow.
 */

import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { RisingPost } from '../api/index.ts';
import type { PictureSize, PostReply } from '../api/wire/rising.ts';
import type { Measured } from '../format/measure.ts';
import { quotePictureLeads, sharedByLabel, type PostInStory } from '../api/wire/rising.ts';
import { storyWords } from '../story-words.ts';
import { cardRow, seeCoinsLabel, type CardAction } from '../coin-status.ts';
import { pvpCoins } from '../pvp.ts';
import { formatUsd } from '../format/number.ts';
import { useCoinCap } from '../useCoinCap.ts';
import { formatAge } from '../format/duration.ts';
import { formatCount } from '../format/number.ts';
import { tickerText } from '../format/ticker.ts';
import { deletedLine, platformOf } from '../platform.ts';
import { postPicSources } from '../post-pic.ts';
import { CARD_BOX, SQUARE, UPRIGHT, carriesLabel, mediaBox, sameShape, settledSize } from '../media-box.ts';
import { loadedSize, noteLoadedSize } from '../loaded-sizes.ts';
import { CoinLogo } from './CoinLogo.tsx';
import { FeedVideo } from './FeedVideo.tsx';
import { MediaStrip } from './MediaStrip.tsx';
import { Viewer, type Full } from '../../features/post-sheet/PostMedia.tsx';
import { tiktokVideoId } from '../../features/post-sheet/tiktok-player.ts';
import { PlayIcon, ShareIcon } from './icons.tsx';
import { sharePage } from '../share-link.ts';
import { useToast } from './ComingSoon.tsx';
import { HeadLine } from './HeadLine.tsx';
import { POST_PIC_BASE } from './post-pic-base.ts';
import { QuoteInset } from './QuoteInset.tsx';
import { ReplyAbove } from './ReplyAbove.tsx';
import { replyFace, replyingTo, replyWords } from '../reply-words.ts';
import { usePictureTries } from './usePictureTries.ts';
import { usePosterPic } from './usePosterPic.ts';
import { TranslatedLine, useShownWords } from './Translated.tsx';
import { Value } from './Value.tsx';
import styles from './row.module.css';

export interface PostHandlers {
  /** Opens the post sheet: View coins, and Buy when the card is a PvP or `buy` is absent. */
  readonly open: () => void;
  /** Opens the buy ticket for the card's one coin straight from the feed. Absent: Buy opens the post sheet. */
  readonly buy?: (coin: BuyCoin) => void;
  /** Opens the create flow from this post. */
  readonly create: () => void;
  /** Opens the post sheet on Choose coin: every coin with the post's name. */
  readonly seeCoins: () => void;
  /** Opens the token page of the coin the card names. Absent: the coin line is part of the card's tap. */
  readonly openCoin?: (coinId: string) => void;
  /** Opens the narrative the post is part of. Absent (as on that narrative's own page): no tag. */
  readonly openStory?: (storyId: string) => void;
}

/** The coin a card's Buy is for. */
export type BuyCoin = Extract<CardAction, { readonly kind: 'buy' }>['coin'];

const NO_COIN = { known: false, pending: 'not_minted' } as const;

/**
 * `extra`: a strip under the coin line that the card does not decide (the owner's controls).
 * `watch`: the Watch star, last on the coin line's row, drawn by the caller (shared/ui/WatchStar.tsx).
 * `cardRef`: the card's element, for a caller that times what is on screen (the owner's, features/owner/useSeen.ts).
 * `owner`: the owner is looking, so a list kept for the owner (`ownerList`) is offered; false for everyone else.
 * `coinRow` false: no coin row (the narrative screen, whose head carries the coin); the foot is `footLabel` ("First post") and Share and the star.
 */
export function PostRow({ post, now, handlers, extra = null, watch = null, sortLine = null, cardRef, owner = false, coinRow = true, footLabel = null }: { post: RisingPost; now: number; handlers: PostHandlers; extra?: ReactNode; watch?: ReactNode; sortLine?: { readonly text: string; readonly up: boolean } | null; cardRef?: ((el: Element | null) => void) | undefined; owner?: boolean; coinRow?: boolean; footLabel?: string | null }) {
  /* The coin line's cap is the shared one (shared/coin-cap.ts): live while a fresh price is held,
     so the card says what the sheet and token page say. The card itself never polls. */
  const own = post.coins.kind === 'one' || post.coins.kind === 'matched' ? post.coins.coin : null;
  const cap = useCoinCap(own?.address ?? '', own?.marketCapUsd ?? NO_COIN, false, own?.priceUsd ?? null);
  const coins = own !== null && (post.coins.kind === 'one' || post.coins.kind === 'matched') ? { ...post.coins, coin: { ...own, marketCapUsd: cap } } : post.coins;
  const row = cardRow(coins, owner);
  /* ★ A PvP (shared/pvp.ts), with this card's live cap for its own coin: the row names the leader, and
     "PvP +N" counts the others. Without the race's coins (an older server) it names the post's coin. */
  const pvp = own === null ? null : pvpCoins(post.coins, { address: own.address, cap });
  const leader = pvp?.[0] ?? null;
  const shown: RowCoin | null = leader !== null ? leader : row.coin;
  /* A PvP's Buy is the leader's and opens the post sheet, where every coin has its own ticket: always drawn. */
  const actions: readonly CardAction[] = pvp === null || own === null ? row.actions : [{ kind: 'pvp', others: pvp.length - 1 }, { kind: 'buy', coin: own }];
  const note = pvp === null ? row.note : null;
  /* The English when the post was written in another language, with its line (Translated.tsx). */
  const words = useShownWords(post);
  /* ★ A reply, X's way (reply-words.ts): the accounts it answers off the head of its words, into "Replying to". */
  const text = replyWords(words.text, post.reply);
  const replying = replyingTo(post.reply);
  const above = post.reply?.above;
  const aboveIs = post.reply?.aboveIs;

  const platform = platformOf(post.sourceLabel);
  /* A deleted post's page is gone: its mark is no link out (RisingPost.deletedAt). */
  const sourceLink = post.permalink !== null && post.deletedAt === undefined ? post.permalink : null;
  const tag = post.inStory !== undefined && handlers.openStory !== undefined ? <StoryTag tag={post.inStory} open={handlers.openStory} /> : null;

  return (
    <article className={styles['card']} ref={cardRef}>
      {/* ★ A REPLY'S POST ABOVE IT (ReplyAbove.tsx): the post it answers, or its thread's first post said so, joined to the head below by a line. */}
      {above !== undefined && aboveIs !== undefined ? (
        <ReplyAbove
          above={above}
          aboveIs={aboveIs}
          platform={platform}
          sourceLabel={post.sourceLabel}
          now={now}
          media={<CardPictures post={{ id: above.id, sourceLabel: post.sourceLabel, thumbUrl: above.thumbUrl, thumbFile: above.thumbFile, thumbIsVideo: above.thumbIsVideo, ...(above.thumbSize === undefined ? {} : { thumbSize: above.thumbSize }) }} />}
        />
      ) : null}
      {/* ★ THE HEAD (HeadLine.tsx, shared with every post in the app): picture, @handle, the platform's mark
         (a link to the post on its source), "·", the age; views on the right. */}
      <HeadLine
        face={{ file: post.authorPictureFile, url: post.authorPictureUrl }}
        label={post.authorLabel}
        platform={platform}
        sourceLabel={post.sourceLabel}
        sourceLink={sourceLink}
        age={formatAge(post.postedAt, now)}
        right={
          <span className={styles['views']}>
            <Value r={formatCount(post.reach)} className={styles['viewsN']} />
            <span className={styles['viewsL']}>views</span>
          </span>
        }
      />

      {post.reply !== undefined && replying !== null ? <ReplyingTo reply={post.reply} line={replying} /> : null}
      {text !== '' ? <PostWords text={text} /> : null}
      <TranslatedLine line={words.line} compact className={styles['translatedLine']} />
      {sortLine !== null ? <span className={sortLine.up ? styles['gained'] : styles['speed']}>{sortLine.text}</span> : null}
      {post.sharedBy !== undefined ? (
        <div className={styles['shared']}>
          <span>
            <PosterPic key={`${post.sharedBy.authorPictureFile ?? ''} ${post.sharedBy.authorPictureUrl ?? ''}`} file={post.sharedBy.authorPictureFile} url={post.sharedBy.authorPictureUrl} label={post.sharedBy.authorLabel} />
            {sharedByLabel(post.sharedBy)}
          </span>
          <Value r={formatAge(post.sharedBy.at, now)} className={styles['age']} />
        </div>
      ) : null}
      {post.deletedAt !== undefined ? <span className={styles['gone']}>{deletedLine(post.sourceLabel)}</span> : null}

      {/* The post's several pictures as X's sideways row, the narrative tag under it; else its one picture or
          video in a box of its own shape, the tag on it; with no media, the tag alone. */}
      <CardPictures post={post} tag={tag} />

      {/* The post this one quotes, inside the card (QuoteInset.tsx); its picture only when it is not already the card's. */}
      {post.quote !== undefined ? <QuoteInset quote={post.quote} showPicture={!quotePictureLeads(post)} now={now} /> : null}

      {/* On the narrative screen (`coinRow` false) the narrative's coin is in the screen's head: the card's foot is a label and Share and the star. */}
      {!coinRow ? (
        <div className={styles['row']}>
          {footLabel !== null ? <span className={styles['footLabel']}>{footLabel}</span> : null}
          <span className={styles['actions']}>
            <ShareButton postId={post.id} title={`${post.authorLabel} on Insidor`} />
            {watch}
          </span>
        </div>
      ) : (
      /* ★ THE ONE ROW (coin-status.ts `cardRow`): the coin or a few grey words, then Share and the star as plain icons, then the row's buttons last, under the thumb. */
      <div className={styles['row']}>
        {shown !== null ? (
          <span
            className={styles['coin']}
            onClick={handlers.openCoin !== undefined ? (e) => { e.stopPropagation(); handlers.openCoin?.(shown.coinId); } : undefined}
          >
            <CoinLogo small address={shown.address} ticker={shown.ticker} imageUrl={shown.imageUrl} size={32} />
            {/* The ticker over its cap (or the coin's grey words), so the whole ticker fits beside the buttons. */}
            <span className={styles['coinText']}>
              <b className={styles['ticker']}>{tickerText(shown.ticker)}</b>
              {note !== null ? (
                <span className={styles['coinNote']}>{note.replace(/^—\s*/, '')}</span>
              ) : (
                /* A cap not read is a dash with its reason (Value), never left blank or "$0". */
                <Value r={formatUsd(shown.marketCapUsd)} className={styles['cap']} num />
              )}
            </span>
          </span>
        ) : null}
        {note !== null && shown === null ? <span className={styles['note']}>{note}</span> : null}
        <span className={styles['actions']}>
          <ShareButton postId={post.id} title={`${post.authorLabel} on Insidor`} />
          {watch}
          {actions.map((action) => <ActionButton key={action.kind} action={action} handlers={handlers} buyDirect={pvp === null ? handlers.buy : undefined} />)}
        </span>
      </div>
      )}
      {extra}
    </article>
  );
}

/**
 * X's "Replying to" over a reply's words (reply-words.ts decides who is named): each account with its
 * face beside it (the owner's rule), the post above's when the account is that post's, the letter only
 * when neither is held; two by name, then how many more.
 */
function ReplyingTo({ reply, line }: { reply: PostReply; line: NonNullable<ReturnType<typeof replyingTo>> }) {
  return (
    <div className={styles['replying']}>
      <span>
        Replying to{' '}
        {line.named.map((t, i) => {
          const face = replyFace(t, reply);
          return (
            <span key={t.label} className={styles['replyingTo']}>
              {i > 0 ? (i === line.named.length - 1 && line.others === 0 ? ' and ' : ', ') : null}
              <PosterPic key={`${face.file ?? ''} ${face.url ?? ''}`} file={face.file} url={face.url} label={t.label} />
              <b>{t.label}</b>
            </span>
          );
        })}
        {line.others > 0 ? ` and ${line.others} ${line.others === 1 ? 'other' : 'others'}` : null}
      </span>
    </div>
  );
}

/**
 * The post's words across the card's width: three lines, then "Show more", which opens the rest in
 * the card. "Show more" is there only when the words were really cut, measured after drawing, so a
 * short post never offers more than it has.
 */
function PostWords({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null || expanded) return;
    const measure = () => setCut(el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const watcher = new ResizeObserver(measure);
    watcher.observe(el);
    return () => watcher.disconnect();
  }, [text, expanded]);
  return (
    <div className={styles['words']}>
      <p ref={ref} className={expanded ? styles['postTextOpen'] : styles['postText']}>
        {text}
      </p>
      {cut && !expanded ? (
        <button type="button" className={styles['more']} onClick={() => setExpanded(true)}>
          Show more
        </button>
      ) : null}
    </div>
  );
}

/**
 * ★ A POST'S MEDIA, WHEREVER A POST IS DRAWN: its several pictures as X's row swiped sideways
 * (MediaStrip.tsx, the server's `gallery`), else its one picture or video in a box of its own shape
 * (`CardMedia` below). One component for a For You card, a post on a narrative's screen and a post
 * in a narrative's row on the Narratives tab (the owner, 2026-11-22: "optimize narratives too"), so
 * a post's media is laid out the same on all three and a change to one is a change to all.
 * `tag` lies on a single box and comes under a row; `badge` lies on a single box only, and a caller
 * that wants it said for a row says it itself.
 */
export function CardPictures({ post, tag = null, badge = null }: { post: MediaPost; tag?: ReactNode; badge?: ReactNode }) {
  if (post.gallery === undefined) return <CardMedia post={post} tag={tag} badge={badge} />;
  return (
    <>
      <MediaStrip post={post} gallery={post.gallery} />
      {tag}
    </>
  );
}

/**
 * The card's picture or video, whole, in a box of its own shape, X's way (shared/media-box.ts
 * holds the rule): the column's full width for a wide or square one, and for a tall one a box no
 * taller than X's 510px, narrower rather than cut. Our stored copy at the sheet's size first
 * (post-pic.ts), then the link as it came. An X video or GIF plays in the box (FeedVideo.tsx); a
 * video that fails shows its still, and a still that will not load takes the box away, leaving the
 * narrative tag alone under the words.
 *
 * ★ THE BOX HAS ITS SHAPE BEFORE THE PICTURE LOADS, from the size the server sent (`thumbSize`), so
 * nothing under it moves when the picture arrives. With no size sent it holds a stand-in shape,
 * the picture fitted inside whole, and takes the picture's own shape once it has loaded
 * (shared/loaded-sizes.ts keeps it for the visit, so a card drawn again opens at the right shape).
 */
/** What a media box needs of a post: a For You card's post, or one post of a narrative's row (Story.rowPosts). */
/** `permalink`: the post on its source, where a caller has it; a TikTok full screen links there when TikTok's player will not play it. */
export type MediaPost = Pick<RisingPost, 'id' | 'sourceLabel' | 'thumbUrl' | 'thumbFile' | 'thumbIsVideo' | 'video' | 'thumbSize' | 'gallery'> & { readonly permalink?: string | null };

/**
 * `badge`: something laid on the box's bottom left, under nothing else (the narrative row's views);
 * `tag` sits there on a card. Either goes under the box instead when the box is too thin or too
 * short to carry it (a panorama, a long strip), so it is never cut.
 */
function CardMedia({ post, tag = null, badge = null }: { post: MediaPost; tag?: ReactNode; badge?: ReactNode }) {
  const sources = postPicSources(post.thumbFile, post.thumbUrl === null ? [] : [post.thumbUrl], POST_PIC_BASE, 'sheet');
  const { src, tryKey, fail } = usePictureTries(sources);
  const [videoFailed, setVideoFailed] = useState(false);
  const video = post.video !== undefined && !videoFailed ? post.video : null;
  const fromTikTok = platformOf(post.sourceLabel) === 'tiktok';
  /* ★ A TIKTOK PLAYS LIKE AN X VIDEO, FROM OUR OWN COPY OF ITS FILE (2026-12-06, the owner: "figure
     out a way to get it working like our X currently is"). The server sends that copy as `video`,
     so the card below treats it as any video. TikTok's own player is NOT loaded in a card any more:
     loading one for each TikTok scrolled past ran into TikTok's usage limit that day and every
     TikTok in the app stopped playing. One we hold no copy of (not copied yet, too long, or its
     copy failed to play) is its still with a play button; a tap opens it full screen in TikTok's
     player, one load for one tap, with a link to TikTok if that will not play. */
  const tiktok = video === null && post.thumbIsVideo && fromTikTok ? tiktokVideoId(post.id) : null;
  /* ★ A TAP ON THE MEDIA OPENS IT FULL SCREEN (the post sheet's Viewer): a picture whole, a video
     with sound and controls from the second it was at, a GIF looping (2026-12-06, the owner:
     "doesn't expand like X"). */
  const [full, setFull] = useState<Full | null>(null);
  /* The size the picture itself reported when it loaded, in this visit (shared/loaded-sizes.ts). */
  const [loaded, setLoaded] = useState<PictureSize | null>(() => loadedSize(post.id));
  /* The playing video's own shape, once its file has said it. */
  const [videoShape, setVideoShape] = useState<number | null>(null);
  if (src === null && video === null) return tag;
  /* A video we hold only the cover of is upright until its cover says otherwise, and so is a TikTok
     whose copy we play (its cover comes with no size, and a square box would cut an upright video
     to its middle until the cover loaded); any other picture of unknown size, square.
     ★ A TIKTOK WE PLAY TAKES ITS BOX FROM THE FILE, NOT THE COVER (`fileSizes`): TikTok cuts every
     cover to one upright shape whatever the video's is, so a wide or square video sat in a tall
     box with dark bands above and below (2026-12-06). The file says its real size as its first
     bytes arrive; the cover's is then not kept, or a card drawn again would jump back to it. */
  const fileSizes = fromTikTok && video !== null;
  const box = mediaBox(settledSize(post.thumbSize, loaded), CARD_BOX, post.thumbIsVideo && (post.video === undefined || fromTikTok) ? UPRIGHT : SQUARE);
  const onBox = carriesLabel(box);
  /* The playing file can be another shape than the still (a post of several, from a server that
     sends no gallery; a box at a stand-in shape): fitted inside, never cut. */
  const videoWhole = !box.exact || (videoShape !== null && !sameShape(videoShape, box.ratio));
  const noteSize = (width: number, height: number) => {
    const size = noteLoadedSize(post.id, width, height);
    if (size !== null) setLoaded(size);
  };
  const tap = () => {
    if (tiktok !== null) setFull({ kind: 'tiktok', id: tiktok, link: post.permalink ?? `https://www.tiktok.com/@/video/${tiktok}` });
    else if (src !== null) setFull({ kind: 'picture' });
  };
  /* The box's shape (read by row.module.css `.media`) and the widest it may be; it is the column's width where that is less. */
  const shape = { '--media-ratio': String(box.ratio), maxWidth: `${box.maxWidthPx}px` } as CSSProperties;
  /* The viewer sits beside the box, not in it: a portal's taps still reach its React parents, and
     inside the box its X would reach `tap` and open it again. */
  return (
    <>
    {/* Its taps are stopped here too: on a narrative card (a tap target itself) the X would otherwise also open the narrative. */}
    {full !== null ? (
      <span onClick={(e) => e.stopPropagation()}>
        <Viewer media={{ playUrl: video?.playUrl ?? null, posterUrl: src ?? '' }} full={full} onClose={() => setFull(null)} />
      </span>
    ) : null}
    <div className={styles['media']} style={shape} onClick={(e) => { e.stopPropagation(); tap(); }}>
      {src !== null ? (
        <img
          key={tryKey}
          className={box.exact ? styles['mediaImg'] : styles['mediaImgWhole']}
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          onLoad={(e) => { if (!fileSizes) noteSize(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight); }}
          onError={() => fail(src)}
        />
      ) : null}
      {video !== null ? (
        <FeedVideo
          src={video.playUrl}
          poster={src}
          silent={video.loops}
          hold={full !== null}
          whole={videoWhole}
          onShape={setVideoShape}
          {...(fileSizes ? { onSize: noteSize } : {})}
          onOpen={(at) => setFull({ kind: 'video', at, muted: video.loops, loop: video.loops })}
          onFail={() => setVideoFailed(true)}
        />
      ) : null}
      {video === null && post.thumbIsVideo ? (
        tiktok !== null ? (
          <button type="button" className={styles['mediaPlay']} aria-label="Play the video" onClick={(e) => { e.stopPropagation(); tap(); }}>
            <PlayIcon size={18} />
          </button>
        ) : (
          <span className={styles['mediaPlay']} aria-label="Video">
            <PlayIcon size={18} />
          </span>
        )
      ) : null}
      {tag !== null && onBox ? <div className={styles['mediaTag']}>{tag}</div> : null}
      {badge !== null && onBox ? <div className={styles['mediaBadge']}>{badge}</div> : null}
    </div>
    {!onBox ? tag : null}
    {!onBox && badge !== null ? <div className={styles['mediaBadgeUnder']}>{badge}</div> : null}
    </>
  );
}

/** Share the post's page in the app (shared/share-link.ts): the phone's share sheet, or the link copied. */
function ShareButton({ postId, title }: { postId: string; title: string }) {
  const toast = useToast();
  return (
    <button
      type="button"
      className={styles['iconButton']}
      aria-label="Share this post"
      onClick={(e) => {
        e.stopPropagation();
        void sharePage({ screen: 'post', postId }, title).then((o) => {
          if (o === 'copied') toast('Link copied');
          else if (o === 'failed') toast("Couldn't share the link");
        });
      }}
    >
      <ShareIcon size={18} />
    </button>
  );
}

/**
 * The poster's own profile picture beside the handle (the owner, 2026-10-13): our storage's copy,
 * else the source's link (usePosterPic.ts). The handle's first letter only when the account has no
 * picture stored or none of them will load.
 */
function PosterPic({ file, url, label }: { file: string | null; url: string | null; label: string }) {
  const { src, tryKey, onError } = usePosterPic(file, url);
  if (src !== null) return <img key={tryKey} className={styles['posterPic']} src={src} alt="" loading="lazy" onError={onError} />;
  return <span className={styles['posterLetter']} aria-hidden="true">{(label.replace(/^@/, '').trim()[0] ?? '?').toUpperCase()}</span>;
}

/**
 * The small narrative tag (the owner, 2026-10-16): "GTA 6 story, 12 posts", one line, the title
 * cut first. A tap opens the narrative, never the post sheet under it.
 */
function StoryTag({ tag, open }: { tag: PostInStory; open: (storyId: string) => void }) {
  const w = storyWords(tag.title, tag.posts);
  return (
    <button
      type="button"
      className={styles['storyTag']}
      onClick={(e) => {
        e.stopPropagation();
        open(tag.storyId);
      }}
    >
      <span className={styles['storyTagName']}>{w.name ?? 'Part of a'}</span>
      <span className={styles['storyTagRest']}>{` story${w.count !== null ? `, ${w.count}` : ''}`}</span>
    </button>
  );
}

/** What the row names of a coin: the card's own coin, or a PvP's leader. */
interface RowCoin {
  readonly coinId: string;
  readonly address: string;
  readonly ticker: string;
  readonly imageUrl: string | null;
  readonly marketCapUsd: Measured;
}

/** One button the row asked for, and never one it did not; all one height and corner (row.module.css). */
/** `buyDirect`: Buy opens the ticket at once; absent (a PvP, whose sheet warns of the bigger coin), Buy opens the post sheet. */
function ActionButton({ action, handlers, buyDirect }: { action: CardAction; handlers: PostHandlers; buyDirect?: ((coin: BuyCoin) => void) | undefined }) {
  const tap = (fn: () => void) => (e: { stopPropagation: () => void }) => {
    e.stopPropagation();
    fn();
  };
  switch (action.kind) {
    case 'create':
      return <button type="button" className={styles['create']} onClick={tap(handlers.create)}>Create coin</button>;
    case 'buy':
      return <button type="button" className={styles['buy']} aria-label={`Buy ${tickerText(action.coin.ticker)}`} onClick={tap(buyDirect !== undefined ? () => buyDirect(action.coin) : handlers.open)}>Buy</button>;
    case 'view':
      return <button type="button" className={styles['ghost']} onClick={tap(handlers.open)}>View coins</button>;
    case 'see':
      return <button type="button" className={styles['ghost']} onClick={tap(handlers.seeCoins)}>{seeCoinsLabel(action.count, action.more)}</button>;
    case 'pvp':
      return (
        <button type="button" className={styles['ghost']} aria-label={`PvP, ${action.others} more ${action.others === 1 ? 'coin' : 'coins'} for this post`} onClick={tap(handlers.seeCoins)}>
          <span className={styles['pvpTag']}>PvP</span>+{action.others}
        </button>
      );
  }
}
