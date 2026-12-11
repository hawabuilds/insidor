/**
 * WHICH HOLDINGS A WALLET LIST LEAVES OUT: the scam coins dropped into a member's wallet unasked,
 * and the empty rows (the owner, 2026-12-11, on two fake "$TWO" rows and a "$USDC 0" under her real
 * $TWO: "don't show clear scam coins that have been airdropped in wallet").
 *
 * Its own file because it is a judgement about the world made from facts the wallet read already
 * holds, kept pure so its edges are tested apart from the chain and market reads.
 *
 * ★ ONLY A COIN NEVER BOUGHT HERE IS EVER LEFT OUT. A coin with a buy in our own trade record is the
 * member's own choice and always shows, whatever else is true of it. Of the rest, a coin is left out
 * only when it is CLEARLY a scam:
 *   copycat   its ticker is the ticker of another coin in the same wallet that WAS bought here, or
 *             of a coin we told members about, at a different address — the fake $TWO rows exactly.
 *             The trick works by borrowing a real coin's name, so the name alone is the tell.
 *   marked    the owner marked it a scam (public.scam_coin).
 *   no market nothing anywhere prices it (`no_market`). A coin whose price source merely did not
 *             answer (`not_read_yet`) is NOT left out: an outage is not a claim.
 * A real coin sent in from another wallet has a market and its own name, so it stays.
 *
 * ★ AN EMPTY ROW IS NOT A HOLDING. A zero balance (an emptied token account) is left out for every
 * coin, bought here or not; and a coin never bought here worth under `DUST_USD` is left out too — on
 * screen it reads "0 · 0.00 SOL" (the owner's "$USDC 0" was 0.085 USDC). A coin bought here stays
 * however little it is worth: its loss is the member's to see.
 *
 * What breaks if changed carelessly: matching tickers across the market's spelling. Tickers are
 * compared without case and without a leading "$"; compare them raw and "TWO" and "two" pass each
 * other and the fake stays.
 */

/** Under this many dollars a coin never bought here is dust, not a holding worth a row. */
export const DUST_USD = 1;

export interface HoldingFacts {
  readonly address: string;
  readonly ticker: string | null;
  /** The raw token amount, as the chain gave it. */
  readonly amount: string;
  /** Whether our trade record has a buy of this coin by this wallet. */
  readonly boughtHere: boolean;
  /** Why no price, or null when priced. */
  readonly unpricedWhy: string | null;
  /** The holding's dollar value, null when unpriced. */
  readonly valueUsd: number | null;
}

/** A ticker as compared: no case, no leading "$", no spaces. Null for none. */
export function tickerKey(t: string | null): string | null {
  if (t === null) return null;
  const k = t.trim().replace(/^\$+/, '').toLowerCase();
  return k === '' ? null : k;
}

/**
 * The addresses to leave out. `pushed`: ticker key → the addresses of coins we told members about
 * under that ticker. `scam`: the marked addresses.
 */
export function holdingsToHide(
  holdings: readonly HoldingFacts[],
  pushed: ReadonlyMap<string, ReadonlySet<string>>,
  scam: ReadonlySet<string>,
): ReadonlySet<string> {
  const hide = new Set<string>();
  const boughtTickers = new Map<string, Set<string>>();
  for (const h of holdings) {
    const k = tickerKey(h.ticker);
    if (!h.boughtHere || k === null) continue;
    if (!boughtTickers.has(k)) boughtTickers.set(k, new Set());
    boughtTickers.get(k)!.add(h.address);
  }
  for (const h of holdings) {
    if (/^0+$/.test(h.amount)) { hide.add(h.address); continue; }
    if (h.boughtHere) continue;
    if (scam.has(h.address) || h.unpricedWhy === 'no_market' || (h.valueUsd !== null && h.valueUsd < DUST_USD)) { hide.add(h.address); continue; }
    const k = tickerKey(h.ticker);
    if (k === null) continue;
    const real = [...(boughtTickers.get(k) ?? []), ...(pushed.get(k) ?? [])];
    if (real.some((a) => a !== h.address)) hide.add(h.address);
  }
  return hide;
}
