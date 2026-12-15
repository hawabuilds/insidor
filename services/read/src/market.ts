/**
 * GET /coin/:assetKey/market?tf=1m|5m|1h|6h — a coin's price history, its latest trades (each with
 * the wallet that made it), and,
 * while it is still on its launchpad curve, how far along the curve it is.
 *
 * ★ THE ONE PLACE THIS SERVICE CALLS OUT, AND WHY IT IS ALLOWED TO. Everything else here is a
 * SELECT against the projection under the app role, and that is still true: this module holds
 * no database credential beyond the one the rest of the service holds, and reads one public
 * table (public.asset) to decide whether to answer at all. What it adds is a read from a public
 * market data source — facts about trading that exist whether or not Insidor does — fetched
 * when someone opens a token page. Projecting candles and trades for every coin every minute
 * would cost a hundred calls to show one.
 *
 * ★ ONLY FOR A COIN WE ALREADY HOLD, ONE A SEARCH JUST RETURNED, OR ONE A MARKET SOURCE LISTS. An
 * address nobody indexed is looked up once by its address (search.ts `open`, for a coin someone
 * holds that our launch feed missed) under its own small limit; one no source lists is a 404, so
 * this route can never be used to make us fetch candles for an arbitrary address. A search result
 * or a looked-up coin stays openable for `search.openableMs` (search.ts). And every answer is kept
 * (see the adapter), so a crowd on one coin costs one call.
 *
 * ★ THE CHART IS THE POOL THE COIN TRADES IN, WHATEVER IT IS PAIRED WITH. The adapter picks the
 * coin's deepest pool and asks for its candles in dollars for this coin's side, so a coin paired
 * with another coin (Laura with MSTRx) draws like one paired with SOL.
 *
 * ★ AND IT SAYS WHAT THAT POOL IS (the owner, 2026-10-21: "for stock-paired tokens it should show
 * the stock it's paired with ... and show the liquidity"). `pair` is the chart's own pool: the token
 * on its other side as the market lists it (symbol, name, picture, address, and whether it is a
 * tokenised stock), the dex by its own name, and the pool's dollar reserve. Read from the same pool
 * request, so it costs no call, and it is the market's naming, never our name index's.
 *
 * ★ `coin` IS THE COIN'S OWN SYMBOL AND NAME AS THAT POOL LISTS THEM. Our name index
 * (public.coin_name, 0037) keeps a coin's first sighting forever, and the launch feed has recorded
 * the quote token of coins launched against a stock token as if it were the launched coin (MSTRx
 * is in it as "Junior USD*", NVDAx and TSLAx under other memes' names). The page shows the
 * market's name over the index's whenever the market has one.
 *
 * What breaks if changed carelessly: an outage is not an empty market. A source that failed
 * answers `{ kind: 'unavailable' }`, which the page shows as a dash with a reason — never as a
 * coin with no trades.
 */

import type { CoinMarket, MarketData, Pool, Timeframe } from '@insidor/market-geckoterminal';
import { ownSide, pairedWith, TIMEFRAMES } from '@insidor/market-geckoterminal';

import type { Db } from './queries.ts';
import type { Logger } from './log.ts';
import { ownMarket, type HeldTrades } from './own-market.ts';
import type { GeckoStream } from './gecko-stream.ts';
import type { GeckoPrimary } from './gecko-primary.ts';

/** A launchpad curve's quote side: the curve trades the coin for SOL. */
const SOL_QUOTE: NonNullable<Pool['quote']> = { address: 'So11111111111111111111111111111111111111112', symbol: 'SOL', name: 'Wrapped SOL', imageUrl: null };

/* A coin we hold: its full row, or the name index (0037) once the keep rule has deleted that. */
export const ASSET_SQL = `
select chain, address from public.asset where asset_key = $1
union all
select 'solana', address from public.coin_name where split_part($1, ':', 1) = 'solana' and address = split_part($1, ':', 2)
limit 1`;

