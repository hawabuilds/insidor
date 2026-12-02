/**
 * WHETHER AN OLDER COIN MAY STAND ON A NEW POST'S CARD, and which narrative's coin a post's picture names.
 *
 * Two corrections of the owner's on one day (2026-12-02) are one question asked from two sides:
 *
 *   missed   a new post of a recurring character ($hello's CGI man as "4ねにちわ") said "no coin" while
 *            the character's coin, made two weeks before, was trading at $300k
 *   wrong    a coin made a month before for Elon's first "Starlink saves lives" ($JAMES) stood on his
 *            second, carried by the owner's confirmation on the first, with no market left at all
 *
 * A coin launched before the post was not made for it. It can still be the post's subject's coin, and
 * then it belongs on the card — but only while there is a market to buy into. So an older coin stands
 * only while ALIVE (`olderCoinVerdict`): its newest reading recent enough and over the bars. A coin
 * launched with the post or after it is not an older coin and is not judged here (`made_with_post`):
 * whatever put it on the card decides it, as before.
 *
 * ★ UNREAD IS NOT ALIVE. A coin whose newest reading is older than `aliveWithinMs` may be trading or may
 * be gone; we cannot tell, so the card does not offer it. The verdict says which (`unread` beside
 * `dead`) so a caller and its tests can tell the two apart; neither ever reaches the wire.
 *
 * ★ THE SAME CHARACTER, ASKED AND NEVER DENIED (`characterCoin`). The same-character question (the open
 * model, live joins and the nightly lesson alike) is the one stored fact that ties a post's picture to
 * a narrative's character in a new scene. A narrative counts for a post when at least one of its
 * pictures was answered "yes" and none "no" or "unsure"; the post's coin is that narrative's coin when
 * every narrative that counts has the same one. Two narratives with two coins is a question we cannot
 * answer, and the answer is none.
 *
 * Pure: the readings, the answers and the narratives' coins are read by the caller (services/project
 * older-on-card.ts). Its own file because both the story coin and the character coin read the same
 * verdict, and a second copy of "alive" would let the two drift into showing different dead coins.
 *
 * What breaks if changed carelessly: the launch lead. Measured from the post minus `launchLeadMs`, the
 * one-coin rule's own lead (a coin minted in the minutes before a post is often made for it); moved, a
 * coin made for the post would be judged as an older one and disappear while it waits for a reading.
 */

/** The newest reading we hold for a coin, as the verdict needs it; an unknown number is null, never zero. */
export interface OlderCoinReading {
  readonly takenAtMs: number;
  readonly capUsd: number | null;
  readonly liquidityUsd: number | null;
}

export interface OlderCoinBars {
  readonly aliveWithinMs: number;
  readonly minCapUsd: number;
  readonly minLiquidityUsd: number;
  /** The one-coin rule's launch lead: a coin minted this long before the post or later was made with it. */
  readonly launchLeadMs: number;
}

/**
 *   made_with_post   launched at or after the post less the lead: not an older coin
 *   alive            older (or launched at an unknown time), read recently, over the bars
 *   dead             older, read recently, and the reading is under a bar or has no market
 *   unread           older, and no reading inside `aliveWithinMs`
 */
export type OlderCoinVerdict = 'made_with_post' | 'alive' | 'dead' | 'unread';

export function olderCoinVerdict(
  coin: { readonly launchedAtMs: number | null; readonly reading: OlderCoinReading | null },
  postedAtMs: number | null,
  nowMs: number,
  bars: OlderCoinBars,
): OlderCoinVerdict {
  if (coin.launchedAtMs !== null && postedAtMs !== null && coin.launchedAtMs >= postedAtMs - bars.launchLeadMs) return 'made_with_post';
  const r = coin.reading;
  if (r === null || nowMs - r.takenAtMs > bars.aliveWithinMs) return 'unread';
  if (r.capUsd === null || r.capUsd < bars.minCapUsd) return 'dead';
  /* A coin on its curve has no pool and no liquidity to read: that is not a thin pool. */
  if (r.liquidityUsd !== null && r.liquidityUsd < bars.minLiquidityUsd) return 'dead';
  return 'alive';
}

/** Whether a coin with this verdict may stand on the card: one made with the post, or an older one alive. */
export const standsOnCard = (v: OlderCoinVerdict): boolean => v === 'made_with_post' || v === 'alive';

/** One stored answer to the same-character question about the post's picture and a picture of a narrative. */
export interface CharacterAnswer {
  readonly narrativeId: string;
  readonly answer: 'yes' | 'no' | 'unsure';
}

/**
 * The coin a post's picture names through the narratives whose character it was said to be: the
 * narratives with a "yes" and no other answer, and their coins (`coinOf`: each narrative's picked coin;
 * a narrative with none says nothing about a coin). Null when no narrative with a coin counts, or when
 * those that count name two coins.
 */
export function characterCoin(answers: readonly CharacterAnswer[], coinOf: ReadonlyMap<string, string>): string | null {
  const byNarrative = new Map<string, { yes: number; other: number }>();
  for (const a of answers) {
    const n = byNarrative.get(a.narrativeId) ?? { yes: 0, other: 0 };
    if (a.answer === 'yes') n.yes += 1;
    else n.other += 1;
    byNarrative.set(a.narrativeId, n);
  }
  const coins = new Set<string>();
  for (const [id, n] of byNarrative) {
    if (n.yes === 0 || n.other > 0) continue;
    const coin = coinOf.get(id);
    if (coin !== undefined) coins.add(coin);
  }
  return coins.size === 1 ? [...coins][0] ?? null : null;
}
