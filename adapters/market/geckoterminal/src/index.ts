/**
 * GeckoTerminal, as a market data source: a coin's price history and its recent trades, free and
 * keyless — the source Trador uses for both. One coin at a time, asked when someone opens it.
 *
 * ★ ITS OWN RATE LIMIT IS THE CONSTRAINT, SO ITS ANSWERS ARE KEPT. The free API allows a few
 * dozen calls a minute for everyone sharing an address. A pool is kept two minutes, candles from
 * thirty seconds (one-minute view) to ten minutes (one-day view), trades twelve seconds; and a
 * refresh that fails serves the last good answer rather than none. Two people opening one coin
 * cost one call.
 *
 * ★ AND IT STAYS UNDER THE LIMIT RATHER THAN FINDING IT. At most `CALLS_PER_MINUTE` requests go
 * out in any minute; past that, a kept answer is served however old, and with none kept the
 * part is unread. Candles and trades are read separately, so a refusal of one never costs the
 * other.
 *
 * What breaks if changed carelessly: `token=<mint>` on the candle request. It tells the vendor
 * which side of the pool to price, so a pool listed as SOL/COIN is never read inverted.
 */

import { outOfCredit, vendorAnswered, VendorUnavailable } from '@insidor/vendor-kit';

import { billingReason } from './billing.ts';

import type { CoinSearch, CoinSearchHit } from '@insidor/contracts/ports/coin-search.ts';

import { aggregate, primaryPool, readCandles, readFullCandles, readPools, readTrades, readVolumeCandles, type Candle, type FullCandle, type Pool, type Trade, type VolumeCandle } from './read.ts';
import { readSearch, SEARCH_PAGE } from './search.ts';
import { readNewLaunches, type NewLaunch } from './new-pools.ts';

export { aggregate, ownSide, pairedWith, primaryPool, readCandles, readFullCandles, readPools, readTrades, readVolumeCandles } from './read.ts';
export { readSearch, SEARCH_PAGE } from './search.ts';
export { NEW_POOLS_PAGE, readNewLaunches } from './new-pools.ts';
export type { NewLaunch, PairedToken } from './new-pools.ts';
export type { Candle, FullCandle, Pool, PoolToken, Trade, VolumeCandle } from './read.ts';

export const VENDOR = 'geckoterminal';
/** Trador's six views, plus six hours, which the search and the history pilot read a coin's peak from. */
export const TIMEFRAMES = ['1m', '5m', '15m', '1h', '4h', '6h', '1D'] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];

/**
 * The vendor's candle request for each view, and how long its answer is kept.
 *
 * ★ 15m AND 4h ARE BUILT FROM THE 5m AND 1h READS, NOT ASKED FOR (the owner, 2026-11-14: SKYNET's
 * chart said "could not be read"). On the free plan the vendor refuses requests in bursts, and a view
 * with no kept answer then has no chart at all. 15m and 4h are the All view's candles for a coin a day
 * or a few weeks old; asked for separately, each was one more read to be refused, while the 5m and 1h
 * reads the page and the read-ahead keep were already in hand. Built from those they cost no request
 * of their own and cover 3.5 days (15m) and 41 days (4h), more than All asks either for.
 *
 * ★ KEPT TWICE AS LONG AS BEFORE (same day): an open page re-reads every four seconds, and at 15 s
 * a single open 1m view spent four of the minute's 25 requests on candles alone. Between reads the
 * page lays every live trade onto its last candle (mobile live-market.ts), so the newest candle moves
 * anyway; the kept history only needs to be minutes fresh.
 */
