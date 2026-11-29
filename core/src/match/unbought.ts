/**
 * WHETHER ANYONE BOUGHT A COIN'S MARKET CAP (Policy.oneCoin.unbought; the owner, 2026-11-22, $mog
 * 4rtPE…: "we received notification for this token but theres only 4 holders").
 *
 * A market cap is a price times a supply, and a launchpad coin's price is set by its curve, not by
 * anyone paying it. A curve can be made to open at any price: $mog's opened at 27 times the usual one
 * and so read $53K on every market source from its first second, with 81 cents of real money in it
 * and four accounts holding it (the curve itself, one wallet holding the other half of its 2B tokens,
 * and two holding a hundredth of a percent each). Every bar that reads a cap — the pick's $15K, its climb over the
 * usual opening, the push's floor — was passed at birth. 23 of the 468 coins pushed in the three
 * weeks to 22 Nov were such coins, $CHUD ("one wallet holds 49%", 19 Nov) among them, and on 23 Nov
 * fourteen (thirteen of them never pushed) stood on 28 posts as the post's coin.
 *
 * The chain says two things no price source can be made to say otherwise, and each is its own test:
 *
 *   thinly held   fewer accounts hold the coin than the chain's list of the largest has room for —
 *                 so the list is every holder there is — and its cap is over `maxCapPerHolder` for
 *                 each of them. The bar is the trade rule's own (a cap over that much a buyer is one
 *                 hand's, Policy.oneCoin.maxCapPerBuyer), counted on holders, with the curve and the
 *                 creator counted as holders too: the lenient side. A full list says nothing — there
 *                 may be any number more — and so does a cap nobody read.
 *   never rose    the coin's curve opened above `maxOpening` times the usual price and the money
 *                 paid into it has moved its price less than `minRise` times since. Both are ratios
 *                 the curve states about itself (the venue adapter rebuilds them; the rise from the
 *                 real reserve alone, because tokens leave these curves without SOL coming in). A coin on the usual curve is never touched by this, whatever
 *                 its cap: only a curve MADE to read high that still reads what it was made to read.
 *
 * ★ THE TWO ARE NOT EQUALLY PROVEN, AND THE CALLER MAY SWITCH THEM APART (Policy.oneCoin.unbought.thinOn).
 * `neverRose` cannot hold back a coin money has moved, and none of the 95 real runners is on such a
 * curve. `thinlyHeld` could not be replayed on any coin at the moment it was picked — no holder count
 * was ever stored — so it ships answering and logged, holding nothing back until the owner says.
 *
 * ★ NEITHER IS A VERDICT ON THE COIN, ONLY ON THIS MOMENT. A coin people start buying gets holders
 * and a price that moves, and then passes both. So the caller holds such a coin back and reads it
 * again later (services/runner work/one-coin.ts), where a bundle or a volume bot is marked for good.
 *
 * ★ WHEN THE CURVE IS WORTH ASKING. Reading the curve is one more chain call, so the caller makes it
 * only for a coin whose supply is still nearly all in a few hands (`topHeavy`): the largest
 * `topAccounts` accounts holding `topShare` of everything listed. On a coin people bought, the
 * curve's own share falls as it sells and the call is never made.
 *
 * Pure: the caller reads the accounts and the curve. An unread coin is never judged here.
 *
 * What breaks if changed carelessly: reading a full list as a count. The chain lists at most
 * `listSize` accounts; a coin with ten thousand holders has exactly `listSize` in the list, and
 * dividing its cap by that would call every large coin thinly held.
 */

export interface UnboughtBars {
  /** How many of a coin's largest accounts the chain lists at most. */
  readonly listSize: number;
  /** Fewer holders than the list has room for, and a cap over this many USD for each: thinly held. Zero: off. */
  readonly maxCapPerHolder: number;
  /** The curve is asked when this many of the largest accounts… */
  readonly topAccounts: number;
  /** …hold at least this share of everything the listed accounts hold. */
  readonly topShare: number;
  /** A curve that opened above this many times the usual price… */
  readonly maxOpening: number;
  /** …and whose price paid-in money has moved less than this many times since never rose. */
  readonly minRise: number;
}

/** A curve's own account of its price: where it opened against the usual opening, and how far paid-in money has moved it since. */
export interface CurveStand {
  readonly openedAt: number;
  readonly risen: number;
}

const amountOf = (whole: string): number => {
  const n = Number(whole);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** How many of the listed accounts hold anything; an emptied account holds nothing. */
export function holdersOf(wholeAmounts: readonly string[]): number {
  return wholeAmounts.filter((a) => amountOf(a) > 0).length;
}

/**
 * Thinly held (the header): the list is not full, so it is every holder, and the cap is over
 * `maxCapPerHolder` for each. No holder at all listed is not a count but a read that found nothing,
 * and a cap nobody read is no cap: neither is a claim.
 */
export function thinlyHeld(wholeAmounts: readonly string[], capUsd: number | null, bars: Pick<UnboughtBars, 'listSize' | 'maxCapPerHolder'>): boolean {
  if (capUsd === null || bars.maxCapPerHolder <= 0) return false;
  const holders = holdersOf(wholeAmounts);
  if (holders === 0 || holders >= bars.listSize) return false;
  return capUsd > bars.maxCapPerHolder * holders;
}

/** Whether the largest `topAccounts` hold at least `topShare` of everything listed: a supply still nearly all in a few hands. */
export function topHeavy(wholeAmounts: readonly string[], bars: Pick<UnboughtBars, 'topAccounts' | 'topShare'>): boolean {
  const amounts = wholeAmounts.map(amountOf).sort((a, b) => b - a);
  const all = amounts.reduce((sum, a) => sum + a, 0);
  if (all <= 0) return false;
  const top = amounts.slice(0, bars.topAccounts).reduce((sum, a) => sum + a, 0);
  return top >= bars.topShare * all;
}

/** Never rose (the header): the curve opened above the usual price and still reads about what it opened at. Null — no curve to ask — is no claim. */
export function neverRose(curve: CurveStand | null, bars: Pick<UnboughtBars, 'maxOpening' | 'minRise'>): boolean {
  return curve !== null && curve.openedAt > bars.maxOpening && curve.risen < bars.minRise;
}
