/**
 * THE COMEBACK'S READS AND ITS RECORD (0222; services/runner work/comeback.ts, core match/comeback.ts): the
 * older coins bought in the last hours, the authors of the posts those coins are tied to, those authors' new
 * posts, each coin's minutes around a new post, and the row written when a coin woke.
 *
 * ★ FROM THE COIN, NOT FROM THE POST. The natural question — "this author just posted; which of their older
 * coins woke?" — reads every new post's author's whole history of tied coins, and the accounts that coins link
 * most are launchers with thousands of tied posts: the first replay of 3-10 Dec read 106,000 ties for the first
 * 500 authors and was stopped. Asked the other way — which older coins had a busy minute lately (the candle
 * bucket index, a few hundred coins), whose tied posts' authors posted again — every read is narrow, and only a
 * coin that actually traded is ever looked at.
 *
 *   busy     launchpad coins launched over a day ago with a minute since `sinceMs` of `minBuys` buys at
 *            `minCapUsd` or more (the rule's own floor, so nothing it could never take is read)
 *   pairs    for those coins: each post tied to it (its own link through the asset key, a pick, a push), and
 *            each newer post by the same author first seen since `postsSinceMs` and at least `earlierThanMs`
 *            after it — not a re-share, not adult
 *   minutes  a coin's minute closes and buys since a moment, as caps
 *
 * ★ A LAUNCHPAD COIN ONLY, as story-surge.ts: a candle's price times 1e9 is a cap only for the launchpad's supply.
 *
 * What breaks if changed carelessly: `record` is insert-or-nothing. A second write for the same post and coin
 * must not move `woke_at`: notify pushes each row once, and a row whose moment moved would read as news again.
 */

import type { Db } from '../client.ts';
import { LAUNCHPAD_VENUE } from './one-coin.ts';

/** A launchpad coin's supply: 1e9 coins (story-surge.ts, candle-caps.ts). */
const LAUNCHPAD_SUPPLY = 1e9;

/** A new post by an author with an older post the coin is tied to. */
export interface ComebackPair {
  readonly itemId: string;
  readonly postedMs: number;
  readonly address: string;
  readonly earlierItemId: string;
}

/** One minute of a coin, as a cap. */
export interface ComebackCandle {
  readonly bucketMs: number;
  readonly buys: number;
  readonly capUsd: number;
}

/** The row written when a coin woke. */
export interface ComebackRecord {
  readonly itemId: string;
  readonly address: string;
  readonly earlierItemId: string;
  readonly wokeAtMs: number;
  readonly capUsd: number;
  readonly baselineUsd: number | null;
  readonly buys: number;
}

const iso = (ms: number): string => new Date(ms).toISOString();

export class PgComebackRepo {
  readonly #db: Db;

  constructor(db: Db) {
    this.#db = db;
  }

