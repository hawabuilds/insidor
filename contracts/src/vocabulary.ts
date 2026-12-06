/**
 * THE VOCABULARY. Four nouns. Everything else in the system is spelled with them.
 *
 *   Item        — something a person posted, in our words, never a source's.
 *   Author      — the account that posted it, identified by a key that survives a rename.
 *   Observation — one reading of one counter at one instant, carrying an honest
 *                 statement of how much that reading can be trusted.
 *   Rate        — what a pair of readings tells you about change, INCLUDING the
 *                 case where the honest answer is "nothing". See below.
 *
 * (Decision, the fifth noun, lives in decision.ts because every stage returns one
 * and it is the only thing in the system that cannot be reconstructed later.)
 *
 * RULES, enforced by tools/check-vocabulary.mjs:
 *   - Type-only imports from sibling contracts files. Nothing else, ever.
 *   - No word naming a platform, a chain, or a vendor — in code OR in comments.
 *     Not a source's own word for one of its counters. A field name is how a leak
 *     actually arrives: one source's share count landing in a column named after a
 *     different source's feature is not a typo, it is what happens when the
 *     vocabulary belongs to whoever wrote the first adapter.
 *   - Adding a field here is a real decision. Adding one to a FeatureVector is not.
 */

import type { AuthorKey, ItemId, SourceId } from './ids.ts';

/** Epoch milliseconds. Never a Date: a Date is mutable and is not JSON. */
export type Millis = number;

/* ── what a source can count ──────────────────────────────────────────── */

/**
 * The six countable things. A source exposes some subset; declaring which is the
 * adapter's job (see ports/platform.ts, Capabilities.absent).
 *
 * `rebroadcast` and `reproduction` are separate kinds, and that separation IS the
 * product thesis expressed as a type. A rebroadcast is a copy that creates no new
 * authored object; a reproduction is a copy that does. "People are making their
 * own versions of this" is the signal we sell. "A lot of people saw this" is not.
 */
export const COUNTER_KINDS = [
  'reach', // impressions-like. NOT comparable across sources — only against itself.
  'approval', // the one-tap positive
  'conversation', // a written response
  'rebroadcast', // a copy that creates NO new authored object
  'reproduction', // a copy that DOES create one  ← the thesis, as a type
  'retention', // saved for later
] as const;

export type CounterKind = (typeof COUNTER_KINDS)[number];

/**
 * How much you may trust the number. Not decoration: the core BRANCHES on this,
 * and it is the reason a flat counter never emits a zero rate.
 *
 * `quantized` carries significantDigits rather than a step, because that is what a
 * source's rounding actually is — the step depends on the magnitude of the value,
 * and deriving it is core's job (kinetics/fidelity.ts), not the adapter's.
 */
export type Fidelity =
  | { readonly kind: 'exact' }
  | { readonly kind: 'quantized'; readonly significantDigits: number }
  | { readonly kind: 'fuzzed' } // deliberately perturbed at the source
  | { readonly kind: 'absent' }; // the source has no such concept. NOT zero.

/**
 * One reading of one counter, with the two things that make it interpretable: how much
 * to trust it, and when WE looked.
 *
 * A bare number would be the whole bug this vocabulary exists to prevent. Three
 * different absences — not read, rounded past the point of usefulness, and the source
 * has no such concept — all flatten to the same `0` if the reading is a number, and a
 * zero downstream reads as cooling, which demotes exactly the items that are
 * accelerating. Carrying them separately is what lets `kinetics/rate.ts` refuse to
 * publish rather than publish a floor.
 */
export interface Counter {
  /** null means "not read this time". Absence of the CONCEPT is Fidelity.absent. */
  readonly value: number | null;
  readonly fidelity: Fidelity;
  /** When WE read it. Never when the source claims it changed. */
  readonly observedAt: Millis;
  /** Set only when the source admits its own staleness. */
  readonly lagMs?: number;
}

/**
 * Whatever counters a source actually exposes. `Partial` is load-bearing: no source has
 * all six, and a total record would force every adapter to invent the ones it lacks.
 * A missing key means "this source does not report that"; it never means zero.
 */
export type CounterSet = Readonly<Partial<Record<CounterKind, Counter>>>;

/* ── rate: the type that makes "we learned nothing" unignorable ────────── */

/** Why a pair of readings produced no usable rate. Closed list; core branches on it. */
export const CENSOR_REASONS = [
  'unusable_fidelity', // absent or fuzzed — the reading cannot support a difference
  'below_step', // quantized, and the change is under the rounding step
  'stale_counter', // unchanged while a sibling counter rose
  'non_monotonic', // went backwards
  'no_prior', // first reading; nothing to difference against
  'no_elapsed', // two readings at the same instant
] as const;

