/**
 * WHICH ON-SCREEN POSTS ARE STILL WORTH A PAID RE-READ.
 *
 * `PgItemRepo.trackable` hands TRACK the posts on a feed, the members of promoted stories, the
 * catch-all posts the judge has answered, and young catch-all posts that are growing fast.
 * Some of those can never be shown again whatever their views do, and a re-read of one buys a
 * number nobody will see. This drops them before TRACK decides anything; it never adds a post.
 *
 * Read:
 *   - every post on For You or Popular now (public.rising_row): what is on screen;
 *   - a post the judge passed, or said "yes" to just under its bar — the picture boost can
 *     still put that one on For You (core's `couldPassWithBoost`), and either may yet clear For
 *     You's reach bar, which only a re-read can show;
 *   - a post not judged yet, when a catch-all lane found it (its reach decides whether it is
 *     judged at all) or it sits in a narrative the board shows;
 *   - ★ first of all, a found post the judge said yes to that is not on For You yet, until it joins or
 *     reaches `track.judgedYesMaxAgeMs` (`judgedYesUnshown`), past the three-hour cut below;
 *   - a post the owner called a meme, whatever the judge said: the projector passes it.
 * ★ AND A "NO" CLIMBING FAST (`climbingNoPace`, `track.fastClimb`, policy.v188): a found post the viral
 * exception is for — the judge's no, or a politics or showbiz hold — young, and fast on a reading in
 * its first half hour, is read on to `fastClimb.maxAgeMs`, at most `maxPosts` at once (the caller
 * keeps the fastest), so the viral bars (core viral.ts) see its climb. Without it such a post was
 * read twice before its answer and never again (@PopBase, 25 Oct: +3, +6 and +301 minutes).
 * ★ IN ORDER (`rereadTier`, policy.v183): those yeses; then what is on a feed and the found posts
 * still waiting on their answer; then big accounts and the climbing "no"s; then the rest — mostly narrative members read for
 * their pages. The rest may spend only `track.rereadOrder.restShare` of the paced re-read day, so they
 * can no longer use it up before a yes is read (`rereadsThatFit`).
 * Skipped:
 *   - a post past `track.offFeedMaxAgeMs` from a paid-read source that is on neither For You nor
 *     Popular's live frame (`offFeedTooOld`, below) — whatever else would keep it — and the same
 *     at `track.offForYouPerPostMaxAgeMs` for a source billed per post (`offForYouPerPostTooOld`);
 *   - a post whose newest answer to the post question fails core's per-post rule even with the best
 *     picture match there could be — any "no", a broken name test, a "yes" too far under the bar —
 *     or that a held kind holds (`judge.heldKinds`, NOT_MEME_MATCH among them), or that the owner
 *     called not a meme: the projector shows none of these whatever their views. A post is judged
 *     once and no view count asks again (a re-score follows a prompt change, not growth), so that
 *     answer is final until someone re-scores it, and then this follows the new answer on the next
 *     pass. Measured 24–26 Oct 2026: none of TRACK's 36,386 applied X re-reads came after a "no";
 *     the 1,116 that went to posts now judged no were all taken while they waited for the answer;
 *   - a post not judged and not catch-all whose only narratives the board hides (fewer than
 *     `rising.narrativeMinPassingPosts` passing posts — the projector's own rule, narrative-
 *     rules.ts, applied the same way: no picture boost for a narrative).
 *
 * Its own file because it is a spending rule over facts the store reads, and TRACK's stage
 * (stages.ts) should not grow a second copy of the per-post rule. It calls core's
 * `postScoreReason` rather than restating it, so a change to the bar moves this with it.
 *
 * What breaks if changed carelessly: a post with no judgement must never be treated as a
 * "no" here. Skipping unscored catch-all posts would freeze their views below the reach bar,
 * so they would never be judged — and never reach the feed. That is a lost post, not a saving.
 */

import type { Policy } from '@insidor/contracts/policy.ts';
import { couldPassWithBoost, earlyPace, heldKind, postScoreReason, viralEligible, type ReachLevel } from '@insidor/core';
import type { TrackingFacts, TrackingJudgement } from '@insidor/store';

/** Whether this answer could still put the post on a feed, given the luckiest picture match. */
export function couldStillPass(j: TrackingJudgement, policy: Policy): boolean {
  return couldPassWithBoost(j, policy);
}

