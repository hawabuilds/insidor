/**
 * ONE POST, ONE COIN: which single coin a post (or a narrative) gets, chosen by who is actually
 * buying it in the minutes after its launch — or none, and the card offers Create.
 *
 * Two pure steps, both run by the runner (services/runner work/one-coin.ts) and by the replay
 * (tools/onecoin-replay.ts), so the rule that ships is the rule measured:
 *
 *   `launchMatches`  a new launch against the posts of the last hours, within seconds of it:
 *                    its metadata names the post (strongest), its name or ticker is exactly one of
 *                    the judge's or the namer's names, or its picture is the post's — the cheap
 *                    perceptual hash first, the embedding only on a coin a name or link already
 *                    tied (the caller pays for that, `wantsPicture` says when). A coin launched
 *                    more than `launchLeadMs` before the post is never a candidate by this path.
 *
 *   `pickOneCoin`    the candidates' trading so far, judged from `judgeFromMs` after each launch
 *                    and again on every update:
 *                      out     the creator's wallet sold, or the cap fell under `rugShareOfPeak` of
 *                              its own peak (the replay's rugs: $508k at +10 min, $1.9k at +1 h)
 *                      pick    cap at least `minCapUsd`, net buying at least `leadRatio` times every
 *                              rival's, at least `minUniqueBuyers` distinct buyers
 *                      keep    a held coin is handed over only to a rival with `switchRatio` times
 *                              its net buying; a held coin that goes out is dropped and the rest
 *                              judged afresh — except a fall from its peak, see below
 *                    otherwise no pick: `waiting` while there are candidates, `none` without.
 *
 * ★ A HELD COIN THAT DIPS IS NOT A RUG YET. A coin we hold that falls under `rugShareOfPeak` stays
 * the post's coin on grace until its cap is also under `rugFloorUsd`, or it has stayed under the
 * share for `rugGraceMs`, or a rival clears the bars and leads it `leadRatio` times. The creator
 * selling is still out at once. $Laura (20 Oct): $51k peak, $12-18k for eighteen minutes, then
 * $219k after a big repost — the bare share rule blanked the card ("No coin yet") through the dip.
 * Replayed on readings since live, the floor alone told the coins apart: every kept coin that never
 * came back had fallen to $2-6k, and every one held over $10k was still trading. A coin not yet
 * held keeps the bare rule: a fall before we ever showed it is evidence against it.
 *
 * Two more for a held coin (25 Oct, $Marvin): one still worth `rugKeepAboveUsd` is never dropped for
 * time under the share alone, and one under the share loses the pick at once to a rival made for
 * the post worth `crashCapRatio` times its cap (the crash switch, beside `pickOneCoin`).
 *
 * ★ A SHORT TICKER NEEDS THE POST'S OWN WORDS. An exact name or ticker ties a launch; a looser
 * spelling does not, and a ticker under `minVariantLength` letters never counts as one. So "Rip Kim
 * Jong-Un" ($KIM) met none of 19 Oct's "KIMJONGUN" posts. `namedInText` ties it when the coin's
 * name meets the post's names at least as a variant AND the post's own words carry the ticker as a
 * whole word or the full name as a phrase of two words or more. Never the ticker alone: "Kim" is a
 * word in every post about any Kim, and a three-letter ticker is a word in thousands. Never the
 * phrase alone either: on 17-19 Oct it tied "Social Media" to a protest post that said "on social
 * media" and "its over" to a post on Kim Jong Un.
 *
 * ★ A LINK IS BOUND BY ITS OWN AGE, NOT THE WINDOW, AND IT REACHES ONE HOP. `postWindowMs` keeps a
 * name or a picture — facts any coin can share by chance — from tying a launch to a post of
 * yesterday. A link is the creators pointing at the post, which no chance produces, so it ties up to
 * `linkMaxAgeMs` (the owner's 48 h): the post at most that old at the coin's launch. Past it, the
 * links are copycats of an old viral post, and with no bound they reopened posts days old and
 * changed their pick. And a coin often links its own account's quote or re-share of the viral post
 * rather than the post itself (HI, 19 Oct: launched 24 h after the baby post, linking its account's
 * quote of it): the caller passes those originals in `linksThrough`, and they tie as a link, under
 * the same age bound on the original. One hop only — a quote of a quote is somebody else's post,
 * and following chains would tie a coin to whatever went viral first. The one exception is the
 * coin-first route's walk (match/coin-origin.ts), bounded in depth and stopped at a bigger post: the
 * caller passes the original it reached, through the pointer, as one more such entry.
 *
 * ★ WITHOUT TRADE DATA THE RULE SAYS SO. When the trade feed is not running (no internal
 * coin_trade_minute, or nothing written lately) the pick falls back to the replay's rule on market
 * readings — the cap's climb over the opening cap in place of net buying, no buyer bar, no creator
 * check — and `basis` says `market_readings`, so a shadow pick made on readings is never read as one
 * made on trades.
 *
 * ★ AN UNKNOWN IS NOT A ZERO. A candidate whose trading we could not read while the feed runs is
 * `unmeasured`: we cannot say anyone leads it three times on trades, so that post is judged on market
 * readings instead and `basis` says so (the owner's call, 2026-10-19). Holding every pick back
 * instead stalled each post with a graduated, capped or restart-hit rival, often the real winner,
 * until its watch ended. A watched coin with no trade yet is a measured zero: the feed would have
 * told us. On readings, a coin with no reading is simply not judged yet, as in the replay.
 *
 * ★ AN OLDER COIN'S FROZEN QUOTE IS NOT A CAP (the owner, 2026-11-09, "it only has 1 buy"). A market
 * source keeps quoting a curve coin at the price of its last trade, however long ago: "Good morning
 * America" ($trump) traded in its first two minutes on 7 Nov and read $64k for two days after, with
 * no pool and no buy or sell in any hour. Found by the second path for a TRUMP post on 9 Nov, it was
 * the only one of five older TRUMP coins with a reading, so the readings rule picked it alone. On
 * readings, an older coin whose newest reading gave no pool and no trade in its last hour
 * (`priceFrozen`) is out (`price_frozen`): it holds no pick and takes none until it trades again.
 * Older coins only: a coin made for the post is watched on trades from its launch. Replayed over
 * 3-9 Nov: 297 of 1,482 older-coin picks stood on such a quote, and none of those coins ever
 * doubled afterwards.
 *
 * ★ AN OLDER COIN OF THE POST'S NAME IS THE INCUMBENT. When the second path found a coin that was
 * already trading on the post's subject, a coin launched after it that only shares a name is out
 * (`after_older_coin`) unless it clears the bars and its strength is `handOverRatio` times the
 * leading older coin's — on the same basis, and never while that older coin is unmeasured: nobody
 * can say a newcomer out-traded a coin whose trading we could not read. A link or a picture still
 * competes on the plain rule: those are the creators making the post's own coin. 19 Oct: "Kim"
 * (5pwu…ZAV6), launched three hours after the post, was picked over "Rip Kim Jong-Un", 17 hours old
 * and the coin the owner called right, on a namer ticker alone.
 *
 * ★ A QUOTE WITH NO POOL IS NOT A PRICE. On readings, a coin whose newest reading's pool is under
 * `minLiquidityUsd` climbs nothing and clears nothing: that same "Kim" read $381,537 for three hours
 * on a $0.01 pool, and on the readings rule that frozen quote out-climbed every coin people bought.
 * Nor is a cap over `maxCapToPool` times its pool (policy.v208): HPpMiM, off the launchpad's curve,
 * read $8.9B on a $105k pool and held a post's pick over a $160M runner.
 * A reading with no liquidity figure (a coin on its curve) is unknown, and judged on its cap.
 *
 * ★ A PRICE NOBODY BOUGHT IS NOT A RUN (Policy.oneCoin.thinBuyers; the owner, 2026-11-19, $CHUD BNksz…:
 * "one wallet holds 49% and we received notification"). On readings the cap is all the rule sees, so a
 * coin two wallets traded between themselves read $83K and was pushed to everyone. When our own trade
 * record has watched the coin from within `thinRecordFromLaunchMs` of its launch, we know every buyer it
 * ever had: under `minUniqueBuyers` of them with a cap over `maxCapPerBuyer` a buyer (the trade rule's
 * own bars) is out (`thin_buyers`). $CHUD: 4 buyers, $83K. A record that starts later counts only the
 * buyers since, so it says nothing ($Retard, a real runner, was first watched 4 h after launch); no
 * record is no claim either. Replayed on the 95 real runners (19 Oct-9 Nov): none put out, none delayed.
 *
 * ★ NOTHING HERE REACHES A SCREEN. The standings (net buying, buyers, why a coin is out) are kept
 * with the pick for the owner's tools and the refit; the card says only "Coin for this post: $X".
 *
 * What breaks if changed carelessly: the rival floor. Comparing against the rivals' net buying
 * floored at zero means a lone buyer of one coin among sellers of the others leads by any ratio; the
 * cap and buyer bars are what keep that from being a pick on a coin nobody wants. Drop either and a
 * thin coin with three wallets becomes the post's.
 */

