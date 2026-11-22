/**
 * THE ONE RULE EVERY POST THIS SERVICE SHOWS OBEYS: A POST MARKED ADULT IS SHOWN NOWHERE (the owner,
 * 2026-11-19: "make sure porn related content never reaches the app").
 *
 * The marks live in one table (store 0181 internal.adult_post), written by the runner's adult question
 * and by the owner's word; this role reads them through public.adult_post. The projector already keeps
 * marked posts off its frames and withdraws them from the scroll, but this service also opens a post by
 * its id (the post page), shows a launch's linked post, a trade card's post and a narrative's saved page,
 * none of which pass through a frame. This file is the only place the service spells the read:
 *
 *   notAdult(expr)   a SQL condition, true when the post id `expr` evaluates to is not marked. One
 *                    primary-key probe per row.
 *
 * What breaks if changed carelessly: the failure direction. If the view cannot be read the statement
 * fails and the surface fails with it (a 404 or a dash on the phone); it never falls back to "nothing
 * is marked", which would put every adult post back on screen during an outage.
 */

/** A SQL condition: true when the post id `expr` evaluates to is not marked adult. */
export function notAdult(expr: string): string {
  return `not exists (select 1 from public.adult_post ap where ap.item_id = ${expr})`;
}
