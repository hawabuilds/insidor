/**
 * A TOKEN PAGE'S CHART AND TRADES FROM OUR OWN DATA (the owner, 2026-10-27: "build our own candles"),
 * so the page stops waiting seconds on the market source. The candles are the ones chainwatch builds
 * from the trade stream (0144, public.coin_candle); the latest trades are chainwatch's own memory,
 * asked over the private network (GET /trades, chainwatch chart.ts). market.ts asks this first and
 * the market source only when this says no.
 *
 * ★ WE ANSWER ONLY WHEN WE HOLD ENOUGH OF THE COIN'S LIFE FOR THE VIEW. A coin launched before we
 * recorded it (or one chainwatch first charted mid-life) has candles only from `recorded_from`; a
 * chart of it drawn from ours would begin halfway through and say the coin was born there. So ours is
 * used when the recording began at the coin's launch, or reaches back `WANT_BARS` candles of the view
 * asked for; otherwise the market source draws it. Same for the trades: chainwatch says whether its
 * list is whole, and a short list from a process that restarted a minute ago is not the coin's trades.
 *
 * ★ AND ONLY WHILE CHAINWATCH ANSWERS. Its trades are asked on every read: an answer is the proof the
 * candles are still being written. Silent (down, deploying, unreachable), the market source answers.
 *
 * ★ THE POOL IS STILL THE MARKET SOURCE'S WHEN IT HAS IT. Its pool answer (what the coin is paired
 * with, the dex by name, the liquidity) is kept for good once read, so it is waited for only
 * `POOL_WAIT_MS`; a coin it has never been asked about is named from the stream's own facts instead
 * (the pool of its latest trade and the token it is priced in) with liquidity not reported, and the
 * source's answer lands in its keep for the next read.
 *
 * ★ NOT A COIN WHOSE POOL TRADES IN A TOKEN CHAINWATCH DOES NOT PRICE (the owner, 2026-11-13: 364,
 * "Microsoft 364", drew its candles flat at the floor under a $68K line while it traded at $17K).
 * chainwatch prices a trade only in SOL or a dollar stablecoin and leaves the rest out (chainwatch
 * chart.ts). A coin paired with a stock token (MSFTx) is then charted from its few SOL side-pool trades
 * alone: sparse, hours stale, at that pool's price, never its own. Its recording still says "from
 * launch", so it read as covered. When the coin's latest pool is quoted in such a token, ours is not
 * its chart and the market source answers, which prices the coin's own pool.
 *
 * ★ A LOW THE MINUTE CAME STRAIGHT BACK FROM IS A MISREAD, NOT A PRICE (LONE_LOW_UNDER_BODY; the owner,
 * 2026-12-11, on $Punch's 1h chart: "chart shouldnt have these lines"). Every hour of $Punch drew a wick
 * to ~$280K under a $2.8M coin: in about every third minute one trade our feed priced at almost exactly
 * a tenth of the real price, and the minute opened and closed at the real one. Across all coins on
 * 2026-12-11, 2,815 minutes of 349,249 in six hours (2,323 coins) had a low under half their body. A real
 * crash does not come back inside its minute, its close sits at the low, so a minute whose low is under
 * half the lower of its open and close is drawn with its low at that body; an hour with that tell is
 * drawn with the low of its cleaned minutes while we keep them (a week), and left as written after.
 * ★ AND A MINUTE THAT OPENED OR CLOSED ON ONE (the owner, 2026-12-12: "still seeing lines on punch"). When the
 * misread trade was a minute's last, the candle closes at the low and looks like a crash on its own; its
 * neighbour tells: after a real crash the next minute opens down there, after a misread it opens back at
 * the real price ($Punch 08:05 and 10:24 on 12 Dec, both back up 10x). So an open under half the close
 * before it, which the minute came back from, is drawn at that close; a close under half its open, which
 * the next minute opened back above twice over, is drawn at that next open (`cleanSeries`). The same
 * rule is run in SQL for the minutes an hour is cleaned from, and on the hours themselves. The newest
 * minute has no next one yet and is drawn as written until it does.
 * Only the drawing changes: the rows keep what the feed wrote (training data is never rewritten), and
 * the feed's misread itself is still open in chainwatch. Highs under `WILD_HIGH` are not touched: a
 * launch minute's real spike and back looks the same as a misread one from the candle alone (the board's
 * peaks use dollars traded for that, calls.ts LONE_PRINT_OVER_BODY).
 * ★ A WICK FAR OFF ITS OWN BODY IS NEVER A PRICE, AT ANY AGE (WILD_HIGH, WILD_LOW; the owner,
 * 2026-12-12, $Punch on All: one hour, 15 Nov 02:00 UTC, drew a high of $1.17B on a ~$250K coin, 4,700x
 * its open and close, and squashed the whole chart flat). The cleaning above needs the minutes, kept a
 * week, so an older hour kept its misread wicks (its lows too: 13 Nov 75x and 23 Nov 46x under the body).
 * No coin goes up a hundredfold and back inside one candle (a curve coin cannot: a hundredfold off the
 * curve's start is past graduation; the same bound as the 1s chart's fills, web series.ts OUTLIER), nor
 * loses 95% and wins it all back. So any candle's high above a hundred times the higher of its open and
 * close, or low under a twentieth of the lower, is drawn at that body, before the views are built. Highs
 * get the wider bound because a launch's real spike and fall is the one move that comes close.
 *
 * What breaks if changed carelessly: the timeframes. 5m and 15m are built from minute rows and the
 * minute rows are kept a week; anything from an hour up is built from the hourly rows, kept for good.
 */

