/**
 * THE KEY PEOPLE LOOP (`feed.keyPeople`), every `everyMs` (a minute), on its own.
 *
 * Its own supervised loop for the account watch's reason: what it waits on — the text source, the
 * judge, the coin search, the coin-and-post question — may never hold the discover pass or the other
 * judges, and a minute is its own cadence, faster than any search beside it. What one pass does is
 * work/key-people.ts; this file is only the cadence.
 *
 * What breaks if changed carelessly: a pass that found nothing new reports `in` without `out`, never
 * as failed, so the supervisor does not back off a loop that did as told.
 */

import type { Loop, LoopCounts } from '../loop.ts';
import type { KeyPeopleResult } from '../work/key-people.ts';

/** After the account watch's, so a boot's first passes do not start in the same second. */
const OFFSET_MS = 135_000;

export function keyPeopleLoop(everyMs: number, work: () => Promise<KeyPeopleResult>): Loop {
  return {
    stage: 'keypeople',
    everyMs,
    offsetMs: OFFSET_MS,
    async run(): Promise<LoopCounts> {
      const r = await work();
      return { in: r.returned, out: r.judged + r.pushed, failed: 0, firstError: null };
    },
  };
}
