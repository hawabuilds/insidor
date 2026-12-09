/**
 * WHERE EACH STAGE'S SUBJECTS COME FROM, AND WHAT HAPPENS AFTER IT DECIDES.
 *
 * Seven `StageWork` implementations, all reading the database and nothing else. No
 * vendor is called from this file and none can be: every input below is either a row
 * we already hold or a typed absence, which is what makes `pnpm db:decide` a real
 * exercise of the write path rather than a mock of one.
 *
 * ── ★ THE RULE THAT DECIDES WHICH STAGES ARE WIRED HERE ──────────────────
 *
 * A stage is wired when every input it cannot be given today has a TYPED ABSENCE and
 * a NAMED VERDICT for that absence. It is left refusing when an absence would have to
 * be spelled as a number.
 *
 * That line is not a convenience, it is the house rule applied to wiring:
 *
 *   `DetectInput.self` is `Baseline | null` and detect() answers a null with
 *   `D1_insufficient_history` → abstain. `QualifyInput.judgement` is `Judgement | null`
 *   and qualify() answers a null with one of four named abstains (Q1, Q11–Q13). `GroupInput.corpus` is
 *   documented "Empty is the honest day-one state". `ResolveInput.venueLabelCounts`
 *   empty is `V4_venue_cold_start` → abstain, which resolve/stage.ts says is "enforced
 *   here rather than remembered". Every one of those is a real, correct, replayable
 *   row that says exactly what we did and did not know.
 *
 *   `RankInput.heat.rateLcbNorm` is a plain `number`. Nothing in core exports the
 *   Gamma-Poisson lower bound that produces it, so wiring RANK today would mean typing
 *   a `0` into this file and logging it as a measurement. A zero is a claim; an
 *   absence is not. So RANK refuses, loudly, naming what is missing — see `rank` at
 *   the bottom of this file.
 *
 * Six wired, one refusing, and the refusal is visible in `internal.stage_runs.err`
 * next to real failures rather than in a comment nobody opens.
 *
 * ── WHAT `apply` DOES, AND WHY SOME OF THEM THROW ────────────────────────
 *
 * `apply` is the side effect, and `applied_at` means "the side effect actually
 * succeeded". So an `apply` that does nothing must only mark a row applied when there
 * was genuinely nothing to do. Each one below therefore asks a single question — does
 * this verdict owe the world an action? — and:
 *
 *   no action owed   → returns, the row is marked applied, and that stamp is true.
 *   action owed, and the artefact to write it to does not exist yet
 *                    → throws NotImplemented, naming the artefact. The decision row
 *                      STANDS with `applied_at IS NULL`, which is exactly the state
 *                      `decisions_unapplied_idx` indexes and `PgDecisionRepo.unapplied`
 *                      selects. The gap reports itself through the repair queue the
 *                      log-then-act asymmetry was built to create.
 *
 * Marking those applied instead would be the one lie this table has no defence
 * against: every other falsehood is caught by a CHECK, and "the effect happened" is
 * not checkable from inside the database.
 */

import { candidateId, pairId } from '@insidor/contracts/ids.ts';
import type { ItemId, StoryId } from '@insidor/contracts/ids.ts';
import type { CounterSet, Decision, Item, ItemOrigin, Millis, Observation, Policy } from '@insidor/contracts';
import type { Meter } from '@insidor/contracts/ports/meter.ts';
import type { PlatformRegistry } from '@insidor/platform-registry';
import type { JudgementRepo } from '@insidor/contracts/ports/store.ts';
import type { BackfilledPost, PgBackfillRepo, PgImageEmbeddingRepo, PgPostJudgementRepo } from '@insidor/store';
import type { Story } from '@insidor/contracts/story.ts';
import {
  afterMembership,
  joinMember,
  joinTarget,
  latestCounters,
  observationsFrom,
  owesASeed,
  presentationFor,
  nameKey,
  rankByVelocity,
  rereadAllowanceUsd,
  searchDayStart,
  seedStory,
  track,
  withNameCarriers,
  type PictureInputs,
} from '@insidor/core';
import type {
  PgAssetRepo,
  PgAuthorRepo,
  PgDecisionRepo,
  PgItemRepo,
  PgObservationRepo,
  PgStoryRepo,
} from '@insidor/store';

import type {
  AdmitInput,
  DetectInput,
  GroupInput,
  Logged,
  QualifyInput,
  RankInput,
  ResolveInput,
  StageWork,
  TrackInput,
} from '../loop.ts';
import { errorText, type Logger } from '../log.ts';
import { NotImplemented } from '../not-implemented.ts';
import { judgeStories, type JudgingDeps } from './judge.ts';
import { checkPair, type PairCheckDeps } from './image-pairs.ts';
import { climbingNoPace, fastestClimbers, judgedYesUnshown, mayClimb, offFeedTooOld, offForYouPerPostTooOld, REST_TIER, rereadTier, rereadsThatFit, staleUnpassed, worthRereading, type RereadTier } from './track-gate.ts';
import { pickPaidReads } from './paid-reads.ts';
import { heldDecisionReads } from './decision-log-cache.ts';

/** The source held to the short-video growth window (Policy.rising.shortVideoFastWindowMs), as score-posts.ts names it. */
const SHORT_VIDEO_SOURCE = 'tiktok';
import { noteRereads, type GoneDeps } from './gone-posts.ts';
import { sourceHandles } from './handle-cache.ts';

/* ── operational constants ────────────────────────────────────────────────
   Cadences, page sizes and lookbacks — how much is fetched, never what is decided.
   Every threshold a verdict turns on is in Policy and is hashed into the row; nothing
   here changes an outcome, so these literals are allowed to sit in a service and would
   not be allowed to sit in core. */

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;
const MS_PER_DAY = 24 * MS_PER_HOUR;

/**
 * How many extra rows a pull fetches before filtering out the ones this stage has
 * already decided.
 *
 * A page of subjects is read from `public`, then narrowed by
 * `PgDecisionRepo.decidedSubjects`. Without overscan a page that happens to be all
 * already-decided returns nothing and the loop stalls on a backlog it can see. Four is
 * a guess about how much of a page is typically stale and is safe to change: it costs
 * a wider read and cannot change any verdict.
 */
const PULL_OVERSCAN = 4;

/**
 * How far back each stage's pull reaches for candidate subjects.
 *
 * Presentation-style bounds, not judgements. ADMIT's own `maxAgeMin` still rejects
 * anything too old to have lead time left, so widening this cannot admit an item the
 * policy would refuse — it only decides how much is read.
 */
const ADMIT_LOOKBACK_MS = 2 * MS_PER_DAY;
const DETECT_LOOKBACK_MS = 2 * MS_PER_DAY;
const GROUP_LOOKBACK_MS = 2 * MS_PER_DAY;
/** The window the observation series is fetched over, for the stages that difference it. */
const OBSERVATION_WINDOW_MS = 7 * MS_PER_DAY;
/**
 * Room left below a pull's first-seen floor when a decision-log read is bounded by it.
 *
 * No decision about a post predates its first sighting (`first_seen_at` is never
 * overwritten), so a read bounded by the oldest first sighting in a pull returns what an
 * unbounded one would. The hour covers a clock that disagrees with the database's; it
 * only widens the read.
 */
const DECISION_FLOOR_SLACK_MS = MS_PER_HOUR;
/** Open stories an arriving item is scored against. Bounded by recency, per StoryRepo. */
const GROUP_CANDIDATE_WINDOW_MS = 12 * MS_PER_HOUR;
/**
 * ★ SIZED TO HOLD THE WHOLE WINDOW, NOT A PAGE OF IT. This was 200, newest first — and
 * since nearly every post starts a story, 200 stories were the last ~20 minutes of posts,
 * so the 12h window above was 20 minutes in practice and a post an hour after the first one
 * about the same moment never saw it. About 600 posts an hour arrive; 12h is ~7,000 stories.
 * Scoring a pair is a pure in-memory step; the window, not this cap, should be the bound.
 */
const GROUP_CANDIDATE_LIMIT = 10_000;
/**
 * Posts that started a story on their own, re-asked per pass once the judge has named them
 * (see `rehomes` in groupWork). Most posts are judged minutes after GROUP first saw them.
 */
const GROUP_REHOME_PER_PASS = 150;
/**
 * The prompt label of the judge's kind question (score-posts.ts `KIND_PROMPT_LABEL`). Its
 * answers sit in the same table with the kind as the "name", and are never a post's name.
 */
const KIND_PROMPT_LABEL = 'post-kind';

/**
 * The re-read budget one TRACK pass may spend.
 *
 * ★ AN OPERATIONAL NUMBER AND NOT A POLICY ONE, which is worth arguing because it is
 * the sort of number that migrates. `Policy.track` owns the GRID — which tier waits how
 * long, when a tier is demoted, when tracking stops. This owns how many reads this
 * process can afford in one pass of one loop, which is a fact about our vendor bill and
 * our queue depth, not about how fast an item is moving. The two are different
 * questions and folding them together would mean a deploy that halves the batch size
 * silently retunes the tracking policy, with nothing in the decision row saying so.
 *
 * It is spent IN QUEUE ORDER: the Nth item due this pass sees `BUDGET − N` reads left,
 * so backpressure lands on whatever is least overdue. Deterministic, therefore
 * replayable — the alternative, serving whatever a scheduler happened to claim first,
 * makes the survivors a function of process order and destroys replay.
 */
const TRACK_READ_BUDGET = 250;
/** How long one source's batch of re-reads may take before the call is abandoned. */
const TRACK_CALL_DEADLINE_MS = 2 * MS_PER_MINUTE;

/* ── what this module needs from the store ────────────────────────────── */