export interface MarketDeps {
  readonly db: Db;
  readonly log: Logger;
  readonly market: Pick<MarketData, 'coin'> & Partial<Pick<MarketData, 'pool'>>;
  /** Where an older coin's chart is read when ours does not cover it; absent: `market`. */
  readonly olderCoins?: Pick<MarketData, 'coin'>;
  /** Read a vendor-charted coin's other views behind the one asked for (`readAhead`); the service turns it on. */
  readonly readAhead?: boolean;
  /**
   * chainwatch's latest trades of a coin (own-market.ts). Set, the chart and trades come from our own
   * data whenever it holds enough of the coin, and the market source is asked only otherwise; null or
   * absent, the market source answers every read as before.
   */
  readonly heldTrades?: ((mint: string) => Promise<HeldTrades>) | null;
  /** A curve's progress from its account, 0..1; null when the address holds no curve. Null reader: no RPC configured. */
  readonly curveProgress: ((address: string) => Promise<number | null>) | null;
  /**
   * A launchpad coin's own curve, read from the chain by its mint (the curve's address is derived from
   * it): its address, its progress 0..1, and whether anything was ever bought on it. Null: not a curve
   * coin, or no RPC. Read only when neither our data nor the market source named the coin's pool.
   */
  readonly curveOfMint?: ((mint: string) => Promise<{ readonly address: string; readonly progress: number; readonly complete: boolean; readonly untouched: boolean } | null>) | null;
  /** True for an address a recent search returned (search.ts): openable without being in the universe. */
  readonly recent?: (address: string) => boolean;
  /**
   * A token's own picture, from its metadata on the chain; null when it has none. Asked only for the
   * pool's other token when the pool's answer carried no picture of it (the owner, 2026-11-13: MSFTx
   * showed a letter where its logo goes once the pool came from the pair source, which names no picture
   * for the token on the other side).
   */
  readonly picture?: ((mint: string) => Promise<string | null>) | null;
  /**
   * CoinGecko's live price stream (gecko-stream.ts) for a coin whose trades this read did not take from
   * our recording: asked to stream it while the page keeps reading, and its latest tick sent as `live`.
   * Absent or null: no `live` is ever sent, and the page moves on its reads as before.
   */
  readonly liveStream?: Pick<GeckoStream, 'want' | 'latest'> | null;
  /**
   * A one-day chart's days before the market source's six-month range (older-history.ts), in front of the read
   * when the read filled that range. Absent or null: the one-day view is the source's six months, as before.
   */
  readonly olderHistory?: ((mint: string, pool: string, candles: readonly CoinCandle[]) => Promise<readonly CoinCandle[]>) | null;
  /**
   * CoinGecko on the paid key (gecko-primary.ts): the chart's candles and the coin's price and cap, asked FIRST, with
   * everything above as the backup whenever it does not answer in time. Absent or null: the order above, as before.
   */
  readonly primary?: Pick<GeckoPrimary, 'candles' | 'quotes'> | null;
}

type CoinCandle = NonNullable<CoinMarket['candles']>[number];

/** How long a read waits for the other token's picture before answering without it; the next poll has it. */
const PICTURE_WAIT_MS = 400;

export interface MarketReply {
  readonly status: number;
  readonly body: string;
}

const json = (status: number, value: unknown): MarketReply => ({ status, body: JSON.stringify(value) });
const measured = (v: number | null, why: string) => (v === null || !Number.isFinite(v) ? { v: null, why } : { v });

/** The launchpad's own dexes, its curve and its pool: a coin on either opens on the launchpad's page. */
const LAUNCHPAD_DEXES = new Set(['pump-fun', 'pumpswap']);

/**
 * Whether a token is a tokenised stock, from how the market names it: an xStock ("MicroStrategy
 * xStock", MSTRx) or an Ondo tokenised share ("Tesla (Ondo Tokenized)", TSLAon). Each family spells
 * it in the name and the symbol together, so a meme merely called "xStock" is not one.
 */
export function tokenisedStock(symbol: string | null, name: string | null): boolean {
  const s = symbol?.trim() ?? '';
  const n = name?.trim() ?? '';
  if (/\bxStock$/.test(n) && /^[A-Z][A-Z0-9.]*x$/.test(s)) return true;
  return /\(Ondo Tokeni[sz]ed\)$/i.test(n) && /^[A-Z][A-Z0-9.]*on$/.test(s);
}

/**
 * What the chart's pool is, for the page's top half: the token on its other side, where the pool
 * is, and its liquidity. A curve's reported reserve is not a pool's liquidity (read.ts
 * `primaryPool`), so on the curve liquidity is not reported here and the page keeps the coin's own.
 */
