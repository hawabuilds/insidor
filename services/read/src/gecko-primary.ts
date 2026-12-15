/**
 * COINGECKO FIRST FOR EVERY PRICE, CAP AND CHART THE APP SHOWS, OUR OWN DATA THE MOMENT IT CANNOT ANSWER (the Long
 * Tail hackathon, 2026-12-15: the owner made CoinGecko's onchain API the main market source). Two reads on the coin
 * page's key (COINGECKO_COIN_PAGE_KEY), both on the service's one budget (gecko-budget.ts):
 *
 *   quotes   a coin's dollar price and market cap, thirty coins a call (`/tokens/multi`), for the coin page, the
 *            caps of every list that asks /coins/caps, and the wallet
 *   candles  a pool's candles for one chart view (`/pools/{pool}/ohlcv/...`), in dollars for the coin's own side
 *
 * ★ PER COIN, NEVER PER PERSON. Every answer is kept per coin (quotes) or per pool and view (candles) and shared by
 * everyone looking, and only one request per key is ever in flight. A thousand people on one coin cost what one
 * does: calls grow with the distinct coins on screen, never with the people.
 *
 * ★ NEVER SLOWER, NEVER BLANK. A read waits on CoinGecko `waitMs` at most; past that it answers without it (the
 * caller then shows ours) while the request carries on and is kept for the next poll. A kept answer past its
 * keep is served at once and renewed behind it, up to `STALE_TIMES` its keep; older than that it is not CoinGecko's
 * answer any more and ours stands. Nothing here throws: an absent answer is "not drawn here", and the caller has
 * its own data for it.
 *
 * ★ AN ABSENCE IS ONE OF THREE THINGS, AND NONE IS A ZERO. Not indexed yet (a coin seconds old: CoinGecko lists
 * its price about 33 s after mint, reports/long-tail/gecko-index-speed.md) is kept `absentKeepMs`, so it is asked
 * again soon (and less often each time it is still absent). A refusal, a timeout or an error backs off `failKeepMs`
 * and keeps the last value at the time it was read, so a long outage ages it out to ours rather than renewing it as
 * current. A budget spent
 * (12 a minute, the day's cap) asks nothing. In all three the caller's own data answers; a price of 0 or a cap
 * CoinGecko did not send is never passed on as a number.
 *
 * ★ THE MARKET CAP IS COINGECKO'S `market_cap_usd`. It is null for a coin CoinGecko has not verified; then, for a
 * launchpad coin (a `pump` mint, whose whole supply circulates from its first trade), its `fdv_usd` is the same
 * number and is used. Any other coin with no `market_cap_usd` has no CoinGecko cap, and the caller's own stands.
 *
 * ★ BOTH LEAVE ROOM FOR A PERSON. Quotes are read for every coin on every list, so each batch takes a call only while
 * `quoteLeave` calls would still fit in the minute (gecko-budget.ts), and a chart only while `chartLeave` would: the
 * coin page's check (coin-gecko.ts), which asks three at once, is never left `busy` by the charts and prices.
 *
 * What breaks if changed carelessly: the keep. Each coin's quote is asked once a `quoteKeepMs` (60 s) while it is on
 * a screen, a chart once a view's keep: shorten them and the day's cap is spent by noon, after which every screen
 * falls back to ours for the rest of the UTC day. And `token=<mint>` on the candle request: without it a pool
 * listed as SOL/COIN draws SOL's price.
 */

import { aggregate, readCandles, type Candle, type Timeframe } from '@insidor/market-geckoterminal';

import type { GeckoBudget } from './gecko-budget.ts';
import type { Logger } from './log.ts';

const BASE = 'https://pro-api.coingecko.com/api/v3/onchain';
/** Coins a `/tokens/multi` call names: the plan takes more, thirty keeps every URL short and every reply small. */
export const QUOTE_BATCH = 30;
/** Candles a chart request asks for: CoinGecko's ceiling, so the chart pans left without another call. */
const CANDLE_LIMIT = 1_000;
/** A kept answer is served past its keep (and renewed behind it) up to this many keeps; older, ours answers. */
const STALE_TIMES = 5;
/** A 404's body: CoinGecko knows nothing of the coin or pool yet. */
const ABSENT: unique symbol = Symbol('absent');
/** How long quotes asked apart wait to go out in one call. */
const BATCH_WINDOW_MS = 25;
/** The longest a coin found absent again and again waits before it is asked once more. */
const ABSENT_MAX_MS = 600_000;
/** Kept answers at most, per kind; the oldest goes first. */
const KEPT_MAX = 3_000;

