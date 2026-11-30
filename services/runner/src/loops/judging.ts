/**
 * JUDGING — the steps that read what discovery stored: each new post judged alone, its coin names guessed,
 * its crypto attention read, its picture embedded, and the backfill. Every minute, on its own.
 *
 * ★ ITS OWN SUPERVISED LOOP, NOT THE TAIL OF THE DISCOVER PASS (the owner, 2026-11-30: "are we getting X
 * posts and reading and judging them every 90 seconds?"). Until then these five ran after every discover
 * pass, and the pass also holds the 2-, 5- and 8-hour bands and the slow lane: on 30 Nov a pass took 4 to
 * 25 minutes (one at 18:03: 6.8 min searching, 2.3 judging, about 4 guessing names), so a post stored in
 * its first second waited for the whole pass before it was judged — a median of 3.3 to 6.8 minutes and a
 * tail past two hours. The middle lane (2026-10-16) and early judging left the pass for the same reason.
 * Here a post is judged within about a minute of being stored, whatever discovery is doing.
 *
 * Nothing is asked more than before: each step works through the posts not yet done, at its own caps and
 * day lines, exactly as it did after a pass; it is only asked sooner and more often. A step's failure is
 * logged and never fails the others: what it did not do waits for the next turn.
 *
 * What breaks if changed carelessly: the split. Names are guessed from the judge's answer and the picture is
 * embedded for the posts it passed, so they read what `score-posts` wrote — never run them before it in one loop. And these steps must not ALSO run after
 * the discover pass: two loops judging the same posts would pay for them twice.
 */

import type { Logger } from '../log.ts';
import { errorText } from '../log.ts';
import type { Loop, LoopCounts } from '../loop.ts';

/** Once a minute: inside the owner's 90 seconds, and longer than a quiet turn of all five takes. */
const EVERY_MS = 60_000;
/** After discover's 45 seconds, so a boot's first turn reads what its first pass stored. */
const OFFSET_MS = 55_000;

/**
 * ★ TWO OF THESE, NOT ONE (2026-11-30, measured the first half hour): with all five steps in one turn a turn
 * took 3-8 minutes, the name guesses alone about four, and a post stored just after `score-posts` began waited
 * the whole turn. So `judging` is the judge alone, every minute, and `enrich` the four steps that follow it
 * (names, crypto attention, pictures, backfill), each loop at its own pace; each reads the posts not yet done.
 */
export function judgingLoop(steps: readonly (readonly [string, () => Promise<unknown>])[], log: Logger, stage: 'judging' | 'enrich' = 'judging'): Loop {
  const l = log.child({ stage });
  return {
    stage,
    everyMs: EVERY_MS,
    offsetMs: stage === 'judging' ? OFFSET_MS : OFFSET_MS + EVERY_MS / 2,
    async run(): Promise<LoopCounts> {
      let failed = 0;
      let firstError: string | null = null;
      for (const [name, step] of steps) {
        try {
          await step();
        } catch (e) {
          failed += 1;
          firstError ??= `${name}: ${errorText(e)}`;
          l.error('a judging step failed; what it did not do waits for the next turn', { step: name, err: errorText(e) });
        }
      }
      return { in: steps.length, out: steps.length - failed, failed, firstError };
    },
  };
}
