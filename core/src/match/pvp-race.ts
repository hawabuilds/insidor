/**
 * THE PVP RACE AFTER A PUSH (Policy.runnerLink.pvpRace, policy.v309; the owner, 2026-12-10: "you want to get the
 * switch as early as possible … we can get notified before it surpasses it and then be notified again when it
 * surpasses it"): for a post we pushed, whether a rival coin tied to it is catching up with the coin we pushed
 * (the heads-up) or has passed it (the switch) — and in which minute, at what caps.
 *
 * The race rule beside the pick (coin-race.ts) only looks at the opening thirty minutes and only at coins made
 * for the post; the hand-over (runner-handover.ts) waits for three times the held coin's hour. Replayed on
 * 3-9 Dec, both switched late or never: $GOAT took the pick at its $136K top, $Singularity never, $Suzy at $382K.
 * The people the push reached are holding the first coin, so the moment a rival is clearly being bought is news
 * to them, whenever it comes. This rule has no clock: it reads both coins' minutes from the push onwards.
 *
 *   heads-up  a rival minute with `headsUp.minBuys` buys or more, closing at `headsUp.minCapUsd` or more, at
 *             least `headsUp.shareOfOurs` of the leading coin's close at that minute and not above it — it is
 *             being bought, and it is already a real fraction of the leader
 *   passed    `passed.minutes` rival minutes in a row each closing above the leader's close at that minute and
 *             at `passed.minCapUsd` or more — said at the last of them, the minute we could know it
 *
 * The leader's close "at a minute" is its newest trusted close at or before it. With none since the push we
 * cannot say where it stands, and nothing is said: an unknown is not a zero.
 *
 * ★ A ONE-MINUTE PRINT IS NOT A CAP (board-misread-prints, 8 Dec: $Jesus read 44x on one misread trade). A
 * minute counts only when the next minute with data closes within `printBand` of it; the newest minute, with
 * no next yet, counts when it is within the band of the minute before. A real run that doubles in one minute is
 * said a minute later; a print that is gone the next minute is never said. Confirming by a neighbour on EITHER
 * side was tried and dropped: two misread minutes in a row ($8K, $60K, $60K, $8K) then confirm each other.
 *
 * ★ THE CLOSE, NOT THE HIGH, as everywhere a cap comes from our candles: a one-minute high is a wick.
 *
 * What breaks if changed carelessly: saying "passed" at the first minute above. Two coins trading near the
 * same cap cross back and forth; a switch on one minute would flip the card and alert on every crossing.
 */

/** One minute of a coin on our candles, as a cap. */
export interface RaceMinute {
  readonly bucketMs: number;
  readonly buys: number;
  readonly capUsd: number;
}

export interface PvpRaceBars {
  readonly headsUp: { readonly minBuys: number; readonly minCapUsd: number; readonly shareOfOurs: number };
  readonly passed: { readonly minCapUsd: number; readonly minutes: number };
  readonly printBand: { readonly low: number; readonly high: number };
}

/** One of the two moments: when, the rival's close and ours at that minute. */
export interface RaceMoment {
  readonly atMs: number;
  readonly capUsd: number;
  readonly oursCapUsd: number;
  readonly buys: number;
}

const within = (a: number, b: number, band: PvpRaceBars['printBand']): boolean => b > 0 && a >= band.low * b && a <= band.high * b;

/** The minutes that count (the header): in time order, each confirmed by the next minute with data. */
export function trustedMinutes(minutes: readonly RaceMinute[], band: PvpRaceBars['printBand']): readonly RaceMinute[] {
  const s = [...minutes].filter((m) => Number.isFinite(m.capUsd) && m.capUsd > 0).sort((a, b) => a.bucketMs - b.bucketMs);
  return s.filter((m, i) => {
    const next = s[i + 1];
    if (next !== undefined) return within(next.capUsd, m.capUsd, band);
    const prev = s[i - 1];
    return prev === undefined || within(m.capUsd, prev.capUsd, band);
  });
}