export interface StageRepos {
  readonly items: PgItemRepo;
  readonly authors: PgAuthorRepo;
  readonly observations: PgObservationRepo;
  readonly stories: PgStoryRepo;
  readonly assets: PgAssetRepo;
  readonly decisions: PgDecisionRepo;
  /** Posts fetched because of a story (0032). Absent: GROUP treats every post as an arrival. */
  readonly backfill?: Pick<PgBackfillRepo, 'ofItems'>;
}

/* ── shared helpers ───────────────────────────────────────────────────── */

/**
 * ★ HOW OFTEN EACH STAGE IS ENTITLED TO DECIDE THE SAME SUBJECT AGAIN.
 *
 * `null` means once, ever. A number means "not again within this interval".
 *
 * The split is not a tuning choice, it is what each stage's question is about:
 *
 *   admit   once — an arrival is admitted once. Re-deciding a day-old item produces
 *           `A3_too_old` for ever, which is noise with a reason code attached.
 *   group   120s — and it is the one entry that is a cadence for a reason other than
 *           its own. See the note below: GROUP cannot be deduplicated by subject id
 *           at all, so this is its loop's cadence and nothing more.
 *   track   30s — SHORTER THAN THE FINEST GRID TIER (4 minutes), and that is the
 *           binding constraint. A claim queue polled less often than its shortest
 *           due-interval turns the schedule into a suggestion, and the slip is
 *           largest on the hottest items — exactly the ones the density was bought
 *           for. This is the one stage where "decide once per subject" would be a
 *           silent, total failure: everything ever seen would stop being tracked on
 *           the second pass.
 *   detect  60s — its answer changes when a new reading lands, and readings land on
 *           the track grid.
 *   qualify 120s — its answer changes when a story gains a member.
 *   resolve 60s — its answer changes when a new asset is minted inside the window.
 *
 * Each matches its loop's own cadence in `loops/`, because a loop that woke every
 * thirty seconds and then declined to decide anything would be a loop that had been
 * turned off by a constant in a different file.
 *
 * ★ AND THE CAVEAT THAT MAKES THIS FILTER PARTIAL FOR TWO STAGES, WHICH IS WORTH
 * KNOWING BEFORE SOMEBODY TRUSTS IT.
 *
 * The filter compares the id a `pull` iterates against `internal.decisions.subject_id`.
 * For five stages those are the same string. For two they are not, because the subject
 * of the decision is not the subject of the pull:
 *
 *   GROUP pulls ITEMS and writes `subjectKind: 'pair'` with `pairId(item, story)` —
 *   "is this item part of THAT story" is a question about a pair, and a row keyed by
 *   the item alone could not say which candidate it was about. So an item that joined
 *   is invisible to this filter and is re-decided every pass.
 *
 *   RESOLVE pulls STORIES and writes `candidateId(story, asset)` whenever a candidate
 *   survives, for the same reason.
 *
 * That is not a defect in the id scheme — the pair id is right, and `PairId`'s own
 * comment explains that deriving it from its two halves is what makes a re-decision
 * recognisable as a re-decision. It means the DURABLE filter for GROUP is membership
 * ("is this item already in a story") and for RESOLVE is the story→asset link. GROUP's
 * is applied in `groupWork.pull`, now that its `apply` writes members. RESOLVE's link
 * does not exist yet, so RESOLVE still re-decides on its cadence and its rows
 * accumulate. Matching on an id PREFIX would work and is deliberately not done: it
 * would couple this file to the log's string format, which is exactly the coupling the
 * label pipeline is warned off.
 */
const REDECIDE_AFTER_MS: Readonly<Record<string, number | null>> = {
  admit: null,
  group: 120_000,
  track: 30_000,
  detect: 60_000,
  qualify: 120_000,
  resolve: 60_000,
};

/**
 * The subjects on this page this stage is entitled to decide right now.
 *
 * ★ THIS IS WHAT MAKES A PASS RE-RUNNABLE WITHOUT MAKING IT INERT. `pnpm db:decide`
 * is meant to be run twice in a row on a laptop; without this the second run writes a
 * second identical row for every subject, and the log stops being a record of
 * decisions and becomes a record of how many times somebody ran a script. With it
 * applied too broadly the opposite happens and TRACK stops tracking. `REDECIDE_AFTER_MS`
 * above is where the two are balanced, per stage, with the reason attached.
 *
 * It is NOT a uniqueness constraint and must not become one. Re-deciding a subject is
 * legitimate and expected, and a correction is a new row because the table is
 * append-only. This only says "not again yet".
 */
async function undecided<T>(
  repos: StageRepos,
  stage: Decision['stage'],
  subjects: readonly T[],
  idOf: (subject: T) => string,
  limit: number,
  now: Millis,
  /** For a once-ever stage: no decision about these subjects can be older than this. */
  floor: Millis | null = null,
): Promise<readonly T[]> {
  const after = REDECIDE_AFTER_MS[stage] ?? null;
  const decided = await repos.decisions.decidedSubjects(
    stage,
    subjects.map(idOf),
    after === null ? floor : now - after,
  );
  const fresh: T[] = [];
  for (const subject of subjects) {
    if (decided.has(idOf(subject))) continue;
    fresh.push(subject);
    if (fresh.length >= limit) break;
  }
  return fresh;
}

/** The newest reading of any counter, or first sight when nothing has been read. */
function lastReadAt(item: Item, observations: readonly Observation[]): Millis {
  let newest = item.firstSeenAt;
  for (const o of observations) if (o.capturedAt > newest) newest = o.capturedAt;
  return newest;
}

/** The newest measured views-per-minute on a post, or null when none has been measured. */
function latestViewRate(observations: readonly Observation[]): number | null {
  let newest: Observation | null = null;
  for (const o of observations) {
    if (o.kind !== 'reach' || o.rate.kind !== 'measured') continue;
    if (newest === null || o.capturedAt > newest.capturedAt) newest = o;
  }
  return newest !== null && newest.rate.kind === 'measured' ? newest.rate.perMin : null;
}

/**
 * Consecutive newest-first READINGS that produced no usable rate.
 *
 * A streak, not a count: `flatReadsToDemote` is about a RUN of silence, because one
 * censored reading in the middle of a live series is a hiccup and three in a row is
 * the source having changed shape under us. Counting all of them instead would demote
 * an item for something that stopped happening an hour ago.
 *
 * ★ A READING IS EVERY COUNTER CAPTURED AT ONE INSTANT, not one observation row. This used
 * to count rows, and a post's first read writes one row per counter — six on X — every one
 * censored `no_prior` because there is nothing yet to difference against. That single read
 * counted as six flat reads, past `flatReadsToDemote`, and every post was demoted a tier
 * the moment it was first read. A reading with any measured rate ends the streak, and so
 * does a first reading: `no_prior` is the absence of a past, not evidence of silence.
 */
function censoredStreak(observations: readonly Observation[]): number {
  const readings = new Map<number, Observation[]>();
  for (const o of observations) readings.set(o.capturedAt, [...(readings.get(o.capturedAt) ?? []), o]);
  const newestFirst = [...readings.entries()].sort((a, b) => b[0] - a[0]);

  let streak = 0;
  for (const [, rows] of newestFirst) {
    if (rows.some((o) => o.rate.kind === 'measured')) break;
    if (rows.some((o) => o.rate.kind === 'censored' && o.rate.reason === 'no_prior')) break;
    streak += 1;
  }
  return streak;
}

/* ── ADMIT ────────────────────────────────────────────────────────────── */

/**
 * ★ WHY `pull` READS `public.item` RATHER THAN CALLING DISCOVERY.
 *
 * In production ADMIT's subjects arrive from a platform adapter's `discover()`, and
 * the item is persisted on the way past. Here they are read back out of the table
 * that discovery already filled, which changes nothing about the decision: ADMIT
 * scores an `Item`, and an `Item` is an `Item` whether it arrived a second ago over a
 * socket or a day ago through the seed. What it does change is that this path needs no
 * key, no quota and no network — so the write path is exercisable on a laptop, which
 * is the whole point of `pnpm db:decide`.
 *
 * The consequence is that ADMIT's own side effect — persisting the item — has already
 * happened before the decision is taken. See `apply` below.
 */
