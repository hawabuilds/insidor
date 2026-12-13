/**
 * ONE POST, ONE COIN, IN THE RUNNER: every few seconds, new launches matched to the posts of the
 * last hours, their trades watched, and every open post's and narrative's single coin judged again
 * (core match/one-coin.ts), written to internal.post_coin_pick and narrative_coin_pick (0113).
 *
 * ★ WHY THE RUNNER AND NOT THE PROJECTOR. The decision has to be made within seconds of a launch and
 * re-made on every trade update; the projector runs a frame a minute inside one transaction and may
 * not call anything, while the matcher may pay to embed a picture and must register coins with the
 * trade feed (internal.coin_watch, 0112) the moment they become candidates — the runner's own job
 * shape, on its own supervised loop (loops/one-coin.ts) so a slow pass here never holds up discovery
 * or the judge. The projector only READS the pick, and only in `live` mode.
 *
 * One pass:
 *   match    launches since the pass before this one began and `rematchMs` before that (`launchesSinceMs`:
 *            metadata and picture hashes arrive seconds to minutes after a launch, so each is looked
 *            at again until then, however long a pass takes) against the coinable
 *            posts of the last `postWindowMs`: link, exact judge/namer name, picture hash, and the
 *            picture's embedding where both are embedded. A name or link hit whose picture is not
 *            embedded is embedded now (the existing paid path, work/coin-match.ts), at most
 *            `perPass.embeds`, and compared on a later pass. Candidates written, coins watched
 *            until launch + `watchMs`. A post a launch LINKS — itself, or through the quote or
 *            re-share the coin links — is read by id whatever its age (core: a link is not bound
 *            by the window).
 *            The coin-first route's coins (Policy.rising.coinFirst) are matched again for the whole
 *            watch: their post is judged only once the coin runs, after the rematch window. And
 *            each is tied to the original the route walked to from the post it links (0118).
 *   existing a post new to this process whose coin already exists (it was launched more than
 *            `launchLeadMs` before the post): the biggest coin of its exact name with a recent
 *            reading over the bar (core `biggestOfName`), and beside it the most traded coins
 *            launched within `existing.lookbackMs` before the post that its names or its own words
 *            tie, with no reading bar (core `priorCoins`) — each a candidate judged from now.
 *   decide   every post with a candidate found or launched within `watchMs`, and every open
 *            narrative one of them belongs to (over all its posts' candidates): the rule on the
 *            trade feed's minutes when it is running, else on market readings — the pick's
 *            evidence says which, with the reason "no trade data" — written with every change of
 *            coin recorded (coin_pick_change). A post whose pick the runner hand-over wrote is
 *            left to that rule.
 *   early    on the same pass, before the posts' picks are written: a coin made for the post, under
 *            $20K and rising five times every rival of its launch wave, takes the pick and the owner
 *            is told (work/early-pick.ts, Policy.oneCoin.early); held against this rule's "waiting".
 *   hand over every Policy.runnerLink.handover.everyMs, each held post pick against the later coins
 *            made for the post that run now (work/runner-handover.ts): a pick held on a dead first
 *            coin goes to the runner.
 *
 * ★ THE STATED NAME (Policy.runnerLink.stated, core match/stated-name.ts). A launch carrying a post's
 * whole stated name and ticker ties it up to two days after the post, and a post new to this process
 * is also matched against the coins launched since it was posted that carry its stated name — the
 * launch path met those before the post was ours. Once such a coin clears the bars, every look-alike
 * is out of the pick (core `behindStated`). Except on a post the owner made a coin call on: there
 * the stated tie is dropped before judging, so his word is never re-opened by it.
 *
 * ★ A CAP NOBODY BOUGHT IS NO PICK ON ANY PATH (Policy.oneCoin.unbought, core match/unbought.ts; the
 * owner, 2026-11-22, $mog: "theres only 4 holders"). The rule below is judged in five places — the open
 * posts, the narratives, the sweeps, the early pick and the hand-over — and $mog was held back by the
 * first for its whole hour (2 buyers on the trade feed) and then picked by the waiting sweep, which
 * reads prices alone. So the test is not one more bar of the rule but part of the screen every written
 * pick already passes (`screenBundles`, `gateWrite`): where the coin's largest accounts are read for a
 * bundle, the same read says whether anyone holds it, and its curve whether money ever moved its
 * price. Such a coin is out of every judgement for a while and then read again, never marked for good.
 *
 * ★ SHADOW AND LIVE WRITE THE SAME. Policy.oneCoin.mode only decides whether the cards and pushes
 * read the pick (services/project, services/notify); here it is recorded on each change so the
 * shadow report can tell shadow picks from live ones.
 *
 * What breaks if changed carelessly: the holder. Each judgement starts from the coin stored for the
 * subject; judging without it would hand a coin over on any rival's lead instead of three times its
 * own, and the card would flip between coins every pass. The holder's `underShareSinceMs` rides in
 * the pick's evidence: dropped, every pass would start the rug grace afresh and a held coin that
 * crashed would never be let go.
 */

import type { Millis } from '@insidor/contracts';
import { DEFAULT_POLICY, type Policy } from '@insidor/contracts/policy.ts';
import { biggestOfName, bundledHolders, followsNarrative, oneNarrativeCoin, type NarrativeMember, dripRun, holdersOf, neverRose, thinlyHeld, topHeavy, volumeBot, washRun, launchMatches, oneCoinBars, pickOneCoin, priorCoins, racingCoins, statedInText, statesName, type Contender, type CurveStand, type OneCoinHolder as Holder, type LaunchMatch, type MarketFacts, type MatchEvidence, type OneCoinBars, type OneCoinOutcome } from '@insidor/core';
import type { CandidateRow, CandleCap, ExistingCoinRow, PgOneCoinRepo, PickWrite, RecentLaunch, RecentPost, StoredPick, TradeRollup } from '@insidor/store';

import { errorText, type Logger } from '../log.ts';
import { HASH_VERSION } from './picture-hash.ts';
import { decideEarly, EARLY_PICK, holdEarly, tellEarly, type EarlyDecision, type EarlyPickDeps, type EarlyRecord } from './early-pick.ts';
import { heldByRunner, RUNNER_HANDOVER, runnerHandoverPass, type Handover, type RunnerHandoverDeps } from './runner-handover.ts';
import { newPvpRaceState, PVP_PASSED, pvpRacePass, type PvpRaceDeps, type PvpRaceState } from './pvp-race.ts';
import { APP_NARRATIVE, APP_SCREENSHOT, appNarrativeCoins, appScreenshotPass, newAppScreenshotState, type AppCoin, type AppScreenshotDeps, type AppScreenshotState } from './app-screenshot.ts';
import { isOwnerCoin, ownerCoinFor, ownerCoinOf, ownerRow, withOwnerCoin } from './owner-name-coin.ts';

/** The recent posts are read again this often, not every pass: a launch is rematched for minutes, so a post judged since is still met. */
const POSTS_REFRESH_MS = 30_000;
/** The recent posts read at most: six hours of coinable posts was about 650 on 19 Oct. */
const POSTS_READ = 5_000;
/** How many coins of a name the second path reads before core picks the biggest. */
const NAMED_COINS_READ = 50;
/**
 * How many coins of the lookback a post reads before core keeps the tied ones: a post's words are
 * looked up as tickers, and a common word is the ticker of dozens of coins in two days.
 */
const PRIOR_COINS_READ = 500;
/**
 * How many new posts' lookback and stated-name coins are read in one statement (store
 * `coinsLaunchedBetween`): a coin several of them name, and a word most of them carry (HTTPS, CO, THE
 * looked up as tickers), is read once. Measured 9 Dec on the live window, cold: ten posts' lookback
 * ran 6-14 s against about 10 s one post at a time, and fifty posts touched 44% fewer pages; ten
 * posts' all-time names ran 8-83 s (the statement limit is 60 s), so those stay one post a statement.
 */
const EXISTING_BATCH = 10;
/** A post's words looked up as tickers, at most: a long post's tail adds lookups, not subjects. */
const WORDS_READ = 64;

/** A post's distinct words of two letters or more, as the ticker lookup reads them. */
const wordsOf = (text: string | null): string[] =>
  text === null ? [] : [...new Set(text.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2))].slice(0, WORDS_READ);

export interface OneCoinDeps {
  readonly repo: Pick<PgOneCoinRepo, 'recentLaunches' | 'recentPosts' | 'postsByIds' | 'similarities' | 'unembedded' | 'upsertCandidates' | 'watch' | 'openCandidates' | 'candidatesOf' | 'narrativesOf' | 'tradeFeedAt' | 'watched' | 'tradeFacts' | 'marketFacts' | 'coinsNamed' | 'coinsLaunchedBetween' | 'picks' | 'writePicks' | 'appliedFit'> & Partial<Pick<PgOneCoinRepo, 'narrativePosts' | 'heldPostPicks' | 'waitingPostPicks' | 'lastHours' | 'launchesLinking' | 'coinFacts' | 'frozenPrices' | 'heldFrozenNarrativePicks' | 'heldOffLaunchpadPicks' | 'heldPicksOn' | 'heldPickCoins' | 'botMinutes' | 'launchTimes' | 'markScams' | 'scamCoins' | 'measuringNow' | 'freshLinkedPosts' | 'freshJudgedPosts'>>;
  /**
   * The coin-first route's launches (store `coinFirstLaunches`): coins tying a post the route recorded,
   * looked at for the whole watch rather than `rematchMs`, since such a post is judged only once its
   * coin runs. Absent: none, as before 2026-10-20.
   */
  readonly coinFirstLaunches?: (sinceMs: number, limit: number, hashVersion: string) => Promise<readonly RecentLaunch[]>;
  /**
   * The posts of these ids the owner made a coin call on ("Right coin", "Wrong coin", "No coin"):
   * their stated-name tie is never used, so the call stands. Absent: none.
   */
  readonly ownerCalled?: (itemIds: readonly string[]) => Promise<ReadonlySet<string>>;
  /**
   * The runner hand-over's own reads (work/runner-handover.ts, Policy.runnerLink.handover): the held
   * post picks and the coins' last hours. Absent: no hand-over step, as before policy.v160.
   */
  readonly handover?: Pick<RunnerHandoverDeps, 'heldPostPicks' | 'lastHours'>;
  /**
   * The PvP race after a push (work/pvp-race.ts, Policy.runnerLink.pvpRace): its own reads and record. Absent: no
   * race is read, nothing is written.
   */
  readonly pvpRace?: PvpRaceDeps;
  /**
   * An app's own screenshots (work/app-screenshot.ts, Policy.runnerLink.appScreenshot): the pictures near its
   * references, their record (0226) and the fetch. Absent: no post takes an app's coin by its screenshot.
   */
  readonly appScreenshot?: AppScreenshotDeps;
  /**
   * The early pick's reads and its push (work/early-pick.ts, Policy.oneCoin.early). Absent: no early
   * pick is made, as before policy.v163 — an early pick already held is still kept by its discipline.
   */
  readonly early?: EarlyPickDeps;
  /**
   * Of these post-and-coin pairs, the ones the judge said are about different subjects (store 0151,
   * work/coin-post-check.ts), as `item|address`. Only a name-only candidate is dropped on it. Absent: none.
   */
  readonly refused?: (pairs: readonly { readonly itemId: string; readonly address: string }[]) => Promise<ReadonlySet<string>>;
  /**
   * Our own candles' caps for these launchpad coins (store `PgCandleCapRepo`, Policy.oneCoin.candles):
   * read once every `readEveryMs`, and laid over the readings the rule judges on. Absent: readings alone.
   */
  readonly candleCaps?: (addresses: readonly string[], sinceMs: number) => Promise<ReadonlyMap<string, CandleCap>>;
  /**
   * A coin's twenty largest holders in whole tokens (the venue adapter's `topHolders`), for the bundle
   * screen (Policy.oneCoin.bundle). Absent: no coin is read and none is held back, as before policy.v233.
   */
  readonly holders?: (mint: string) => Promise<readonly string[]>;
  /**
   * Where a coin's curve opened and how far paid-in money has moved its price (the venue adapter's
   * `curveStanding`), for the unbought screen (Policy.oneCoin.unbought); null when the coin has no curve to
   * ask. Asked only for a coin whose supply is still in a few hands. Absent: only the holders half runs.
   */
  readonly curve?: (mint: string) => Promise<CurveStand | null>;
  /** The paid picture path (work/coin-match.ts `embedCoinPictures`); absent: pictures are compared by hash only. */
  readonly embed?: (coins: readonly { readonly assetKey: string; readonly uri: string }[]) => Promise<number>;
  readonly policy: Policy;
  readonly log: Logger;
  readonly now: () => Millis;
}

/** What one process remembers between passes: the recent posts and which it has given the second path. */
export interface OneCoinState {
  postsReadAt: number;
  posts: readonly RecentPost[];
  existingDone: Set<string>;
  watchMissingSaid: boolean;
  /** When the runner hand-over step last ran: it runs every Policy.runnerLink.handover.everyMs, not every pass. */
  handoverAt: number;
  /** The PvP race's kept pushes and minutes (work/pvp-race.ts). Lost on restart, and read again from each push. */
  readonly pvpRace: PvpRaceState;
  readonly appScreenshot: AppScreenshotState;
  /** When every post of the window last met the coins linking it (`LINK_RECHECK_MS`). */
  linkingAt: number;
  /** When the last pass that wrote its launches' candidates began (`launchesSinceMs`); 0 before this process's first. */
  matchedAt: number;
  /** Our candles' caps, and when they were read (Policy.oneCoin.candles.readEveryMs). */
  candleCaps: { readonly atMs: number; readonly caps: ReadonlyMap<string, CandleCap> } | null;
  /** Each coin's holder read (Policy.oneCoin.bundle): bundled, or clean as of `atMs`. Lost on restart, and read again. */
  readonly bundles: Map<string, { readonly bundled: boolean; readonly atMs: number }>;
  /** Coins whose minute trades showed a volume bot (Policy.oneCoin.volumeBot): treated as a bundle, for good. Lost on restart, and read again. */
  readonly volumeBots: Set<string>;
  /**
   * Coins the chain says nobody bought (Policy.oneCoin.unbought): out of every judgement until `untilMs`,
   * then read again; `times` is how often in a row, and doubles the wait. Lost on restart, and read again.
   */
  readonly unbought: Map<string, { readonly reason: UnboughtReason; readonly untilMs: number; readonly times: number }>;
  /** Coins whose curve was asked and can never read as made to open high: the usual curve, a complete one, or none. Never asked again. */
  readonly plainCurves: Set<string>;
  /** Coins marked a scam in the store (0178 internal.scam_coin): the owner's word and earlier runs' screens. Read once a start. */
  readonly scams: Set<string>;
  scamsReadAt: number;
  /** When each coin's minutes were last judged: a coin is read again at most once a minute, as often as a minute closes. */
  readonly volumeCheckedAt: Map<string, number>;
  /** The coins held by any pick of the last two days, and when they were listed (`bundleSweep`). */
  heldCoins: readonly string[];
  bundleHeldAt: number;
  /**
   * The posts the link fast lane picked, and when (`linkFastPass`). The full pass judged them from picks it read before
   * that write, so a write of its own for such a post, from a pass that began before the fast pick, is dropped: the next
   * full pass judges it with the fast pick as its holder. Kept for the watch, then forgotten.
   */
  readonly fastPicked: Map<string, number>;
}

