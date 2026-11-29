/**
 * WHICH POST THE TOKEN PAGE LEADS WITH, apart from the card so `node --test` holds it: of the
 * feed posts the coin's About read weighs it against, the one with the most views, and whether
 * this coin is proven to be that post's coin.
 *
 * ★ "PROVEN" IS ONE FACT: the post's evidence says the coin links this post (`linksPost === true`).
 * Same picture, launch timing or being the post's own matched coin are not proof, and the card
 * then says "not proven as the origin" rather than guessing upward. Unknown (`null`) is not proven.
 *
 * What breaks if changed carelessly: the ordering. A post whose views were never read sorts after
 * every post with a count; it is still a post naming this coin, so it is shown when it is the only
 * one, but never chosen over a post we can count.
 */

import type { AboutPost } from '../../shared/api/index.ts';

export interface ViralPost {
  readonly post: AboutPost;
  /** This coin is proven to link the post. */
  readonly proven: boolean;
}

/** `shown`: the post is to be shown under the chart, so only the original may lead (the rule below).
 *  Without it the ranking alone, as the narrative card's choice of story has always used it. */
/**
 * ★ A LINKED POST UNDER THIS MANY VIEWS DOES NOT LEAD THE TOKEN PAGE (the owner, 2026-11-09: $JENSEN
 * linked @esotericpigeon's own "we haven't bonded the name" post, 0 views, and the page showed it over
 * @nytimes' 3.9M-view story the coin was made from). A post nobody saw is the creator announcing the
 * coin, not the viral post. Kept low on purpose: a linked post that really went viral ($Donkey's
 * @WatcherGuru post) is far past it, so only the duds lose their place.
 */
export const LINKED_MIN_VIEWS = 1_000;

export function viralPost(posts: readonly AboutPost[], shown?: { readonly launchedAt: number | null }): ViralPost | null {
  /* ★ The post the coin itself links comes first (the coin's own claim to it), the most-viewed of
     those whose views we read; only with none, the original post: the most-viewed one posted before
     the coin launched (the owner, 2026-11-04: "we show the og viral post", never a promotion, and
     promotion comes after a launch). A post whose time against the launch is unknown is not shown.
     Under the chart a linked post leads only once seen (`LINKED_MIN_VIEWS`); a barely seen one is
     still shown when no post from before the launch names the coin, as the coin's own claim. */
  const launchedAt = shown?.launchedAt ?? null;
  const linked = posts.filter((p) => p.evidence.linksPost === true && p.views.known);
  const before = (p: AboutPost): boolean =>
    p.evidence.launchedAfterMs !== null ? p.evidence.launchedAfterMs >= 0 : launchedAt !== null && p.postedAt.known && p.postedAt.at <= launchedAt;
  const seen = shown === undefined ? linked : linked.filter((p) => p.views.known && p.views.amount >= LINKED_MIN_VIEWS);
  const original = shown === undefined ? posts : posts.filter(before);
  const pool = seen.length > 0 ? seen : original.length > 0 ? original : linked;
  let best: AboutPost | null = null;
  for (const p of pool) {
    if (best === null) best = p;
    else if (p.views.known && (!best.views.known || p.views.amount > best.views.amount)) best = p;
  }
  return best === null ? null : { post: best, proven: best.evidence.linksPost === true };
}

/**
 * ★ A COUNT READ IN A POST'S FIRST HOUR AND NOT SINCE IS NOT ITS VIEWS (the owner, 2026-11-24: the
 * token page showed "0 views" on posts that went viral). The post a coin links was read once, when
 * the coin's link step fetched it, and 99% of the 53,309 linked posts reading 0 were read within ten
 * minutes of posting (median 18 seconds). Such a count is shown only while it is fresh
 * (`EARLY_FRESH_MS`); after that the card leaves the views out, as it does for a count it never had,
 * until the runner reads the post again (work/linked-reread.ts). A count read once the post was an
 * hour old is shown whatever its age: by then it is near what the post will reach.
 * A count with no reading time (an older server, or a page the phone kept from before) is shown as before.
 *
 * What breaks if changed carelessly: this is display only. `viralPost` above still ranks by the
 * count, so a coin whose only post is its linked one keeps its card; hiding the count there would
 * drop the card.
 */
export const EARLY_READ_MS = 3_600_000;
export const EARLY_FRESH_MS = 900_000;

export function viewsShown(post: Pick<AboutPost, 'views' | 'viewsReadAt' | 'postedAt'>, now: number): boolean {
  if (!post.views.known) return false;
  /* A page the phone kept from before this field (kept-reads.ts) has it undefined: shown as before. */
  if (typeof post.viewsReadAt !== 'number' || !post.postedAt.known) return true;
  const early = post.viewsReadAt - post.postedAt.at < EARLY_READ_MS;
  return !early || now - post.viewsReadAt <= EARLY_FRESH_MS;
}
