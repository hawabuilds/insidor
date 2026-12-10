/**
 * EVERY LAUNCH AND WHAT IT DID, KEPT FOR GOOD IN THE PRIVATE ARCHIVE BUCKET (the owner, 2026-11-08:
 * "I want this data to start collecting today and not stop", and never add database load). From the
 * same trades the candles take, it follows each launch it saw and writes, one gzip file per hour:
 *
 *   launches/<day>/<HH>   creator, name, ticker, metadata link, every first-minute buy (wallet, SOL,
 *                         ms after launch), first-second buyers, dev buy, launch-block share
 *   outcomes/<h>/<day>/<HH>  at 1 hour, 24 hours and 7 days after launch: peak cap and when, end cap,
 *                         crash (to 20% of peak), graduation, dev and launch-block wallets selling
 *   graduations/<day>/<HH>   a launched coin first seen trading outside its launch pool
 *
 * These feed the team, peak-time, rug and smart-wallet work, all owner-only until the owner says.
 * NOTHING HERE TOUCHES THE DATABASE: the launch_open rows chart.ts writes are unchanged.
 *
 * Its own file beside chart.ts and launch-open.ts so the candles and the first-second rows cannot be
 * slowed or broken by it: wiring.ts hands it the same trades, and every failure here is noted and kept
 * for the next pass, never thrown into the trade path.
 *
 * ★ A RESTART IS A HOLE THAT IS SAID. The follow state is saved to the bucket every
 * `CHECKPOINT_EVERY_MS` and read back at boot; the time between the last save and the boot is a gap,
 * and any outcome whose window overlaps a gap is written `complete: false`. Launches during the gap were
 * never seen and are simply absent from their hour.
 *
 * ★ FOLLOWED FOR 7 DAYS ONLY WHILE ALIVE. After its 24-hour record a coin that is under `ALIVE_CAP_USD`
 * and has not traded for `QUIET_MS` is dropped; it gets no 7-day record. Without this every launch of
 * the week would be held in memory (about 300,000).
 *
 * ★ ITS MEMORY IS THE HOLDERS (2026-12-02, looking for the out-of-memory crashes). Replayed at the relay's
 * rate the book held some 5 million wallet balances ten hours in and 1.1 GB a day in, most of it busy coins
 * at `MAX_HOLDERS`, and its save outgrew one string at about 16 hours (now saved in parts). It is
 * bounded by the day and the cap, not by the heap. A lower cap, or a save without the balances, would bound
 * it; both change what the files say, so neither is made here.
 *
 * ★ THE BOOK ANSWERS WHO HOLDS A COIN (GET /holders, 2026-12-05; the owner: "stop using helius completely where
 * pumpapi can do the job"). On 5 Dec the keyed chain endpoint ran out of credit at 10:52 UTC and the runner's
 * bundle screen, which asked it for each coin's twenty largest accounts, could read no coin: $Fluffball's early
 * pick at $17.5K was held back as unread and nobody was told. The book already kept every wallet's trades from
 * the coin's birth; it now also applies the relay's token transfers (a bundler's equal split is a transfer, not a
 * trade) and keeps the pool's own balance, so its twenty largest are the chain's list in all but name. It answers
 * `complete: false` — and the runner then asks the chain as before — for a coin it did not follow whole: one
 * born before this book followed transfers (`tf`), one with a restart's gap in its life, or one past
 * `MAX_HOLDERS`. A coin it does not hold is `{ held: false }`, never an empty list.
 *
 * What breaks if changed carelessly: the snapshot rule. A horizon's figures are taken from the trades
 * BEFORE launch + horizon (the first trade past it snapshots first), so a file written up to an hour
 * later still says what the coin had done by exactly that horizon.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import { DEFAULT_POLICY } from '@insidor/contracts';
import {
  encodeRecords, graduationsPath, launchesPath, outcomesPath, TRACKER_STATE_PATH,
  type GraduationRecord, type LaunchRecord, type OutcomeRecord,
} from '@insidor/storage-supabase/launch-archive.ts';
import { promisify } from 'node:util';
import { gunzipSync, gzip, gzipSync } from 'node:zlib';

import { ownCopy, type ChartTick } from './chart.ts';

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
/** A file is written this long after the last moment it covers, for late trades to land. */
const SETTLE_MS = 3 * MINUTE_MS;
const HORIZONS = { '1h': HOUR_MS, '24h': 24 * HOUR_MS, '7d': 7 * 24 * HOUR_MS } as const;
type Horizon = keyof typeof HORIZONS;
/**
 * ★ EVERY HOUR, NOT EVERY 3 MINUTES (2026-12-10, the owner's call after the Railway bill). Each save is the whole
 * book sent to the bucket — 321 MB gzipped on 8 Dec, nearly all of it wallet addresses that do not compress — and
 * Railway charges for every byte that leaves it: at 3 minutes the saves were ~150 GB a day, about half of the whole
 * Railway bill (~$190 a month). Hourly is ~8 GB a day (~$12 a month). The price: a restart's gap — outcomes over it
 * written `complete: false` — is up to an hour instead of 3 minutes. (3 minutes came from 9 Nov, when a redeploy's
 * save on the way out did not land in time; it is still tried on the way out.)
 */