import { hexHamming, isHexHash, BITS_PER_HEX_DIGIT } from '../bits.ts';
import { nameKey } from '../group/picture.ts';
import { compactName, nameMatch } from './post-coin.ts';
import { statedInText, statesName, type StatedBars } from './stated-name.ts';

/* ── the matcher ───────────────────────────────────────────────────── */

export interface LaunchMatchBars {
  readonly launchLeadMs: number;
  readonly postWindowMs: number;
  /** A link ties a launch to a post at most this old at the launch (the window binds only names and pictures). */
  readonly linkMaxAgeMs: number;
  readonly maxHashDistance: number;
  readonly minSimilarity: number;
  readonly minVariantLength: number;
  /**
   * The stated-name tie (stated-name.ts): a coin carrying the post's whole stated name and ticker.
   * Absent: no such tie, as before policy.v154.
   */
  readonly stated?: StatedBars & {
    /** A stated coin ties a post up to this long after it, past `postWindowMs` (the window binds a shared name, not a stated one). */
    readonly withinMs: number;
  };
}

/** A new launch, as the matcher needs it. Every absent fact is unknown, never "no". */
export interface LaunchSide {
  readonly address: string;
  readonly launchedAtMs: number;
  readonly name: string | null;
  readonly ticker: string | null;
  /** The posts its metadata names (internal.coin_post_link), by item id. */
  readonly linksPosts: ReadonlySet<string>;
  /**
   * The posts its linked posts quote or re-share (public.item reproduction_of / rebroadcast_of),
   * each with the linked post that points at it. One hop. Absent: none known.
   */
  readonly linksThrough?: ReadonlyMap<string, string>;
  /** Its picture's perceptual hash, hex; null when not hashed yet. */
  readonly hash: string | null;
  /** Its picture's embedding similarity to each post's, where both were embedded. */
  readonly similarity: ReadonlyMap<string, number>;
}

/** A recent post, as the matcher needs it. */
export interface MatchPost {
  readonly itemId: string;
  readonly postedAtMs: number;
  /** The judge's proposed and alternate names. */
  readonly judgeNames: readonly string[];
  /** The namer's guesses, names and tickers. */
  readonly guessNames: readonly string[];
  readonly hash: string | null;
  /** The post's own words; absent or null when not read. */
  readonly text?: string | null;
}

