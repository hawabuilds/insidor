/**
 * GET /wallet/:address?range=1h|6h|24h — the Portfolio tab and the portfolio on a profile: what a
 * wallet holds, what it is worth, what each coin cost when Insidor made the buy, the narrative each
 * coin came from when the match is confident, and the coins it created through Insidor. Trador's
 * Stonkfolio, read-only, cut to launchpad coins.
 *
 * ★ READ-ONLY, AND NEEDS NO KEY. Everything here is public chain and market data plus the facts of
 * trades already on the chain: no signer, no TRADING switch. This route has no way to tell who is
 * asking (there is no sign-in token on it), so it serves what any block explorer would. Whether a
 * profile shows a wallet at all is the social service's decision (its `portfolio` field), as
 * Trador withholds the wallet of a private Stonkfolio; this route never edge-caches (edge-cache.ts).
 *
 * ★ COST BASIS FROM OUR OWN TRADE RECORD, NOT A GUESS. A coin's cost is the SOL its landed buys
 * paid, from `public.trade` (0062: status confirmed, kind buy or sell), at average cost, a sell
 * taking out its share (Trador's walletTrades.ts). A buy made outside Insidor is not in the record,
 * so a coin bought only elsewhere has no gain ("not_bought_here"), and one held beyond what was
 * bought here has its gain measured on the covered part only, marked partial. A buy confirmed from
 * 10 Dec 2026 on carries what landed (0220); an older one carries the quote, whose coin amount
 * slippage can move (never past `bound`).
 *
 * ★ GAINS ARE IN SOL, SHOWN IN TODAY'S DOLLARS. Trador values each past buy at SOL's dollar price
 * that minute; we store no history of SOL's price, so the gain is measured in SOL (worth in SOL now,
 * minus SOL paid) and then converted at today's SOL price, `usd` null when that is unknown. The
 * screen says so under the list.
 *
 * ★ EVERY HOLDING ANY MARKET PRICES HAS DOLLARS (2026-10-21). Prices come from every source we
 * use, in order, a coin paired with another coin converted through that coin's price
 * (holding-prices.ts); a coin is "Unpriced" only when nothing prices it, said as `no_market`,
 * or when a source did not answer, said as `not_read_yet`. A coin's SOL price is its dollar
 * price over SOL's, never a pair's price in some other token.
 *
 * ★ A NARRATIVE ONLY ON A CONFIDENT MATCH. A coin shows the narrative whose page names it as its
 * one coin (`kind: 'one'`); "several", "unsure" and "none" show nothing.
 *
 * GET /wallet/:address/trades lists the wallet's trades made through Insidor (trade-history.ts).
 *
 * GET /wallet/:address/catches serves a profile's stats strip from the same kept read (catches.ts
 * holds the rules): the held coins that were on For You before they were minted, the best multiple
 * from entry to peak among them, and the share that are up from their entry.
 *
 * Each read may add one point to the balance chart (0041's narrow append function, at most once
 * a `snapshotGapMs`); `history` serves those points. The chart starts when the wallet was first
 * read, and says so.
 *
 * An outage is said, never shown as an empty wallet. Answers are kept `wallet.keepMs` and each
 * client may ask `wallet.perClient` times a `windowMs`, so free RPC tiers last.
 *
 * What breaks if changed carelessly: reading trades whose status is not `confirmed` counts a buy
 * that never landed as money spent, and every gain on that coin comes out too low.
 */

import type { WalletPolicy } from '@insidor/contracts/policy.ts';
import { NATIVE, positionsFrom, profitOf, type Balances, type Profit, type Trade } from '@insidor/chain-portfolio';
import type { CoinQuote } from '@insidor/market-dexscreener';

import { holdingsToHide, tickerKey } from './airdrops.ts';
import { caughtEarly, catchStats, entryAndPeak, firstBuys, SIGHTINGS_SQL, sightingsFrom, type CaughtCoin } from './catches.ts';
import { roundsOf, totalWire, type CoinRounds } from './coin-totals.ts';
import { createHoldingPrices } from './holding-prices.ts';
import type { Logger } from './log.ts';
import type { Db, Row } from './queries.ts';
import { scamAmong } from './scam-coins.ts';
import { beforeOf, TRADES_PAGE, TRADES_SQL, tradesPage } from './trade-history.ts';