const CHECKPOINT_EVERY_MS = HOUR_MS;
/**
 * ★ SAVED IN PARTS (2026-12-10). The book was one JSON string, and V8 refuses a string past about 512 million
 * characters ("Invalid string length"): from 19:54 UTC on 8 Dec no save fit, and nothing was saved for 38 hours.
 * Now the coins go in parts of about this many characters (gzip each, put each), then a small head naming them.
 * Only one part's string is alive at a time, so a save also no longer puts half a gigabyte on the heap at once.
 */
const STATE_PART_MAX_CHARS = 32_000_000;
const STATE_PARTS_PREFIX = 'state/chainwatch-tracker/';
/* Compressed on the thread pool, not the event loop. Replayed, a save four hours into the book held the loop
   about 3.7 s, 3.2 s of it compressing (the JSON 0.5 s), and 20 s fifteen hours in — every 3 minutes, with
   the relay's frames waiting behind it. */
const gzipAsync = promisify(gzip);
const PASS_EVERY_MS = MINUTE_MS;
/** Kept past 24 hours only when at least this big, or when it traded within `QUIET_MS`. */
const ALIVE_CAP_USD = 5_000;
const QUIET_MS = 6 * HOUR_MS;
/** "Crashed": the cap fell to this share of the peak so far, after a peak of `CRASH_MIN_RUN`× the opening cap. */
const CRASH_SHARE = 0.2;
const CRASH_MIN_RUN = 2;
const MAX_MINUTE_BUYS = 80;
/* Take-off marks: the first time a coin reached each cap, and each multiple of its opening cap ("beat the runner"
   is our pick and push time against these). */
const CAP_MARKS: readonly [string, number][] = [['15k', 15_000], ['50k', 50_000], ['100k', 100_000], ['1m', 1_000_000]];
const RUN_MARKS: readonly [string, number][] = [['2x', 2], ['5x', 5], ['10x', 10]];
const MAX_BUNDLE_WALLETS = 40;
/* Holders followed per coin, from trades (buys less sells); past this new wallets are not added and the share is marked capped. */
const MAX_HOLDERS = 5_000;
/** A hard ceiling on coins followed at once: past it new launches are counted and skipped, never crash the process. */
const MAX_COINS = 250_000;
const META_KEEP_MS = 15 * MINUTE_MS;
const WRAPPED_SOL = 'So11111111111111111111111111111111111111112';
const DOLLARS = new Set(['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB']);
const SIGNALS = DEFAULT_POLICY.launchSignals;

export interface ArchivePort {
  put(path: string, body: Uint8Array): Promise<void>;
  get(path: string): Promise<Uint8Array | null>;
  /** The keys under a prefix: what `keepStoredFiles` checks at boot. */
  list?(prefix: string): Promise<readonly string[]>;
}

export interface LaunchMeta { readonly name: string | null; readonly symbol: string | null; readonly creator: string | null; readonly metadataUri: string | null }

interface Snap { peak: number | null; peakAt: number | null; end: number | null; crashAt: number | null; grad: number | null; devFirstSell: number | null; devSoldShare: number | null; bundleFirstSell: number | null; bundleSoldShare: number | null; trades: number; buys: number; top10Share: number | null; holders: number | null; reachedAt: Record<string, number> }

interface Coin {
  a: string; t: number; pool: string | null; creator: string | null;
  name: string | null; symbol: string | null; uri: string | null;
  buys1m: { w: string; sol: number | null; ms: number; tok?: number }[] | null;
  firstSec: string[]; devBuySol: number | null; devBuyUsd: number | null;
  blockTokens: number; devTokens: number; devSold: number; devFirstSell: number | null;
  bundle: string[]; bundleTokens: number; bundleSold: number; bundleFirstSell: number | null;
  openCap: number | null; peak: number | null; peakAt: number | null; end: number | null; crashAt: number | null;
  grad: number | null; trades: number; buys: number; last: number;
  /** Each wallet's tokens from its own trades (buys less sells) and, from `tf` on, its token transfers. */
  held: Record<string, number>; heldCapped: boolean;
  /** Followed from birth with transfers applied (GET /holders): absent on a coin born before they were. */
  tf?: true;
  /** The pool's own balance of the coin after its latest frame, whole tokens (on the curve: the tokens still for sale). */
  pt?: number;
  /** The coin's supply as its frames state it, whole tokens: on the curve its account holds what no wallet does. */
  sp?: number;
  /** The curve's reserves after its latest trade on the curve: virtual tokens, virtual SOL, real tokens, real SOL. */
  cv?: [number, number, number, number];
  /** The creator's opening buy, from the launch frame's own legs: tokens, SOL, cap in SOL after it. */
  op?: [number, number, number | null];
  /** How many wallets `held` has: counted as they are added, never by listing them on every trade (a
   *  coin at `MAX_HOLDERS` made each of its trades list 5,000 keys). Absent on a state saved before it. */
  heldN?: number;
  /** When each take-off mark was first reached (CAP_MARKS, RUN_MARKS). */
  reached: Record<string, number>;
  snaps: Partial<Record<Horizon, Snap>>;
}