export function pairOf(pool: Pool, mint: string) {
  const other = pairedWith(pool, mint);
  const launchpad = LAUNCHPAD_DEXES.has(pool.dex);
  return {
    token: other === null ? null : {
      address: other.address,
      ticker: other.symbol,
      name: other.name,
      imageUrl: other.imageUrl,
      stock: tokenisedStock(other.symbol, other.name),
    },
    venue: {
      name: pool.dexName ?? null,
      launchpad,
      /* The launchpad's coin page on its own dexes; the pool on the explorer anywhere else. */
      url: launchpad ? `https://pump.fun/coin/${mint}` : `https://solscan.io/account/${pool.address}`,
    },
    liquidityUsd: pool.dex === 'pump-fun' ? measured(null, 'not_reported') : measured(pool.reserveUsd, 'not_reported'),
  };
}

/** The coin's own symbol and name as its pool lists them; null when the pool did not include them. */
export function coinOf(pool: Pool | null, mint: string): { ticker: string | null; name: string | null } | null {
  const own = pool === null ? null : ownSide(pool, mint);
  return own === null || (own.symbol === null && own.name === null) ? null : { ticker: own.symbol, name: own.name };
}

/**
 * ★ OUR OWN DATA FIRST (own-market.ts), the market source when ours does not hold enough of the coin.
 * Our candles with the source's trades when only the trades fall short; a source that fails then is
 * trades not read (null), never the whole page unavailable over a chart we could draw.
 */
/** How long a coin our recording joined mid-life waits on the market source for its full history before ours answers. */
const PARTIAL_WAIT_MS = 1_500;

/**
 * ★ EVERY INTERVAL READY BEFORE IT IS PRESSED (the owner, 2026-11-14: "every chart for every token
 * should load instantly ... all the intervals"). A coin the market source charts costs one vendor read
 * per view, so pressing 1m, 5m, 1h or 1D on it for the first time waited on the vendor, or found it
 * refusing. When someone opens such a coin, the rail's other views are read behind the one asked for.
 * As `background`, they go out only while half the minute is unspent, so a person opening a page is
 * never held back by them. 15m and 4h (All for a young coin) are built from 5m and 1h (the adapter),
 * so these four cover every view. Once per coin per `READ_AHEAD_EVERY_MS`: the page re-reads every few
 * seconds, and each of those must not send four more.
 */
const READ_AHEAD_VIEWS: readonly Timeframe[] = ['1m', '5m', '1h', '1D'];
const READ_AHEAD_EVERY_MS = 300_000;
const READ_AHEAD_AFTER_MS = 500;
export const readAheadAt = new Map<string, number>();

function readAhead(source: Pick<MarketData, 'coin'>, mint: string, asked: Timeframe): void {
  const now = Date.now();
  const last = readAheadAt.get(mint);
  if (last !== undefined && now - last < READ_AHEAD_EVERY_MS) return;
  if (readAheadAt.size > 2_000) readAheadAt.clear();
  readAheadAt.set(mint, now);
  void (async () => {
    /* After the read the person is waiting on has gone out, never ahead of it. */
    await new Promise((resolve) => setTimeout(resolve, READ_AHEAD_AFTER_MS).unref());
    for (const tf of READ_AHEAD_VIEWS) {
      if (tf === asked) continue;
      await source.coin(mint, tf, { background: true }).catch(() => undefined);
    }
  })();
}

/** Each view's candle length, for `staleCandles`. */
const VIEW_MS: Readonly<Record<Timeframe, number>> = { '1m': 60_000, '5m': 300_000, '15m': 900_000, '1h': 3_600_000, '4h': 14_400_000, '6h': 21_600_000, '1D': 86_400_000 };
/** The source's newest candle counts as stale past this many of the view's candles, and never under an hour. */
const STALE_CANDLES = 2;
const STALE_MIN_MS = 3_600_000;

/** Whether the newest candle is older than two of the view's candles (an hour at least) at `nowMs`. Pure. */
export function staleCandles(candles: readonly { readonly t: number }[], timeframe: Timeframe, nowMs: number): boolean {
  const newest = candles[candles.length - 1];
  return newest !== undefined && nowMs - newest.t > Math.max(STALE_CANDLES * VIEW_MS[timeframe], STALE_MIN_MS);
}

/**
 * The source's candles before our first one, then ours, when our newest candle is newer than the
 * source's newest (the source stopped charting the coin; see marketOf); null when the source is as
 * current as we are, or we hold no candles, and its answer stands as it is. Pure.
 */
export function joinStaleSource<C extends { readonly t: number }>(source: readonly C[], own: readonly C[] | null): C[] | null {
  const ownFirst = own?.[0];
  const ownLast = own?.[own.length - 1];
  const sourceLast = source[source.length - 1];
  if (own === null || ownFirst === undefined || ownLast === undefined || sourceLast === undefined || ownLast.t <= sourceLast.t) return null;
  return [...source.filter((c) => c.t < ownFirst.t), ...own];
}

