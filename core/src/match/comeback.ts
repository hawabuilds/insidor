/**
 * A COIN THAT COMES BACK WHEN ITS POSTER POSTS AGAIN (Policy.runnerLink.comeback, policy.v308; the owner,
 * 2026-12-10, $LAURA): whether an older coin tied to an author's earlier post woke up after that author's
 * new post — and in which minute, at what cap.
 *
 * Michael Saylor posted "Laura" on 6 Nov and $LAURA ("Laura Sats") was made for that post. A month later he
 * posted again (5 Dec 15:30, "Déjà FUD"): forty-one new coins linked the new post and none passed $12K, while
 * the old $LAURA went from $6K to $16K within ten minutes on 13-20 buys a minute — and on 6 Dec, 48 minutes
 * after another of his posts, from $14K to $29K on 77 buys in a minute, before running to $383K. Nothing tied
 * the old coin to the new post: its link named the 6 Nov post, the judge named the new one "DEJAFUD", and the
 * surge alert wanted two posts tied in two days. The market had already said it was the same story.
 *
 * Its own rule, not the surge's (story-surge.ts): the surge looks at every charted coin and must be strict,
 * because nothing but the buying says a coin matters. Here the author has just posted and the coin is one of
 * theirs, so a much smaller burst is news — and the post, not the coin, is what the moment is about.
 *
 *   baseline  the coin's newest close at or before the new post, no older than `baselineMs`
 *   asleep    at most `maxQuietBuys` buys in the `quietMs` before the post ($LAURA: 8 and 4)
 *   wake      the first minute after the post, within `withinMs`, with `minBuys` buys or more, a close at
 *             `minCapUsd` or more, and at least `riseRatio` times the baseline
 *
 * ★ NO BASELINE, NO COMEBACK. We chart a coin only while something follows it, so a coin with no candle
 * before the post is one we did not watch, not one that slept: in the 3-10 Dec replay those were $3.4M and
 * $480K coins trading all along. A coin we did not see asleep cannot be said to have woken. And a coin busy
 * before the post was already moving: news accounts post every hour, and without `maxQuietBuys` every hour
 * of a busy coin tied to one of their old posts read as a comeback (109 pushes in the week, against 39).
 *
 * ★ THE CLOSE, NOT THE HIGH, as everywhere a cap comes from our candles: a one-minute high is a wick one buy
 * prints (19:46 on 6 Dec: high $36K, close $16K).
 *
 * ★ ONLY A POST THAT COULD HAVE MOVED IT (`comebackPostFits`, policy.v320; the owner, 2026-12-12, $GROKIA). The tie is
 * by author alone, so an account that posts all day always has a post just before any wake of a coin once tied to
 * it: every push of 10-12 Dec was one (@MarioNawfal 358 posts a day, @KodaqSOL 22, @genyrational's Roblox "$Man"
 * post for $GROKIA, which an Elon repost had moved). The new post is weighed only when its author posted at most
 * `maxAuthorPosts` stored posts in the day up to it, and its own words name no other coin. Saylor's $LAURA posts
 * had 2-7.
 *
 * What breaks if changed carelessly: measuring the rise against the coin's all-time or recent high instead of
 * its cap at the post. $LAURA's 7-hour high on 6 Dec ($24K) would have held the alert until $49K; the
 * question is whether the new post moved the coin, so the baseline is the moment of the post.
 */

import type { AttentionPolicy } from '@insidor/contracts/policy.ts';

import { addressesIn, cashtagsIn } from '../qualify/attention.ts';

/** One minute of the coin's trading on our candles. */
export interface ComebackMinute {
  readonly bucketMs: number;
  readonly buys: number;
  readonly capUsd: number;
}

export interface ComebackBars {
  readonly withinMs: number;
  readonly baselineMs: number;
  readonly minBuys: number;
  readonly minCapUsd: number;
  readonly riseRatio: number;
  readonly quietMs: number;
  readonly maxQuietBuys: number;
}

export interface ComebackWake {
  readonly bucketMs: number;
  readonly capUsd: number;
  readonly buys: number;
  /** The coin's cap at the post. */
  readonly baselineUsd: number;
}

/** The coin's newest close at or before the post, no older than `baselineMs`; null when there is none. */
export function capAtPost(minutes: readonly ComebackMinute[], postMs: number, baselineMs: number): number | null {
  let best: ComebackMinute | null = null;
  for (const m of minutes) {
    if (m.bucketMs > postMs || m.bucketMs < postMs - baselineMs) continue;
    if (best === null || m.bucketMs > best.bucketMs) best = m;
  }
  return best === null ? null : best.capUsd;
}

/** The first minute the coin woke after the post (the header), or null. Minutes in any order. */
export function comebackWake(minutes: readonly ComebackMinute[], postMs: number, bars: ComebackBars): ComebackWake | null {
  const baselineUsd = capAtPost(minutes, postMs, bars.baselineMs);
  if (baselineUsd === null) return null;
  let before = 0;
  for (const m of minutes) if (m.bucketMs <= postMs && m.bucketMs > postMs - bars.quietMs) before += m.buys;
  if (before > bars.maxQuietBuys) return null;
  const after = minutes.filter((m) => m.bucketMs > postMs && m.bucketMs <= postMs + bars.withinMs).sort((a, b) => a.bucketMs - b.bucketMs);
  for (const m of after) {
    if (m.buys < bars.minBuys || m.capUsd < bars.minCapUsd || m.capUsd < bars.riseRatio * baselineUsd) continue;
    return { bucketMs: m.bucketMs, capUsd: m.capUsd, buys: m.buys, baselineUsd };
  }
  return null;
}

/** What the author's new post is, for `comebackPostFits`. */
export interface ComebackPost {
  /** Posts by its author we stored in the `authorPostsMs` up to and including it. */
  readonly authorPosts: number;
  readonly text: string;
  /** The coin's ticker and address. */
  readonly symbol: string | null;
  readonly address: string;
}

export type ComebackMiss = 'busy_author' | 'other_coin';

/** Null when the new post can be weighed for the coin; else why not (the header's ★ ONLY A POST THAT COULD HAVE MOVED IT). */
export function comebackPostFits(post: ComebackPost, maxAuthorPosts: number, attention: AttentionPolicy): ComebackMiss | null {
  if (post.authorPosts > maxAuthorPosts) return 'busy_author';
  const own = post.symbol === null ? '' : post.symbol.replace(/^\$/, '').toUpperCase();
  if (cashtagsIn(post.text, attention).some((t) => t !== own)) return 'other_coin';
  if (addressesIn(post.text, attention).some((a) => a !== post.address && a !== post.address.toLowerCase())) return 'other_coin';
  return null;
}
