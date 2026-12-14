/**
 * WHEN A PUSHED COIN IS CALLED OUT: the swappable trigger of the public callout sender (pump-callout.ts),
 * pure, so each rule is tested on numbers alone and a new rule is one function here plus a policy value.
 *
 *   at_push        judged once, at the push's own moment, on the market source's last reading ("vol100k":
 *                  at least $100K traded in its last hour and a $30K cap). The owner rejected it on 14 Dec
 *                  ("it picks coins that barely move"); kept as one mode, and as a fallback to compare against.
 *   confirmation   the pushed coin is watched on our own one-minute closes, and called out the moment it proves
 *                  itself: its close at `capMultiple` times the last close at or before the push, on
 *                  `holdMinutes` closes in a row, within `withinMinutes`. The callout goes out at that moment.
 *   both           whichever fires first; the coin is still called out once.
 *   e19            (policy.v328) the xs7 swarm's leader, three doors on a FRESH push with a cap in its band:
 *                  `social` at the push (the post's real reach, attention.ts, is big against the cap and the coin
 *                  has not already had its run), `comeback` and the hot `maker` coin at the push, and `stair` on
 *                  our closes after it. A call decided at the push waits at most `atPushJitterSeconds`.
 *
 * ★ NO READING IS NO CALLOUT. A missing vendor reading, a missing close at the push or after it, is never read
 * as zero and never passes a bar: the coin waits (confirmation) or is skipped (at the push), and the reason
 * says which was missing.
 *
 * ★ THE DAY'S RULES ARE THE SAME FOR EVERY TRIGGER: the first `maxPerDay` callouts of a UTC day, at least
 * `minGapMinutes` apart, and never a second coin for a post already called that day (a rival coin on the same
 * post reads as spam and splits the post's buyers).
 *
 * What breaks if changed carelessly: the baseline. It must be the close at or before the push — a close after it
 * already holds part of the move, and a coin that doubled before we pushed would never "confirm".
 */

import type { PumpCalloutPolicy } from '@insidor/contracts/policy.ts';

export type Trigger = 'at_push' | 'confirmation' | 'social' | 'comeback' | 'maker' | 'stair';

/** The triggers decided at the push's own moment: their callout waits only the short jitter. */
export const AT_PUSH_TRIGGERS: ReadonlySet<Trigger> = new Set(['at_push', 'social', 'comeback', 'maker']);

export const wantsAtPush = (P: PumpCalloutPolicy): boolean => P.trigger === 'at_push' || P.trigger === 'both';
export const wantsE19 = (P: PumpCalloutPolicy): boolean => P.trigger === 'e19';
export const wantsConfirmation = (P: PumpCalloutPolicy): boolean => P.trigger === 'confirmation' || P.trigger === 'both';

const MINUTE_MS = 60_000;

/** The market source's last reading of a coin: traded dollars in its last hour, its cap, and how old it is. */
export interface Reading {
  readonly volume1hUsd: number | null;
  readonly capUsd: number | null;
  readonly takenMs: number;
}

export type Verdict = { readonly ok: true; readonly capUsd: number } | { readonly ok: false; readonly why: string };

/** The push-moment rule ("vol100k"). */
export function atPushRule(r: Reading | null, nowMs: number, P: PumpCalloutPolicy): Verdict {
  const A = P.atPush;
  if (r === null || nowMs - r.takenMs > A.readingMaxAgeMinutes * MINUTE_MS) return { ok: false, why: 'no recent market reading' };
  if (r.volume1hUsd === null) return { ok: false, why: 'no last-hour volume in the reading' };
  if (r.volume1hUsd < A.minVolume1hUsd) return { ok: false, why: `last-hour volume $${Math.round(r.volume1hUsd)} under the bar` };
  if (r.capUsd === null || r.capUsd < A.minCapUsd) return { ok: false, why: r.capUsd === null ? 'no cap in the reading' : `cap $${Math.round(r.capUsd)} under the bar` };
  return { ok: true, capUsd: r.capUsd };
}

