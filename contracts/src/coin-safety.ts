/**
 * HOW A COIN'S SAFETY FACTS READ, DECIDED ONCE: the coin page's Safety list and Top traders tab (web/), the read
 * service that counts holders and sellers (services/read coin-gecko.ts) and the terminal tool (tools/risk.ts) all
 * call these, so a judge running the tool beside the page sees the same words and the same counts.
 *
 * Why it lives in contracts/: it is the one package all three may import. Before it, each kept its own copy of
 * the thresholds and the honeypot rule, and on 2026-12-14 the tool and the page disagreed on one coin (10 vs 11
 * sold out; one wallet "held -" in one, "Sold out" in the other) and on its honeypot row ("unknown" vs "No").
 * Pure, and venue-blind: callers decide every fact (is it a launchpad coin, what transfer rules it has) at their
 * own edge and pass it in; nothing here reads an address or knows a launchpad's name.
 *
 * ★ AN ABSENCE IS NEVER A CLAIM. A buy amount or a balance the source left out is `unknown` (a dash with its
 * reason on every surface), never "sold out" and never "by transfer", unless the wallet's own sells settle it.
 *
 * What breaks if changed carelessly: every surface moves together, which is the point; but a change here changes
 * what members read on every coin page. A threshold change needs the owner's yes.
 */

/** Below this share of what a wallet bought, it reads as sold out; at or above, it still holds. */
export const STILL_HOLDS_SHARE = 0.05;

/**
 * A top trader's row: still holds, sold out, bought none (its coins came by transfer, at creation, or from buys
 * outside the source's window; "by transfer" is the short word), or not known (a figure not given).
 *
 * No dust rule: a wallet with a tiny buy is read on its share like any buyer (the owner said no to treating tiny
 * buys as transfers, 2026-12-14). So a wallet the source reports as buying 0 on one read and a few tokens on the
 * next can move between "by transfer" and a share; that follows the source's own figures.
 */
export type TraderLeft = 'holds' | 'sold_out' | 'by_transfer' | 'unknown';

/** One trader's token amounts as the source gave them; null: not given. */
export interface TraderAmounts {
  readonly bought: number | null;
  readonly sold: number | null;
  readonly balance: number | null;
}

/**
 * The row and, when it can be said, the share of what it bought it still holds (0 to 1).
 *   bought not given                          unknown
 *   bought 0                                  by_transfer
 *   balance not given                         sold_out when its sells reach (1 − STILL_HOLDS_SHARE) of its buys
 *                                             (that follows from the sells alone), else unknown. A missing
 *                                             balance is never read as 0 until a captured reply shows the source
 *                                             leaves it out only for empty wallets (not captured as of 2026-12-14).
 *   balance given                             holds at STILL_HOLDS_SHARE of what it bought or more, else sold_out
 */
export function traderLeft(t: TraderAmounts): { readonly left: TraderLeft; readonly heldShare: number | null } {
  if (t.bought === null) return { left: 'unknown', heldShare: null };
  if (t.bought <= 0) return { left: 'by_transfer', heldShare: null };
  if (t.balance === null) {
    return t.sold !== null && t.sold >= (1 - STILL_HOLDS_SHARE) * t.bought ? { left: 'sold_out', heldShare: null } : { left: 'unknown', heldShare: null };
  }
  const heldShare = Math.min(1, Math.max(0, t.balance / t.bought));
  return { left: heldShare < STILL_HOLDS_SHARE ? 'sold_out' : 'holds', heldShare };
}

/** A reply kept from before `left` was sent carries only the share: read it the old way (null: not known). */
export function leftOfShare(heldShare: number | null): TraderLeft {
  if (heldShare === null) return 'unknown';
  return heldShare < STILL_HOLDS_SHARE ? 'sold_out' : 'holds';
}

/** Whether the coin's token carries rules that act on every transfer (a fee, a hook); null: not read. */
export type TransferRules = 'none' | 'some' | null;

export type HoneypotRow =
  /** The source's own yes/no. */
  | { readonly value: 'yes' | 'no'; readonly ours: false }
  /** OUR reading: the source said unknown, but the coin is a launchpad coin with its freeze power renounced and no transfer rules. */
  | { readonly value: 'no'; readonly ours: true }
  /** The source said unknown and nothing settles it. */
  | { readonly value: 'unknown'; readonly ours: false };

/**
 * The Safety list's honeypot row (the owner's decision, 2026-12-14). The source answers "unknown" for almost every
 * coin on this chain. A coin a launchpad made, whose freeze power is renounced and whose token has no transfer
 * fee or hook, can always be sold into its curve, so the row says "No" and marks that as our reading, never the
 * source's claim. Every one of the three must be a read fact: `launchpadCoin` comes from the source's launchpad
 * details or our own record of the launch, never from the shape of an address (anyone can grind one); transfer
 * rules not read leave the row "unknown".
 */
export function honeypotRow(f: { readonly honeypot: 'yes' | 'no' | 'unknown'; readonly freezeAuthority: 'yes' | 'no' | null; readonly launchpadCoin: boolean; readonly transferRules: TransferRules }): HoneypotRow {
  if (f.honeypot !== 'unknown') return { value: f.honeypot, ours: false };
  if (f.launchpadCoin && f.freezeAuthority === 'no' && f.transferRules === 'none') return { value: 'no', ours: true };
  return { value: 'unknown', ours: false };
}
