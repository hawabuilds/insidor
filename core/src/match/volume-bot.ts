/**
 * WHETHER A COIN'S TRADING IS A VOLUME BOT (Policy.oneCoin.volumeBot; the owner, 2026-11-10, $Grok: "that's
 * clearly a scam"). A script buying and selling from a pool of wallets paints a smooth staircase on the chart
 * and makes a coin look busy: the same wallets come back minute after minute, and the minute's buy count barely
 * moves. $Grok, 9 Nov 23:44-23:48 UTC: 133, 133, 133, 129, 134 buys a minute, three in four of the buyers seen
 * before; it was picked and pushed at $99k, and it was a rug.
 *
 * A coin is a volume bot when BOTH hold, each for `minutes` minutes in a row:
 *   returning  at least `minBuyers` buyers a minute, under `newShareBelow` of them new
 *   steady     at least `steadyMinBuys` buys a minute, each within `steadyWithin` of the run's first minute
 *
 * ★ BOTH, NEVER ONE. Replayed on the 7 days to 10 Nov (minute trades): returning wallets alone marks 7-20 of the
 * 56 verified runners (real runners have traders coming back too — $COGE among them), and a steady count alone
 * marks 3-5. Together they mark none, and 8 of the coins we pushed, 7 of which rugged within six hours.
 *
 * ★ THE SLOW DRIP (Policy.oneCoin.volumeBot.drip, policy.v244; the owner, 2026-11-18, $GTA6 A4BeF: "this token
 * is clearly a scam"). A smaller script paints the same staircase far under the bars above: $GTA6 bought 9 times a
 * minute, every minute, for over four hours, from wallets that had all bought before, and almost nothing was sold,
 * while its cap went from $2M to $8.7M on about $6k of buying an hour. Its buyers (9) were a tenth of `minBuyers`.
 * A coin drips when, for `minutes` minutes in a row, each minute has at least `minBuys` buys, at most `maxSells`
 * sells, under `newShareBelow` new buyers, and a buy count within `steadyWithin` of the run's first minute.
 * Replayed on every minute we recorded, 19 Oct-18 Nov: it marks two coins, both $GTA6 the owner called a scam
 * (A4BeF and AjSsML), and none of the 56 verified runners with minutes. Real buying is never this even with no
 * one selling for half an hour; it is the "no one sells" that a busy real coin never shows.
 * A minute whose sells were not recorded is not a dripping minute: an unknown is never read as zero.
 *
 * ★ THE WASH SCRIPT (Policy.oneCoin.volumeBot.wash, policy.v262; the owner, 2026-11-25, on $GTA 6 Coin Fn8nii, pushed
 * to everyone the evening before: "it is clearly a scam"). A script that buys and sells one coin from about a hundred
 * wallets of its own, from its first minutes, so the chart climbs on trading that is the script's alone: on 24 Nov
 * from 21:24 it bought about 215 times and sold about 210 times a minute from 90-110 wallets, under one buyer in ten
 * new, while the cap went to $230K ($167K on its page at 22:01), and at 22:12 it sold everything (2,653 sells, the cap
 * to $1.4K). The $Grok bars never saw it: they ask 100 buyers a minute and a buy count within 2 of the run's first,
 * and it ran on 87-110 wallets with counts moving between 190 and 236. Copies of the same script launch under the
 * hour's hot names (GTA 6, Trump, ELON, JENSEN, Rockstar) and had been picked and pushed since early November.
 * A coin washes when, for `minutes` closed minutes in a row inside its first `withinMs` after launch, every minute has
 * `minBuys` or more buys, under `newShareBelow` of its buyers new, and sells within `sidesWithin` of its buys: the
 * same wallets selling back what they bought, minute after minute. Real buying runs ahead of selling or behind it,
 * and brings new wallets.
 * Replayed on every minute recorded, 19 Oct-25 Nov: 626 coins, marked a median 13 minutes after launch, and none of
 * the 137 real runners with minutes (in its first two hours no real runner held more than three such minutes in a
 * row, $Something); every marked coin whose later price we hold was worth $1.3K-$2K six to twelve hours after its
 * launch. Of the coins we pushed it marks 64, 41 of them before the push went out; Fn8nii at 21:37, 22 minutes before.
 * ★ ONLY THE FIRST TWO HOURS. Later in a coin's life its traders come back and market makers trade both sides:
 * $BTC (BartCoin), a real runner whose trades we watched ten hours after its launch, held five such minutes in a row.
 * ★ ONLY A CLOSED MINUTE (`settleMs`). A minute still filling holds part of its trades, and a trade arrives a few
 * seconds after its block: a minute counts once it closed at least `settleMs` ago.
 *
 * Pure: the runner reads the minutes (internal.coin_trade_minute) and hands them over in time order.
 * What breaks if changed carelessly: the gap check. A minute with no row is not a minute like the last; a run
 * across a gap would join two quiet stretches into one steady one.
 */