const CANDLES: Record<Timeframe, { readonly unit: 'minute' | 'hour' | 'day'; readonly aggregate: number; readonly mergeMs: number | null; readonly keepMs: number }> = {
  '1m': { unit: 'minute', aggregate: 1, mergeMs: null, keepMs: 30_000 },
  '5m': { unit: 'minute', aggregate: 5, mergeMs: null, keepMs: 60_000 },
  '15m': { unit: 'minute', aggregate: 5, mergeMs: 15 * 60_000, keepMs: 60_000 },
  '1h': { unit: 'hour', aggregate: 1, mergeMs: null, keepMs: 120_000 },
  '4h': { unit: 'hour', aggregate: 1, mergeMs: 4 * 3_600_000, keepMs: 120_000 },
  /* The vendor has no six-hour bucket; hourly candles are merged six at a time. */
  '6h': { unit: 'hour', aggregate: 1, mergeMs: 6 * 3_600_000, keepMs: 300_000 },
  '1D': { unit: 'day', aggregate: 1, mergeMs: null, keepMs: 600_000 },
};
const POOL_KEEP_MS = 120_000;
/**
 * Asked with every pool list, in the same one request: each pool's two tokens and its dex by name,
 * so the token page can say what the coin is paired with and where, at no extra call.
 */
const POOL_INCLUDE = 'base_token,quote_token,dex';
const TRADES_KEEP_MS = 12_000;
/** The vendor's ceiling, as Trador asks: the chart pans left through all of it without another call. */
const CANDLE_LIMIT = 1_000;
/**
 * Requests a minute, by plan: under the free API's limit for one address, with room for the
 * pool lookups; the same under a demo key (whose limit is the free one's); and well under a
 * paid key's.
 */
const CALLS_PER_MINUTE: Record<GeckoPlan, number> = { free: 25, demo: 25, pro: 250 };
/**
 * ★ A PERSON BEFORE A ROUND OF READING AHEAD (the owner, 2026-11-13: Ground took a long while to open
 * and said its trades could not be read). A background read — services/read market-warm.ts reading
 * For You's coins ahead — is sent only while at least this share of the minute is still unspent, so
 * a token page somebody opens always finds the rest. On the free plan (25 a minute) one warm round of
 * 40 coins used to spend the whole minute, and every coin it did not cover answered "could not be
 * read" until the next one.
 */
const PERSON_SHARE = 0.5;
const MINUTE_MS = 60_000;

/**
 * The free API needs no key. With a CoinGecko key the same paths are asked of its on-chain API
 * instead — a demo key at the public host, a paid one at the pro host — with the key in a header.
 */
export type GeckoPlan = 'free' | 'demo' | 'pro';

export const BASE_URLS: Record<GeckoPlan, string> = {
  free: 'https://api.geckoterminal.com/api/v2',
  demo: 'https://api.coingecko.com/api/v3/onchain',
  pro: 'https://pro-api.coingecko.com/api/v3/onchain',
};

const KEY_HEADER: Record<Exclude<GeckoPlan, 'free'>, string> = { demo: 'x-cg-demo-api-key', pro: 'x-cg-pro-api-key' };

export interface GeckoConfig {
  readonly plan?: GeckoPlan;
  /** Required for `demo` and `pro`; never sent on `free`. */
  readonly apiKey?: string;
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly timeoutMs: number;
  readonly now: () => number;
  /**
   * ★ WHERE A COIN'S POOL IS FOUND, WHEN NOT HERE (the owner, 2026-11-13: 364's chart failed on this
   * vendor's 429 for its pool lookup). Set, `coin` and `pool` ask it first and this vendor only when it
   * fails or names no pool, so a token page spends this vendor's minute on candles and trades alone. It
   * must name the pool by the same on-chain address and in this vendor's dex ids (`pump-fun` for a
   * curve). `history` never uses it: it keeps this vendor's own choice of pool.
   */
  readonly poolOf?: (mint: string) => Promise<Pool | null>;
}

export interface CoinMarket {
  readonly pool: Pool | null;
  /** Null when they could not be read — never an empty list, which means no trades yet. */
  readonly candles: readonly Candle[] | null;
  readonly trades: readonly Trade[] | null;
}

/** How a read is asked: `background` for one nobody is waiting on, which yields the minute to people. */
export interface ReadOptions {
  readonly background?: boolean;
}

