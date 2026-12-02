/**
 * THE ALLOWLIST, AND THE BANNED LIST.
 *
 * Six internal-scoring leaks shipped in the build this replaces, and three of them arrived
 * as reasonable-looking UI written against data the client happened to have: the query asked
 * for the score, so the client had the score, so the client rendered it. A leak that arrives
 * as a `.select()` string is not something code review catches.
 *
 * So the app does not decline to render a score. It cannot obtain one:
 *
 *   1. The wire types in this directory have no scoring field, so a score has no name here.
 *   2. Decoding is a runtime pick against the allowlists below, so a server that starts
 *      sending a score has it dropped before any component can see it.
 *   3. `assertNoInternalVocabulary` throws on the way in, so the leak is loud at our
 *      boundary instead of silent until someone renders it.
 *
 * Rule 1 alone would be a type-level promise, and types erase at runtime. Rules 2 and 3 are
 * what make it true of the running program.
 *
 * There is no `rank` field anywhere, deliberately: position on the board is the array index,
 * so a row cannot carry "our rank" off the board and into a screenshot.
 *
 * ★ A COPY OF THE PARTS OF `app/src/shared/api/wire/fields.ts` THE PHONE APP USES — the board
 * row, the story and the coin, and both banned lists whole. Kept in step by hand, for the
 * reason the wire types give. The banned lists are copied WHOLE on purpose: a phone app that
 * censored fewer words than the desktop one would be the easier place to leak through.
 */

export const BOARD_ROW_FIELDS = [
  'id',
  'title',
  'summary',
  'thumbUrl',
  'reach',
  'spark',
  'momentum',
  /* Derived from `coins` by the projector, never measured against the story — see the
     comment on BoardRow.marketCapUsd. It is on the allowlist because the board shows it;
     the rule about WHICH coin's cap it is lives in one place and it is not this one. */
  'marketCapUsd',
  /* Derived from `coins` too, and on the allowlist for the same reason: the board shows
     it. Which coin's move it is — and that there must be exactly one — is decided in
     projectPriceChange24h, once, and it is not decided here. */
  'priceChange24h',
  'firstSeenAt',
  'coins',
  'isNew',
] as const;

export const STORY_FIELDS = [
  'id',
  'title',
  'summary',
  'thumbUrl',
  /* Our stored copy of that picture, by file name (services/read post-pics.ts, 0119). */
  'thumbFile',
  'reach',
  'reachDelta24h',
  'spark',
  'momentum',
  'firstSeenAt',
  'earliestPost',
  'coins',
  'evidence',
  'stage',
  'discussion',
  'provenance',
  /* Views the narrative gained over about the last hour, when the projector sends it (the Narratives tab's order). */
  'viewsGained1h',
  /* The page's own sums (services/project): views across its posts, the day's total every ten minutes, its posts and when we found it. */
  'viewsGained1hPosts',
  'viewsTotal',
  'viewsTotalPosts',
  'viewsGained',
  'postViews',
  /* The page's "All" line, and the tab's orders per window (services/project narrative-trend.ts). */
  'viewsGainedAll',
  'viewsTotals',
  'viewsTotalsAll',
  'inWindow',
  'topCoin',
  'postIds',
  'postCount',
  'foundAt',
  /* No post in 48 hours (services/project narrative-frame.ts): out of Trending, still everywhere else. */
  'dead',
  'lastPostAt',
  /* An online meme war between countries: which countries (services/project narrative-frame.ts). */
  'countries',
  /* The narrative read as plain news (policy.v280): the card says "News". */
  'news',
  /* The tab's Trending and Most viewed Today and Week (services/project narrative-frame.ts). */
  'viewsPerMinute',
  'viewsGainedDay',
  'viewsGainedWeek',
  /* The Narratives card's "See N coins": coins made after its oldest post (services/read coins-made.ts). */
  'coinsMade',
  /* The Narratives tab's swipeable row: the most viewed posts, each with its views (services/read narrative-rows.ts). */
  'rowPosts',
] as const;

