/**
 * A SUBJECT'S OWN ACCOUNT IS ITS COIN'S SOURCE: for a coin the owner named for a subject who has an account of their
 * own, the coin page's Source is that account's most-viewed post naming the subject, not whichever feed card the
 * coin was matched to.
 *
 * The case (the owner, 2026-12-12): $Punch's page showed a stranger's TikTok "RIP PUNCH" as its Source, while the
 * Ichikawa zoo, where Punch lived, had told his death itself on 11 Dec (26.6M views). "For special cases like this
 * the zoo announcing death post should become the new source." The most-viewed post is the one the world read: on
 * 12 Dec that is the death notice, ahead of the illness notices before it and the autopsy notice after it.
 *
 * Its own file because the subjects are the owner's word, kept beside the notify service's push of the same posts
 * (services/notify/src/subject-news.ts SUBJECT_SOURCES) and the runner's matching of the subject's posts
 * (services/runner/src/work/owner-name-coin.ts). The services do not import each other; the three lists hold the
 * same address and must move together.
 *
 * ★ THE ACCOUNT BY ITS KEY, NEVER ITS HANDLE. public.author has no handle index: a handle lookup reads all of it
 *   (5.5 s on 12 Dec). The author key is the platform's own account id, which a rename does not change, and
 *   item_author_idx serves the read.
 * ★ THE WORDS ARE MATCHED ON THE POST'S OWN TEXT. A post of the account not naming the subject (opening hours,
 *   another animal) is not about it, however viewed.
 *
 * What breaks if changed carelessly: the select list is LINKED_POST_SQL's (coin-about.ts), so the row is shaped by
 * the same `linkedPostOf`; a column dropped here is a blank face or a dash on the card.
 */

import { notAdult } from './adult-posts.ts';
import type { Row } from './queries.ts';

export interface SubjectAccount {
  /** The coin, the owner's word. */
  readonly address: string;
  /** The subject's own accounts, as public.item author keys. */
  readonly authorKeys: readonly string[];
  /** A post names the subject when its text matches (the same words as notify's SUBJECT_SOURCES). */
  readonly words: RegExp;
  /** The account's quotes count too: $TWO's maker posted the coin's address as a quote of his own launch post. */
  readonly quotesToo?: boolean;
}

/* The owner, 2026-12-11/12: $Punch (パンチ) NV2RY…, told by @ichikawa_zoo (x:587130728). */
export const SUBJECT_ACCOUNTS: readonly SubjectAccount[] = [
  { address: 'NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump', authorKeys: ['x:587130728'], words: /パンチ(?!力|ライン)|\bpunch\b/i },
  /* The owner, 2026-12-13: $TWO's Source is its maker's own post naming the coin he made for TwoStrangers (9 Dec,
     12:09 UTC), not a card it was matched to. Source only, on purpose: his posts are not pushed as subject news and
     not matched by name (notify's maker watch already covers him), so this one has no twin in the other two lists. The
     words are the address itself: his 09:44 post the same morning named a different coin in the same sentence. */
  { address: '7jHGjfwer6d7eMjvPuHJdxpRxsQk7TDZ7BxVyHEFpump', authorKeys: ['x:2119678334393331712'], words: /7jHGjfwer6d7eMjvPuHJdxpRxsQk7TDZ7BxVyHEFpump/, quotesToo: true },
];

/** The newest posts of an account looked at. The zoo posted ~80 in its first five weeks with us. */
const LOOKED_AT = 300;

/** The account's own posts, newest first, in LINKED_POST_SQL's shape. `$1` the author keys, `$2` whether quotes count. */
export const SUBJECT_POSTS_SQL = `
select i.item_id, i.body, i.media, i.posted_at, i.first_seen_at,
       case when pv.read_at is not null and extract(epoch from pv.read_at) * 1000 > coalesce((i.counters #>> '{reach,observedAt}')::float8, 0)
            then pv.views else (i.counters #>> '{reach,value}')::float8 end as reach,
       case when pv.read_at is not null and extract(epoch from pv.read_at) * 1000 > coalesce((i.counters #>> '{reach,observedAt}')::float8, 0)
            then (extract(epoch from pv.read_at) * 1000)::float8 else (i.counters #>> '{reach,observedAt}')::float8 end as reach_at,
       a.handle,
       to_jsonb(a) ->> 'picture_url' as picture_url, to_jsonb(a) ->> 'picture_copy' as picture_copy
  from public.item i
  left join public.author a on a.author_key = i.author_key
  left join public.post_views pv on pv.item_id = i.item_id
 where i.author_key = any($1::text[])
   and i.item_id like 'x:%'
   and i.rebroadcast_of is null and (i.reproduction_of is null or $2::boolean)
   and ${notAdult('i.item_id')}
 order by i.first_seen_at desc
 limit ${LOOKED_AT}`;

export const subjectAccountOf = (address: string): SubjectAccount | undefined => SUBJECT_ACCOUNTS.find((s) => s.address === address);

/** The most-viewed of the rows naming the subject; a post with no count read is never picked over one with a count. */
export function subjectPostRow(rows: readonly Row[], subject: SubjectAccount): Row | undefined {
  let best: Row | undefined;
  let bestViews = -1;
  for (const r of rows) {
    if (typeof r['body'] !== 'string' || !subject.words.test(r['body'])) continue;
    const v = typeof r['reach'] === 'number' && Number.isFinite(r['reach']) ? r['reach'] : -1;
    if (best === undefined || v > bestViews) {
      best = r;
      bestViews = v;
    }
  }
  return best;
}