export interface MarketData extends CoinSearch {
  /** The coin's primary pool, its candles for one view, and its latest trades. */
  coin(mint: string, timeframe: Timeframe, options?: ReadOptions): Promise<CoinMarket>;
  /**
   * The coin's primary pool alone, kept as `coin` keeps it (the same key, so either warms the other):
   * for a token page whose candles and trades come from elsewhere but which still names its pool.
   */
  pool(mint: string): Promise<Pool | null>;
  /**
   * One page of the launchpad's pools — on its curve, or bonded — by 24-hour volume. A listing,
   * not a census: the vendor serves at most `LISTING_PAGES` pages, so what it returns is a lower
   * bound on the coins trading there, never the count of them.
   */
  launchpadPools(venue: 'curve' | 'pool', page: number): Promise<readonly CoinSearchHit[]>;
  /**
   * One page of the chain's newest pools, kept to launches on the launchpad's curve, newest
   * first, each named from its token, with the token it is paired against when that is not SOL.
   * Not kept: a listing read for what is new must be new.
   * Pages run 1..`LISTING_PAGES`; past that the vendor has nothing older to give.
   */
  newLaunches(page: number): Promise<readonly NewLaunch[]>;
  /**
   * The coin's candles in its primary pool, with their dollar volume, ending before `untilMs`:
   * at most `limit` buckets of `bucketMinutes`. What the runner measures an older coin's trading
   * around a post from. `pool: null` (and no candles) when the vendor lists no pool for the coin.
   * Not kept: each call asks about a different stretch of time.
   */
  history(mint: string, untilMs: number, bucketMinutes: number, limit: number): Promise<{ readonly pool: Pool | null; readonly candles: readonly VolumeCandle[] }>;
  /**
   * The coin's last `CANDLE_LIMIT` hours in its primary pool — about six weeks — as whole candles with
   * their dollar volume, oldest first: what the calls board's peaks are read from (the runner's
   * work/call-history.ts, 0171). `pool: null` when the vendor lists no pool for the coin. Not kept:
   * each read is for writing down, and the last hour is still moving.
   */
  hourly(mint: string, options?: { readonly background?: boolean }): Promise<{ readonly pool: Pool | null; readonly candles: readonly FullCandle[] }>;
  /**
   * A called coin's one-minute candles ending before `beforeMs`, up to the vendor's thousand, in
   * dollars and with the dollars traded (the calls board's call hour, 0174). `poolAddress` skips the
   * pool lookup when the caller already holds the coin's pool from its hourly read; `pool` is null
   * when the coin has none.
   */
  minutes(mint: string, beforeMs: number, options?: { readonly background?: boolean; readonly poolAddress?: string }): Promise<{ readonly pool: string | null; readonly candles: readonly FullCandle[] }>;
  /**
   * A pool's daily candles up to and including the day holding `beforeMs`, oldest first: one page of
   * at most `CANDLE_LIMIT`, and never more than the vendor's six-month range per request. What a coin's
   * history older than the one-day view's own read is paged from (services/read older-history.ts).
   * Not kept here: the caller keeps closed days for good.
   */
  daysBefore(mint: string, poolAddress: string, beforeMs: number, options?: ReadOptions): Promise<readonly Candle[]>;
}

/** The vendor serves this many pages of a listing and no more. */
export const LISTING_PAGES = 10;
const LISTING_DEX: Record<'curve' | 'pool', string> = { curve: 'pump-fun', pool: 'pumpswap' };

/** A search answer is kept a minute: the same name typed twice costs one request. */
const SEARCH_KEEP_MS = 60_000;

