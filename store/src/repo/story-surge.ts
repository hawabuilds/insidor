/**
 * THE STORY SURGE'S READS (services/runner work/story-surge.ts, core match/story-surge.ts): the
 * minutes of our own candles (0144) with a burst of buying, the posts tied to those coins and the names
 * the judge gave them, each coin's hourly closes for its baseline, and the newest close of every coin
 * of a story. Read-only, and nothing here decides.
 *
 * Its own file, apart from candle-caps.ts and one-coin.ts, because those serve the pick over a post's
 * own coins, and this reads across every charted coin by its buying first, then asks which story a
 * coin belongs to. The burst read is the narrow one that runs every pass: the minute rows since a
 * moment, by the bucket index (coin_candle_1m_bucket_idx), filtered to the buys bar — on 12-19 Nov
 * about 60 such minutes in a three-minute window at the busiest.
 *
 * ★ A LAUNCHPAD COIN ONLY, AS candle-caps.ts. A candle's price times 1e9 is a cap only for a coin
 * with the launchpad's supply; an off-curve coin read this way came out at $3 billion in the replay
 * (HOGE). Every read here keeps `LAUNCHPAD_VENUE` coins alone.
 *
 * What breaks if changed carelessly: the close, not the high, as the cap. A one-minute high is a wick a
 * single buy prints; the rule compares closes with closes.
 */

import type { Db } from '../client.ts';
import { LAUNCHPAD_VENUE } from './one-coin.ts';

/** A launchpad coin's supply: 1e9 coins (candle-caps.ts, services/read trade-card.ts). */
const LAUNCHPAD_SUPPLY = 1e9;

/** One minute of a coin's buying, with the coin's own facts. */
export interface BurstMinute {
  readonly address: string;
  readonly bucketMs: number;
  readonly buys: number;
  readonly capUsd: number;
  readonly launchedAtMs: number | null;
  readonly symbol: string | null;
  readonly name: string | null;
}

/** A post tied to a coin, and the name the judge gave it (null when it gave none). */
export interface StoryTie {
  readonly address: string;
  readonly itemId: string;
  readonly name: string | null;
}

/** A coin's newest close since a moment. */
export interface CoinClose {
  readonly address: string;
  readonly symbol: string | null;
  readonly name: string | null;
  readonly capUsd: number;
  readonly atMs: number;
}

export class PgStorySurgeRepo {
  readonly #db: Db;

  constructor(db: Db) {
    this.#db = db;
  }