/** One minute close on our own chart: the minute's start and its close (dollars per coin). */
export interface Close {
  readonly bucketMs: number;
  readonly c: number;
}

export type Confirmation =
  | { readonly kind: 'fire'; readonly capUsd: number; readonly fromCapUsd: number; readonly multiple: number }
  | { readonly kind: 'wait'; readonly why: string }
  | { readonly kind: 'expired'; readonly why: string };

/**
 * The proving rule on our closes after a push. `pushCapUsd` is the cap the push carried (our own trades' cap when
 * fresh); the cap now is that times the close's rise, so no supply is assumed.
 */
export function confirmationRule(closes: readonly Close[], pushedMs: number, pushCapUsd: number | null, nowMs: number, P: PumpCalloutPolicy): Confirmation {
  const C = P.confirmation;
  const late = nowMs - pushedMs > C.withinMinutes * MINUTE_MS;
  const sorted = [...closes].filter((x) => Number.isFinite(x.c) && x.c > 0).sort((a, b) => a.bucketMs - b.bucketMs);
  const before = sorted.filter((x) => x.bucketMs <= pushedMs);
  const baseline = before[before.length - 1];
  if (pushCapUsd === null || pushCapUsd <= 0) return late ? { kind: 'expired', why: 'the push carried no cap' } : { kind: 'wait', why: 'the push carried no cap' };
  if (baseline === undefined) return late ? { kind: 'expired', why: 'no close at the push' } : { kind: 'wait', why: 'no close at the push yet' };
  const after = sorted.filter((x) => x.bucketMs > pushedMs && x.bucketMs <= pushedMs + C.withinMinutes * MINUTE_MS);
  const tail = after.slice(-C.holdMinutes);
  if (tail.length === C.holdMinutes) {
    const low = Math.min(...tail.map((x) => x.c));
    const multiple = low / baseline.c;
    const last = tail[tail.length - 1]!;
    const capUsd = pushCapUsd * (last.c / baseline.c);
    if (multiple >= C.capMultiple && capUsd >= C.minCapUsd) return { kind: 'fire', capUsd, fromCapUsd: pushCapUsd, multiple };
  }
  return late ? { kind: 'expired', why: `not ${C.capMultiple}x within ${C.withinMinutes} min` } : { kind: 'wait', why: 'not proven yet' };
}

/* ── e19 ─────────────────────────────────────────────────────────────────── */

/** How a push was decided, as far as the e19 doors care (the replay's `lane`). */
export type Lane = 'early_pick' | 'maker_coin' | 'launch_model' | 'comeback' | 'other';

/** The lanes that find a coin early: only these are watched for the staircase (xs7 WIN_LANES; PvP is never called). */
const STAIR_LANES: ReadonlySet<Lane> = new Set(['early_pick', 'maker_coin', 'launch_model', 'comeback']);

/** The lane of a delivered push from its facts, and whether our model pushed that coin then (internal.model_push). */
export function laneOf(facts: Readonly<Record<string, unknown>>, modelPushed: boolean): Lane {
  if (facts['early'] === true) return 'early_pick';
  if (facts['comeback'] === true) return 'comeback';
  if (facts['makerPost'] === true) return 'maker_coin';
  if (modelPushed) return 'launch_model';
  return 'other';
}

/** What the e19 doors know of a push at its moment. Every null is unknown, and is said in the reason. */
export interface PushMoment {
  /** The coin never pushed before, and its post never pushed on an earlier day. */
  readonly fresh: boolean;
  /** The cap the push carried. */
  readonly capUsd: number | null;
  readonly lane: Lane;
  /** The post's real reach (attention.ts): the count and how old the post it belongs to is, in minutes. */
  readonly views: number | null;
  readonly viewsPostAgeMinutes: number | null;
  /** Coins that took the same ticker in the last day; null when it could not be counted. */
  readonly sameSymbol24h: number | null;
  /** The coin's highest cap in the window before the push, on our closes; null: no close there. */
  readonly priorHighCapUsd: number | null;
  /** A maker coin's maker-side last-hour volume, as the push carried it; null when it carried none. */
  readonly makerVolume1hUsd: number | null;
}