export function geckoterminal(config: GeckoConfig): MarketData {
  const plan: GeckoPlan = config.plan !== undefined && config.plan !== 'free' && (config.apiKey ?? '') !== '' ? config.plan : 'free';
  const headers: Record<string, string> = { accept: 'application/json' };
  if (plan !== 'free') headers[KEY_HEADER[plan]] = config.apiKey ?? '';
  const kept = new Map<string, { at: number; value: unknown; pending?: Promise<unknown> }>();
  const sent: number[] = [];

  /** Whether one more request fits in this minute; if it does, it is counted. A background one fits only in the share not kept for people. */
  function admit(background: boolean): boolean {
    const now = config.now();
    while (sent.length > 0 && now - (sent[0] ?? 0) >= MINUTE_MS) sent.shift();
    const limit = CALLS_PER_MINUTE[plan];
    if (sent.length >= (background ? Math.floor(limit * (1 - PERSON_SHARE)) : limit)) return false;
    sent.push(now);
    return true;
  }

  /* Kept for `keepMs`; one request in flight per key; on failure, the last good answer.
     ★ AN OLDER ANSWER IS SERVED AT ONCE (the owner, 2026-10-27: "I need this instant for users"): past
     `keepMs` the last good answer goes back immediately and a fresh one is fetched behind it, so only a
     key never fetched before waits on the vendor. The next read gets the fresh one. */
  async function cached<T>(key: string, keepMs: number, load: () => Promise<T>): Promise<T> {
    const hit = kept.get(key);
    if (hit !== undefined && hit.at > 0 && config.now() - hit.at < keepMs) return hit.value as T;
    if (hit !== undefined && hit.at > 0) {
      if (hit.pending === undefined) void refresh(key, hit, load).catch(() => undefined);
      return hit.value as T;
    }
    if (hit?.pending !== undefined) return hit.pending as Promise<T>;
    const pending = load();
    kept.set(key, { at: hit?.at ?? 0, value: hit?.value, pending });
    try {
      const value = await pending;
      kept.set(key, { at: config.now(), value });
      return value;
    } catch (e) {
      kept.set(key, { at: hit?.at ?? 0, value: hit?.value });
      if (hit !== undefined && hit.at > 0) return hit.value as T;
      throw e;
    }
  }

  /* The background half of `cached`: one fetch, kept on success, the old answer kept on failure. */
  async function refresh<T>(key: string, hit: { readonly at: number; readonly value: unknown }, load: () => Promise<T>): Promise<void> {
    const pending = load();
    kept.set(key, { at: hit.at, value: hit.value, pending });
    try {
      kept.set(key, { at: config.now(), value: await pending });
    } catch {
      kept.set(key, { at: hit.at, value: hit.value });
    }
  }

  async function get(path: string, background = false): Promise<unknown> {
    if (!admit(background)) throw new VendorUnavailable(VENDOR, path.split('?')[0] ?? path, 'held back: this minute\'s requests are spent');
    let response: Response;
    try {
      response = await config.fetch(`${config.baseUrl.replace(/\/+$/, '')}${path}`, { headers, signal: AbortSignal.timeout(config.timeoutMs) });
    } catch (error) {
      throw new VendorUnavailable(VENDOR, path.split('?')[0] ?? path, `request failed: ${error instanceof Error ? error.message : 'unknown'}`);
    }
    if (!response.ok) {
      const billing = billingReason(response.status, await response.text().catch(() => ''));
      if (billing !== null) throw outOfCredit(VENDOR, path.split('?')[0] ?? path, billing, response.status);
      throw new VendorUnavailable(VENDOR, path.split('?')[0] ?? path, `responded ${response.status}`, response.status);
    }
    const body: unknown = await response.json();
    vendorAnswered(VENDOR);
    return body;
  }

  /* A token page's pool: `poolOf` first when set, this vendor when it fails or names none; kept either way. */
  function coinPool(mint: string, background: boolean): Promise<Pool | null> {
    return cached(`pool:${mint}`, POOL_KEEP_MS, async () => {
      if (config.poolOf !== undefined) {
        const found = await config.poolOf(mint).catch(() => null);
        if (found !== null) return found;
      }
      return primaryPool(readPools(await get(`/networks/solana/tokens/${mint}/pools?page=1&include=${POOL_INCLUDE}`, background)));
    });
  }

  return {
    async search(term) {
      const key = term.trim().toLowerCase();
      const hits = await cached(`search:${key}`, SEARCH_KEEP_MS, async () =>
        readSearch(await get(`/search/pools?query=${encodeURIComponent(key)}&network=solana&page=1`)),
      );
      return { hits, capped: hits.length >= SEARCH_PAGE };
    },

    async launchpadPools(venue, page) {
      if (!Number.isInteger(page) || page < 1 || page > LISTING_PAGES) throw new RangeError(`page must be 1..${LISTING_PAGES}`);
      return readSearch(await get(`/networks/solana/dexes/${LISTING_DEX[venue]}/pools?page=${page}&sort=h24_volume_usd_desc`));
    },

    async newLaunches(page) {
      if (!Number.isInteger(page) || page < 1 || page > LISTING_PAGES) throw new RangeError(`page must be 1..${LISTING_PAGES}`);
      return readNewLaunches(await get(`/networks/solana/new_pools?page=${page}&include=base_token,quote_token`));
    },

    async history(mint, untilMs, bucketMinutes, limit) {
      const pool = await cached(`pool:${mint}`, POOL_KEEP_MS, async () => primaryPool(readPools(await get(`/networks/solana/tokens/${mint}/pools?page=1&include=${POOL_INCLUDE}`))));
      if (pool === null) return { pool: null, candles: [] };
      const until = Math.floor(untilMs / 1_000);
      const raw = await get(`/networks/solana/pools/${pool.address}/ohlcv/minute?aggregate=${bucketMinutes}&limit=${Math.min(limit, CANDLE_LIMIT)}&before_timestamp=${until}&token=${mint}&currency=usd`);
      return { pool, candles: readVolumeCandles(raw) };
    },

    async hourly(mint, options) {
      const background = options?.background === true;
      const pool = await coinPool(mint, background);
      if (pool === null) return { pool: null, candles: [] };
      const raw = await get(`/networks/solana/pools/${pool.address}/ohlcv/hour?aggregate=1&limit=${CANDLE_LIMIT}&token=${mint}&currency=usd`, background);
      return { pool, candles: readFullCandles(raw) };
    },

    async minutes(mint, beforeMs, options) {
      const background = options?.background === true;
      const pool = options?.poolAddress ?? (await coinPool(mint, background))?.address ?? null;
      if (pool === null) return { pool: null, candles: [] };
      const before = Math.floor(beforeMs / 1000);
      const raw = await get(`/networks/solana/pools/${pool}/ohlcv/minute?aggregate=1&before_timestamp=${before}&limit=${CANDLE_LIMIT}&token=${mint}&currency=usd`, background);
      return { pool, candles: readFullCandles(raw) };
    },

    async daysBefore(mint, poolAddress, beforeMs, options) {
      const before = Math.floor(beforeMs / 1_000);
      return readCandles(await get(`/networks/solana/pools/${poolAddress}/ohlcv/day?aggregate=1&limit=${CANDLE_LIMIT}&before_timestamp=${before}&token=${mint}&currency=usd`, options?.background === true));
    },

    pool(mint) {
      return coinPool(mint, false);
    },

    async coin(mint, timeframe, options) {
      const background = options?.background === true;
      const pool = await coinPool(mint, background);
      if (pool === null) return { pool: null, candles: [], trades: [] };
      const spec = CANDLES[timeframe];
      const part = <T>(read: Promise<T>): Promise<T | null> => read.catch(() => null);
      const [candles, trades] = await Promise.all([
        /* Kept by the vendor read, not the view, so 15m and 4h share the 5m and 1h answers. */
        part(
          cached(`candles:${pool.address}:${spec.unit}:${spec.aggregate}`, spec.keepMs, async () =>
            readCandles(await get(`/networks/solana/pools/${pool.address}/ohlcv/${spec.unit}?aggregate=${spec.aggregate}&limit=${CANDLE_LIMIT}&token=${mint}&currency=usd`, background)),
          ).then((rows) => (rows === null || spec.mergeMs === null ? rows : aggregate(rows, spec.mergeMs))),
        ),
        part(cached(`trades:${pool.address}`, TRADES_KEEP_MS, async () => readTrades(await get(`/networks/solana/pools/${pool.address}/trades`, background), mint))),
      ]);
      return { pool, candles, trades };
    },
  };
}
