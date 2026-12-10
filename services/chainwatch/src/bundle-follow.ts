/**
 * WHAT A LAUNCH'S BUNDLE DID NEXT (0221, policy.v307; the owner, 2026-12-10, after $SHIBAGETTI). For a launch
 * whose block buyers other than the creator took at least `minShare` of the supply, this follows those
 * wallets for `windowMs` and counts, minute by minute from the launch, the tokens they sold and bought back,
 * the SOL their sells took out, and how many of them sold. One row per launch is handed to chart.ts when
 * the window is over.
 *
 * Why: $SHIBAGETTI (10 Dec) launched with 67% of its supply in seven wallets' hands. They sold a few hundred
 * dollars every ten to twenty seconds into real buyers for five minutes, so the price kept rising and the
 * young-coin hold passed it; they dumped two seconds after the push. A launch-block share alone cannot be a
 * screen: 24 runners of 26 Nov–9 Dec launched 60–92% bundled (reports in the push-quality memory). What
 * the bundle DOES before a push may tell the two apart, and nothing we keep says it: launch_open stops at
 * the first minute, the trade feed is per minute without wallets and starts only when a coin is watched.
 * Recorded only — nothing decides on it until it has been replayed against runners.
 *
 * Separate from launch-open.ts because that row is written once the creator's minute is over and its
 * tracker forgets the launch a minute later; this one lives for hours, and only for the bundled few
 * (a share under `minShare` is let go as soon as the block is over). It finds the block itself, by the same
 * rule (the creator is the opening buy's maker; the block is the buys within `blockWindowMs`), so it reads
 * nothing of the other tracker and costs no read of anything.
 *
 * ★ THE CHAIN'S CLOCK picks a trade's minute; the WALL CLOCK ends the window (a coin nobody trades is
 * still a row: a bundle that held is as much a fact as one that sold).
 *
 * What breaks if changed carelessly: a restart. The follow is in memory, so launches in flight when the
 * process stops are never written — a missing row, never a half-counted one that reads as "held".
 */

import { DEFAULT_POLICY, type LaunchSignalsPolicy } from '@insidor/contracts/policy.ts';

const MS_PER_MIN = 60_000;

export interface FollowTrade {
  readonly coin: string;
  readonly side: 'buy' | 'sell';
  readonly maker: string;
  /** SOL paid or received; null when the trade was quoted in another token. */
  readonly sol: number | null;
  readonly tokens: number;
  readonly atMs: number;
}

/** One launch's bundle over its window; the minute lists are parallel, holding only minutes with a bundle trade. */
export interface BundleFollowRow {
  readonly address: string;
  readonly launchedAtMs: number;
  /** The block's wallets other than the creator, as followed (at most `blockBuyersKept`). */
  readonly wallets: number;
  /** The tokens they bought in the block, whole tokens. */
  readonly bundleTokens: number;
  readonly windowMs: number;
  /** Minutes since the launch (0 = the launch's own minute) with a trade by a bundle wallet. */
  readonly minutes: readonly number[];
  readonly soldTokens: readonly number[];
  /** SOL their sells took out; a sell quoted in another token adds tokens but no SOL. */
  readonly soldSol: readonly number[];
  readonly boughtTokens: readonly number[];
  readonly sells: readonly number[];
  /** Distinct bundle wallets that sold in the minute. */
  readonly sellers: readonly number[];
}

interface Minute {
  soldTokens: number;
  soldSol: number;
  boughtTokens: number;
  sells: number;
  readonly sellers: Set<string>;
}

interface Follow {
  readonly atMs: number;
  readonly seenAtMs: number;
  dev: string | null;
  sawFirst: boolean;
  /** The block is over and the share passed: following. False while still inside the block. */
  following: boolean;
  readonly wallets: Set<string>;
  bundleTokens: number;
  readonly minutes: Map<number, Minute>;
}

export class BundleFollows {
  readonly #f = new Map<string, Follow>();
  readonly #p: LaunchSignalsPolicy;
  #ready: BundleFollowRow[] = [];