export const newOneCoinState = (): OneCoinState => ({ postsReadAt: 0, posts: [], existingDone: new Set(), watchMissingSaid: false, handoverAt: 0, pvpRace: newPvpRaceState(), appScreenshot: newAppScreenshotState(), linkingAt: 0, matchedAt: 0, candleCaps: null, bundles: new Map(), volumeBots: new Set(), unbought: new Map(), plainCurves: new Set(), scams: new Set(), scamsReadAt: 0, volumeCheckedAt: new Map(), heldCoins: [], bundleHeldAt: 0, fastPicked: new Map() });

/**
 * How often every post of the window meets the coins linking it (a post new to the pass meets them at
 * once). Five minutes: a coin we start charting is a candidate within that, and the read returns the
 * same few coins each time, about 20 over six hours of posts.
 */
const LINK_RECHECK_MS = 5 * 60_000;

/**
 * ★ HOW FAR BACK A PASS READS LAUNCHES: TO THE PASS BEFORE IT, AND `rematchMs` MORE (Policy.oneCoin
 * .rematchGapMaxMs, policy.v292). `rematchMs` alone was written for a pass every few seconds; a pass
 * takes minutes, so a launch that arrived in the gap between two passes, more than `rematchMs` before
 * the second began, was never matched at all ($Jesus, 4 Dec: arrived 00:33:27, passes at 00:31:57 and
 * 00:37:11). Reaching back over the gap, every launch is met by a pass that began at least `rematchMs`
 * after it arrived, when its metadata is in. A process's first pass (`matchedAtMs` 0) cannot know when
 * the pass before it ran, so it reaches the whole of `rematchGapMaxMs`: a restart is a gap too.
 */
export function launchesSinceMs(nowMs: number, matchedAtMs: number, P: Pick<Policy['oneCoin'], 'rematchMs' | 'rematchGapMaxMs'>): number {
  const gap = matchedAtMs <= 0 ? P.rematchGapMaxMs : Math.min(Math.max(0, nowMs - matchedAtMs), P.rematchGapMaxMs);
  return nowMs - P.rematchMs - gap;
}

/** A launchpad coin's address ends so (services/read trade-card.ts): only its supply is known, and so only its candle is a cap. */
const LAUNCHPAD_SUFFIX = 'pump';
const MINUTE_MS = 60_000;

/**
 * ★ OUR CANDLES OVER THE READINGS (Policy.oneCoin.candles). Each coin with a candle closed at most
 * `freshMs` ago is judged on its close and its highest close, with no pool figure (a launchpad coin's
 * cap is known, not quoted); every other coin keeps its reading.
 */
export function withCandleCaps(market: ReadonlyMap<string, MarketFacts & { readonly readAtMs: number; readonly liquidityUsd: number | null }>, caps: ReadonlyMap<string, CandleCap>, nowMs: number, freshMs: number): ReadonlyMap<string, MarketFacts & { readonly readAtMs: number; readonly liquidityUsd: number | null }> {
  if (caps.size === 0) return market;
  const out = new Map(market);
  for (const [a, k] of caps) {
    const closedAt = k.atMs + MINUTE_MS;
    if (nowMs - closedAt > freshMs || k.capUsd <= 0) continue;
    out.set(a, { capUsd: k.capUsd, peakCapUsd: Math.max(k.peakCapUsd, k.capUsd), readAtMs: Math.min(closedAt, nowMs), liquidityUsd: null });
  }
  return out;
}

export interface OneCoinResult {
  readonly launches: number;
  readonly candidates: number;
  readonly existing: number;
  readonly judged: number;
  readonly changed: number;
  readonly basis: 'trades' | 'market_readings' | null;
  /** The runner hand-overs this pass wrote (empty on a pass the step did not run). */
  readonly handovers: readonly Handover[];
  /** The early picks this pass wrote. */
  readonly early: readonly { readonly itemId: string; readonly address: string; readonly capUsd: number; readonly ageMs: number }[];
}

const evidenceOf = (m: LaunchMatch): Record<string, unknown> => ({ ties: m.evidence, hashDistance: m.hashDistance, similarity: m.similarity, launchedAfterMs: m.launchedAfterMs, ...(m.linkedThrough === null ? {} : { linkedThrough: m.linkedThrough }) });

/** A launch as the matcher reads it: its links as sets, the one-hop originals by the post that reaches them. */
const sideOf = (c: RecentLaunch, similarity: ReadonlyMap<string, number>) => ({
  ...c,
  linksPosts: new Set(c.linksPosts),
  linksThrough: new Map(c.linksThrough.map((t) => [t.itemId, t.via] as const)),
  similarity,
});

/** The ties a stored candidate carries, as core's evidence words. */
function tiesOf(c: CandidateRow): MatchEvidence[] {
  const t = c.evidence['ties'];
  const ties = Array.isArray(t) ? t.filter((x): x is MatchEvidence => typeof x === 'string') : [];
  return c.path === 'existing' && !ties.includes('existing') ? [...ties, 'existing'] : ties;
}

/** Contenders from candidate rows (a narrative's may name a coin twice: the ties are merged, the earliest find kept). */
/**
 * `records`: our trade record whatever the basis (core one-coin.ts `thin_buyers`): on readings `trades` is null, but
 * a coin our record watched from its launch still says how many wallets ever bought it. Absent: `trades`.
 */
export function contendersOf(rows: readonly CandidateRow[], trades: ReadonlyMap<string, TradeRollup> | null, watched: ReadonlySet<string>, market: ReadonlyMap<string, MarketFacts>, records: ReadonlyMap<string, TradeRollup> | null = trades, measuring: ReadonlySet<string> | null = null): Contender[] {
  const by = new Map<string, { rows: CandidateRow[] }>();
  for (const r of rows) by.set(r.address, { rows: [...(by.get(r.address)?.rows ?? []), r] });
  return [...by].map(([address, { rows: rs }]) => {
    const existing = rs.every((r) => r.path === 'existing') ? Math.min(...rs.map((r) => r.foundAtMs)) : null;
    /* ★ AN OLDER COIN'S TRADES COUNT ONLY WHILE THE FEED MEASURES IT (store `measuringNow`; $FIONA, 19 Nov).
       Its record is its launch hour's, and the feed never subscribes it again: summed as today's, a $1.3M
       coin read $2.4K and net selling, and a $55K copy took 21 posts. Not measured now AND contradicted by
       its fresh cap (Policy.oneCoin.staleRecord), it is unmeasured, and the post is judged on readings, as
       for any coin the feed cannot read. A dead copy whose old record still matches its cap keeps it: on
       19 Nov the contradiction test kept 236 of 264 trade-judged posts exactly as they were. A coin
       launched for the post is untouched: its watch is its first hour, exactly as before. */
    const recorded = trades?.get(address) ?? records?.get(address);
    const now = market.get(address)?.capUsd ?? null;
    const contradicted = now !== null && now >= STALE.minCapUsd && now >= STALE.ratio * Math.max(recorded?.capUsd ?? 0, 1);
    const stale = existing !== null && measuring !== null && !measuring.has(address) && contradicted;
    const t = stale ? undefined : trades?.get(address);
    return {
      address,
      launchedAtMs: rs.find((r) => r.launchedAtMs !== null)?.launchedAtMs ?? null,
      existingSinceMs: existing,
      evidence: [...new Set(rs.flatMap(tiesOf))],
      trades: stale ? null : t !== undefined ? t : trades !== null && watched.has(address) ? 'quiet' : null,
      market: market.get(address) ?? null,
      record: recordOf(records?.get(address)),
    };
  });
}

const recordOf = (t: TradeRollup | undefined): { readonly uniqueBuyers: number; readonly firstTradeMs: number | null } | null => (t === undefined ? null : { uniqueBuyers: t.uniqueBuyers, firstTradeMs: t.firstTradeMs ?? null });

/**
 * ★ THE SECOND PATH'S OLDER COINS WHOSE QUOTE IS FROZEN, flagged on their market facts (core
 * match/one-coin.ts `priceFrozen`, the owner, 2026-11-09: $trump read $64k for two days on one trade).
 * Asked only for coins a post holds through the second path, so no other coin's facts change; a repo
 * without `frozenPrices` flags nothing. Run before `withCandleCaps`: a fresh candle of our own is a
 * trade, and its facts replace the flagged reading's.
 */
export async function withFrozenPrices<M extends MarketFacts>(repo: Pick<OneCoinDeps['repo'], 'frozenPrices'>, rows: readonly CandidateRow[], market: ReadonlyMap<string, M>): Promise<ReadonlyMap<string, M>> {
  if (repo.frozenPrices === undefined) return market;
  const older = [...new Set(rows.filter((r) => r.path === 'existing').map((r) => r.address))].filter((a) => market.has(a));
  if (older.length === 0) return market;
  const frozen = await repo.frozenPrices(older);
  if (frozen.size === 0) return market;
  const out = new Map(market);
  for (const a of frozen) {
    const m = out.get(a);
    if (m !== undefined) out.set(a, { ...m, priceFrozen: true });
  }
  return out;
}

/** The held coin's own standing in its stored pick names it an older coin (the second path's `existing` tie). */
const heldOlder = (p: StoredPick): boolean => {
  const standings = p.evidence['standings'];
  if (!Array.isArray(standings)) return false;
  const own = standings.find((x: unknown) => typeof x === 'object' && x !== null && (x as Record<string, unknown>)['address'] === p.address) as Record<string, unknown> | undefined;
  return Array.isArray(own?.['ties']) && (own['ties'] as unknown[]).includes('existing');
};

/**
 * ★ THE NARRATIVE HALF OF THE FROZEN-PRICE SWEEP. A narrative's pick is judged only while one of its
 * posts is inside its hour, so $trump's TRUMP narrative kept the frozen coin after its post's own pick
 * let it go. Every pass, the held narrative picks whose coin's newest reading is frozen (one light
 * query that returns only those) are judged again by the same rule on their members' candidates; a
 * coin made for the post is untouched by the flag, so its narrative keeps it. Returns how many changed.
 */
export async function frozenNarrativeSweep(
  repo: OneCoinDeps['repo'],
  judgedNow: ReadonlySet<string>,
  judge: (rs: readonly CandidateRow[], prev: StoredPick | undefined, facts?: { trades: ReadonlyMap<string, TradeRollup> | null; watched: ReadonlySet<string>; market: ReadonlyMap<string, MarketFacts>; measuring?: ReadonlySet<string> | null }) => OneCoinOutcome,
  now: number,
  P: OneCoinDeps['policy']['oneCoin'],
  /** The pass's SOL price over every open coin (solPriceOf), as the rug sweep takes it. */
  solUsd: number | null = null,
): Promise<number> {
  if (repo.heldFrozenNarrativePicks === undefined) return 0;
  const held = (await repo.heldFrozenNarrativePicks(now - RUG_SWEEP_MS, RUG_SWEEP_LIMIT)).filter((h) => !judgedNow.has(h.pick.subjectId) && h.members.length > 0);
  if (held.length === 0) return 0;
  const rows = await repo.candidatesOf([...new Set(held.flatMap((h) => h.members))]);
  const addresses = [...new Set(rows.map((r) => r.address))];
  const { trades, watched, market: read, measuring } = await factsOf(repo, addresses, now, { marketSinceMs: now - RUG_SWEEP_MS, trades: true, hoursSinceMs: null });
  const market = await withFrozenPrices(repo, rows, read);
  const facts = { trades: trades === null ? null : withDollarCaps(trades, market, solUsd ?? solPriceOf(trades, market)), watched, market, measuring };
  const byItem = new Map<string, CandidateRow[]>();
  for (const r of rows) byItem.set(r.itemId, [...(byItem.get(r.itemId) ?? []), r]);
  const prev = new Map(held.map((h) => [h.pick.subjectId, h.pick] as const));
  const writes = held.flatMap((h) => {
    const rs = h.members.flatMap((m) => byItem.get(m) ?? []);
    return rs.length === 0 ? [] : [pickWrite(h.pick.subjectId, judge(rs, h.pick, facts), h.pick, now, P.mode)];
  });
  return writes.length === 0 ? 0 : repo.writePicks('narrative', writes, prev, P.mode, now);
}

/** How far back the rug sweep looks for held picks, and how many it reads a pass. */
const RUG_SWEEP_MS = 2 * 86_400_000;
const RUG_SWEEP_LIMIT = 200;

/**
 * ★ THE RUG SWEEP (the owner, 2026-10-26, $DOUPI: "now showing the one that rugged at 2k"). A post is
 * judged only while its candidates are inside `oneCoin.watchMs` of being found, so a pick made at
 * minute 18 stood frozen on its coin once the hour passed, whatever the coin did next: $DOUPI (BEc9…)
 * fell from 941 SOL to 20 in a minute and the card kept it. Every pass, the held picks of the last
 * two days that the open posts above did not judge are looked at, and the ones whose coin has
 * crashed on the live trades (under `rugShareOfPeak` of its peak) are judged again by the same rule
 * on all their candidates: the floor drops a rug, the crash switch hands a coin made for the post
 * worth twice it the pick. A held coin that has not crashed is left as it is. Returns how many changed.
 */
export async function rugSweep(
  repo: OneCoinDeps['repo'],
  judgedNow: ReadonlySet<string>,
  judge: (rs: readonly CandidateRow[], prev: StoredPick | undefined, facts?: { trades: ReadonlyMap<string, TradeRollup> | null; watched: ReadonlySet<string>; market: ReadonlyMap<string, MarketFacts>; measuring?: ReadonlySet<string> | null }) => OneCoinOutcome,
  now: number,
  P: OneCoinDeps['policy']['oneCoin'],
  /** The pass's SOL price over every open coin (solPriceOf): a sweep's few coins are too few to set one. */
  solUsd: number | null = null,
): Promise<number> {
  if (repo.heldPostPicks === undefined) return 0;
  const held = (await repo.heldPostPicks(now - RUG_SWEEP_MS, RUG_SWEEP_LIMIT)).filter((p) => !judgedNow.has(p.subjectId) && p.address !== null);
  if (held.length === 0) return 0;
  const heldTrades = await repo.tradeFacts(held.map((p) => p.address as string));
  if (heldTrades === null) return 0;
  const crashedOnTrades = held.filter((p) => {
    const t = heldTrades.get(p.address as string);
    return t !== undefined && t.cap !== null && t.peakCap !== null && t.peakCap > 0 && t.cap < P.rugShareOfPeak * t.peakCap;
  });
  /* ★ And a held older coin whose quote is frozen (`withFrozenPrices`): it never trades, so it never crashes on trades. */
  const olderHeld = held.filter((p) => !crashedOnTrades.includes(p) && heldOlder(p));
  const frozenHeld = repo.frozenPrices === undefined || olderHeld.length === 0 ? new Set<string>() : await repo.frozenPrices(olderHeld.map((p) => p.address as string));
  const crashed = [...crashedOnTrades, ...olderHeld.filter((p) => frozenHeld.has(p.address as string))];
  if (crashed.length === 0) return 0;
  const rows = await repo.candidatesOf(crashed.map((p) => p.subjectId));
  const addresses = [...new Set(rows.map((r) => r.address))];
  const { trades, watched, market: read, measuring } = await factsOf(repo, addresses, now, { marketSinceMs: now - RUG_SWEEP_MS, trades: true, hoursSinceMs: null });
  const market = await withFrozenPrices(repo, rows, read);
  const facts = { trades: trades === null ? null : withDollarCaps(trades, market, solUsd ?? solPriceOf(trades, market)), watched, market, measuring };
  const byItem = new Map<string, CandidateRow[]>();
  for (const r of rows) byItem.set(r.itemId, [...(byItem.get(r.itemId) ?? []), r]);
  const prev = new Map(crashed.map((p) => [p.subjectId, p] as const));
  const writes = crashed.flatMap((p) => {
    const rs = byItem.get(p.subjectId);
    return rs === undefined || rs.length === 0 ? [] : [pickWrite(p.subjectId, judge(rs, p, facts), p, now, P.mode)];
  });
  return writes.length === 0 ? 0 : repo.writePicks('post', writes, prev, P.mode, now);
}