/** A single post on the For You or Popular feed. See wire/rising.ts. */
export const RISING_POST_FIELDS = [
  'id',
  'sourceLabel',
  'authorLabel',
  'permalink',
  'excerpt',
  'thumbUrl',
  'thumbFile',
  'thumbIsVideo',
  'postedAt',
  'reach',
  'readAt',
  'spark',
  'storyId',
  'coins',
  'runningOlder',
  'authorPictureUrl',
  'authorPictureFile',
  'translation',
  /* The real narrative the post is part of (services/read story-tags.ts): For You's narrative tag. */
  'inStory',
  /* The post this one quotes (services/project rising.ts `quote`), drawn inside the card. */
  'quote',
  /* When the post was found deleted from its source (services/project rising.ts `deletedAt`, 0131). */
  'deletedAt',
  /* A huge account that just shared the post (services/project resurfaced.ts `sharedBy`). */
  'sharedBy',
  /* The video the card plays in the feed (services/read card-video.ts). */
  'video',
  /* How big the card's picture is (services/read card-media.ts): the shape of its box. */
  'thumbSize',
  /* Every picture of a post that holds several (services/read card-media.ts): the sideways row. */
  'gallery',
  /* A reply's accounts and the post above it (services/project reply.ts `reply`). */
  'reply',
] as const;

/** A reply's context on a card (`RisingPost.reply`). */
export const POST_REPLY_FIELDS = ['to', 'above', 'aboveIs'] as const;

/** One account a reply answers (`PostReply.to`). */
export const REPLY_TO_FIELDS = ['label', 'authorPictureUrl', 'authorPictureFile'] as const;

/** A huge account's share of a card's post (`RisingPost.sharedBy`). */
export const SHARED_BY_FIELDS = [
  'id',
  'authorLabel',
  'authorName',
  'authorPictureUrl',
  'authorPictureFile',
  'how',
  'at',
  'permalink',
] as const;

/** A quoted post inside a card (`RisingPost.quote`). */
export const QUOTED_POST_FIELDS = [
  'id',
  'authorLabel',
  'authorName',
  'authorPictureUrl',
  'authorPictureFile',
  'permalink',
  'excerpt',
  'thumbUrl',
  'thumbFile',
  'thumbIsVideo',
  'postedAt',
] as const;

/** An older coin trading since a post (`RisingPost.runningOlder`): facts, and an address to open. */
export const OLDER_COIN_FIELDS = [
  'address',
  'name',
  'ticker',
  'launchedAt',
  'hourBeforeUsd',
  'peakHourUsd',
  'priceChangeSincePost',
  'readAt',
] as const;

export const COIN_FIELDS = [
  'coinId',
  'ticker',
  'name',
  'address',
  'venueLabel',
  'imageUrl',
  'mintedAt',
  'priceUsd',
  'marketCapUsd',
  'marketCapBasis',
  'liquidityUsd',
  'priceChange24h',
  'tradable',
  'origin',
] as const;

/**
 * Keys that must never appear in a payload, matched EXACTLY against a lowercased key name.
 *
 * Exact rather than substring, because substring matching on short internal words produces
 * false positives that get the check switched off — 'eta' is inside 'meta', 'details' and
 * 'beta', and a guard that cries wolf is a guard someone deletes. The substring pass below
 * handles the words where a substring match is safe and worth having.
 */
export const FORBIDDEN_KEYS: readonly string[] = [
  'score',
  'memescore',
  'confidence',
  'propensity',
  'policyhash',
  'policy',
  'explore',
  'explorearm',
  'holdout',
  'eta',
  'burst',
  'heat',
  'threshold',
  'verdict',
  'decider',
  'reason',
  'features',
  'featureset',
  'featurevector',
  'costusd',
  'budget',
  'spend',
  'rank',
  'candidate',
  'admit',
  'qualify',
  'cluster',
  'narrative',
];

/**
 * Substrings that cannot occur innocently in a key or a value. Vendor names are here rather
 * than in the exact list because they arrive attached to other words — `dexscreener_url`,
 * `helius_rpc` — and because a vendor name reaching a user is a leak of who we pay, which is
 * commercially ours and not theirs.
 */
export const FORBIDDEN_SUBSTRINGS: readonly string[] = [
  'propensity',
  'policyhash',
  'memescore',
  'anthropic',
  'apify',
  'twitterapi',
  'dexscreener',
  'helius',
  'rugcheck',
  'supabase',
  /* The mint feed the launches rail is fed by. It is free and needs no key, which changes
     nothing: naming it still tells a user which relay we chose, and it would arrive
     attached to other words — a host inside an image URI, a link inside a token's declared
     socials. It is not a substring of 'pumpfun' or 'Pump.fun', so `venueLabel` is
     unaffected: the venue is the venue, and the feed appears nowhere. */
  'pumpportal',
];