/**
 * `character` (policy.v264): the post joined a narrative because the open model said it shows that
 * narrative's made-up character, and the coin is one the narrative's other posts are tied to by a link or a
 * picture (services/runner work/character-coins.ts). Always beside `existing`: it is judged as an older coin.
 */
export type MatchEvidence = 'link' | 'name_judge' | 'name_guess' | 'name_text' | 'name_stated' | 'picture' | 'existing' | 'missed_runner' | 'character';

export interface LaunchMatch {
  readonly itemId: string;
  readonly address: string;
  readonly evidence: readonly MatchEvidence[];
  readonly hashDistance: number | null;
  readonly similarity: number | null;
  /** Launch minus post, ms: negative when the coin came first (inside `launchLeadMs`). */
  readonly launchedAfterMs: number;
  /** The coin's linked post that quotes or re-shares this one, when the link reached it that way. */
  readonly linkedThrough: string | null;
  /** A name or link tied it and its picture was not compared by embedding yet: worth paying for. */
  readonly wantsPicture: boolean;
}

/** Two hashes' distance in bits, or null when either is missing or they are not the same width. */
export function hashGap(a: string | null, b: string | null): number | null {
  if (a === null || b === null || a.length !== b.length) return null;
  const bits = a.length * BITS_PER_HEX_DIGIT;
  return isHexHash(a, bits) && isHexHash(b, bits) ? hexHamming(a, b) : null;
}

/** A post's words, normalised and space-padded so a phrase is found only as whole words. Kept per post. */
const wordsOf = new WeakMap<MatchPost, string>();
function postWords(p: MatchPost): string | null {
  if (p.text === undefined || p.text === null) return null;
  const known = wordsOf.get(p);
  if (known !== undefined) return known;
  const w = ` ${nameKey(p.text)} `;
  wordsOf.set(p, w);
  return w;
}

/**
 * The coin is named in the post's own words: its name meets the post's names at least as a variant,
 * and the words carry its ticker as a whole word or its full name as a phrase of two or more words
 * (a leading "the" not counted).
 */
export function namedInText(p: MatchPost, coin: { readonly name: string | null; readonly ticker: string | null }, bars: Pick<LaunchMatchBars, 'minVariantLength'>): boolean {
  const words = postWords(p);
  const names = [...p.judgeNames, ...p.guessNames];
  if (words === null || coin.name === null || names.length === 0) return false;
  const ticker = coin.ticker === null ? '' : nameKey(coin.ticker);
  const phrase = nameKey(coin.name).replace(/^the /, '');
  const said = (ticker !== '' && words.includes(` ${ticker} `)) || (phrase.includes(' ') && compactName(phrase).length >= bars.minVariantLength && words.includes(` ${phrase} `));
  return said && nameMatch(names, { name: coin.name, ticker: null }, bars) !== 'none';
}

/**
 * Words that say nothing of a subject: a coin name's filler, a promotion's trading talk, and the common
 * words a headline and a launch blurb share whatever they are about. Lower case, accents folded.
 */
const EMPTY_WORDS: ReadonlySet<string> = new Set((
  'coin token official the this that with from have just will what when they their there about your been were would could should which into than then them only also more most some very like dont doesnt cant https http even make made being over after before because still while where here these those first going want need know does said says other every really much many ever time today people news breaking update '
  + 'paired pair holders holder runner runners pump pumping launch launched ticker chart send sending moon community dev devs buy buying sell market cap supply wallet created deployed using'
).split(' '));

/** Each word of `text` worth comparing: `minVariantLength` letters or more, or a run of Han or kana; never an empty word. */
function subjectWords(text: string, bars: Pick<LaunchMatchBars, 'minVariantLength'>): ReadonlySet<string> {
  return new Set(nameKey(text).split(' ').filter((w) => (w.length >= bars.minVariantLength || /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(w)) && !EMPTY_WORDS.has(w)));
}

/**
 * Whether the coin's own side backs a namer's guess on a post (the owner, 2026-10-28: "what if promotion
 * post mentions words similar to post"). With a promotion on file — the posts its metadata links and its
 * description, `promo` — it must share a subject word with the post: the Mbappe Zedong blurb and every
 * Mbappé headline share "kylian, mbappe", SI's "if its a shiba inu it should be paired" and the Akita
 * post share nothing. With none on file, a word of the coin's own name must stand in the post's words.
 */
export function guessBacked(p: Pick<MatchPost, 'text'>, coin: { readonly name: string | null; readonly promo?: string | null }, bars: Pick<LaunchMatchBars, 'minVariantLength'>): boolean {
  if (p.text === undefined || p.text === null) return false;
  const post = subjectWords(p.text, bars);
  if (coin.promo !== undefined && coin.promo !== null && coin.promo.trim() !== '') {
    for (const w of subjectWords(coin.promo, bars)) if (post.has(w)) return true;
    return false;
  }
  return coin.name !== null && [...subjectWords(coin.name, bars)].some((w) => post.has(w));
}

/** Every name the post states: the judge's, the namer's, and what its own words call it (stated-name.ts). */
export function statedNamesOf(p: Pick<MatchPost, 'judgeNames' | 'guessNames' | 'text'>): readonly string[] {
  return [...p.judgeNames, ...p.guessNames, ...statedInText(p.text)];
}