  /** The minutes since `sinceMs` with `minBuys` buys or more closing at `minCapUsd` or more, launchpad coins only. */
  async bursts(sinceMs: number, minBuys: number, minCapUsd: number): Promise<readonly BurstMinute[]> {
    const rows = await this.#db.query<{ address: string; at: number | string; buys: number; c: number | string; minted: number | string | null; symbol: string | null; name: string | null }>(
      `select cc.address, extract(epoch from k.bucket)::float8 * 1000 as at, k.buys, k.c,
              extract(epoch from a.minted_at)::float8 * 1000 as minted, a.symbol, a.name
         from internal.coin_candle_1m k
         join internal.chart_coin cc on cc.id = k.coin_id
         join public.asset a on a.chain = 'solana' and a.address = cc.address and a.venue_id = $4
        where k.bucket >= $1 and k.buys >= $2 and k.c * ${LAUNCHPAD_SUPPLY} >= $3`,
      [new Date(sinceMs).toISOString(), minBuys, minCapUsd, LAUNCHPAD_VENUE],
    );
    return rows.map((r) => ({ address: r.address, bucketMs: Number(r.at), buys: Number(r.buys), capUsd: Number(r.c) * LAUNCHPAD_SUPPLY, launchedAtMs: r.minted === null ? null : Number(r.minted), symbol: r.symbol, name: r.name }));
  }

  /**
   * The posts tied to these coins since `sinceMs`, each with the judge's newest name for it. ★ EVERY TIE, NOT ONLY
   * THE MATCHER'S (policy.v308, the owner, 2026-12-10, $LAURA): a coin's own link to a post, a pick and a push count
   * as the matcher's candidates do. $LAURA's only tie was its link to Saylor's 6 Nov post — never a candidate — so
   * its 6 Dec run had no story and nobody was told.
   */
  async ties(addresses: readonly string[], sinceMs: number): Promise<readonly StoryTie[]> {
    if (addresses.length === 0) return [];
    const rows = await this.#db.query<{ address: string; item_id: string; name: string | null }>(
      `with t as (
         select oc.address, oc.item_id from internal.one_coin_candidate oc where oc.address = any($1::text[]) and oc.found_at >= $2
         union
         select a.address, i.item_id
           from public.asset a
           join internal.coin_post_link l on l.asset_key = a.asset_key
           join public.item i on i.source = l.source and i.source_item_id = l.source_item_id
          where a.chain = 'solana' and a.address = any($1::text[]) and l.found_at >= $2
         union
         select p.address, p.item_id from internal.post_coin_pick p where p.address = any($1::text[]) and p.outcome = 'picked' and p.decided_at >= $2
         union
         select x.address, x.item_id from public.coin_call_alert x where x.address = any($1::text[]) and x.item_id is not null and x.notified_at >= $2
       )
       select t.address, t.item_id,
              (select j.proposed_name from internal.post_judgement j where j.item_id = t.item_id and j.proposed_name is not null order by j.judged_at desc limit 1) as name
         from t`,
      [[...new Set(addresses)], new Date(sinceMs).toISOString()],
    );
    return rows.map((r) => ({ address: r.address, itemId: r.item_id, name: r.name }));
  }

  /** The coins tied since `sinceMs` to any of these posts: a story's other coins. */
  async coinsOfPosts(itemIds: readonly string[], sinceMs: number): Promise<readonly StoryTie[]> {
    if (itemIds.length === 0) return [];
    const rows = await this.#db.query<{ address: string; item_id: string }>(
      `select address, item_id from internal.one_coin_candidate where item_id = any($1::text[]) and found_at >= $2`,
      [[...new Set(itemIds)], new Date(sinceMs).toISOString()],
    );
    return rows.map((r) => ({ address: r.address, itemId: r.item_id, name: null }));
  }

  /** Each coin's hourly closes since `sinceMs`, as caps. */
  async hours(addresses: readonly string[], sinceMs: number): Promise<ReadonlyMap<string, readonly { bucketMs: number; capUsd: number }[]>> {
    if (addresses.length === 0) return new Map();
    const rows = await this.#db.query<{ address: string; at: number | string; c: number | string }>(
      `select cc.address, extract(epoch from k.bucket)::float8 * 1000 as at, k.c
         from internal.chart_coin cc join internal.coin_candle_1h k on k.coin_id = cc.id
        where cc.address = any($1::text[]) and k.bucket >= $2`,
      [[...new Set(addresses)], new Date(sinceMs).toISOString()],
    );
    const out = new Map<string, { bucketMs: number; capUsd: number }[]>();
    for (const r of rows) out.set(r.address, [...(out.get(r.address) ?? []), { bucketMs: Number(r.at), capUsd: Number(r.c) * LAUNCHPAD_SUPPLY }]);
    return out;
  }

  /** The newest close since `sinceMs` of each of these coins we chart, launchpad coins only. A coin with none is absent. */
  async closes(addresses: readonly string[], sinceMs: number): Promise<readonly CoinClose[]> {
    if (addresses.length === 0) return [];
    const rows = await this.#db.query<{ address: string; symbol: string | null; name: string | null; c: number | string; at: number | string }>(
      `select cc.address, a.symbol, a.name, last.c, extract(epoch from last.bucket)::float8 * 1000 as at
         from internal.chart_coin cc
         join public.asset a on a.chain = 'solana' and a.address = cc.address and a.venue_id = $3
         cross join lateral (select k.c, k.bucket from internal.coin_candle_1m k where k.coin_id = cc.id and k.bucket >= $2 order by k.bucket desc limit 1) last
        where cc.address = any($1::text[])`,
      [[...new Set(addresses)], new Date(sinceMs).toISOString(), LAUNCHPAD_VENUE],
    );
    return rows.map((r) => ({ address: r.address, symbol: r.symbol, name: r.name, capUsd: Number(r.c) * LAUNCHPAD_SUPPLY, atMs: Number(r.at) }));
  }
}