function admitWork(repos: StageRepos, policy: Policy): StageWork<AdmitInput> {
  /* The bar and the day's admission count, held ten minutes: see decision-log-cache.ts. */
  const held = heldDecisionReads(repos.decisions);
  return {
    async pull(limit, ctx) {
      const now = ctx.now();
      const page = await repos.items.admittedSince(
        now - ADMIT_LOOKBACK_MS,
        limit * PULL_OVERSCAN,
      );
      /* "Ever admitted" bounded by the lookback: every post on this page was first seen
         inside it, and nothing is decided about a post before it is seen. */
      const items = await undecided(repos, 'admit', page, (i) => i.itemId, limit, now,
        (now - ADMIT_LOOKBACK_MS - DECISION_FLOOR_SLACK_MS) as Millis);
      if (items.length === 0) return [];

      const authors = await repos.authors.byKeys(items.map((i) => i.authorKey));

      /* ★ THE BAR IS A QUANTILE OF WHAT WE ACTUALLY SCORED, NOT A CONSTANT.
         admit/stage.ts: "A typed score floor drifts out of calibration the moment
         volume moves, and cannot be compared across sources at all." So it is read
         back off the log, and when the log has nothing to say — day one, which is
         today — it falls to `quantileFloor`, which is a bar somebody chose rather
         than a zero that would admit everything. Clamped both ways so one strange
         night cannot open or shut the gate. */
      const measured = await held.scoreQuantile(
        'admit',
        now - MS_PER_DAY,
        policy.admit.quantile,
      );
      const admissionBar = Math.min(
        Math.max(measured ?? policy.admit.quantileFloor, policy.admit.quantileFloor),
        policy.admit.quantileCeiling,
      );

      /* The tracking budget, as a count of today's admissions. It is a query over the
         decision log and not a counter in memory, because a counter in memory resets
         on every deploy and a counter in its own table is a second thing to keep in
         step with the first. */
      const admittedToday = await held.countSince(
        'admit',
        'pass',
        now - MS_PER_DAY,
      );
      const budgetExhausted = admittedToday >= policy.admit.dailyAdmitTarget;

      return items.map((item) => ({
        item,
        author: authors.get(item.authorKey) ?? null,
        /* ★ NULL, NOT ZERO, AND THE DIFFERENCE IS THE WHOLE FEATURE. Carrier
           acceleration is "how fast this item's carriers are spreading relative to
           their own trailing rate" — the one strong signal available at ZERO
           engagement, which is where lead time is made. It is computed by the carrier
           index, which accrues daily document frequency forward only and has nothing
           in it yet (`internal.term_daily` is empty). A zero here would say the
           carriers are spreading at exactly their trailing rate, which is a
           measurement; we have not measured anything. */
        carrierAcceleration: null,
        admissionBar,
        /* We found this item BY its id, so there is no second source id to have
           already admitted it under. The cross-source duplicate check needs a
           fingerprint lookup across sources, which the carrier index will answer once
           it holds anything. False is the honest answer to "have we seen this exact
           item under another id" when we have looked and the answer is no. */
        alreadyAdmitted: false,
        /* An empty suppression roster is EMPTY, not missing. There is no roster table
           and no account has ever been suppressed, so "is this account suppressed" has
           a real answer and it is no. This is the one place a `false` here is a fact
           rather than a default. */
        authorSuppressed: false,
        budgetExhausted,
        /* Discovery already happened and its cost was metered wherever it happened.
           Attributing it again to this decision would double-count the spend. */
        costUsd: 0,
      }));
    },

    subjectId: (input) => input.item.itemId,

    /**
     * ADMIT's side effect is persisting the item and its author, and on this path it
     * has already happened — `pull` read them back out of the tables discovery wrote.
     * So there is genuinely nothing left owed, on any verdict, and marking the row
     * applied is true rather than convenient.
     *
     * The one thing a `pass` would additionally owe is a place on the tracking queue.
     * `public.item` has no such column: items.ts says so where `dueForObservation`
     * throws — "there is no next_read_at column to schedule against". Until that
     * column exists the queue IS the decision log, and TRACK's pull below reads it
     * from there, so a pass owes nothing this file can write.
     */
    apply: () => Promise.resolve(),
  };
}

/* ── TRACK ────────────────────────────────────────────────────────────── */

/**
 * What TRACK needs to take a read: the sources, the meter, and whether money may be spent.
 * The same shape as `JudgingDeps`, for the same reason — the effect is a paid call, and the
 * budget is consulted before it, not discovered after.
 */
export interface TrackingDeps {
  readonly platforms: Pick<PlatformRegistry, 'get' | 'has'>;
  readonly meter: Meter;
  readonly mode: 'dry' | 'live';
  readonly log: Logger;
  /** The clock for the call's deadline. The reading's own time comes from the adapter. */
  readonly now: () => Millis;
  /** What a supplier's endpoint has spent since a moment, for `feed.searchDay.rereadDailyUsd`. Absent: no re-read day. */
  readonly spentSince?: (vendor: string, endpoint: string, sinceMs: Millis) => Promise<number>;
  /** Where what each answered re-read said about a post's presence is kept (gone-posts.ts, 0131); absent, nothing is. */
  readonly gone?: GoneDeps;
}

/**
 * Each queued post's `readsAvailable`: the pass's budget less the reads the posts AHEAD of it take,
 * in queue order. `wouldRead` is TRACK's own verdict on the post as it would then stand; a post it
 * would not read (not due, finished, held) takes nothing, so it cannot crowd out a post behind it
 * that is due. Never below zero. Exported for its test; see the call in `trackWork` for why.
 */
export function withPassReads<T extends { readonly readsAvailable: number }>(queue: readonly T[], budget: number, wouldRead: (input: T) => boolean): T[] {
  let read = 0;
  return queue.map((input) => {
    const at = { ...input, readsAvailable: Math.max(budget - read, 0) };
    if (wouldRead(at)) read += 1;
    return at;
  });
}