/**
 * Whether what was said about this post could still let the projector show it: the owner's call
 * first (it outranks the judge either way), then a held kind, then the judge's answer at the
 * luckiest picture match. Null when nothing was said: not judged is never a "no".
 */
export function answerCanShow(itemId: string, facts: TrackingFacts, policy: Policy): boolean | null {
  const call = facts.ownerCall.get(itemId);
  if (call === 'meme') return true;
  if (call === 'not') return false;
  const j = facts.judged.get(itemId);
  if (j === undefined) return null;
  if (heldKind(facts.kindOf.get(itemId), policy.judge.heldKinds) !== null) return false;
  return couldStillPass(j, policy);
}

/** Whether the board shows this narrative: the projector's rule, without the picture boost. */
function narrativeShown(storyId: string, facts: TrackingFacts, policy: Policy): boolean {
  const members = facts.membersOf.get(storyId) ?? [];
  const passing = members.filter((m) => {
    const j = facts.judged.get(m);
    return j !== undefined && heldKind(facts.kindOf.get(m), policy.judge.heldKinds) === null && postScoreReason(j, policy) === 'passes';
  });
  return passing.length >= policy.rising.narrativeMinPassingPosts;
}

export function worthRereading(itemId: string, facts: TrackingFacts, policy: Policy): boolean {
  if (facts.onFeed.has(itemId)) return true;
  const can = answerCanShow(itemId, facts, policy);
  if (can !== null) return can;
  if (facts.catchAll.has(itemId)) return true;
  return (facts.storiesOf.get(itemId) ?? []).some((s) => narrativeShown(s, facts, policy));
}

/**
 * ★ THE STALE CUT (`feed.fresh.cutStale`, off by default): a post older than `fresh.staleAfterMs`
 * that has not passed the bar (never judged) and is on no feed is not re-read. It is in TRACK only
 * as a member of a promoted narrative, and measured over 2026-10-13 such posts almost never pass:
 * 51 were re-read past six hours, 795 reads, and none reached For You. A post with no time is
 * not shown to be old, so it is kept.
 */
export function staleUnpassed(itemId: string, postedAt: number | null, now: number, facts: TrackingFacts, policy: Policy): boolean {
  const f = policy.feed.fresh;
  if (!f.cutStale || postedAt === null) return false;
  if (now - postedAt <= f.staleAfterMs) return false;
  return !facts.judged.has(itemId) && !facts.onFeed.has(itemId);
}

/** The sources the off-feed cut applies to: the two whose re-reads are paid per post or per run. */
const OFF_FEED_CUT_SOURCES: ReadonlySet<string> = new Set(['x', 'tiktok']);

/**
 * ★ THE OFF-FEED CUT (`track.offFeedMaxAgeMs`, the owner's rule of 2026-10-16): a post from one of
 * the paid-read sources, older than the limit by its post time, that is not on For You (its live
 * frame or its scroll), is not re-read. It overrides every reason above to keep a post, because
 * past that age the six-hour rule keeps a new post off For You and a passing post's reads buy
 * a number no one is shown. A post with no time is not shown to be old, so it is kept.
 *
 * A post in Popular's live frame is kept too: its views are on screen now, and a frozen count
 * there would be shown as current. Measured 2026-10-16 that is about 9 reads a day.
 */
export function offFeedTooOld(itemId: string, source: string, postedAt: number | null, now: number, facts: TrackingFacts, policy: Policy): boolean {
  if (!OFF_FEED_CUT_SOURCES.has(source) || postedAt === null) return false;
  if (now - postedAt <= policy.track.offFeedMaxAgeMs) return false;
  return !facts.onForYou.has(itemId) && !facts.onFeed.has(itemId);
}

/**
 * ★ A YES IS READ UNTIL IT JOINS (`track.judgedYesMaxAgeMs`): a post a lane found whose newest answer
 * passes the per-post rule as it stands (no picture-boost allowance: a real yes), not on For You, and
 * younger than the limit. TRACK pulls it first and the three-hour cut below does not stop it: such a
 * post can only join For You on a reading that shows it clearing the views bar, and the Laura video
 * (20 Oct) sat judged yes with a 47-minute-old reading until it aged out. A post with no time is not
 * shown to be young, so it is not one.
 */
