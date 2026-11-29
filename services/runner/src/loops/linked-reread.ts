/**
 * THE LINKED-POST RE-READ LOOP — the post a coin links, read again while people look at the coin,
 * every `feed.linkedReread.everyMs` (work/linked-reread.ts does one pass; this file is only the cadence).
 *
 * ★ ITS OWN SUPERVISED LOOP, as the readings loop is: it shares nothing with the coin link step,
 * discovery or the judge, its money is its own ledger lane, and off it is a no-op.
 *
 * What breaks if changed carelessly: a pass held by its cap or its ledger is reported as `in` without
 * `out`, never as failed, so the supervisor does not back off a loop that did what it was told.
 */

import type { Loop, LoopCounts } from '../loop.ts';
import type { LinkedRereadResult } from '../work/linked-reread.ts';

/** After the readings loop's offset, so a boot's first passes do not start in the same second. */
const OFFSET_MS = 95_000;

export function linkedRereadLoop(everyMs: number, work: () => Promise<LinkedRereadResult>): Loop {
  return {
    stage: 'linkedreread',
    everyMs,
    offsetMs: OFFSET_MS,
    async run(): Promise<LoopCounts> {
      const r = await work();
      return { in: r.due, out: r.read, failed: 0, firstError: null };
    },
  };
}
