/**
 * WHETHER THE LAUNCH FEED IS LIVE, judged against a clock read AFTER the feed was asked.
 *
 * Responsible for one wiring decision that `projectFeedSource` (project.ts) cannot make, because it
 * has no clock: WHICH "now" the silence is measured from. It exists apart from main.ts so that
 * decision is a unit test instead of a one-shot that needs a database.
 *
 * ★ THE BUG THIS CLOSES (14 Dec 2026). The frame's `nowMs` is read once, when the frame starts.
 * The feed's last-heard instant is read inside the same transaction, after the narratives and the
 * feeds — by then 12 to 15 minutes later. Chainwatch writes its coverage every few seconds, so the
 * last-heard instant was nearly always AFTER the frame's `nowMs`: a negative silence, which
 * `projectFeedSource` rightly judges as a future instant and not live. Every frame since frames
 * got long published `live: false` over a feed heard four seconds earlier — the "dead feed"
 * banner over a healthy stream, which is the lie 0015 was written to stop, inverted.
 *
 * So the clock is read here, after every chain was asked. A future instant then really means a
 * skewed clock, which stays not live.
 *
 * ★ STILL THE MINIMUM ACROSS CHAINS, and a chain never heard from still collapses the answer to
 * absent: a feed is only as live as its stalest source (see main.ts).
 *
 * What breaks if changed carelessly: reading the clock before the chains are asked brings the bug
 * back; taking the max across chains lets a healthy chain hide a dead one.
 */

import type { Millis } from '@insidor/contracts';

import { projectFeedSource } from './project.ts';
import type { ProjectOptions } from './project.ts';
import type { WireFeedSource } from './wire.ts';

export interface FeedSourceReads<C> {
  readonly chains: () => Promise<readonly C[]>;
  readonly lastHeardAt: (chain: C) => Promise<number | null>;
  /** Read once, after every chain was asked. */
  readonly clock: () => number;
}

export async function readFeedSource<C>(reads: FeedSourceReads<C>, options: ProjectOptions): Promise<WireFeedSource> {
  let lastHeardAtMs: number | null = null;
  let heardOnEvery = true;
  for (const chain of await reads.chains()) {
    const heard = await reads.lastHeardAt(chain);
    if (heard === null) heardOnEvery = false;
    else lastHeardAtMs = lastHeardAtMs === null ? heard : Math.min(lastHeardAtMs, heard);
  }
  const askedAtMs = reads.clock() as Millis;
  return projectFeedSource(heardOnEvery ? (lastHeardAtMs as Millis | null) : null, { ...options, nowMs: askedAtMs });
}
