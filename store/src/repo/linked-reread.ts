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

/**
 * ★ THE NEWS PUSH'S POSTS, READ AGAIN UNTIL THEY REACH ITS BAR (policy.v325; the owner, 2026-12-14, of $Poppy: "fix the
 * Poppy views being stored as 0"). A post picked for a coin over a day old is what the older coin's news push
 * (services/notify news-push.ts) pushes once it has `minReach` views — but a post found in its first minute was read
 * once at 0, and unless it was on For You nothing read it again: $Poppy's post (10 Dec 13:19, found 52 s later) still
 * reads 0. So such a post is due while its pick is inside the push's window, its newest reading (the stored count or
 * TRACK's latest observation, whichever is newer) is older than `readBefore`, its best count is under `minReach`, the
 * judge called it coinable, and the coin-and-post question has not said anything but "yes". Past the bar it is never
 * read again here: the push has what it needs.
 */
export const NEWS_DUE_SQL = `
with p as (
  select k.item_id, k.decided_at
    from internal.post_coin_pick k
    join public.asset a on a.chain = 'solana' and a.address = k.address
    join public.item i on i.item_id = k.item_id
   where k.outcome = 'picked' and k.address is not null
     and k.updated_at > $1 and k.decided_at > $1
     and extract(epoch from k.decided_at - coalesce(a.minted_at, a.first_seen_at)) * 1000 >= $2
     and i.posted_at > $3
     and (select pj.coinable from internal.post_judgement pj
           where pj.item_id = k.item_id and pj.prompt_id not like 'post-kind%'
           order by pj.judged_at desc, pj.id desc limit 1) is true
     and not exists (select 1 from internal.coin_post_check ck where ck.item_id = k.item_id and ck.address = k.address and ck.answer is distinct from 'yes')
     and not exists (select 1 from internal.one_coin_candidate oc where oc.address = k.address and oc.evidence ? 'owner')
), r as (
  select p.item_id, p.decided_at, i.source, i.source_item_id,
         greatest(coalesce((i.counters #>> '{reach,value}')::float8, 0), coalesce(o.value::float8, 0)) as best,
         greatest(coalesce((i.counters #>> '{reach,observedAt}')::float8, 0), coalesce(extract(epoch from o.captured_at) * 1000, 0)) as read_ms
    from p
    join public.item i on i.item_id = p.item_id
    left join lateral (select ob.value, ob.captured_at from public.observation ob
                        where ob.item_id = p.item_id and ob.kind = 'reach' order by ob.captured_at desc limit 1) o on true
)
select item_id, source, source_item_id from r where best < $5 and read_ms < $4 order by decided_at desc limit $6`;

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

  /** Up to `limit` posts the older coin's news push is waiting on for views (NEWS_DUE_SQL); all times in milliseconds. */
  async newsDue(pickedSince: number, olderThanMs: number, postedAfter: number, readBefore: number, minReach: number, limit: number): Promise<readonly LinkedRereadDue[]> {
    const rows = await this.#db.query<{ item_id: string; source: string; source_item_id: string }>(NEWS_DUE_SQL, [
      new Date(pickedSince),
      olderThanMs,
      new Date(postedAfter),
      readBefore,
      minReach,
      limit,
    ]);
    return rows.map((r) => ({ itemId: r.item_id, source: r.source, sourceItemId: r.source_item_id }));
  }
}