/**
 * Whose data drew the chart and the tape: ours (chainwatch's recording), the market source's, or both joined.
 * The page credits the market source under a chart only when it drew some of it (the Long Tail hackathon,
 * 2026-12-14: CoinGecko's data must be credited wherever it shows, and only there).
 */
export type DrawnBy = 'ours' | 'market' | 'both';
type Drawn = { readonly candlesBy?: DrawnBy | null; readonly tradesBy?: DrawnBy | null };
const byOf = <T>(v: T | null, by: DrawnBy): DrawnBy | null => (v === null ? null : by);
/** The trades our recording holds, else the source's: who answered. */
const tradesOf = <T>(own: T | null, source: T | null | undefined): { trades: T | null; tradesBy: DrawnBy | null } =>
  own !== null ? { trades: own, tradesBy: 'ours' } : { trades: source ?? null, tradesBy: byOf(source ?? null, 'market') };

/** How long a chart read waits on CoinGecko (the pool lookup and its candles together) beyond our own answer: none past it. */
const PRIMARY_WAIT_MS = 600;

/**
 * CoinGecko's candles, then ours after its newest one, when ours run later (a kept answer a minute or two old, a pool
 * CoinGecko stopped charting); null when CoinGecko is as current as we are, and its candles stand alone. The live
 * line lays each trade after the read's newest on the last candle, so a chart ending a minute behind our tape would
 * leave a gap; CoinGecko's history with our last minutes has none. Pure.
 */
export function withOurTail<C extends { readonly t: number }>(gecko: readonly C[], ours: readonly C[]): C[] | null {
  const last = gecko[gecko.length - 1];
  if (last === undefined || !ours.some((c) => c.t > last.t)) return null;
  /* From CoinGecko's last bucket on, ours: that bucket was still open when CoinGecko answered, ours has its later close. */
  const tail = ours.filter((c) => c.t >= last.t);
  const from = tail[0]?.t ?? Infinity;
  return [...gecko.filter((c) => c.t < from), ...tail];
}

type Answered = CoinMarket & { readonly chartFromMs?: number | null } & Drawn;

/**
 * ★ COINGECKO'S CANDLES FIRST (the Long Tail hackathon, 2026-12-15: the owner made CoinGecko the main source for every
 * chart). The pool is looked up once (the market source's kept answer, which the backup's own read shares) and CoinGecko
 * asked for its candles beside the backup's read, so the two run together and the page waits no longer than before
 * plus what is left of PRIMARY_WAIT_MS. Its candles replace the backup's whenever it drew any; the trades stay the
 * backup's (ours when we hold them), so the tape and the live line are unchanged.
 * ★ EVEN WHEN OUR TAPE NAMES ANOTHER POOL ($Punch, 15 Dec: our stream named a $10K side pool, the pair source the
 * $265K one). CoinGecko's candles are the coin's dollar price (`token=` the mint), so the deepest pool's chart is the
 * coin's chart; refusing it there left every such coin on our candles. The page keeps the backup's pool and venue.
 * ★ AND NEVER BEHIND OUR TAPE: when our candles run later than CoinGecko's newest (its kept answer is up to a few
 * minutes old; a pool it stopped charting), our candles after its newest are put on the end (`withOurTail`, credited
 * as both). A coin CoinGecko has not indexed, a refusal, a slow answer or a spent budget: the backup's answer stands.
 */
