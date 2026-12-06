/**
 * THE STORY — one meme, the posts that carry it, the coins minted from it, and what people
 * are saying.
 *
 * Evidence is the part that has to be honest. It is the list of posts that made us call this
 * one thing, and it is the only place a user can check our work. So each piece carries who
 * posted it, when, and where — and NOT how much it contributed to any internal number. "This
 * post scored 0.83 on the carrier join" is exactly the sentence this wire vocabulary exists
 * to make unsayable.
 *
 * ★ A COPY OF `app/src/shared/api/wire/story.ts`, KEPT IN STEP BY HAND. The phone app reads the
 * same read service and must agree with the desktop app about what it sends, but it may not
 * import the desktop package (.dependency-cruiser.cjs, `mobile-cannot-reach-the-logic`). If
 * the wire changes, both copies change in the same commit.
 */

import type { Instant, Measured, Delta, Millis, PendingReason } from '../../format/measure.ts';
import type { Coin, CoinLink } from './coin.ts';
import type { BoardProvenance, Spark, Tone } from './board.ts';
import type { Gallery } from './rising.ts';

/**
 * The earliest post in the story we found: when, by whom, and a link. `startedBy` is set
 * only when it is proven — later posts in the story quote it ('quoted'), or it carries the
 * same picture ('samePicture') — and "Started by" is said only then. `posted` is pending,
 * with the server's reason, when no post in the story carries a time.
 */
export type EarliestPost =
  | { readonly known: false; readonly pending: PendingReason }
  | {
      readonly known: true;
      readonly at: Millis;
      readonly authorLabel: string;
      readonly permalink: string | null;
      readonly startedBy: 'quoted' | 'samePicture' | null;
    };

/**
 * A post we counted as part of this story.
 *
 * `sourceLabel` is a display string chosen by the server ("X", "TikTok", "Reddit"). The app
 * never maps an internal source id to a label, because that mapping is a place where a new
 * platform silently renders as its raw id.
 */
export interface Evidence {
  readonly evidenceId: string;
  readonly sourceLabel: string;
  readonly authorLabel: string;
  readonly permalink: string;
  readonly excerpt: string;
  readonly thumbUrl: string | null;
  /** Our storage's copy of that picture, by file name; null when there is none yet. */
  readonly thumbFile: string | null;
  readonly postedAt: Instant;
  /** Why this post is in the story, in plain English, written by the server. */
  readonly relation: string;
}

/**
 * Something a person said about this story, on our surface.
 *
 * Deliberately thin. This is a discussion, not a social network: no reply trees, no scores,
 * no ordering signal the client can act on.
 */
export interface DiscussionPost {
  readonly postId: string;
  readonly authorLabel: string;
  readonly text: string;
  readonly postedAt: Instant;
}

/** A narrative's size, as the server names it. */
export type NarrativeStage = 'early' | 'forming' | 'big';

export interface Story {
  readonly id: string;
  readonly title: string;
  readonly summary: readonly [string, string];
  readonly thumbUrl: string | null;
  /** Our storage's copy of that picture, by file name; null when there is none yet. */
  readonly thumbFile: string | null;

  readonly reach: Measured;
  /**
   * The one field on this page permitted to carry colour, and only by sign. It is a fact,
   * so it stays; the discipline is in `ui/Delta.tsx`, which takes no numeric colour input.
   * This is the honest weak spot of the whole scheme, and it is labelled rather than hidden.
   */
  readonly reachDelta24h: Delta;
  readonly spark: Spark;
  readonly momentum: Tone | null;
  readonly firstSeenAt: Instant;
  /** The earliest post in the story we hold. See `EarliestPost`. */
  readonly earliestPost: EarliestPost;