/* A coin's one confident narrative: its page names exactly this coin. */
export const CONFIDENT_NARRATIVE_SQL = `
select s.story_id, s.payload ->> 'title' as title, s.payload #>> '{coins,coin,address}' as address
  from public.story_view s
 where s.payload #>> '{coins,kind}' = 'one'
   and s.payload #>> '{coins,coin,address}' = any($1)`;

/* A created coin is "from a catch" when the post it was made from was on For You: its narrative's
   posts, or the card naming the coin, are in public.feed_post's fyp list. */
export const CREATED_SQL = `
select c.address, c.story_id, (extract(epoch from c.created_at) * 1000)::bigint as created_ms, n.name, n.ticker,
       exists (
         select 1 from public.feed_post f
          where f.feed_id = 'fyp' and f.withdrawn_at is null
            and (f.payload #>> '{coins,coin,address}' = c.address
                 or (c.story_id is not null and f.item_id in (select m.item_id from public.story_member m where m.story_id = c.story_id)))
       ) as from_catch
  from public.created_coin c
  left join public.coin_name n on n.address = c.address
 where c.creator = $1
 order by c.created_at desc`;

/* A wallet's landed buys and sells, newest `$2` (trade_landed_idx, 0109), turned oldest first in code. */
/* The coins we told members about under these tickers (0172): a coin of the same ticker at another address is a copy (airdrops.ts). */
export const PUSHED_TICKERS_SQL = `
select distinct lower(a.symbol) as ticker, al.address
  from public.coin_call_alert al
  join public.asset a on a.asset_key = 'solana:' || al.address
 where a.symbol is not null`;
/** How long the pushed coins' tickers are kept before they are read again, in the background. */
const PUSHED_KEEP_MS = 600_000;

export const LANDED_TRADES_SQL = `
select kind, mint, in_amount::text as in_amount, out_amount::text as out_amount, (extract(epoch from settled_at) * 1000)::bigint as at
  from public.trade
 where wallet = $1 and status = 'confirmed' and kind in ('buy', 'sell') and settled_at is not null and mint is not null
 order by settled_at desc
 limit $2`;

/**
 * Our trade rows as trades, for the coins held now (only their decimals are known). A buy's SOL is
 * `in_amount` lamports and its coins `out_amount`; a sell's coins are `in_amount` and its SOL
 * `out_amount`. A row with an amount that is not a positive number is skipped, never read as zero.
 */
export function tradesFromRecord(rows: readonly Row[], decimalsOf: ReadonlyMap<string, number>): Trade[] {
  return rows.flatMap((r): Trade[] => {
    const mint = str(r['mint']);
    const kind = r['kind'];
    const decimals = mint === null ? undefined : decimalsOf.get(mint);
    if (mint === null || decimals === undefined || (kind !== 'buy' && kind !== 'sell')) return [];
    const inAmount = Number(r['in_amount']);
    const outAmount = Number(r['out_amount']);
    if (!(inAmount > 0) || !(outAmount > 0)) return [];
    const coins = (kind === 'buy' ? outAmount : inAmount) / 10 ** decimals;
    const sol = (kind === 'buy' ? inAmount : outAmount) / 1e9;
    return [{ signature: '', at: Number(r['at']), mint, side: kind, amount: coins, sol }];
  });
}

/* The balance chart's one write: append a point if the wallet's newest is older than the gap (0041). */
export const RECORD_SNAPSHOT_SQL = `select public.record_wallet_snapshot($1, $2, $3)`;
export const SNAPSHOTS_SQL = `
select (extract(epoch from at) * 1000)::bigint as t, total_usd
  from public.wallet_snapshot
 where address = $1 and at >= $2
 order by at asc`;

