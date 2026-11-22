/**
 * THE POSTS NO CARD MAY SHOW: the projector's read of the adult marks (store 0181 internal.adult_post;
 * the owner, 2026-11-19: "make sure porn related content never reaches the app").
 *
 * The runner's adult question marks a post there the moment it names one ADULT, and the owner marks his
 * own. The live frame already holds an ADULT kind answer (core kinds.ts), but not every route into it
 * reads the kind: a post whose picked coin is trading rides in on `runningLets` with any "yes" it ever
 * had, and a quoted post's picture rides on the quoting post's card. So the projector drops every marked
 * post from its candidates before any route looks at them, and the feed membership withdraws them
 * (feed-members.ts) — whatever the owner's "meme" call, because this is about what the picture shows.
 *
 * Its own file so the one read is spelled once and every caller holds the same set.
 *
 * What breaks if changed carelessly: the failure direction. A database before 0181 answers "none
 * marked" (the table does not exist, so nothing has ever been marked). Any other failed read fails the
 * frame and the last frame stays up; answering "none marked" then would put every adult post back.
 */

import type { Db } from '@insidor/store';
import { missingTable } from '@insidor/store';

/** A SQL condition: true when the post id `expr` evaluates to is not marked adult. */
export function notAdult(expr: string): string {
  return `not exists (select 1 from internal.adult_post ap where ap.item_id = ${expr})`;
}

/** Of these posts, the ones marked adult. Empty on a database from before 0181. */
export async function adultAmong(db: Db, itemIds: readonly string[]): Promise<ReadonlySet<string>> {
  const wanted = [...new Set(itemIds)];
  if (wanted.length === 0) return new Set();
  try {
    const rows = await db.query<{ item_id: string }>(`select item_id from internal.adult_post where item_id = any($1::text[])`, [wanted]);
    return new Set(rows.map((r) => r.item_id));
  } catch (e) {
    if (missingTable(e)) return new Set();
    throw e;
  }
}