  readonly coins: CoinLink;
  readonly evidence: readonly Evidence[];
  /**
   * Early, Forming or Big: the server's name for two counts this page already shows — the
   * posts listed and its top post's views. Null when the server sent none (an older frame).
   */
  readonly stage: NarrativeStage | null;
  readonly discussion: readonly DiscussionPost[];
  /**
   * ★ WHETHER THIS STORY HAPPENED.
   *
   * The board carries the same statement about a whole frame; a reader who clicked a row
   * used to land here, on the same six invented numbers, with nothing over them. Two
   * surfaces, one fiction, a notice on only one of them.
   *
   * It is on the PAGE and not borrowed from the board because this page is reachable
   * without one — a shared link, a bookmark, a cold open — and a page that could only be
   * honest when clicked through from the list would be dishonest exactly where the reader
   * has the least context.
   *
   * It is not "how this story was assembled", which stays ours: no member weights, no
   * match confidence, nothing about what joined what. Only whether there is a world behind
   * the row.
   */
  readonly provenance: StoryProvenance;
  /**
   * Views the narrative gained over about the last hour, summed by the projector under the rule in
   * mobile/src/features/narrative/story-views.ts. Null when the server sends none (it does not yet);
   * a Measured with its reason when it sends one it could not say. The Narratives tab's order.
   * ★ PHONE ONLY FOR NOW: the desktop copy gains it when the desktop shows it.
   */
  readonly viewsGained1h: Measured | null;
  /** How many of the posts `viewsGained1h` counted (those known at both ends of the hour). */
  readonly viewsGained1hPosts: number | null;
  /** Each post's newest views, summed by the projector; `viewsTotalPosts` of `postCount` had one. */
  readonly viewsTotal: Measured | null;
  readonly viewsTotalPosts: number | null;
  /**
   * The views it gained every five minutes over the day (`values[i]` is the slot starting at
   * `fromMs + i * stepMs`), each post's gain spread evenly between its own readings and added up by
   * the projector; null in a slot no post was being read in. Null when the server sends no series.
   */
  readonly viewsGained: ViewsGained | null;
  /** The same gains from its first reading to now in half-hours: the page's "All" line. Null from an older server. */
  readonly viewsGainedAll: ViewsGained | null;
  /** Total views at each slot's end, the day in five-minute slots; null from an older server. */
  readonly viewsTotals: ViewsGained | null;
  /** The same over the narrative's window in "All"'s slots. */
  readonly viewsTotalsAll: ViewsGained | null;
  /** Each listed post's newest views, its own last-hour gain and when we found it, by post id. Null from an older server. */
  readonly postViews: ReadonlyMap<string, PostViews> | null;
  /**
   * The Narratives tab's swipeable row: the narrative's most viewed posts, at most five, most viewed
   * first (services/read narrative-rows.ts). Only the tab's lists send it; empty from the narrative's
   * own page and from an older server, and the card then draws no row.
   */
  readonly rowPosts: readonly RowPost[];
  /**
   * The Narratives tab's orders by window, keyed by hours (1, 6, 24): views gained in it, posts
   * found in it, and its place in Trending for it (1 first). The place is a position, nothing more.
   * Null from an older server.
   */
  readonly inWindow: ReadonlyMap<number, InWindow> | null;
  /** The top coin when none is settled: shown only as "Top coin, not checked", never as its coin. */
  readonly topCoin: Coin | null;
  /** How many posts the page lists, as the server counts them. */
  readonly postCount: number | null;
  /** We found it: the earliest moment we saved any post it lists now. Null from a server that does not say. */
  readonly foundAt: Instant | null;
  /** No post it lists went up in the last 48 hours: left out of Trending, still in Most viewed and New. False from a server that does not say. */
  readonly dead: boolean;
  /**
   * The countries whose users are trading memes and insults in it — an online meme war (services/
   * project, Policy.narrative.fight), alphabetical, two or more; null when it is not one, has had no
   * post for a week, or the server does not say. The tab gathers these under "Twitter World War".
   */
  readonly countries: readonly string[] | null;
  /** The narrative read as plain news (a story, not a meme): the card and the page say "News". False from a server that does not say. */
  readonly news: boolean;
  /**
   * The tab's Trending: views a minute over the last 30 minutes (`now`) and over the hour before
   * (`before`), its posts' speeds added up over those whose readings measure both. Null when no post
   * was measured, or from a server that does not send it.
   */
  readonly viewsPerMinute: { readonly now: number; readonly before: number } | null;
  /** Views gained over the last 24 hours and 7 days (Most viewed Today, Week). Null from a server that does not send them. */
  readonly viewsGainedDay: Measured | null;
  readonly viewsGainedWeek: Measured | null;
  /**
   * How many coins its page's Choose coin lists: those launched no earlier than ten minutes before
   * its oldest post, or its own (services/read coins-made.ts, the rule of shared/coins-made.ts). Only
   * the Narratives tab's lists send it; null from any other read, or when the server could not count.
   */
  readonly coinsMade: number | null;
}