async function marketOf(mint: string, timeframe: Timeframe, deps: MarketDeps): Promise<Answered> {
  const primary = deps.primary ?? null;
  const started = Date.now();
  /* The lookup's answer once it has one (undefined while out), so the backup pool is asked only when it is needed. */
  let looked = undefined as { readonly pool: Pool } | null | undefined;
  const first = primary === null || mint === SOL_QUOTE.address
    ? null
    : Promise.resolve(deps.market.pool?.(mint) ?? null)
        .then(async (pool) => (pool === null ? null : { pool, candles: await primary.candles(mint, pool.address, timeframe) }))
        .catch(() => null)
        .then((g) => {
          looked = g;
          return g;
        });
  let backupFailed: unknown = null;
  const backup = await backupOf(mint, timeframe, deps).catch((e: unknown) => {
    backupFailed = e;
    return null;
  });
  /* No pool from the lookup by the time the backup answered ($Punch, 15 Dec: the pair source names no pool when one
     of its pairs reports no liquidity, and the market source's own lookup is slow to fail): CoinGecko is asked for
     the pool our backup read named, beside it. Its answer is kept per pool, so a page that misses it on this read
     has it on the next; a lookup that answers in time still wins. */
  const backupPool = backup?.pool ?? null;
  const viaBackup = first === null || primary === null || backupPool === null || (looked !== undefined && looked !== null)
    ? null
    : primary.candles(mint, backupPool.address, timeframe).then((candles) => ({ pool: backupPool, candles }), () => null);
  const asked = first === null ? null : viaBackup === null ? first : first.then(async (g) => g ?? viaBackup);
  /* Never past PRIMARY_WAIT_MS from the start, the pool lookup included: the backup has already answered by now. */
  const waited = asked === null ? null : await Promise.race([asked, new Promise<null>((resolve) => setTimeout(() => resolve(null), Math.max(0, PRIMARY_WAIT_MS - (Date.now() - started))).unref())]);
  /* The lookup still out at the deadline: the backup pool's answer, when CoinGecko had it. */
  const got = waited ?? (viaBackup === null ? null : await Promise.race([viaBackup, Promise.resolve(null)]));
  const drew = got !== null && got.candles !== null && got.candles.length > 0 ? { pool: got.pool, candles: got.candles } : null;
  if (backup === null) {
    /* Nothing of ours and no keyless answer: CoinGecko's chart alone, its tape unread (null, never "no trades"). */
    if (drew === null) throw backupFailed;
    return { pool: drew.pool, candles: drew.candles, trades: null, candlesBy: 'market', tradesBy: null };
  }
  if (drew === null) return backup;
  const ours = backup.candlesBy === 'ours' || backup.candlesBy === 'both' ? backup.candles : null;
  const joined = ours === null ? null : withOurTail(drew.candles, ours);
  if (joined !== null) return { ...backup, pool: backup.pool ?? drew.pool, candles: joined, candlesBy: 'both', chartFromMs: null };
  return { ...backup, pool: backup.pool ?? drew.pool, candles: drew.candles, candlesBy: 'market', chartFromMs: null };
}