export type CensorReason = (typeof CENSOR_REASONS)[number];

/**
 * ★ THE LOAD-BEARING TYPE IN THIS FILE.
 *
 * A rate is EITHER measured OR censored. There is no third state and no numeric
 * fallback, so `rate.perMin` does not typecheck until the caller has proved the
 * measured branch. That compile error is the whole design: the build this replaces
 * published `0` for a censored reading, `0` reads downstream as "cooling", and
 * cooling demotes exactly the items that are accelerating. Wrong in the most
 * expensive direction, and unfindable, because a zero looks like data.
 *
 * A censored reading also carries the previous LEVEL forward — levels stay usable
 * even when differences do not — which is why `lastLevel` rides along here.
 */
export type Rate =
  | {
      readonly kind: 'measured';
      readonly perMin: number;
      /** The interval the difference was taken over. A rate without it is unweightable. */
      readonly overMs: number;
      /** The level at the later reading, carried for convenience. */
      readonly level: number;
    }
  | {
      readonly kind: 'censored';
      readonly reason: CensorReason;
      /** The most recent trustworthy level, or null if there has never been one. */
      readonly lastLevel: number | null;
    };

/**
 * The two constructors exist so no caller ever writes the union literally. Building
 * `{ kind: 'measured', ... }` by hand is how a computed-from-nothing rate acquires the
 * shape of a measurement; going through a named function means the decision to CLAIM a
 * rate is a call somebody made, and greppable.
 *
 * `overMs` is kept rather than divided out because a rate over thirty seconds and the
 * same rate over an hour are not equally believable, and the consumer needs to be able
 * to tell.
 */
export function measuredRate(perMin: number, overMs: number, level: number): Rate {
  return { kind: 'measured', perMin, overMs, level };
}

/** The refusal, and it is not an error path — see CENSOR_REASONS for what it means. */
export function censoredRate(reason: CensorReason, lastLevel: number | null): Rate {
  return { kind: 'censored', reason, lastLevel };
}

/**
 * The flattened spelling of a Rate, for the one place a union cannot go: a database
 * row. store/ owns the mapping; nothing in core/ may take this shape as an input,
 * because a `number | null` is precisely the shape that lets a caller skip the
 * censored case and get a plausible zero.
 */
export interface StoredRate {
  readonly ratePerMin: number | null;
  readonly censored: CensorReason | null;
}

/**
 * The one-way door to the row shape. There is deliberately no inverse: reading a
 * StoredRate back into a Rate would be the point at which a caller could skip the
 * censored case, and the whole reason the union exists is that the compiler will not
 * let them skip it on the way in.
 */
export function toStoredRate(rate: Rate): StoredRate {
  return rate.kind === 'measured'
    ? { ratePerMin: rate.perMin, censored: null }
    : { ratePerMin: null, censored: rate.reason };
}

/* ── carriers: what makes two items the same thing ────────────────────── */

export const FINGERPRINT_KINDS = [
  'imageHash', // perceptual hash of a still frame — has no language and no source
  'textShingle', // near-duplicate text, as a rolling n-gram key
  'formatId', // a reusable template: a sound, an effect, a layout
  'entitySpan', // a named thing occurring in the text
] as const;

export type FingerprintKind = (typeof FINGERPRINT_KINDS)[number];

/**
 * A carrier: one comparable trace of an item, of a stated kind.
 *
 * `kind` is part of the identity and not a label. Two keys of different kinds are never
 * compared even if the strings match — a text shingle that happens to spell the same
 * characters as a format id is a coincidence, and joining on it would produce a story
 * nobody can explain. `bits` is present only for the kinds that support a DISTANCE, and
 * its absence is what tells a consumer that exact match is the only question it may ask.
 */
export interface Fingerprint {
  readonly kind: FingerprintKind;
  /** Opaque. Comparable ONLY against the same kind. */
  readonly key: string;
  /** Present for hashes supporting a distance; absent for exact-match kinds. */
  readonly bits?: number;
}

/**
 * A pointer to media, never the bytes. Core is pure and cannot fetch, so anything that
 * needs to look at the pixels — the perceptual hash, an image embedding — happens in an
 * adapter and arrives as a Fingerprint or an Embedding. The dimensions are nullable
 * because a source that does not report them must say so rather than guess.
 */