export interface ViewsGained {
  readonly fromMs: number;
  readonly stepMs: number;
  readonly values: readonly (number | null)[];
}

/** One post in a narrative card's swipeable row (`Story.rowPosts`). */
export interface RowPost {
  readonly id: string;
  readonly sourceLabel: string;
  readonly authorLabel: string;
  readonly authorPictureUrl: string | null;
  readonly authorPictureFile: string | null;
  /** Null when the server holds no link — never a guessed one. */
  readonly permalink: string | null;
  readonly excerpt: string;
  readonly thumbUrl: string | null;
  readonly thumbFile: string | null;
  readonly thumbIsVideo: boolean;
  /** How big its picture is, as a For You card's (`RisingPost.thumbSize`); absent when the source reported none. */
  readonly thumbSize?: { readonly width: number; readonly height: number };
  /** Every picture of a post that holds several, as a For You card's (`RisingPost.gallery`); absent for one picture or none. */
  readonly gallery?: Gallery;
  /** Its own playable file, as a For You card's (`RisingPost.video`); absent for a picture, or a TikTok we hold no copy of. */
  readonly video?: { readonly playUrl: string; readonly loops: boolean };
  readonly postedAt: Instant;
  /** Its newest views; null when they were never read, shown as nothing, never as 0. */
  readonly views: number | null;
}

export interface PostViews {
  readonly views: number | null;
  readonly gainedLastHour: number | null;
  /** When we first saved the post; null when the server did not say. */
  readonly foundAt: number | null;
}

export interface InWindow {
  readonly viewsGained: Measured;
  readonly newPosts: number;
  /** Its place in Trending for the window; null for a dead narrative, which is not in Trending. */
  readonly trendingPlace: number | null;
  /** The accounts whose post went up in the window and has at least `viralMinViews` views now; null when the server did not say. */
  readonly viralAccounts: number | null;
  readonly viralMinViews: number | null;
}

/**
 * ★ `unstated` IS NOT `observed`, for the reason the board's copy gives at length: an
 * absent field must never resolve to the answer that makes the app say nothing.
 */
export type StoryProvenance =
  | { readonly kind: 'observed' }
  | { readonly kind: 'seeded'; readonly connectSourceLabel: string }
  | { readonly kind: 'unstated' };

/** The Narratives list: the board's stories as whole pages, with the board's provenance. */
/** One page of the All time list (GET /narratives/:view/all): `next` is the next page's offset, null on the last. */
export interface NarrativesPage {
  readonly stories: readonly Story[];
  readonly provenance: BoardProvenance;
  readonly next: number | null;
}

export interface NarrativesList {
  readonly tick: number;
  readonly stories: readonly Story[];
  readonly provenance: BoardProvenance;
  /** The meme wars' list only (GET /narratives/:view/fights): the one coin the owner chose for the whole Twitter World War, or null. */
  readonly warCoin: WarCoin | null;
}

/**
 * The Twitter World War's coin (services/read war-coin.ts): the coin's own facts and its current
 * market reading, each number an absence with its reason when there is none (an old reading is
 * "not read yet", never yesterday's cap).
 */
export interface WarCoin {
  readonly address: string;
  readonly ticker: string | null;
  readonly name: string | null;
  readonly imageUrl: string | null;
  readonly marketCapUsd: Measured;
  readonly changePct: Delta;
  readonly tradable: boolean;
}