import type { Candle, Pool, PoolToken, Timeframe, Trade } from '@insidor/market-geckoterminal';
import { aggregate } from '@insidor/market-geckoterminal';

import type { Db } from './queries.ts';

/** A view is ours when the recording reaches back this many of its candles (or to launch). */
export const WANT_BARS = 300;
/** At most this many candles, as the market source serves. */
const CANDLE_LIMIT = 1_000;
/** A list of our trades this long is shown even when chainwatch has not held the coin since its launch. */
const MIN_TRADES = 50;
/** How long the market source's pool answer is waited for before the stream's facts name the pool. */
const POOL_WAIT_MS = 150;

/** A candle's low under this share of the lower of its open and close is a misread print, not a price. */
export const LONE_LOW_UNDER_BODY = 0.5;
/** A high this many times above its candle's body is a misread at any age (header). */
export const WILD_HIGH = 100;
/** A low this many times under its candle's body is a misread at any age (header). */
export const WILD_LOW = 20;
/** Minute rows are kept this long (chainwatch); an hour older than this has no minutes to clean it from. */
const MINUTES_KEPT_MS = 7 * 24 * 3_600_000;

const MINUTE = 60_000;
const HOUR = 3_600_000;
/** Each view: which rows it is built from and its candle in ms. */
const VIEWS: Record<Timeframe, { readonly rows: 1 | 60; readonly ms: number }> = {
  '1m': { rows: 1, ms: MINUTE },
  '5m': { rows: 1, ms: 5 * MINUTE },
  '15m': { rows: 1, ms: 15 * MINUTE },
  '1h': { rows: 60, ms: HOUR },
  '4h': { rows: 60, ms: 4 * HOUR },
  '6h': { rows: 60, ms: 6 * HOUR },
  '1D': { rows: 60, ms: 24 * HOUR },
};