interface Gap { from: number; to: number }

export interface LaunchArchiveDeps {
  readonly archive: ArchivePort | null;
  readonly solUsd: () => number | null;
  readonly now: () => number;
  readonly note: (level: 'info' | 'warn', msg: string, fields: Readonly<Record<string, unknown>>) => void;
  readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
}

export interface LaunchArchive {
  readonly onTrades: (coin: string, ticks: readonly ChartTick[], launch: boolean, seenAtMs: number, pool?: PoolState | null) => void;
  readonly meta: (address: string, m: LaunchMeta) => void;
  run(signal: AbortSignal): Promise<void>;
  /**
   * ★ GET /launch?coin=<mint> (2026-11-24): a launch whose hour file is not written yet, from the follow
   * book: its creator, pool and first-minute buys (wallet, SOL, tokens, ms after launch), the same record
   * the archive will hold. The read service's Info tab asks here for the last hour's coins and reads the
   * archive for older ones (services/read early-buys.ts); the two meet exactly, as the book lets a coin's
   * buys go when its file is written. `{ held: false }` for a coin it does not hold. A memory read only.
   */
  serve(req: IncomingMessage, res: ServerResponse): boolean;
  /** A transfer frame's token legs, applied to the holders of the coins the book follows. */
  readonly onTransfers: (moves: readonly { readonly mint: string; readonly from: string; readonly to: string; readonly amount: number }[]) => void;
  /** The creator's opening buy of a coin the book saw launch; null when it did not, or the launch carried no buy. */
  readonly opening: (address: string) => { readonly creatorBuyTokens: number; readonly creatorBuySol: number; readonly launchMcapSol: number | null } | null;
}

/** A frame's pool after it, as the relay socket states it (relay-trade-socket.ts `PoolState`). */
export interface PoolState {
  readonly pool: string;
  readonly poolTokens: number | null;
  readonly supply: number | null;
  readonly curve: { readonly virtualTokens: number; readonly virtualSol: number; readonly realTokens: number; readonly realSol: number } | null;
}

/** How many of a coin's largest accounts GET /holders lists: the chain's own list length. */
const HOLDERS_LISTED = 20;
/** A whole-token amount from a float sum of six-decimal amounts: rounded to the unit first, so 301,079.9999999 is 301,080. */
const wholeTokens = (n: number): number => Math.floor(Math.round(n * 1e6) / 1e6);

/** What GET /holders answers for a coin the book holds. */
export interface HoldersAnswer {
  readonly held: true;
  /** Followed whole: from birth, with transfers, no gap, under `MAX_HOLDERS`. False: the caller asks elsewhere. */
  readonly complete: boolean;
  /** The largest accounts' whole-token balances, largest first, the pool's own among them (the chain lists it too). */
  readonly amounts: readonly string[];
  /** The curve's reserves after its latest curve trade; null once it trades elsewhere or none was seen. */
  readonly curve: { readonly virtualTokens: number; readonly virtualSol: number; readonly realTokens: number; readonly realSol: number } | null;
}

const hourOf = (ms: number): number => Math.floor(ms / HOUR_MS) * HOUR_MS;

/** The follow book on its own, without the bucket: what tests drive. */
export class LaunchBook {
  readonly coins = new Map<string, Coin>();
  readonly gaps: Gap[] = [];
  /** Hour start → which file kinds are written for it. */
  readonly written = new Map<number, Set<string>>();
  readonly grads = new Map<number, GraduationRecord[]>();
  private readonly pendingMeta = new Map<string, { m: LaunchMeta; at: number }>();
  skipped = 0;

  meta(address: string, m: LaunchMeta, now: number): void {
    const c = this.coins.get(address);
    if (c !== undefined) { c.name ??= m.name; c.symbol ??= m.symbol; c.uri ??= m.metadataUri; c.creator ??= m.creator; return; }
    if (this.pendingMeta.size > 20_000) for (const [k, v] of this.pendingMeta) if (now - v.at > META_KEEP_MS) this.pendingMeta.delete(k);
    this.pendingMeta.set(address, { m, at: now });
  }