/** The chart and tape without CoinGecko's paid reads: our own data first, the keyless market source otherwise. */
async function backupOf(mint: string, timeframe: Timeframe, deps: MarketDeps): Promise<Answered> {
  const heldTrades = deps.heldTrades ?? null;
  let own: Awaited<ReturnType<typeof ownMarket>> = null;
  if (heldTrades !== null) {
    try {
      own = await ownMarket(mint, timeframe, { db: deps.db, heldTrades, pool: (m) => deps.market.pool?.(m) ?? Promise.resolve(null), now: Date.now });
    } catch (e) {
      deps.log.info('own market data unreadable; asking the market source', { mint, err: e instanceof Error ? e.message : String(e) });
    }
  }
  const older = deps.olderCoins ?? deps.market;
  if (deps.readAhead === true && (own === null || own.fromMs !== null)) readAhead(older, mint, timeframe);
  if (own === null) {
    /* ★ A SOURCE THAT REFUSES (429s while its minute is spent) is not the end for a coin we recorded in
       a token quote (2026-11-24: TRENCHER's page read "unavailable" on every view while we held its
       chart): our recording in any quote answers, labelled where it starts; with none, the refusal stands. */
    let source: Awaited<ReturnType<typeof older.coin>>;
    try {
      source = await older.coin(mint, timeframe);
    } catch (e) {
      if (heldTrades === null) throw e;
      const mine = await ownMarket(mint, timeframe, { db: deps.db, heldTrades, pool: async () => null, now: Date.now }, { anyQuote: true }).catch(() => null);
      if (mine === null) throw e;
      return { pool: mine.pool, candles: mine.candles, trades: mine.trades, chartFromMs: mine.fromMs, candlesBy: byOf(mine.candles, 'ours'), tradesBy: byOf(mine.trades, 'ours') };
    }
    /* ★ A SOURCE THAT STOPPED CHARTING THE COIN, on this path too (2026-11-24): a coin quoted in a token
       (TRENCHER in TTWO) has no own chart here, so the source's one candle from its launch curve stood
       whenever the source answered. When the source's newest candle is stale, our recording in any
       quote is read and, if it runs later, joined on (joinStaleSource). A coin the source charts up
       to now costs no extra read. */
    if (heldTrades !== null && source.candles !== null && source.candles.length > 0 && staleCandles(source.candles, timeframe, Date.now())) {
      const mine = await ownMarket(mint, timeframe, { db: deps.db, heldTrades, pool: async () => source.pool, now: Date.now }, { anyQuote: true }).catch(() => null);
      const joined = mine === null ? null : joinStaleSource(source.candles, mine.candles);
      if (mine !== null && joined !== null) return { pool: mine.pool ?? source.pool, candles: joined, candlesBy: 'both', ...tradesOf(mine.trades, source.trades) };
    }
    /* ★ THE MARKET SOURCE HAS NOTHING FOR THE COIN (a pool quoted in a token it does not price: DOOM in
       AMC, 2026-11-14). "No trades yet" would be false for a coin trading hundreds of times a day: our
       own recording answers instead, labelled where it starts (own-market.ts `anyQuote`). */
    if (heldTrades !== null && (source.candles === null || source.candles.length === 0) && (source.trades === null || source.trades.length === 0)) {
      const mine = await ownMarket(mint, timeframe, { db: deps.db, heldTrades, pool: async () => source.pool, now: Date.now }, { anyQuote: true }).catch(() => null);
      if (mine !== null) return { pool: source.pool ?? mine.pool, candles: mine.candles, candlesBy: byOf(mine.candles, 'ours'), ...tradesOf(mine.trades, source.trades), chartFromMs: mine.fromMs };
      /* A listed pool (not a launchpad curve, where nothing traded yet can be true) that the source has
         nothing for and we hold nothing for is unread, never "no trades yet": a pool exists because it traded. */
      if (source.pool !== null && source.pool.dex !== 'pump-fun') return { pool: source.pool, candles: null, trades: null };
    }
    return { ...source, candlesBy: byOf(source.candles, 'market'), tradesBy: byOf(source.trades, 'market') };
  }
  /* ★ RECORDED MID-LIFE (an older coin): the market source's whole history if it answers within
     PARTIAL_WAIT_MS, else our own chart, labelled with where it starts (`fromMs`), and our latest trades.
     ★ AND NEVER A SOURCE THAT STOPPED BEFORE OUR RECORDING DID (2026-11-24): a coin that left its
     launch curve for a pool the source does not chart (TRENCHER, paired with a stock token) got the
     curve's one 19 Nov candle on 1h while 1D drew our recording up to today, so each view told a
     different price and the phone's chart, scaled by the cap now, drew today's price as a flat line
     at 0. When our newest candle is newer than the source's, the source's history up to our first
     candle is joined to ours: the whole life, ending now, on the pool that trades. */
  if (own.fromMs !== null) {
    const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), PARTIAL_WAIT_MS).unref());
    const source = await Promise.race([older.coin(mint, timeframe).catch(() => null), timeout]);
    if (source !== null && source.candles !== null && source.candles.length > 0) {
      const joined = joinStaleSource(source.candles, own.candles);
      if (joined === null) return { ...source, candlesBy: 'market', tradesBy: byOf(source.trades, 'market') };
      return { pool: own.pool ?? source.pool, candles: joined, candlesBy: 'both', ...tradesOf(own.trades, source.trades) };
    }
    return { pool: source?.pool ?? own.pool, candles: own.candles, candlesBy: byOf(own.candles, 'ours'), ...tradesOf(own.trades, source?.trades), chartFromMs: own.fromMs };
  }
  if (own.trades !== null) return { pool: own.pool, candles: own.candles, trades: own.trades, candlesBy: byOf(own.candles, 'ours'), tradesBy: 'ours' };
  const source = await older.coin(mint, timeframe).catch(() => null);
  return { pool: source?.pool ?? own.pool, candles: own.candles, candlesBy: byOf(own.candles, 'ours'), trades: source?.trades ?? null, tradesBy: byOf(source?.trades ?? null, 'market') };
}

/** A read slower than this is logged: the page's first draw waits on it. */
const SLOW_READ_MS = 2_000;
/** One line per coin per this long: a page polls every few seconds, and the first line says enough. */
const NOTE_EVERY_MS = 60_000;
const noted = new Map<string, number>();

/**
 * ★ A READ THAT LEFT THE PAGE WAITING OR EMPTY LEAVES A LINE (the owner, 2026-11-13: Ground "took a
 * long while to load", and nothing in the log could say why). Which parts came back unread and how
 * long the read took, so the next slow open is measured rather than guessed at.
 */