  /** Launchpad coins over a day old with a minute since `sinceMs` of `minBuys` buys closing at `minCapUsd` or more. */
  async busy(sinceMs: number, minBuys: number, minCapUsd: number, olderThanMs: number): Promise<readonly string[]> {
    const rows = await this.#db.query<{ address: string }>(
      `select distinct cc.address
         from internal.coin_candle_1m k
         join internal.chart_coin cc on cc.id = k.coin_id
         join public.asset a on a.chain = 'solana' and a.address = cc.address and a.venue_id = $4
        where k.bucket >= $1 and k.buys >= $2 and k.c * ${LAUNCHPAD_SUPPLY} >= $3 and a.minted_at < k.bucket - make_interval(secs => $5::float8 / 1000)`,
      [iso(sinceMs), minBuys, minCapUsd, LAUNCHPAD_VENUE, olderThanMs],
    );
    return rows.map((r) => r.address);
  }

  /** For these coins, each new post since `postsSinceMs` by an author of an older post tied to the coin (the header). */
  async pairs(addresses: readonly string[], postsSinceMs: number, earlierThanMs: number): Promise<readonly ComebackPair[]> {
    if (addresses.length === 0) return [];
    const rows = await this.#db.query<{ item_id: string; posted: number | string; address: string; earlier: string }>(
      `with tied as materialized (
         select a.address, i.item_id, i.author_key, i.first_seen_at
           from public.asset a
           join internal.coin_post_link l on l.asset_key = a.asset_key
           join public.item i on i.source = l.source and i.source_item_id = l.source_item_id
          where a.chain = 'solana' and a.address = any($1::text[]) and i.author_key is not null
         union
         select p.address, i.item_id, i.author_key, i.first_seen_at
           from internal.post_coin_pick p join public.item i on i.item_id = p.item_id
          where p.address = any($1::text[]) and p.outcome = 'picked' and i.author_key is not null
         union
         select c.address, i.item_id, i.author_key, i.first_seen_at
           from public.coin_call_alert c join public.item i on i.item_id = c.item_id
          where c.address = any($1::text[]) and i.author_key is not null
       ), authors as materialized (
         select distinct author_key from tied
       ), fresh as materialized (
         select n.item_id, n.author_key, n.first_seen_at
           from authors au
           join public.item n on n.author_key = au.author_key and n.first_seen_at >= $2
          where n.origin = 'observed' and n.rebroadcast_of is null
            and not exists (select 1 from internal.adult_post x where x.item_id = n.item_id)
       )
       select distinct on (f.item_id, t.address) f.item_id, extract(epoch from f.first_seen_at)::float8 * 1000 as posted, t.address, t.item_id as earlier
         from fresh f join tied t on t.author_key = f.author_key and t.first_seen_at <= f.first_seen_at - make_interval(secs => $3::float8 / 1000)
        order by f.item_id, t.address, t.first_seen_at`,
      [[...new Set(addresses)], iso(postsSinceMs), earlierThanMs],
    );
    return rows.map((r) => ({ itemId: r.item_id, postedMs: Number(r.posted), address: r.address, earlierItemId: r.earlier }));
  }

  /** Each coin's minutes since `sinceMs`, as caps, launchpad coins only. */
  async minutes(addresses: readonly string[], sinceMs: number): Promise<ReadonlyMap<string, readonly ComebackCandle[]>> {
    if (addresses.length === 0) return new Map();
    const rows = await this.#db.query<{ address: string; at: number | string; buys: number; c: number | string }>(
      `select cc.address, extract(epoch from k.bucket)::float8 * 1000 as at, k.buys, k.c
         from internal.chart_coin cc
         join internal.coin_candle_1m k on k.coin_id = cc.id
        where cc.address = any($1::text[]) and k.bucket >= $2`,
      [[...new Set(addresses)], iso(sinceMs)],
    );
    const out = new Map<string, ComebackCandle[]>();
    for (const r of rows) out.set(r.address, [...(out.get(r.address) ?? []), { bucketMs: Number(r.at), buys: Number(r.buys), capUsd: Number(r.c) * LAUNCHPAD_SUPPLY }]);
    return out;
  }

  /** The (post, coin) pairs already recorded among these posts. */
  async recorded(itemIds: readonly string[]): Promise<ReadonlySet<string>> {
    if (itemIds.length === 0) return new Set();
    const rows = await this.#db.query<{ item_id: string; address: string }>(
      `select item_id, address from internal.comeback_coin where item_id = any($1::text[])`,
      [[...new Set(itemIds)]],
    );
    return new Set(rows.map((r) => `${r.item_id}|${r.address}`));
  }

  /** Write a wake once; a second write of the same post and coin changes nothing (the header). */
  async record(r: ComebackRecord): Promise<boolean> {
    const rows = await this.#db.query<{ item_id: string }>(
      `insert into internal.comeback_coin (item_id, address, earlier_item_id, woke_at, cap_usd, baseline_usd, buys)
       values ($1, $2, $3, $4, $5, $6, $7) on conflict (item_id, address) do nothing returning item_id`,
      [r.itemId, r.address, r.earlierItemId, iso(r.wokeAtMs), r.capUsd, r.baselineUsd, r.buys],
    );
    return rows.length > 0;
  }
}
