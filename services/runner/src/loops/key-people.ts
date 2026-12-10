/**
 * THE KEY PEOPLE LOOP (`feed.keyPeople`), every `everyMs` (a minute), on its own — and the maker step
 * (`feed.makerCoin`, work/maker-coin.ts) in the same turn.
 *
 * Its own supervised loop for the account watch's reason: what it waits on — the text source, the
 * judge, the coin search, the coin-and-post question — may never hold the discover pass or the other
 * judges, and a minute is its own cadence, faster than any search beside it. What one pass does is
 * work/key-people.ts; this file is only the cadence.
 *
 * ★ THE MAKER STEP RIDES HERE, NOT IN A LOOP OF ITS OWN. Both are "a person's own post about a coin is
 * the moment", both want a minute, and a new supervised loop needs its own heartbeat slug in every
 * deployment that runs HEARTBEAT=on (config.ts) — a missing one stops the runner booting. Each step is
 * run whatever the other did: a key-people failure never skips the maker step, and the other way round.
 * The maker watch (work/maker-watch.ts) runs inside the maker step's turn, just before it, so the
 * makers' posts it stores are read by the step the same minute (wiring.ts).
 *
 * What breaks if changed carelessly: a pass that found nothing new reports `in` without `out`, never
 * as failed, so the supervisor does not back off a loop that did as told. A throw from one step is
 * counted as `failed` with its error, not re-thrown, so the other's counts are kept.
 */

import type { Loop, LoopCounts } from '../loop.ts';
import type { KeyPeopleResult } from '../work/key-people.ts';
import type { MakerCoinResult } from '../work/maker-coin.ts';

/** After the account watch's, so a boot's first passes do not start in the same second. */
const OFFSET_MS = 135_000;

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function keyPeopleLoop(everyMs: number, work: () => Promise<KeyPeopleResult>, maker?: () => Promise<MakerCoinResult>): Loop {
  return {
    stage: 'keypeople',
    everyMs,
    offsetMs: OFFSET_MS,
    async run(): Promise<LoopCounts> {
      let inN = 0;
      let out = 0;
      let failed = 0;
      let firstError: string | null = null;
      try {
        const r = await work();
        inN += r.returned;
        out += r.judged + r.pushed;
      } catch (e) {
        if (maker === undefined) throw e;
        failed += 1;
        firstError = `key people: ${errText(e)}`;
      }
      if (maker !== undefined) {
        try {
          const m = await maker();
          inN += m.read;
          out += m.pushed;
        } catch (e) {
          failed += 1;
          firstError ??= `maker coin: ${errText(e)}`;
        }
      }
      return { in: inN, out, failed, firstError };
    },
  };
}