function trackWork(repos: StageRepos, policy: Policy, tracking: TrackingDeps): StageWork<TrackInput> {
  /* When each source that bills a re-read as a run was last given a batch: see the gate in `pull`. */
  const lastPaidBatch = new Map<string, number>();
  /* The last pull's tier for each post (track-gate.ts `rereadTier`): the order the re-read day is spent in. */
  let tierOf: ReadonlyMap<string, RereadTier> = new Map();
  const tierFor = (itemId: string): RereadTier => tierOf.get(itemId) ?? REST_TIER;
  const work: StageWork<TrackInput> = {
    async pull(limit, ctx) {
      const now = ctx.now();
      /* The posts that are on screen, newest first — see `PgItemRepo.trackable`. */
      /* Back as far as tracking lasts, and no further: a post past `maxTrackedHours` would
         only be pulled to be told it is finished, every thirty seconds. */
      /* And the new catch-all posts still young enough to clear a reach bar by growing, so the
         judge ever sees them — see `rising.watchMinReachPerMinute`. */
      /* ★ FRESH RE-READS (`feed.fresh`, off by default): unjudged catch-all posts keep being re-read
         until `fresh.rereadMaxAgeMs` while their views average `fresh.rereadMinReachPerMinute`, so
         the speed bar (30 to 90 minutes) has readings to fire on. Off: the first half hour at
         `watchMinReachPerMinute`, as before. */
      const fresh = policy.feed.fresh;
      const onScreen = await repos.items.trackable(
        now - policy.track.maxTrackedHours * MS_PER_HOUR,
        limit * PULL_OVERSCAN,
        {
          now,
          since: now - (fresh.enabled ? Math.max(fresh.rereadMaxAgeMs, policy.rising.fypFastWindowMs) : policy.rising.fypFastWindowMs),
          minPerMinute: fresh.enabled ? Math.min(fresh.rereadMinReachPerMinute, policy.rising.watchMinReachPerMinute) : policy.rising.watchMinReachPerMinute,
          judgedSince: now - policy.track.youngWindowMin * MS_PER_MINUTE,
          judgedMinReach: policy.rising.fypEarlyReach,
          /* ★ The short-video source's unjudged posts over its own growth window, at the rate its
             paid re-reads take a post as fast (work/paid-reads.ts picks and caps them). */
          longer: { source: SHORT_VIDEO_SOURCE, since: (now - policy.rising.shortVideoFastWindowMs) as Millis, minPerMinute: policy.track.paidFastMinReachPerMinute },
          /* ★ A found post the judge said yes to, read until it joins For You (track-gate.ts `judgedYesUnshown`). */
          judgedYesSince: (now - policy.track.judgedYesMaxAgeMs) as Millis,
        },
      );
      /* ★ NO PAID READ FOR A POST THAT CAN NEVER BE SHOWN — a firm "no", a failed name test, a
         hidden narrative's unjudged watch post. See work/track-gate.ts for what is kept and
         why: unjudged catch-all posts always are, because their reach decides their judging. */
      const facts = await repos.items.trackingFacts(onScreen.map((i) => i.itemId));
      /* ★ And none for a post past `track.offFeedMaxAgeMs` that is not on For You (track-gate.ts),
         nor, from a source billed per post returned, past `track.offForYouPerPostMaxAgeMs`. The
         short-video source bills by the run and keeps the twelve-hour cut. */
      const billedPerPost = (source: string): boolean =>
        tracking.platforms.has(source as never) && tracking.platforms.get(source as never).capabilities.billing === 'per-item-returned';
      /* ★ A yes not on For You yet is read until it joins, before the rest (track-gate.ts `judgedYesUnshown`). */
      const yes = new Set(onScreen.filter((i) => judgedYesUnshown(i.itemId, i.postedAt, now, facts, policy)).map((i) => i.itemId));
      /* ★ IN TIER ORDER (track-gate.ts `rereadTier`, `track.rereadOrder`): the yeses, then posts on a
         feed and found posts waiting on an answer, then big accounts, then the rest. */
      /* ★ A "NO" CLIMBING FAST (track-gate.ts `climbingNoPace`, `track.fastClimb`): read on, the fastest
         few, so the viral exception's bars see the climb. Readings are fetched only for the posts that
         may be one. */
      const mayBe = onScreen.filter((i) => mayClimb(i.itemId, i.postedAt, now, facts, policy));
      const early = mayBe.length === 0 ? new Map<string, readonly { atMs: number; reach: number | null }[]>() : await repos.items.reachReadings(mayBe.map((i) => i.itemId), (now - policy.track.fastClimb.maxAgeMs) as Millis);
      const paces = new Map(mayBe.flatMap((i) => {
        const pace = climbingNoPace(i.itemId, i.postedAt, early.get(String(i.itemId)) ?? [], now, facts, policy);
        return pace === null ? [] : [[String(i.itemId), pace] as const];
      }));
      const climbing = fastestClimbers(paces, policy);
      const authors = await repos.authors.byKeys([...new Set(onScreen.map((i) => i.authorKey))]);
      const tiers = new Map(
        onScreen.map((i) => [
          String(i.itemId),
          rereadTier(i.itemId, yes.has(i.itemId), authors.get(i.authorKey)?.audience?.value ?? null, facts, policy, climbing.has(String(i.itemId)), i.postedAt !== null && now - i.postedAt <= policy.track.youngWindowMin * MS_PER_MINUTE),
        ] as const),
      );
      tierOf = tiers;
      const worth = onScreen
        .filter(
          (i) =>
            (worthRereading(i.itemId, facts, policy) || climbing.has(String(i.itemId))) &&
            !staleUnpassed(i.itemId, i.postedAt, now, facts, policy) &&
            !offFeedTooOld(i.itemId, String(i.source), i.postedAt, now, facts, policy) &&
            (yes.has(i.itemId) || !offForYouPerPostTooOld(i.itemId, billedPerPost(String(i.source)), i.postedAt, now, facts, policy)),
        )
        /* Stable: the store's order otherwise. TRACK's per-pass reads go in queue order (`readsAvailable`).
           ★ Within a tier, the posts in a feed's live frame first (2026-10-28): tier 1 also holds every found
           post waiting on its answer, thousands, newest first, and the pass takes only `limit` of the queue —
           so Popular's posts and @Theveripost's marsupial on it fell off the end and were not even considered. */
        .sort((a, b) => tierFor(String(a.itemId)) - tierFor(String(b.itemId)) || Number(facts.onFeed.has(b.itemId)) - Number(facts.onFeed.has(a.itemId)));
      /* ★ A SOURCE THAT BILLS EVERY RE-READ AS A RUN is re-read in one run at most every
         `track.paidRunEveryMinutes`, of at most `track.paidReadMaxPosts` posts: its young posts
         growing fast on every run, the rest once their reading is `track.paidReadMinMinutes`
         old (work/paid-reads.ts). Its other posts wait on the reading they have. The clock is
         set only when a run has posts to read, so a pass with nothing due does not hold the
         next one back; a restart may give one extra run. */
      const paidSource = (source: string): boolean =>
        tracking.platforms.has(source as never) && tracking.platforms.get(source as never).capabilities.billing === 'per-run';
      const runDue = (source: string): boolean => now - (lastPaidBatch.get(source) ?? 0) >= policy.track.paidRunEveryMinutes * MS_PER_MINUTE;
      const page = worth.filter((i) => !paidSource(String(i.source)));
      for (const source of new Set(worth.map((i) => String(i.source)).filter((s) => paidSource(s) && runDue(s)))) {
        const mine = worth.filter((i) => String(i.source) === source);
        const read = await repos.observations.seriesForItems(mine.map((i) => i.itemId), now - OBSERVATION_WINDOW_MS);
        /* When each was last asked about, answered or not: a deleted video never answers, and
           clocked by its readings alone it took a place in every run (work/paid-reads.ts). */
        const asked = await repos.decisions.lastAppliedPass('track', mine.map((i) => i.itemId), (now - MS_PER_DAY) as Millis);
        const picked = pickPaidReads(mine.map((item) => ({ item, observations: read.get(item.itemId) ?? [], askedAt: asked.get(item.itemId) ?? null })), now as Millis, policy);
        if (picked.length === 0) continue;
        lastPaidBatch.set(source, now);
        page.unshift(...picked);
      }
      const undecidedItems = await undecided(repos, 'track', page, (i) => i.itemId, limit, now);
      if (undecidedItems.length === 0) return [];

      const series = await repos.observations.seriesForItems(
        undecidedItems.map((i) => i.itemId),
        now - OBSERVATION_WINDOW_MS,
      );
      /* ★ WITHIN A TIER, THE FASTEST GROWING FIRST (2026-10-28). The pass's reads (TRACK_READ_BUDGET) and the
         re-read day are both spent in queue order, and within a tier that order was the store's, newest
         first: @Theveripost's marsupial, climbing 7,000 views a minute at 998k, was held "T2_budget_shed"
         for four hours behind newer, flatter posts. Its latest measured rate now orders it in its tier; a
         post with no measured rate goes after those that have one. */
      const rateOf = new Map(undecidedItems.map((i) => [String(i.itemId), latestViewRate(series.get(i.itemId) ?? []) ?? Number.NEGATIVE_INFINITY] as const));
      const items = [...undecidedItems].sort((a, b) =>
        tierFor(String(a.itemId)) - tierFor(String(b.itemId)) ||
        Number(facts.onFeed.has(b.itemId)) - Number(facts.onFeed.has(a.itemId)) ||
        (rateOf.get(String(b.itemId)) ?? Number.NEGATIVE_INFINITY) - (rateOf.get(String(a.itemId)) ?? Number.NEGATIVE_INFINITY));
      const ids = items.map((i) => i.itemId);

      /* ★ THE STAGE RECOVERS ITS OWN STATE FROM ITS OWN LOG, and that is deliberate.
         The tier an item is on is `scheduledTier` in the vector TRACK logged last
         pass; the lane it was put in is `explore_arm` on the row ADMIT wrote. Keeping
         a mirror of either in `public` would be a second copy of the same fact, free
         to disagree with the first, and the log is the copy that cannot be quietly
         edited. */
      /* Bounded by the oldest first sighting on this page: no decision about a post predates
         it, so the answer is the same and only the partitions that can hold it are read. */
      const floor = (Math.min(...items.map((i) => i.firstSeenAt)) - DECISION_FLOOR_SLACK_MS) as Millis;
      const lastTrack = await repos.decisions.latestForSubjects('track', ids, floor, 'item');
      const lastAdmit = await repos.decisions.latestForSubjects('admit', ids, floor, 'item');

      const probationTier = policy.track.tierMinutes.length - 1;

      /* ★ THE EARLIER BUILD'S SNAPSHOT TIERS: each post's latest measured view rate, ranked
         across everything this pass is tracking. A post with no measured rate has no rank,
         and TRACK keeps it on the middle tier rather than the slowest. */
      const ranks = rankByVelocity(
        items.map((item) => latestViewRate(series.get(item.itemId) ?? [])),
        policy,
      );

      const inputs = items.map((item, index): TrackInput => {
        const observations = series.get(item.itemId) ?? [];
        const previous = lastTrack.get(item.itemId);
        const admitted = lastAdmit.get(item.itemId);

        return {
          item,
          observations,
          lastReadAt: lastReadAt(item, observations),
          /* ★ A NEW ITEM STARTS ON THE TOP TIER AND THE AGE FLOOR SLOWS IT. It used to start
             on probation and climb one tier per read, on the strength of a score that never
             changes after admission — so a minutes-old post was read every 78 minutes, the
             exact window where views move fastest. TRACK's age floor (policy
             `track.ageTierMinutes`) now holds every post to the tier its age allows, so
             starting at the top costs a young post its dense reads and an old one
             nothing: the floor puts it straight onto the slow grid. */
          tier: previous?.features['scheduledTier'] ?? 0,
          /* Null before anything scored it, and null is not zero — schedule.ts holds
             the current tier on a null and would demote on a zero. The score comes
             from ADMIT because that is the last stage to have decided anything about
             this item; when RANK is wired its score is fresher and wins. */
          lastScore: admitted?.score ?? null,
          censoredReadStreak: censoredStreak(observations),
          /* ★ AN INPUT AND NEVER RECOMPUTED HERE, per TrackInput's own doc: the
             lifecycle is built by a hysteresis machine over a series of readings, and
             recomputing it from one pass would be the flapping the hysteresis exists
             to prevent — applied to `T3_terminal`, the one verdict that ends an
             item's history. Null until something durable holds it. */
          lifecycle: null,
          /* The lane assignment made at admission. Never recomputed here: re-drawing
             it would mean an item could leave the holdout, and a hole in the unbiased
             record is the one thing that cannot be repaired later. */
          isHeldBack: admitted?.exploreArm === 'holdout',
          /* Set below, once it is known which posts ahead of this one are read. */
          readsAvailable: TRACK_READ_BUDGET,
          costUsd: 0,
          velocityRank: ranks[index] ?? null,
          /* From the facts read above for the gate: on For You's frame or scroll now. */
          onForYou: facts.onForYou.has(item.itemId),
        };
      });
      /* ★ THE PASS'S READS ARE SPENT BY THE POSTS THAT ARE READ, in queue order (2026-11-24). Every
         post in the queue used to take one of TRACK_READ_BUDGET whether it was due or not: on 23 Nov
         at 21:23 a pass read 29 posts and held 316 "T2_budget_shed", behind 185 that were not due, and
         @bestdevicook's 4chan Zoo post (judged a yes, $JIMMY tied to it, later ~12x) kept its one
         reading of 0 views for hours and never reached For You. Each post now sees the budget less
         the reads the posts ahead of it take, asked of core's own TRACK verdict, so a post that is
         not due costs nothing. The money is unchanged: the paced re-read day (`rereadsThatFit`)
         still caps what is sent. Never below zero: a negative budget is not more exhausted than an
         empty one. */
      /* Asked at a clock read NOW, not the pull's start: on a slow database a reading can land while
         the pull runs, and core refuses a decision about data newer than its own clock (it threw the
         loop into backoff on 24 Nov at 14:31). A post core still refuses is counted as read, so the
         budget errs toward fewer reads, never more, and the pass goes on. */
      const askedAt = ctx.now() as Millis;
      return withPassReads(inputs, TRACK_READ_BUDGET, (at) => {
        try {
          return track(at, policy, { now: askedAt, policyHash: '', seed: `track:${String(at.item.itemId)}` }).verdict === 'pass';
        } catch {
          return true;
        }
      });
    },

    subjectId: (input) => input.item.itemId,

    /**
     * A TRACK `pass` means a read is due and affordable, and the read is the effect. Every
     * other verdict owes nothing: `T6_not_due` and `T2_budget_shed` are holds that resolve
     * by waiting, and `T3_terminal` is the absence of any further read.
     *
     * The reads are taken in `applyAll`, one call per source for the whole pass. This
     * single-subject form exists for the interface and takes a batch of one.
     */
    async apply(input, receipt) {
      const done = await work.applyAll!([{ input, receipt }]);
      if (!done.has(receipt.rowId)) throw new Error('track.apply: the read was not taken this pass');
    },

    /**
     * ★ ONE PRICED, BUDGET-CHECKED CALL PER SOURCE, and a row is carried out only when its
     * read went out. In a dry run the reads are priced and not sent, and the rows wait in
     * the repair queue — a dry run that stamped them would claim a source was contacted.
     * A source with no live adapter, or one the meter refuses, waits the same way.
     *
     * A post the source did not return was still asked about, so its row is carried out
     * with nothing appended: no reading is not a reading of zero, and TRACK's own
     * `T4_unreachable` is how a post that keeps not answering is noticed.
     */
    async applyAll(logged) {
      const done = new Set<string>();
      const due = new Map<string, Logged<TrackInput>[]>();
      for (const entry of logged) {
        if (entry.receipt.decision.verdict !== 'pass') {
          done.add(entry.receipt.rowId);
          continue;
        }
        const source = String(entry.input.item.source);
        due.set(source, [...(due.get(source) ?? []), entry]);
      }

      for (const [source, entries] of due) {
        const sourceId = entries[0]!.input.item.source;
        if (!tracking.platforms.has(sourceId)) {
          tracking.log.warn('no live adapter for this source; its reads wait', { source, reads: entries.length });
          continue;
        }
        const adapter = tracking.platforms.get(sourceId);
        /* In tier order: when the re-read day can take only part of the batch, it takes the front. */
        entries.sort((a, b) => tierFor(String(a.input.item.itemId)) - tierFor(String(b.input.item.itemId)));
        let ids = entries.map((e) => e.input.item.sourceItemId);
        /* A source that addresses a post by URL needs each author's handle; the adapter reads it
           synchronously from this cache, so it is filled from the store first (handle-cache.ts). */
        if (adapter.capabilities.billing === 'per-run') {
          const authors = await repos.authors.byKeys([...new Set(entries.map((e) => e.input.item.authorKey))]);
          sourceHandles.warm(
            source,
            entries.flatMap((e) => {
              const handle = authors.get(e.input.item.authorKey)?.handle;
              return handle === null || handle === undefined ? [] : [[e.input.item.sourceItemId, handle] as const];
            }),
          );
        }
        const estimate = adapter.estimate({ kind: 'observe', sourceItemIds: ids });

        /* ★ THE RE-READ DAY: a source billed per post re-reads within its paced share of the X day, so
           re-reads never take what the searches that find new posts need. An unreadable bill waits. */
        if (tracking.spentSince !== undefined && adapter.capabilities.billing !== 'per-run' && estimate.usd > 0) {
          const now = tracking.now();
          const spent = await tracking.spentSince(estimate.vendor, estimate.endpoint, searchDayStart(now, policy) as Millis).catch(() => null);
          const fits = rereadsThatFit(entries.map((e) => tierFor(String(e.input.item.itemId))), estimate.usd, spent, rereadAllowanceUsd(now, policy), policy);
          if (fits === 0) {
            tracking.log.warn('re-reads paused for the day; the call was not made', { source, reads: ids.length, wouldSpendUsd: estimate.usd, spentUsd: spent });
            continue;
          }
          if (fits < ids.length) {
            /* Only the front of the batch that fits is asked; the rest wait in the repair queue as a paused batch does. */
            const waiting = ids.length - fits;
            const restWaiting = entries.slice(fits).filter((e) => tierFor(String(e.input.item.itemId)) === REST_TIER).length;
            entries.splice(fits);
            ids = ids.slice(0, fits);
            tracking.log.info('re-read day short: the first tiers are read, the rest wait', { source, reads: fits, waiting, restWaiting });
          }
        }

        if (!tracking.meter.mayspend(estimate.vendor, estimate.usd)) {
          const line = tracking.meter.line(estimate.vendor);
          tracking.log.warn('re-reads paused for budget; the call was not made', {
            source,
            reads: ids.length,
            wouldSpendUsd: estimate.usd,
            remainingUsd: line.remainingUsd,
          });
          continue;
        }
        if (tracking.mode === 'dry') {
          tracking.log.info('DRY RUN — re-reads priced, not sent', { source, reads: ids.length, wouldSpendUsd: estimate.usd });
          continue;
        }

        const now = tracking.now();
        let answered: ReadonlyMap<string, CounterSet>;
        try {
          const result = await adapter.observe(ids, {
            capUsd: policy.budget.observeUsdPerDay,
            spentUsd: tracking.meter.spentUsd(estimate.vendor),
            maxCalls: null,
            deadline: (now + TRACK_CALL_DEADLINE_MS) as Millis,
          });
          answered = result.value;
          tracking.log.info('re-reads taken', { source, asked: ids.length, answered: answered.size, usd: result.spend.usd });
        } catch (e) {
          tracking.log.warn('re-reads failed for this source; its rows wait', { source, reads: ids.length, err: errorText(e) });
          continue;
        }

        for (const entry of entries) {
          const counters = answered.get(entry.input.item.sourceItemId);
          if (counters !== undefined) {
            const capturedAt = Math.max(
              ...Object.values(counters).map((c) => c?.observedAt ?? 0),
            ) as Millis;
            await repos.observations.append(
              observationsFrom(entry.input.item.itemId, counters, latestCounters(entry.input.observations), capturedAt, policy.kinetics),
            );
          }
          done.add(entry.receipt.rowId);
        }
        /* What the answer said about each post's presence (gone-posts.ts): no extra call, and a failed read never gets here. */
        await noteRereads(tracking.gone, adapter.capabilities, entries.map((e) => ({ itemId: String(e.input.item.itemId), sourceItemId: e.input.item.sourceItemId })), answered, now);
      }
      return done;
    },
  };
  return work;
}

