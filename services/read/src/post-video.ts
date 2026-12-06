/**
 * OUR COPY OF A POST'S VIDEO FILE, LAID ON THE POST'S MEDIA AT READ TIME (0214 public.post_video):
 * a short-video post is stored as its cover and its length, with no file a page may play, because
 * the source's file links are signed and die within a day. The copier (services/project) keeps the
 * file in our own public storage and records its full link; every read here that hands a post's
 * media to the app's media rule (sheet-media.ts `sheetMedia`) reads that link in the same statement
 * and puts it on the post's first entry as its playable file (`playUri`). From there the one rule
 * does the rest: the card, the narrative row, the listed post and the post sheet all play it in our
 * own player, exactly as they play an X video, with no second rule anywhere.
 *
 * This file is the only place the service spells that read:
 *
 *   mediaWithCopy(item, copy)   a SQL expression: the post's stored media, with our copy's link as
 *                               the first entry's playable file when there is a copy.
 *   copyJoin(item, copy)        the join that reads the copy: one primary-key probe per post.
 *   copyRead(item, copy, make)  one statement written twice from one template: with the copy, and
 *                               with the post's own media alone.
 *   readWithCopy(db, read, …)   runs the first, or the second while the table is not there.
 *
 * ★ READ HERE, NOT WRITTEN INTO THE POST'S ROW. The item writer replaces a post's media on every
 * sighting, so a link written there is gone the next time search finds the post. And not in the
 * projected payload, for the picture copy's reason (post-pics.ts): the copier writes minutes after
 * a post is first shown, and a card on the scroll may not be projected again for hours.
 *
 * ★ ONLY A POST WITH A LENGTH. The media rule reads a file with no length as a GIF: silent, looping,
 * no controls. A copy is always a real video, so it is laid only on an entry whose length is stored;
 * without one the post is read as if it had no copy and shows its still. The copier refuses such a
 * post too; this covers a later sighting that stored the entry again without its length.
 *
 * ★ A DATABASE WITHOUT THE TABLE READS AS BEFORE, WHATEVER THE DEPLOY ORDER. The statement that
 * names the table fails whole (42P01), and it is the statement every X video comes through, so a
 * miss must cost the feed nothing: the same statement without the copy is run instead. The plain
 * statement answering where the other did not is the proof that this table is the missing one;
 * when both fail the error is the caller's, as it was before. A miss is remembered for
 * RECHECK_MS, so a database without the table pays the second statement about once a minute and
 * not on every card; a database with it never pays it.
 *
 * What breaks if changed carelessly: the two statements must stay one template (`copyRead`), or the
 * fallback slowly stops being "as before". The link must stay our own storage's, ending in `.mp4`:
 * the media rule and the phone both refuse any other, and the source's signed link (`fileUri` on
 * the stored entry, kept only for the copier) must never be the one laid here or sent anywhere.
 */

import type { Db, Row } from './queries.ts';

/**
 * A post's stored media with our copy's link as its first entry's playable file. `item` and `copy`
 * are the statement's own names for public.item and public.post_video (`copyJoin`). No copy, no
 * media, or a first entry with no length: the media exactly as stored.
 */
export function mediaWithCopy(item: string, copy: string): string {
  return `case when ${copy}.play_url is not null and jsonb_typeof(${item}.media) = 'array' and jsonb_array_length(${item}.media) > 0 and jsonb_typeof(${item}.media #> '{0,durationMs}') = 'number'
            then jsonb_set(${item}.media, '{0,playUri}', to_jsonb(${copy}.play_url)) else ${item}.media end`;
}

/** The join `mediaWithCopy` reads through: the post's copy by its id, the table's primary key. */
export function copyJoin(item: string, copy: string): string {
  return `left join public.post_video ${copy} on ${copy}.item_id = ${item}.item_id`;
}

/** One read, written with our copy (`sql`) and with the post's own media alone (`own`). */
export interface CopyRead {
  readonly sql: string;
  readonly own: string;
}

/**
 * Both statements from one template: `make` is handed the media expression and the join to place
 * (the join empty for the plain statement), so the two cannot drift apart.
 */
export function copyRead(item: string, copy: string, make: (media: string, join: string) => string): CopyRead {
  return { sql: make(mediaWithCopy(item, copy), copyJoin(item, copy)), own: make(`${item}.media`, '') };
}

/** How long a miss is believed before the table is looked for again. */
export const RECHECK_MS = 60_000;

/** When each database handle last answered that the table is not there; no entry: it is, or was never asked. */
const missedAt = new WeakMap<Db, number>();

const tableMissing = (e: unknown): boolean => typeof e === 'object' && e !== null && (e as { code?: unknown }).code === '42P01';

/**
 * The read with our copy, or the same read without it while public.post_video does not exist.
 * Any other failure, and a missing table that is not this one, is thrown to the caller unchanged.
 */
export async function readWithCopy(db: Db, read: CopyRead, params: readonly unknown[], now: () => number = Date.now): Promise<readonly Row[]> {
  const missed = missedAt.get(db);
  if (missed !== undefined) {
    if (now() - missed < RECHECK_MS) return db.query(read.own, params);
    /* This read looks again; marked first, so the reads beside it wait their own minute rather than all looking at once. */
    missedAt.set(db, now());
  }
  let rows: readonly Row[];
  try {
    rows = await db.query(read.sql, params);
  } catch (e) {
    if (!tableMissing(e)) throw e;
    /* Thrown from here when the plain statement fails too: some other table is missing, and nothing is remembered. */
    const plain = await db.query(read.own, params);
    missedAt.set(db, now());
    return plain;
  }
  missedAt.delete(db);
  return rows;
}