  launched(address: string, atMs: number, creator: string | null): void {
    if (this.coins.has(address)) return;
    if (this.coins.size >= MAX_COINS) { this.skipped += 1; return; }
    const pm = this.pendingMeta.get(address)?.m;
    this.pendingMeta.delete(address);
    this.coins.set(address, {
      a: address, t: atMs, pool: null, creator: creator ?? pm?.creator ?? null,
      name: pm?.name ?? null, symbol: pm?.symbol ?? null, uri: pm?.metadataUri ?? null,
      buys1m: [], firstSec: [], devBuySol: null, devBuyUsd: null, heldN: 0,
      blockTokens: 0, devTokens: 0, devSold: 0, devFirstSell: null,
      bundle: [], bundleTokens: 0, bundleSold: 0, bundleFirstSell: null,
      openCap: null, peak: null, peakAt: null, end: null, crashAt: null, grad: null, trades: 0, buys: 0, last: atMs, held: {}, heldCapped: false, reached: {}, snaps: {},
      tf: true,
    });
  }

  /** The launch frame's own legs: the creator's opening buy, when it is in SOL. */
  opened(address: string, legs: readonly { readonly side: 'buy' | 'sell'; readonly trader: string; readonly tokens: number; readonly quoteAmount: number; readonly quoteMint: string; readonly capQuote?: number | null }[]): void {
    const c = this.coins.get(address);
    if (c === undefined || c.op !== undefined || c.creator === null) return;
    const own = legs.filter((l) => l.side === 'buy' && l.trader === c.creator);
    if (own.length === 0 || own.some((l) => l.quoteMint !== WRAPPED_SOL)) return;
    const last = own[own.length - 1];
    c.op = [own.reduce((a, l) => a + l.tokens, 0), own.reduce((a, l) => a + l.quoteAmount, 0), last?.capQuote ?? null];
  }

  opening(address: string): { readonly creatorBuyTokens: number; readonly creatorBuySol: number; readonly launchMcapSol: number | null } | null {
    const op = this.coins.get(address)?.op;
    return op === undefined ? null : { creatorBuyTokens: op[0], creatorBuySol: op[1], launchMcapSol: op[2] };
  }

  /**
   * A frame's pool state, after its legs: on the curve from the curve alone (a launch with no buy names it first);
   * once graduated, from the pool it trades in (a crumb of a pool seeded elsewhere can stand in for a frame: one
   * account of the twenty listed).
   */
  poolState(address: string, s: PoolState): void {
    const c = this.coins.get(address);
    if (c === undefined) return;
    if (c.pool === null) c.pool = s.pool;
    if (s.pool !== c.pool && c.grad === null) return;
    if (s.poolTokens !== null) c.pt = s.poolTokens;
    if (s.supply !== null) c.sp = s.supply;
    if (s.curve !== null && c.grad === null) c.cv = [s.curve.virtualTokens, s.curve.virtualSol, s.curve.realTokens, s.curve.realSol];
  }

  /** One token transfer, applied to both wallets of a coin the book follows with transfers. */
  transfer(m: { readonly mint: string; readonly from: string; readonly to: string; readonly amount: number }): void {
    const c = this.coins.get(m.mint);
    if (c === undefined || c.tf !== true || c.held === undefined) return;
    this.move(c, m.from, -m.amount);
    this.move(c, m.to, m.amount);
  }

  private move(c: Coin, wallet: string, delta: number): void {
    const had = c.held[wallet];
    c.heldN ??= Object.keys(c.held).length;
    if (had !== undefined || c.heldN < MAX_HOLDERS) {
      if (had === undefined) c.heldN += 1;
      c.held[wallet] = (had ?? 0) + delta;
    } else c.heldCapped = true;
  }

  /** GET /holders: the coin's largest accounts as the chain would list them, or null when the book does not hold it. */
  holders(address: string): HoldersAnswer | null {
    const c = this.coins.get(address);
    if (c === undefined || c.held === undefined) return null;
    const wallets = Object.values(c.held).map(wholeTokens).filter((v) => v > 0);
    /* ★ On the curve its account holds the whole supply no wallet holds — the tokens for sale AND those kept
       back for the pool it graduates to — and the chain lists that one balance (with the usual curve, 206.9M
       more than the tokens for sale). Once graduated, the pool's own balance is what it holds. */
    const outside = Object.values(c.held).reduce((a, v) => a + Math.max(0, v), 0);
    const onCurve = c.grad === null && c.pool === 'pump';
    const pool = onCurve && c.sp !== undefined && c.sp - outside >= 0 ? c.sp - outside : c.pt;
    if (pool !== undefined && wholeTokens(pool) > 0) wallets.push(wholeTokens(pool));
    const amounts = wallets.sort((a, b) => b - a).slice(0, HOLDERS_LISTED).map(String);
    const gapped = this.gaps.some((g) => g.to > c.t);
    const cv = c.cv;
    return {
      held: true,
      complete: c.tf === true && !c.heldCapped && !gapped,
      amounts,
      curve: cv === undefined || c.grad !== null ? null : { virtualTokens: cv[0], virtualSol: cv[1], realTokens: cv[2], realSol: cv[3] },
    };
  }