/* ── DETECT ───────────────────────────────────────────────────────────── */

/**
 * ★ WHY ALL FOUR DERIVED INPUTS ARE NULL, AND WHY THAT IS A DECISION RATHER THAN A
 * SHORTFALL.
 *
 * `fast`, `slow`, `self` and `population` are an EWMA pair and two negative-binomial
 * fits. Every one of them is computed by a function in core — `kinetics/ewma.ts`,
 * `detect/baseline.ts` — and core's barrel deliberately exports twelve names, none of
 * which is a builder for them. Its header says why: "a service that needs a helper
 * directly is a service doing something core should be doing."
 *
 * Folding the EWMAs here would be doing exactly that, and it is the specific failure
 * `features/registry.ts` names — train/serve skew, where the trainer recomputes a
 * feature slightly differently from the server and the model quietly degrades. So this
 * file does not fold them. It passes the nulls, and DETECT answers them with
 * `D4_baseline_unavailable` and `D1_insufficient_history`, both ABSTAIN, both meaning
 * "we did not have what we needed" rather than "this item is quiet".
 *
 * detect/baseline.ts makes the same point about the value rather than the code: "an
 * absent baseline may never be replaced by a fabricated one. `expectation = 0` … makes
 * every count infinitely surprising, so an item with no history alerts on its first
 * reading, forever, on exactly the accounts an adversary creates for free."
 *
 * ★ THE ROWS ARE STILL WORTH WRITING, and this is the part that is easy to miss. The
 * absolute floor is checked BEFORE either baseline, because it is the one gate an
 * adversary cannot open — so a real count that clears or misses
 * `absoluteFloorByKind` produces `D3_below_absolute_floor`, a genuine drop, today,
 * with the count and the floor both in the vector. The stage is not idling; it is
 * running its first gate for real and abstaining honestly at the second.
 *
 * THE NAMED GAP: core needs an input builder — a pure function from an observation
 * series to a `DetectInput` — exported from its barrel. That is one function in core,
 * not a redesign here.
 */
function detectWork(repos: StageRepos): StageWork<DetectInput> {
  return {
    async pull(limit, ctx) {
      const now = ctx.now();
      const page = await repos.items.admittedSince(
        now - DETECT_LOOKBACK_MS,
        limit * PULL_OVERSCAN,
      );
      const items = await undecided(repos, 'detect', page, (i) => i.itemId, limit, now);
      if (items.length === 0) return [];

      const series = await repos.observations.seriesForItems(
        items.map((i) => i.itemId),
        now - OBSERVATION_WINDOW_MS,
      );

      return items.map((item) => ({
        item,
        observations: series.get(item.itemId) ?? [],
        fast: null,
        slow: null,
        self: null,
        population: null,
        costUsd: 0,
      }));
    },

    subjectId: (input) => input.item.itemId,

    /**
     * DETECT has no side effect in any design. Its output IS the row — the burst
     * verdict is consumed by whatever reads the log next, and there is nothing to
     * persist elsewhere. Every verdict marks applied, truthfully.
     */
    apply: () => Promise.resolve(),
  };
}

/* ── GROUP ────────────────────────────────────────────────────────────── */

/**
 * What GROUP reads its picture evidence through. Null when there is no image vendor, judge or
 * store to read it from: GROUP then groups on the free tiers alone, as it always could.
 */
export interface GroupingDeps {
  readonly images: Pick<PgImageEmbeddingRepo, 'bestMatches'>;
  readonly postScores: Pick<PgPostJudgementRepo, 'latest'>;
  readonly storyJudgements: Pick<JudgementRepo, 'latest'>;
  /** The same-subject question for borderline pictures; null when no judge can be asked. */
  readonly pairs: PairCheckDeps | null;
}