/**
 * ★ THE LAUNCHPAD SWEEP (the owner, 2026-11-09: a coin that did not launch on the launchpad is never
 * matched to a post, put on the Tape or pushed — those coins are the ones whose pool is pulled). The
 * candidate reads drop such a coin (store one-coin.ts `#onLaunchpad`), but a held pick is judged again
 * only inside its hour or by a sweep, and an early pick is held against the rule's "none" — so a pick
 * made before the rule, or on a coin relabelled since, would keep its coin. Every pass, after this
 * pass's writes, the held post and narrative picks of the last two days still on such a coin (one
 * light query each, which returns only those) are judged again on their launchpad candidates: another
 * coin made for the post, or none. Returns how many changed.
 */
export async function offLaunchpadSweep(
  repo: OneCoinDeps['repo'],
  judge: (rs: readonly CandidateRow[], prev: StoredPick | undefined, facts?: { trades: ReadonlyMap<string, TradeRollup> | null; watched: ReadonlySet<string>; market: ReadonlyMap<string, MarketFacts>; measuring?: ReadonlySet<string> | null }) => OneCoinOutcome,
  now: number,
  P: OneCoinDeps['policy']['oneCoin'],
  solUsd: number | null = null,
): Promise<number> {
  if (repo.heldOffLaunchpadPicks === undefined) return 0;
  let changed = 0;
  for (const kind of ['post', 'narrative'] as const) {
    changed += await judgeHeldAgain(repo, kind, await repo.heldOffLaunchpadPicks(kind, now - RUG_SWEEP_MS, RUG_SWEEP_LIMIT), judge, now, P, solUsd);
  }
  return changed;
}

/**
 * Held picks judged again on their candidates as the pass's repo reads them now (without the coin a
 * sweep let go), written as any pick is. Judged even with no candidate left: the rule then answers
 * none, and the coin is let go. Returns how many changed.
 */
async function judgeHeldAgain(
  repo: OneCoinDeps['repo'],
  kind: 'post' | 'narrative',
  held: readonly { readonly pick: StoredPick; readonly members: readonly string[] }[],
  judge: (rs: readonly CandidateRow[], prev: StoredPick | undefined, facts?: { trades: ReadonlyMap<string, TradeRollup> | null; watched: ReadonlySet<string>; market: ReadonlyMap<string, MarketFacts>; measuring?: ReadonlySet<string> | null }) => OneCoinOutcome,
  now: number,
  P: OneCoinDeps['policy']['oneCoin'],
  solUsd: number | null,
): Promise<number> {
  if (held.length === 0) return 0;
  const rows = await repo.candidatesOf([...new Set(held.flatMap((h) => h.members))]);
  const addresses = [...new Set(rows.map((r) => r.address))];
  const { trades, watched, market: read, measuring } = await factsOf(repo, addresses, now, { marketSinceMs: now - RUG_SWEEP_MS, trades: true, hoursSinceMs: null });
  const market = await withFrozenPrices(repo, rows, read);
  const facts = { trades: trades === null ? null : withDollarCaps(trades, market, solUsd ?? solPriceOf(trades, market)), watched, market, measuring };
  const byItem = new Map<string, CandidateRow[]>();
  for (const r of rows) byItem.set(r.itemId, [...(byItem.get(r.itemId) ?? []), r]);
  const prev = new Map(held.map((h) => [h.pick.subjectId, h.pick] as const));
  const writes = held.map((h) => pickWrite(h.pick.subjectId, judge(h.members.flatMap((m) => byItem.get(m) ?? []), h.pick, facts), h.pick, now, P.mode));
  return repo.writePicks(kind, writes, prev, P.mode, now);
}

/** How many coins' curves are remembered as never needing a second asking (`OneCoinState.plainCurves`) before the memory is emptied. */
const PLAIN_CURVES_KEPT = 5_000;

/** How often the bundle sweep re-reads the list of held coins (addresses only). */
const BUNDLE_HELD_EVERY_MS = 5 * 60_000;

/**
 * ★ THE BUNDLE SWEEP (Policy.oneCoin.bundle; the owner, 2026-11-09, $GTA6). A new pick is screened as
 * it is written (`gateWrite`), but a coin held before the screen existed — or before its holders could
 * be read — keeps its pick until read. Every pass, the coins held by any pick of the last two days
 * (listed again every `BUNDLE_HELD_EVERY_MS`) are read while the pass's reads last, and every held
 * post and narrative pick on a coin found bundled is judged again without it. Returns how many changed.
 */
export async function bundleSweep(
  deps: OneCoinDeps,
  repo: OneCoinDeps['repo'],
  state: OneCoinState,
  screen: BundleScreen,
  judge: (rs: readonly CandidateRow[], prev: StoredPick | undefined, facts?: { trades: ReadonlyMap<string, TradeRollup> | null; watched: ReadonlySet<string>; market: ReadonlyMap<string, MarketFacts>; measuring?: ReadonlySet<string> | null }) => OneCoinOutcome,
  now: number,
  P: OneCoinDeps['policy']['oneCoin'],
  solUsd: number | null = null,
): Promise<number> {
  if (!bundling(deps) || repo.heldPickCoins === undefined || repo.heldPicksOn === undefined) return 0;
  if (now - state.bundleHeldAt >= BUNDLE_HELD_EVERY_MS) {
    state.heldCoins = await repo.heldPickCoins(now - RUG_SWEEP_MS);
    state.bundleHeldAt = now;
  }
  await screenBundles(deps, state, screen, state.heldCoins, now);
  /* ★ And a held coin whose curve says its price never rose (Policy.oneCoin.unbought): a held coin is read
     without a cap, so only the curve can speak, and a pick made before the screen existed is let go. */
  const bad = state.heldCoins.filter((a) => readBundled(state, a) || state.unbought.has(a));
  if (bad.length === 0) return 0;
  let changed = 0;
  for (const kind of ['post', 'narrative'] as const) {
    changed += await judgeHeldAgain(repo, kind, await repo.heldPicksOn(kind, bad, now - RUG_SWEEP_MS, RUG_SWEEP_LIMIT), judge, now, P, solUsd);
  }
  return changed;
}

/**
 * A list of coins' watch, market, and optionally trades and last hour: in one statement through the
 * store (`coinFacts`, which sends the list once), or by the separate reads where a repo has none.
 */
async function factsOf(repo: OneCoinDeps['repo'], addresses: readonly string[], now: number, opts: { readonly marketSinceMs: number; readonly trades: boolean; readonly hoursSinceMs: number | null }) {
  /* ★ Which coins the feed measures at this moment (store `measuringNow`): an older coin's trades count only then (`contendersOf`). */
  const measuring = opts.trades && repo.measuringNow !== undefined ? await repo.measuringNow(addresses, now, MEASURING_FRESH_MS) : null;
  if (repo.coinFacts !== undefined) return { ...(await repo.coinFacts(addresses, now, opts)), measuring };
  const [watched, market, trades, hours] = await Promise.all([
    repo.watched(addresses, now),
    repo.marketFacts(addresses, opts.marketSinceMs),
    opts.trades ? repo.tradeFacts(addresses) : Promise.resolve(null),
    opts.hoursSinceMs === null || repo.lastHours === undefined ? Promise.resolve(null) : repo.lastHours(addresses, opts.hoursSinceMs),
  ]);
  return { watched, market, trades, hours, measuring };
}

/** A heartbeat this recent is a coin measured now: the feed's own freshness bar (Policy.oneCoin.tradeFeedFreshMs, two minutes). */
const MEASURING_FRESH_MS = DEFAULT_POLICY.oneCoin.tradeFeedFreshMs;
/** When an older coin's fresh cap says its old trade record is not today's (Policy.oneCoin.staleRecord). */
const STALE = DEFAULT_POLICY.oneCoin.staleRecord;

/** How far back the waiting sweep looks, how many posts it judges a pass, and the trade peak (in the quote token) a candidate needs. */
const WAITING_SWEEP_MS = 2 * 86_400_000;
const WAITING_SWEEP_LIMIT = 1_000;
export const WAITING_SWEEP_MIN_PEAK_QUOTE = 100;
/* Only readings this fresh count: a coin read hours ago at its peak ($DX1MhZ… read $41k at 03:10 and
   was at $2.7k by 10:40) must never be picked on that number. Ninety minutes: the market service reads
   each of these coins about once an hour (services/market db.ts `waitingCoins`). */
const WAITING_FRESH_MS = 90 * 60_000;

/**
 * ★ THE WAITING SWEEP (the owner, 2026-10-27, "paws at you": about thirty coins in ten minutes, the pick
 * "waiting, under the bars" at 01:58, and $paws Fp4Jkq… bonding at 04:13 and running to $44k with the
 * card still showing nothing). A post is judged only while its candidates are inside
 * `oneCoin.watchMs` of being found, so a post left waiting at the hour's end was never judged again,
 * whatever its coins did next. Every pass, the waiting posts of the last two days that the open posts
 * above did not judge, and that have a candidate whose trades peaked at
 * `WAITING_SWEEP_MIN_PEAK_QUOTE` or more, are judged again by the same rule on all their candidates,
 * on the market readings the market service keeps fresh for exactly these coins (services/market
 * db.ts `pickedCoins`). Only a pick is written: a post still waiting is left as it was, so its
 * decided time does not move. Returns how many changed.
 */
export async function waitingSweep(
  repo: OneCoinDeps['repo'],
  judgedNow: ReadonlySet<string>,
  judge: (rs: readonly CandidateRow[], prev: StoredPick | undefined, facts?: { trades: ReadonlyMap<string, TradeRollup> | null; watched: ReadonlySet<string>; market: ReadonlyMap<string, MarketFacts>; measuring?: ReadonlySet<string> | null }) => OneCoinOutcome,
  now: number,
  P: OneCoinDeps['policy']['oneCoin'],
): Promise<number> {
  if (repo.waitingPostPicks === undefined) return 0;
  const waiting = (await repo.waitingPostPicks(now - WAITING_SWEEP_MS, WAITING_SWEEP_LIMIT, WAITING_SWEEP_MIN_PEAK_QUOTE)).filter((p) => !judgedNow.has(p.subjectId));
  if (waiting.length === 0) return 0;
  const rows = await repo.candidatesOf(waiting.map((p) => p.subjectId));
  const addresses = [...new Set(rows.map((r) => r.address))];
  /* ★ ON FRESH READINGS ALONE. The coin watcher follows a coin's trades only while it is watched, so
     hours later its trade state is the state it had then (Fp4Jkq…'s last trade on file is 02:25, two
     hours before it bonded): judged on that, a coin that ran later would look like it never did. */
  const { watched, market: fresh, hours } = await factsOf(repo, addresses, now, { marketSinceMs: now - WAITING_FRESH_MS, trades: false, hoursSinceMs: repo.lastHours === undefined && repo.coinFacts === undefined ? null : now - WAITING_FRESH_MS });
  /* ★ ONLY A COIN THAT TRADED IN ITS LAST HOUR. A market source can keep answering a curve that
     stopped trading at its old price: $DX1MhZ… read $41,261 with $0 traded for nine hours while its
     trades had fallen to about $2k. Without a last hour that traded, a reading is not a price. */
  const market = hours === null ? fresh : new Map([...fresh].filter(([a]) => (hours.get(a)?.volume1hUsd ?? 0) > 0));
  const facts = { trades: null, watched, market };
  const byItem = new Map<string, CandidateRow[]>();
  for (const r of rows) byItem.set(r.itemId, [...(byItem.get(r.itemId) ?? []), r]);
  const prev = new Map(waiting.map((p) => [p.subjectId, p] as const));
  const writes = waiting.flatMap((p) => {
    const rs = byItem.get(p.subjectId);
    if (rs === undefined || rs.length === 0) return [];
    const o = judge(rs, p, facts);
    return o.kind === 'picked' ? [pickWrite(p.subjectId, o, p, now, P.mode)] : [];
  });
  return writes.length === 0 ? 0 : repo.writePicks('post', writes, prev, P.mode, now);
}

/** Pairs needed before the trades' caps are given a dollar value: fewer, and one odd reading would set it. */
const MIN_PRICE_PAIRS = 5;

/**
 * ★ THE TRADES' CAPS IN DOLLARS (the owner, 2026-10-26, $DOUPI: "now showing the one that rugged at
 * 2k"). The trade feed knows each coin's cap in SOL, live, and never in dollars, so every dollar bar
 * of the rule — the $10k floor that ends a held coin's grace, the keep bar, the crash switch, PvP —
 * fell back to the coin's market reading, which for a coin on its curve can stand still for an hour
 * after the curve is emptied: $DOUPI (BEc9…) read $41,293 six times while its trades said 20 SOL,
 * about $2k, and the card kept it. The SOL price is the median, over the coins read both ways, of the
 * reading's dollars over the trades' SOL — a median, so a frozen reading is outvoted — and every
 * trade rollup without a dollar cap gets its SOL cap times that. Too few pairs: unchanged.
 */
export function withDollarCaps(trades: ReadonlyMap<string, TradeRollup>, market: ReadonlyMap<string, MarketFacts>, solUsd: number | null = solPriceOf(trades, market)): ReadonlyMap<string, TradeRollup> {
  if (solUsd === null) return trades;
  return new Map([...trades].map(([a, t]) => [a, t.capUsd === null && t.cap !== null ? { ...t, capUsd: t.cap * solUsd } : t] as const));
}

/** The SOL price the coins read both ways agree on (the median); null with too few of them. */
export function solPriceOf(trades: ReadonlyMap<string, TradeRollup>, market: ReadonlyMap<string, MarketFacts>): number | null {
  const ratios = [...trades].flatMap(([a, t]) => {
    const m = market.get(a);
    return t.cap !== null && t.cap > 0 && m !== undefined && m.capUsd > 0 ? [m.capUsd / t.cap] : [];
  }).sort((x, y) => x - y);
  return ratios.length < MIN_PRICE_PAIRS ? null : ratios[Math.floor(ratios.length / 2)]!;
}

/** The pick row for an outcome: the coin and since when, or no coin; the standings as the evidence. */
export function pickWrite(subjectId: string, o: OneCoinOutcome, prev: StoredPick | undefined, nowMs: number, mode: 'shadow' | 'live'): PickWrite {
  if (o.kind === 'none') return { subjectId, address: null, outcome: 'none', decidedAtMs: prev?.outcome === 'none' ? prev.decidedAtMs : nowMs, evidence: { mode, reason: 'no_candidates' }, basis: null };
  const note = o.basis === 'market_readings' ? 'no trade data: judged on market readings' : null;
  const standings = o.standings.map((s) => ({ address: s.address, ties: s.evidence, visible: s.visible, measured: s.measured, strength: s.strength, uniqueBuyers: s.uniqueBuyers, capUsd: s.capUsd, out: s.out, clears: s.clears }));
  if (o.kind === 'waiting') {
    return { subjectId, address: null, outcome: 'waiting', decidedAtMs: prev?.outcome === 'waiting' ? prev.decidedAtMs : nowMs, evidence: { mode, basis: o.basis, reason: o.reason, droppedHolder: o.droppedHolder, note, standings }, basis: o.basis };
  }
  /* ★ The crash switch's coin is pushed like a runner hand-over (notify launch.ts): the mark stays while the pick does. */
  const crash = o.crash === true || (prev?.address === o.address && prev.evidence['crash_handover'] === true);
  return { subjectId, address: o.address, outcome: 'picked', decidedAtMs: o.sinceMs, evidence: { mode, basis: o.basis, confirmed: o.confirmed, handedOverFrom: o.handedOverFrom, underShareSinceMs: o.underShareSinceMs, note, standings, ...(crash ? { crash_handover: true } : {}) }, basis: o.basis };
}