  private holderFacts(c: Coin): { top10Share: number | null; holders: number | null } {
    if (c.held === undefined) return { top10Share: null, holders: null };
    const pos = Object.values(c.held).filter((v) => v > 0).sort((a, b) => b - a);
    if (pos.length === 0) return { top10Share: null, holders: 0 };
    const top = pos.slice(0, 10).reduce((x, y) => x + y, 0);
    return { top10Share: c.heldCapped ? null : Math.min(1, top / SIGNALS.supplyTokens), holders: pos.length };
  }

  private snap(c: Coin): Snap {
    return {
      ...this.holderFacts(c),
      reachedAt: { ...(c.reached ?? {}) },
      peak: c.peak, peakAt: c.peakAt, end: c.end, crashAt: c.crashAt, grad: c.grad,
      devFirstSell: c.devFirstSell, devSoldShare: c.devTokens > 0 ? Math.min(1, c.devSold / c.devTokens) : null,
      bundleFirstSell: c.bundleFirstSell, bundleSoldShare: c.bundleTokens > 0 ? Math.min(1, c.bundleSold / c.bundleTokens) : null,
      trades: c.trades, buys: c.buys,
    };
  }

  trade(t: { coin: string; side: 'buy' | 'sell'; maker: string; sol: number | null; usd: number | null; capUsd: number | null; tokens: number; pool: string; atMs: number }): GraduationRecord | null {
    const c = this.coins.get(t.coin);
    if (c === undefined) return null;
    for (const h of Object.keys(HORIZONS) as Horizon[]) if (c.snaps[h] === undefined && t.atMs >= c.t + HORIZONS[h]) c.snaps[h] = this.snap(c);
    const ms = Math.max(0, t.atMs - c.t);
    c.trades += 1;
    c.last = Math.max(c.last, t.atMs);
    let grad: GraduationRecord | null = null;
    if (c.pool === null) c.pool = t.pool;
    else if (t.pool !== c.pool && c.grad === null) { c.grad = t.atMs; grad = { address: c.a, seenAt: t.atMs, pool: t.pool }; }
    const isDev = c.creator !== null && t.maker === c.creator;
    if (c.held !== undefined) this.move(c, t.maker, t.side === 'buy' ? t.tokens : -t.tokens);
    if (t.side === 'buy') {
      c.buys += 1;
      if (c.buys1m !== null && ms < MINUTE_MS && c.buys1m.length < MAX_MINUTE_BUYS) c.buys1m.push({ w: t.maker, sol: t.sol, ms, tok: t.tokens });
      if (ms < 1_000 && !isDev && !c.firstSec.includes(t.maker) && c.firstSec.length < SIGNALS.firstBuyersKept) c.firstSec.push(t.maker);
      if (ms <= SIGNALS.blockWindowMs) c.blockTokens += t.tokens;
      if (isDev) { c.devTokens += t.tokens; if (ms < MINUTE_MS) { c.devBuySol = (c.devBuySol ?? 0) + (t.sol ?? 0); c.devBuyUsd = (c.devBuyUsd ?? 0) + (t.usd ?? 0); } }
      else if (ms <= SIGNALS.blockWindowMs && c.bundle.length < MAX_BUNDLE_WALLETS) { if (!c.bundle.includes(t.maker)) c.bundle.push(t.maker); c.bundleTokens += t.tokens; }
      else if (c.bundle.includes(t.maker)) c.bundleTokens += t.tokens;
    } else {
      if (isDev) { c.devSold += t.tokens; c.devFirstSell ??= t.atMs; }
      if (c.bundle.includes(t.maker)) { c.bundleSold += t.tokens; c.bundleFirstSell ??= t.atMs; }
    }
    if (t.capUsd !== null && t.capUsd > 0) {
      c.openCap ??= t.capUsd;
      c.end = t.capUsd;
      if (c.peak === null || t.capUsd > c.peak) { c.peak = t.capUsd; c.peakAt = t.atMs; }
      c.reached ??= {};
      for (const [k, v] of CAP_MARKS) if (c.reached[k] === undefined && t.capUsd >= v) c.reached[k] = t.atMs;
      if (c.openCap !== null) for (const [k, m] of RUN_MARKS) if (c.reached[k] === undefined && t.capUsd >= m * c.openCap) c.reached[k] = t.atMs;
      if (c.crashAt === null && c.peak >= CRASH_MIN_RUN * (c.openCap ?? c.peak) && t.capUsd <= CRASH_SHARE * c.peak) c.crashAt = t.atMs;
    }
    return grad;
  }