/** The relay's pool names, as the market source's dex ids and names. */
const DEXES: Readonly<Record<string, { readonly dex: string; readonly name: string }>> = {
  pump: { dex: 'pump-fun', name: 'Pump.fun' },
  'pump-amm': { dex: 'pumpswap', name: 'PumpSwap' },
  'raydium-launchpad': { dex: 'raydium-launchlab', name: 'Raydium LaunchLab' },
  'raydium-cpmm': { dex: 'raydium-cp', name: 'Raydium CPMM' },
  'meteora-damm-v2': { dex: 'meteora-damm-v2', name: 'Meteora DAMM v2' },
  'meteora-dbc': { dex: 'meteora-dbc', name: 'Meteora DBC' },
};
/** The quote tokens chainwatch prices a trade in (chainwatch chart.ts): SOL, USDC, USDT. Any other and our candles are not the coin's. */
const PRICED_QUOTES: ReadonlySet<string> = new Set(['So11111111111111111111111111111111111111112', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB']);

const QUOTES: Readonly<Record<string, PoolToken>> = {
  So11111111111111111111111111111111111111112: { address: 'So11111111111111111111111111111111111111112', symbol: 'SOL', name: 'Wrapped SOL', imageUrl: null },
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: { address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', symbol: 'USDC', name: 'USD Coin', imageUrl: null },
};

export const CHART_SQL = `
select extract(epoch from c.recorded_from) * 1000 as recorded_from, c.from_launch, c.pool, c.pool_address, c.quote_mint,
       a.symbol, a.name, a.image_uri, extract(epoch from a.minted_at) * 1000 as minted_at
  from public.coin_chart c
  left join public.asset a on a.chain = 'solana' and a.address = c.address
 where c.address = $1`;

export const CANDLES_SQL = `
select extract(epoch from bucket) * 1000 as t, o, h, l, c
  from public.coin_candle
 where address = $1 and minutes = $2 and bucket >= to_timestamp($3::float8 / 1000)
 order by bucket`;

/**
 * The cleaned low of each asked hour from its minutes ($2: the hours' starts, ms), for hours with a misread low.
 * The minutes are cleaned as `cleanSeries` does, their neighbours read one minute past each end of the range.
 */
export const HOUR_LOWS_SQL = `
with m as (
  select bucket, o, l, c, lag(c) over w as pc, lead(o) over w as nx
    from public.coin_candle
   where address = $1 and minutes = 1
     and bucket >= to_timestamp($4::float8 / 1000) - interval '1 minute' and bucket < to_timestamp($5::float8 / 1000) + interval '1 minute'
  window w as (order by bucket)
), op as (
  select bucket, l, c, nx,
         case when pc is not null and o < pc * $3 and (c * $3 >= o or (nx is not null and nx * $3 >= o)) then pc else o end as o
    from m
), cl as (
  select bucket, l, o, case when nx is not null and c < o * $3 and nx * $3 >= c then nx else c end as c
    from op
)
select extract(epoch from date_trunc('hour', bucket)) * 1000 as t,
       min(case when l < least(o, c) * $3 then least(o, c) else l end) as l
  from cl
 where bucket >= to_timestamp($4::float8 / 1000) and bucket < to_timestamp($5::float8 / 1000)
   and (extract(epoch from date_trunc('hour', bucket)) * 1000) = any($2::float8[])
 group by 1`;

/** Whether a candle's low is a misread print the candle came straight back from. Pure. */
export const misreadLow = (k: Candle): boolean => k.l < Math.min(k.o, k.c) * LONE_LOW_UNDER_BODY;

/** A minute drawn with a misread low at the bottom of its body. Pure. */
export const cleanMinute = (k: Candle): Candle => (misreadLow(k) ? { ...k, l: Math.min(k.o, k.c) } : k);

/** A candle drawn without a wick wildly off its body (header). Pure. */
export function tameWick(k: Candle): Candle {
  const top = Math.max(k.o, k.c);
  const bottom = Math.min(k.o, k.c);
  const h = k.h > top * WILD_HIGH ? top : k.h;
  const l = k.l * WILD_LOW < bottom ? bottom : k.l;
  return h === k.h && l === k.l ? k : { ...k, h, l };
}

/**
 * Candles in time order, each drawn without a misread open, close or low (header). An open under half the
 * close before it is a misread when the price came back from it, within the candle or at the next open; a
 * close under half its (cleaned) open is one when the next candle opened back above it twice over. The
 * neighbours read are the rows as written, so one cleaning never feeds the next. Pure.
 */
export function cleanSeries(list: readonly Candle[]): Candle[] {
  const r = LONE_LOW_UNDER_BODY;
  return list.map((k, i) => {
    const pc = list[i - 1]?.c;
    const nx = list[i + 1]?.o;
    const o = pc !== undefined && k.o < pc * r && (k.c * r >= k.o || (nx !== undefined && nx * r >= k.o)) ? pc : k.o;
    const c = nx !== undefined && k.c < o * r && nx * r >= k.c ? nx : k.c;
    if (o === k.o && c === k.c) return cleanMinute(k);
    return cleanMinute({ ...k, o, c, h: Math.max(k.h, o, c) });
  });
}

/**
 * ★ A CALLED COIN'S WHOLE LIFE FROM THE HOURS WE KEEP (0177; the owner, 2026-11-14, on $Chubby: "Chart
 * from 4 Nov" and one red candle, where the coin launched on 25 October and ran to $200K). Every call's
 * pool history is kept by the hour (0171, the calls board's peaks). For the hourly and daily views of a
 * coin our recording joined mid-life, those hours before our first hour go in front of ours; when they
 * reach the coin's launch hour the chart is drawn from launch, with no wait on the market source.
 */
export const KEPT_HOURS_SQL = `
select extract(epoch from bucket) * 1000 as t, o, h, l, c
  from public.coin_hour_history
 where address = $1 and bucket >= to_timestamp($2::float8 / 1000) and bucket < to_timestamp($3::float8 / 1000)
 order by bucket`;

/** chainwatch's answer for a coin's latest trades. */
export type HeldTrades = { readonly held: false } | { readonly held: true; readonly whole: boolean; readonly trades: readonly Trade[] };

export interface OwnMarketDeps {
  readonly db: Db;
  /** chainwatch's latest trades of a coin; throws when it does not answer. */
  readonly heldTrades: (mint: string) => Promise<HeldTrades>;
  /** The market source's pool for the coin (kept once read). */
  readonly pool: (mint: string) => Promise<Pool | null>;
  readonly now: () => number;
}

export interface OwnMarket {
  readonly pool: Pool | null;
  readonly candles: readonly Candle[];
  /** Null: ours are not enough, ask the market source for the trades. */
  readonly trades: readonly Trade[] | null;
  /**
   * When our recording of the coin began, for a chart that does not reach back to its launch; null when it
   * covers the view (`covers`). A chart drawn from a mid-life recording says where it starts, never that the
   * coin was born there (the owner, 2026-10-29: old coins' charts and trades from our own data, labelled).
   */
  readonly fromMs: number | null;
}

/** Whether our recording holds enough of the coin's life for this view. Pure. */
export function covers(r: { readonly recordedFromMs: number; readonly fromLaunch: boolean }, tf: Timeframe, nowMs: number): boolean {
  return r.fromLaunch || r.recordedFromMs <= nowMs - WANT_BARS * VIEWS[tf].ms;
}

/** A pool named from the stream's facts, for a coin the market source has not answered about yet. Pure. */
export function streamPool(mint: string, row: { readonly pool: string | null; readonly poolAddress: string | null; readonly quoteMint: string | null; readonly symbol: string | null; readonly name: string | null; readonly imageUrl: string | null }): Pool | null {
  if (row.pool === null || row.poolAddress === null) return null;
  const dex = DEXES[row.pool];
  const quote = row.quoteMint === null ? null : (QUOTES[row.quoteMint] ?? null);
  const imageUrl = row.imageUrl !== null && row.imageUrl.startsWith('https://') ? row.imageUrl : null;
  return {
    address: row.poolAddress,
    dex: dex?.dex ?? row.pool,
    dexName: dex?.name ?? null,
    reserveUsd: null,
    base: { address: mint, symbol: row.symbol, name: row.name, imageUrl },
    quote,
  };
}

const finite = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

/**
 * Our chart and trades for the coin, or null when the market source must answer instead.
 *
 * ★ `anyQuote`: ALSO A COIN QUOTED IN A TOKEN, WHEN THE MARKET SOURCE HAS NOTHING FOR IT (2026-11-14:
 * DOOM, quoted only in AMC on PumpSwap, which the market source does not price at all). chainwatch
 * prices every quote token from 2026-11-14 (its quote-prices.ts), so from then on such a coin's trades
 * are candles. Its trades before that were left out, so the chart is always labelled with where it
 * starts (its first candle), never presented as the coin's whole life.
 */
export async function ownMarket(mint: string, tf: Timeframe, deps: OwnMarketDeps, options?: { readonly anyQuote?: boolean }): Promise<OwnMarket | null> {
  const now = deps.now();
  const view = VIEWS[tf];
  const since = Math.floor((now - CANDLE_LIMIT * view.ms) / view.ms) * view.ms;
  const held = deps.heldTrades(mint).catch(() => null);
  const [rows, raw] = await Promise.all([deps.db.query(CHART_SQL, [mint]), deps.db.query(CANDLES_SQL, [mint, view.rows, since])]);
  const row = rows[0];
  const recordedFromMs = finite(row?.['recorded_from']);
  if (row === undefined || recordedFromMs === null) return null;
  const quoteMint = row['quote_mint'];
  const tokenQuoted = typeof quoteMint === 'string' && quoteMint !== '' && !PRICED_QUOTES.has(quoteMint);
  if (tokenQuoted && options?.anyQuote !== true) return null;
  const covered = covers({ recordedFromMs, fromLaunch: row['from_launch'] === true }, tf, now);
  const minute: Candle[] = [];
  for (const r of raw) {
    const t = finite(r['t']);
    const o = finite(r['o']);
    const h = finite(r['h']);
    const l = finite(r['l']);
    const c = finite(r['c']);
    if (t !== null && o !== null && h !== null && l !== null && c !== null) minute.push({ t, o, h, l, c });
  }
  if (minute.length === 0) return null;
  /* Misread lows: a minute is cleaned from itself, an hour from its minutes while we keep them (header). */
  if (view.rows === 1) {
    minute.splice(0, minute.length, ...cleanSeries(minute));
  } else {
    /* The hours' own misread opens and closes (an hour that began or ended on one); their lows from their minutes below. */
    minute.splice(0, minute.length, ...cleanSeries(minute).map((k, i) => ({ ...k, l: minute[i]!.l })));
    /* A whole hour of minutes only: the oldest kept hour has lost its first minutes. */
    const suspect = minute.filter((k) => misreadLow(k) && k.t >= now - MINUTES_KEPT_MS + HOUR).map((k) => k.t);
    if (suspect.length > 0) {
      const lows = new Map<number, number>();
      const from = Math.min(...suspect);
      const to = Math.max(...suspect) + HOUR;
      for (const r of await deps.db.query(HOUR_LOWS_SQL, [mint, suspect, LONE_LOW_UNDER_BODY, from, to])) {
        const t = finite(r['t']);
        const l = finite(r['l']);
        if (t !== null && l !== null) lows.set(t, l);
      }
      for (let i = 0; i < minute.length; i++) {
        const k = minute[i]!;
        const low = lows.get(k.t);
        /* Never above the hour's own open or close: its minutes only say how far down it really went. */
        if (low !== undefined) minute[i] = { ...k, l: Math.min(low, k.o, k.c) };
      }
    }
  }
  /* Before our first hour, the hours kept for a call (an hourly or daily view of a mid-life recording only). */
  let fromMs = covered ? null : recordedFromMs;
  if (!covered && view.rows === 60) {
    const firstOwn = minute[0]!.t;
    const kept: Candle[] = [];
    for (const r of await deps.db.query(KEPT_HOURS_SQL, [mint, since, firstOwn])) {
      const t = finite(r['t']);
      const o = finite(r['o']);
      const h = finite(r['h']);
      const l = finite(r['l']);
      const c = finite(r['c']);
      if (t !== null && o !== null && h !== null && l !== null && c !== null) kept.push({ t, o, h, l, c });
    }
    if (kept.length > 0) {
      minute.unshift(...kept);
      const minted = finite(row['minted_at']);
      /* The pool's first hour is the launch's or the next ($Chubby: minted 06:53, its first hour 07:00). */
      const reachesLaunch = minted !== null && kept[0]!.t <= Math.floor(minted / HOUR) * HOUR + HOUR;
      fromMs = reachesLaunch || covers({ recordedFromMs: kept[0]!.t, fromLaunch: false }, tf, now) ? null : kept[0]!.t;
    }
  }
  /* Any row, minute, hour or kept hour, before the views are built from them. */
  minute.splice(0, minute.length, ...minute.map(tameWick));
  const trades = await held;
  if (trades === null) return null;
  /* Covered, our trades stand only when they are the coin's; a mid-life chart takes whatever latest trades we hold. */
  const ownTrades = trades.held && (tokenQuoted || !covered || trades.whole || trades.trades.length >= MIN_TRADES) ? trades.trades : null;
  const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
  const fromStream = streamPool(mint, { pool: str(row['pool']), poolAddress: str(row['pool_address']), quoteMint: str(row['quote_mint']), symbol: str(row['symbol']), name: str(row['name']), imageUrl: str(row['image_uri']) });
  const market = deps.pool(mint).catch(() => null);
  const pool = await Promise.race([market, new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), POOL_WAIT_MS).unref())]);
  return {
    pool: pool ?? fromStream,
    candles: view.ms === view.rows * MINUTE ? minute : aggregate(minute, view.ms),
    trades: ownTrades,
    fromMs: tokenQuoted ? (minute[0]?.t ?? recordedFromMs) : fromMs,
  };
}

/** chainwatch's GET /trades, from the live feed's address on the same private host. */
export function heldTradesFrom(liveUpstreamUrl: string | null, timeoutMs: number): ((mint: string) => Promise<HeldTrades>) | null {
  if (liveUpstreamUrl === null) return null;
  const base = new URL(liveUpstreamUrl);
  return async (mint) => {
    const url = new URL('/trades', base);
    url.searchParams.set('coin', mint);
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`chainwatch answered ${res.status}`);
    return (await res.json()) as HeldTrades;
  };
}