function noteRead(deps: MarketDeps, assetKey: string, timeframe: Timeframe, ms: number, parts: { readonly candles: boolean; readonly trades: boolean }): void {
  if (ms < SLOW_READ_MS && parts.candles && parts.trades) return;
  const now = Date.now();
  if (now - (noted.get(assetKey) ?? 0) < NOTE_EVERY_MS) return;
  noted.set(assetKey, now);
  if (noted.size > 500) noted.delete(noted.keys().next().value ?? '');
  deps.log.info('market read slow or partial', { asset: assetKey, tf: timeframe, ms, candles: parts.candles ? 'read' : 'unread', trades: parts.trades ? 'read' : 'unread' });
}

/** The pair with its other token's own picture filled in from the chain, when the pool's answer had none. */
async function withPicture(pair: ReturnType<typeof pairOf>, deps: MarketDeps): Promise<ReturnType<typeof pairOf>> {
  const token = pair.token;
  if (token === null || token.imageUrl !== null || !deps.picture) return pair;
  const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), PICTURE_WAIT_MS).unref());
  const imageUrl = await Promise.race([deps.picture(token.address).catch(() => null), timeout]);
  return imageUrl === null ? pair : { ...pair, token: { ...token, imageUrl } };
}

/**
 * `options.live`: the read is an open coin page's own poll (`&live=1`), the only kind that may start CoinGecko's
 * stream for the coin. A hover's read ahead leaves it off, and gets the price only if the coin already streams.
 */
