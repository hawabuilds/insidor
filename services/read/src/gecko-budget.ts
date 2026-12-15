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
 * ★ A SPENDER NOBODY WAITS ON LEAVES ROOM (`leave`). The market's prices and charts (gecko-primary.ts) are read
 * for every coin on screen, and a full minute of them would leave a coin page's check `busy`. With `leave: n` a
 * call is taken only while `n` more would still fit in the minute after it.
 *
 * ★ AND AN HOUR'S SHARE (`perHour`). The minute's 12 add up to more than the day holds, so a busy few hours could
 * spend the whole day and leave every screen on our own data until the next UTC day. An hour's cap a little above
 * the day over 24 spreads it; the day's cap still binds.
 *
 * What breaks if changed carelessly: building a second budget for a new spender instead of passing this one.
 * Each would be under its own cap while together they pass the plan's.
 */

import type { DayCounter } from './day-spend.ts';

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

export interface GeckoBudget {
  /** Takes `n` calls from this minute and this day, or none; false when either would pass its cap (less `leave` from the minute). */
  take(n: number, options?: { readonly leave?: number }): boolean;
}

export function createGeckoBudget(deps: {
  readonly perMinute: number;
  readonly perDay: number;
  /** At most this many in any 60 minutes, so a busy morning cannot spend the whole day; absent: no hourly cap. */
  readonly perHour?: number;
  readonly now: () => number;
  /** The day's calls so far, kept across restarts (day-spend.ts); Infinity until read. Absent: counted here from the first call. */
  readonly day?: DayCounter;
}): GeckoBudget {
  const minute: number[] = [];
  const hour: number[] = [];
  let day = { start: 0, used: 0 };
  return {
    take(n, options) {
      const now = deps.now();
      while (minute.length > 0 && now - (minute[0] ?? 0) >= MINUTE_MS) minute.shift();
      while (hour.length > 0 && now - (hour[0] ?? 0) >= HOUR_MS) hour.shift();
      if (now - day.start >= DAY_MS) day = { start: now, used: 0 };
      const usedToday = deps.day?.used() ?? day.used;
      if (minute.length + n + (options?.leave ?? 0) > deps.perMinute || usedToday + n > deps.perDay) return false;
      if (deps.perHour !== undefined && hour.length + n > deps.perHour) return false;
      for (let i = 0; i < n; i++) minute.push(now);
      if (deps.perHour !== undefined) for (let i = 0; i < n; i++) hour.push(now);
      day.used += n;
      deps.day?.add(n);
      return true;
    },
  };
}
