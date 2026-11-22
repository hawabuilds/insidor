/**
 * THE COINS NO CARD MAY SHOW: the projector's read of the scam marks (store 0178 internal.scam_coin;
 * the owner, 2026-11-18: "we dont want scam coins displayed anywhere on the app").
 *
 * The runner's bundle and volume-bot screens mark a coin there the moment they catch it, and the owner
 * marks his own. Its picks are re-judged only inside a window, so an old pick can still name a coin
 * marked since (47 For You picks on 18 Nov). The projector therefore reads the marks itself, once a
 * frame, and every coin it would put on a card is held to them: a picked post or narrative whose coin
 * is marked has no pick (Create, never Buy), and a marked coin is off every list a card counts — the
 * same as a coin the owner called wrong (rising.ts `coinChecks`).
 *
 * ★ THE OWNER'S OWN COIN FOR A POST STILL STANDS. His explicit call for one post is truth over every
 * rule, a mark included; to take a coin off a post he calls it wrong, or deletes its mark.
 *
 * Its own file so the one read is spelled once and every caller (one-coin-cards.ts, older-trading.ts,
 * rising.ts) holds the same set; it is a whole-table read because the table is a few dozen rows.
 *
 * What breaks if changed carelessly: swallowing a failed read. The frame fails and the last frame
 * stays up, as for any other read; answering "nothing is marked" would put every scam coin back on
 * the cards for a whole frame.
 */

import type { Db } from '@insidor/store';
import { missingTable } from '@insidor/store';

/** A SQL condition: true when the address `expr` evaluates to is not marked. */
export function notScam(expr: string): string {
  return `not exists (select 1 from internal.scam_coin sc where sc.address = ${expr})`;
}

/** Every marked coin's address. Empty on a database from before 0178. */
export async function loadScamCoins(db: Db): Promise<ReadonlySet<string>> {
  try {
    const rows = await db.query<{ address: string }>(`select address from internal.scam_coin`, []);
    return new Set(rows.map((r) => r.address));
  } catch (e) {
    if (missingTable(e)) return new Set();
    throw e;
  }
}
