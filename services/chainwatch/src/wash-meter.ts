/**
 * EACH COIN'S LAST HOUR OF VOLUME, SPLIT BY WHAT ITS TRADES WERE (2026-11-24; the owner: "go ahead with the
 * real vs fake rules", reports/real-vs-fake-proposal-2026-11-24.md). As the stream's trades arrive, each
 * trade's dollars go into its coin's minute, and two kinds are counted apart:
 *
 *   round trip   V1: the same wallet trades the other side of the same coin within `ROUND_TRIP_MS`, for
 *                tokens within `ROUND_TRIP_SHARE` of the first leg. Both legs: a wallet that ends where it
 *                started has moved the volume, not the coin.
 *   repeat size  V2: a wallet's trade the same dollar size, within `REPEAT_SHARE`, as its last
 *                `REPEAT_RUN` trades of the coin: a script trading one amount again and again. From the run's
 *                end the earlier ones count too, each once.
 *
 * A trade is counted in one kind at most, in the order trades arrive: a bot that both round-trips and
 * repeats one size is counted in full, and which of the two each leg lands in follows the order. What is
 * neither is the rest ("real").
 *
 * ★ FACTS ABOUT THE TRADES, NOT A VERDICT ON A WALLET. Each count says what the trades did; the Info tab
 * names them so ("round trips under a minute", "repeat-size trades"), and the reader decides.
 *
 * ★ IN MEMORY AND BOUNDED, NOT A RECORD. Per coin, its last `MINUTES` minutes of sums; per wallet, its last
 * minute of trades and its last few sizes. A coin quiet for `MINUTES` minutes is forgotten, and a wallet
 * quiet for `ROUND_TRIP_MS` keeps only its sizes. A restart starts again: `since` says when, so the tab
 * shows "since 17:44" rather than an hour it did not watch.
 *
 * ★ A QUIET WALLET IS THREE NUMBERS, NOT THREE TRADES (2026-12-02, the out-of-memory crashes of 29 Nov
 * and 1 Dec). An hour of the relay is about 1.5 million trade legs (435 a second, chart.ts), many of them
 * a wallet's only trade of a coin, so the hour holds the best part of a million (coin, wallet) entries.
 * Kept as trade objects in two arrays each they came to about 500 MB, replayed at the relay's rate: a
 * quarter of the process's heap. So a wallet's trades are objects only while the round-trip window can
 * still match them (`recent`, null once quiet), and its last sizes are plain numbers on the wallet with a
 * bit each for "already counted": about 250 MB on the same replay. The counting is unchanged, trade for
 * trade (checked against the old meter on random streams): a leg still inside the window and still among
 * the last sizes is marked counted in both places (`seq` ties the two), so a round trip is never counted
 * again as a repeat.
 *
 * What breaks if changed carelessly: counting a trade twice. Each leg carries whether it was counted, and a
 * repeat run only adds the earlier trades not already counted; without that a bot's round trips would be
 * counted twice and its "real" share go below nothing.
 */

const MINUTE_MS = 60_000;
/** The window the volume is read over: an hour of minutes. */
export const MINUTES = 60;
/** V1: the other side within this long, for tokens within this share of the first leg. */
export const ROUND_TRIP_MS = 60_000;
export const ROUND_TRIP_SHARE = 0.05;
/** V2: a dollar size within this share of the wallet's last this many trades. */
export const REPEAT_SHARE = 0.01;
export const REPEAT_RUN = 3;
/* A wallet holds its REPEAT_RUN sizes as three fields (`Wallet.s0`–`s2`): a longer run needs a field more. */
/** A wallet's trades held for the round-trip check, at most. */
const RECENT_PER_WALLET = 20;
/** Coins held at once; past it the longest quiet is forgotten first. */
const MAX_COINS = 20_000;

interface Leg {
  readonly buy: boolean;
  readonly tokens: number;
  readonly usd: number | null;
  readonly t: number;
  /** Which of the wallet's priced trades this was (0, 1, …); -1 when unpriced, so never a size. */
  readonly seq: number;
  counted: boolean;
}

interface Wallet {
  /** Its trades within `ROUND_TRIP_MS`, oldest first, at most `RECENT_PER_WALLET`; null once quiet that long. */
  recent: Leg[] | null;
  /** Its last priced trades' dollars, oldest first: `n` of `s0`, `s1`, `s2` are set (REPEAT_RUN of them). */
  s0: number;
  s1: number;
  s2: number;
  n: number;
  /** Bit i set: size i was counted already. */
  counted: number;
  /** How many priced trades it has made: the next one's `seq`. */
  priced: number;
  /** Its last priced trade's time (its last trade's is `recent`'s last, while it has one). */
  sizedAt: number;
}

/** Size i of a wallet, oldest first. */
const sizeAt = (w: Wallet, i: number): number => (i === 0 ? w.s0 : i === 1 ? w.s1 : w.s2);

interface Minute {
  total: number;
  round: number;
  repeat: number;
  trades: number;
}

interface CoinState {
  readonly minutes: Map<number, Minute>;
  readonly wallets: Map<string, Wallet>;
  last: number;
}

export interface VolumeRead {
  /** The window's start: an hour ago, or the meter's start when that was later. */
  readonly since: number;
  readonly totalUsd: number;
  readonly roundTripUsd: number;
  readonly repeatUsd: number;
  readonly trades: number;
}

export class WashMeter {
  readonly #coins = new Map<string, CoinState>();
  readonly #startedAt: number;

  constructor(startedAt: number) {
    this.#startedAt = startedAt;
  }