export interface MediaRef {
  readonly kind: 'image' | 'video' | 'audio';
  readonly uri: string;
  readonly width: number | null;
  readonly height: number | null;
  readonly durationMs: number | null;
  /**
   * A video's own playable file, when the source hands one out that plays in a page as it is.
   * Absent or null when it does not, or when its links are signed and expire (such a link is
   * `fileUri`): the post then shows its still until we hold our own copy of the file, and is
   * never sent out to the source to be watched.
   */
  readonly playUri?: string | null;
  /**
   * The source's own link to the video's file, when that link is signed and stops loading within
   * hours. Kept for one use: making our own copy of the file while the link still loads. Never
   * sent to a page, and never a `playUri`: a page that held it would play for a day and then
   * show nothing. Each new sighting of the post replaces it with a fresher one.
   */
  readonly fileUri?: string | null;
  /**
   * True for a short silent clip the source shows looping on its own, like a picture that moves:
   * played muted, over and over, with no player controls. Absent on a real video and on posts
   * stored before 2026-10-13 (a stored clip with a file and no length is one of these).
   */
  readonly loops?: boolean;
}

/* ── AUTHOR ───────────────────────────────────────────────────────────── */

/**
 * What we know about the account, not who they are. The handle is never a key: handles are
 * renamed and re-issued to other people, so `authorKey` is the stable id and nothing joins on
 * `handle`, the name or the picture.
 *
 * ★ THE HANDLE IS HERE ANYWAY, BECAUSE IT IS HOW A POST IS CITED. It is the account's own
 * public name as the source showed it when we read the post — a fact about the world, and
 * the half of a permalink the post id cannot supply. Without it a story page can link to
 * none of its posts, and a claim nobody can check is a claim we do not print.
 *
 * `audience` is a Counter rather than a number for the same reason every other
 * count is — some sources round it, some hide it, and one of them fuzzes it.
 */
export interface Author {
  readonly authorKey: AuthorKey;
  readonly source: SourceId;
  readonly firstSeenAt: Millis;
  /**
   * The public handle as last seen, without any leading '@'. null when the source gave
   * none. Shown and linked, never joined on.
   */
  readonly handle: string | null;
  /** Follower-like size, with its fidelity. null when the source exposes none. */
  readonly audience: Counter | null;
  /**
   * Our own standing for this account, in [0,1], computed by core from history.
   * Never read from a source: a source's own prominence metric is theirs to game.
   */
  readonly rosterTier: number | null;
  /**
   * The account's name and picture as the source showed them when we read the post, for the
   * post sheet's byline (the owner, 2026-10-13). Shown, never joined on, like the handle.
   * Absent or null when the source gave none; the screen then draws the handle's letter.
   */
  readonly displayName?: string | null;
  readonly pictureUri?: string | null;
  /**
   * The account's own profile text as the source showed it when we read the post, with any link
   * it carries (the owner, 2026-10-14: "some of these accounts had the ca in their bio"). An empty
   * string is a profile read and found blank; absent or null is not read. Kept with when it was
   * read (internal.author_bio_reading, 0080): the coin match reads coin addresses out of it.
   */
  readonly bio?: string | null;
  /**
   * The account's own life on the source, as the source said it on this read: when it was made,
   * how many posts it has ever made, and how many posts it has ever liked. Used only to hold back an
   * old account emptied and dressed up as someone else (core/src/admit/reskin.ts, the owner
   * 2026-11-04: @honolulu_zoo, made 2009, 60 posts, no likes). ★ NEVER STORED: it rides on the read
   * and is let go, so it adds no database work. Absent or a null field when the source gave none,
   * and a missing field is never read as zero.
   */
  readonly history?: AccountHistory;
}

export interface AccountHistory {
  readonly createdAt: Millis | null;
  readonly postsEver: number | null;
  readonly approvalsGiven: number | null;
}

/* ── ITEM ─────────────────────────────────────────────────────────────── */

/**
 * Where a post row came from: a person posted it, or a tool wrote it.
 *
 * ★ THE SAME TWO VALUES AS STORY_ORIGINS, AND FOR THE SAME REASON. Before this an item had
 * no origin, so "is this post real" could only be answered through the story it sat in, and
 * an item that sat in no story could not be answered at all. GROUP is the first stage that
 * turns items into stories, and the story it seeds has to say what it was built from — it
 * reads the answer off the item rather than guessing it from an id prefix.
 *
 * An array because it is also a CHECK in store/migrations/0023_item_origin.sql, and
 * store/src/migrations.test.ts asserts the two are the same list.
 */