/** The note a social door carries when a viral post let it past the "already had its run" screen. */
export const VIRAL_EXEMPT = 'viral exemption from the run-before screen';

const inBand = (x: PushMoment, P: PumpCalloutPolicy): boolean => x.capUsd !== null && x.capUsd >= P.e19.minCapUsd && x.capUsd <= P.e19.maxCapUsd;

/**
 * The two doors at the push moment. As the replay scored them: an uncounted ticker or a coin with no close before
 * the push passes those two screens (the replay read both as passing); a push with no real reach never passes.
 */
export function e19AtPush(x: PushMoment, P: PumpCalloutPolicy): { readonly ok: true; readonly door: 'social' | 'comeback' | 'maker'; readonly notes: readonly string[] } | { readonly ok: false; readonly why: string } {
  const E = P.e19;
  if (!x.fresh) return { ok: false, why: 'not fresh: the coin or its post was pushed before' };
  if (x.capUsd === null) return { ok: false, why: 'the push carried no cap' };
  if (!inBand(x, P)) return { ok: false, why: `cap $${Math.round(x.capUsd)} outside $${E.minCapUsd}-${E.maxCapUsd}` };
  if (E.comeback.on && x.lane === 'comeback') return { ok: true, door: 'comeback', notes: [] };
  /* The hot maker coin: the maker's own launch already trading hard when the maker posts the address ($TWO 7jHG). */
  if (x.lane === 'maker_coin' && x.makerVolume1hUsd !== null && x.makerVolume1hUsd >= E.makerHotVolumeToCap * x.capUsd) return { ok: true, door: 'maker', notes: [] };
  const S = E.social;
  if (!S.on) return { ok: false, why: 'social door off' };
  if (x.views === null) return { ok: false, why: 'no view count for the post or its originals' };
  if (x.views < S.minReach) return { ok: false, why: `${Math.round(x.views)} views under ${S.minReach}` };
  if (x.viewsPostAgeMinutes === null || x.viewsPostAgeMinutes < S.minPostAgeMinutes) return { ok: false, why: x.viewsPostAgeMinutes === null ? 'the post has no posting time' : `the post is ${Math.floor(x.viewsPostAgeMinutes)} min old, under ${S.minPostAgeMinutes}` };
  const perCap = x.views / x.capUsd;
  if (perCap < S.minReachPerCapUsd) return { ok: false, why: `${perCap.toFixed(1)} views per dollar of cap, under ${S.minReachPerCapUsd}` };
  const notes: string[] = [];
  if (x.sameSymbol24h === null) notes.push('same-ticker count unknown');
  else if (x.sameSymbol24h > S.maxSameSymbol24h) return { ok: false, why: `${x.sameSymbol24h} coins took the ticker in a day` };
  if (x.priorHighCapUsd === null) notes.push('no close before the push');
  else if (x.priorHighCapUsd > S.maxPriorHighOverPushCap * x.capUsd) {
    /* A viral original outweighs an early run ($TWO: 281.9M views on the original, a 1.66x high before the push). */
    if (perCap < S.viralExemptRatio) return { ok: false, why: `already ran: $${Math.round(x.priorHighCapUsd)} high before the push` };
    notes.push(VIRAL_EXEMPT);
  }
  return { ok: true, door: 'social', notes };
}

/** Whether a push is watched for the staircase door. */
export const e19Watches = (x: PushMoment, P: PumpCalloutPolicy): boolean => P.e19.stair.on && x.fresh && inBand(x, P) && STAIR_LANES.has(x.lane);

/**
 * The staircase door on our closes: from `afterMinutes` after the push, the last close at least `minMultiple` times
 * the close at or before the push, never more than `maxPullback` under the highest close since. A pullback past it
 * ends the watch (it can never come back under the rule); so does the window.
 */