/** The chart's windows: a day, a week, a month, three months, everything. */
const HISTORY_RANGES: Readonly<Record<string, number | null>> = { '1d': 86_400_000, '1w': 604_800_000, '1m': 2_592_000_000, '3m': 7_776_000_000, all: null };

const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const RANGES = ['1h', '6h', '24h'] as const;
type Range = (typeof RANGES)[number];
/** Coins asked about for prices at most: a wallet sent a thousand airdrops is not priced a thousand times. */
const PRICED_AT_MOST = 300;
/** Addresses a pair-source call takes, when the source does not say. */
const PAIR_BATCH = 30;
/** One coin's price is kept this long across wallet reads (holding-prices.ts): brief, a wallet is live. */
const PRICE_KEEP_MS = 30_000;
/* A catch's candles: hourly while the buy is inside the market's thousand hourly buckets (about 41
   days), daily past that, so an old buy still has a bucket to stand on. */
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const HOURLY_COVERS_MS = 40 * DAY_MS;

export interface WalletDeps {
  readonly db: Db;
  readonly log: Logger;
  readonly policy: WalletPolicy;
  readonly reader: {
    balances(owner: string): Promise<Balances>;
  } | null;
  /** The keyless pair source: holdings' prices first, and created coins' market caps. */
  readonly quotes: { readonly batch?: number; quotes(addresses: readonly string[]): Promise<ReadonlyMap<string, CoinQuote>> };
  /** The on-chain token price source, for what the pair source cannot price (holding-prices.ts). Absent: none. */
  readonly tokenPrices?: { prices(addresses: readonly string[]): Promise<ReadonlyMap<string, number>> } | null;
  /** CoinGecko first for every price (gecko-primary.ts, holding-prices.ts step 0). Absent or null: the order before it. */
  readonly primary?: { quotes(addresses: readonly string[]): Promise<ReadonlyMap<string, { readonly priceUsd: number }>> } | null;
  readonly images: ((mints: readonly string[]) => Promise<ReadonlyMap<string, string>>) | null;
  readonly creatorFees: ((creator: string) => Promise<bigint>) | null;
  /** A coin's candles, oldest first, in dollars (the token page's market source); null when they could not be read. Absent: no best catch or hit rate. */
  readonly candles?: ((mint: string, timeframe: '1h' | '1D') => Promise<readonly { readonly t: number; readonly c: number }[] | null>) | null;
  readonly now: () => number;
}

type Measured = { readonly v: number } | { readonly v: null; readonly why: string };
const measured = (v: number | null | undefined, why: string): Measured => (v === null || v === undefined || !Number.isFinite(v) ? { v: null, why } : { v });
const json = (status: number, value: unknown) => ({ status, body: JSON.stringify(value) });
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/** Base units → a decimal number of coins, for valuing only. The exact amount travels as text. */
const units = (amount: string, decimals: number): number => Number(amount) / 10 ** decimals;

/**
 * A holding's gain on the wire: SOL, its share of what was paid, and today's dollars (null with no
 * SOL price). No recorded buy is `not_bought_here`; a record that could not be read is
 * `history_unread`.
 */
export function profitWire(profit: Profit, solUsd: number | null, historyRead: boolean) {
  if (!historyRead) return { kind: 'none', why: 'history_unread' } as const;
  if (profit.kind === 'none') return { kind: 'none', why: 'not_bought_here' } as const;
  return {
    kind: 'known',
    sol: profit.sol,
    costSol: profit.costSol,
    pct: (profit.sol / profit.costSol) * 100,
    usd: measured(solUsd === null ? null : profit.sol * solUsd, 'no_market'),
    partial: profit.partial,
  } as const;
}