/**
 * CoinGecko's request for each chart view, and how long its answer is kept. Longer than the keyless client's
 * (market-geckoterminal): between reads the page lays every live trade on the last candle, so history a minute old
 * draws the same chart, and each view of an open coin costs one call a keep. 15m, 4h and 6h are built from the 5m
 * and 1h answers, so they cost no call of their own.
 */
const VIEWS: Readonly<Record<Timeframe, { readonly unit: 'minute' | 'hour' | 'day'; readonly aggregate: number; readonly mergeMs: number | null; readonly keepMs: number }>> = {
  '1m': { unit: 'minute', aggregate: 1, mergeMs: null, keepMs: 60_000 },
  '5m': { unit: 'minute', aggregate: 5, mergeMs: null, keepMs: 120_000 },
  '15m': { unit: 'minute', aggregate: 5, mergeMs: 15 * 60_000, keepMs: 120_000 },
  '1h': { unit: 'hour', aggregate: 1, mergeMs: null, keepMs: 300_000 },
  '4h': { unit: 'hour', aggregate: 1, mergeMs: 4 * 3_600_000, keepMs: 300_000 },
  '6h': { unit: 'hour', aggregate: 1, mergeMs: 6 * 3_600_000, keepMs: 300_000 },
  '1D': { unit: 'day', aggregate: 1, mergeMs: null, keepMs: 900_000 },
};

/** CoinGecko's price and cap for one coin, and when CoinGecko answered. */
export interface GeckoQuote {
  readonly priceUsd: number;
  /** Null when CoinGecko gave none we stand behind (see the header): never 0. */
  readonly capUsd: number | null;
  readonly at: number;
}

export interface GeckoPrimary {
  /** Kept and fresh quotes for these coins, with any missing asked for (waited on `waitMs` at most). A coin left out: not drawn here. */
  quotes(mints: readonly string[]): Promise<ReadonlyMap<string, GeckoQuote>>;
  /** The pool's candles for the view, oldest first; null when CoinGecko did not draw them in time (the caller's own answer). */
  candles(mint: string, pool: string, timeframe: Timeframe): Promise<readonly Candle[] | null>;
}

export interface GeckoPrimaryDeps {
  /** COINGECKO_COIN_PAGE_KEY. Null: no CoinGecko reads at all (`createGeckoPrimary` returns null). Never logged. */
  readonly apiKey: string | null;
  readonly fetch: typeof globalThis.fetch;
  readonly now: () => number;
  readonly log: Pick<Logger, 'info'>;
  readonly budget: GeckoBudget;
  /** One request is cut at this. */
  readonly timeoutMs: number;
  /** A read waits this long on CoinGecko before answering without it. */
  readonly waitMs: number;
  readonly quoteKeepMs: number;
  /** How long "not indexed yet" is kept before asking again. */
  readonly absentKeepMs: number;
  /** How long a failed request backs off before asking again. */
  readonly failKeepMs: number;
  /** Calls a quote batch leaves in the minute for reads a person waits on. */
  readonly quoteLeave: number;
  /** Calls a chart read leaves in the minute for the coin page's check (coin-gecko.ts), which asks three at once. */
  readonly chartLeave: number;
}

const rec = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const positive = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : Number.NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** Each listed coin's quote from a `/tokens/multi` reply; a coin without a positive price is left out. Pure. */
export function readQuotes(raw: unknown, at: number): ReadonlyMap<string, GeckoQuote> {
  const out = new Map<string, GeckoQuote>();
  const data = rec(raw)['data'];
  for (const row of Array.isArray(data) ? data : []) {
    const a = rec(rec(row)['attributes']);
    const address = a['address'];
    const priceUsd = positive(a['price_usd']);
    if (typeof address !== 'string' || priceUsd === null) continue;
    const capUsd = positive(a['market_cap_usd']) ?? (address.endsWith('pump') ? positive(a['fdv_usd']) : null);
    out.set(address, { priceUsd, capUsd, at });
  }
  return out;
}