export interface BotMinute {
  /** The minute's start, epoch ms. */
  readonly t: number;
  readonly buys: number;
  readonly buyers: number;
  readonly newBuyers: number;
  /** The minute's sells; absent where the reader did not record them (the drip then never reads it as none). */
  readonly sells?: number;
}

export interface DripBars {
  readonly minutes: number;
  readonly minBuys: number;
  readonly maxSells: number;
  readonly newShareBelow: number;
  readonly steadyWithin: number;
}

export interface VolumeBotBars {
  readonly minutes: number;
  readonly minBuyers: number;
  readonly newShareBelow: number;
  readonly steadyMinBuys: number;
  readonly steadyWithin: number;
}

export interface WashBars {
  readonly minutes: number;
  readonly minBuys: number;
  readonly newShareBelow: number;
  readonly sidesWithin: number;
  /** Only a run whose last minute closes this long after the launch, or sooner, counts. */
  readonly withinMs: number;
  /** A minute counts once it closed this long ago. */
  readonly settleMs: number;
}

import { MS_PER_MINUTE as MINUTE_MS } from '../math.ts';

/** At least `bars.minutes` consecutive minutes of mostly returning buyers. */
export function returningRun(ms: readonly BotMinute[], bars: VolumeBotBars): boolean {
  let run = 0;
  let prev = -1;
  for (const m of ms) {
    const ok = m.buyers >= bars.minBuyers && m.newBuyers < bars.newShareBelow * m.buyers;
    run = ok ? (run > 0 && m.t - prev === MINUTE_MS ? run + 1 : 1) : 0;
    if (run >= bars.minutes) return true;
    prev = m.t;
  }
  return false;
}

/** At least `bars.minutes` consecutive minutes whose buy counts stay within `steadyWithin` of the run's first. */
export function steadyRun(ms: readonly BotMinute[], bars: VolumeBotBars): boolean {
  let run = 0;
  let base = -1;
  let prev = -1;
  for (const m of ms) {
    const busy = m.buys >= bars.steadyMinBuys;
    const continues = busy && run > 0 && m.t - prev === MINUTE_MS && Math.abs(m.buys - base) <= bars.steadyWithin;
    if (continues) run += 1;
    else {
      run = busy ? 1 : 0;
      base = m.buys;
    }
    if (run >= bars.minutes) return true;
    prev = m.t;
  }
  return false;
}

export function volumeBot(ms: readonly BotMinute[], bars: VolumeBotBars): boolean {
  return returningRun(ms, bars) && steadyRun(ms, bars);
}

/**
 * When the wash run is complete: the close of its `bars.minutes`-th minute in a row (epoch ms), or null when the
 * coin's closed minutes inside its first `bars.withinMs` hold no such run.
 */
export function washRun(ms: readonly BotMinute[], bars: WashBars, launchedMs: number, nowMs: number): number | null {
  let run = 0;
  let prev = -1;
  for (const m of ms) {
    const closesAt = m.t + MINUTE_MS;
    if (closesAt > launchedMs + bars.withinMs || closesAt + bars.settleMs > nowMs) break;
    const washes = m.sells !== undefined && m.buys >= bars.minBuys && m.newBuyers < bars.newShareBelow * m.buyers && Math.abs(m.sells - m.buys) <= bars.sidesWithin * m.buys;
    run = washes ? (run > 0 && m.t - prev === MINUTE_MS ? run + 1 : 1) : 0;
    if (run >= bars.minutes) return closesAt;
    prev = m.t;
  }
  return null;
}

/** At least `bars.minutes` consecutive minutes of steady buying from returning wallets with almost no sells (the slow drip). */
export function dripRun(ms: readonly BotMinute[], bars: DripBars): boolean {
  let run = 0;
  let base = -1;
  let prev = -1;
  for (const m of ms) {
    const drips = m.sells !== undefined && m.buys >= bars.minBuys && m.sells <= bars.maxSells && m.newBuyers < bars.newShareBelow * m.buyers;
    const continues = drips && run > 0 && m.t - prev === MINUTE_MS && Math.abs(m.buys - base) <= bars.steadyWithin;
    if (continues) run += 1;
    else {
      run = drips ? 1 : 0;
      base = m.buys;
    }
    if (run >= bars.minutes) return true;
    prev = m.t;
  }
  return false;
}