/**
 * The coin a subject holds, from its stored pick: the coin, since when, and since when it has been
 * under the rug share on grace (written by `pickWrite`, so the grace survives a restart).
 */
export function holderOf(prev: StoredPick | undefined): Holder | null {
  if (prev?.outcome !== 'picked' || prev.address === null) return null;
  const under = prev.evidence['underShareSinceMs'];
  return { address: prev.address, sinceMs: prev.decidedAtMs, underShareSinceMs: typeof under === 'number' && Number.isFinite(under) ? under : null };
}

/**
 * The ties that prove more than a name: a candidate holding one is never dropped on the judge's "no".
 * `character` (policy.v264): the coin is tied by a link or a picture to the narrative the open model put this
 * post in on its own picture question, so its proof is that, not a shared name.
 */
const PROVING_TIES: ReadonlySet<string> = new Set(['link', 'picture', 'missed_runner', 'character']);

/**
 * ★ A NAME-ONLY CANDIDATE THE JUDGE SAID IS ABOUT SOMETHING ELSE IS OUT (Policy.oneCoin.postCheck): the
 * "vanilla" coins of @AFP's video on a post about a dog called Vanilla. Only "no" drops it — unsure, not
 * asked or no answer keeps it — and never a candidate tied by a link, a picture or a missed runner.
 */
export async function withoutRefused(deps: Pick<OneCoinDeps, 'refused' | 'log'>, rows: readonly CandidateRow[]): Promise<readonly CandidateRow[]> {
  if (deps.refused === undefined || rows.length === 0) return rows;
  const nameOnly = (r: CandidateRow): boolean => {
    const ties = r.evidence['ties'];
    return Array.isArray(ties) && !isOwnerCoin(r.address) && !ties.some((t) => typeof t === 'string' && PROVING_TIES.has(t));
  };
  let refused: ReadonlySet<string>;
  try {
    refused = await deps.refused(rows.filter(nameOnly).map((r) => ({ itemId: r.itemId, address: r.address })));
  } catch (e) {
    deps.log.error('one coin: the judge\'s coin-post answers not read; every candidate is judged', { err: errorText(e) });
    return rows;
  }
  return refused.size === 0 ? rows : rows.filter((r) => !(nameOnly(r) && refused.has(`${r.itemId}|${r.address}`)));
}

/** The posts among these rows whose own candidates carry the owner's coin for their name. */
/** The mark on a post pick the narrative's coin wrote (narrative-coin.ts): the narrative it follows. */
export const NARRATIVE_COIN = 'narrativeCoin';

/**
 * ★ ONE COIN FOR A NARRATIVE (Policy.oneCoin.narrativeCoin, core match/narrative-coin.ts). The narratives judged
 * this pass get the coin worth most now among their own pick and their posts' coins (tied widely enough across their
 * posts, so a loose bucket gets none and is left as judged), marked `narrativeWide` for the push's one-push-per-story
 * rule; and every member post that does not hold its own proof takes it, written as a pick marked with the
 * narrative. A post this pass already judged is replaced by its follower write, so the two never fight over a card.
 * A post that followed and no longer does is handed back the coin it held before (or none), so a narrative that
 * stops qualifying leaves no card on its coin. Off: the judged narratives and no followers, exactly as before.
 *
 * ★ AN APP'S ONE NARRATIVE CARRIES THE APP'S COIN (`fixed`, Policy.runnerLink.appScreenshot.apps[].narrative, v316).
 * Its coin is not chosen here: it is the coin the owner named for the app, whatever its cap reads, and the posts
 * that are not screenshots follow it by the same `followsNarrative` — never over their own proof or his call.
 */
async function withNarrativeCoins(
  deps: OneCoinDeps,
  judged: readonly PickWrite[],
  narratives: ReadonlyMap<string, readonly string[]>,
  prevNarratives: ReadonlyMap<string, StoredPick>,
  ownPicks: readonly PickWrite[],
  prevPosts: ReadonlyMap<string, StoredPick>,
  rowsByItem: ReadonlyMap<string, readonly CandidateRow[]>,
  allRows: readonly CandidateRow[],
  called: ReadonlySet<string>,
  earlyIds: ReadonlySet<string>,
  capOf: (address: string) => number | null,
  now: number,
  fixed: ReadonlyMap<string, AppCoin> = new Map(),
): Promise<{ narrativePicks: PickWrite[]; followers: PickWrite[]; prevFollowers: ReadonlyMap<string, StoredPick> }> {
  const P = deps.policy.oneCoin;
  const NC = P.narrativeCoin;
  if (!NC.on || narratives.size === 0) return { narrativePicks: [...judged], followers: [], prevFollowers: new Map() };
  const allMembers = [...new Set([...narratives.values()].flat())];
  const others = allMembers.filter((m) => !prevPosts.has(m));
  const prevOthers = others.length === 0 ? new Map<string, StoredPick>() : await deps.repo.picks('post', others);
  const calledAll = new Set([...called, ...ownerHeld(allRows), ...(deps.ownerCalled === undefined || others.length === 0 ? [] : await deps.ownerCalled(others))]);
  const thisPass = new Map(ownPicks.map((w) => [w.subjectId, w] as const));
  const narrativePicks: PickWrite[] = [];
  const followers = new Map<string, PickWrite>();
  const left = new Map<string, PickWrite>();
  const still = new Set<string>();
  for (const w of judged) {
    const ids = narratives.get(w.subjectId) ?? [];
    const members: NarrativeMember[] = ids.map((itemId) => {
      const mine = thisPass.get(itemId);
      const prev = prevPosts.get(itemId) ?? prevOthers.get(itemId);
      const held = mine !== undefined ? (mine.outcome === 'picked' ? mine.address : null) : (prev?.outcome === 'picked' ? prev.address : null);
      /* A post already following a narrative holds no proof of its own: its own coin is what it held before. */
      const following = mine === undefined && typeof prev?.evidence[NARRATIVE_COIN] === 'string';
      const own = following ? (typeof prev?.evidence['handedOverFrom'] === 'string' ? (prev.evidence['handedOverFrom'] as string) : null) : held;
      const rs = rowsByItem.get(itemId) ?? [];
      const row = own === null ? undefined : rs.find((r) => r.address === own);
      const ties = row !== undefined && Array.isArray(row.evidence['ties']) ? row.evidence['ties'].filter((t): t is string => typeof t === 'string') : [];
      return {
        itemId,
        own,
        ownTies: ties,
        tied: new Set(rs.map((r) => r.address)),
        keepsOwn: calledAll.has(itemId) || earlyIds.has(itemId) || heldByRunner(prev) || prev?.evidence[PVP_PASSED] === true,
      };
    });
    const before = prevNarratives.get(w.subjectId);
    const app = fixed.get(w.subjectId);
    const coin = app !== undefined ? app.address : oneNarrativeCoin(members, w.outcome === 'picked' ? w.address : null, before?.outcome === 'picked' && before.evidence['narrativeWide'] === true ? before.address : null, capOf, NC);
    /* A post that followed this narrative and no longer does (the narrative stopped qualifying, or the post earned its
       own proof) goes back to the coin it held before; a post this pass judged is already written from its own. */
    for (const m of members) {
      const prev = prevPosts.get(m.itemId) ?? prevOthers.get(m.itemId);
      if (thisPass.has(m.itemId) || prev?.evidence[NARRATIVE_COIN] !== w.subjectId) continue;
      if (coin !== null && followsNarrative(m, coin, capOf)) continue;
      left.set(m.itemId, m.own === null
        ? { subjectId: m.itemId, address: null, outcome: 'none', decidedAtMs: now, evidence: { mode: P.mode, reason: 'narrative_left' }, basis: null }
        : { subjectId: m.itemId, address: m.own, outcome: 'picked', decidedAtMs: now, evidence: { mode: P.mode, basis: w.basis, reason: 'narrative_left', standings: [] }, basis: w.basis });
    }
    if (coin === null) {
      narrativePicks.push(w);
      continue;
    }
    narrativePicks.push(w.address === coin
      ? { ...w, evidence: { ...w.evidence, narrativeWide: true } }
      : { subjectId: w.subjectId, address: coin, outcome: 'picked', decidedAtMs: before?.address === coin ? before.decidedAtMs : now, evidence: { mode: P.mode, basis: w.basis, reason: 'narrative_coin', narrativeWide: true, handedOverFrom: w.address, capUsd: capOf(coin), standings: [] }, basis: w.basis });
    for (const m of members) {
      if (followers.has(m.itemId) || still.has(m.itemId) || !followsNarrative(m, coin, capOf)) continue;
      const prev = prevPosts.get(m.itemId) ?? prevOthers.get(m.itemId);
      /* ★ A FOLLOWER ALREADY STORED AS IT WOULD BE WRITTEN IS NOT WRITTEN (v313). A write stamps `updated_at`, and
         the rug sweep (its 200 newest), the hand-over and the waiting sweep select held picks by it: on 10 Dec the
         526 GTA followers, stamped every pass, crowded the real picks out of them. A post this pass judged is
         still written, or its own judged pick would replace the narrative's. */
      if (!thisPass.has(m.itemId) && prev?.outcome === 'picked' && prev.address === coin && prev.evidence[NARRATIVE_COIN] === w.subjectId && (prev.evidence['handedOverFrom'] ?? null) === m.own) {
        still.add(m.itemId);
        continue;
      }
      followers.set(m.itemId, {
        subjectId: m.itemId,
        address: coin,
        outcome: 'picked',
        decidedAtMs: prev?.outcome === 'picked' && prev.address === coin ? prev.decidedAtMs : now,
        evidence: { mode: P.mode, basis: w.basis, reason: 'narrative_coin', [NARRATIVE_COIN]: w.subjectId, handedOverFrom: m.own, standings: [], ...(app === undefined ? {} : { [APP_NARRATIVE]: app.name }) },
        basis: w.basis,
      });
    }
  }
  /* A post in two narratives that still follows one of them is not handed back. */
  return { narrativePicks, followers: [...followers.values(), ...[...left.values()].filter((w) => !followers.has(w.subjectId) && !still.has(w.subjectId))], prevFollowers: prevOthers };
}

function ownerHeld(rows: readonly CandidateRow[]): Set<string> {
  return new Set(rows.filter((r) => isOwnerCoin(r.address)).map((r) => r.itemId));
}

/** A pass's holder reads: how many are left, the subjects whose new coin was held back, and the failed reads. */
export interface BundleScreen {
  left: number;
  readonly heldBack: Set<string>;
  failed: number;
}

type BundleBars = OneCoinDeps['policy']['oneCoin']['bundle'];
/* A volume bot (screenVolumeBots) is held back exactly as a bundle is. */
const readBundled = (state: OneCoinState, a: string): boolean => state.bundles.get(a)?.bundled === true || state.volumeBots.has(a) || state.scams.has(a);

/**
 * ★ A SCAM IS MARKED FOR EVERY SURFACE (0178; the owner, 2026-11-18: "we dont want scam coins displayed
 * anywhere on the app"). A coin a screen finds is written to the store's scam list, which search, the coin
 * lists, the Tape and Create read; a failed write is logged and tried again the next time the coin is met.
 */
async function markScam(deps: OneCoinDeps, state: OneCoinState, address: string, kind: 'bundle' | 'volume_bot' | 'drip', evidence: Readonly<Record<string, unknown>>): Promise<void> {
  if (deps.repo.markScams === undefined || state.scams.has(address)) return;
  try {
    await deps.repo.markScams([{ address, kind, evidence }]);
    state.scams.add(address);
  } catch (e) {
    deps.log.warn('one coin: a scam coin was not marked in the store; tried again when next met', { address, err: errorText(e) });
  }
}

/** The store's scam list, read once a start (and again after a failed read), into the screens' memory. */
const SCAMS_REREAD_MS = 600_000;
async function readScams(deps: OneCoinDeps, state: OneCoinState, now: number): Promise<void> {
  if (deps.repo.scamCoins === undefined || now - state.scamsReadAt < SCAMS_REREAD_MS) return;
  state.scamsReadAt = now;
  try {
    for (const a of await deps.repo.scamCoins()) state.scams.add(a);
  } catch (e) {
    deps.log.warn('one coin: the scam list was not read; the screens run on what they find', { err: errorText(e) });
  }
}

/**
 * ★ THE VOLUME-BOT SCREEN (Policy.oneCoin.volumeBot; the owner, 2026-11-10, $Grok; the slow drip 2026-11-18,
 * $GTA6; the wash script 2026-11-25, $GTA 6 Coin). The coins' minute trades of the longest window switched on (two
 * days) read in one statement (our own table, no call), each judged by core `volumeBot`, `dripRun` and `washRun`; a coin
 * found trading by a bot joins `state.volumeBots` for good and from then on reads as bundled everywhere: never
 * picked, a held pick judged again without it. A coin with no minute is not judged, and a read that fails leaves
 * every coin as it was (logged once a pass).
 * ★ The wash judges a coin's first hours, so it needs the launch (`washLaunches`): a coin with no launch on its row
 * is not judged by it, and a failed launch read skips it for the pass, the other two judged as ever. The owner's coin
 * for a name is never judged by it: his word stands, as in `gateWrite`.
 */
const VOLUME_RECHECK_MS = 60_000;

export async function screenVolumeBots(deps: OneCoinDeps, state: OneCoinState, addresses: readonly string[], now: number): Promise<void> {
  const V = deps.policy.oneCoin.volumeBot;
  const read = deps.repo.botMinutes;
  if (!V.on || read === undefined) return;
  const ask = [...new Set(addresses)].filter((a) => !state.volumeBots.has(a) && now - (state.volumeCheckedAt.get(a) ?? -Infinity) >= VOLUME_RECHECK_MS);
  if (ask.length === 0) return;
  for (const a of ask) state.volumeCheckedAt.set(a, now);
  /* Forget coins not asked about in a day, so the map does not grow with every coin ever screened. */
  if (state.volumeCheckedAt.size > 5_000) for (const [a, t] of state.volumeCheckedAt) if (now - t > 86_400_000) state.volumeCheckedAt.delete(a);
  try {
    /* ★ One read over the longest window switched on: the $Grok bars judge only their own `lookbackMs` of it, as before policy.v244. */
    const D = V.drip;
    const W = V.wash;
    const minutes = await read.call(deps.repo, ask, now - Math.max(V.lookbackMs, D.on ? D.lookbackMs : 0, W.on ? W.lookbackMs : 0));
    const launched = await washLaunches(deps, minutes);
    for (const [a, ms] of minutes) {
      const recent = ms.filter((m) => m.t >= now - V.lookbackMs);
      const busy = volumeBot(recent, V);
      const drip = !busy && D.on && dripRun(ms, D);
      const at = launched.get(a);
      const washed = busy || drip || at === undefined || isOwnerCoin(a) ? null : washRun(ms, W, at, now);
      if (busy || drip || washed !== null) {
        state.volumeBots.add(a);
        deps.log.info('one coin: a coin traded by a volume bot is never picked', { address: a, kind: busy ? 'busy' : drip ? 'drip' : 'wash' });
        await markScam(deps, state, a, drip ? 'drip' : 'volume_bot', washed === null ? { minutes: ms.length } : { minutes: ms.length, rule: 'wash', runEndedAt: new Date(washed).toISOString() });
      }
    }
  } catch (e) {
    deps.log.warn('one coin: trade minutes not read; the volume-bot screen waits for the next pass', { err: errorText(e) });
  }
}