/** The posts a launch could be the coin of, with what ties it to each. A launch tied to none is absent. */
export function launchMatches(coin: LaunchSide, posts: readonly MatchPost[], bars: LaunchMatchBars): readonly LaunchMatch[] {
  const out: LaunchMatch[] = [];
  for (const p of posts) {
    const after = coin.launchedAtMs - p.postedAtMs;
    if (after < -bars.launchLeadMs) continue;
    const through = coin.linksPosts.has(p.itemId) || after > bars.linkMaxAgeMs ? null : coin.linksThrough?.get(p.itemId) ?? null;
    const linked = (coin.linksPosts.has(p.itemId) || through !== null) && after <= bars.linkMaxAgeMs;
    const side = { name: coin.name, ticker: coin.ticker };
    /* A coin carrying the post's whole stated name and ticker, launched after it (stated-name.ts). */
    const stated = bars.stated !== undefined && after >= 0 && after <= bars.stated.withinMs && statesName(statedNamesOf(p), side, bars.stated);
    /* Past the window only a link or the stated name ties: a name or a picture shared with yesterday's post is chance. */
    if (after > bars.postWindowMs && !linked && !stated) continue;
    const evidence: MatchEvidence[] = [];
    if (linked) evidence.push('link');
    if (p.judgeNames.length > 0 && nameMatch(p.judgeNames, side, bars) === 'exact') evidence.push('name_judge');
    if (p.guessNames.length > 0 && nameMatch(p.guessNames, side, bars) === 'exact') evidence.push('name_guess');
    if (!evidence.includes('name_judge') && !evidence.includes('name_guess') && namedInText(p, side, bars)) evidence.push('name_text');
    if (stated) evidence.push('name_stated');
    const gap = hashGap(coin.hash, p.hash);
    const similarity = coin.similarity.get(p.itemId) ?? null;
    if ((gap !== null && gap <= bars.maxHashDistance) || (similarity !== null && similarity >= bars.minSimilarity)) evidence.push('picture');
    if (evidence.length === 0) continue;
    const tied = evidence.some((e) => e !== 'picture');
    out.push({ itemId: p.itemId, address: coin.address, evidence, hashDistance: gap, similarity, launchedAfterMs: after, linkedThrough: through, wantsPicture: tied && similarity === null });
  }
  return out;
}

/**
 * The second path: a post that arrives after its coin exists. Of the coins of its exact name with
 * a recent reading at `minCapUsd` or more, the biggest — one candidate, judged by the same rule.
 */
export interface ExistingCoin {
  readonly address: string;
  readonly name: string | null;
  readonly ticker: string | null;
  readonly capUsd: number | null;
  readonly readAtMs: number | null;
  /** The newest reading's pool liquidity; null when the reading had none (a coin on its curve) or there is no reading. */
  readonly liquidityUsd?: number | null;
  /** The coin's promotion: the posts its metadata links and its description, joined; null or absent when none is on file. */
  readonly promo?: string | null;
}

export function biggestOfName<C extends ExistingCoin>(
  post: Pick<MatchPost, 'judgeNames' | 'guessNames' | 'postedAtMs' | 'text'>,
  coins: readonly C[],
  bars: Pick<LaunchMatchBars, 'minVariantLength'> & { readonly readingWithinMs: number; readonly minCapUsd: number; readonly minLiquidityUsd: number },
  nowMs: number,
): C | null {
  const names = [...post.judgeNames, ...post.guessNames];
  if (names.length === 0) return null;
  /* A guess alone names an older coin only when the coin's promotion backs it (`guessBacked`). */
  const named = (c: C): boolean =>
    (post.judgeNames.length > 0 && nameMatch(post.judgeNames, c, bars) === 'exact') ||
    (post.guessNames.length > 0 && nameMatch(post.guessNames, c, bars) === 'exact' && guessBacked(post, c, bars));
  /* A known pool under the bar is a frozen quote (same rule as `priorCoins` and `standingOf`): exclude it.
     Null liquidity (coin on its bonding curve, pool not yet reported) is unknown and passes. */
  const hasPool = (c: C): boolean => c.liquidityUsd == null || c.liquidityUsd >= bars.minLiquidityUsd;
  const live = coins.filter((c) => c.capUsd !== null && c.capUsd >= bars.minCapUsd && c.readAtMs !== null && nowMs - c.readAtMs <= bars.readingWithinMs && named(c) && hasPool(c));
  return live.sort((a, b) => (b.capUsd ?? 0) - (a.capUsd ?? 0) || a.address.localeCompare(b.address))[0] ?? null;
}

/**
 * The second path's lookback: coins launched up to `lookbackMs` before the post (and more than
 * `launchLeadMs`, where the launch path takes over) that the judge's names tie exactly or its own words
 * tie (`namedInText`) — a namer's guess counts only beside one of those — the `lookbackCoins` most
 * traded first. No reading bar: a coin read sixteen hours
 * ago under the cap bar is still the coin the post is about, and the rule judges its trading from
 * now on. Traded is the newest reading's cap; a reading on a pool under `minLiquidityUsd` is a
 * frozen quote and counts as none; a coin never read ranks after every read one, never as zero.
 */
export interface PriorCoin extends ExistingCoin {
  readonly launchedAtMs: number | null;
  readonly liquidityUsd: number | null;
}

export interface PriorBars {
  readonly minVariantLength: number;
  readonly launchLeadMs: number;
  readonly lookbackMs: number;
  readonly lookbackCoins: number;
  readonly minLiquidityUsd: number;
}