  constructor(policy: LaunchSignalsPolicy = DEFAULT_POLICY.launchSignals) {
    this.#p = policy;
  }

  /** The relay showed this coin launching at `atMs`. */
  launched(coin: string, atMs: number, nowMs: number): void {
    if (!this.#p.bundleFollow.on || this.#f.has(coin)) return;
    this.#f.set(coin, { atMs, seenAtMs: nowMs, dev: null, sawFirst: false, following: false, wallets: new Set(), bundleTokens: 0, minutes: new Map() });
  }

  /** One trade leg of any coin; only a launch being followed counts it. */
  trade(t: FollowTrade): void {
    const f = this.#f.get(t.coin);
    if (f === undefined) return;
    const since = t.atMs - f.atMs;
    if (!f.following) {
      if (since <= this.#p.blockWindowMs) {
        if (!f.sawFirst) {
          f.sawFirst = true;
          if (t.side === 'buy') f.dev = t.maker;
          /* The creator's opening buy is the dev's, never the bundle's (launch-open.ts, the same rule). */
          if (t.side === 'buy') return;
        }
        if (t.side === 'buy' && t.tokens > 0 && t.maker !== f.dev) {
          if (!f.wallets.has(t.maker) && f.wallets.size < this.#p.blockBuyersKept) f.wallets.add(t.maker);
          if (f.wallets.has(t.maker)) f.bundleTokens += t.tokens;
        }
        return;
      }
      /* The block is over: a bundle under the share is let go here, so the follow holds only the few. */
      if (!this.#decide(t.coin, f)) return;
    }
    if (since > this.#p.bundleFollow.windowMs || !f.wallets.has(t.maker) || !(t.tokens > 0)) return;
    const minute = Math.max(0, Math.floor(since / MS_PER_MIN));
    let m = f.minutes.get(minute);
    if (m === undefined) {
      m = { soldTokens: 0, soldSol: 0, boughtTokens: 0, sells: 0, sellers: new Set() };
      f.minutes.set(minute, m);
    }
    if (t.side === 'buy') m.boughtTokens += t.tokens;
    else {
      m.soldTokens += t.tokens;
      if (t.sol !== null && t.sol >= 0) m.soldSol += t.sol;
      m.sells += 1;
      m.sellers.add(t.maker);
    }
  }

  /** The follows whose window is over by the wall clock; a block nobody traded past is decided here too. */
  take(nowMs: number): readonly BundleFollowRow[] {
    for (const [coin, f] of this.#f) {
      if (!f.following && nowMs - f.seenAtMs > this.#p.blockWindowMs + MS_PER_MIN) {
        if (!this.#decide(coin, f)) continue;
      }
      if (f.following && nowMs - f.seenAtMs >= this.#p.bundleFollow.windowMs) {
        this.#f.delete(coin);
        this.#ready.push(this.#row(coin, f));
      }
    }
    const out = this.#ready;
    this.#ready = [];
    return out;
  }

  /** Launches held now, for the log and the memory check. */
  size(): number {
    return this.#f.size;
  }

  #decide(coin: string, f: Follow): boolean {
    if (f.wallets.size === 0 || f.bundleTokens / this.#p.supplyTokens < this.#p.bundleFollow.minShare || f.bundleTokens > this.#p.supplyTokens) {
      this.#f.delete(coin);
      return false;
    }
    f.following = true;
    return true;
  }

  #row(coin: string, f: Follow): BundleFollowRow {
    const keys = [...f.minutes.keys()].sort((a, b) => a - b);
    const at = (k: number): Minute => f.minutes.get(k) as Minute;
    return {
      address: coin,
      launchedAtMs: f.atMs,
      wallets: f.wallets.size,
      bundleTokens: f.bundleTokens,
      windowMs: this.#p.bundleFollow.windowMs,
      minutes: keys,
      soldTokens: keys.map((k) => at(k).soldTokens),
      soldSol: keys.map((k) => at(k).soldSol),
      boughtTokens: keys.map((k) => at(k).boughtTokens),
      sells: keys.map((k) => at(k).sells),
      sellers: keys.map((k) => at(k).sellers.size),
    };
  }
}