export const ITEM_ORIGINS = [
  /** Read from a source by an adapter, or replayed from a recording of one. A person posted it. */
  'observed',
  /** Written by a seed or a demonstration tool. Never a claim about the world. */
  'fixture',
] as const;

export type ItemOrigin = (typeof ITEM_ORIGINS)[number];

/**
 * A reproduced post as another post's payload carried it (`Item.reproducedPost`). What the card
 * shows of it and nothing else: no counters, no carriers, no pointer of its own — it is a picture
 * of the post at `readAt`, not a reading of it.
 */
export interface ReproducedPost {
  readonly itemId: ItemId;
  readonly source: SourceId;
  readonly sourceItemId: string;
  readonly authorKey: AuthorKey;
  /** The account as the payload showed it; null fields when it gave none. */
  readonly authorHandle: string | null;
  readonly authorName: string | null;
  readonly authorPictureUri: string | null;
  readonly postedAt: Millis | null;
  readonly lang: string | null;
  readonly text: string;
  readonly media: readonly MediaRef[];
  /** When we read the payload that carried it. */
  readonly readAt: Millis;
}

export interface Item {
  readonly itemId: ItemId; // ours
  readonly source: SourceId;
  readonly sourceItemId: string; // theirs
  /** See ITEM_ORIGINS. Set by whoever builds the row; there is no default to fall back on. */
  readonly origin: ItemOrigin;
  /** A stable id, never a display handle. Handles change; ours must not. */
  readonly authorKey: AuthorKey;

  /** null when the source omits it or is known to lie. Never defaulted to now. */
  readonly postedAt: Millis | null;
  readonly firstSeenAt: Millis;

  readonly lang: string | null;
  readonly text: string;
  readonly media: readonly MediaRef[];
  readonly counters: CounterSet;
  readonly fingerprints: readonly Fingerprint[];

  /** Added ZERO new authorship. */
  readonly rebroadcastOf: ItemId | null;
  /** Added ONE new authorship. The signal we sell. */
  readonly reproductionOf: ItemId | null;
  /**
   * Other posts of the same source that the post's own links name, in the order they appear — a
   * post pointing at another by URL rather than by quoting it ("this is going viral: <link>").
   * Absent when the source did not say what its links are (an unread link is not "names nothing");
   * empty when it said and none is a post. Kept apart from `reproductionOf`, which counts as a
   * reproduction everywhere: a link in passing is not one.
   */
  readonly refersTo?: readonly ItemId[];

  /**
   * For a reply: the first post of the thread it was posted in, as the source named it. Absent when
   * the post is not a reply, or the source did not say. A coin's link to a reply is followed to this
   * post (core match/coin-origin.ts): $JaoJiu named a @grok reply under the zoo post it was about.
   * Never counted as a reproduction: a reply is talk under a post, not a re-showing of it.
   */
  readonly threadOf?: ItemId;

  /**
   * For a reply: the very post it answers, as the source named it — `threadOf` when it answers the
   * thread's first post, another reply under it when it does not. Absent when the post is not a
   * reply, or the source did not say. The feed card draws this post above the reply, as the source
   * draws a reply under its parent; `threadOf` alone cannot say whether the reply answers it.
   */
  readonly replyTo?: ItemId;
  /** The account that posted `replyTo`, as the source named it; absent whenever `replyTo` is, or the source did not say. */
  readonly replyToAuthor?: AuthorKey;

  /**
   * The post `reproductionOf` names, as the source sent it INSIDE this post's own payload: its
   * words, its pictures and who posted it, at no extra read. Absent when the source sent only the
   * pointer (or none). Kept apart from the post itself, never stored as a post row: a post we only
   * saw inline was not found by any search, and nothing that counts, judges or groups posts may
   * meet it. The app shows it inside the reproducing post's card, as the source does.
   */
  readonly reproducedPost?: ReproducedPost;

  /** Reusable templates — a sound, an effect, a layout. Free carrier joins. */
  readonly formatIds: readonly string[];

  /** Key into blob storage. The raw payload is NEVER inlined here. */
  readonly rawRef: string;
}

/* ── OBSERVATION ──────────────────────────────────────────────────────── */

/**
 * One reading of one counter, plus what it told us about change.
 *
 * The rate is a Rate, not a number, so every consumer meets the censored case at
 * the type level. Persisting it flattens through toStoredRate(); nothing else may.
 */
export interface Observation {
  readonly itemId: ItemId;
  readonly capturedAt: Millis;
  readonly kind: CounterKind;
  readonly counter: Counter;
  readonly rate: Rate;
}
