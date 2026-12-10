/**
 * What the maker step reads (services/runner work/maker-coin.ts, Policy.feed.makerCoin): the posts just
 * found that may carry a launchpad address, an author's earlier posts that coins linked, the words
 * of the author's recent posts that may carry one, and the makers whose posts are being coined now
 * (the maker watch's list).
 *
 * Its own repo because the three reads serve one step and are each a handful of rows; folded into the
 * item repo they would grow that class for one caller. Its one write is the post a push was sent for
 * (internal.maker_coin_post, 0218), so the token page can show it; the push itself goes through the
 * owner-alert queue like the key people's.
 *
 * ★ "pump" IN THE WORDS IS ONLY A SIEVE. A launchpad address ends in it, so a post without it cannot
 * carry one; the address itself is found and checked in the step, and proven by the market search.
 * Every read is bounded by an index the table already has (first seen; author and first seen), so a
 * busy minute of crypto posts costs a few hundred rows, never a scan of the item table.
 *
 * What breaks if changed carelessly: reading reposts (`rebroadcast_of`) here would credit a maker with
 * an address someone else posted; dropping the `origin = 'observed'` filter would read made-up posts.
 */

import type { Db } from '../client.ts';

/** A post just found whose words may carry an address. */
export interface AddressPost {
  readonly itemId: string;
  readonly authorKey: string;
  readonly handle: string | null;
  readonly picture: string | null;
  readonly postedAt: number | null;
  readonly firstSeenAt: number;
  readonly text: string;
  readonly media: unknown;
}

/** One of an author's posts that coins linked (internal.coin_post_link), and those coins. */
export interface MakerCoinedPost {
  readonly itemId: string;
  readonly postedAt: number | null;
  /** Views as last read; null when never read. */
  readonly reach: number | null;
  readonly addresses: readonly string[];
  /** The linking coins' names and tickers, as stored (may be empty while the coins are unread). */
  readonly names: readonly string[];
}

const ms = (v: Date | string | null): number | null => (v === null ? null : new Date(v).getTime());

export class PgMakerCoinRepo {
  readonly #db: Db;

  constructor(db: Db) {
    this.#db = db;
  }

  /** Original posts first seen in [`sinceMs`, `untilMs`] whose words contain "pump", oldest first, at most `limit`. */
  async addressPosts(sinceMs: number, untilMs: number, limit: number): Promise<readonly AddressPost[]> {
    const rows = await this.#db.query<{ item_id: string; author_key: string; handle: string | null; picture_url: string | null; posted_at: Date | null; first_seen_at: Date; body: string; media: unknown }>(
      `select i.item_id, i.author_key, a.handle, a.picture_url, i.posted_at, i.first_seen_at, i.body, i.media
         from public.item i
         left join public.author a on a.author_key = i.author_key
        where i.first_seen_at >= $1 and i.first_seen_at <= $2 and i.origin = 'observed' and i.rebroadcast_of is null and i.body like '%pump%'
        order by i.first_seen_at
        limit $3`,
      [new Date(sinceMs).toISOString(), new Date(untilMs).toISOString(), limit],
    );
    return rows.map((r) => ({
      itemId: r.item_id,
      authorKey: r.author_key,
      handle: r.handle,
      picture: r.picture_url,
      postedAt: ms(r.posted_at),
      firstSeenAt: ms(r.first_seen_at) ?? 0,
      text: r.body,
      media: r.media,
    }));
  }

  /** The author's posts first seen since `sinceMs` that a coin's metadata named, with those coins. */
  async coinedPosts(authorKey: string, sinceMs: number): Promise<readonly MakerCoinedPost[]> {
    const rows = await this.#db.query<{ item_id: string; posted_at: Date | null; reach: string | null; addresses: string[]; names: string[] | null }>(
      `select p.item_id, p.posted_at, (p.counters -> 'reach' ->> 'value') as reach,
              array_agg(distinct l.address) as addresses,
              array_remove(array_agg(distinct s.symbol) || array_agg(distinct s.name), null) as names
         from (select item_id, source, source_item_id, posted_at, counters from public.item
                where author_key = $1 and first_seen_at >= $2
                order by first_seen_at desc limit 2000) p
         join internal.coin_post_link l on l.source = p.source and l.source_item_id = p.source_item_id
         left join public.asset s on s.asset_key = l.asset_key
        group by p.item_id, p.posted_at, p.counters`,
      [authorKey, new Date(sinceMs).toISOString()],
    );
    return rows.map((r) => ({
      itemId: r.item_id,
      postedAt: ms(r.posted_at),
      reach: r.reach === null || r.reach === '' ? null : Number(r.reach),
      addresses: r.addresses,
      names: r.names ?? [],
    }));
  }

  /** The words of the author's original posts first seen since `sinceMs` that contain "pump", at most `limit`. */
  async authorTexts(authorKey: string, sinceMs: number, limit: number): Promise<readonly string[]> {
    const rows = await this.#db.query<{ body: string }>(
      `select body from public.item
        where author_key = $1 and first_seen_at >= $2 and origin = 'observed' and rebroadcast_of is null and body like '%pump%'
        order by first_seen_at desc limit $3`,
      [authorKey, new Date(sinceMs).toISOString(), limit],
    );
    return rows.map((r) => r.body);
  }

  /**
   * The handles of the authors of an original post read at `minReach` views or more that `minCoins`
   * coins or more linked since `sinceMs`, most coins first, at most `max` — the makers the maker watch
   * asks by name (Policy.feed.makerCoin.watch). Bounded by coin_post_link's found_at index: a day's
   * links, about 1.4 s on 10 Dec, read every ten minutes.
   */
  async hotMakers(sinceMs: number, minReach: number, minCoins: number, max: number): Promise<readonly string[]> {
    const rows = await this.#db.query<{ handle: string }>(
      `select a.handle
         from internal.coin_post_link l
         join public.item i on i.source = l.source and i.source_item_id = l.source_item_id
         join public.author a on a.author_key = i.author_key
        where l.found_at >= $1 and i.origin = 'observed' and i.rebroadcast_of is null and a.handle is not null
          and (i.counters -> 'reach' ->> 'value')::numeric >= $2
        group by a.handle
       having count(distinct l.asset_key) >= $3
        order by count(distinct l.asset_key) desc, a.handle
        limit $4`,
      [new Date(sinceMs).toISOString(), minReach, minCoins, max],
    );
    return rows.map((r) => r.handle);
  }

  /** Keep `itemId` as the coin's maker post. The first push wins: a coin already holding one keeps it. */
  async recordPost(address: string, itemId: string, atMs: number): Promise<void> {
    await this.#db.query(
      `insert into internal.maker_coin_post (asset_key, address, item_id, pushed_at) values ($1, $2, $3, $4)
       on conflict (asset_key) do nothing`,
      [`solana:${address}`, address, itemId, new Date(atMs).toISOString()],
    );
  }
}