  private complete(c: Coin, h: Horizon): boolean {
    const from = c.t;
    const to = c.t + HORIZONS[h];
    return !this.gaps.some((g) => g.from < to && g.to > from);
  }

  launchRecord(c: Coin): LaunchRecord {
    return {
      address: c.a, launchedAt: c.t, pool: c.pool, creator: c.creator, buyers: c.firstSec.length + (c.devBuySol !== null ? 1 : 0),
      buys: c.buys1m?.filter((b) => b.ms < 1_000).length ?? 0, devBuyUsd: c.devBuyUsd, devBuySol: c.devBuySol,
      blockShare: c.blockTokens > 0 ? Math.min(1, c.blockTokens / SIGNALS.supplyTokens) : null, firstBuyers: c.firstSec,
      devSold: c.devBuySol === null ? null : c.devFirstSell !== null && c.devFirstSell - c.t <= SIGNALS.devSellWindowMs,
      name: c.name, symbol: c.symbol, metadataUri: c.uri, minuteBuys: c.buys1m,
    };
  }

  outcomeRecord(c: Coin, h: Horizon): OutcomeRecord {
    const s = c.snaps[h] ?? this.snap(c);
    return {
      address: c.a, launchedAt: c.t, horizon: h, complete: this.complete(c, h),
      peakCapUsd: s.peak, peakAt: s.peakAt, endCapUsd: s.end, crashAt: s.crashAt, graduatedAt: s.grad,
      devFirstSellAt: s.devFirstSell, devSoldShare: s.devSoldShare, bundleFirstSellAt: s.bundleFirstSell, bundleSoldShare: s.bundleSoldShare,
      trades: s.trades, buys: s.buys, top10Share: s.top10Share, holders: s.holders, reachedAt: s.reachedAt ?? {},
    };
  }

  /** The files due at `now`, each with what to do once it is stored. */
  due(now: number): { path: string; body: Uint8Array; done: () => void }[] {
    const byHour = new Map<number, Coin[]>();
    for (const c of this.coins.values()) { const h = hourOf(c.t); const l = byHour.get(h); if (l === undefined) byHour.set(h, [c]); else l.push(c); }
    const out: { path: string; body: Uint8Array; done: () => void }[] = [];
    const mark = (h: number, kind: string) => { const s = this.written.get(h) ?? new Set<string>(); s.add(kind); this.written.set(h, s); };
    const has = (h: number, kind: string) => this.written.get(h)?.has(kind) === true;
    for (const [h, coins] of byHour) {
      if (!has(h, 'launches') && now >= h + HOUR_MS + MINUTE_MS + SETTLE_MS) {
        out.push({ path: launchesPath(h), body: encodeRecords(coins.map((c) => this.launchRecord(c))), done: () => { mark(h, 'launches'); for (const c of coins) c.buys1m = null; } });
      }
      for (const hz of Object.keys(HORIZONS) as Horizon[]) {
        if (has(h, hz) || now < h + HOUR_MS + HORIZONS[hz] + SETTLE_MS) continue;
        if (hz === '7d' && !has(h, '24h')) continue;
        out.push({
          path: outcomesPath(hz, h), body: encodeRecords(coins.map((c) => this.outcomeRecord(c, hz))),
          done: () => {
            mark(h, hz);
            if (hz === '24h') for (const c of coins) { if ((c.end ?? 0) < ALIVE_CAP_USD && now - c.last > QUIET_MS) this.coins.delete(c.a); }
            if (hz === '7d') { for (const c of coins) this.coins.delete(c.a); this.written.delete(h); }
          },
        });
      }
    }
    for (const [h, list] of this.grads) {
      if (now < h + HOUR_MS + SETTLE_MS) continue;
      out.push({ path: graduationsPath(h), body: encodeRecords(list), done: () => this.grads.delete(h) });
    }
    while (this.gaps.length > 0 && (this.gaps[0]?.to ?? 0) < now - HORIZONS['7d'] - 2 * HOUR_MS) this.gaps.shift();
    return out;
  }

  grad(g: GraduationRecord): void {
    const h = hourOf(g.seenAt);
    const l = this.grads.get(h);
    if (l === undefined) this.grads.set(h, [g]); else l.push(g);
  }

  /** The whole book as one file: the old layout, which `restore` still reads. Tests use it; the bucket gets `partJsons` + `headJson`. */
  save(now: number): Uint8Array {
    return gzipSync(Buffer.from(JSON.stringify({ ...this.head(now), coins: [...this.coins.values()] })));
  }

  /**
   * The coins as JSON arrays of at most about `maxChars` each (one coin over it is a part of its own). Lazy, so
   * only one part's string is alive at a time; a coin added between parts is picked up by the map's iterator.
   */
  *partJsons(maxChars: number): Generator<string> {
    let buf: string[] = [];
    let chars = 0;
    for (const c of this.coins.values()) {
      const j = JSON.stringify(c);
      if (buf.length > 0 && chars + j.length > maxChars) { yield `[${buf.join(',')}]`; buf = []; chars = 0; }
      buf.push(j);
      chars += j.length + 1;
    }
    if (buf.length > 0) yield `[${buf.join(',')}]`;
  }

