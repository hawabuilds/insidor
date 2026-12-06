/**
 * One single post on the For You or Popular feed, as `GET /rising/:feedId` sends it.
 *
 * Facts only — where and by whom it was posted, a link to it, its words and picture, when it
 * was posted, how many saw it and when we read that, and the views line. Our reasoning about
 * it (the score that let it onto the feed) is not on the wire and has no field here.
 *
 * ★ EVERY POST SAYS WHERE ITS COIN STANDS, AND A COIN ONLY COMES THROUGH A NARRATIVE. `coins`
 * is the story's own link when the post is part of a narrative that names one coin, several,
 * or cannot tell which (`storyId` then names it); otherwise it is the post's own search: `none`
 * when its name was searched and nothing came back, `unsure` when coins came back, `pending`
 * when it has not been searched yet, `unchecked` ("Couldn't check") when its search failed on
 * every source for minutes after it reached the feed. A `one` or `several` link without its narrative is refused
 * by the decoder (decode.ts, `decodeRisingPost`), so Buy only ever shows a narrative's answer.
 *
 * ★ `runningOlder` IS NEVER THE POST'S COIN. Coins launched before the post, named for its
 * subject, whose trading jumped since it (services/project older-coins.ts): what they traded, in
 * dollars, and how their price moved. Each carries an address that opens its own token page and
 * nothing a Buy on the card could be built from; empty when none, and on a row from before the
 * field existed.
 */

import type { Instant, Measured } from '../../format/measure.ts';
import type { Spark } from './board.ts';
import type { PostCoinLink } from './coin.ts';

export type RisingFeedId = 'fyp' | 'popular';

export interface RisingPost {
  readonly id: string;
  readonly sourceLabel: string;
  readonly authorLabel: string;
  /** The poster's own profile picture; null when the account has none stored (the card draws its letter). */
  readonly authorPictureUrl: string | null;
  /** Our storage's copy of that picture, by file name (the app builds the path); null when there is none yet. */
  readonly authorPictureFile: string | null;
  /** Null when the server holds no handle to build one from — never a guessed link. */
  readonly permalink: string | null;
  readonly excerpt: string;
  readonly thumbUrl: string | null;
  /** Our storage's copy of that picture, by file name (the app builds the path); null when there is none yet. */
  readonly thumbFile: string | null;
  /** The picture is a still of the post's video (an X preview, a TikTok cover): it gets a play icon. */
  readonly thumbIsVideo: boolean;
  /**
   * How big that picture is, in the source's own pixels (services/read card-media.ts): the card
   * gives it a box of this shape before it has loaded. Absent when the source reported no size, and
   * from an older server: the box then takes its shape from the picture once it loads.
   */
  readonly thumbSize?: PictureSize;
  /**
   * Every picture and video of a post that holds more than one, in the post's order (services/read
   * card-media.ts): the card draws them as a row swiped sideways, each whole, the way X does
   * (shared/ui/MediaStrip.tsx). Absent for a post with one picture or none, a card leading with its
   * quoted post's picture, and from an older server: the card shows `thumbUrl` alone.
   */
  readonly gallery?: Gallery;
  readonly postedAt: Instant;
  readonly reach: Measured;
  readonly readAt: Instant;
  readonly spark: Spark;
  readonly storyId: string | null;
  readonly coins: PostCoinLink;
  /** Older coins named for the subject, trading more since the post; busiest first. */
  readonly runningOlder: readonly OlderCoin[];
  /**
   * The post's words in English, when it was written in another language: shown in place of
   * `excerpt` with "Translated from <language>" under it, the original one tap away. Absent for a
   * post in English, one not translated yet, and from a server without translations.
   */
  readonly translation?: PostTranslation;
  /**
   * The real narrative the post is part of (services/read story-tags.ts), for the card's small
   * narrative tag that opens it. Absent when it is in none, or from a server that does not say.
   */
  readonly inStory?: PostInStory;
  /**
   * The post this one quotes, drawn inside the card as the source draws it. Absent when it quotes
   * none, or one the server holds nothing of. When the post has no picture of its own, `thumbUrl`
   * above IS this post's picture (`quotePictureLeads`), so the meme leads the card.
   */
  readonly quote?: QuotedPost;
  /**
   * When the post was found deleted from its source, in ms. Absent when it is not known to be — a
   * post we merely could not read again is never sent as deleted. The card keeps its words, picture
   * and views as last read, says it was deleted, and offers no link out to a page that is gone.
   */
  readonly deletedAt?: number;
  /**
   * A huge account just shared this post: quoted it, or posted the same picture or video under its
   * own name. Absent for every other post. The card says so in one small line with the account's
   * face; `postedAt` above stays the post's own time, and `sharedBy.at` is when it was shared.
   */
  readonly sharedBy?: SharedBy;
  /**
   * The post's own video file, which the card plays muted while it is on screen (services/read
   * card-video.ts); a TikTok's is our own stored copy of its file. Absent for a picture, a video
   * with no file the app can play (a TikTok we hold no copy of: its still, and TikTok's player
   * on a tap), and from an older server: the card shows its still.
   */
  readonly video?: CardVideo;
  /**
   * The post is a reply: the accounts it answers ("Replying to"), and the post drawn above it, as X
   * draws a reply under its parent (shared/ui/ReplyAbove.tsx). Absent from a post not known to be a
   * reply, from one with nothing to say, and from an older server or a card kept on the phone from
   * before it existed: the card then shows as it always did.
   */
  readonly reply?: PostReply;
}