export function priorCoins<C extends PriorCoin>(post: MatchPost, coins: readonly C[], bars: PriorBars): readonly { readonly coin: C; readonly ties: readonly MatchEvidence[] }[] {
  const tied = coins.flatMap((c) => {
    if (c.launchedAtMs === null || c.launchedAtMs < post.postedAtMs - bars.lookbackMs || c.launchedAtMs >= post.postedAtMs - bars.launchLeadMs) return [];
    const ties: MatchEvidence[] = [];
    const byJudge = post.judgeNames.length > 0 && nameMatch(post.judgeNames, c, bars) === 'exact';
    const byGuess = post.guessNames.length > 0 && nameMatch(post.guessNames, c, bars) === 'exact';
    const inText = !byJudge && namedInText(post, c, bars);
    if (byJudge) ties.push('name_judge');
    /* ★ A GUESS ALONE NEVER TIES AN OLDER COIN (the owner, 2026-10-28). The namer guessed "Shiba Inu" for
       "The Akita dog just switched into filming mode!", and SI, launched eighteen hours before the post
       from a trader's "Shiba Inu = SI" plan, was picked as its coin. A coin older than the post was not
       made from it: a guess ties one only beside the judge's own name, or when the coin's own promotion
       backs it (`guessBacked`). Replayed over 14-28 Oct: 45 older-coin picks stood on a guess alone; the
       Akita, CATECOIN, McDouble and G.O.A.T mismatches drop, the Mbappé, moustache-baby, Kim Jong Un and
       toddler-soccer stories keep their coin. */
    if (byGuess && (byJudge || inText || guessBacked(post, c, bars))) ties.push('name_guess');
    else if (!byJudge && inText) ties.push('name_text');
    return ties.length === 0 ? [] : [{ coin: c, ties }];
  });
  const traded = (c: PriorCoin): number | null => (c.capUsd === null ? null : c.liquidityUsd !== null && c.liquidityUsd < bars.minLiquidityUsd ? 0 : c.capUsd);
  const rank = (x: { coin: C }): number => traded(x.coin) ?? Number.NEGATIVE_INFINITY;
  return tied.sort((a, b) => rank(b) - rank(a) || (a.coin.launchedAtMs ?? 0) - (b.coin.launchedAtMs ?? 0) || a.coin.address.localeCompare(b.coin.address)).slice(0, bars.lookbackCoins);
}

/* ── the rule ──────────────────────────────────────────────────────── */

export interface OneCoinBars {
  readonly judgeFromMs: number;
  readonly confirmByMs: number;
  readonly minCapUsd: number;
  readonly leadRatio: number;
  readonly minUniqueBuyers: number;
  /** A later name-only coin over an older coin of the post's name (`behindOlder`). */
  readonly handOverRatio: number;
  /** A held coin is handed to a rival only at this many times its strength (Policy.oneCoin.switchRatio). */
  readonly switchRatio: number;
  readonly rugShareOfPeak: number;
  /** A HELD coin under the share is kept until its cap is under this, in USD… */
  readonly rugFloorUsd: number;
  /** …or it has stayed under the share this long, or a rival clears the bars and leads it. */
  readonly rugGraceMs: number;
  /** …but never for time alone while it is still worth this many USD. */
  readonly rugKeepAboveUsd: number;
  /** The creator selling puts a coin out only while its cap is under this share of its peak. */
  readonly creatorDumpShareOfPeak: number;
  /** Under the share, a rival made for the post worth this many times its cap takes it (the crash switch). */
  readonly crashCapRatio: number;
  readonly openingCapUsd: number;
  readonly minLiquidityUsd: number;
  /** A reading whose cap is over this many times its pool is a frozen quote too. */
  readonly maxCapToPool: number;
  /**
   * A coin whose cap divided by its unique buyers exceeds this is a dev-pump: concentrated buying
   * that runs the price without organic distribution. Zero disables the check.
   */
  readonly maxCapPerBuyer: number;
  /** On readings, a trade record starting this soon after launch counts every buyer (`thin_buyers`). Absent or zero: off. */
  readonly thinRecordFromLaunchMs?: number;
}

/** A candidate's trading over its life so far (internal.coin_trade_minute and _state). */
export interface TradeFacts {
  readonly uniqueBuyers: number;
  /** Bought minus sold, in the chain's own currency. */
  readonly netBuy: number;
  readonly capUsd: number | null;
  /** The newest cap and the peak, in the chain's own currency: the rug test is a ratio of the two. */
  readonly cap: number | null;
  readonly peakCap: number | null;
  readonly creatorSold: boolean;
}

/** A candidate's market readings (public.market_reading): the newest cap and the highest so far. */
export interface MarketFacts {
  readonly capUsd: number;
  readonly peakCapUsd: number;
  /** The newest reading's pool; absent or null when it gave none (a coin on its curve): unknown. */
  readonly liquidityUsd?: number | null;
  /**
   * The newest reading gave no pool and counted no buy and no sell in its last hour: the source is
   * repeating an old price, not quoting a trade. Absent or false: not known to be frozen.
   */
  readonly priceFrozen?: boolean;
}

export interface Contender {
  readonly address: string;
  readonly launchedAtMs: number | null;
  /** The second path's coins are judged from when they became the post's candidate, not their launch. */
  readonly existingSinceMs?: number | null;
  readonly evidence: readonly MatchEvidence[];
  /** Its trading: facts; `quiet` (watched, no trade yet: a measured nothing); null (unknown). */
  readonly trades: TradeFacts | 'quiet' | null;
  readonly market: MarketFacts | null;
  /** Our trade record whatever the basis: its buyers so far and its first trade. Absent or null: none. */
  readonly record?: { readonly uniqueBuyers: number; readonly firstTradeMs: number | null } | null;
}

export type Basis = 'trades' | 'market_readings';
export type OutReason = 'creator_sold' | 'fell_from_peak' | 'after_older_coin' | 'behind_stated' | 'price_frozen' | 'thin_buyers';

/** How one candidate stood at this judgement. Kept with the pick; never shown. */
export interface Standing {
  readonly address: string;
  readonly evidence: readonly MatchEvidence[];
  readonly visible: boolean;
  readonly measured: boolean;
  /** Net buying on trades; the cap's climb over the opening cap on readings. */
  readonly strength: number | null;
  readonly uniqueBuyers: number | null;
  readonly capUsd: number | null;
  readonly out: OutReason | null;
  readonly clears: boolean;
}