export function e19Stair(closes: readonly Close[], pushedMs: number, pushCapUsd: number | null, nowMs: number, P: PumpCalloutPolicy): Confirmation {
  const S = P.e19.stair;
  const late = nowMs - pushedMs > S.withinMinutes * MINUTE_MS;
  const sorted = [...closes].filter((x) => Number.isFinite(x.c) && x.c > 0).sort((a, b) => a.bucketMs - b.bucketMs);
  const baseline = sorted.filter((x) => x.bucketMs <= pushedMs).at(-1);
  if (pushCapUsd === null || pushCapUsd <= 0) return { kind: 'expired', why: 'the push carried no cap' };
  if (baseline === undefined) return late ? { kind: 'expired', why: 'no close at the push' } : { kind: 'wait', why: 'no close at the push yet' };
  let high = baseline.c;
  let pullback = 0;
  let last = baseline.c;
  for (const x of sorted) {
    if (x.bucketMs <= pushedMs || x.bucketMs > pushedMs + S.withinMinutes * MINUTE_MS) continue;
    high = Math.max(high, x.c);
    pullback = Math.max(pullback, 1 - x.c / high);
    last = x.c;
  }
  if (pullback > S.maxPullback) return { kind: 'expired', why: `pulled back ${Math.round(pullback * 100)}% from its high` };
  const multiple = last / baseline.c;
  if (nowMs - pushedMs >= S.afterMinutes * MINUTE_MS && multiple >= S.minMultiple) return { kind: 'fire', capUsd: pushCapUsd * multiple, fromCapUsd: pushCapUsd, multiple };
  return late ? { kind: 'expired', why: `not a held ${S.minMultiple}x within ${S.withinMinutes} min` } : { kind: 'wait', why: 'climbing not proven yet' };
}

/** The coin's highest cap in the window before the push, from our closes scaled to the push's cap; null: no close. */
export function priorHighCapUsd(closes: readonly Close[], pushedMs: number, pushCapUsd: number | null, P: PumpCalloutPolicy): number | null {
  if (pushCapUsd === null) return null;
  const sorted = [...closes].filter((x) => Number.isFinite(x.c) && x.c > 0 && x.bucketMs <= pushedMs).sort((a, b) => a.bucketMs - b.bucketMs);
  const base = sorted.at(-1);
  if (base === undefined) return null;
  const window = sorted.filter((x) => x.bucketMs >= pushedMs - P.e19.social.priorHighMinutes * MINUTE_MS);
  return (Math.max(base.c, ...window.map((x) => x.c)) / base.c) * pushCapUsd;
}

/** What the day so far looks like, for the day's rules. */
export interface Day {
  readonly calledToday: number;
  readonly lastCalledMs: number | null;
  /** Posts (item ids) already called out today. */
  readonly itemsToday: ReadonlySet<string>;
}

/** The day's cap, the gap and one coin per post a day. */
export function dayRule(day: Day, itemId: string | null, nowMs: number, P: PumpCalloutPolicy): Verdict | { readonly ok: true } {
  if (day.calledToday >= P.maxPerDay) return { ok: false, why: `day cap reached (${P.maxPerDay})` };
  if (day.lastCalledMs !== null && nowMs - day.lastCalledMs < P.minGapMinutes * MINUTE_MS) return { ok: false, why: `under ${P.minGapMinutes} min since the last callout` };
  if (itemId !== null && day.itemsToday.has(itemId)) return { ok: false, why: 'this post was already called today' };
  return { ok: true };
}

/** The start of the UTC day of a moment. */
export const utcDayStart = (ms: number): number => ms - (ms % 86_400_000);

/** A wait in [min, max] seconds, from a random number in [0, 1): the short one for a call decided at the push. */
export const jitterMs = (P: PumpCalloutPolicy, random: number, atPush = false): number => {
  const J = atPush ? P.atPushJitterSeconds : P.jitterSeconds;
  return Math.round((J.min + (J.max - J.min) * random) * 1000);
};