/** One account a reply answers: "@handle", with its face when the server holds it. */
export interface ReplyTo {
  readonly label: string;
  readonly authorPictureUrl: string | null;
  readonly authorPictureFile: string | null;
}

/** The post drawn above a reply: a quoted post's facts, and its picture's size when the source reported one. */
export interface ReplyAbove extends QuotedPost {
  readonly thumbSize?: PictureSize;
}

/**
 * What the post above is to the reply, as the server could tell it:
 *   parent       the very post the reply answers
 *   threadStart  the first post of the thread; the reply answers another post under it
 *   unsure       the first post of the thread; whether the reply answers it directly is not known
 */
export type ReplyAboveIs = 'parent' | 'threadStart' | 'unsure';

/** A reply's context on its card. `above` and `aboveIs` come together or not at all. */
export interface PostReply {
  /** In the order the reply's words name them; empty when they name none (a reply in one's own thread). */
  readonly to: readonly ReplyTo[];
  readonly above?: ReplyAbove;
  readonly aboveIs?: ReplyAboveIs;
}

/** A picture's width and height in pixels, both above zero. A fact about the picture, as its source reported it. */
export interface PictureSize {
  readonly width: number;
  readonly height: number;
}

/** One picture or video of a post that holds several. */
export interface GalleryItem {
  /** The picture, or a video's still. */
  readonly url: string;
  /** A still of a video: it plays in place when `video` is there, and carries a play mark when it is not. */
  readonly isVideo: boolean;
  /** Its own size; absent when the source reported none, and it is then drawn square. */
  readonly size?: PictureSize;
  readonly video?: CardVideo;
}

/** A post's pictures and videos: at least two, at most four, and how many more the post holds beyond them. */
export interface Gallery {
  readonly items: readonly GalleryItem[];
  readonly more: number;
}

/** A video a feed card can play: an https mp4, and whether it is a GIF that loops with no sound. */
export interface CardVideo {
  readonly playUrl: string;
  readonly loops: boolean;
}

/** Who shared a post just now (with their picture), how, when, and a link to the share. */
export interface SharedBy {
  readonly id: string;
  /** "@handle". */
  readonly authorLabel: string;
  readonly authorName: string | null;
  readonly authorPictureUrl: string | null;
  readonly authorPictureFile: string | null;
  /** 'quoted': a quote of the post; 'samePicture': the same picture or video under its own name. */
  readonly how: 'quoted' | 'samePicture' | 'reposted';
  readonly at: Instant;
  readonly permalink: string | null;
}

/** The card's words for a share: "Quoted by @elonmusk", "Shared by @elonmusk". */
export function sharedByLabel(s: Pick<SharedBy, 'how' | 'authorLabel'>): string {
  return `${s.how === 'quoted' ? 'Quoted' : s.how === 'reposted' ? 'Reposted' : 'Shared'} by ${s.authorLabel}`;
}

