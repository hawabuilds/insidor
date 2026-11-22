/**
 * THE STORY SURGE: an older coin of a story people are posting about, suddenly bought hard — and the
 * story's other coins beside it, so the owner learns there is PvP while it starts, not after the pick
 * has moved (the owner, 2026-11-19, $FIONA B34nX…: "i want to still receive a notification much
 * earlier that there was pvp").
 *
 * Its own rule, beside the one-coin rule and the early pick, because neither can see it. Both judge a
 * post's coins on market readings or the trade feed's watch, and an older coin of a two-day-old story
 * has neither: its watch ended an hour after its last tie and the market reader reaches it every few
 * hours. Our own minute candles (chainwatch chart-book.ts) do: every coin with a burst of trades on the
 * relay is charted from its first trade, so the burst itself is the reading. "Fiona the Hippo" ($FIONA,
 * launched 17 Nov) sat at $5K for two days; the hippo's death was posted at 20:49:58 on 19 Nov, and
 * its 20:53 minute had 409 buys and closed at $44K. The pick moved to it at 21:28, at $356K.
 *
 *   story    the coin's story is the name the judge gave most of the posts tied to it (`storyOf`); a
 *            coin tied to fewer than `minPosts` posts in the window is no story's coin
 *   older    launched at least `olderThanMs` before the minute: a coin in its launch hours is the
 *            early pick's and the one-coin rule's, which watch it on trades
 *   burst    the minute has at least `minBuys` buys and closes at `minCapUsd` or more
 *   rise     it closes at `riseRatio` times its baseline or more (`baselineOf`): the highest hourly
 *            close of the completed hours within `baselineMs` before the minute's hour, or the last
 *            hourly close when it traded in none of them. A coin with no candle at all has no
 *            baseline, and a burst is all there is to say about it.
 *
 * Replayed on our minute candles of 12-19 Nov (older coins tied to two or more posts in the 48 hours
 * before the minute): 29 surges, about 4 a day. FIONA at 20:53 ($44K); FOOD at 04:09 on 13 Nov
 * ($2.3M, ran to $3M); Lemon at 16:58 on 16 Nov ($68K, ran to $254K); 11 of the 29 doubled within 12
 * hours. 200 buys or 5x halved the alerts and lost Lemon or FIONA's minute.
 *
 * ★ A RIVAL IS THE STORY'S OTHER COIN, BY THE SAME NAME RULE (`rivalsOf`). Each surge names the
 * story's other coins that traded within the freshness bar, biggest first: at 20:53 that was $Fiona
 * (Hippowifhat) at $266K, which the death had pumped one minute before. Two coins of one story being
 * bought together is the PvP. `leaderOf` then says which coin of the story is worth most, so the
 * caller can tell when the lead changes hands: FIONA passed Hippowifhat at 21:00, $169K to $158K.
 *
 * Pure: candles and ties in, verdicts out. The caller (services/runner work/story-surge.ts) reads the
 * tables, keeps who was told, and queues the owner's alerts.
 *
 * What breaks if changed carelessly: the baseline's hour. Taking the minute's own hour into it would
 * put the surge into its own baseline, and a coin that runs inside one hour would never rise three
 * times over itself.
 */

import { MS_PER_HOUR } from '../math.ts';

export interface StorySurgeBars {
  readonly minBuys: number;
  readonly minCapUsd: number;
  readonly riseRatio: number;
  readonly olderThanMs: number;
  readonly minPosts: number;
  readonly baselineMs: number;
}

/** One minute of a coin's candles: when it starts, its buys, its close as a cap. */
export interface SurgeMinute {
  readonly bucketMs: number;
  readonly buys: number;
  readonly capUsd: number;
}

/** One hour of a coin's candles: when it starts and its close as a cap. */
export interface SurgeHour {
  readonly bucketMs: number;
  readonly capUsd: number;
}

/** A coin as the rule reads it. */
export interface SurgeCoin {
  readonly address: string;
  readonly launchedAtMs: number | null;
  /** Distinct posts tied to it in the window. */
  readonly posts: number;
  /** `storyOf` its posts' names; null when they carry none. */
  readonly story: string | null;
}

/** A story's name as a key: letters and digits, upper case. "Fiona the Hippo" and "FIONA THE HIPPO" are one story. */
export const storyKey = (name: string): string => name.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** The name most of these posts were given, as a key; ties go to the first in order. Null when none has one. */
export function storyOf(names: readonly (string | null)[]): string | null {
  const counts = new Map<string, number>();
  for (const n of names) {
    if (n === null) continue;
    const k = storyKey(n);
    if (k === '') continue;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  let best: string | null = null;
  let most = 0;
  for (const [k, c] of counts) if (c > most || (c === most && best !== null && k < best)) [best, most] = [k, c];
  return best;
}

/** The cap a minute is measured against (header, `rise`); null when the coin has no completed hour before it. */
export function baselineOf(hours: readonly SurgeHour[], minuteMs: number, baselineMs: number): number | null {
  const hourStart = Math.floor(minuteMs / MS_PER_HOUR) * MS_PER_HOUR;
  const before = hours.filter((h) => h.bucketMs + MS_PER_HOUR <= hourStart).sort((a, b) => a.bucketMs - b.bucketMs);
  if (before.length === 0) return null;
  const recent = before.filter((h) => h.bucketMs >= minuteMs - baselineMs);
  if (recent.length > 0) return Math.max(...recent.map((h) => h.capUsd));
  return before[before.length - 1]?.capUsd ?? null;
}

/** Whether this minute is the coin's surge (header). */
export function surges(coin: SurgeCoin, minute: SurgeMinute, baselineCapUsd: number | null, bars: StorySurgeBars): boolean {
  if (coin.story === null || coin.posts < bars.minPosts) return false;
  if (coin.launchedAtMs === null || minute.bucketMs - coin.launchedAtMs < bars.olderThanMs) return false;
  if (minute.buys < bars.minBuys || minute.capUsd < bars.minCapUsd) return false;
  return baselineCapUsd === null || minute.capUsd >= bars.riseRatio * baselineCapUsd;
}

/** A coin of a story with its latest close. */
export interface StoryCap {
  readonly address: string;
  readonly story: string;
  readonly capUsd: number;
  readonly atMs: number;
}

/** The story's other coins that traded since `freshFromMs`, at `minCapUsd` or more, biggest first. */
export function rivalsOf(address: string, story: string, caps: readonly StoryCap[], freshFromMs: number, minCapUsd: number): readonly StoryCap[] {
  return caps.filter((c) => c.story === story && c.address !== address && c.atMs >= freshFromMs && c.capUsd >= minCapUsd).sort((a, b) => b.capUsd - a.capUsd || a.address.localeCompare(b.address));
}

/** The story's coin worth most now, of those that traded since `freshFromMs` at `minCapUsd` or more; null when none did. */
export function leaderOf(story: string, caps: readonly StoryCap[], freshFromMs: number, minCapUsd: number): StoryCap | null {
  return rivalsOf('', story, caps, freshFromMs, minCapUsd)[0] ?? null;
}