export type WaitingReason = 'too_early' | 'under_bars' | 'no_clear_lead' | 'rival_unmeasured' | 'all_out';

export type OneCoinOutcome =
  | {
      readonly kind: 'picked';
      readonly address: string;
      readonly sinceMs: number;
      readonly confirmed: boolean;
      readonly handedOverFrom: string | null;
      /** The hand-over was the crash switch (the held coin crashed under a rival made for the post): pushed like a runner's. */
      readonly crash?: true;
      /** The held coin has been under `rugShareOfPeak` of its peak since then, and is kept on grace; null: it is not under. */
      readonly underShareSinceMs: number | null;
      readonly basis: Basis;
      readonly standings: readonly Standing[];
    }
  | { readonly kind: 'waiting'; readonly reason: WaitingReason; readonly droppedHolder: string | null; readonly basis: Basis; readonly standings: readonly Standing[] }
  | { readonly kind: 'none' };

/** The coin held before this judgement, and since when. */
export interface Holder {
  readonly address: string;
  readonly sinceMs: number;
  /** Since when it has been under the share while held (the last judgement's `underShareSinceMs`); absent or null: it was not. */
  readonly underShareSinceMs?: number | null;
}

const visibleFrom = (c: Contender, bars: OneCoinBars): number | null =>
  c.existingSinceMs !== undefined && c.existingSinceMs !== null ? c.existingSinceMs : c.launchedAtMs === null ? null : c.launchedAtMs + bars.judgeFromMs;

function standingOf(c: Contender, basis: Basis, nowMs: number, bars: OneCoinBars): Standing {
  const from = visibleFrom(c, bars);
  const visible = from !== null && nowMs >= from;
  if (basis === 'trades') {
    const t = c.trades;
    if (t === null) return { address: c.address, evidence: c.evidence, visible, measured: false, strength: null, uniqueBuyers: null, capUsd: c.market?.capUsd ?? null, out: null, clears: false };
    const f: TradeFacts = t === 'quiet' ? { uniqueBuyers: 0, netBuy: 0, capUsd: null, cap: null, peakCap: null, creatorSold: false } : t;
    const under = (share: number): boolean => f.cap !== null && f.peakCap !== null && f.peakCap > 0 && f.cap < share * f.peakCap;
    /* ★ A creator's sale counts only with the coin down under `creatorDumpShareOfPeak` of its peak: profit-taking on a runner is not a rug. */
    const out: OutReason | null = f.creatorSold && under(bars.creatorDumpShareOfPeak) ? 'creator_sold' : under(bars.rugShareOfPeak) ? 'fell_from_peak' : null;
    const capUsd = f.capUsd ?? c.market?.capUsd ?? null;
    /* A high cap-per-buyer ratio means concentrated dev-pump buying, not organic distribution. */
    const capPerBuyerOk = bars.maxCapPerBuyer === 0 || f.uniqueBuyers === 0 || (capUsd !== null && capUsd / f.uniqueBuyers <= bars.maxCapPerBuyer);
    const clears = out === null && capUsd !== null && capUsd >= bars.minCapUsd && f.uniqueBuyers >= bars.minUniqueBuyers && f.netBuy > 0 && capPerBuyerOk;
    return { address: c.address, evidence: c.evidence, visible, measured: true, strength: f.netBuy, uniqueBuyers: f.uniqueBuyers, capUsd, out, clears };
  }
  const m = c.market;
  if (m === null) return { address: c.address, evidence: c.evidence, visible, measured: false, strength: null, uniqueBuyers: null, capUsd: null, out: null, clears: false };
  /* ★ An older coin whose quote is frozen is out on readings (see the header): its cap is not a price. */
  if (isOlder(c) && m.priceFrozen === true) return { address: c.address, evidence: c.evidence, visible, measured: true, strength: 0, uniqueBuyers: null, capUsd: m.capUsd, out: 'price_frozen', clears: false };
  if (thinBuyers(c, m.capUsd, bars)) return { address: c.address, evidence: c.evidence, visible, measured: true, strength: 0, uniqueBuyers: c.record?.uniqueBuyers ?? null, capUsd: m.capUsd, out: 'thin_buyers', clears: false };
  const out: OutReason | null = m.peakCapUsd > 0 && m.capUsd < bars.rugShareOfPeak * m.peakCapUsd ? 'fell_from_peak' : null;
  const noPool = m.liquidityUsd !== undefined && m.liquidityUsd !== null && (m.liquidityUsd < bars.minLiquidityUsd || m.capUsd > bars.maxCapToPool * m.liquidityUsd);
  return { address: c.address, evidence: c.evidence, visible, measured: true, strength: noPool ? 0 : Math.max(0, m.capUsd - bars.openingCapUsd), uniqueBuyers: null, capUsd: m.capUsd, out, clears: !noPool && out === null && m.capUsd >= bars.minCapUsd };
}

/** Our record covers the coin from its launch, and its few buyers cannot carry its cap (see the header). */
function thinBuyers(c: Contender, capUsd: number, bars: OneCoinBars): boolean {
  const from = bars.thinRecordFromLaunchMs ?? 0;
  const r = c.record;
  if (from <= 0 || r === undefined || r === null || r.firstTradeMs === null || c.launchedAtMs === null || isOlder(c)) return false;
  if (r.firstTradeMs - c.launchedAtMs > from || r.uniqueBuyers >= bars.minUniqueBuyers) return false;
  return bars.maxCapPerBuyer > 0 && capUsd > bars.maxCapPerBuyer * Math.max(1, r.uniqueBuyers);
}

