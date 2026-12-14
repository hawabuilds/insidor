/**
 * ONE MINUTE AND ONE DAY OF PAID COINGECKO CALLS, SHARED by everything in this service that spends the coin
 * page's key (COINGECKO_COIN_PAGE_KEY): the coin page's check, traders and creator (coin-gecko.ts) and the older
 * part of a chart the keyless read cannot reach (older-history.ts).
 *
 * ★ WHY IT IS ITS OWN FILE (2026-12-14, $Punch's chart cut at 15 Jun). The budget lived inside the coin page's
 * client, so a second spender would have had to build a second budget of its own, and two budgets of 12 a
 * minute are 24: the plan's month is sized for one. Both now take calls from this one object, whose day count
 * is the persisted one (day-spend.ts), so a restart never hands either a fresh day.
 *
 * ★ ALL OR NOTHING. `take(n)` takes `n` calls from both the minute and the day, or none: a read that needs two
 * calls never spends one and then stops halfway.
 *
 * What breaks if changed carelessly: building a second budget for a new spender instead of passing this one.
 * Each would be under its own cap while together they pass the plan's.
 */

import type { DayCounter } from './day-spend.ts';

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

export interface GeckoBudget {
  /** Takes `n` calls from this minute and this day, or none; false when either would pass its cap. */
  take(n: number): boolean;
}

export function createGeckoBudget(deps: {
  readonly perMinute: number;
  readonly perDay: number;
  readonly now: () => number;
  /** The day's calls so far, kept across restarts (day-spend.ts); Infinity until read. Absent: counted here from the first call. */
  readonly day?: DayCounter;
}): GeckoBudget {
  const minute: number[] = [];
  let day = { start: 0, used: 0 };
  return {
    take(n) {
      const now = deps.now();
      while (minute.length > 0 && now - (minute[0] ?? 0) >= MINUTE_MS) minute.shift();
      if (now - day.start >= DAY_MS) day = { start: now, used: 0 };
      const usedToday = deps.day?.used() ?? day.used;
      if (minute.length + n > deps.perMinute || usedToday + n > deps.perDay) return false;
      for (let i = 0; i < n; i++) minute.push(now);
      day.used += n;
      deps.day?.add(n);
      return true;
    },
  };
}