/**
 * One kept answer: `at` when it was last asked, `valueAt` when the value it holds was read (a failed ask keeps the old
 * value at its own time, so a long outage ages it out to ours instead of renewing it), and `absences` how many asks in
 * a row found nothing.
 */
type Kept<T> = { readonly at: number; readonly value: T | null; readonly valueAt: number; readonly failed?: boolean; readonly absences?: number };

const sleep = (ms: number) => new Promise<null>((resolve) => setTimeout(() => resolve(null), ms).unref?.());

export function createGeckoPrimary(deps: GeckoPrimaryDeps): GeckoPrimary | null {
  if (deps.apiKey === null) return null;
  const quotes = new Map<string, Kept<GeckoQuote>>();
  const charts = new Map<string, Kept<readonly Candle[]>>();
  const inFlight = new Map<string, Promise<void>>();

  const keep = <T>(m: Map<string, Kept<T>>, k: string, v: Kept<T>) => {
    m.delete(k);
    if (m.size >= KEPT_MAX) m.delete(m.keys().next().value ?? '');
    m.set(k, v);
  };

  /** The body, `absent` on a 404 (CoinGecko knows nothing of it), or null on any failure. */
  const get = async (path: string): Promise<unknown> => {
    try {
      const res = await deps.fetch(`${BASE}${path}`, { headers: { 'x-cg-pro-api-key': deps.apiKey ?? '', accept: 'application/json' }, signal: AbortSignal.timeout(deps.timeoutMs) });
      if (res.status === 404) return ABSENT;
      if (!res.ok) {
        deps.log.info('coingecko market read refused', { path: path.split('?')[0]?.replace(/\/[^/]{30,}/g, '/…'), status: res.status });
        return null;
      }
      return await res.json();
    } catch (e) {
      deps.log.info('coingecko market read failed', { path: path.split('?')[0]?.replace(/\/[^/]{30,}/g, '/…'), err: e instanceof Error ? e.message : String(e) });
      return null;
    }
  };

  /** Whether a kept answer is current, servable while renewed behind, or no longer CoinGecko's to give. */
  const state = <T>(k: Kept<T> | undefined, keepMs: number, now: number): 'fresh' | 'stale' | 'none' => {
    if (k === undefined) return 'none';
    const age = now - k.at;
    if (k.failed === true) return age < deps.failKeepMs ? 'fresh' : 'stale';
    if (k.value === null) return age < absentKeep(k.absences ?? 1) ? 'fresh' : 'none';
    return age < keepMs ? 'fresh' : age < keepMs * STALE_TIMES ? 'stale' : 'none';
  };
  /** A kept answer the caller may show: a value not past `STALE_TIMES` keeps, failed or not. */
  const usable = <T>(k: Kept<T> | undefined, keepMs: number, now: number): T | null =>
    k === undefined || k.value === null || now - k.valueAt >= keepMs * STALE_TIMES ? null : k.value;
  /* ★ A COIN STILL ABSENT IS ASKED LESS OFTEN EACH TIME: a coin seconds old is listed within a minute, so the first
     re-asks are quick; one never listed (a wallet's dust, a coin on a pool CoinGecko does not chart) doubles its wait
     up to ABSENT_MAX_MS rather than costing a call every half minute for good. */
  const absentKeep = (n: number): number => Math.min(deps.absentKeepMs * 2 ** Math.max(0, n - 1), ABSENT_MAX_MS);
  /** What a failed ask keeps: the old value at its own time, or nothing. */
  const failedOver = <T>(had: Kept<T> | undefined, at: number): Kept<T> =>
    had !== undefined && had.value !== null
      ? { at, value: had.value, valueAt: had.valueAt, failed: true }
      : { at, value: null, valueAt: at, failed: true, ...(had?.absences === undefined ? {} : { absences: had.absences }) };
  /** What a successful ask keeps: the value now, or one more absence. */
  const answered = <T>(had: Kept<T> | undefined, value: T | null, at: number): Kept<T> =>
    value !== null ? { at, value, valueAt: at } : { at, value: null, valueAt: at, absences: had?.value === null ? (had.absences ?? 0) + 1 : 1 };

  /** Runs `load` once per key at a time; resolves when it is done. */
  const once = (key: string, load: () => Promise<void>): Promise<void> => {
    const going = inFlight.get(key);
    if (going !== undefined) return going;
    const p = load().finally(() => inFlight.delete(key));
    inFlight.set(key, p);
    return p;
  };

  const askQuotes = async (batch: readonly string[]): Promise<void> => {
    if (!deps.budget.take(1, { leave: deps.quoteLeave })) return;
    const body = await get(`/networks/solana/tokens/multi/${batch.map(encodeURIComponent).join(',')}`);
    const at = deps.now();
    if (body === null) {
      for (const m of batch) keep(quotes, m, failedOver(quotes.get(m), at));
      return;
    }
    const got = body === ABSENT ? new Map<string, GeckoQuote>() : readQuotes(body, at);
    for (const m of batch) keep(quotes, m, answered(quotes.get(m), got.get(m) ?? null, at));
  };

  /* ★ ONE CALL FOR WHAT IS ASKED TOGETHER: coins asked within BATCH_WINDOW_MS of each other (several coin pages, a list
     and a page) go out in the same calls, thirty a call, instead of one call each. */
  let pending: string[] = [];
  let flushing: Promise<void> | null = null;
  const enqueue = (mints: readonly string[]): Promise<void> => {
    pending.push(...mints);
    if (flushing === null) {
      flushing = sleep(BATCH_WINDOW_MS).then(async () => {
        const all = pending;
        pending = [];
        flushing = null;
        const work: Promise<void>[] = [];
        for (let i = 0; i < all.length; i += QUOTE_BATCH) work.push(askQuotes(all.slice(i, i + QUOTE_BATCH)));
        await Promise.all(work);
      });
    }
    return flushing;
  };

  return {
    async quotes(mints) {
      const now = deps.now();
      const due: string[] = [];
      for (const m of new Set(mints)) if (state(quotes.get(m), deps.quoteKeepMs, now) !== 'fresh' && !inFlight.has(`q:${m}`)) due.push(m);
      if (due.length > 0) {
        const p = enqueue(due).finally(() => due.forEach((m) => inFlight.delete(`q:${m}`)));
        for (const m of due) inFlight.set(`q:${m}`, p);
      }
      const waiting = [...new Set(mints)].flatMap((m) => {
        const p = inFlight.get(`q:${m}`);
        return p === undefined || quotes.get(m)?.value != null ? [] : [p];
      });
      if (waiting.length > 0) await Promise.race([Promise.all(waiting), sleep(deps.waitMs)]);
      const at = deps.now();
      const out = new Map<string, GeckoQuote>();
      for (const m of mints) {
        const q = usable(quotes.get(m), deps.quoteKeepMs, at);
        if (q !== null) out.set(m, q);
      }
      return out;
    },

    async candles(mint, pool, timeframe) {
      const view = VIEWS[timeframe];
      const key = `${pool}:${mint}:${view.unit}:${view.aggregate}`;
      const now = deps.now();
      const kept = charts.get(key);
      const s = state(kept, view.keepMs, now);
      if (s !== 'fresh' && !inFlight.has(key) && deps.budget.take(1, { leave: deps.chartLeave })) {
        void once(key, async () => {
          const body = await get(`/networks/solana/pools/${encodeURIComponent(pool)}/ohlcv/${view.unit}?aggregate=${view.aggregate}&limit=${CANDLE_LIMIT}&token=${encodeURIComponent(mint)}&currency=usd`);
          const at = deps.now();
          if (body === null) return keep(charts, key, failedOver(charts.get(key), at));
          const rows = body === ABSENT ? [] : readCandles(body);
          keep(charts, key, answered(charts.get(key), rows.length === 0 ? null : rows, at));
        });
      }
      let rows = usable(charts.get(key), view.keepMs, now);
      const going = inFlight.get(key);
      if (rows === null && going !== undefined) {
        await Promise.race([going, sleep(deps.waitMs)]);
        rows = usable(charts.get(key), view.keepMs, deps.now());
      }
      if (rows === null) return null;
      return view.mergeMs === null ? rows : aggregate(rows, view.mergeMs);
    },
  };
}