function groupWork(repos: StageRepos, policy: Policy, grouping: GroupingDeps | null): StageWork<GroupInput> {
  /* ★ THE BLOCK IS LIVE FOR THE WHOLE PASS. The loop decides and applies one input at a
     time, but every input is built here up front. With a candidate list fixed at pull time,
     two posts of the same moment arriving in the same page would each find nothing, each
     seed a story of their own, and never meet — membership is the durable filter below, so
     the second pass could not repair it. Each input therefore holds the SAME array for its
     origin, and `apply` puts every seeded or grown story back into it before the next
     input is decided. The decision row still records exactly the block it was decided
     against, because the vector is computed at decide time. */
  const blockOf = new WeakMap<GroupInput, Story[]>();
  /* Posts the backfill fetched for one story. Decided against that story alone, and a post
     that does not join it seeds nothing: a backfill finds a story's start, never a new story. */
  const fromBackfill = new WeakSet<GroupInput>();
  /* A post re-asked after the judge named it, with the one-post story it started (`rehomes`
     below). Its block is the live block WITHOUT that story — a post always matches itself. */
  const rehomeOf = new WeakMap<GroupInput, StoryId>();
  /* Every array a story may sit in this pass: the live block per origin, and each re-asked
     post's copy of it. A story that grows or is folded away is updated in all of them. */
  let views: Story[][] = [];

  /**
   * The judge's names for the posts on this page and for the open stories' posts and selves.
   *
   * Post names are every PROPOSED name the judge gave the post, never the kind question's
   * answer ("SPORT" is not a name — see `judgedNames`). A story's own QUALIFY answer adds its
   * name and alternates, for the picture evidence.
   */
  async function pictureNames(items: readonly Item[], open: readonly Story[]) {
    const byItem = new Map<string, readonly string[]>();
    const byStory = new Map<string, readonly string[]>();
    const members = await repos.stories.membersForStories(open.map((s) => s.storyId));
    if (grouping === null) return { byItem, byStory, members };
    const memberIds = [...members.values()].flat().map((m) => m.itemId);
    const named = await repos.stories.judgedNames([...items.map((i) => i.itemId), ...memberIds], KIND_PROMPT_LABEL);
    for (const id of [...items.map((i) => i.itemId), ...memberIds]) byItem.set(id, named.get(id) ?? []);
    const namesOf = (j: { proposedName: string | null; alternateNames: readonly string[] } | undefined): string[] =>
      j === undefined ? [] : [...(j.proposedName === null ? [] : [j.proposedName]), ...j.alternateNames];
    const storyJudged = await grouping.storyJudgements.latest(open.map((s) => s.storyId));
    for (const story of open) {
      const own = namesOf(storyJudged.get(story.storyId)?.judgement);
      const fromPosts = (members.get(story.storyId) ?? []).flatMap((m) => named.get(m.itemId) ?? []);
      byStory.set(story.storyId, [...own, ...fromPosts]);
    }
    return { byItem, byStory, members };
  }

  /** One post's picture evidence against its candidate stories. */
  async function pictureFor(
    item: Item,
    block: readonly Story[],
    names: { byItem: ReadonlyMap<string, readonly string[]>; byStory: ReadonlyMap<string, readonly string[]> },
  ): Promise<{ similarity: Record<string, Record<string, number>>; inputs: PictureInputs }> {
    const similarity: Record<string, Record<string, number>> = {};
    const storyNames: Record<string, readonly string[]> = {};
    const confirmed: Record<string, boolean> = {};
    /* An explicit "not the same subject" also vetoes the post's name carriers for that story
       (match.ts `withoutDeniedNames`): two raccoons both called Jimothy are two stories. */
    const denied: Record<string, boolean> = {};
    const itemNames = names.byItem.get(item.itemId) ?? [];
    for (const story of block) storyNames[story.storyId] = names.byStory.get(story.storyId) ?? [];
    if (grouping === null || block.length === 0) return { similarity, inputs: { itemNames, storyNames, confirmed, denied } };

    const space = policy.group.image.space;
    /* The block is sent only for a post that has a picture vector (Policy.group.image.matchOnlyWithVector). */
    const best = await grouping.images.bestMatches(item.itemId, block.map((s) => s.storyId), space, { onlyWithVector: policy.group.image.matchOnlyWithVector });
    const mine = new Set(itemNames.map(nameKey).filter((n) => n !== ''));
    for (const [storyId, match] of best) {
      similarity[storyId] = { [space]: match.similarity };
      const borderline = match.similarity >= policy.group.image.borderline && match.similarity < policy.group.image.likely;
      const named = (storyNames[storyId] ?? []).some((n) => mine.has(nameKey(n)));
      if (borderline && named && grouping.pairs !== null) {
        const answer = await checkPair(grouping.pairs, match.itemUri, match.memberUri);
        confirmed[storyId] = answer === 'yes';
        denied[storyId] = answer === 'no';
      }
    }
    return { similarity, inputs: { itemNames, storyNames, confirmed, denied } };
  }

  /**
   * A post the backfill fetched for one story: that story is its only candidate, and the post
   * of ours that quoted it is its lineage — "a member quotes this" puts it in the story the
   * same way "this quotes a member" does. Null when the story is gone or no longer open.
   */
  async function backfilledInput(
    item: Item,
    fetched: BackfilledPost,
    open: readonly Story[],
    names: Awaited<ReturnType<typeof pictureNames>>,
  ): Promise<GroupInput | null> {
    const story = open.find((s) => s.storyId === fetched.storyId) ?? (await repos.stories.byId(fetched.storyId));
    if (story === null || story.state !== 'promoted' || story.origin !== item.origin) return null;
    const block = [story];
    const picture = await pictureFor(item, block, names);
    const input: GroupInput = {
      item,
      candidates: block,
      similarity: picture.similarity,
      lineage: fetched.reachedFrom === null ? null : { via: 'reproduction', toItem: fetched.reachedFrom, story: story.storyId },
      corpus: {},
      picture: picture.inputs,
      costUsd: 0,
    };
    blockOf.set(input, block);
    fromBackfill.add(input);
    return input;
  }

  /** Put the story's newest row into every array it sits in, or take it out of all of them. */
  function refreshViews(id: StoryId, next: Story | null, home: Story[] | undefined): void {
    for (const view of home === undefined || views.includes(home) ? views : [...views, home]) {
      const index = view.findIndex((s) => s.storyId === id);
      if (next === null) {
        if (index !== -1) view.splice(index, 1);
      } else if (index !== -1) view[index] = next;
      else if (view === home) view.push(next);
    }
  }

  /** Read the story back after a membership write, add carriers, promote if it clears the bar. */
  async function settle(id: StoryId, item: Item, at: Millis, block: Story[] | undefined): Promise<void> {
    const fresh = await repos.stories.byId(id);
    if (fresh === null) throw new Error(`group.apply: story ${id} vanished after its member was written`);
    const next = afterMembership(fresh, item, policy, at);
    if (next !== fresh) await repos.stories.upsert(next);
    if (block === undefined) return;
    refreshViews(id, next, block);
  }

  return {
    async pull(limit, ctx) {
      const now = ctx.now();
      views = [];
      const page = await repos.items.admittedSince(
        now - GROUP_LOOKBACK_MS,
        limit * PULL_OVERSCAN,
      );

      /* ★ MEMBERSHIP IS GROUP'S DURABLE FILTER, as the note on REDECIDE_AFTER_MS says it
         had to be. A post that already belongs to a story is not asked again — without this
         it would be scored against its own story every pass and, the day a second story
         shared one of its carriers, could land in both. The one exception is `rehomes`. */
      const homes = await repos.stories.storiesOfItems(page.map((i) => i.itemId));

      /* ★ EVERY POST, NOT ONLY WHAT ADMIT LET IN, and that is deliberate. ADMIT answers
         "is this post worth spending money to TRACK" against a day-one bar most new
         posts cannot clear. GROUP spends nothing, and the product's premise is the second
         and third version of a moment — exactly the posts from unknown accounts that a
         tracking budget turns away. Gating GROUP on ADMIT would leave a fresh deployment
         grouping roughly the one post in eight that the explore and holdout lanes let
         through. The money gate for stories is promotion, then the judge's budget. */
      const homeless = page.filter((i) => !homes.has(i.itemId));
      const items = [...(await undecided(repos, 'group', homeless, (i) => i.itemId, limit, now))]
        /* Oldest first, so an original seeds its story before the copies in the same page
           are decided against it. */
        .sort((a, b) => a.firstSeenAt - b.firstSeenAt);

      const open = [...(await repos.stories.openSince(
        now - GROUP_CANDIDATE_WINDOW_MS,
        GROUP_CANDIDATE_LIMIT,
      ))];
      /* ★ A REAL POST IS ONLY EVER COMPARED WITH REAL STORIES, and a seeded post with seeded
         ones. A fixture story may name invented coins; a real post joining one would carry
         that permission onto something a person actually posted. */
      const blocks = new Map<ItemOrigin, Story[]>();
      const blockFor = (origin: ItemOrigin): Story[] => {
        let block = blocks.get(origin);
        if (block === undefined) {
          block = open.filter((s) => s.origin === origin);
          blocks.set(origin, block);
          views.push(block);
        }
        return block;
      };

      /* ★ THE PICTURE AND NAME EVIDENCE, RESOLVED HERE AND HANDED TO CORE AS DATA (core/src/
         group/picture.ts, name-span.ts). The judge's names for every post in play, read once
         for the page; for each post, its best image similarity to each candidate story; and,
         only for a borderline picture whose names already match, the judge's same-subject
         answer — asked once per pair, inside its daily cap. Without an image vendor, a judge
         or any names, every map below is empty and GROUP groups on the free tiers alone. */
      const names = await pictureNames(items, open);
      const named = (item: Item): Item => withNameCarriers(item, names.byItem.get(item.itemId) ?? [], policy);

      /* ★ REHOMES: A POST THAT STARTED A STORY ALONE, ASKED AGAIN ONCE THE JUDGE HAS NAMED IT.
         GROUP decides a post within minutes of finding it; the judge names it only once its
         views clear the bar, usually later. So the second post about a moment found the first
         one still unnamed, and each started a story alone — measured: 775 of 788 stories had
         one post. A one-post story whose post now carries a name its story does not is
         re-asked against every other open story. If it joins one, its own story is folded
         into that one (`merge`, which keeps both ids); if not, its story takes the name, so
         the next post saying it finds it — and so it is not asked again.

         A story of two or more is not re-asked — its posts already agreed on something — but
         it takes its posts' late names here, so a named post re-asked after it can find it.
         That write happens in the pull because no decision is owed for it: it only adds
         carriers its own members already hold, and doing it twice changes nothing. */
      const memberIds = new Set<ItemId>();
      for (const story of open) {
        for (const m of names.members.get(story.storyId) ?? []) {
          if ((names.byItem.get(m.itemId) ?? []).length > 0) memberIds.add(m.itemId);
        }
      }
      const memberItems = await repos.items.byIds([...memberIds]);
      const rehomes: { story: Story; item: Item }[] = [];
      /* Oldest story first, so the earliest post takes the name and a later one folds into
         it — merge.ts's direction, which keeps a story's start where it was. */
      const oldestFirst = [...open].sort((a, b) => a.earliestPostAt - b.earliestPostAt || (a.storyId < b.storyId ? -1 : a.storyId > b.storyId ? 1 : 0));
      for (const story of oldestFirst) {
        if (story.state !== 'candidate' && story.state !== 'promoted') continue;
        const held = new Set(story.carriers.map((f) => `${f.kind}\u0000${f.key}`));
        const late: Item[] = [];
        for (const m of names.members.get(story.storyId) ?? []) {
          const found = memberIds.has(m.itemId) ? memberItems.get(m.itemId) : undefined;
          if (found === undefined) continue;
          const item = named(found);
          if (item.fingerprints.some((f) => !held.has(`${f.kind}\u0000${f.key}`))) late.push(item);
        }
        const first = late[0];
        if (first === undefined) continue;
        if (story.memberCount === 1 && story.state === 'candidate') {
          if (rehomes.length < GROUP_REHOME_PER_PASS) rehomes.push({ story, item: first });
          continue;
        }
        let next = story;
        for (const item of late) next = afterMembership(next, item, policy, now);
        if (next !== story) {
          await repos.stories.upsert(next);
          const index = open.indexOf(story);
          if (index !== -1) open[index] = next;
        }
      }
      if (items.length === 0 && rehomes.length === 0) return [];

      /* ★ THE LINEAGE LOOKUP, WHICH IS WHY IT IS AN INPUT AND NOT SOMETHING THE STAGE
         DOES. GroupInput.lineage's own doc: "`Item.reproductionOf` names an ITEM and
         `Story` carries no member list, so turning 'points at item X' into 'points
         into story S' is a store lookup. A stage that could do a lookup could do a
         fetch." */
      const pointers: ItemId[] = [];
      for (const item of [...items, ...rehomes.map((r) => r.item)]) {
        const target = item.reproductionOf ?? item.rebroadcastOf;
        if (target !== null) pointers.push(target);
      }
      const storyOf = await repos.stories.storiesOfItems(pointers);
      const lineageOf = (item: Item): GroupInput['lineage'] => {
        const reproduction = item.reproductionOf;
        const target = reproduction ?? item.rebroadcastOf;
        const story = target === null ? undefined : storyOf.get(target);
        if (target === null || story === undefined) return null;
        return { via: reproduction !== null ? 'reproduction' : 'rebroadcast', toItem: target, story };
      };

      const fetchedFor = repos.backfill === undefined ? new Map<ItemId, BackfilledPost>() : await repos.backfill.ofItems(items.map((i) => i.itemId));

      /* Rehomes first: a named post folding into an older story should happen before this
         page's new posts are decided, so they meet one story with the name rather than two. */
      const inputs: GroupInput[] = [];
      for (const { story, item } of rehomes) {
        const shared = blockFor(item.origin);
        const block = shared.filter((s) => s.storyId !== story.storyId);
        views.push(block);
        const picture = await pictureFor(item, block, names);
        const input: GroupInput = {
          item,
          candidates: block,
          similarity: picture.similarity,
          lineage: lineageOf(item),
          corpus: {},
          picture: picture.inputs,
          costUsd: 0,
        };
        blockOf.set(input, shared);
        rehomeOf.set(input, story.storyId);
        inputs.push(input);
      }

      for (const arrival of items) {
        const fetched = fetchedFor.get(arrival.itemId);
        if (fetched !== undefined) {
          const input = await backfilledInput(arrival, fetched, open, names);
          if (input !== null) inputs.push(input);
          continue;
        }
        /* The post as GROUP matches it: its own carriers plus the judge's names it says. */
        const item = named(arrival);
        const block = blockFor(item.origin);
        const picture = await pictureFor(item, block, names);

        const input: GroupInput = {
          item,
          candidates: block,
          /* The image space's best similarity per candidate story. A story with no
             pictures, or a post with none, is absent — not consulted, never zero. */
          similarity: picture.similarity,
          lineage: lineageOf(item),
          /* Empty is the honest day-one state, and carriers.ts handles it by weighting
             a carrier the corpus has never seen at FULL strength rather than at zero —
             "A zero default would mean nothing joins until fourteen days of history
             exist." */
          corpus: {},
          picture: picture.inputs,
          costUsd: 0,
        };
        blockOf.set(input, block);
        inputs.push(input);
      }
      return inputs;
    },

    subjectId: (input) => input.item.itemId,

    /**
     * A `pass` is a join and writes a `public.story_member` row. A post no story claimed —
     * `M6`, and also `M3`/`M5`, see `owesASeed` — seeds a new candidate story with itself
     * as the first member. After either, the
     * story is read back and PROMOTED if it now clears the breadth bar — promotion is what
     * QUALIFY, and so the judge, look at, and it happens here because membership is the
     * only thing that can change the answer.
     *
     * The evidence is recomputed from the input by `joinTarget` rather than stored on the
     * decision, and it is checked against the pair the decision names: a mismatch means the
     * input changed between decide and apply, and writing a member then would record a
     * reason nobody decided.
     *
     * A re-asked post (`rehomes`) that joins takes its one-post story with it: the story is
     * merged into the one it joined. One that does not join seeds nothing — it already has a
     * story — and that story takes the post's name carriers instead.
     *
     * `M4_ambiguous_match` and `M9_member_cap` owe nothing: the first waits for a person,
     * the second for room.
     */
    async apply(input, receipt) {
      const { decision } = receipt;
      const at = decision.decidedAt;
      const block = blockOf.get(input);
      const own = rehomeOf.get(input);

      if (decision.verdict === 'pass') {
        const match = joinTarget(input, policy);
        if (match === null || pairId(input.item.itemId, match.story.storyId) !== decision.subjectId) {
          throw new Error(`group.apply: the join for ${decision.subjectId} no longer reproduces`);
        }
        await repos.stories.addMembers([joinMember(input.item, match, at)]);
        if (own !== undefined) {
          await repos.stories.merge(own, match.story.storyId, at);
          refreshViews(own, null, block);
        }
        await settle(match.story.storyId, input.item, at, block);
        return;
      }

      if (own !== undefined) {
        await settle(own, input.item, at, block);
        return;
      }

      if (owesASeed(decision.reason) && !fromBackfill.has(input)) {
        const { story, member } = seedStory(input.item, at);
        await repos.stories.upsert(story);
        await repos.stories.addMembers([member]);
        await settle(story.storyId, input.item, at, block);
      }
    },
  };
}