export function judgedYesUnshown(itemId: string, postedAt: number | null, now: number, facts: TrackingFacts, policy: Policy): boolean {
  if (postedAt === null || now - postedAt > policy.track.judgedYesMaxAgeMs) return false;
  if (!facts.catchAll.has(itemId) || facts.onForYou.has(itemId)) return false;
  const call = facts.ownerCall.get(itemId);
  if (call !== undefined) return call === 'meme';
  const j = facts.judged.get(itemId);
  return j !== undefined && heldKind(facts.kindOf.get(itemId), policy.judge.heldKinds) === null && postScoreReason(j, policy) === 'passes';
}

/**
 * Whether this post may be a climbing "no" at all (`track.fastClimb`), before its readings are
 * fetched: on, a found post with a post time inside `maxAgeMs`, not on a feed (read there anyway),
 * not the owner's "not a meme", and an answer the viral exception is for (core `viralEligible`).
 */
export function mayClimb(itemId: string, postedAt: number | null, now: number, facts: TrackingFacts, policy: Policy): boolean {
  const f = policy.track.fastClimb;
  if (!f.on || postedAt === null || now - postedAt > f.maxAgeMs) return false;
  if (!facts.catchAll.has(itemId) || facts.onFeed.has(itemId) || facts.ownerCall.get(itemId) === 'not') return false;
  const j = facts.judged.get(itemId);
  return j !== undefined && viralEligible(j.coinable, facts.kindOf.get(itemId) ?? null, policy);
}

/**
 * ★ THE CLIMBING "NO" (`track.fastClimb`, policy.v188, see the header): its fastest early pace when
 * `mayClimb` and a reading inside `withinMs` of the post averages `minReachPerMinute` or more; else
 * null. The caller keeps the `maxPosts` fastest.
 */
export function climbingNoPace(itemId: string, postedAt: number | null, readings: readonly ReachLevel[], now: number, facts: TrackingFacts, policy: Policy): number | null {
  if (!mayClimb(itemId, postedAt, now, facts, policy)) return null;
  const f = policy.track.fastClimb;
  const pace = earlyPace(readings, postedAt, f.withinMs);
  return pace !== null && pace >= f.minReachPerMinute ? pace : null;
}

/** The fastest `track.fastClimb.maxPosts` of these climbing posts, by pace. */
export function fastestClimbers(paces: ReadonlyMap<string, number>, policy: Policy): ReadonlySet<string> {
  return new Set([...paces.entries()].sort((a, b) => b[1] - a[1]).slice(0, policy.track.fastClimb.maxPosts).map(([id]) => id));
}

/**
 * ★ WHICH RE-READS GO FIRST (`track.rereadOrder`, policy.v183), lowest first:
 *   0  a found yes not on For You yet (`judgedYesUnshown`): only a reading can let it join;
 *   1  a post on a feed now, or one a lane found that has no answer yet — its reach decides
 *      whether it is judged at all — and a yes only the judge's lane found while it is young;
 *   2  a post by an account with at least `bigAccountFollowers` followers, and a "no" climbing fast
 *      (`climbingNoPace`, v188) — the money a viral moment caught fresh is worth;
 *   3  the rest: mostly narrative members read for their pages' views, and answered posts that
 *      could still pass.
 * TRACK pulls and spends in this order, and tier 3 may take only `restShare` of the paced re-read
 * day (`rereadsThatFit`). Measured 24–26 Oct 2026, tier 3 was 46% of TRACK's X re-reads, and with
 * no share of its own it spent the day before the later yeses were read. An unknown follower count
 * is not a big account.
 */
export type RereadTier = 0 | 1 | 2 | 3;
export const REST_TIER: RereadTier = 3;