/** A coin's newest trusted close at or before `atMs`, not before `fromMs`; null when there is none. */
function closeAt(minutes: readonly RaceMinute[], atMs: number, fromMs: number): number | null {
  let v: number | null = null;
  for (const m of minutes) {
    if (m.bucketMs > atMs) break;
    if (m.bucketMs >= fromMs) v = m.capUsd;
  }
  return v;
}

/** One moment of a post's race: which coin, against which, when and at what caps. */
export interface RaceEvent extends RaceMoment {
  readonly kind: 'heads_up' | 'passed';
  readonly address: string;
  /** The coin it caught up with or passed: the one holding the lead at that minute. */
  readonly against: string;
}

/**
 * ★ THE RACE OF ONE POST, AGAINST WHOEVER LEADS. The lead starts with the coin we pushed; a rival that passes it
 * takes the lead, and from then on the others race the new leader — so five copies of a coin passing a dead
 * first coin one after another are one pass, not five (6 Dec, @s/acc's post: seven rivals "passed" a $4K coin
 * in fifty minutes when each raced the pushed coin). Each coin is said passing at most once; the pushed coin can
 * take the lead back like any other ($UEI on 8 Dec, back past $Singularity at $62K, then to $159K). A coin is
 * said catching up at most once, and never a coin that has led: the people the push reached already know it,
 * and two coins trading near each other would otherwise say it at every crossing.
 *
 * `ours` is the pushed coin, `coins` every coin's minutes (ours included), `fromOf` when each rival entered the
 * race (the push, or its tie if later; ours from the push). Minutes in any order. Events in time order.
 */
export function postRace(ours: string, coins: ReadonlyMap<string, readonly RaceMinute[]>, fromOf: ReadonlyMap<string, number>, bars: PvpRaceBars): readonly RaceEvent[] {
  const series = new Map([...coins].map(([a, m]) => [a, trustedMinutes(m, bars.printBand)] as const));
  const start = fromOf.get(ours) ?? 0;
  const ticks = [...new Set([...series].flatMap(([a, m]) => m.filter((x) => x.bucketMs >= (fromOf.get(a) ?? start)).map((x) => x.bucketMs)))].sort((a, b) => a - b);
  let leader = ours;
  let leaderFrom = start;
  const runs = new Map<string, number>();
  const caught = new Set<string>();
  const passedOnce = new Set<string>();
  const led = new Set<string>([ours]);
  const out: RaceEvent[] = [];
  for (const t of ticks) {
    const lead = closeAt(series.get(leader) ?? [], t, leaderFrom);
    for (const [a, mins] of series) {
      if (a === leader) continue;
      const m = mins.find((x) => x.bucketMs === t);
      if (m === undefined || t < (fromOf.get(a) ?? start)) continue;
      if (lead === null) {
        runs.delete(a);
        continue;
      }
      if (!caught.has(a) && !led.has(a) && m.buys >= bars.headsUp.minBuys && m.capUsd >= bars.headsUp.minCapUsd && m.capUsd >= bars.headsUp.shareOfOurs * lead && m.capUsd <= lead) {
        caught.add(a);
        out.push({ kind: 'heads_up', address: a, against: leader, atMs: t, capUsd: m.capUsd, oursCapUsd: lead, buys: m.buys });
      }
      const n = m.capUsd > lead && m.capUsd >= bars.passed.minCapUsd ? (runs.get(a) ?? 0) + 1 : 0;
      runs.set(a, n);
      if (n >= bars.passed.minutes && !passedOnce.has(a)) {
        passedOnce.add(a);
        out.push({ kind: 'passed', address: a, against: leader, atMs: t, capUsd: m.capUsd, oursCapUsd: lead, buys: m.buys });
        leader = a;
        led.add(a);
        leaderFrom = fromOf.get(a) ?? start;
        runs.clear();
        break;
      }
    }
  }
  return out;
}
