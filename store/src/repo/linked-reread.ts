/**
 * The posts coins link that are due to be read again (Policy.feed.linkedReread, the runner's
 * work/linked-reread.ts): the post a coin's launch links, for coins whose page was opened lately
 * (0193 internal.coin_opened) or that the app first showed lately (0145 internal.coin_shown).
 *
 * Its own repository because the question is the token page's, not TRACK's or the readings loop's:
 * those re-read feed posts and append observations, which the read service cannot see. The token
 * page reads a linked post's count from public.item.counters, so the post must be fetched again
 * whole, and this says which ones.
 *
 * ★ THE SAME POST THE PAGE SHOWS. The post is found exactly as services/read coin-about.ts
 * LINKED_POST_SQL finds it: the X status id in the coin's launch links, and when that post is a
 * quote or a re-share we hold the original of, the original. Reading a different post would spend
 * the read and leave the card's number as it was.
 *
 * What breaks if changed carelessly: the `minGap` test reads the count's own reading time
 * (`counters.reach.observedAt`). A post with no count at all is due at once; without the coalesce
 * it would never be read.
 */

import type { Db } from '../client.ts';

/** A linked post due for a read, with what the lookup needs. */
export interface LinkedRereadDue {
  readonly itemId: string;
  readonly source: string;
  readonly sourceItemId: string;
}

export const LINKED_DUE_SQL = `
with wanted as (
  select 'solana:' || w.address as asset_key, max(w.at) as at
    from (
      select address, opened_at as at from internal.coin_opened where opened_at > $1
      union all
      select address, shown_at from internal.coin_shown where shown_at > $1
    ) w
   group by 1
), l as (
  select w.at, substring(coalesce(c.social_link, '') || ' ' || coalesce(c.website, '') from '/status(?:es)?/([0-9]{15,20})') as sid
    from wanted w
    join public.coin_link c on c.asset_key = w.asset_key
), due as (
  select distinct on (i.item_id) i.item_id, i.source, i.source_item_id, l.at
    from l
    join public.item q on q.item_id = 'x:' || l.sid
    join public.item i on i.item_id = coalesce((select o.item_id from public.item o where o.item_id = coalesce(q.reproduction_of, q.rebroadcast_of)), q.item_id)
   where l.sid is not null
     and i.posted_at > $2
     and coalesce((i.counters #>> '{reach,observedAt}')::float8, 0) < $3
   order by i.item_id, l.at desc
)
select item_id, source, source_item_id from due order by at desc limit $4`;

export class PgLinkedRereadRepo {
  readonly #db: Db;

  constructor(db: Db) {
    this.#db = db;
  }

  /**
   * Up to `limit` linked posts of coins wanted since `wantedSince`, posted after `postedAfter`,
   * whose count was read before `readBefore` (all milliseconds); the most lately wanted first.
   */
  async due(wantedSince: number, postedAfter: number, readBefore: number, limit: number): Promise<readonly LinkedRereadDue[]> {
    const rows = await this.#db.query<{ item_id: string; source: string; source_item_id: string }>(LINKED_DUE_SQL, [
      new Date(wantedSince),
      new Date(postedAfter),
      readBefore,
      limit,
    ]);
    return rows.map((r) => ({ itemId: r.item_id, source: r.source, sourceItemId: r.source_item_id }));
  }
}
