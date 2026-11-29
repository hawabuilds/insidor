/**
 * WHAT A SEARCH DOES WHEN THE SUPPLIER REFUSES A PAGE AND SAYS IT CHARGED NOTHING (vendor-kit
 * not-charged.ts): how many times the same page is asked again, and how many pages may then be in
 * flight at once.
 *
 * Why it exists: from 2026-11-21 the posts supplier's search answers, for hours at a time, a 503 "not
 * charged" about seventeen seconds after it is asked: two asks in three on 22 Nov between 08:00 and
 * 20:00 UTC. A search asks its languages one after another under a one-minute deadline, so three
 * refusals used the minute up. In one hour of that day, of 125 language asks 16 were answered, 35
 * refused and 74 never reached. The main search went from about 2,100 posts an hour to 100–270, and
 * For You from about 340 posts by the evening to 161.
 *
 * ★ WHY NOT A SHORTER WAIT ON EACH CALL. That was the first idea, and it was wrong. On our own ledger
 * (internal.spend, `recorded_at - at`) a good answer takes about two seconds at the median, but more
 * than six seconds 15 to 23 times in a hundred on a quiet night and about half the time on a failing
 * day. Giving up at six seconds throws away answers the supplier goes on to bill.
 *
 * So two rules, and both are free:
 *
 *   FREE_REASKS   a page refused for nothing is asked again in its language's next turn, this many
 *                 times at most. It costs time only, and the ask's own deadline still ends it. A
 *                 page still refused at the end fails its language as it always did, so its window
 *                 stays open for the next pass.
 *   SIDE_BY_SIDE  once any language of an ask has been refused for nothing, the rest of that ask
 *                 keeps up to this many pages in flight instead of one, so one language's seventeen
 *                 seconds are no longer every other language's. An ask the supplier answers is paged
 *                 one language at a time, exactly as before: a good day does not change. Above the
 *                 thirteen languages a search has today, and far under the 200 requests a second the
 *                 supplier documents.
 *
 * Its own file because the discover pass (discover.ts) and the lane searches (lane-search.ts) must
 * give up after the same number of asks, and neither owns the other.
 *
 * What breaks if changed carelessly: asking again after any other failure. A timeout or a plain 500
 * was billed for all we know, and a second ask is a second charge; only the supplier's own word makes
 * the re-ask free (`isNotCharged`, never `VendorUnavailable`).
 */

/** How many times one page of one language is asked again after the supplier refused it for nothing. */
export const FREE_REASKS = 3;

/** How many pages an ask keeps in flight once the supplier has refused one of its pages for nothing. */
export const SIDE_BY_SIDE = 16;
