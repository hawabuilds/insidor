/**
 * What the key-people step reads (services/runner work/key-people.ts, Policy.feed.keyPeople): the
 * names the judge gave most in the last hour, each post's newest answers, the coin-and-post answers
 * already stored for a pair, and which coins are marked scams.
 *
 * Its own repo because these reads serve one step and are each a few rows; spread across the item,
 * judgement and coin-check repos they would grow those classes for one caller. It writes nothing:
 * the judge's answers and the coin-and-post answers are filed by their own repos.
 *
 * What breaks if changed carelessly: the hot names are compacted (letters and digits only, upper case)
 * so "Jensen" and "JENSEN!" are one name, as core's name matching compares them. Counted by distinct
 * post, so one post judged twice is not two posts saying the name.
 */

import type { Db } from '../client.ts';

/** A post's newest answer to the post question, and the kind label when a kind answer is newer. */
export interface KeyPostAnswer {
  readonly itemId: string;
  readonly coinable: boolean;
  readonly confidence: number;
  readonly lookedAt: 'text' | 'picture' | 'videoFrame';
  readonly proposedName: string | null;
  readonly alternateNames: readonly string[];
  readonly kindLabel: string | null;
}

export class PgKeyPeopleRepo {
  readonly #db: Db;

  constructor(db: Db) {
    this.#db = db;
  }

  /** The names the judge passed most since `sinceMs`, each on at least `minPosts` posts, most first. */
  async hotNames(sinceMs: number, minPosts: number, max: number): Promise<readonly { readonly name: string; readonly posts: number }[]> {
    if (max <= 0) return [];
    const rows = await this.#db.query<{ name: string; posts: number }>(
      `select upper(regexp_replace(proposed_name, '[^[:alnum:]]', '', 'g')) as name, count(distinct item_id)::int as posts
         from internal.post_judgement
        where judged_at >= $1 and coinable and prompt_id not like 'post-kind%' and proposed_name is not null
        group by 1
       having count(distinct item_id) >= $2 and upper(regexp_replace(proposed_name, '[^[:alnum:]]', '', 'g')) <> ''
        order by 2 desc, 1
        limit $3`,
      [new Date(sinceMs).toISOString(), minPosts, max],
    );
    return rows.map((r) => ({ name: r.name, posts: Number(r.posts) }));
  }

  /** Each post's newest post-question answer; a post never answered is absent. */
  async answers(itemIds: readonly string[]): Promise<ReadonlyMap<string, KeyPostAnswer>> {
    if (itemIds.length === 0) return new Map();
    const rows = await this.#db.query<{ item_id: string; coinable: boolean; confidence: number | string; looked_at: KeyPostAnswer['lookedAt']; proposed_name: string | null; alternate_names: string[] | null; kind_label: string | null }>(
      `select j.item_id, j.coinable, j.confidence, j.looked_at, j.proposed_name, j.alternate_names,
              (select k.proposed_name from internal.post_judgement k
                where k.item_id = j.item_id and k.prompt_id like 'post-kind%' and k.judged_at >= j.judged_at
                order by k.judged_at desc, k.id desc limit 1) as kind_label
         from (select distinct on (item_id) item_id, coinable, confidence, looked_at, proposed_name, alternate_names, judged_at
                 from internal.post_judgement
                where item_id = any($1::text[]) and prompt_id not like 'post-kind%'
                order by item_id, judged_at desc, id desc) j`,
      [[...itemIds]],
    );
    return new Map(rows.map((r) => [r.item_id, {
      itemId: r.item_id,
      coinable: r.coinable,
      confidence: Number(r.confidence),
      lookedAt: r.looked_at,
      proposedName: r.proposed_name,
      alternateNames: r.alternate_names ?? [],
      kindLabel: r.kind_label,
    }] as const));
  }

  /** The newest stored coin-and-post answer of each pair asked, by `item|address`; null is "nothing learned". */
  async coinAnswers(itemId: string, addresses: readonly string[]): Promise<ReadonlyMap<string, 'yes' | 'no' | 'unsure' | null>> {
    if (addresses.length === 0) return new Map();
    const rows = await this.#db.query<{ address: string; answer: 'yes' | 'no' | 'unsure' | null }>(
      `select distinct on (address) address, answer from internal.coin_post_check
        where item_id = $1 and address = any($2::text[]) and prompt_id not like 'coin-post-words@%' order by address, checked_at desc`,
      [itemId, [...addresses]],
    );
    return new Map(rows.map((r) => [r.address, r.answer] as const));
  }

  /** Of these coins, the ones marked scams (public.scam_coin, 0178): never announced. */
  async scams(addresses: readonly string[]): Promise<ReadonlySet<string>> {
    if (addresses.length === 0) return new Set();
    const rows = await this.#db.query<{ address: string }>('select address from public.scam_coin where address = any($1::text[])', [[...addresses]]);
    return new Set(rows.map((r) => r.address));
  }
}
