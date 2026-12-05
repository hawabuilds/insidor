/**
 * Image vectors: written once per image, read as "how alike is this post's picture to each
 * candidate story's pictures".
 *
 * Its own repository because it is the one read here that is a vector comparison, and that
 * comparison has one rule worth keeping in one place: only vectors of the SAME space meet.
 *
 * What breaks if changed carelessly: similarity is `1 − cosine distance` on vectors that were
 * normalised when written. Comparing across spaces, or against an unnormalised row, would
 * hand GROUP a number its bars were never set against.
 */

import type { Millis } from '@insidor/contracts';
import type { ItemId, StoryId } from '@insidor/contracts/ids.ts';

import type { Db } from '../client.ts';
import { toTimestamp } from '../rows.ts';

/** The best match between a post's picture and one story's pictures. */
export interface ImageMatch {
  readonly similarity: number;
  readonly space: string;
  /** The post's own image, and the story member's image it matched — the pair a confirm would show. */
  readonly itemUri: string;
  readonly memberUri: string;
}

/** A post whose first image has no vector in this space yet. */
export interface UnembeddedImage {
  readonly itemId: ItemId;
  readonly uri: string;
  /** In a promoted story, or fetched by a story's backfill: GROUP reads its picture. */
  readonly inNarrative: boolean;
  /** The judge's newest answer about the post; null when it has none yet. */
  readonly judgement: {
    readonly coinable: boolean;
    readonly confidence: number;
    readonly lookedAt: 'text' | 'picture' | 'videoFrame';
    readonly proposedName: string | null;
  } | null;
}

const toVectorLiteral = (values: Float32Array): string => `[${Array.from(values).join(',')}]`;

export class PgImageEmbeddingRepo {
  readonly #db: Db;

  constructor(db: Db) {
    this.#db = db;
  }

