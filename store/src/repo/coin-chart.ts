/**
 * OUR OWN CANDLES (0144): what chainwatch's charts write — each charted coin's row, its one-minute and
 * one-hour candles as deltas — and the two reads it needs on its way: the coins charted before it
 * started, and the coins the product is watching (charted on their first trade however quiet).
 *
 * Separate from trade-feed.ts because its writes have the opposite shape: those rows are written
 * whole and replace what was there; these are deltas the table MERGES (counts added, high and low
 * widened, the open and close kept by which trade was earliest and latest in the bucket). So two
 * processes, or one process either side of a restart, add up instead of overwriting each other.
 *
 * What breaks if changed carelessly: the merge's open and close. `o_ms` / `c_ms` are the milliseconds
 * into the bucket of the trade that set them; compare anything else and a late delta rewrites the
 * open of a minute that already had one.
 */

import type { Db } from '../client.ts';

/** A launch's first-minute row (0150 + 0154), as chainwatch's launch-open.ts hands it over. */
export interface LaunchOpenWrite {
  readonly address: string;
  readonly launchedAtMs: number;
  readonly buyers: number;
  readonly buys: number;
  readonly devBuyUsd: number | null;
  readonly devBuySol: number | null;
  readonly pool: string | null;
  readonly blockShare: number | null;
  readonly firstBuyers: readonly string[];
  readonly devSold: boolean | null;
  /** The launch block's buyers other than the creator, and their tokens (0194); null or absent: not watched, left NULL. */
  readonly blockBuyers?: readonly string[] | null;
  readonly bundleTokens?: number | null;
  /** The opening buy's maker (0195); null or absent: not seen, left NULL. */
  readonly dev?: string | null;
}

/** A launch's bundle follow (0221), as chainwatch's bundle-follow.ts hands it over; the minute lists are parallel. */
export interface BundleFollowWrite {
  readonly address: string;
  readonly launchedAtMs: number;
  readonly wallets: number;
  readonly bundleTokens: number;
  readonly windowMs: number;
  readonly minutes: readonly number[];
  readonly soldTokens: readonly number[];
  readonly soldSol: readonly number[];
  readonly boughtTokens: readonly number[];
  readonly sells: readonly number[];
  readonly sellers: readonly number[];
}

/** Postgres's undefined_column: a column a later migration adds is not there yet. */
const missingColumn = (e: unknown): boolean => (e as { code?: unknown } | null)?.code === '42703';

export interface ChartCoinWrite {
  readonly address: string;
  readonly recordedFromMs: number;
  readonly fromLaunch: boolean;
  readonly lastTradeMs: number;
  readonly pool: string;
  readonly poolAddress: string | null;
  readonly quoteMint: string;
}

export interface CandleDeltaWrite {
  readonly address: string;
  readonly bucketMs: number;
  readonly o: number;
  readonly h: number;
  readonly l: number;
  readonly c: number;
  readonly oMs: number;
  readonly cMs: number;
  readonly volumeUsd: number;
  readonly buys: number;
  readonly sells: number;
}

export interface ChartWrite {
  readonly coins: readonly ChartCoinWrite[];
  readonly minutes: readonly CandleDeltaWrite[];
  readonly hours: readonly CandleDeltaWrite[];
}

const iso = (ms: number): string => new Date(ms).toISOString();

/** How long a watched coin, or a picked one, stays charted on its first trade. */
const LISTED_DAYS = 2;
const LISTED_MS = LISTED_DAYS * 86_400_000;
/**
 * How far behind the newest `since` / `updated_at` held each catch-up of `listed` reaches. Both are
 * stamped from their writer's clock (the runner's), so a row written just after a read can carry an
 * instant just before it; the overlap re-reads those few rows rather than missing one.
 */
const LISTED_OVERLAP_MS = 5 * 60_000;

/** `listed`'s held rows: see there. */
interface ListedState {
  readonly watchSince: Map<string, number>;
  readonly picks: Map<string, { readonly address: string | null; readonly picked: boolean; readonly atMs: number }>;
  watchNewestMs: number | null;
  pickNewestMs: number | null;
}

export class PgChartRepo {
  readonly #db: Db;
  readonly #listed: ListedState = { watchSince: new Map(), picks: new Map(), watchNewestMs: null, pickNewestMs: null };
  /** Set once an insert named a column 0154 adds and Postgres had none: write 0150's columns until restart. */
  #before0154 = false;
  #before0194 = false;