  /** Everything but the coins, plus where the coins were put: written LAST, so it only ever names parts that landed. */
  headJson(now: number, parts: { readonly slot: string; readonly count: number }): string {
    return JSON.stringify({ ...this.head(now), parts });
  }

  private head(now: number): { savedAt: number; gaps: Gap[]; written: [number, string[]][]; grads: [number, GraduationRecord[]][] } {
    return { savedAt: now, gaps: this.gaps, written: [...this.written].map(([h, s]) => [h, [...s]]), grads: [...this.grads] };
  }

  /**
   * Restores a saved head (or a whole old-layout file); the time since it was saved becomes a gap. Null when
   * there was nothing usable; otherwise the parts still to read with `restoreCoins` (none for the old layout).
   */
  restore(bytes: Uint8Array, now: number): { readonly slot: string; readonly count: number } | null {
    const o = JSON.parse(gunzipSync(bytes).toString('utf8')) as { savedAt: number; gaps: Gap[]; written: [number, string[]][]; grads: [number, GraduationRecord[]][]; coins?: Coin[]; parts?: { slot: string; count: number } };
    if (typeof o.savedAt !== 'number' || now - o.savedAt > HORIZONS['7d']) return null;
    for (const g of o.gaps ?? []) this.gaps.push(g);
    this.gaps.push({ from: o.savedAt, to: now });
    for (const [h, s] of o.written ?? []) this.written.set(h, new Set(s));
    for (const [h, l] of o.grads ?? []) this.grads.set(h, l);
    for (const c of o.coins ?? []) if (!this.coins.has(c.a)) this.coins.set(c.a, c);
    return o.parts ?? { slot: '', count: 0 };
  }

  /** One saved part's coins, added to the book. */
  restoreCoins(bytes: Uint8Array): void {
    for (const c of JSON.parse(gunzipSync(bytes).toString('utf8')) as Coin[]) if (!this.coins.has(c.a)) this.coins.set(c.a, c);
  }
}