  trade(coin: string, wallet: string, buy: boolean, tokens: number, usd: number | null, atMs: number): void {
    let c = this.#coins.get(coin);
    if (c === undefined) {
      if (this.#coins.size >= MAX_COINS) this.#forgetQuietest();
      c = { minutes: new Map(), wallets: new Map(), last: atMs };
      this.#coins.set(coin, c);
    }
    c.last = Math.max(c.last, atMs);
    const minuteAt = Math.floor(atMs / MINUTE_MS) * MINUTE_MS;
    let m = c.minutes.get(minuteAt);
    if (m === undefined) {
      m = { total: 0, round: 0, repeat: 0, trades: 0 };
      c.minutes.set(minuteAt, m);
      for (const k of c.minutes.keys()) if (k <= minuteAt - MINUTES * MINUTE_MS) c.minutes.delete(k);
    }
    m.trades += 1;
    const dollars = usd !== null && Number.isFinite(usd) && usd > 0 ? usd : null;
    if (dollars !== null) m.total += dollars;

    let w = c.wallets.get(wallet);
    if (w === undefined) {
      w = { recent: null, s0: 0, s1: 0, s2: 0, n: 0, counted: 0, priced: 0, sizedAt: 0 };
      c.wallets.set(wallet, w);
    }
    const recent = w.recent === null ? [] : w.recent.filter((l) => atMs - l.t <= ROUND_TRIP_MS);
    w.recent = recent;
    const leg: Leg = { buy, tokens, usd: dollars, t: atMs, seq: dollars === null ? -1 : w.priced, counted: false };
    /* The seq of size 0; size i is seq `first + i`. */
    const first = w.priced - w.n;

    /* V1: the other side within the window, for about the same tokens, not yet counted. */
    const other = recent.find((l) => l.buy !== buy && !l.counted && tokens > 0 && Math.abs(l.tokens - tokens) <= ROUND_TRIP_SHARE * Math.max(l.tokens, tokens));
    if (other !== undefined) {
      other.counted = true;
      if (other.seq >= first) w.counted |= 1 << (other.seq - first);
      leg.counted = true;
      m.round += (other.usd ?? 0) + (dollars ?? 0);
    }

    /* V2: the same dollar size as the wallet's last REPEAT_RUN trades. */
    if (dollars !== null) {
      let run = w.n === REPEAT_RUN;
      for (let i = 0; run && i < w.n; i += 1) run = Math.abs(sizeAt(w, i) - dollars) <= REPEAT_SHARE * dollars;
      if (run) {
        for (let i = 0; i < w.n; i += 1) {
          if ((w.counted & (1 << i)) === 0) {
            w.counted |= 1 << i;
            m.repeat += sizeAt(w, i);
            for (const l of recent) if (l.seq === first + i) l.counted = true;
          }
        }
        if (!leg.counted) {
          leg.counted = true;
          m.repeat += dollars;
        }
      }
      /* The new size goes last; past REPEAT_RUN the oldest goes, and its bit with it. */
      const bit = leg.counted ? 1 : 0;
      if (w.n === 0) { w.s0 = dollars; w.counted = bit; }
      else if (w.n === 1) { w.s1 = dollars; w.counted |= bit << 1; }
      else if (w.n === 2) { w.s2 = dollars; w.counted |= bit << 2; }
      else { w.s0 = w.s1; w.s1 = w.s2; w.s2 = dollars; w.counted = (w.counted >> 1) | (bit << 2); }
      if (w.n < REPEAT_RUN) w.n += 1;
      w.priced += 1;
      w.sizedAt = atMs;
    }
    recent.push(leg);
    if (recent.length > RECENT_PER_WALLET) recent.shift();
  }

  /** The coin's last hour (or since the meter started); null for a coin not traded in it. */
  read(coin: string, nowMs: number): VolumeRead | null {
    const c = this.#coins.get(coin);
    if (c === undefined) return null;
    const from = nowMs - MINUTES * MINUTE_MS;
    let totalUsd = 0;
    let roundTripUsd = 0;
    let repeatUsd = 0;
    let trades = 0;
    for (const [at, m] of c.minutes) {
      if (at + MINUTE_MS <= from) continue;
      totalUsd += m.total;
      roundTripUsd += m.round;
      repeatUsd += m.repeat;
      trades += m.trades;
    }
    return { since: Math.max(from, this.#startedAt), totalUsd, roundTripUsd: Math.min(roundTripUsd, totalUsd), repeatUsd: Math.min(repeatUsd, totalUsd - Math.min(roundTripUsd, totalUsd)), trades };
  }

  /** Coins quiet for the window are forgotten, and wallets quiet past the round-trip window drop their trades. */
  prune(nowMs: number): void {
    for (const [coin, c] of this.#coins) {
      if (nowMs - c.last > MINUTES * MINUTE_MS) {
        this.#coins.delete(coin);
        continue;
      }
      for (const [wallet, w] of c.wallets) {
        const last = w.recent?.[w.recent.length - 1]?.t ?? (w.n > 0 ? w.sizedAt : 0);
        if (nowMs - last > MINUTES * MINUTE_MS) c.wallets.delete(wallet);
        else if (nowMs - last > ROUND_TRIP_MS) w.recent = null;
      }
    }
  }

  get coins(): number {
    return this.#coins.size;
  }

  #forgetQuietest(): void {
    let quietest: string | null = null;
    let at = Number.POSITIVE_INFINITY;
    for (const [coin, c] of this.#coins) if (c.last < at) { at = c.last; quietest = coin; }
    if (quietest !== null) this.#coins.delete(quietest);
  }
}
