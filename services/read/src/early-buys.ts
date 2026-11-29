/**
 * A COIN'S FIRST BUYERS, FOR THE INFO TAB (2026-11-24; the owner: "I want us to be as accurate as" a
 * terminal that shows each coin's dev, bundle, snipers and first twenty buyers). The first minute of a
 * launch's buys, as chainwatch saw them on the stream: each wallet, the SOL it spent, the tokens it got
 * and how many ms after the launch. From it:
 *
 *   dev        the coin's creator and the tokens it bought in that minute
 *   bundle     wallets other than the creator that bought in the launch block (launchSignals.blockWindowMs)
 *   snipers    wallets, neither the creator nor the bundle, that bought after the block and within
 *              launchSignals.sniperWindowMs (4.4 s, about eleven blocks): the bots that land the blocks right
 *              after the launch. The first second counted none on coins the benchmark terminal shows a dozen on
 *   first 20   the first twenty different wallets to buy, the creator included, in buying order
 *
 * ★ TWO PLACES, NO DATABASE. A launch whose hour has not been written to the launch archive is still in
 * chainwatch's follow book (GET /launch, services/chainwatch launch-archive.ts); the book lets a coin's buys
 * go exactly when its hour file is written, so older launches are read from that file
 * (launches/<day>/<HH>.jsonl.gz, every launch since 2026-11-08). Nothing is written for the ~46,000 launches
 * a day nobody opens; a file read is kept for the next coin of its hour.
 *
 * ★ TOKENS REPLAYED WHERE NOT RECORDED. Archive files written before 2026-11-24 kept SOL, not tokens. On
 * the launchpad's curve the tokens a buy gets follow from the SOL put in and the buys before it, so they
 * are replayed: virtual reserves of 30 SOL and 1,073,000,000 tokens, the SOL less the 1.25% fee. On $JIMMY
 * the launch block replays to 27.15% of the supply against the 27.18% recorded live. A launch in any other
 * pool has no replay: its tokens are unknown (null), never guessed.
 *
 * What breaks if changed carelessly: the windows. They are the policy's: the block is the one chainwatch counts
 * the launch block by (0154, 0194), and a different one here would make the tab's bundle another bundle
 * than the one recorded. The sniper window is the tab's alone.
 */

import { DEFAULT_POLICY } from '@insidor/contracts';
import { archiveGet, readArchiveConfig, type ArchiveConfig } from '@insidor/storage-supabase/r2-archive.ts';
import { decodeLaunches, launchesPath, type LaunchRecord } from '@insidor/storage-supabase/launch-archive.ts';

const HOUR_MS = 3_600_000;
const BLOCK_MS = DEFAULT_POLICY.launchSignals.blockWindowMs;
const SNIPER_MS = DEFAULT_POLICY.launchSignals.sniperWindowMs;
/** The first buyers listed. */
export const FIRST_BUYERS = 20;
/** The launchpad curve's opening virtual reserves and the share of a buy's SOL its fees take. */
const CURVE_SOL = 30;
const CURVE_TOKENS = 1_073_000_000;
const CURVE_FEE = 0.0125;
/** Hour files kept decoded at once, and how long chainwatch is waited for. */
const HOURS_KEPT = 4;
const CHAINWATCH_TIMEOUT_MS = 2_000;

export interface EarlyBuy {
  readonly w: string;
  readonly sol: number | null;
  readonly ms: number;
  /** Whole tokens; null when neither recorded nor replayable. */
  readonly tokens: number | null;
}

export interface EarlyBuys {
  readonly creator: string | null;
  readonly pool: string | null;
  readonly buys: readonly EarlyBuy[];
}

export interface EarlyFacts {
  readonly dev: { readonly wallet: string; readonly tokens: number | null } | null;
  readonly bundle: { readonly wallets: readonly string[]; readonly tokens: number | null };
  readonly snipers: { readonly wallets: readonly string[]; readonly tokens: number | null };
  readonly first: readonly { readonly wallet: string; readonly tokens: number | null }[];
}

/** Tokens for each buy: as recorded, else replayed on the launchpad curve in buying order, else null. Pure. */
export function withTokens(buys: readonly { readonly w: string; readonly sol: number | null; readonly ms: number; readonly tok?: number }[], pool: string | null): EarlyBuy[] {
  const ordered = [...buys].sort((a, b) => a.ms - b.ms);
  if (ordered.every((b) => typeof b.tok === 'number')) return ordered.map((b) => ({ w: b.w, sol: b.sol, ms: b.ms, tokens: b.tok ?? null }));
  if (pool !== 'pump') return ordered.map((b) => ({ w: b.w, sol: b.sol, ms: b.ms, tokens: typeof b.tok === 'number' ? b.tok : null }));
  let vSol = CURVE_SOL;
  let vTok = CURVE_TOKENS;
  let broken = false;
  return ordered.map((b) => {
    if (broken || b.sol === null || !(b.sol >= 0)) {
      broken = true;
      return { w: b.w, sol: b.sol, ms: b.ms, tokens: null };
    }
    const solIn = b.sol * (1 - CURVE_FEE);
    const out = vTok - (vSol * vTok) / (vSol + solIn);
    vSol += solIn;
    vTok -= out;
    return { w: b.w, sol: b.sol, ms: b.ms, tokens: out };
  });
}

