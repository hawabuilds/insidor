/**
 * AN APP'S OWN SCREENSHOTS, READ AND RECORDED (Policy.runnerLink.appScreenshot, policy.v312; 0226; services/runner
 * work/app-screenshot.ts).
 *
 * Two reads and a write for the runner's app-screenshot step:
 *
 *   `nearPictures`  the posts first seen since a time whose first picture our own picture model places near an app's
 *                   reference screenshots (the mean of their stored embeddings), with the similarity, leaving out the
 *                   pictures already checked for that app. Read from the posts' side (item_first_seen_idx, then the
 *                   picture's embedding by its address), never by scanning the embeddings: they have no time index,
 *                   and a scan of the post side of the picture space took four minutes on 10 Dec.
 *   `record`        each checked picture's reading, matched or not, once (0226).
 *   `matchedPosts`  the posts whose picture matched, for the step to hold their coin on later passes.
 *   `unembedded`    the colour-first lane's work (policy.v314): new post pictures with no vector in the space, oldest
 *                   first after a cursor, so the lane can read their colours and have only the few that pass embedded.
 *   `held`          every post whose picture ever matched, for the app's one narrative (policy.v316): the table alone,
 *                   so the narratives pass can ask it every time.
 *   `mostlyApp`     the open narratives holding matched posts, each with how many of its posts they are.
 *
 * Why its own repo: the one-coin repo is already the runner's largest; this step's reads are its own and cheap
 * (measured 10 Dec: six hours of posts, ~6 s and ~15 MB read from disk, every ten minutes).
 *
 * What breaks if changed carelessly: the picture compared. The step fetches and colours the post's FIRST picture,
 * the one the picture model embedded (public.item media[0]); comparing another picture's embedding would check one
 * picture and record another.
 */

import type { Db } from '../client.ts';
import { missingTable } from './image-hash.ts';

/** A post whose first picture is near an app's references. */
export interface NearPicture {
  readonly itemId: string;
  readonly uri: string;
  readonly similarity: number;
  /** How alike it is to the nearest of the app's "not this" pages; null when the app names none that is embedded. */
  readonly notSimilarity: number | null;
}

/** An open narrative holding an app's matched posts: all its posts, and how many of them matched. */
export interface AppNarrativeShare {
  readonly narrativeId: string;
  readonly posts: number;
  readonly matched: number;
}

/** A post picture with no vector yet, for the colour-first lane; `firstSeenAtMs` and `itemId` are its cursor. */
export interface UnembeddedPicture {
  readonly itemId: string;
  readonly uri: string;
  readonly firstSeenAtMs: number;
}

/** One checked picture, as written (0226). */
export interface AppScreenshotCheck {
  readonly uri: string;
  readonly app: string;
  readonly itemId: string;
  readonly similarity: number;
  readonly backgroundShare: number | null;
  readonly accentShare: number | null;
  readonly matched: boolean;
}

export class PgAppScreenshotRepo {
  readonly #db: Db;

  constructor(db: Db) {
    this.#db = db;
  }