  /**
   * Observed posts seen since `sinceMs` whose FIRST image has no vector in `space`, newest
   * first, with what decides whether the picture is worth paying for. The first image only: it
   * is the picture a post is shown with, and embedding every image of every post would spend
   * the line on the third photo of a carousel.
   *
   * Only posts that might use a vector come back (the runner's embed-images.ts holds the rest
   * to core's per-post rule):
   *   - a post the judge has answered, unless the answer is a firm "no" — confidence above
   *     `firmNoAbove`, the picture boost's own ceiling, so no picture can ever lift it;
   *   - a member of a promoted, unmerged story, or a post a story's backfill fetched: GROUP
   *     compares a post joining a narrative with these pictures, judged or not.
   * A post not judged yet waits: the scorer runs before this step in every pass, so a post is
   * embedded in the pass that judges it.
   *
   * ★ READ FROM THE FEW POSTS THAT CAN QUALIFY, NOT FROM EVERY POST OF THE WINDOW (2026-12-05). This
   * walked every observed post of the last 48 hours (~54,600) newest first, and for each asked for its
   * judgement and its stories; the story test was planned as one pass over all ~1,040,000 stories, every
   * call. With the window's ~13 qualifying posts it never reached the limit, so each run read all of
   * it: 40 s and ~308,000 pages, one of the largest reads on a database at its disk ceiling while
   * picks waited. Now the qualifying set is built first — the window's judgements (their own
   * judged_at index), the promoted stories that took a member in the window (story_open_idx) and the
   * recent backfill — and only those posts are read: ~73,000 pages, the same rows (compared live on
   * 5 Dec: the same 13 posts, the same flags).
   *
   * Why those cuts lose nothing: a post first seen at or after `sinceMs` is judged after it is seen, so
   * its latest judgement is in the window's; it joins a story after it is seen, so the story's
   * last_member_at is in the window too; and a backfill row is written when the post is fetched (0 of
   * the window's posts had one more than a day before the post was first seen). What breaks if changed
   * carelessly: a window cut on a time that can precede the post's first sighting drops posts silently.
   */
  async unembedded(space: string, sinceMs: Millis, limit: number, firmNoAbove: number): Promise<readonly UnembeddedImage[]> {
    const rows = await this.#db.query<{
      item_id: string;
      uri: string;
      in_narrative: boolean;
      coinable: boolean | null;
      confidence: number | null;
      looked_at: 'text' | 'picture' | 'videoFrame' | null;
      proposed_name: string | null;
    }>(
      `with judged as materialized (
           select distinct on (pj.item_id) pj.item_id, pj.coinable, pj.confidence, pj.looked_at, pj.proposed_name
             from internal.post_judgement pj
            where pj.judged_at >= $2
            order by pj.item_id, pj.judged_at desc, pj.id desc
         ),
         narrative as materialized (
           select m.item_id
             from public.story s
             join public.story_member m on m.story_id = s.story_id
            where s.merged_into is null and s.state = 'promoted' and s.last_member_at >= $2
           union
           select b.item_id from internal.item_backfill b where b.found_at >= $2::timestamptz - interval '1 day'
         ),
         wanted as (
           select j.item_id from judged j where j.coinable is not null and not (j.coinable = false and j.confidence > $4)
           union
           select n.item_id from narrative n
         )
       select i.item_id, first_image.uri, j.coinable, j.confidence, j.looked_at, j.proposed_name,
              exists (select 1 from narrative n where n.item_id = i.item_id) as in_narrative
         from wanted w
         join public.item i on i.item_id = w.item_id
         cross join lateral (
           select m ->> 'uri' as uri
             from jsonb_array_elements(i.media) with ordinality as t(m, n)
            where m ->> 'kind' = 'image' and coalesce(m ->> 'uri', '') <> ''
            order by n
            limit 1
         ) first_image
         left join judged j on j.item_id = i.item_id
        where i.origin = 'observed'
          and i.first_seen_at >= $2
          and not exists (
                select 1 from internal.image_embedding e
                 where e.subject_kind = 'item' and e.subject_id = i.item_id
                   and e.uri = first_image.uri and e.space = $1)
        order by i.first_seen_at desc
        limit $3`,
      [space, toTimestamp(sinceMs), limit, firmNoAbove],
    );
    return rows.map((row) => ({
      itemId: row.item_id as ItemId,
      uri: row.uri,
      inNarrative: row.in_narrative,
      judgement:
        row.coinable === null || row.confidence === null || row.looked_at === null
          ? null
          : { coinable: row.coinable, confidence: Number(row.confidence), lookedAt: row.looked_at, proposedName: row.proposed_name },
    }));
  }

  async record(subjectKind: 'item' | 'asset', subjectId: string, uri: string, space: string, values: Float32Array, at: Millis): Promise<void> {
    await this.#db.query(
      `insert into internal.image_embedding (subject_kind, subject_id, uri, space, embedding, embedded_at)
       values ($1, $2, $3, $4, $5::vector, $6)
       on conflict (subject_kind, subject_id, uri, space) do nothing`,
      [subjectKind, subjectId, uri, space, toVectorLiteral(values), toTimestamp(at)],
    );
  }

  /**
   * The vector some other subject already holds for this exact picture address in this space,
   * written for this subject too; false when no subject holds one (nothing is written). Free: no
   * vendor call. The caller decides which addresses are safe to share — only one whose address
   * names its content (the runner's picture-reuse.ts): a mutable address can serve another picture
   * under the same name, and its stored vector would then be another picture's.
   */
  async copyFromSameAddress(subjectKind: 'item' | 'asset', subjectId: string, uri: string, space: string, at: Millis): Promise<boolean> {
    const rows = await this.#db.query<{ found: number }>(
      `with src as (
         select embedding from internal.image_embedding where uri = $3 and space = $4 limit 1
       ), ins as (
         insert into internal.image_embedding (subject_kind, subject_id, uri, space, embedding, embedded_at)
         select $1, $2, $3, $4, embedding, $5 from src
         on conflict (subject_kind, subject_id, uri, space) do nothing
       )
       select count(*)::int as found from src`,
      [subjectKind, subjectId, uri, space, toTimestamp(at)],
    );
    return Number(rows[0]?.found ?? 0) > 0;
  }

  /** Whether this subject already has a vector for this picture in this space. */
  async has(subjectKind: 'item' | 'asset', subjectId: string, uri: string, space: string): Promise<boolean> {
    const rows = await this.#db.query<{ n: number }>(
      `select 1 as n from internal.image_embedding where subject_kind = $1 and subject_id = $2 and uri = $3 and space = $4`,
      [subjectKind, subjectId, uri, space],
    );
    return rows.length > 0;
  }

  /**
   * A coin's picture against each of these posts' pictures, in one space. A post with no
   * vector is absent — not compared, never zero.
   */
  async coinSimilarity(assetKey: string, itemIds: readonly ItemId[], space: string): Promise<ReadonlyMap<ItemId, { readonly similarity: number; readonly coinUri: string; readonly postUri: string }>> {
    const found = new Map<ItemId, { similarity: number; coinUri: string; postUri: string }>();
    if (itemIds.length === 0) return found;
    const rows = await this.#db.query<{ item_id: string; similarity: number; coin_uri: string; post_uri: string }>(
      `select distinct on (b.subject_id)
              b.subject_id as item_id, 1 - (a.embedding <=> b.embedding) as similarity, a.uri as coin_uri, b.uri as post_uri
         from internal.image_embedding a
         join internal.image_embedding b on b.subject_kind = 'item' and b.space = a.space
        where a.subject_kind = 'asset' and a.subject_id = $1 and a.space = $3
          and b.subject_id = any($2::text[])
        order by b.subject_id, similarity desc`,
      [assetKey, [...itemIds], space],
    );
    for (const row of rows) found.set(row.item_id as ItemId, { similarity: Number(row.similarity), coinUri: row.coin_uri, postUri: row.post_uri });
    return found;
  }

  /**
   * For one post, its best image similarity against each candidate story's member images,
   * in one space. A story whose posts have no vectors is absent — not compared, never zero.
   *
   * ★ `onlyWithVector` (Policy.group.image.matchOnlyWithVector): the match query starts from the
   * post's own vector (`a`), so a post with no vector in `space` gets no rows whatever stories are
   * named. GROUP names every open story (~9,880 ids, ~345 KB on the wire, once per post decided),
   * and most posts are decided before they are embedded. With it on, a one-row probe on the same
   * predicate as `a` (the primary key's prefix) goes first, and the list is sent only when the post
   * has a vector: the answer is the same map, and the query that answers it is the same query.
   */
  async bestMatches(itemId: ItemId, storyIds: readonly StoryId[], space: string, opts: { readonly onlyWithVector?: boolean } = {}): Promise<ReadonlyMap<StoryId, ImageMatch>> {
    const found = new Map<StoryId, ImageMatch>();
    if (storyIds.length === 0) return found;
    if (opts.onlyWithVector === true) {
      const own = await this.#db.query<{ one: number }>(
        `select 1 as one from internal.image_embedding
          where subject_kind = 'item' and subject_id = $1 and space = $2
          limit 1`,
        [itemId, space],
      );
      if (own.length === 0) return found;
    }
    const rows = await this.#db.query<{ story_id: string; similarity: number; item_uri: string; member_uri: string }>(
      `select distinct on (m.story_id)
              m.story_id, 1 - (a.embedding <=> b.embedding) as similarity, a.uri as item_uri, b.uri as member_uri
         from internal.image_embedding a
         join internal.image_embedding b
           on b.subject_kind = 'item' and b.space = a.space and b.subject_id <> a.subject_id
         join public.story_member m on m.item_id = b.subject_id
        where a.subject_kind = 'item' and a.subject_id = $1 and a.space = $3
          and m.story_id = any($2::text[])
        order by m.story_id, similarity desc`,
      [itemId, [...storyIds], space],
    );
    for (const row of rows) {
      found.set(row.story_id as StoryId, {
        similarity: Number(row.similarity),
        space,
        itemUri: row.item_uri,
        memberUri: row.member_uri,
      });
    }
    return found;
  }
}