/* ── QUALIFY ──────────────────────────────────────────────────────────── */

function qualifyWork(repos: StageRepos, judging: JudgingDeps): StageWork<QualifyInput> {
  return {
    async pull(limit, ctx) {
      const now = ctx.now();
      const page = await repos.stories.openSince(
        now - GROUP_CANDIDATE_WINDOW_MS,
        limit * PULL_OVERSCAN,
      );
      const stories = await undecided(repos, 'qualify', page, (s) => s.storyId, limit, now);
      if (stories.length === 0) return [];

      const members = await repos.stories.membersForStories(stories.map((s) => s.storyId));
      const withMembers = stories.map((story) => ({ story, members: members.get(story.storyId) ?? [] }));

      /* ★ THE JUDGE CALL HAPPENS HERE, IN PULL, AND NOWHERE IN CORE. The judgement — or the
         named reason there is none — arrives at QUALIFY as data, which is what keeps the
         stage replayable with no network and no key. See work/judge.ts for who is asked,
         when, and what each absence means. */
      const judged = await judgeStories(
        withMembers,
        async (toAsk) => {
          const ids = toAsk.flatMap((s) => s.members.map((m) => m.itemId));
          const found = await repos.items.byIds(ids);
          return new Map([...found].map(([id, item]) => [String(id), item]));
        },
        judging,
        now,
      );

      return withMembers.map(({ story, members: own }) => {
        const j = judged.get(story.storyId);
        return {
          story,
          members: own,
          /* ★ NULL AND NEVER AN EMPTY JUDGEMENT, which the field's own doc insists on, and
             when null, `unjudged` says which of the four absences it is. */
          judgement: j?.judgement ?? null,
          unjudged: j?.unjudged ?? 'not_asked',
          /* What THIS pass spent. A judgement read back from the record is free now. */
          judgeCostUsd: j?.judgeCostUsd ?? 0,
        };
      });
    },

    subjectId: (input) => input.story.storyId,

    /**
     * A QUALIFY `pass` writes what the story is shown under: the judge's proposed name and
     * the earliest post's own picture, through `setPresentation`. Promotion is not written
     * here — GROUP promotes, and QUALIFY only ever sees promoted stories (`S0` abstains on
     * the rest), so a pass is always about a story that is already on the board.
     *
     * Every other verdict owes nothing. A story QUALIFY drops keeps its quoted title on the
     * board; whether a dropped story should leave the board is RANK's question, not this one.
     */
    async apply(input, receipt) {
      if (receipt.decision.verdict !== 'pass') return;
      const found = await repos.items.byIds(input.members.map((m) => m.itemId));
      await repos.stories.setPresentation(
        input.story.storyId,
        presentationFor(input.judgement, [...found.values()]),
      );
    },
  };
}