export function createLaunchArchive(deps: LaunchArchiveDeps): LaunchArchive {
  const book = new LaunchBook();
  const startedAt = deps.now();
  let ready = deps.archive === null;
  let failures = 0;
  const quoteUsd = (mint: string): number | null => (mint === WRAPPED_SOL ? deps.solUsd() : DOLLARS.has(mint) ? 1 : null);

  return {
    serve(req, res) {
      const url = new URL(req.url ?? '/', 'http://local');
      if (url.pathname === '/holders') {
        const coin = url.searchParams.get('coin') ?? '';
        const h = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(coin) ? book.holders(coin) : null;
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(JSON.stringify(h ?? { held: false }));
        return true;
      }
      if (url.pathname !== '/launch') return false;
      const coin = url.searchParams.get('coin') ?? '';
      const c = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(coin) ? book.coins.get(coin) : undefined;
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify(c === undefined || c.buys1m === null ? { held: false } : { held: true, launchedAt: c.t, pool: c.pool, creator: c.creator, minuteBuys: c.buys1m }));
      return true;
    },
    meta: (address, m) => book.meta(address, m, deps.now()),
    opening: (address) => book.opening(address),
    onTransfers: (moves) => {
      if (deps.archive === null) return;
      try {
        for (const m of moves) book.transfer(m);
      } catch (e) {
        failures += 1;
        if (failures === 1 || failures % 1_000 === 0) deps.note('warn', 'launch archive: a transfer was not followed', { err: e instanceof Error ? e.message : String(e), failures });
      }
    },
    onTrades: (coin, ticks, launch, seenAtMs, pool) => {
      if (deps.archive === null) return;
      try {
        /* A copy, not the socket's slice of the frame: the book keeps the key a day and more (chart.ts `ownCopy`). */
        if (launch) {
          const own = ownCopy(coin);
          book.launched(own, ticks[0]?.atMs ?? seenAtMs, ticks[0]?.trader ?? null);
          book.opened(own, ticks);
        }
        for (const t of ticks) {
          const q = quoteUsd(t.quoteMint);
          const priceUsd = q === null || t.priceQuote === null ? null : t.priceQuote * q;
          const g = book.trade({
            coin: t.coin, side: t.side, maker: t.trader, sol: t.quoteMint === WRAPPED_SOL ? t.quoteAmount : null,
            usd: q === null ? null : t.quoteAmount * q, capUsd: priceUsd === null ? null : priceUsd * SIGNALS.supplyTokens,
            tokens: t.tokens, pool: t.pool, atMs: t.atMs,
          });
          if (g !== null) book.grad(g);
        }
        if (pool !== undefined && pool !== null) book.poolState(coin, pool);
      } catch (e) {
        failures += 1;
        if (failures === 1 || failures % 1_000 === 0) deps.note('warn', 'launch archive: a trade was not followed', { err: e instanceof Error ? e.message : String(e), failures });
      }
    },
    async run(signal) {
      const archive = deps.archive;
      if (archive === null) { deps.note('info', 'launch archive: off (no archive bucket configured)', {}); return; }
      let slot = '';
      try {
        const saved = await archive.get(TRACKER_STATE_PATH);
        const parts = saved === null ? null : book.restore(saved, startedAt);
        if (parts !== null) {
          for (let i = 0; i < parts.count; i += 1) {
            const bytes = await archive.get(statePartPath(parts.slot, i));
            if (bytes === null) throw new Error(`saved part ${i} of ${parts.count} is missing`);
            book.restoreCoins(bytes);
          }
          slot = parts.slot;
        }
        const kept = await keepStoredFiles(archive, book, startedAt);
        deps.note('info', 'launch archive: started', { restored: parts !== null, coins: book.coins.size, parts: parts?.count ?? 0, alreadyStored: kept });
      } catch (e) {
        deps.note('warn', 'launch archive: saved follow state not read whole; going on with what was read', { err: e instanceof Error ? e.message : String(e), coins: book.coins.size });
      }
      ready = true;
      /** Parts first, into the slot the head does not name, then the head: a save cut short leaves the last one whole. */
      const checkpoint = async (now: number): Promise<number> => {
        const next = slot === 'a' ? 'b' : 'a';
        let count = 0;
        for (const json of book.partJsons(STATE_PART_MAX_CHARS)) {
          await archive.put(statePartPath(next, count), await gzipAsync(Buffer.from(json)));
          count += 1;
        }
        await archive.put(TRACKER_STATE_PATH, await gzipAsync(Buffer.from(book.headJson(now, { slot: next, count }))));
        slot = next;
        return count;
      };
      let savedAt = deps.now();
      let reportAt = deps.now();
      let filesWritten = 0;
      while (!signal.aborted) {
        const now = deps.now();
        for (const f of book.due(now)) {
          try { await archive.put(f.path, f.body); f.done(); filesWritten += 1; } catch (e) {
            deps.note('warn', 'launch archive: file not stored; tried again next pass', { path: f.path, err: e instanceof Error ? e.message : String(e) });
          }
        }
        if (now - savedAt >= CHECKPOINT_EVERY_MS) {
          const started = deps.now();
          try {
            const parts = await checkpoint(now);
            savedAt = now;
            deps.note('info', 'launch archive: follow state saved', { coins: book.coins.size, parts, ms: deps.now() - started });
          } catch (e) {
            savedAt = now;
            deps.note('warn', 'launch archive: follow state not saved; tried again next save', { err: e instanceof Error ? e.message : String(e), coins: book.coins.size });
          }
        }
        if (now - reportAt >= HOUR_MS) {
          deps.note('info', 'launch archive: the last hour', { following: book.coins.size, filesWritten, skipped: book.skipped, ready });
          filesWritten = 0;
          reportAt = now;
        }
        await deps.sleep(PASS_EVERY_MS, signal);
      }
      try { await checkpoint(deps.now()); } catch { /* the next boot reads the last whole save and records the gap */ }
    },
  };
}

/** Where part `i` of a saved follow state goes: two slots, used in turn, so the head always names a whole set. */
export const statePartPath = (slot: string, i: number): string => `${STATE_PARTS_PREFIX}${slot}/${String(i).padStart(3, '0')}.json.gz`;

/**
 * ★ A RESTORED BOOK NEVER WRITES OVER A FILE ALREADY STORED (2026-12-10). A save is up to `CHECKPOINT_EVERY_MS`
 * old at a restart (and the one read on 10 Dec was 38 hours old): the book it brings back has not marked the
 * files the last process wrote after it, and writing them again would replace a whole hour's true outcome with
 * one frozen at the save and marked `complete: false`. So at boot every file now due is looked for in the bucket
 * first; one already there is taken as written (its `done` runs, so quiet coins are still dropped) and kept.
 * Returns how many were kept. Without `list` on the port nothing is checked, as before.
 */
export async function keepStoredFiles(archive: ArchivePort, book: LaunchBook, now: number): Promise<number> {
  if (archive.list === undefined) return 0;
  const due = book.due(now);
  const stored = new Set<string>();
  for (const dir of new Set(due.map((f) => f.path.slice(0, f.path.lastIndexOf('/') + 1)))) for (const k of await archive.list(dir)) stored.add(k);
  let kept = 0;
  for (const f of due) if (stored.has(f.path)) { f.done(); kept += 1; }
  return kept;
}
