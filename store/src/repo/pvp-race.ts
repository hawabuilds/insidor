/**
 * THE PVP RACE'S READS AND ITS RECORD (0223; services/runner work/pvp-race.ts, core match/pvp-race.ts): the posts
 * pushed lately and the coin each was first pushed with, the coins' minutes as caps, and the moments written.
 *
 * ★ THE PUSHES FROM THE ALERTS THEMSELVES, BY TIME. public.coin_call_alert (0172) is the same fact but a DISTINCT ON
 * over every alert ever sent — seconds a read (0219's note) — and this is read every half minute. people.alert's
 * own time index (0211's `alert_at_idx`) reads only the rows since a moment, and the runner asks only for the rows
 * since its last read: one person's row per push is enough to know the post and the coin, so the earliest row per
 * post wins and the rest are ignored.
 *
 *   pushes   each post's first coin push since `sinceMs` (people.alert `coin_launched`, delivered to a phone, the
 *            post in its facts as `item`; never a PvP alert itself)
 *   minutes  a coin's minute closes and buys since a moment, as caps — launchpad coins only, as the candidates are
 *   recorded the (post, coin, kind) moments already written among these posts
 *   record   a moment, once
 *
 * What breaks if changed carelessly: `record` is insert-or-nothing. A second write of the same post, coin and kind
 * must not move `at`: notify tells each row once while it is fresh, and a row whose moment moved would read as new.
 */

import type { Db } from '../client.ts';

/** A launchpad coin's supply: 1e9 coins (story-surge.ts, candle-caps.ts, comeback.ts). */
const LAUNCHPAD_SUPPLY = 1e9;

/** A post's first coin push. */
export interface PushedPost {
  readonly itemId: string;
  readonly address: string;
  readonly pushedAtMs: number;
}

/** One minute of a coin, as a cap. */
export interface RaceCandle {
  readonly bucketMs: number;
  readonly buys: number;
  readonly capUsd: number;
}

/** A moment of a post's race, as written. */
export interface PvpRaceRecord {
  readonly itemId: string;
  readonly address: string;
  readonly kind: 'heads_up' | 'passed';
  readonly against: string;
  readonly atMs: number;
  readonly capUsd: number;
  readonly againstCapUsd: number;
  readonly buys: number;
}

const iso = (ms: number): string => new Date(ms).toISOString();

export class PgPvpRaceRepo {
  readonly #db: Db;

  constructor(db: Db) {
    this.#db = db;
  }

  /** Each post's earliest coin push since `sinceMs` (the header). */
  async pushes(sinceMs: number): Promise<readonly PushedPost[]> {
    const rows = await this.#db.query<{ item: string; address: string; at: number | string }>(
      `select distinct on (facts ->> 'item') facts ->> 'item' as item, facts ->> 'address' as address, extract(epoch from at)::float8 * 1000 as at
         from people.alert
        where at >= $1 and kind = 'coin_launched' and delivery = 'push'
          and nullif(facts ->> 'item', '') is not null and nullif(facts ->> 'address', '') is not null
          and coalesce(facts ->> 'pvpSwitch', '') <> 'true' and coalesce(facts ->> 'pvpHeadsUp', '') <> 'true'
        order by facts ->> 'item', at`,
      [iso(sinceMs)],
    );
    return rows.map((r) => ({ itemId: r.item, address: r.address, pushedAtMs: Number(r.at) }));
  }

  /** Each coin's minutes since `sinceMs`, as caps. */
  async minutes(addresses: readonly string[], sinceMs: number): Promise<ReadonlyMap<string, readonly RaceCandle[]>> {
    if (addresses.length === 0) return new Map();
    const rows = await this.#db.query<{ address: string; at: number | string; buys: number; c: number | string }>(
      `select cc.address, extract(epoch from k.bucket)::float8 * 1000 as at, k.buys, k.c
         from internal.chart_coin cc
         join internal.coin_candle_1m k on k.coin_id = cc.id
        where cc.address = any($1::text[]) and k.bucket >= $2`,
      [[...new Set(addresses)], iso(sinceMs)],
    );
    const out = new Map<string, RaceCandle[]>();
    for (const r of rows) out.set(r.address, [...(out.get(r.address) ?? []), { bucketMs: Number(r.at), buys: Number(r.buys), capUsd: Number(r.c) * LAUNCHPAD_SUPPLY }]);
    return out;
  }

  /** The `<item>|<coin>|<kind>` moments already written among these posts. */
  async recorded(itemIds: readonly string[]): Promise<ReadonlySet<string>> {
    if (itemIds.length === 0) return new Set();
    const rows = await this.#db.query<{ item_id: string; address: string; kind: string }>(
      `select item_id, address, kind from internal.pvp_race where item_id = any($1::text[])`,
      [[...new Set(itemIds)]],
    );
    return new Set(rows.map((r) => `${r.item_id}|${r.address}|${r.kind}`));
  }

  /** Write a moment once; a second write of the same post, coin and kind changes nothing (the header). */
  async record(r: PvpRaceRecord): Promise<boolean> {
    const rows = await this.#db.query<{ item_id: string }>(
      `insert into internal.pvp_race (item_id, address, kind, against, at, cap_usd, against_cap_usd, buys)
       values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict (item_id, address, kind) do nothing returning item_id`,
      [r.itemId, r.address, r.kind, r.against, iso(r.atMs), r.capUsd, r.againstCapUsd, r.buys],
    );
    return rows.length > 0;
  }
}