export function rereadTier(itemId: string, yesUnshown: boolean, followers: number | null, facts: TrackingFacts, policy: Policy, climbing = false, young = false): RereadTier {
  /* ★ A yes only the judge's own lane credited (0142) is read beside the climbers, not first (2026-10-28):
     about 195 such yeses in six hours went ahead of every feed post and Popular's readings went stale —
     the new marsupial's last at 998k, three hours old. The schedule still reads a climbing one often. */
  const judgedOnly = facts.judgedOnly?.has(itemId) === true;
  if (yesUnshown && !judgedOnly) return 0;
  if (facts.onFeed.has(itemId) || facts.onForYou.has(itemId)) return 1;
  /* ★ …BUT WHILE IT IS YOUNG (`track.youngWindowMin`), BESIDE THE FOUND POSTS WAITING ON AN ANSWER (2026-12-09).
     At tier 2 it was read only while the re-read day had money over. On 9 Dec the night's unspent share
     ran out at about 09:30 UTC and from then each pass could pay for ~100 of ~250 due reads: the unjudged
     search posts of tier 1 took them all (230 read in 40 minutes) and 125 young judged yeses waited, 33 of
     37 yeses posted 30–90 minutes before still on their one first reading — none could reach For You,
     whose growth paths need readings in a post's first half hour. In tier 1 it is still behind every post
     on a feed (the sort in stages.ts puts those first), so 2026-10-28's stale Popular cannot come back,
     and among the rest the faster climber is read first. Past the young window it drops back to tier 2. */
  if (yesUnshown && young) return 1;
  if (yesUnshown) return 2;
  if (facts.catchAll.has(itemId) && answerCanShow(itemId, facts, policy) === null) return 1;
  if (climbing) return 2;
  if (followers !== null && followers >= policy.track.rereadOrder.bigAccountFollowers) return 2;
  /* ★ A YES NO LANE FOUND (2026-10-28): held through a coin's link, a quote or a narrative, judged yes and not
     on For You — read beside the climbers, above the narrative pages, so its views can reach the bar
     (@Theveripost's new marsupial: one reading at 5,136 views, then 362k unseen). How often is the schedule's
     own (core track/schedule.ts): a post that keeps climbing is read every few minutes, a flat one slides
     down to the slowest tier, so a dud costs little; past the age cuts above it is not read at all. */
  if (!facts.catchAll.has(itemId) && answerCanShow(itemId, facts, policy) === true) return 2;
  return REST_TIER;
}

/**
 * ★ THE THREE-HOUR CUT (`track.offForYouPerPostMaxAgeMs`, the owner's rule of 2026-10-20): the
 * off-feed cut above, at three hours, for a source billed per post returned — where each re-read
 * is its own charge. The caller says whether this post's source is billed that way (TRACK reads
 * it from the adapter's declared billing), so a source changing how it bills moves with it.
 * Kept, as above: a post on For You (frame or scroll), one in Popular's live frame, and a post
 * with no time, which is not shown to be old.
 */
export function offForYouPerPostTooOld(itemId: string, billedPerPost: boolean, postedAt: number | null, now: number, facts: TrackingFacts, policy: Policy): boolean {
  if (!billedPerPost || postedAt === null) return false;
  if (now - postedAt <= policy.track.offForYouPerPostMaxAgeMs) return false;
  return !facts.onForYou.has(itemId) && !facts.onFeed.has(itemId);
}

/** A read's cost is a float of a float: this much over the allowance still fits (a millionth of a cent). */
const FIT_SLACK_USD = 1e-8;

/**
 * ★ HOW MANY OF A RE-READ BATCH THE RE-READ DAY TAKES (`feed.searchDay.rereadDailyUsd`), the batch in
 * tier order (`rereadTier`, lowest first): each read while the day's bill stays within the paced
 * allowance — and a tier-3 read only while it stays within `restShare` of it — stopping at the first
 * that does not fit; none when the bill cannot be read (null). The allowance is the paced one the
 * caller computed, so this never spends past it, and the last `1 − restShare` of it is kept for the
 * yeses, the posts on a feed, the found posts waiting on an answer and the big accounts.
 */
export function rereadsThatFit(tiers: readonly RereadTier[], usd: number, spentUsd: number | null, allowanceUsd: number, policy: Policy): number {
  if (spentUsd === null || tiers.length === 0) return 0;
  const perRead = usd / tiers.length;
  const restCap = allowanceUsd * policy.track.rereadOrder.restShare;
  let spend = spentUsd;
  let n = 0;
  for (const tier of tiers) {
    if (spend + perRead > (tier === REST_TIER ? restCap : allowanceUsd) + FIT_SLACK_USD) break;
    spend += perRead;
    n += 1;
  }
  return n;
}