  /**
   * ★ EACH LAUNCH'S BUNDLE (0194): the launch block's buyers and their tokens, filled in once (the first
   * row that carries them; a launch's block is over well before its first-second row). Before 0194 is
   * applied, skipped, as 0154's columns are above. Empty lists stay empty, never NULL: NULL means the
   * block was not watched.
   */
  async #writeBundles(rows: readonly LaunchOpenWrite[]): Promise<void> {
    const kept = rows.filter((r) => r.blockBuyers !== undefined && r.blockBuyers !== null && r.bundleTokens !== undefined && r.bundleTokens !== null);
    if (kept.length === 0 || this.#before0194) {
      await this.#writeDevs(rows);
      return;
    }
    try {
      await this.#db.query(
        `update internal.launch_open o
            set block_buyers = case when x.f = '' then '{}'::text[] else string_to_array(x.f, ' ') end, bundle_tokens = x.t
           from unnest($1::text[], $2::text[], $3::float8[]) as x(a, f, t)
          where o.address = x.a and o.block_buyers is null`,
        [kept.map((r) => r.address), kept.map((r) => (r.blockBuyers ?? []).join(' ')), kept.map((r) => r.bundleTokens ?? 0)],
      );
    } catch (e) {
      if (!missingColumn(e)) throw e;
      this.#before0194 = true;
    }
    await this.#writeDevs(rows);
  }

  #before0195 = false;

  /** Each launch's creator wallet (0195), filled in once; skipped before 0195, as 0194's columns are. */
  async #writeDevs(rows: readonly LaunchOpenWrite[]): Promise<void> {
    const kept = rows.filter((r) => typeof r.dev === 'string' && r.dev !== '');
    if (kept.length === 0 || this.#before0195) return;
    try {
      await this.#db.query(
        `update internal.launch_open o set dev = x.d
           from unnest($1::text[], $2::text[]) as x(a, d)
          where o.address = x.a and o.dev is null`,
        [kept.map((r) => r.address), kept.map((r) => r.dev as string)],
      );
    } catch (e) {
      if (!missingColumn(e)) throw e;
      this.#before0195 = true;
    }
  }

  constructor(db: Db) {
    this.#db = db;
  }

  async charted(sinceMs: number): Promise<readonly { readonly address: string; readonly lastTradeMs: number }[]> {
    const rows = await this.#db.query<{ address: string; last_trade_at: string }>(
      `select address, last_trade_at from internal.chart_coin where last_trade_at >= $1`,
      [iso(sinceMs)],
    );
    return rows.map((r) => ({ address: r.address, lastTradeMs: new Date(r.last_trade_at).getTime() }));
  }

  /**
   * The coins watched since, or picked for a post written since, `LISTED_DAYS` before `nowMs`.
   *
   * ★ HELD AND CAUGHT UP, NOT READ WHOLE EACH MINUTE. Every minute's read returned ~15,000 addresses,
   * ~1 GB a day of the database's egress on 29 Oct 2026, nearly all of them the minute before's. Now
   * the watch rows and the pick rows of the window are read once, then only those whose `since` or
   * `updated_at` is at or after the newest held (less the overlap). A watch row's `since` is set once
   * (0114: a re-watch moves only `until`), and every pick write stamps `updated_at` — a pick that
   * stops being "picked" comes back with its new outcome and leaves the set — so the held rows are the
   * table's; rows that age out of the window are dropped here. Nothing deletes from either table.
   */
  async listed(nowMs: number): Promise<ReadonlySet<string>> {
    const st = this.#listed;
    const from = nowMs - LISTED_MS;
    const after = (newest: number | null) => iso(Math.max(from, newest === null ? from : newest - LISTED_OVERLAP_MS));
    const watch = await this.#db.query<{ address: string; at: number | string }>(
      `select address, extract(epoch from since)::float8 * 1000 as at from internal.coin_watch where since >= $1`,
      [after(st.watchNewestMs)],
    );
    const picks = await this.#db.query<{ item_id: string; address: string | null; picked: boolean; at: number | string }>(
      `select item_id, address, outcome = 'picked' as picked, extract(epoch from updated_at)::float8 * 1000 as at from internal.post_coin_pick where updated_at >= $1`,
      [after(st.pickNewestMs)],
    );
    for (const r of watch) {
      const at = Number(r.at);
      st.watchSince.set(r.address, at);
      if (st.watchNewestMs === null || at > st.watchNewestMs) st.watchNewestMs = at;
    }
    for (const r of picks) {
      const at = Number(r.at);
      st.picks.set(r.item_id, { address: r.address, picked: r.picked, atMs: at });
      if (st.pickNewestMs === null || at > st.pickNewestMs) st.pickNewestMs = at;
    }
    for (const [a, at] of st.watchSince) if (at < from) st.watchSince.delete(a);
    for (const [id, p] of st.picks) if (p.atMs < from) st.picks.delete(id);
    const out = new Set<string>(st.watchSince.keys());
    for (const p of st.picks.values()) if (p.picked) out.add(p.address as string);
    return out;
  }

  async write(w: ChartWrite): Promise<void> {
    if (w.coins.length > 0) {
      const c = w.coins;
      await this.#db.query(
        `insert into internal.chart_coin (address, recorded_from, from_launch, last_trade_at, pool, pool_address, quote_mint)
         select * from unnest($1::text[], $2::timestamptz[], $3::boolean[], $4::timestamptz[], $5::text[], $6::text[], $7::text[])
         on conflict (address) do update set
           from_launch   = case when excluded.recorded_from < chart_coin.recorded_from then excluded.from_launch else chart_coin.from_launch end,
           recorded_from = least(chart_coin.recorded_from, excluded.recorded_from),
           pool          = case when excluded.last_trade_at >= chart_coin.last_trade_at then excluded.pool else chart_coin.pool end,
           pool_address  = case when excluded.last_trade_at >= chart_coin.last_trade_at then excluded.pool_address else chart_coin.pool_address end,
           quote_mint    = case when excluded.last_trade_at >= chart_coin.last_trade_at then excluded.quote_mint else chart_coin.quote_mint end,
           last_trade_at = greatest(chart_coin.last_trade_at, excluded.last_trade_at)`,
        [c.map((x) => x.address), c.map((x) => iso(x.recordedFromMs)), c.map((x) => x.fromLaunch), c.map((x) => iso(x.lastTradeMs)), c.map((x) => x.pool), c.map((x) => x.poolAddress), c.map((x) => x.quoteMint)],
      );
    }
    await this.#candles('internal.coin_candle_1m', w.minutes);
    await this.#candles('internal.coin_candle_1h', w.hours);
  }

  async #candles(table: 'internal.coin_candle_1m' | 'internal.coin_candle_1h', d: readonly CandleDeltaWrite[]): Promise<void> {
    if (d.length === 0) return;
    await this.#db.query(
      `insert into ${table} as t (coin_id, bucket, o, h, l, c, volume_usd, buys, sells, o_ms, c_ms)
       select cc.id, x.b, x.o, x.h, x.l, x.c, x.v, x.bu, x.se, x.om, x.cm
         from unnest($1::text[], $2::timestamptz[], $3::float8[], $4::float8[], $5::float8[], $6::float8[], $7::float8[], $8::int[], $9::int[], $10::int[], $11::int[])
           as x(a, b, o, h, l, c, v, bu, se, om, cm)
         join internal.chart_coin cc on cc.address = x.a
       on conflict (coin_id, bucket) do update set
         o = case when excluded.o_ms < t.o_ms then excluded.o else t.o end,
         o_ms = least(t.o_ms, excluded.o_ms),
         c = case when excluded.c_ms >= t.c_ms then excluded.c else t.c end,
         c_ms = greatest(t.c_ms, excluded.c_ms),
         h = greatest(t.h, excluded.h),
         l = least(t.l, excluded.l),
         volume_usd = t.volume_usd + excluded.volume_usd,
         buys = t.buys + excluded.buys,
         sells = t.sells + excluded.sells`,
      [d.map((x) => x.address), d.map((x) => iso(x.bucketMs)), d.map((x) => x.o), d.map((x) => x.h), d.map((x) => x.l), d.map((x) => x.c), d.map((x) => x.volumeUsd), d.map((x) => x.buys), d.map((x) => x.sells), d.map((x) => Math.round(x.oMs)), d.map((x) => Math.round(x.cMs))],
    );
  }

  /**
   * ★ ONLY DAYS ALREADY COPIED (0163, the owner 2026-11-03: "i want to keep candles never delete"). A
   * minute row older than `beforeMs` is deleted only when its UTC day is in internal.candle_archive_day,
   * written by tools/archive-candles.ts after the bucket's copy was read back and counted. A day not
   * copied stays in the database however old; without 0163 the query fails and nothing is deleted.
   */
  async prune(beforeMs: number, limit: number): Promise<number> {
    const rows = await this.#db.query<{ n: string }>(
      `with gone as (
         delete from internal.coin_candle_1m
          where ctid = any (array(
            select m.ctid from internal.coin_candle_1m m
             where m.bucket < $1
               and (m.bucket at time zone 'UTC')::date in (select day from internal.candle_archive_day)
             limit $2))
         returning 1)
       select count(*)::text as n from gone`,
      [iso(beforeMs), limit],
    );
    return Number(rows[0]?.n ?? 0);
  }

  /**
   * Each launch's first second (0150, chainwatch launch-open.ts): one row a coin, the first reading kept
   * (on conflict do nothing), so a restart that sees a launch again never overwrites it.
   */
  /*
   * ★ THE FIRST MINUTE'S FACTS TOO (0154), and the first second's alone while 0154 is not applied: a
   * deploy that lands before the migration keeps writing what 0150 holds instead of losing every row.
   * The buyer lists cross as one space-joined string per row — Postgres cannot unnest a ragged array of
   * arrays — and a wallet address has no space in it.
   */
  async writeOpens(rows: readonly LaunchOpenWrite[]): Promise<void> {
    if (rows.length === 0) return;
    const first = [rows.map((r) => r.address), rows.map((r) => iso(r.launchedAtMs)), rows.map((r) => r.buyers), rows.map((r) => r.buys), rows.map((r) => r.devBuyUsd)];
    if (!this.#before0154) {
      try {
        await this.#db.query(
          `insert into internal.launch_open (address, launched_at, buyers, buys, dev_buy_usd, dev_buy_sol, pool, block_share, first_buyers, dev_sold)
           select a, l, b, n, u, s, p, k, string_to_array(f, ' '), d
             from unnest($1::text[], $2::timestamptz[], $3::int[], $4::int[], $5::float8[], $6::float8[], $7::text[], $8::real[], $9::text[], $10::boolean[])
               as x(a, l, b, n, u, s, p, k, f, d)
           on conflict (address) do update set dev_sold = coalesce(excluded.dev_sold, internal.launch_open.dev_sold)
            where excluded.dev_sold is not null and internal.launch_open.dev_sold is distinct from excluded.dev_sold`,
          [...first, rows.map((r) => r.devBuySol), rows.map((r) => r.pool), rows.map((r) => r.blockShare), rows.map((r) => r.firstBuyers.join(' ')), rows.map((r) => r.devSold)],
        );
        await this.#writeBundles(rows);
        return;
      } catch (e) {
        if (!missingColumn(e)) throw e;
        this.#before0154 = true;
      }
    }
    await this.#db.query(
      `insert into internal.launch_open (address, launched_at, buyers, buys, dev_buy_usd)
       select * from unnest($1::text[], $2::timestamptz[], $3::int[], $4::int[], $5::float8[])
       on conflict (address) do nothing`,
      first,
    );
  }

  /**
   * Each bundled launch's follow (0221, chainwatch bundle-follow.ts), one row a launch. The minute lists are
   * ragged across rows, so the batch crosses as JSON, whose arrays Postgres reads into the typed columns. A
   * launch seen again after a restart keeps its first row (on conflict do nothing).
   */
  async writeBundleFollows(rows: readonly BundleFollowWrite[]): Promise<void> {
    if (rows.length === 0) return;
    await this.#db.query(
      `insert into internal.launch_bundle_follow (address, launched_at, wallets, bundle_tokens, window_ms, minutes, sold_tokens, sold_sol, bought_tokens, sells, sellers)
       select address, to_timestamp(launched_ms / 1000.0), wallets, bundle_tokens, window_ms, minutes, sold_tokens, sold_sol, bought_tokens, sells, sellers
         from jsonb_to_recordset($1::jsonb) as x(address text, launched_ms double precision, wallets int, bundle_tokens float8, window_ms int, minutes int[], sold_tokens float8[], sold_sol float8[], bought_tokens float8[], sells int[], sellers int[])
       on conflict (address) do nothing`,
      [JSON.stringify(rows.map((r) => ({ address: r.address, launched_ms: r.launchedAtMs, wallets: r.wallets, bundle_tokens: r.bundleTokens, window_ms: r.windowMs, minutes: r.minutes, sold_tokens: r.soldTokens, sold_sol: r.soldSol, bought_tokens: r.boughtTokens, sells: r.sells, sellers: r.sellers })))],
    );
  }

  /**
   * Deletes the first-minute rows of launches before `beforeMs`, and of graduates (0154) only before
   * `graduatesBeforeMs`, so the smart wallet list can look back over its whole window; how many went.
   */
  async pruneOpens(beforeMs: number, graduatesBeforeMs: number = beforeMs): Promise<number> {
    if (!this.#before0154) {
      try {
        const rows = await this.#db.query<{ n: string }>(
          `with gone as (
             delete from internal.launch_open
              where launched_at < $1 and (graduated_seen_at is null or launched_at < $2)
             returning 1)
           select count(*)::text as n from gone`,
          [iso(beforeMs), iso(Math.min(beforeMs, graduatesBeforeMs))],
        );
        return Number(rows[0]?.n ?? 0);
      } catch (e) {
        if (!missingColumn(e)) throw e;
        this.#before0154 = true;
      }
    }
    const rows = await this.#db.query<{ n: string }>(
      `with gone as (delete from internal.launch_open where launched_at < $1 returning 1) select count(*)::text as n from gone`,
      [iso(beforeMs)],
    );
    return Number(rows[0]?.n ?? 0);
  }
}