  /**
   * The posts first seen since `sinceMs` whose first picture's embedding in `space` is at least `minSimilarity` to
   * the mean of the `references`' embeddings, and not yet checked for `app`; most similar first, at most `limit`.
   * Empty when no reference is embedded in the space (nothing to compare with is no match). Each comes with how
   * alike it is to the nearest of `notReferences` (policy.v316), one to one: the step, not this read, decides what
   * that means, so a picture left out as a copy is still recorded and drops out of the next read.
   */
  async nearPictures(app: string, space: string, references: readonly string[], sinceMs: number, minSimilarity: number, limit: number, notReferences: readonly string[] = []): Promise<readonly NearPicture[]> {
    if (references.length === 0) return [];
    try {
      const rows = await this.#db.query<{ item_id: string; uri: string; sim: number | string; not_sim: number | string | null }>(
        `with c as (select avg(embedding) as v from internal.image_embedding where space = $2 and uri = any($3::text[]))
         select distinct on (e.uri) i.item_id, e.uri, (1 - (e.embedding <=> c.v))::float8 as sim,
                (select max(1 - (e.embedding <=> n.embedding))::float8 from internal.image_embedding n where n.space = $2 and n.uri = any($6::text[])) as not_sim
           from public.item i
           join internal.image_embedding e on e.uri = i.media -> 0 ->> 'uri' and e.space = $2
           cross join c
          where c.v is not null
            and i.first_seen_at >= $4
            and jsonb_typeof(i.media) = 'array' and jsonb_array_length(i.media) > 0
            and 1 - (e.embedding <=> c.v) >= $5
            and not exists (select 1 from internal.app_screenshot s where s.uri = e.uri and s.app = $1)
          order by e.uri, i.first_seen_at`,
        [app, space, [...references], new Date(sinceMs).toISOString(), minSimilarity, [...notReferences]],
      );
      return rows
        .map((r) => ({ itemId: r.item_id, uri: r.uri, similarity: Number(r.sim), notSimilarity: r.not_sim === null ? null : Number(r.not_sim) }))
        .sort((a, b) => b.similarity - a.similarity)
        .slice(0, limit);
    } catch (e) {
      if (missingTable(e)) return [];
      throw e;
    }
  }

  /**
   * The observed posts first seen after the cursor (`afterMs`, then `afterItemId` among posts of that same instant) whose
   * first picture has no embedding in `space`; oldest first, at most `limit`. A cursor of two parts so a page cut inside
   * one instant neither skips nor repeats a post. Read from the posts' side by item_first_seen_idx, as `nearPictures`.
   */
  async unembedded(space: string, afterMs: number, afterItemId: string, limit: number): Promise<readonly UnembeddedPicture[]> {
    const rows = await this.#db.query<{ item_id: string; uri: string; seen: Date | string }>(
      `select i.item_id, i.media -> 0 ->> 'uri' as uri, i.first_seen_at as seen
         from public.item i
        where i.first_seen_at >= $2
          and (i.first_seen_at > $2 or i.item_id > $3)
          and i.origin = 'observed'
          and jsonb_typeof(i.media) = 'array'
          and i.media -> 0 ->> 'kind' = 'image'
          and coalesce(i.media -> 0 ->> 'uri', '') <> ''
          and not exists (select 1 from internal.image_embedding e where e.uri = i.media -> 0 ->> 'uri' and e.space = $1)
        order by i.first_seen_at, i.item_id
        limit $4`,
      [space, new Date(afterMs).toISOString(), afterItemId, limit],
    );
    return rows.map((r) => ({ itemId: r.item_id, uri: r.uri, firstSeenAtMs: new Date(r.seen).getTime() }));
  }

  /** Write each checked picture once; a picture already recorded for the app keeps its first reading. */
  async record(checks: readonly AppScreenshotCheck[]): Promise<void> {
    if (checks.length === 0) return;
    try {
      await this.#db.query(
        `insert into internal.app_screenshot (uri, app, item_id, similarity, background_share, accent_share, matched)
         select * from unnest($1::text[], $2::text[], $3::text[], $4::float8[], $5::float8[], $6::float8[], $7::boolean[])
         on conflict (uri, app) do nothing`,
        [checks.map((c) => c.uri), checks.map((c) => c.app), checks.map((c) => c.itemId), checks.map((c) => c.similarity), checks.map((c) => c.backgroundShare), checks.map((c) => c.accentShare), checks.map((c) => c.matched)],
      );
    } catch (e) {
      if (missingTable(e)) return;
      throw e;
    }
  }

  /**
   * The posts first seen since `sinceMs` whose picture matched `app`: the checked post and every other post sharing
   * that picture (a repost or quote of the same screenshot carries the same address).
   */
  async matchedPosts(app: string, sinceMs: number): Promise<readonly string[]> {
    try {
      const rows = await this.#db.query<{ item_id: string }>(
        `select distinct i.item_id
           from internal.app_screenshot s
           join public.item i on i.media -> 0 ->> 'uri' = s.uri and i.first_seen_at >= $2
          where s.app = $1 and s.matched
         union
         select s.item_id from internal.app_screenshot s where s.app = $1 and s.matched and s.checked_at >= $2`,
        [app, new Date(sinceMs).toISOString()],
      );
      return rows.map((r) => r.item_id);
    } catch (e) {
      if (missingTable(e)) return [];
      throw e;
    }
  }

  /**
   * Every post recorded with a picture that matched `app`, whenever it was checked. The table alone (a few hundred
   * rows, no join to the posts), so the narratives pass can read it every pass; a repost sharing the picture is not
   * here (`matchedPosts` finds those, inside its hold).
   */
  async held(app: string): Promise<readonly string[]> {
    try {
      const rows = await this.#db.query<{ item_id: string }>(`select distinct item_id from internal.app_screenshot where app = $1 and matched order by item_id`, [app]);
      return rows.map((r) => r.item_id);
    } catch (e) {
      if (missingTable(e)) return [];
      throw e;
    }
  }

  /**
   * The open narratives holding any of `posts`, each with its post count and how many of them are among `posts`:
   * what the app's one narrative needs to tell a narrative about the app from one a screenshot strayed into.
   */
  async mostlyApp(posts: readonly string[]): Promise<readonly AppNarrativeShare[]> {
    if (posts.length === 0) return [];
    try {
      const rows = await this.#db.query<{ narrative_id: string; posts: number | string; matched: number | string }>(
        `select m.narrative_id, count(*)::int as posts, count(*) filter (where m.item_id = any($1::text[]))::int as matched
           from internal.narrative_member m
           join internal.narrative n on n.narrative_id = m.narrative_id and n.state = 'open'
          where m.narrative_id in (select narrative_id from internal.narrative_member where item_id = any($1::text[]))
          group by m.narrative_id
          order by m.narrative_id`,
        [[...posts]],
      );
      return rows.map((r) => ({ narrativeId: r.narrative_id, posts: Number(r.posts), matched: Number(r.matched) }));
    } catch (e) {
      if (missingTable(e)) return [];
      throw e;
    }
  }
}
