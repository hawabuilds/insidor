/**
 * NO PUSH QUOTES A POST MARKED ADULT (the owner, 2026-11-19: "make sure porn related content never
 * reaches the app"). A push carries a post's words and picture to a lock screen as surely as a card does.
 *
 * The marks live in one table (store 0181 internal.adult_post), written by the runner's adult question
 * and by the owner's word; this role reads them through public.adult_post (granted to insidor_people by
 * 0181). The For You scroll's members are withdrawn by the projector, but several pushes read posts
 * that never pass through it — a narrative's first post, every pick, a starred narrative's big post, a
 * watched post — so each of those statements carries this condition.
 *
 * What breaks if changed carelessly: the failure direction. An unreadable view fails the statement and
 * that push's pass; it never reads as "nothing is marked".
 */

/** A SQL condition: true when the post id `expr` evaluates to is not marked adult. */
export function notAdult(expr: string): string {
  return `not exists (select 1 from public.adult_post ap where ap.item_id = ${expr})`;
}