/** Each launch the wash needs (store `launchTimes`): only coins with minutes enough for a run; none when it is off, or the read fails (logged). */
async function washLaunches(deps: OneCoinDeps, minutes: ReadonlyMap<string, readonly unknown[]>): Promise<ReadonlyMap<string, number>> {
  const W = deps.policy.oneCoin.volumeBot.wash;
  const read = deps.repo.launchTimes;
  if (!W.on || read === undefined) return new Map();
  const long = [...minutes].filter(([, ms]) => ms.length >= W.minutes).map(([a]) => a);
  if (long.length === 0) return new Map();
  try {
    return await read.call(deps.repo, long);
  } catch (e) {
    deps.log.warn('one coin: launch times not read; the wash screen waits for the next pass', { err: errorText(e) });
    return new Map();
  }
}
/* A coin found unbought is not clean until a later read finds it bought (`screenBundles`). */
const readClean = (state: OneCoinState, a: string, now: number, B: BundleBars): boolean => {
  const r = state.bundles.get(a);
  return r !== undefined && !r.bundled && now - r.atMs < B.cleanForMs && !state.unbought.has(a);
};

/** Why the chain says nobody bought a coin (core match/unbought.ts): the word the held-back pick carries. */
export type UnboughtReason = 'few_holders' | 'price_not_risen';

/** Found unbought and not yet due to be read again: out of every judgement meanwhile, as a bundle is for good. */
const heldOff = (state: OneCoinState, a: string, now: number): boolean => {
  const u = state.unbought.get(a);
  return u !== undefined && now < u.untilMs;
};

/**
 * ★ WHETHER THE CHAIN SAYS NOBODY BOUGHT THIS COIN (Policy.oneCoin.unbought), on the accounts just read for
 * the bundle rule: thinly held for the cap the pick was written at (held back only with `thinOn`, logged
 * without), or — only where its supply is still in a few hands, so the one further chain call is rare — a
 * curve made to open high that money never moved. A curve that cannot be such a curve (the usual one, a
 * complete one, none) is never asked again. The owner's coin for a name is never judged. A curve read
 * that fails throws to the caller: the coin stays unread.
 */
async function unboughtOf(deps: OneCoinDeps, state: OneCoinState, a: string, amounts: readonly string[], capUsd: number | null): Promise<{ readonly reason: UnboughtReason; readonly curve: CurveStand | null } | null> {
  const U = deps.policy.oneCoin.unbought;
  if (!U.on || isOwnerCoin(a)) return null;
  const bars = { ...U, maxCapPerHolder: deps.policy.oneCoin.maxCapPerBuyer };
  if (thinlyHeld(amounts, capUsd, bars)) {
    if (U.thinOn) return { reason: 'few_holders', curve: null };
    /* ★ Off, the answer is still said (Policy.oneCoin.unbought.thinOn): what it would have held is how the owner decides to switch it on. */
    deps.log.info('one coin: a thinly held coin, logged and not held back', { address: a, holders: holdersOf(amounts), capUsd });
  }
  if (deps.curve === undefined || state.plainCurves.has(a) || !topHeavy(amounts, bars)) return null;
  const curve = await deps.curve(a);
  if (curve === null || curve.openedAt <= U.maxOpening) state.plainCurves.add(a);
  return neverRose(curve, bars) ? { reason: 'price_not_risen', curve } : null;
}
const bundling = (deps: OneCoinDeps): boolean => deps.policy.oneCoin.bundle.on && deps.holders !== undefined;
const racingOf = (p: PickWrite): string[] => (Array.isArray(p.evidence['racing']) ? p.evidence['racing'].filter((a): a is string => typeof a === 'string') : []);

/**
 * Reads the holders of these coins not read fresh (core `bundledHolders`), while the pass's reads last.
 * A bundle is never read again; a clean coin after `cleanForMs`; a failed read leaves the coin unread.
 */
export async function screenBundles(deps: OneCoinDeps, state: OneCoinState, screen: BundleScreen, addresses: readonly string[], now: number, caps: ReadonlyMap<string, number> = new Map()): Promise<void> {
  await screenVolumeBots(deps, state, addresses, now);
  const B = deps.policy.oneCoin.bundle;
  const U = deps.policy.oneCoin.unbought;
  const holders = deps.holders;
  if (!B.on || holders === undefined) return;
  for (const a of new Set(addresses)) {
    if (screen.left <= 0) return;
    if (readBundled(state, a) || readClean(state, a, now, B) || heldOff(state, a, now)) continue;
    screen.left -= 1;
    try {
      const amounts = await holders(a);
      const bundled = bundledHolders(amounts, B.sameAmountMin);
      /* ★ The same read, asked whether anyone bought it (`unboughtOf`). `caps`: the cap each coin was written at; a coin with none is judged on its curve alone. */
      const unbought = bundled ? null : await unboughtOf(deps, state, a, amounts, caps.get(a) ?? null);
      if (unbought !== null) {
        /* Not clean and not marked: read again after the wait, which doubles each time it reads the same. */
        const times = (state.unbought.get(a)?.times ?? 0) + 1;
        const waitMs = Math.min(U.recheckMaxMs, U.recheckMs * 2 ** (times - 1));
        state.unbought.set(a, { reason: unbought.reason, untilMs: now + waitMs, times });
        state.bundles.delete(a);
        deps.log.info('one coin: a coin nobody bought is not picked until the chain says otherwise', { address: a, reason: unbought.reason, holders: holdersOf(amounts), capUsd: caps.get(a) ?? null, openedAt: unbought.curve?.openedAt ?? null, risen: unbought.curve?.risen ?? null, againInMs: waitMs });
        continue;
      }
      state.unbought.delete(a);
      state.bundles.set(a, { bundled, atMs: now });
      if (bundled) {
        deps.log.info('one coin: a coin whose largest holders hold one same amount is never picked', { address: a });
        await markScam(deps, state, a, 'bundle', { sameAmountMin: B.sameAmountMin });
      }
    } catch (e) {
      screen.failed += 1;
      if (screen.failed === 1) deps.log.warn('one coin: holders not read; a new pick on such a coin waits for the next pass', { address: a, err: errorText(e) });
    }
  }
}

/**
 * ★ A PICK PAST THE BUNDLE SCREEN. A pick that moves to a coin not read clean — a bundle, or not read
 * yet — is written as waiting instead, and the subject noted so its early push is not sent; a coin held
 * before it was read keeps its pick until the read. A bundle is never held. Racing coins not read clean
 * are left off the race. Exported for its test.
 */
export function gateWrite(p: PickWrite, prev: StoredPick | undefined, state: OneCoinState, now: number, B: BundleBars, heldBack: Set<string>): PickWrite {
  let w = p;
  const racing = racingOf(w);
  if (racing.length > 0) {
    const kept = racing.filter((a) => readClean(state, a, now, B));
    if (kept.length !== racing.length) w = { ...w, evidence: Object.fromEntries(Object.entries(w.evidence).filter(([k]) => k !== 'racing').concat(kept.length > 1 ? [['racing', kept]] : [])) };
  }
  if (w.outcome !== 'picked' || w.address === null) return w;
  const a = w.address;
  /* A coin found unbought (Policy.oneCoin.unbought), due to be read again or not: no pick stands on it, held before or not. */
  const off = readBundled(state, a) ? undefined : state.unbought.get(a);
  /* The owner's coin for a name is his word: no screen holds it back. ★ So is the coin of an app whose own
     screenshot is the post's picture (Policy.runnerLink.appScreenshot, v312): the owner named that coin for
     those pictures (10 Dec, $TWO), and a coin days old is rarely read clean in a pass, so the screen held
     every such tie as waiting — 112 posts on the tie's first live pass. Only the tie's own write passes, and the
     write of that coin on a post of the app's one narrative (`APP_NARRATIVE`, v316): the same coin by the same word. */
  if (isOwnerCoin(a) || typeof w.evidence[APP_SCREENSHOT] === 'string' || typeof w.evidence[APP_NARRATIVE] === 'string' || (!readBundled(state, a) && off === undefined && (readClean(state, a, now, B) || prev?.address === a))) return w;
  heldBack.add(w.subjectId);
  /* ★ An unbought coin never takes a pick from the coin that holds it: that coin keeps its pick exactly as
     stored, and the next pass judges it without the coin held off. Written as waiting instead, the card
     would lose its coin for a pass every time the unbought coin came up to be read again. */
  if (off !== undefined && prev?.outcome === 'picked' && prev.address !== null && prev.address !== a && !readBundled(state, prev.address) && !state.unbought.has(prev.address)) {
    return { subjectId: w.subjectId, address: prev.address, outcome: 'picked', decidedAtMs: prev.decidedAtMs, evidence: prev.evidence, basis: w.basis };
  }
  return { subjectId: w.subjectId, address: null, outcome: 'waiting', decidedAtMs: prev?.outcome === 'waiting' ? prev.decidedAtMs : now, evidence: { mode: w.evidence['mode'], reason: state.volumeBots.has(a) ? 'volume_bot' : state.bundles.get(a)?.bundled === true ? 'bundled_holders' : state.scams.has(a) ? 'scam_marked' : off !== undefined ? off.reason : 'holders_unread', heldBack: a }, basis: w.basis };
}

/**
 * The cap each coin of these writes was written at, as the writes' own evidence states it: the rule's
 * standings, an early pick's record of its own coin, a hand-over's hour. A coin no write states a cap for
 * is absent, and the thinly-held test then says nothing about it.
 */
export function capsOfWrites(picks: readonly PickWrite[]): ReadonlyMap<string, number> {
  const caps = new Map<string, number>();
  const put = (address: unknown, capUsd: unknown): void => {
    if (typeof address === 'string' && typeof capUsd === 'number' && Number.isFinite(capUsd) && capUsd > 0 && !caps.has(address)) caps.set(address, capUsd);
  };
  for (const p of picks) {
    const standings = p.evidence['standings'];
    if (Array.isArray(standings)) for (const s of standings as unknown[]) if (typeof s === 'object' && s !== null) put((s as Record<string, unknown>)['address'], (s as Record<string, unknown>)['capUsd']);
    if (p.address === null) continue;
    const early = p.evidence['earlyPick'];
    if (p.evidence['reason'] === EARLY_PICK && typeof early === 'object' && early !== null && (early as Record<string, unknown>)['address'] === p.address) put(p.address, (early as Record<string, unknown>)['capUsd']);
    if (p.evidence[RUNNER_HANDOVER] === true) put(p.address, p.evidence['toCapUsd']);
    if (p.evidence[PVP_PASSED] === true) put(p.address, p.evidence['capUsd']);
  }
  return caps;
}

/**
 * ★ THE COIN IN A REAL COIN'S WAY. A post left waiting for want of a clear lead has a leader the rule
 * would have picked but for a rival, and a leader whose cap nobody bought ($mog at a made-up $53K) holds
 * every real coin under three times it off the pick without ever being picked, so without ever being
 * read. The leader of such a post is read as a new pick is; found unbought or bundled, it is out of the
 * next pass's judgement. A handful of posts a day (8 on 22 Nov), and a clean leader is not read again.
 */
export function leaderOf(p: PickWrite): readonly string[] {
  if (p.outcome !== 'waiting' || p.evidence['reason'] !== 'no_clear_lead') return [];
  const standings = p.evidence['standings'];
  if (!Array.isArray(standings)) return [];
  const live = (standings as unknown[]).flatMap((s) => {
    const r = s as Record<string, unknown> | null;
    return typeof r === 'object' && r !== null && typeof r['address'] === 'string' && r['visible'] === true && r['measured'] === true && r['out'] === null && typeof r['strength'] === 'number' ? [{ address: r['address'], strength: r['strength'] }] : [];
  });
  const top = live.sort((x, y) => y.strength - x.strength || x.address.localeCompare(y.address))[0];
  return top === undefined ? [] : [top.address];
}

/**
 * The pass's repo: its two candidate reads filtered by the judge's "no" and by the bundle screen (a
 * bundled coin is no candidate, so no rule, sweep or hand-over meets it), and its pick writes gated
 * (`gateWrite`); every other read as it is.
 */