const sum = (xs: readonly (number | null)[]): number | null => xs.reduce<number | null>((s, x) => (s === null || x === null ? null : s + x), 0);

/** The dev, bundle, snipers and first buyers of a launch's first minute. Pure. */
export function earlyFacts(e: EarlyBuys): EarlyFacts {
  /* The creator as the coin's record names it, else the maker of the opening buy (the launch transaction's own). */
  const creator = e.creator ?? e.buys[0]?.w ?? null;
  const bundleBuys = e.buys.filter((b) => b.ms <= BLOCK_MS && b.w !== creator);
  const bundleSet = new Set(bundleBuys.map((b) => b.w));
  const sniperBuys = e.buys.filter((b) => b.ms > BLOCK_MS && b.ms <= SNIPER_MS && b.w !== creator && !bundleSet.has(b.w));
  const first: string[] = [];
  for (const b of e.buys) if (!first.includes(b.w) && first.length < FIRST_BUYERS) first.push(b.w);
  const tokensOf = (w: string) => sum(e.buys.filter((b) => b.w === w).map((b) => b.tokens));
  return {
    dev: creator === null ? null : { wallet: creator, tokens: sum(e.buys.filter((b) => b.w === creator).map((b) => b.tokens)) },
    bundle: { wallets: [...bundleSet], tokens: sum(bundleBuys.map((b) => b.tokens)) },
    snipers: { wallets: [...new Set(sniperBuys.map((b) => b.w))], tokens: sum(sniperBuys.map((b) => b.tokens)) },
    first: first.map((w) => ({ wallet: w, tokens: tokensOf(w) })),
  };
}

export interface EarlyDeps {
  /** chainwatch's private address (LIVE_UPSTREAM_URL); null: the last hour's launches are not read. */
  readonly chainwatchUrl: string | null;
  /** The launch archive; null: launches before the last hour are not read. */
  readonly archive: ArchiveConfig | null;
  readonly fetch: typeof globalThis.fetch;
}

export function archiveFromEnv(env: Readonly<Record<string, string | undefined>>): ArchiveConfig | null {
  return readArchiveConfig(env);
}

/** A launch's first-minute buys, from chainwatch's book or the archive; null when neither holds it. */
export function createEarlyBuys(deps: EarlyDeps): (address: string, launchedAtMs: number | null) => Promise<EarlyBuys | null> {
  const hours = new Map<number, Promise<ReadonlyMap<string, LaunchRecord>>>();
  const hourFile = (hour: number): Promise<ReadonlyMap<string, LaunchRecord>> => {
    const kept = hours.get(hour);
    if (kept !== undefined) return kept;
    const archive = deps.archive;
    const read = archive === null
      ? Promise.resolve(new Map<string, LaunchRecord>())
      : archiveGet(archive, deps.fetch, launchesPath(hour)).then((bytes) => new Map((bytes === null ? [] : decodeLaunches(bytes)).map((r) => [r.address, r] as const)));
    /* A failed read is not kept: the next coin of the hour asks again. */
    read.catch(() => hours.delete(hour));
    hours.set(hour, read);
    while (hours.size > HOURS_KEPT) hours.delete(hours.keys().next().value as number);
    return read;
  };

  return async (address, launchedAtMs) => {
    if (deps.chainwatchUrl !== null) {
      try {
        const url = new URL('/launch', deps.chainwatchUrl);
        url.searchParams.set('coin', address);
        const r = await deps.fetch(url, { signal: AbortSignal.timeout(CHAINWATCH_TIMEOUT_MS) });
        const body = (await r.json()) as { held?: boolean; pool?: string | null; creator?: string | null; minuteBuys?: { w: string; sol: number | null; ms: number; tok?: number }[] };
        if (body.held === true && Array.isArray(body.minuteBuys)) {
          return { creator: body.creator ?? null, pool: body.pool ?? null, buys: withTokens(body.minuteBuys, body.pool ?? null) };
        }
      } catch {
        /* Not held there or not reachable: the archive is next. */
      }
    }
    if (launchedAtMs === null) return null;
    /* The hour of the launch, and the next for a launch at an hour's edge (minted and first traded either side). */
    for (const hour of [Math.floor(launchedAtMs / HOUR_MS) * HOUR_MS, Math.floor(launchedAtMs / HOUR_MS) * HOUR_MS + HOUR_MS]) {
      const rec = (await hourFile(hour).catch(() => new Map<string, LaunchRecord>())).get(address);
      if (rec !== undefined && rec.minuteBuys !== null) return { creator: rec.creator, pool: rec.pool, buys: withTokens(rec.minuteBuys, rec.pool) };
    }
    return null;
  };
}