export async function coinMarket(assetKey: string, rawTf: string | null, deps: MarketDeps, options?: { readonly live?: boolean }): Promise<MarketReply | null> {
  const started = Date.now();
  const timeframe = (TIMEFRAMES as readonly string[]).includes(rawTf ?? '') ? (rawTf as Timeframe) : rawTf === null ? '1m' : null;
  if (timeframe === null) return json(400, { error: 'bad request' });
  const rows = await deps.db.query(ASSET_SQL, [assetKey]);
  const asset = rows[0];
  const searched = assetKey.startsWith('solana:') && deps.recent?.(assetKey.slice('solana:'.length)) === true ? assetKey.slice('solana:'.length) : null;
  if ((asset === undefined || asset['chain'] !== 'solana' || typeof asset['address'] !== 'string') && searched === null) return null;
  const mint = typeof asset?.['address'] === 'string' && asset['chain'] === 'solana' ? asset['address'] : (searched ?? '');

  try {
    /* A source that failed outright is not yet an unavailable page: the curve below may still name the
       coin. Only when it cannot either is the failure the answer. */
    /* CoinGecko's price and cap for the coin, asked beside the chart (gecko-primary.ts); none in time: no quote. */
    /* Never SOL's: every open page reads SOL's market for its price, and its chart already gives it. */
    const quoted = deps.primary && mint !== SOL_QUOTE.address ? deps.primary.quotes([mint]).then((q) => q.get(mint) ?? null, () => null) : Promise.resolve(null);
    let failed: unknown = null;
    let market: Awaited<ReturnType<typeof marketOf>> = await marketOf(mint, timeframe, deps).catch((e: unknown) => {
      failed = e;
      return { pool: null, candles: null, trades: null };
    });
    /* ★ A COIN SECONDS OLD (the owner, 2026-11-03: a coin just created showed "Price history could not
       be read", no picture and no venue until the first buy). Neither our trade stream nor the market
       source knows a coin nobody has traded, so neither names its pool. The launchpad's own curve
       account does, on the chain: it is the coin's pool while the coin is on the curve. And when the
       curve was never bought from (its real reserves untouched), the coin has no trades: an empty
       chart and an empty tape are then facts ("No trades yet"), not an outage. A curve that was
       bought from but that we hold nothing for stays "could not be read". */
    if (market.pool === null && deps.curveOfMint) {
      const curve = await deps.curveOfMint(mint).catch(() => null);
      if (curve !== null && !curve.complete) {
        const pool: Pool = { address: curve.address, dex: 'pump-fun', dexName: 'Pump.fun', reserveUsd: null, base: { address: mint, symbol: null, name: null, imageUrl: null }, quote: SOL_QUOTE };
        market = curve.untouched
          ? { ...market, pool, candles: market.candles ?? [], trades: market.trades ?? [] }
          : { ...market, pool };
      }
    }
    if (failed !== null && market.pool === null) throw failed;
    /* ★ THE ONE-DAY VIEW FROM THE COIN'S FIRST DAY (the owner, 2026-12-14: $Punch, minted 5 Feb, drew nothing
       before 15 Jun). The source gives six months a request; a read that filled them has the older days put in
       front (older-history.ts). Never our own recording's chart: it starts where we joined, and says so. */
    const olderHistory = deps.olderHistory ?? null;
    const shown = market.candles;
    if (timeframe === '1D' && olderHistory !== null && market.pool !== null && shown !== null && shown.length > 0 && market.candlesBy !== 'ours') {
      const longer = await olderHistory(mint, market.pool.address, shown).catch(() => shown);
      if (longer.length > shown.length) market = { ...market, candles: longer };
    }
    const onCurve = market.pool?.dex === 'pump-fun';
    let progress: number | null = null;
    let progressWhy = onCurve ? (deps.curveProgress === null ? 'not_reported' : 'unreadable') : 'not_reported';
    if (onCurve && market.pool !== null && deps.curveProgress !== null) {
      try {
        progress = await deps.curveProgress(market.pool.address);
      } catch (e) {
        deps.log.info('curve account unavailable', { asset: assetKey, err: e instanceof Error ? e.message : String(e) });
        progressWhy = 'not_read_yet';
      }
    }
    noteRead(deps, assetKey, timeframe, Date.now() - started, { candles: market.candles !== null, trades: market.trades !== null });
    /* ★ A COIN OUR RECORDING DOES NOT TRADE LIVE (its trades here are not ours): CoinGecko streams its price while
       this page reads it (gecko-stream.ts), and only when the read is the open page's own poll (`live`): a hover's
       read ahead must not take one of the stream's few places. Ours stand wherever we hold the trades: the live line moves those.
       Never SOL itself: every open page reads its market for the SOL price, so it would hold a place and spend the
       day's budget on a price the pages already have. */
    const stream = deps.liveStream ?? null;
    const streamed = stream !== null && market.tradesBy !== 'ours' && mint !== SOL_QUOTE.address;
    if (streamed && options?.live === true) stream.want(mint);
    const tick = streamed ? stream.latest(mint) : null;
    const quote = await quoted;
    return json(200, {
      kind: 'read',
      timeframe,
      venue: market.pool === null ? null : onCurve ? 'curve' : 'pool',
      /* Null is "could not be read", an empty list is "no trades yet": two different facts. */
      candles: market.candles,
      /* Where our chart starts when it does not reach the coin's launch (own-market.ts `fromMs`); null otherwise. */
      chartFrom: market.chartFromMs === null || market.chartFromMs === undefined ? null : { at: market.chartFromMs },
      trades: market.trades === null ? null : market.trades.map((t) => ({
        tx: t.tx,
        side: t.side,
        tokenAmount: measured(t.tokenAmount, 'not_reported'),
        usd: measured(t.usd, 'not_reported'),
        priceUsd: measured(t.priceUsd, 'not_reported'),
        at: t.at === null ? { at: null, why: 'not_reported' } : { at: t.at },
        /* The wallet that made it, as the chain shows it: the page's "Mine" filter compares it to yours. */
        maker: t.maker,
      })),
      curveProgress: onCurve ? measured(progress, progressWhy) : null,
      pair: market.pool === null ? null : await withPicture(pairOf(market.pool, mint), deps),
      coin: coinOf(market.pool, mint),
      /* Whose data drew the chart and the tape (`DrawnBy`): the web page credits the market source under a chart it drew. */
      drawnBy: { candles: market.candles === null ? null : (market.candlesBy ?? null), trades: market.trades === null ? null : (market.tradesBy ?? null) },
      /* CoinGecko's latest streamed price for a coin we do not trade live, at CoinGecko's own time; null when none
         is streaming. The web page lays it on the last candle and the cap, and credits CoinGecko for it. */
      live: tick === null ? null : { priceUsd: tick.priceUsd, capUsd: measured(tick.capUsd, 'not_reported'), at: tick.at, by: 'market' },
      /* CoinGecko's price and cap for the coin as it last answered (kept a minute), at the moment it answered; null when it
         did not answer in time. The page takes it as the coin's price whenever it is newer than the newest trade it holds,
         and credits CoinGecko for it. */
      quote: quote === null ? null : { priceUsd: quote.priceUsd, capUsd: measured(quote.capUsd, 'not_reported'), at: quote.at, by: 'market' },
      /* The chart's pool by address: what the phone asks the market source itself for when this read came back short (mobile market-direct.ts). */
      poolAddress: market.pool?.address ?? null,
    });
  } catch (e) {
    deps.log.error('market data unavailable', { asset: assetKey, ms: Date.now() - started, err: e instanceof Error ? e.message : String(e) });
    return json(200, { kind: 'unavailable', timeframe });
  }
}