function passRepo(deps: OneCoinDeps, state: OneCoinState, screen: BundleScreen, now: number): OneCoinDeps['repo'] {
  const base = deps.repo;
  const screening = bundling(deps);
  if (deps.refused === undefined && !screening) return base;
  const keep = async (rows: readonly CandidateRow[]): Promise<readonly CandidateRow[]> => {
    const r = deps.refused === undefined ? rows : await withoutRefused(deps, rows);
    /* ★ A coin held off as unbought is no candidate while it is: every rule judges the post's other coins, as with a bundle. */
    return screening ? r.filter((x) => isOwnerCoin(x.address) || (!readBundled(state, x.address) && !heldOff(state, x.address, now))) : r;
  };
  const B = deps.policy.oneCoin.bundle;
  return new Proxy(base, {
    get(target, key) {
      if (key === 'openCandidates') return async (...a: Parameters<typeof target.openCandidates>) => keep(await target.openCandidates(...a));
      if (key === 'candidatesOf') return async (ids: readonly string[]) => keep(await target.candidatesOf(ids));
      if (key === 'writePicks' && screening) {
        return async (...[kind, picks, previous, mode, at]: Parameters<typeof target.writePicks>) => {
          const leaders = deps.policy.oneCoin.unbought.on ? picks.flatMap(leaderOf) : [];
          const fresh = picks.flatMap((p) => [...(p.outcome === 'picked' && p.address !== null && previous.get(p.subjectId)?.address !== p.address ? [p.address] : []), ...racingOf(p)]);
          await screenBundles(deps, state, screen, [...fresh, ...leaders], now, capsOfWrites(picks));
          return target.writePicks(kind, picks.map((p) => gateWrite(p, previous.get(p.subjectId), state, now, B, screen.heldBack)), previous, mode, at);
        };
      }
      const v: unknown = Reflect.get(target, key);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
}

/**
 * THE `existing` STEP: each of these posts (new to this process) met with the coins that already trade under its names —
 * the biggest of its name, the lookback's tied coins, the owner's coin for its name, and a coin carrying its stated name
 * launched after it. Each post is marked done in `state.existingDone`. Its own function so the full pass and the
 * older-coin fast lane (`existingFastPass`) match a post by exactly the same reads and rules.
 */
async function existingRows(deps: OneCoinDeps, repo: OneCoinDeps['repo'], state: OneCoinState, fresh: readonly RecentPost[], now: number): Promise<{ existing: number; rows: CandidateRow[]; watch: { address: string; untilMs: number }[] }> {
  const P = deps.policy.oneCoin;
  const S = deps.policy.runnerLink.stated;
  const statedBars = S.on ? { minVariantLength: deps.policy.postCoin.minVariantLength, genericWords: S.genericWords, withinMs: S.withinMs } : undefined;
  const bars = { minVariantLength: deps.policy.postCoin.minVariantLength };
  let existing = 0;
  const rows: CandidateRow[] = [];
  const watch: { address: string; untilMs: number }[] = [];
  /* ★ ONE LOOKBACK STATEMENT PER `EXISTING_BATCH` POSTS, NOT TWO PER POST (store `namedCoins`, 2026-12-09). After
     a restart every post of the window is new to the process, and the 200 a pass took were read one
     after another, each re-reading the coins the others had just read (a post's words are looked up as
     tickers: HTTPS, CO and THE are in nearly every one) — 9 Dec, the pass ran past 30 minutes and was
     left behind, its launch matches unwritten all that time. Each batch's answers are each post's own
     (same names, words, windows and limits as one post at a time), read before the batch is handled.
     A batch statement that fails is read again one post at a time, so a batch of common names that
     runs into the statement limit costs a retry, never the posts. */
  const namesOf = (p: RecentPost) => [...p.judgeNames, ...p.guessNames];
  const byBatch = async <T>(what: string, batch: readonly RecentPost[], read: (posts: readonly RecentPost[]) => Promise<readonly (readonly T[])[]>): Promise<readonly (readonly T[])[]> => {
    if (batch.length <= 1) return read(batch);
    try {
      return await read(batch);
    } catch (e) {
      deps.log.warn('one coin: a batch of existing-coin reads failed; read one post at a time', { what, posts: batch.length, err: errorText(e) });
      const one: (readonly T[])[] = [];
      for (const p of batch) one.push((await read([p]))[0] ?? []);
      return one;
    }
  };
  for (let i = 0; i < fresh.length; i += EXISTING_BATCH) {
    const batch = fresh.slice(i, i + EXISTING_BATCH);
    /* A post's all-time names stay one statement a post: few coins are shared between posts' names, and ten
       posts' common names together ran past the statement limit (see `EXISTING_BATCH`). */
    const named: (readonly ExistingCoinRow[])[] = [];
    for (const p of batch) named.push((await repo.coinsNamed([namesOf(p)], NAMED_COINS_READ))[0] ?? []);
    const pools = await byBatch('lookback', batch, (ps) => repo.coinsLaunchedBetween(ps.map((p) => ({ names: namesOf(p), words: wordsOf(p.text), fromMs: p.postedAtMs - P.existing.lookbackMs, toMs: p.postedAtMs - P.launchLeadMs })), PRIOR_COINS_READ));
    const sinces = statedBars === undefined
      ? batch.map(() => [])
      : await byBatch('stated', batch, (ps) => repo.coinsLaunchedBetween(ps.map((p) => ({ names: [...namesOf(p), ...statedInText(p.text)], words: wordsOf(p.text), fromMs: p.postedAtMs, toMs: Math.min(now, p.postedAtMs + statedBars.withinMs) })), PRIOR_COINS_READ));
    for (const [j, p] of batch.entries()) {
      state.existingDone.add(p.itemId);
      const names = namesOf(p);
      const read = { coins: named[j] ?? [], pool: pools[j] ?? [], since: sinces[j] ?? [] };
      /* Only a coin the launch path cannot reach: launched more than the lead before the post. */
      const older = read.coins.filter((c) => c.launchedAtMs !== null && c.launchedAtMs < p.postedAtMs - P.launchLeadMs);
      const best = biggestOfName(p, older, { minVariantLength: bars.minVariantLength, readingWithinMs: P.existing.readingWithinMs, minCapUsd: P.existing.minCapUsd, minLiquidityUsd: P.minLiquidityUsd }, now);
      const pool = read.pool;
      const prior = priorCoins(p, pool, { minVariantLength: bars.minVariantLength, launchLeadMs: P.launchLeadMs, lookbackMs: P.existing.lookbackMs, lookbackCoins: P.existing.lookbackCoins, minLiquidityUsd: P.minLiquidityUsd });
      const chosen = new Map<string, { launchedAtMs: number | null; capUsd: number | null; ties: MatchEvidence[] }>();
      if (best !== null) chosen.set(best.address, { launchedAtMs: best.launchedAtMs, capUsd: best.capUsd, ties: ['existing'] });
      for (const { coin, ties } of prior) chosen.set(coin.address, { launchedAtMs: coin.launchedAtMs, capUsd: coin.capUsd, ties: [...ties, 'existing'] });
      /* ★ The owner's coin for the post's name (owner-name-coin.ts): before it, whatever the rule finds. */
      const own = ownerCoinFor(names);
      if (own !== null && !chosen.has(own)) {
        rows.push(ownerRow(p.itemId, own, now));
        watch.push({ address: own, untilMs: now + P.watchMs });
      }
      for (const [address, c] of chosen) {
        existing += 1;
        rows.push({ itemId: p.itemId, address, path: 'existing', evidence: { ties: c.ties, capUsd: c.capUsd, launchedAfterMs: c.launchedAtMs === null ? null : c.launchedAtMs - p.postedAtMs }, launchedAtMs: c.launchedAtMs, foundAtMs: now });
        watch.push({ address, untilMs: now + P.watchMs });
      }
      /* ★ A coin carrying the post's stated name, launched after the post but before it was ours: the launch path never met them. */
      if (statedBars !== undefined) {
        const stated = [...names, ...statedInText(p.text)];
        for (const c of read.since) {
          if (c.launchedAtMs === null || chosen.has(c.address) || !statesName(stated, c, statedBars)) continue;
          rows.push({ itemId: p.itemId, address: c.address, path: 'launch', evidence: { ties: ['name_stated'], capUsd: c.capUsd, launchedAfterMs: c.launchedAtMs - p.postedAtMs }, launchedAtMs: c.launchedAtMs, foundAtMs: now });
          watch.push({ address: c.address, untilMs: now + P.watchMs });
        }
      }
    }
  }
  return { existing, rows, watch };
}

export async function oneCoinPass(deps: OneCoinDeps, state: OneCoinState): Promise<OneCoinResult> {
  const P = deps.policy.oneCoin;
  const now = deps.now();
  /* ★ Every read of the candidates this pass makes — the decision, the narratives, both sweeps and the
     hand-over — goes through the judge's "no" (withoutRefused), so no path re-picks a refused coin; and
     every pick it writes through the bundle screen (passRepo, `gateWrite`). */
  const screen: BundleScreen = { left: P.bundle.perPass, heldBack: new Set(), failed: 0 };
  for (const [a, r] of state.bundles) if (!r.bundled && now - r.atMs >= P.bundle.cleanForMs) state.bundles.delete(a);
  /* An unbought coin no rule came back to within the sweeps' own two days is forgotten: met again, it is read afresh. */
  for (const [a, u] of state.unbought) if (now - u.untilMs >= RUG_SWEEP_MS) state.unbought.delete(a);
  /* The curves that need no second asking are only a saving: past a few thousand they are let go, and asked once more when met. */
  if (state.plainCurves.size > PLAIN_CURVES_KEPT) state.plainCurves.clear();
  await readScams(deps, state, now);
  const repo = passRepo(deps, state, screen, now);
  if (now - state.postsReadAt >= POSTS_REFRESH_MS) {
    state.posts = await repo.recentPosts(now - P.postWindowMs, POSTS_READ, HASH_VERSION);
    state.postsReadAt = now;
  }
  const posts = state.posts;
  const S = deps.policy.runnerLink.stated;
  const statedBars = S.on ? { minVariantLength: deps.policy.postCoin.minVariantLength, genericWords: S.genericWords, withinMs: S.withinMs } : undefined;
  const bars = { launchLeadMs: P.launchLeadMs, postWindowMs: P.postWindowMs, linkMaxAgeMs: P.linkMaxAgeMs, maxHashDistance: P.picture.maxHashDistance, minSimilarity: P.picture.minSimilarity, minVariantLength: deps.policy.postCoin.minVariantLength, ...(statedBars === undefined ? {} : { stated: statedBars }) };

  /* ── match: new launches to recent posts ─────────────────────────── */
  const recent = await repo.recentLaunches(launchesSinceMs(now, state.matchedAt, P), P.perPass.launches, HASH_VERSION);
  /* ★ And the coin-first route's coins for the whole watch: their posts were judged after the rematch window. */
  const extra = deps.coinFirstLaunches !== undefined && deps.policy.rising.coinFirst.on ? await deps.coinFirstLaunches(now - P.watchMs, P.perPass.launches, HASH_VERSION) : [];
  const recentAddresses = new Set(recent.map((c) => c.address));
  /* A coin in both keeps the route's originals beside its own hop (store `coinFirstLaunches`: through the pointer it links). */
  const extraBy = new Map(extra.map((c) => [c.address, c] as const));
  const launches = [
    ...recent.map((c) => {
      const e = extraBy.get(c.address);
      return e === undefined ? c : { ...c, linksThrough: [...c.linksThrough, ...e.linksThrough.filter((t) => !c.linksThrough.some((o) => o.itemId === t.itemId))] };
    }),
    ...extra.filter((c) => !recentAddresses.has(c.address)),
  ];
  /* A linked post older than the window is read by id: only a link may reach it. */
  const known = new Set(posts.map((p) => p.itemId));
  const linkedIds = [...new Set(launches.flatMap((c) => [...c.linksPosts, ...c.linksThrough.map((t) => t.itemId)]))].filter((id) => !known.has(id));
  const matchable = linkedIds.length === 0 ? posts : [...posts, ...(await repo.postsByIds(linkedIds, HASH_VERSION))];
  const noSimilarity = new Map<string, number>();
  const firstLook = launches.map((c) => ({ c, matches: launchMatches(sideOf(c, noSimilarity), matchable, bars) }));
  /* The embedding is compared only where a name or link tied the coin: read what is held, embed what is not. */
  const pairs = firstLook.flatMap(({ c, matches }) => matches.filter((m) => m.evidence.some((e) => e !== 'picture')).map((m) => ({ assetKey: c.assetKey, itemId: m.itemId })));
  const sims = await repo.similarities(pairs, deps.policy.group.image.space);
  const rows: CandidateRow[] = [];
  const wantPictures = new Map<string, string>();
  const watch: { address: string; untilMs: number }[] = [];
  for (const { c, matches } of firstLook) {
    if (matches.length === 0) continue;
    const similarity = new Map(matches.flatMap((m) => {
      const s = sims.get(`${c.assetKey}|${m.itemId}`);
      return s === undefined ? [] : [[m.itemId, s] as const];
    }));
    const final = similarity.size === 0 ? matches : launchMatches(sideOf(c, similarity), matchable, bars);
    for (const m of final) {
      rows.push({ itemId: m.itemId, address: c.address, path: 'launch', evidence: evidenceOf(m), launchedAtMs: c.launchedAtMs, foundAtMs: now });
      if (m.wantsPicture && c.imageUri !== null) wantPictures.set(c.assetKey, c.imageUri);
    }
    watch.push({ address: c.address, untilMs: c.launchedAtMs + P.watchMs });
  }

  /* ── existing: a new post whose coin already trades ──────────────── */
  const fresh = posts.filter((p) => !state.existingDone.has(p.itemId)).slice(0, P.perPass.posts);
  const ex = await existingRows(deps, repo, state, fresh, now);
  const existing = ex.existing;
  rows.push(...ex.rows);
  watch.push(...ex.watch);
  /* ★ THE COINS THAT LINK A POST (store `launchesLinking`). A coin launched within a minute of its post
     was matched only while the judge had not yet answered for the post, and never again: 28-29 Oct,
     $DMnMwU linked a post the judge called coinable 41 minutes after we saw the coin and ran to $285k
     sixteen hours later, never the post's candidate. Each post new to this pass, and every
     `LINK_RECHECK_MS` every post of the window (a coin we start charting later), meets the coins whose
     own link names it, by the launch path's own rule (`launchMatches`); a pair already a candidate is
     left as it is, its ties and its watch untouched. 22-29 Oct: about 105 pairs a week, 6 of them
     coins that ran past $25k. */
  if (repo.launchesLinking !== undefined) {
    const recheck = now - state.linkingAt >= LINK_RECHECK_MS;
    const these = recheck ? posts : fresh;
    if (recheck) state.linkingAt = now;
    if (these.length > 0) {
      const linking = await repo.launchesLinking(these.map((p) => p.itemId), P.perPass.launches, HASH_VERSION);
      if (linking.length > 0) {
        const had = new Set([...rows, ...(await repo.candidatesOf(these.map((p) => p.itemId)))].map((r) => `${r.itemId}|${r.address}`));
        for (const c of linking) {
          for (const m of launchMatches(sideOf(c, noSimilarity), these, bars)) {
            if (!m.evidence.includes('link') || had.has(`${m.itemId}|${c.address}`)) continue;
            had.add(`${m.itemId}|${c.address}`);
            rows.push({ itemId: m.itemId, address: c.address, path: 'launch', evidence: evidenceOf(m), launchedAtMs: c.launchedAtMs, foundAtMs: now });
            watch.push({ address: c.address, untilMs: now + P.watchMs });
          }
        }
      }
    }
  }
  /* A post that left the window is forgotten, so the set stays the window's size. */
  const inWindow = new Set(posts.map((p) => p.itemId));
  for (const id of state.existingDone) if (!inWindow.has(id)) state.existingDone.delete(id);

  await repo.upsertCandidates(rows, now);
  for (const until of new Set(watch.map((w) => w.untilMs))) {
    const ok = await repo.watch(watch.filter((w) => w.untilMs === until).map((w) => w.address), 'one_coin', now, until);
    if (!ok && !state.watchMissingSaid) {
      state.watchMissingSaid = true;
      deps.log.warn('trade feed watch list not there yet (0112); candidates are judged on market readings', {});
    }
  }
  /* Only now: a pass that failed before its candidates were written leaves its launches to the next (`launchesSinceMs`). */
  state.matchedAt = now;
  if (deps.embed !== undefined && wantPictures.size > 0) {
    const missing = await repo.unembedded([...wantPictures.keys()], deps.policy.group.image.space);
    const due = [...wantPictures].filter(([k]) => missing.has(k)).slice(0, P.perPass.embeds).map(([assetKey, uri]) => ({ assetKey, uri }));
    if (due.length > 0) {
      try {
        await deps.embed(due);
      } catch (e) {
        deps.log.error('one coin: pictures not embedded; those coins are compared by hash only', { err: errorText(e) });
      }
    }
  }

  /* ── decide: every open post and its narratives ──────────────────── */
  const open = await repo.openCandidates(now - P.watchMs, P.perPass.subjects);
  const byPost = new Map<string, CandidateRow[]>();
  for (const r of open) byPost.set(r.itemId, [...(byPost.get(r.itemId) ?? []), r]);
  const narratives = await repo.narrativesOf([...byPost.keys()]);
  const memberRows = await repo.candidatesOf([...new Set([...narratives.values()].flat())].filter((m) => !byPost.has(m)));
  const allRows = [...open, ...memberRows];
  const addresses = [...new Set(allRows.map((r) => r.address))];
  const [{ trades, watched, market, measuring }, feedAt, fit] = await Promise.all([
    factsOf(repo, addresses, now, { marketSinceMs: now - P.postWindowMs - P.watchMs, trades: true, hoursSinceMs: null }),
    repo.tradeFeedAt(),
    repo.appliedFit(),
  ]);
  const running = trades !== null && feedAt !== null && now - feedAt <= P.tradeFeedFreshMs;
  /* ★ Our candles over the readings (withCandleCaps), read at most once a `readEveryMs`; a failed read keeps the readings. */
  if (P.candles.on && deps.candleCaps !== undefined && (state.candleCaps === null || now - state.candleCaps.atMs >= P.candles.readEveryMs)) {
    try {
      state.candleCaps = { atMs: now, caps: await deps.candleCaps(addresses.filter((a) => a.endsWith(LAUNCHPAD_SUFFIX)), now - P.postWindowMs - P.watchMs) };
    } catch (e) {
      state.candleCaps = { atMs: now, caps: new Map() };
      deps.log.error('one coin: our candles were not read; the pick is judged on readings this minute', { err: errorText(e) });
    }
  }
  const flagged = await withFrozenPrices(repo, allRows, market);
  const ruled = P.candles.on && state.candleCaps !== null ? withCandleCaps(flagged, state.candleCaps.caps, now, P.candles.freshMs) : flagged;
  /* ★ The trades' caps in dollars (withDollarCaps): never a stale reading's when the trades are live. */
  const solUsd = trades === null ? null : solPriceOf(trades, market);
  const tradesUsd = trades === null ? null : withDollarCaps(trades, market, solUsd);
  const ruleBars = oneCoinBars(P, fit);
  const judgeOn = (bars: OneCoinBars) => (rs: readonly CandidateRow[], prev: StoredPick | undefined, facts?: { trades: ReadonlyMap<string, TradeRollup> | null; watched: ReadonlySet<string>; market: ReadonlyMap<string, MarketFacts>; measuring?: ReadonlySet<string> | null }): OneCoinOutcome =>
    facts === undefined
      ? pickOneCoin(contendersOf(rs, running ? tradesUsd : null, watched, ruled, tradesUsd, measuring), holderOf(prev), now, running, bars)
      : pickOneCoin(contendersOf(rs, running ? facts.trades : null, facts.watched, facts.market, facts.trades, facts.measuring ?? null), holderOf(prev), now, running, bars);
  /* ★ The owner's coin for a name wins every judgement of its posts and narratives (owner-name-coin.ts), the sweeps' too. */
  const judge = withOwnerCoin(judgeOn(ruleBars), now);
  /* ★ A post the owner made a coin call on keeps the hand-over bar it had before policy.v238 (`handOverRatio`,
     the refit's where one is applied): the lower switch bar was approved for our own picks, not to move his. */
  const judgeCalled = judgeOn({ ...ruleBars, switchRatio: ruleBars.handOverRatio });
  /* ★ The owner's coin call stands: his posts are judged without the stated-name tie. */
  const called = deps.ownerCalled === undefined || byPost.size === 0 ? new Set<string>() : await deps.ownerCalled([...byPost.keys()]);
  const withoutStated = (rs: readonly CandidateRow[]): CandidateRow[] => rs.map((r) => (Array.isArray(r.evidence['ties']) && r.evidence['ties'].includes('name_stated') ? { ...r, evidence: { ...r.evidence, ties: r.evidence['ties'].filter((t: unknown) => t !== 'name_stated') } } : r));

  const prevPosts = await repo.picks('post', [...byPost.keys()]);
  /* ★ A pick the runner hand-over wrote is that rule's (work/runner-handover.ts): judged here again on first-hour buying, it would go straight back. */
  const open1 = [...byPost].filter(([id]) => !heldByRunner(prevPosts.get(id)));
  /* ★ The early pick (work/early-pick.ts): a coin made for the post, under $20K and rising five times every rival. Never over his call. */
  let early: readonly EarlyDecision[] = [];
  if (deps.early !== undefined && deps.policy.oneCoin.early.on) {
    try {
      early = await decideEarly(new Map(open1.filter(([id, rs]) => !called.has(id) && ownerCoinOf(rs) === null)), market, prevPosts, deps.early, deps.policy, now);
    } catch (e) {
      deps.log.error('one coin: the early pick failed; the posts are judged as before', { err: errorText(e) });
    }
  }
  const earlyIds = new Set(early.map((d) => d.itemId));
  /* ★ An early pick is held against this rule's "waiting", and its record kept on every later write (early-pick.ts `holdEarly`). */
  /* ★ The race (core match/coin-race.ts): the coins made for the post that broke away together, kept
     on the pick's evidence so the card can offer them all ("See 2 coins"); off, nothing is written. */
  const raceBars = { ...P.race, rugShareOfPeak: P.rugShareOfPeak, creatorDumpShareOfPeak: P.creatorDumpShareOfPeak };
  const byId = new Map(open1);
  const withRace = (w: PickWrite): PickWrite => {
    const rs = byId.get(w.subjectId);
    if (!P.race.on || rs === undefined) return w;
    const racing = racingCoins(contendersOf(rs, running ? tradesUsd : null, watched, ruled), now, raceBars);
    return racing.length === 0 ? w : { ...w, evidence: { ...w.evidence, racing } };
  };
  const judged = open1.filter(([id]) => !earlyIds.has(id)).map(([id, rs]) => pickWrite(id, called.has(id) ? judgeCalled(withoutStated(rs), prevPosts.get(id)) : judge(rs, prevPosts.get(id)), prevPosts.get(id), now, P.mode));
  const launchedOf = new Map(open.filter((r) => r.launchedAtMs !== null).map((r) => [r.address, r.launchedAtMs] as const));
  const ownPicks = [...holdEarly(judged, prevPosts, launchedOf, deps.policy.oneCoin.early.rivalWithinMs), ...early.map((d) => d.write)].map(withRace);

  /* ── the narratives: judged over all their posts' candidates, then one coin for each (narrative-coin.ts) ── */
  const rowsByItem = new Map<string, CandidateRow[]>();
  for (const r of allRows) rowsByItem.set(r.itemId, [...(rowsByItem.get(r.itemId) ?? []), r]);
  /* ★ An app's one narrative (v316) is read every pass, by its id, whether or not a post of it has an open candidate:
     its coin is the app's, not the rule's — judged over its posts' candidates it took whatever copy of the coin was
     launched last (11 Dec: the TwoStrangers narrative stood `waiting` on a copy under the bars while 114 of its
     posts held $TWO). Its posts' candidates are read for their own proof only; no trade is read for them. */
  const appCoins = appNarrativeCoins(deps.policy);
  const appOnly = appCoins.size === 0 || repo.narrativePosts === undefined ? new Map<string, readonly string[]>() : await repo.narrativePosts([...appCoins.keys()].filter((id) => !narratives.has(id)));
  const appRows = appOnly.size === 0 ? [] : await repo.candidatesOf([...new Set([...appOnly.values()].flat())].filter((m) => !rowsByItem.has(m)));
  for (const r of appRows) rowsByItem.set(r.itemId, [...(rowsByItem.get(r.itemId) ?? []), r]);
  const judgedOver = appOnly.size === 0 ? narratives : new Map([...narratives, ...appOnly]);
  const prevNarratives = await repo.picks('narrative', [...judgedOver.keys()]);
  const judgedNarratives = [...judgedOver].map(([id, members]): PickWrite => {
    const prev = prevNarratives.get(id);
    const app = appCoins.get(id);
    if (app !== undefined) return { subjectId: id, address: app.address, outcome: 'picked', decidedAtMs: prev?.outcome === 'picked' && prev.address === app.address ? prev.decidedAtMs : now, evidence: { mode: P.mode, reason: APP_SCREENSHOT, [APP_SCREENSHOT]: app.name, narrativeWide: true, standings: [] }, basis: null };
    const rs = members.flatMap((m) => rowsByItem.get(m) ?? []);
    return pickWrite(id, judge(rs, prev), prev, now, P.mode);
  });
  const { narrativePicks, followers, prevFollowers } = await withNarrativeCoins(deps, judgedNarratives, judgedOver, prevNarratives, ownPicks, prevPosts, rowsByItem, appRows.length === 0 ? allRows : [...allRows, ...appRows], called, earlyIds, (a) => tradesUsd?.get(a)?.capUsd ?? ruled.get(a)?.capUsd ?? null, now, appCoins);
  const followed = new Set(followers.map((w) => w.subjectId));
  /* ★ A post the link fast lane picked after this pass read its picks is not written over with that older view (`fastPicked`). */
  const fastSince = (id: string): boolean => (state.fastPicked.get(id) ?? -Infinity) >= now;
  const postPicks = [...ownPicks.filter((w) => !followed.has(w.subjectId)), ...followers].filter((w) => !fastSince(w.subjectId));
  const changedPosts = await repo.writePicks('post', postPicks, new Map([...prevFollowers, ...prevPosts]), P.mode, now);
  /* An early pick the bundle screen held back was written as waiting: it is not told. */
  early = early.filter((d) => !screen.heldBack.has(d.itemId));
  if (early.length > 0 && deps.early !== undefined) {
    for (const d of early) deps.log.info('early pick', { itemId: d.itemId, address: d.pick.address, capUsd: d.pick.capUsd, ageMs: d.pick.ageMs, riseUsd: d.pick.riseUsd, rivalRiseUsd: d.pick.rivalRiseUsd, rivals: d.pick.rivals, rivalsUnread: d.pick.rivalsUnread, told: (d.write.evidence['earlyPick'] as EarlyRecord).told });
    await tellEarly(early, deps.early, deps.log);
  }

  const changedNarratives = await repo.writePicks('narrative', narrativePicks, prevNarratives, P.mode, now);

  /* ── the rug sweep: a held pick past its hour whose coin crashed ── */
  const swept = await rugSweep(repo, new Set(byPost.keys()), judge, now, P, solUsd);
  if (swept > 0) deps.log.info('one coin: the rug sweep moved held picks whose coin crashed', { changed: swept });
  const offPad = await offLaunchpadSweep(repo, judge, now, P, solUsd);
  if (offPad > 0) deps.log.info('one coin: the launchpad sweep let go of coins that did not launch on the launchpad', { changed: offPad });
  const unbundled = await bundleSweep(deps, repo, state, screen, judge, now, P, solUsd);
  if (unbundled > 0) deps.log.info('one coin: the bundle sweep let go of coins whose holders are one holder', { changed: unbundled });
  const unfrozen = await frozenNarrativeSweep(repo, new Set(judgedOver.keys()), judge, now, P, solUsd);
  if (unfrozen > 0) deps.log.info('one coin: the narrative sweep let go of coins on a frozen price', { changed: unfrozen });
  /* ── the waiting sweep: a post left waiting at its hour's end whose coin ran later ── */
  const unstuck = await waitingSweep(repo, new Set(byPost.keys()), judge, now, P);
  if (unstuck > 0) deps.log.info('one coin: the waiting sweep picked a coin for posts left waiting', { changed: unstuck });

  /* ── hand over: a later coin made for a held post, running now ──── */
  let handovers: readonly Handover[] = [];
  const H = deps.policy.runnerLink.handover;
  if (deps.handover !== undefined && H.on && now - state.handoverAt >= H.everyMs) {
    state.handoverAt = now;
    try {
      handovers = await runnerHandoverPass({
        ...deps.handover,
        candidatesOf: (ids) => repo.candidatesOf(ids),
        /* A post held on the owner's coin for its name is never handed over, as one he called himself. */
        ownerCalled: async (ids) => {
          const own = ownerHeld(await repo.candidatesOf(ids));
          const called = deps.ownerCalled === undefined ? new Set<string>() : await deps.ownerCalled(ids);
          return new Set([...called, ...own]);
        },
        writePicks: (picks, previous, mode, nowMs) => repo.writePicks('post', picks, previous, mode, nowMs),
        policy: deps.policy,
        log: deps.log,
        now: () => now,
      });
    } catch (e) {
      deps.log.error('one coin: the runner hand-over step failed; trying again next time', { err: errorText(e) });
    }
  }

  /* ── the PvP race after a push: a rival catching up with or passing the leading coin ──── */
  let raced = 0;
  const R = deps.policy.runnerLink.pvpRace;
  if (deps.pvpRace !== undefined && R.on && now - state.pvpRace.at >= R.everyMs) {
    state.pvpRace.at = now;
    const B = deps.policy.oneCoin.bundle;
    try {
      const moments = await pvpRacePass({
        ...deps.pvpRace,
        candidatesOf: (ids) => repo.candidatesOf(ids),
        picks: (ids) => repo.picks('post', ids),
        /* A post held on the owner's coin for its name keeps it, as one she called herself (the hand-over's rule). */
        ownerCalled: async (ids) => {
          const own = ownerHeld(await repo.candidatesOf(ids));
          const called = deps.ownerCalled === undefined ? new Set<string>() : await deps.ownerCalled(ids);
          return new Set([...called, ...own]);
        },
        /* Clean by the same reads `gateWrite` trusts: never a bundle, a volume bot, a scam or an unbought coin. */
        /* Its own screen budget: the pass's (`screen`) is spent on the new launches before this step runs, and a
           racer left unread would be left out of the race without a word (as the first pass on 10 Dec did). */
        clean: async (addresses) => {
          if (bundling(deps)) await screenBundles(deps, state, { left: P.bundle.perPass, heldBack: new Set(), failed: 0 }, addresses, now);
          return new Set(addresses.filter((a) => isOwnerCoin(a) || (!readBundled(state, a) && !state.unbought.has(a) && (!bundling(deps) || readClean(state, a, now, B)))));
        },
        writePicks: (picks, previous) => repo.writePicks('post', picks, previous, P.mode, now),
        policy: deps.policy,
        log: deps.log,
        now: () => now,
      }, state.pvpRace);
      raced = moments.filter((m) => m.kind === 'passed').length;
    } catch (e) {
      deps.log.error('one coin: the pvp race step failed; trying again next time', { err: errorText(e) });
    }
  }

  /* ── an app's own screenshot: the app's coin held on every post sharing one ──── */
  let screenshots = 0;
  if (deps.appScreenshot !== undefined) {
    screenshots = await appScreenshotPass({
      ...deps.appScreenshot,
      picks: (ids) => repo.picks('post', ids),
      /* A post held on the owner's coin for its name keeps it, as one she called herself (the hand-over's rule). */
      ownerCalled: async (ids) => {
        const own = ownerHeld(await repo.candidatesOf(ids));
        const called = deps.ownerCalled === undefined ? new Set<string>() : await deps.ownerCalled(ids);
        return new Set([...called, ...own]);
      },
      writePicks: (picks, previous) => repo.writePicks('post', picks, previous, P.mode, now),
      policy: deps.policy,
      log: deps.log,
      now: () => now,
    }, state.appScreenshot);
  }

  const changed = changedPosts + changedNarratives + handovers.length + raced + screenshots;
  const basis = byPost.size === 0 ? null : running ? 'trades' : 'market_readings';
  if (rows.length > 0 || changed > 0) {
    deps.log.info('one coin: launches matched and picks judged', { launches: launches.length, candidates: rows.length, existing, posts: postPicks.length, narratives: narrativePicks.length, changed, basis, mode: P.mode });
  }
  return { launches: launches.length, candidates: rows.length, existing, judged: postPicks.length + narrativePicks.length, changed, basis, handovers, early: early.map((d) => ({ itemId: d.itemId, address: d.pick.address, capUsd: d.pick.capUsd, ageMs: d.pick.ageMs })) };
}

/* ── the link fast lane (Policy.oneCoin.fastLink) ─────────────────────── */

export interface LinkFastResult {
  /** Posts coins linked in the window that were read (coinable, observed). */
  readonly posts: number;
  /** New post-coin pairs made candidates this pass. */
  readonly candidates: number;
  /** Posts judged, and first picks written. */
  readonly judged: number;
  readonly picked: number;
}

/**
 * ★ THE LINK FAST LANE: A COIN THAT LINKS ITS POST IS MATCHED AND JUDGED WITHIN SECONDS, NOT ON THE NEXT FULL PASS.
 *
 * The full pass above matches every launch against every post and runs every sweep, so on a loaded database it took
 * 5-12 minutes (12 Dec: $MOPWHEEL linked @JustinUgochukw4's post at +2 min, was a candidate at +7 and picked at +20,
 * the push at +48). A coin whose own metadata links a post needs none of that: the link is the creators naming their
 * post. Every `fastLink.everyMs` this pass reads the posts coins linked in the last `windowMs` (store
 * `freshLinkedPosts`, by key), and, by the full pass's own steps:
 *   match   each coin linking one of those posts, by `launchMatches` (a link tie only), made a candidate and its trades
 *           watched — the same rows, ties and watch the full pass writes, which then finds them already there;
 *   decide  each such post with no pick yet, on all its candidates, by the same `pickOneCoin` bars, the owner's coin
 *           for its name, the bundle and unbought screens (`passRepo`: the write is gated as every write is), and the
 *           race evidence. Only a PICK is written; waiting is the full pass's to say.
 * Left to the full pass, whole: a post that already holds a pick (hand-overs, rugs and switches need the holder rule's
 * whole view), a post the owner made a coin call on, the narratives (a member post never takes a narrative's coin over
 * its own proof, and a link is proof: core `followsNarrative`), the early pick, and the coins a name or a picture ties. So the fast lane can
 * only make a first pick sooner, never a different one than the full pass would make on the same trades.
 *
 * Shares the full pass's state (its bundle, unbought and scam reads) and repo, so a coin read once is read for both.
 * What breaks if changed carelessly: writing anything but a first pick here. Two writers judging a held post would
 * each start from a holder the other had just moved, and the card would flip between them.
 */
export async function linkFastPass(deps: OneCoinDeps, state: OneCoinState): Promise<LinkFastResult> {
  const P = deps.policy.oneCoin;
  const F = P.fastLink;
  const none: LinkFastResult = { posts: 0, candidates: 0, judged: 0, picked: 0 };
  if (!F.on || deps.repo.freshLinkedPosts === undefined || deps.repo.launchesLinking === undefined) return none;
  const now = deps.now();
  for (const [id, at] of state.fastPicked) if (now - at > P.watchMs) state.fastPicked.delete(id);
  const screen: BundleScreen = { left: P.bundle.perPass, heldBack: new Set(), failed: 0 };
  await readScams(deps, state, now);
  const repo = passRepo(deps, state, screen, now);

  /* ── match: the coins linking the posts linked lately ── */
  const ids = await deps.repo.freshLinkedPosts(now - F.windowMs, now - P.watchMs, F.perPass);
  if (ids.length === 0) return none;
  const posts = await repo.postsByIds(ids, HASH_VERSION);
  if (posts.length === 0) return none;
  const S = deps.policy.runnerLink.stated;
  const statedBars = S.on ? { minVariantLength: deps.policy.postCoin.minVariantLength, genericWords: S.genericWords, withinMs: S.withinMs } : undefined;
  const bars = { launchLeadMs: P.launchLeadMs, postWindowMs: P.postWindowMs, linkMaxAgeMs: P.linkMaxAgeMs, maxHashDistance: P.picture.maxHashDistance, minSimilarity: P.picture.minSimilarity, minVariantLength: deps.policy.postCoin.minVariantLength, ...(statedBars === undefined ? {} : { stated: statedBars }) };
  const linking = (await deps.repo.launchesLinking(posts.map((p) => p.itemId), P.perPass.launches, HASH_VERSION, now - P.watchMs)).filter((c) => now - c.launchedAtMs <= P.watchMs);
  const before = await deps.repo.candidatesOf(posts.map((p) => p.itemId));
  const had = new Set(before.map((r) => `${r.itemId}|${r.address}`));
  const noSimilarity = new Map<string, number>();
  const rows: CandidateRow[] = [];
  const watch = new Map<string, number>();
  for (const c of linking) {
    for (const m of launchMatches(sideOf(c, noSimilarity), posts, bars)) {
      if (!m.evidence.includes('link')) continue;
      watch.set(c.address, c.launchedAtMs + P.watchMs);
      if (had.has(`${m.itemId}|${c.address}`)) continue;
      had.add(`${m.itemId}|${c.address}`);
      rows.push({ itemId: m.itemId, address: c.address, path: 'launch', evidence: evidenceOf(m), launchedAtMs: c.launchedAtMs, foundAtMs: now });
    }
  }
  if (rows.length > 0) await repo.upsertCandidates(rows, now);
  for (const until of new Set(watch.values())) await repo.watch([...watch].filter(([, u]) => u === until).map(([a]) => a), 'one_coin', now, until);

  /* ── decide: those posts with a link coin inside its watch and no pick yet ── */
  const linked = new Set([...before, ...rows].filter((r) => watch.has(r.address)).map((r) => r.itemId));
  if (linked.size === 0) return { ...none, posts: posts.length, candidates: rows.length };
  const prevPosts = await repo.picks('post', [...linked]);
  const called = deps.ownerCalled === undefined ? new Set<string>() : await deps.ownerCalled([...linked]);
  const open = [...linked].filter((id) => prevPosts.get(id)?.outcome !== 'picked' && !called.has(id));
  if (open.length === 0) return { ...none, posts: posts.length, candidates: rows.length };
  const all = await repo.candidatesOf(open);
  const byPost = new Map<string, CandidateRow[]>();
  for (const r of all) byPost.set(r.itemId, [...(byPost.get(r.itemId) ?? []), r]);
  const addresses = [...new Set(all.map((r) => r.address))];
  const [{ trades, watched, market, measuring }, feedAt, fit] = await Promise.all([
    factsOf(repo, addresses, now, { marketSinceMs: now - P.postWindowMs - P.watchMs, trades: true, hoursSinceMs: null }),
    repo.tradeFeedAt(),
    repo.appliedFit(),
  ]);
  const running = trades !== null && feedAt !== null && now - feedAt <= P.tradeFeedFreshMs;
  const flagged = await withFrozenPrices(repo, all, market);
  /* The full pass's candles where it read them lately (never read here: a whole read is the full pass's cost). */
  const ruled = P.candles.on && state.candleCaps !== null && now - state.candleCaps.atMs <= P.candles.freshMs ? withCandleCaps(flagged, state.candleCaps.caps, now, P.candles.freshMs) : flagged;
  const solUsd = trades === null ? null : solPriceOf(trades, market);
  const tradesUsd = trades === null ? null : withDollarCaps(trades, market, solUsd);
  const judge = withOwnerCoin((rs: readonly CandidateRow[], prev: StoredPick | undefined): OneCoinOutcome =>
    pickOneCoin(contendersOf(rs, running ? tradesUsd : null, watched, ruled, tradesUsd, measuring), holderOf(prev), now, running, oneCoinBars(P, fit)), now);
  const raceBars = { ...P.race, rugShareOfPeak: P.rugShareOfPeak, creatorDumpShareOfPeak: P.creatorDumpShareOfPeak };
  const writes: PickWrite[] = [];
  for (const [id, rs] of byPost) {
    if (heldByRunner(prevPosts.get(id))) continue;
    const w = pickWrite(id, judge(rs, prevPosts.get(id)), prevPosts.get(id), now, P.mode);
    if (w.outcome !== 'picked') continue;
    const racing = P.race.on ? racingCoins(contendersOf(rs, running ? tradesUsd : null, watched, ruled), now, raceBars) : [];
    writes.push({ ...w, evidence: { ...w.evidence, fastLink: true, ...(racing.length === 0 ? {} : { racing }) } });
  }
  if (writes.length === 0) return { posts: posts.length, candidates: rows.length, judged: byPost.size, picked: 0 };
  await repo.writePicks('post', writes, prevPosts, P.mode, now);
  const written = writes.filter((w) => !screen.heldBack.has(w.subjectId));
  for (const w of written) state.fastPicked.set(w.subjectId, now);
  for (const w of written) {
    const launched = all.find((r) => r.itemId === w.subjectId && r.address === w.address)?.launchedAtMs ?? null;
    deps.log.info('one coin: link fast lane picked', { itemId: w.subjectId, address: w.address, afterLaunchMs: launched === null ? null : now - launched, basis: w.basis });
  }
  return { posts: posts.length, candidates: rows.length, judged: byPost.size, picked: written.length };
}

/* ── the older-coin fast lane (Policy.oneCoin.fastExisting) ─────────────── */

/**
 * ★ THE OLDER-COIN FAST LANE: A POST NEWLY JUDGED COINABLE WHOSE COIN ALREADY TRADES IS MATCHED AND JUDGED WITHIN
 * SECONDS, NOT ON THE NEXT FULL PASS.
 *
 * The full pass reads its posts when it starts and takes 5 minutes on a loaded day, so a post judged just after it began
 * waited for the next pass to start and then for all of it: $BROK's news post (13 Dec) was judged coinable at 19:44:19,
 * the running pass had read its posts at 19:43:06, the next began at 19:46:53 and wrote the pick at 19:51:58; the coin
 * was $43K at 19:45 and $84K when the card showed it. Every `fastLink.everyMs`, beside the link fast lane, this pass
 * reads the posts judged coinable in the last `fastExisting.windowMs` (store `freshJudgedPosts`, by the judgements' time
 * index) that this process has not matched yet, at most `perPass`, and, by the full pass's own steps:
 *   match   each post to the coins already trading under its names (`existingRows`, the full pass's `existing` step:
 *           the same reads, ties and watch), marking it done so the full pass does not read it twice;
 *   decide  each such post with no pick yet, not owner-called and in no narrative, on all its candidates, by the same
 *           `pickOneCoin` bars, owner's coin, screens (`passRepo`) and race evidence as the link fast lane. Only a PICK
 *           is written; waiting, hand-overs and narratives stay the full pass's.
 * A narrative member is left whole to the full pass: its coin is the narrative's (core `followsNarrative`), and a post
 * judged a minute ago is rarely in one yet.
 *
 * What breaks if changed carelessly: writing anything but a first pick here (see `linkFastPass`), and dropping the
 * `existingDone` mark — the full pass would read every name of the post again, the costliest read it makes.
 */
export async function existingFastPass(deps: OneCoinDeps, state: OneCoinState): Promise<LinkFastResult> {
  const P = deps.policy.oneCoin;
  const F = P.fastExisting;
  const none: LinkFastResult = { posts: 0, candidates: 0, judged: 0, picked: 0 };
  if (!F.on || deps.repo.freshJudgedPosts === undefined) return none;
  const now = deps.now();
  const read = await deps.repo.freshJudgedPosts(now - F.windowMs, now - P.postWindowMs, F.perPass * 4, HASH_VERSION);
  const fresh = read.filter((p) => !state.existingDone.has(p.itemId)).slice(0, F.perPass);
  if (fresh.length === 0) return none;
  const screen: BundleScreen = { left: P.bundle.perPass, heldBack: new Set(), failed: 0 };
  await readScams(deps, state, now);
  const repo = passRepo(deps, state, screen, now);

  /* ── match: the older coins of the posts judged lately ── */
  const { rows, watch } = await existingRows(deps, repo, state, fresh, now);
  if (rows.length > 0) await repo.upsertCandidates(rows, now);
  for (const until of new Set(watch.map((w) => w.untilMs))) await repo.watch(watch.filter((w) => w.untilMs === until).map((w) => w.address), 'one_coin', now, until);

  /* ── decide: those posts with a candidate, no pick yet, no owner call, in no narrative ── */
  const ids = [...new Set(rows.map((r) => r.itemId))];
  if (ids.length === 0) return { ...none, posts: fresh.length };
  const [prevPosts, called, narratives] = await Promise.all([
    repo.picks('post', ids),
    deps.ownerCalled === undefined ? Promise.resolve(new Set<string>()) : deps.ownerCalled(ids),
    repo.narrativesOf(ids),
  ]);
  const inNarrative = new Set([...narratives.values()].flat());
  const open = ids.filter((id) => prevPosts.get(id)?.outcome !== 'picked' && !called.has(id) && !inNarrative.has(id));
  if (open.length === 0) return { ...none, posts: fresh.length, candidates: rows.length };
  const all = await repo.candidatesOf(open);
  const byPost = new Map<string, CandidateRow[]>();
  for (const r of all) byPost.set(r.itemId, [...(byPost.get(r.itemId) ?? []), r]);
  const addresses = [...new Set(all.map((r) => r.address))];
  const [{ trades, watched, market, measuring }, feedAt, fit] = await Promise.all([
    factsOf(repo, addresses, now, { marketSinceMs: now - P.postWindowMs - P.watchMs, trades: true, hoursSinceMs: null }),
    repo.tradeFeedAt(),
    repo.appliedFit(),
  ]);
  const running = trades !== null && feedAt !== null && now - feedAt <= P.tradeFeedFreshMs;
  const flagged = await withFrozenPrices(repo, all, market);
  /* ★ Our own candles for these few coins: an older coin's last reading can be a day old ($BROK's was $7K from the day
     before while it traded at $43K). Read here for this pass's coins only; a failed read keeps the readings. */
  let ruled: ReadonlyMap<string, MarketFacts> = flagged;
  if (P.candles.on && deps.candleCaps !== undefined) {
    const launchpad = addresses.filter((a) => a.endsWith(LAUNCHPAD_SUFFIX));
    try {
      if (launchpad.length > 0) ruled = withCandleCaps(flagged, await deps.candleCaps(launchpad, now - P.postWindowMs - P.watchMs), now, P.candles.freshMs);
    } catch (e) {
      deps.log.error('one coin: older-coin fast lane could not read our candles; judged on readings', { err: errorText(e) });
    }
  }
  const solUsd = trades === null ? null : solPriceOf(trades, market);
  const tradesUsd = trades === null ? null : withDollarCaps(trades, market, solUsd);
  const judge = withOwnerCoin((rs: readonly CandidateRow[], prev: StoredPick | undefined): OneCoinOutcome =>
    pickOneCoin(contendersOf(rs, running ? tradesUsd : null, watched, ruled, tradesUsd, measuring), holderOf(prev), now, running, oneCoinBars(P, fit)), now);
  const raceBars = { ...P.race, rugShareOfPeak: P.rugShareOfPeak, creatorDumpShareOfPeak: P.creatorDumpShareOfPeak };
  const writes: PickWrite[] = [];
  for (const [id, rs] of byPost) {
    if (heldByRunner(prevPosts.get(id))) continue;
    const w = pickWrite(id, judge(rs, prevPosts.get(id)), prevPosts.get(id), now, P.mode);
    if (w.outcome !== 'picked') continue;
    const racing = P.race.on ? racingCoins(contendersOf(rs, running ? tradesUsd : null, watched, ruled), now, raceBars) : [];
    writes.push({ ...w, evidence: { ...w.evidence, fastExisting: true, ...(racing.length === 0 ? {} : { racing }) } });
  }
  if (writes.length === 0) return { posts: fresh.length, candidates: rows.length, judged: byPost.size, picked: 0 };
  await repo.writePicks('post', writes, prevPosts, P.mode, now);
  const written = writes.filter((w) => !screen.heldBack.has(w.subjectId));
  for (const w of written) state.fastPicked.set(w.subjectId, now);
  for (const w of written) deps.log.info('one coin: older-coin fast lane picked', { itemId: w.subjectId, address: w.address, basis: w.basis });
  return { posts: fresh.length, candidates: rows.length, judged: byPost.size, picked: written.length };
}