export function createWallet(deps: WalletDeps) {
  const kept = new Map<string, { at: number; reply: { status: number; body: string } }>();
  const calls = new Map<string, number[]>();
  const pricer = createHoldingPrices({
    pairs: { batch: deps.quotes.batch ?? PAIR_BATCH, quotes: (a) => deps.quotes.quotes(a) },
    tokenPrices: deps.tokenPrices ?? null,
    primary: deps.primary ?? null,
    log: deps.log,
    now: deps.now,
    keepMs: PRICE_KEEP_MS,
  });

  /*
   * ★ THE PUSHED COINS' TICKERS ARE KEPT, NEVER READ ON A WALLET OPEN (2026-12-11). Asked per wallet, the join over
   * every notification ever queued (coin_call_alert, one row per member per push) took 13-22 s cold, and every
   * profile and wallet waited on it: the owner's "my profile takes a long while to update". The list is a few hundred
   * coins and changes a few times an hour, so it is read in the background at most once a `PUSHED_KEEP_MS`, and a
   * wallet read uses the list held. Before the first read lands the copy rule just has no pushed coins to compare
   * against — the bought-here and scam rules still hold.
   */
  let pushedHeld: { at: number; rows: readonly Row[] } | null = null;
  let pushedReading = false;
  function pushedTickers(): readonly Row[] {
    const now = deps.now();
    if (!pushedReading && (pushedHeld === null || now - pushedHeld.at >= PUSHED_KEEP_MS)) {
      pushedReading = true;
      deps.db.query(PUSHED_TICKERS_SQL, []).then(
        (rows) => {
          pushedHeld = { at: deps.now(), rows };
          pushedReading = false;
        },
        (e: unknown) => {
          pushedReading = false;
          deps.log.info('pushed tickers not read', { err: e instanceof Error ? e.message : String(e) });
        },
      );
    }
    return pushedHeld?.rows ?? [];
  }

  async function read(address: string, range: Range): Promise<{ status: number; body: string }> {
    if (deps.reader === null) return json(200, { kind: 'unavailable', why: 'not_reported' });
    let balances: Balances;
    try {
      balances = await deps.reader.balances(address);
    } catch (e) {
      deps.log.info('wallet balances unavailable', { err: e instanceof Error ? e.message : String(e) });
      return json(200, { kind: 'unavailable', why: 'not_read_yet' });
    }

    const mints = balances.tokens.map((t) => t.mint);
    const priced = mints.slice(0, PRICED_AT_MOST);
    /* Every source we use, a coin paired with another coin converted through it (holding-prices.ts). */
    const prices = await pricer.prices([NATIVE, ...priced]);
    const solUsd = prices.get(NATIVE)?.priceUsd ?? null;
    const sol = units(balances.lamports, 9);

    /* Cost basis: this wallet's landed trades in Insidor. A failed read is said, never a zero. */
    let positions: ReturnType<typeof positionsFrom> = new Map();
    let rounds: ReadonlyMap<string, CoinRounds> = new Map();
    let historyRead = false;
    try {
      const rows = await deps.db.query(LANDED_TRADES_SQL, [address, deps.policy.tradesRead]);
      const trades = tradesFromRecord(rows, new Map(balances.tokens.map((t) => [t.mint, t.decimals])));
      positions = positionsFrom(trades);
      /* Every round on each coin, for the total beside the holding's gain (coin-totals.ts). */
      rounds = roundsOf(trades);
      historyRead = true;
    } catch (e) {
      deps.log.info('wallet trades unavailable', { err: e instanceof Error ? e.message : String(e) });
    }

    const [narratives, names] = await Promise.all([
      deps.db.query(CONFIDENT_NARRATIVE_SQL, [mints]),
      deps.db.query(`select address, name, ticker from public.coin_name where address = any($1)`, [mints]),
    ]);
    const narrativeOf = new Map(narratives.map((r: Row) => [str(r['address']) ?? '', { storyId: str(r['story_id']), title: str(r['title']) }]));
    const nameOf = new Map(names.map((r: Row) => [str(r['address']) ?? '', { name: str(r['name']), ticker: str(r['ticker']) }]));

    const all = balances.tokens.map((t) => {
      const p = prices.get(t.mint);
      const q = p?.quote ?? undefined;
      const held = units(t.amount, t.decimals);
      const valueUsd = p?.priceUsd == null ? null : held * p.priceUsd;
      const valueSol = p?.priceSol == null ? null : held * p.priceSol;
      const change = q === undefined ? null : range === '1h' ? q.change.h1 : range === '6h' ? q.change.h6 : q.change.h24;
      /* No price anywhere: no market prices it, or a source did not answer (a coin past the priced cap is not read). */
      const why = p === undefined ? 'not_read_yet' : p.why;
      const profit: Profit = profitOf(held, valueSol, positions.get(t.mint));
      const narrative = narrativeOf.get(t.mint);
      const name = nameOf.get(t.mint);
      return {
        coinId: `solana:${t.mint}`,
        address: t.mint,
        /* The market's name first: the name index keeps a first sighting forever, and holds some
           tokens under another launch's name (MSTRx as "Junior USD*"). It only fills a gap. */
        ticker: q?.ticker ?? name?.ticker ?? null,
        name: q?.name ?? name?.name ?? null,
        imageUrl: null as string | null,
        amount: t.amount,
        decimals: t.decimals,
        priceUsd: measured(p?.priceUsd, why),
        valueUsd: measured(valueUsd, why),
        /* 'market' when CoinGecko priced it: the screen credits CoinGecko under the holdings (holding-prices.ts). */
        pricedBy: p?.by ?? null,
        change: measured(change, q === undefined ? 'no_market' : 'not_reported'),
        profit: profitWire(profit, solUsd, historyRead),
        /* Sold before and bought back: the whole result on the coin, every round (coin-totals.ts). Null: same as profit. */
        total: historyRead ? totalWire(rounds.get(t.mint), profit, solUsd) : null,
        story: narrative !== undefined && narrative.storyId !== null && narrative.title !== null ? { storyId: narrative.storyId, title: narrative.title } : null,
      };
    });

    /* Scam coins dropped in unasked and empty rows are left out, from the list and from every total
       (airdrops.ts). Without our trade record we cannot say what was bought here, so then only the
       empty rows go: an outage is not a claim. */
    const keys = [...new Set(all.map((h) => tickerKey(h.ticker)).filter((k): k is string => k !== null))];
    const [pushedRows, scam] = historyRead
      ? await Promise.all([
          Promise.resolve(keys.length === 0 ? ([] as Row[]) : pushedTickers().filter((r) => keys.includes(String(r['ticker'])))),
          scamAmong(deps.db, all.map((h) => h.address)).catch(() => new Set<string>()),
        ])
      : [[] as Row[], new Set<string>()];
    const pushed = new Map<string, Set<string>>();
    for (const r of pushedRows) {
      const k = str(r['ticker']);
      const a = str(r['address']);
      if (k === null || a === null) continue;
      if (!pushed.has(k)) pushed.set(k, new Set());
      pushed.get(k)!.add(a);
    }
    const hide = holdingsToHide(
      all.map((h) => ({
        address: h.address,
        ticker: h.ticker,
        amount: h.amount,
        boughtHere: positions.has(h.address),
        unpricedWhy: h.priceUsd.v === null ? h.priceUsd.why ?? null : null,
        valueUsd: h.valueUsd.v,
      })),
      pushed,
      historyRead ? scam : new Set(),
    );
    const holdings = all
      .filter((h) => (historyRead ? !hide.has(h.address) : !/^0+$/.test(h.amount)))
      .sort((a, b) => (b.valueUsd.v ?? -1) - (a.valueUsd.v ?? -1));

    /* Pictures only for the coins shown, biggest first: the coin's own, from the chain. */
    const shown = holdings.slice(0, deps.policy.holdingsShown);
    const pictures = deps.images === null ? new Map<string, string>() : await deps.images(shown.map((h) => h.address)).catch(() => new Map<string, string>());
    for (const h of shown) h.imageUrl = pictures.get(h.address) ?? null;

    const coinsUsd = holdings.reduce((s, h) => s + (h.valueUsd.v ?? 0), 0);
    /* One point for the balance chart, at most once a gap; best effort — the holdings are the
       product, the chart is the decoration, and a failed write never fails the read. */
    if (solUsd !== null) {
      deps.db.query(RECORD_SNAPSHOT_SQL, [address, sol * solUsd + coinsUsd, deps.policy.snapshotGapMs]).catch((e: unknown) => {
        deps.log.info('wallet snapshot not recorded', { err: e instanceof Error ? e.message : String(e) });
      });
    }
    const unpriced = holdings.filter((h) => h.valueUsd.v === null).length;

    const createdRows = await deps.db.query(CREATED_SQL, [address]);
    let fees: Measured = measured(null, 'not_reported');
    if (createdRows.length > 0 && deps.creatorFees !== null) {
      try {
        fees = measured(units((await deps.creatorFees(address)).toString(), 9), 'not_read_yet');
      } catch {
        fees = measured(null, 'not_read_yet');
      }
    }
    let createdQuotes: ReadonlyMap<string, CoinQuote> = new Map();
    if (createdRows.length > 0) createdQuotes = await deps.quotes.quotes(createdRows.map((r) => str(r['address']) ?? '')).catch(() => new Map());

    return json(200, {
      kind: 'read',
      address,
      range,
      solBalance: { v: sol },
      /* SOL's dollar price this answer used: the screen's fallback when its own SOL chart read is unread (web store.ts `takeSolUsd`). */
      solPriceUsd: measured(solUsd, 'no_market'),
      solPricedBy: prices.get(NATIVE)?.by ?? null,
      totalUsd: measured(solUsd === null ? null : sol * solUsd + coinsUsd, 'no_market'),
      totalSol: measured(solUsd === null ? null : sol + coinsUsd / solUsd, 'no_market'),
      holdings: shown,
      notShown: Math.max(0, holdings.length - deps.policy.holdingsShown),
      unpriced,
      created: {
        unclaimedFeesSol: fees,
        coins: createdRows.map((r) => {
          const a = str(r['address']) ?? '';
          const q = createdQuotes.get(a);
          const createdMs = Number(r['created_ms']);
          return {
            coinId: `solana:${a}`,
            address: a,
            name: str(r['name']) ?? q?.name ?? null,
            ticker: str(r['ticker']) ?? q?.ticker ?? null,
            marketCapUsd: measured(q?.marketCapUsd, 'no_market'),
            storyId: str(r['story_id']),
            launchedAt: Number.isFinite(createdMs) ? createdMs : null,
            /* Off its launchpad curve, on the market's word; a coin no market lists is neither. */
            graduated: q === undefined ? null : q.bonded,
            fromCatch: r['from_catch'] === true,
          };
        }),
      },
    });
  }

  /** One reply per key, kept `keepMs`; a stale one is read again. */
  /** `fresh`: read anew whatever is kept (the reply is kept for the next caller), after money moved in or out. */
  async function cached(key: string, make: () => Promise<{ status: number; body: string }>, fresh = false): Promise<{ status: number; body: string }> {
    const now = deps.now();
    const held = kept.get(key);
    if (!fresh && held !== undefined && now - held.at < deps.policy.keepMs) return held.reply;
    const reply = await make();
    kept.set(key, { at: now, reply });
    for (const [k, v] of kept) if (now - v.at >= deps.policy.keepMs) kept.delete(k);
    return reply;
  }

  const allow = (client: string, now: number): boolean => {
    const recent = (calls.get(client) ?? []).filter((t) => now - t < deps.policy.windowMs);
    if (recent.length >= deps.policy.perClient) return false;
    calls.set(client, [...recent, now]);
    return true;
  };

  return {
    /** GET /wallet/:address/history?range= — the balance chart's points, oldest first. */
    /**
     * GET /wallet/:address/trades — the wallet's trade history from our own record, a page at a time
     * (trade-history.ts holds the rules). Counted against the client's pace like every wallet read.
     */
    async trades(address: string, rawBefore: string | null, client: string) {
      if (!ADDRESS.test(address)) return json(400, { error: 'bad request' });
      const now = deps.now();
      if (!allow(client, now)) return json(429, { error: 'slow down' });
      const rows = await deps.db.query(TRADES_SQL, [address, new Date(beforeOf(rawBefore, now)), TRADES_PAGE + 1]);
      return json(200, { kind: 'read', ...tradesPage(rows) });
    },

    async history(address: string, rawRange: string | null, client: string) {
      if (!ADDRESS.test(address)) return json(400, { error: 'bad request' });
      const now = deps.now();
      if (!allow(client, now)) return json(429, { error: 'slow down' });
      const range = rawRange !== null && rawRange in HISTORY_RANGES ? rawRange : '1w';
      const span = HISTORY_RANGES[range] ?? null;
      const rows = await deps.db.query(SNAPSHOTS_SQL, [address, new Date(span === null ? 0 : now - span)]);
      return json(200, {
        range,
        points: rows.flatMap((r) => {
          const t = Number(r['t']);
          const v = Number(r['total_usd']);
          return Number.isFinite(t) && Number.isFinite(v) ? [{ t, value: v }] : [];
        }),
      });
    },

    /**
     * `fresh` (the owner, 2026-11-28: after a withdrawal the value "doesn't auto-update … I need it updating instantly"):
     * the phone asks for it in the half minute after it moved SOL in or out of this wallet, so the kept answer from before
     * the move is not shown again. Still counted against the client's own pace, so it cannot be used to read on every tick.
     */
    async wallet(address: string, rawRange: string | null, client: string, fresh = false) {
      if (!ADDRESS.test(address)) return json(400, { error: 'bad request' });
      const range: Range = (RANGES as readonly string[]).includes(rawRange ?? '') ? (rawRange as Range) : '24h';
      const now = deps.now();
      if (!allow(client, now)) return json(429, { error: 'slow down' });
      return cached(`${address}:${range}`, () => read(address, range), fresh);
    },

    /**
     * GET /wallet/:address/catches — the stats strip and the "Early" tags (catches.ts): which held
     * coins were on For You before they were minted, the best multiple from entry to peak among
     * them, and the share that are up from their entry. From the wallet's own read (kept, so the
     * profile's two calls cost one chain read), our For You list and trade record, and the
     * market's candles for the coins caught early only.
     */
    async catches(address: string, client: string) {
      if (!ADDRESS.test(address)) return json(400, { error: 'bad request' });
      const now = deps.now();
      if (!allow(client, now)) return json(429, { error: 'slow down' });
      return cached(`${address}:catches`, async () => {
        const walletReply = await cached(`${address}:24h`, () => read(address, '24h'));
        const body = JSON.parse(walletReply.body) as { kind?: unknown; holdings?: readonly { address: string; priceUsd: Measured }[] };
        if (body.kind !== 'read' || body.holdings === undefined) return json(200, { kind: 'unavailable', why: 'not_read_yet' });
        const price = new Map(body.holdings.map((h) => [h.address, h.priceUsd.v]));
        const mints = [...price.keys()];
        const early = mints.length === 0 ? [] : caughtEarly(mints, sightingsFrom(await deps.db.query(SIGHTINGS_SQL, [mints])));
        let bought: ReadonlyMap<string, number> = new Map();
        if (early.length > 0) bought = firstBuys(await deps.db.query(LANDED_TRADES_SQL, [address, deps.policy.tradesRead]));
        const coins = await Promise.all(early.map(async (a): Promise<CaughtCoin> => {
          const at = bought.get(a);
          const nowUsd = price.get(a) ?? null;
          if (at === undefined) return { address: a, entry: null, nowUsd, unread: false };
          const hourly = deps.now() - at < HOURLY_COVERS_MS;
          const candles = deps.candles == null ? null : await deps.candles(a, hourly ? '1h' : '1D').catch(() => null);
          if (candles === null) return { address: a, entry: null, nowUsd, unread: true };
          return { address: a, entry: entryAndPeak(candles, at, hourly ? HOUR_MS : DAY_MS), nowUsd, unread: false };
        }));
        return json(200, { kind: 'read', ...catchStats(coins) });
      });
    },
  };
}

export type WalletRoute = ReturnType<typeof createWallet>;