/* ── RESOLVE ──────────────────────────────────────────────────────────── */

function resolveWork(repos: StageRepos, policy: Policy): StageWork<ResolveInput> {
  return {
    async pull(limit, ctx) {
      const now = ctx.now();
      const page = await repos.stories.openSince(
        now - GROUP_CANDIDATE_WINDOW_MS,
        limit * PULL_OVERSCAN,
      );
      const stories = await undecided(repos, 'resolve', page, (s) => s.storyId, limit, now);
      if (stories.length === 0) return [];

      /* The chain is asked for rather than named. A chain's name typed into a service
         is the first step of the leak the vocabulary gate stops one layer up, and the
         store already knows which chains it holds. */
      const chains = await repos.assets.chains();

      const inputs: ResolveInput[] = [];
      for (const story of stories) {
        /* ★ RETRIEVAL IS TIME-FIRST AND THE WINDOW IS THE GATES' OWN WINDOW.
           `[earliestPostAt + minLagMs, earliestPostAt + maxLagMs]` is exactly what
           `runGates` re-applies as G2 and G3, so retrieval cannot admit a candidate
           the gates would reject nor hide one they would accept. Symbol never selects
           this set — AssetRepo's own comment calls searching by symbol and then
           filtering by time "the inversion that produces a plausible, wrong,
           expensive answer". */
        const from = story.earliestPostAt + policy.resolve.minLagMs;
        const to = story.earliestPostAt + policy.resolve.maxLagMs;

        const candidates: ResolveInput['candidates'][number][] = [];
        for (const chain of chains) {
          /* ★ THE STORY'S OWN ORIGIN GOES INTO RETRIEVAL, and it is passed rather than
             assumed for the reason the parameter is required at all. This retrieval has
             TWO subjects — a story and the coins it may be compared against — and the
             version of it that named only the coin answered a different question: it
             asked "is this coin observed", which has a constant for an answer, in place of
             "may this coin be compared against this story", which does not.

             What that cost, measured through this loop and read back out of the decision
             log it wrote: every fixture story arrived at the gates with 43 candidates
             where its window held 51–54, and st_pigeon arrived with 0 where its window
             held 2 — logged, permanently, as `V3_no_candidates`. A stage that reports no
             candidates for a subject that had candidates does not merely abstain; it
             freezes a false negative into the append-only table every later recall number
             is computed over, and this file's own comment above calls those abstains "the
             training set".

             The direction is safe in the half that matters. `coinOriginsVisibleTo` gives
             an observed story exactly the list this call used to hardcode, so a fixture
             still cannot reach a real story's candidate set — which is the journey the
             repo method's header calls the furthest a fiction can travel here. */
          const assets = await repos.assets.mintedBetween(
            chain,
            from,
            to,
            policy.resolve.maxCandidates,
            story.origin,
          );
          for (const asset of assets) {
            candidates.push({
              candidateId: candidateId(story.storyId, asset.ref),
              asset,
              venue: asset.venue,
              /* No venue read has been made, so there is no market state. The gates
                 answer that with `G5_transfer_rules_unread` — "an unread rule is not a
                 passed rule" — which is the correct and conservative direction. */
              market: null,
              quote: null,
              /* ★ FALSE, AND THE DISTINCTION IS LOAD-BEARING. `quoteFailed` means the
                 quote is null because OUR vendor failed. Ours did not fail; it was
                 never asked. That keeps `G7_vendor_unavailable` and `G7_unquotable`
                 two different rows, which is the difference between "this asset cannot
                 be traded" and "we could not find out". */
              quoteFailed: false,
              /* All five channels unmeasured. score.ts scores an unmeasured channel as
                 zero without renormalising — that is the SCORE's rule — while the
                 vector keeps the null. Both are correct and they are not the same
                 rule; this file supplies the null and lets each apply its own. */
              signals: {
                symbol: null,
                collisionIdf: null,
                semantic: null,
                image: null,
                declared: null,
              },
            });
          }
        }

        inputs.push({
          story,
          candidates,
          /* ★ EMPTY, AND THAT IS WHY EVERY ROW HERE ABSTAINS. Scores are not comparable
             across venues — the collision statistic depends on that venue's symbol
             density and the time channel on its lag distribution — so a venue's first
             months are read-only until it has `minVenueLabels` adjudicated labels of
             its own. `internal.labels` holds zero. resolve/stage.ts calls this
             "enforced here rather than remembered", and `V4_venue_cold_start` is the
             row that says so. Those abstains are the training set: every one freezes
             the vector a human will later adjudicate against, which is how a venue
             clears its cold start at all. */
          venueLabelCounts: {},
          costUsd: 0,
        });
      }
      return inputs;
    },

    subjectId: (input) => input.story.storyId,

    /**
     * A RESOLVE `pass` owes the story→asset link, and there is nowhere to put it.
     * Verified against all twelve migrations: `public.story` has no asset column,
     * `public.asset` has no story column, and there is no `story_asset` table. The link
     * exists today only as the subject id of the passing row — `story_7f3a|solana:9xQe…`
     * encodes both halves — which is recoverable but couples anything that reads it to
     * the log's string format.
     *
     * So a pass is refused, naming the missing table. Every other verdict owes nothing:
     * `V4_venue_cold_start` is an abstain whose entire purpose is to write the vector
     * down and change nothing.
     */
    apply: (_input, receipt) => {
      if (receipt.decision.verdict !== 'pass') return Promise.resolve();
      return Promise.reject(
        new NotImplemented(
          'resolve.apply — the story→asset link. No `story_asset` projection table ' +
            'exists in any migration; the link lives only inside the passing row’s ' +
            'subject id, and the label pipeline must not have to parse that',
        ),
      );
    },
  };
}

/* ── RANK ─────────────────────────────────────────────────────────────── */

/**
 * ★ THE ONE STAGE THAT REFUSES, AND WHY REFUSING IS THE CORRECT ANSWER.
 *
 * Six of the seven are wired above, every one of them handing some stage a typed
 * absence that the stage has a named verdict for. RANK cannot be wired that way,
 * because its absences have nowhere to live:
 *
 *   `HeatInputs.rateLcbNorm` is a plain `number`, documented "A shrunk, normalised
 *   arrival rate. Never a raw count and never an absolute level", and heat.ts adds
 *   "The shrunk rate is the caller's job. Feeding a raw rate in reintroduces the
 *   small-sample problem this whole design is trying to avoid." The quantity is
 *   `rate_LCB = Gamma⁻¹(0.10 ; a₀ + R(t), b₀ + t)`. Nothing in core exports it.
 *
 *   `HeatInputs.quality` is a plain `number` in [0,1], and which function computes it
 *   is lane-specific — it is the only place the two lanes differ.
 *
 * Wiring RANK today would mean typing `0` into both and logging them as measurements
 * on every row. `rank/extract` writes them into the vector raw, `gate()` recomputes
 * heat from exactly those numbers, and a replay six months from now would read two
 * measured zeroes rather than two absences. That is the failure this repository names
 * in three separate files — a zero is a claim, an absence is not — and there is no
 * `burstMeasured`-style companion flag for either field to carry the truth instead.
 *
 * Note what RANK does provide for its third input: `burstMeasured` exists precisely
 * so the neutral stand-in fed to `heat.burst` cannot be mistaken for a measurement.
 * That is the shape the other two would need before this stage can honestly run.
 *
 * So it throws, and the throw lands in `internal.stage_runs.err` through the ordinary
 * finally path — the skeleton reporting its own gap in the same query that reports a
 * real failure, rather than in a comment nobody opens.
 */
function rankWork(): StageWork<RankInput> {
  const why =
    'rank.pull — HeatInputs.rateLcbNorm and .quality are plain numbers with no null, ' +
    'and nothing in core exports the Gamma-Poisson lower bound or the lane quality ' +
    'that produce them. Wiring this stage today would mean logging two typed zeroes ' +
    'as measurements. Needs a rate_LCB builder exported from core (see ' +
    'features/item.ts) before RANK can write an honest row';

  return {
    pull: () => Promise.reject(new NotImplemented(why)),
    subjectId: () => {
      throw new NotImplemented(why);
    },
    apply: () => Promise.reject(new NotImplemented(why)),
  };
}

/* ── the set ──────────────────────────────────────────────────────────── */

export interface StoreWork {
  readonly admit: StageWork<AdmitInput>;
  readonly track: StageWork<TrackInput>;
  readonly detect: StageWork<DetectInput>;
  readonly group: StageWork<GroupInput>;
  readonly qualify: StageWork<QualifyInput>;
  readonly resolve: StageWork<ResolveInput>;
  readonly rank: StageWork<RankInput>;
}

export function storeWork(
  repos: StageRepos,
  policy: Policy,
  judging: JudgingDeps,
  tracking: TrackingDeps,
  grouping: GroupingDeps | null = null,
): StoreWork {
  return {
    admit: admitWork(repos, policy),
    track: trackWork(repos, policy, tracking),
    detect: detectWork(repos),
    group: groupWork(repos, policy, grouping),
    qualify: qualifyWork(repos, judging),
    resolve: resolveWork(repos, policy),
    rank: rankWork(),
  };
}
