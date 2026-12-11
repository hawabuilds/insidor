/**
 * ONE COIN FOR A NARRATIVE, ON EVERY ONE OF ITS POSTS (Policy.oneCoin.narrativeCoin, policy.v310; the owner,
 * 2026-12-10: "when a coin is for a narrative, it's matched to a post within that narrative, surely it should match
 * to all posts for that narrative").
 *
 * Two pure steps, run by the runner each time it judges a narrative (services/runner work/one-coin.ts):
 *
 *   `oneNarrativeCoin`  the narrative's coin: among the coin the rule picked for the narrative and the coins its posts
 *                    hold, the one worth most now — never simply the first found. $SUZY, 4 Dec: six posts held a
 *                    $130K SUZY while another SUZY reached $417K; $Singularity: the narrative held $SI ($123K) while
 *                    eight of its posts held $Singularity ($1.26M). The coin held stays until another is worth
 *                    `switchRatio` times it, so two coins trading level never flip every card each pass.
 *   `followsNarrative` whether a member post takes it.
 *
 * ★ ONLY A NARRATIVE ABOUT ONE SUBJECT. A coin is in the running only if it is tied (a candidate of the post, or its
 * pick) to at least `minPosts` of the narrative's posts and to `minShare` of those with any coin tied at all. A loose
 * bucket ("SpongeBob Face Edits") is many stories, and no one coin is tied across it: nothing is chosen and every post
 * keeps its own coin. Replayed 3-9 Dec over 484 narratives with a pick: 20% of the coined posts and three posts gave
 * Baby Hippo Suzy its $583K $Suzy on every post (its six $130K-SUZY posts fixed) and no post a smaller coin; 30% of
 * ALL posts never reached Suzy (34 posts, 25 with no coin tied), and the share of all posts would have.
 *
 * ★ A POST'S OWN PROOF STAYS, AND NEVER FOR A SMALLER COIN. A post a coin links, or whose stated name a coin carries,
 * keeps that coin: the creators pointed at that post. So does the owner's call, and a post the PvP race moved (its
 * coin is in the pool instead, so a passer worth most becomes the narrative's coin and every card follows it). And a
 * post whose own coin is worth at least the narrative's keeps it: "Elon Musk on Bitcoin" held a $38K $ELON on eight
 * posts while one post held a $106K one, and one coin per story must never mean a worse coin on a card.
 *
 * An unread cap is never ranked as $0 and never wins: a coin with no reading cannot be "worth most now".
 *
 * What breaks if changed carelessly: `minPosts`. The share is over the posts with a coin tied, so without the floor a
 * one- or two-post corner of a loose bucket would carry its coin onto every post of the bucket.
 */

export interface NarrativeMember {
  readonly itemId: string;
  /** The post's held coin, or null when it holds none (waiting, none, no row). */
  readonly own: string | null;
  /** The ties that found the post's own coin ('link', 'name_stated', …); empty when unknown. */
  readonly ownTies: readonly string[];
  /** Every coin tied to the post (its candidates). */
  readonly tied: ReadonlySet<string>;
  /** The owner called a coin on this post, or the PvP race moved its pick: it keeps its own. */
  readonly keepsOwn: boolean;
}

export interface NarrativeCoinBars {
  readonly minShare: number;
  readonly minPosts: number;
  /** A narrative with more posts than this is a topic the grouper gathered, not one subject: it has no one coin. */
  readonly maxPosts: number;
  readonly switchRatio: number;
}

/** The ties by which the creators pointed at this very post: it keeps its own coin. */
const OWN_PROOF: ReadonlySet<string> = new Set(['link', 'name_stated']);

/**
 * The narrative's coin: of `judged` (the rule's pick for the narrative) and the members' own coins, those tied to at
 * least `minPosts` posts and `minShare` of the posts with any coin tied, the one with the highest cap now; `held` (the
 * narrative's coin before) stays unless the best is `switchRatio` times its cap. Null: no coin is tied widely enough,
 * or none has a cap, or the narrative is over `maxPosts` posts (a topic such as a game, whose posts keep their own coins).
 */
export function oneNarrativeCoin(
  members: readonly NarrativeMember[],
  judged: string | null,
  held: string | null,
  capOf: (address: string) => number | null,
  bars: NarrativeCoinBars,
): string | null {
  if (members.length > bars.maxPosts) return null;
  const coined = members.filter((m) => m.own !== null || m.tied.size > 0).length;
  if (coined === 0) return null;
  const pool = new Set<string>([...(judged === null ? [] : [judged]), ...members.flatMap((m) => (m.own === null ? [] : [m.own]))]);
  const posts = (a: string): number => members.filter((m) => m.own === a || m.tied.has(a)).length;
  const ranked = [...pool]
    .filter((a) => posts(a) >= bars.minPosts && posts(a) >= bars.minShare * coined)
    .map((a) => ({ a, cap: capOf(a) }))
    .filter((x): x is { a: string; cap: number } => x.cap !== null && Number.isFinite(x.cap) && x.cap > 0)
    .sort((x, y) => y.cap - x.cap || x.a.localeCompare(y.a));
  const best = ranked[0];
  if (best === undefined) return null;
  const keep = held === null ? undefined : ranked.find((x) => x.a === held);
  if (keep !== undefined && best.cap < bars.switchRatio * keep.cap) return keep.a;
  return best.a;
}

/**
 * Whether a member post takes the narrative's coin: never over its own proof, the owner's call or the race, and never
 * in place of a coin of its own worth at least as much (an unread cap of its own gives way; the narrative's was read).
 */
export function followsNarrative(m: NarrativeMember, coin: string, capOf: (address: string) => number | null): boolean {
  if (m.own === coin || m.keepsOwn) return false;
  if (m.own === null) return true;
  if (m.ownTies.some((t) => OWN_PROOF.has(t))) return false;
  const mine = capOf(m.own);
  const theirs = capOf(coin);
  return !(mine !== null && theirs !== null && mine >= theirs);
}