/** A coin the second path found already trading when the post came. */
const isOlder = (c: Contender): boolean => c.existingSinceMs !== undefined && c.existingSinceMs !== null;
/** A coin carrying the post's whole stated name (stated-name.ts). */
const isStated = (c: Contender): boolean => c.evidence.includes('name_stated');
/** Ties that are the creators making the post's own coin, not a shared name: a link, the picture, the whole stated name, or the missed-runner net's origin (missed-runner.ts). */
const madeForPost = (c: Contender): boolean => c.evidence.includes('link') || c.evidence.includes('picture') || isStated(c) || c.evidence.includes('missed_runner');

/**
 * Out, when an older coin of the post's name stands: each later name-only coin that does not beat
 * the leading older coin by `handOverRatio`, measured on this basis. The older coins themselves are
 * judged as usual.
 */
function behindOlder(contenders: readonly Contender[], standings: readonly Standing[], floor: number, bars: OneCoinBars): readonly Standing[] {
  const older = new Set(contenders.filter(isOlder).map((c) => c.address));
  const standing = standings.filter((s) => older.has(s.address) && s.visible && s.out === null);
  if (standing.length === 0) return standings;
  const lead = standing.filter((s) => s.measured).sort((a, b) => (b.strength ?? 0) - (a.strength ?? 0))[0];
  const later = new Set(contenders.filter((c) => !isOlder(c) && !madeForPost(c)).map((c) => c.address));
  return standings.map((s) => {
    if (!later.has(s.address) || s.out !== null) return s;
    const beats = lead !== undefined && s.clears && (s.strength ?? 0) >= bars.handOverRatio * Math.max(lead.strength ?? 0, floor);
    return beats ? s : { ...s, out: 'after_older_coin', clears: false };
  });
}

/**
 * ★ THE STATED NAME WINS — ON EQUAL TRADING, NOT AGAINST IT. When a coin carrying the post's whole
 * stated name and ticker stands (visible, not out, clearing the bars), every coin that only shares a
 * name — not stated, not the creators' link or picture — and trades no more than it is out
 * (`behind_stated`). A held look-alike goes out with them, so the pick re-opens and the stated coin
 * is judged against the coins still standing on the plain rule: the holder's three-times shield is
 * gone, its lead is not. 23 Oct: dozens of "You Missed Coin" $BITCHES copies launched within seconds
 * of the post that stated the name, one reached $16k; the look-alike held, "You Missed Bitches"
 * $YMB, ran to $2.4M. Putting every look-alike out would have handed the pick to the $16k copy.
 * The real $BITCHES, launched 71 minutes later, takes it once it trades more than $YMB. While no
 * stated coin clears the bars, nothing changes.
 */
function behindStated(contenders: readonly Contender[], standings: readonly Standing[]): readonly Standing[] {
  const stated = new Set(contenders.filter(isStated).map((c) => c.address));
  const best = standings.filter((s) => stated.has(s.address) && s.visible && s.out === null && s.clears).sort((a, b) => (b.strength ?? 0) - (a.strength ?? 0))[0];
  if (best === undefined) return standings;
  const lookAlike = new Set(contenders.filter((c) => !isStated(c) && !madeForPost(c)).map((c) => c.address));
  return standings.map((s) => (lookAlike.has(s.address) && s.out === null && (s.strength ?? 0) <= (best.strength ?? 0) ? { ...s, out: 'behind_stated', clears: false } : s));
}

/**
 * The post's (or narrative's) one coin now. `tradesRunning`: the trade feed wrote lately and these
 * candidates are watched; false falls back to the readings rule, said in `basis`.
 */