/** A quoted post inside a card: who posted it (with their picture), a link, its words and its picture. */
export interface QuotedPost {
  readonly id: string;
  /** "@handle", else the account's name. */
  readonly authorLabel: string;
  /** The account's display name; null when the source gave none (the handle is shown alone). */
  readonly authorName: string | null;
  readonly authorPictureUrl: string | null;
  readonly authorPictureFile: string | null;
  readonly permalink: string | null;
  readonly excerpt: string;
  readonly thumbUrl: string | null;
  readonly thumbFile: string | null;
  readonly thumbIsVideo: boolean;
  readonly postedAt: Instant;
}

/**
 * Whether the card's own picture is its quoted post's: the post has none of its own and the server
 * put the quoted one in its place. The inset then shows no second copy of it.
 */
export function quotePictureLeads(post: Pick<RisingPost, 'thumbUrl' | 'quote'>): boolean {
  return post.quote !== undefined && post.quote.thumbUrl !== null && post.quote.thumbUrl === post.thumbUrl;
}

/** A narrative a post is part of: its id, and its title and post count when the server has them. */
export interface PostInStory {
  readonly storyId: string;
  readonly title: string | null;
  readonly posts: number | null;
}

/** A post's words in English and the language they were written in (a two- or three-letter code). */
export interface PostTranslation {
  readonly text: string;
  readonly from: string;
}

/** An older coin whose trading jumped since a post. Facts about its market, nothing about us. */
export interface OlderCoin {
  readonly address: string;
  readonly name: string | null;
  readonly ticker: string | null;
  /** When its market began, as the market source reported it: before the post. */
  readonly launchedAt: Instant;
  /** Dollars traded per hour over the day before the post. */
  readonly hourBeforeUsd: Measured;
  /** The busiest hour since the post, in dollars. */
  readonly peakHourUsd: Measured;
  /** The price since against the price at the post, as a fraction (-0.25 is down a quarter); null when unknown. */
  readonly priceChangeSincePost: number | null;
  readonly readAt: Instant;
}

export interface RisingFeed {
  readonly tick: number;
  /** In the server's committed order. The client never sorts. */
  readonly posts: readonly RisingPost[];
}

/**
 * One page of a feed's infinite scroll under its frame (`GET /rising/:feed/older`): posts that
 * were on the feed — For You's newest posted first and under the frame's last card, Popular's
 * newest-joined first and not on its frame — and the cursor of the next page, null when this was
 * the last.
 */
/**
 * For You by Trending now or Most viewed Today / This week (`GET /rising/fyp/sorted`,
 * services/read/src/post-sorts.ts, the owner's design of 2026-10-18): one page of posts in the
 * server's order, and per post the facts the list is about. Trending: its views a minute over the
 * last 30 minutes and over the hour before them, real views. Most viewed: its total views, the number its card shows. The order's key is never sent.
 */
export type PostSortBy = 'trending' | 'most_viewed';
export type PostSortWindow = 'now' | 'today' | 'week' | 'all';

/** Views a minute over the last 30 minutes (`now`) and over the hour before them (`before`). */
export interface PostSpeeds {
  readonly now: number;
  readonly before: number;
}

export interface RisingSorted {
  readonly by: PostSortBy;
  readonly window: PostSortWindow;
  readonly posts: readonly RisingPost[];
  /** Trending: per post id, its speeds. Every listed post has them; empty on Most viewed. */
  readonly speeds: ReadonlyMap<string, PostSpeeds>;
  /** Most viewed: per post id, its total views. Every listed post has one; empty on Trending. */
  readonly views: ReadonlyMap<string, number>;
  /** Most viewed Today and This week: per post id, its views gained in the window. Every listed post has one there; empty otherwise. */
  readonly gained: ReadonlyMap<string, number>;
  /** The next page's cursor, null when this was the last. */
  readonly next: string | null;
}

export interface RisingPage {
  readonly posts: readonly RisingPost[];
  readonly next: string | null;
}
