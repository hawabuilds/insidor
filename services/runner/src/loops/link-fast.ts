/**
 * THE LINK FAST LOOP — a coin whose own link names a post, matched and its post's first pick judged every
 * `oneCoin.fastLink.everyMs` (fifteen seconds), beside the full one-coin pass.
 *
 * Its own supervised loop because the full pass (loops/one-coin.ts) matches every launch and runs every sweep, and on a
 * loaded database one pass took 5-12 minutes: a coin linking its post waited that long to be a candidate and as long
 * again to be picked ($MOPWHEEL, 12 Dec). Riding that loop would make the fast lane exactly as slow. What one pass does
 * is work/one-coin.ts `linkFastPass`; this file is only the cadence and the counts.
 *
 * What breaks if changed carelessly: a pass with no fresh links is the common case, not a failure; reporting it as
 * failed would back the loop off exactly when the next link comes.
 */

import type { Loop, LoopCounts } from '../loop.ts';
import type { LinkFastResult } from '../work/one-coin.ts';

/** Clear of the full pass's offset (9 s), so a boot does not start both in the same second. */
const OFFSET_MS = 4_000;

export function linkFastLoop(everyMs: number, work: () => Promise<LinkFastResult>): Loop {
  return {
    stage: 'linkfast',
    everyMs,
    offsetMs: OFFSET_MS,
    async run(): Promise<LoopCounts> {
      const r = await work();
      return { in: r.posts, out: r.candidates + r.picked, failed: 0, firstError: null };
    },
  };
}