export function pickOneCoin(contenders: readonly Contender[], holder: Holder | null, nowMs: number, tradesRunning: boolean, bars: OneCoinBars): OneCoinOutcome {
  if (contenders.length === 0) return { kind: 'none' };
  const basis: Basis = tradesRunning ? 'trades' : 'market_readings';
  /* On readings the rival floor is one dollar of climb, as the replay's; on trades it is zero net buying. */
  const floor = basis === 'trades' ? 0 : 1;
  const standings = behindStated(contenders, behindOlder(contenders, contenders.map((c) => standingOf(c, basis, nowMs, bars)), floor, bars));
  const live = standings.filter((s) => s.visible && s.out === null);
  /* On readings an unread coin is not judged yet (the replay's rule); on trades it holds every pick back. */
  const judged = basis === 'trades' ? live : live.filter((s) => s.measured);
  const strength = (s: Standing): number => s.strength ?? 0;
  const ranked = judged.filter((s) => s.measured).sort((a, b) => strength(b) - strength(a) || a.address.localeCompare(b.address));
  const unmeasured = judged.some((s) => !s.measured);
  const contender = (a: string) => contenders.find((c) => c.address === a);
  const picked = (address: string, sinceMs: number, from: string | null, underShareSinceMs: number | null = null): OneCoinOutcome => {
    const c = contender(address);
    const existing = c?.existingSinceMs ?? null;
    const confirmAt = existing !== null ? existing + bars.confirmByMs - bars.judgeFromMs : (c?.launchedAtMs ?? sinceMs) + bars.confirmByMs;
    return { kind: 'picked', address, sinceMs, confirmed: nowMs >= confirmAt, handedOverFrom: from, underShareSinceMs, basis, standings };
  };

  /* ★ A coin the trades already put out stays out on the readings fallback (2026-10-26, $DOUPI): a
     curve's reading can stand still for an hour after the curve is emptied, and $41,293 on readings
     picked again — fresh, as the leader — a coin the trades read at $1,985. Only the coins the
     trades could not read are judged on readings; the ones they ruled out are not judged at all.
     ★ BEFORE THE HELD COIN, NOT AFTER IT (policy.v208, 29 Oct). Judged after, a held coin measured on
     trades met only the measured rivals: an unmeasured one has no net buying to lead it by, so the
     held coin was never handed over, however far the unmeasured one ran. Replayed over 22-29 Oct on
     186 posts whose launchpad coin passed $25k, 19 runners sat behind a held coin this way; judged
     first, the post is weighed on readings, held coin included, and the pick moves at the hand-over
     bar. A held coin the trades put out is dropped here, as it always was on this path. */
  if (basis === 'trades' && unmeasured) {
    const outOnTrades = new Set(standings.filter((s) => s.measured && s.out !== null).map((s) => s.address));
    return pickOneCoin(contenders.filter((c) => !outOnTrades.has(c.address)), holder !== null && outOnTrades.has(holder.address) ? null : holder, nowMs, false, bars);
  }
  const held = holder === null ? null : standings.find((s) => s.address === holder.address) ?? null;
  /* A held coin under the share stays on grace: not under the floor, not under for `rugGraceMs`. */
  const under = held?.out === 'fell_from_peak' ? holder?.underShareSinceMs ?? nowMs : null;
  const keptByCap = held !== null && held.capUsd !== null && held.capUsd >= bars.rugKeepAboveUsd;
  const onGrace = held !== null && under !== null && !(held.capUsd !== null && held.capUsd < bars.rugFloorUsd) && (nowMs - under < bars.rugGraceMs || keptByCap);
  if (holder !== null && held !== null && (held.out === null || onGrace)) {
    /* ★ THE CRASH SWITCH. Under the share, a rival the creators made for the post that is now worth
       `crashCapRatio` times the held coin takes it on caps alone: a crash says nothing about net
       buying, which a pump and its dump leave flat on both coins. */
    if (onGrace && held.capUsd !== null) {
      const heldCap = held.capUsd;
      const crashTo = standings
        .filter((s) => s.address !== holder.address && s.visible && s.out === null && s.capUsd !== null && s.capUsd >= bars.minCapUsd && s.capUsd >= bars.crashCapRatio * heldCap)
        .filter((s) => { const c = contender(s.address); return c !== undefined && madeForPost(c); })
        .sort((a, b) => (b.capUsd ?? 0) - (a.capUsd ?? 0))[0];
      if (crashTo !== undefined) {
        const o = picked(crashTo.address, nowMs, holder.address);
        return o.kind === 'picked' ? { ...o, crash: true } : o;
      }
    }
    const challenger = ranked.find((s) => s.address !== holder.address);
    const holdStrength = Math.max(held.strength ?? 0, floor);
    /* On grace a rival takes it on the bar of a fresh pick against it; standing, only at the hand-over bar. */
    const ratio = onGrace ? bars.leadRatio : bars.switchRatio;
    if (challenger !== undefined && challenger.clears && strength(challenger) >= ratio * holdStrength) return picked(challenger.address, nowMs, holder.address);
    return picked(holder.address, holder.sinceMs, null, onGrace ? under : null);
  }
  const dropped = holder === null ? null : holder.address;
  const wait = (reason: WaitingReason): OneCoinOutcome => ({ kind: 'waiting', reason, droppedHolder: dropped, basis, standings });
  if (standings.every((s) => !s.visible)) return wait('too_early');
  if (live.length === 0) return wait('all_out');
  const top = ranked[0];
  if (top === undefined) return wait('too_early');
  if (!top.clears) return wait('under_bars');
  const rival = Math.max(floor, ...ranked.slice(1).map(strength));
  if (strength(top) < bars.leadRatio * rival) return wait('no_clear_lead');
  return picked(top.address, nowMs, dropped);
}

/**
 * The rule's bars from the policy, with a refit's numbers over them when one was applied
 * (internal.one_coin_fit, 0113). Every bar not in the refit stays the policy's.
 */
export function oneCoinBars(
  p: { readonly judgeFromMs: number; readonly confirmByMs: number; readonly minCapUsd: number; readonly leadRatio: number; readonly minUniqueBuyers: number; readonly handOverRatio: number; readonly switchRatio: number; readonly rugShareOfPeak: number; readonly rugFloorUsd: number; readonly rugGraceMs: number; readonly rugKeepAboveUsd: number; readonly creatorDumpShareOfPeak: number; readonly crashCapRatio: number; readonly openingCapUsd: number; readonly minLiquidityUsd: number; readonly maxCapToPool: number; readonly maxCapPerBuyer: number; readonly thinBuyers?: { readonly on: boolean; readonly recordFromLaunchMs: number } },
  fit: Partial<Pick<OneCoinBars, 'minCapUsd' | 'leadRatio' | 'handOverRatio' | 'minUniqueBuyers'>> | null = null,
): OneCoinBars {
  return {
    judgeFromMs: p.judgeFromMs,
    confirmByMs: p.confirmByMs,
    minCapUsd: fit?.minCapUsd ?? p.minCapUsd,
    leadRatio: fit?.leadRatio ?? p.leadRatio,
    minUniqueBuyers: fit?.minUniqueBuyers ?? p.minUniqueBuyers,
    handOverRatio: fit?.handOverRatio ?? p.handOverRatio,
    /* Never from a refit: the owner set it (policy.v238). */
    switchRatio: p.switchRatio,
    rugShareOfPeak: p.rugShareOfPeak,
    rugFloorUsd: p.rugFloorUsd,
    rugGraceMs: p.rugGraceMs,
    rugKeepAboveUsd: p.rugKeepAboveUsd,
    creatorDumpShareOfPeak: p.creatorDumpShareOfPeak,
    crashCapRatio: p.crashCapRatio,
    openingCapUsd: p.openingCapUsd,
    minLiquidityUsd: p.minLiquidityUsd,
    maxCapToPool: p.maxCapToPool,
    maxCapPerBuyer: p.maxCapPerBuyer,
    thinRecordFromLaunchMs: p.thinBuyers?.on === true ? p.thinBuyers.recordFromLaunchMs : 0,
  };
}
