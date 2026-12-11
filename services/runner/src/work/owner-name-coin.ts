/**
 * THE OWNER'S COIN FOR A NAME: a subject the owner has named one coin for, for every post about it.
 *
 * The owner, 2026-11-18, over a $GTA6 volume bot (A4BeF) that held 256 GTA posts: "this is the only legit
 * gta coin BsbsB3WLq7vbY5En3MBCAsTrcwaCxNKY2Mp5pGuLpump that should be matched to gta posts". GTA posts arrive
 * every hour and dozens of GTA6 / GTA VI coins launch with them; the rule's name ties and trade strength
 * cannot tell the one real coin from a fresh copy or a painted chart, and the owner can. So for a name on this
 * list his coin is every such post's and narrative's pick, ahead of every rule — the same standing as his coin
 * call on one post, given once for the whole name.
 *
 * How it reaches the pick, in one-coin.ts:
 *   - a post whose judge or namer names one of these names gets the owner's coin as a candidate (`ownerRow`);
 *   - every judgement of a post or narrative — the pass's decision, the sweeps, the waiting sweep — goes
 *     through `withOwnerCoin`: where the owner's coin is a candidate of at least half the subject's posts,
 *     it is the pick, and nothing else is judged;
 *   - the bundle and volume-bot gate, the judge's "no", the early pick and the hand-over never move it.
 * A post the owner made his own coin call on keeps that call: a call on one post is more specific than this.
 *
 * Its own file, in the runner and not in policy: a coin address is a chain's word, which contracts/ and core/
 * must never carry (check-vocabulary), and this is the owner's word on a coin, not a tunable bar.
 *
 * What breaks if changed carelessly: the name match. It is exact on the normalised name (letters and digits
 * only), never a prefix: "gta" alone would pull in every name that starts with it. A name in another script
 * (パンチ) has no Latin letters to keep, so it is matched on its own NFKC form (`scriptNames`); `normalName` is
 * left as it was, so no name already on the list reads differently.
 */

import type { OneCoinOutcome } from '@insidor/core';
import type { CandidateRow, StoredPick } from '@insidor/store';

interface OwnerNameCoin {
  /** The coin, the owner's word. */
  readonly address: string;
  /** Normalised names (lowercase letters and digits only) a post must be named by. */
  readonly names: ReadonlySet<string>;
  /** Names in another script, as `scriptName` writes them. */
  readonly scriptNames?: ReadonlySet<string>;
  /** Names that reach the coin only as the post's main name (its first): a word other subjects borrow as a nickname. */
  readonly mainNames?: ReadonlySet<string>;
  /** Names that keep the coin off a post whatever else it is named: another subject told under the same word. */
  readonly notNames?: ReadonlySet<string>;
}

const VERSIONS = ['', '5', '6', 'v', 'vi'];
/* The owner, 2026-11-18: $GTA "GTA memes" is the only real GTA coin. */
const GTA: OwnerNameCoin = {
  address: 'BsbsB3WLq7vbY5En3MBCAsTrcwaCxNKY2Mp5pGuLpump',
  names: new Set(['gta', 'grandtheftauto'].flatMap((n) => VERSIONS.map((v) => n + v))),
};

/* The owner, 2026-12-11: "every punch related post should match to NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump"
   ($Punch パンチ, launched 5 Feb, $5.5M that day): Punch himself, the Ichikawa zoo's macaque. Read off the judge's
   names for the 30 days to 11 Dec (53 posts reach him):
   - "punch" alone only as the post's MAIN name. As a second name it is how other animals are sold as "the next
     Punch" (a dwarf goat, a leopard, $RIKU on its own coin): every such post carried a bare PUNCH among its others.
   - `notNames`: Punch the cat (CNN's cat-rescue story, PUNCHCAT/CATRANCH, five posts named PUNCH) and the "Punch 2.0"
     tiger (PUNCH2) are named PUNCH first and are not him.
   Left out on purpose: NEXTPUNCH, CHINESEPUNCH (Mǎng Xiǎo Liù, own coin), PUNCHZOO (a new animal at his zoo is its own
   subject), PUNCHINGCAT, DRAGONPUNCH, PUNCHLINE. */
const PUNCH: OwnerNameCoin = {
  address: 'NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump',
  names: new Set(['punchmonkey', 'punchthemonkey', 'punchkun', 'punchchan', 'punchmacaque', 'punchbabymonkey', 'punchthebabymonkey', 'ganbarepunch', 'ichikawapunch']),
  scriptNames: new Set(['パンチ', 'パンチくん', 'パンチ君', 'パンチちゃん', 'がんばれパンチ']),
  mainNames: new Set(['punch']),
  notNames: new Set(['punch2', 'punch20', 'nextpunch', 'punchcat', 'punchkitten', 'catranch', 'punchingcat']),
};

export const OWNER_NAME_COINS: readonly OwnerNameCoin[] = [GTA, PUNCH];

const OWNER_ADDRESSES: ReadonlySet<string> = new Set(OWNER_NAME_COINS.map((c) => c.address));

/** A name with case, spaces, the ticker's "$" and accents taken off. */
export const normalName = (n: string): string => n.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g, '');

/** A name in its own script: compatibility forms folded (half-width kana), case, spaces, "$" and "#" taken off. */
export const scriptName = (n: string): string => n.normalize('NFKC').toLowerCase().replace(/[\s$#＃・]/gu, '');

/** Whether this coin is one the owner named for a subject. */
export const isOwnerCoin = (address: string): boolean => OWNER_ADDRESSES.has(address);

/**
 * The owner's coin for a post named by these names, or null. The first name is the post's main one (the judge's
 * proposed name, as the store lists them), which alone can reach a coin by its `mainNames`.
 */
export function ownerCoinFor(names: readonly string[]): string | null {
  const ns = names.map(normalName);
  const ss = names.map(scriptName);
  const main = ns[0] ?? '';
  return OWNER_NAME_COINS.find((c) => {
    if (c.notNames !== undefined && ns.some((n) => c.notNames!.has(n))) return false;
    return ns.some((n) => c.names.has(n)) || (c.scriptNames !== undefined && ss.some((n) => c.scriptNames!.has(n))) || (c.mainNames?.has(main) ?? false);
  })?.address ?? null;
}

/** The candidate row that puts the owner's coin before a post (path `existing`: it launched long before). */
export function ownerRow(itemId: string, address: string, nowMs: number): CandidateRow {
  return { itemId, address, path: 'existing', evidence: { ties: ['existing'], owner: true, capUsd: null, launchedAfterMs: null }, launchedAtMs: null, foundAtMs: nowMs };
}

/**
 * The owner's coin for a subject's candidate rows: the one carried by at least half its posts, or null.
 * A post's rows are all its own (one post of one); a narrative's are its members'.
 */
export function ownerCoinOf(rs: readonly CandidateRow[]): string | null {
  const posts = new Set(rs.map((r) => r.itemId));
  if (posts.size === 0) return null;
  for (const c of OWNER_NAME_COINS) {
    const carrying = new Set(rs.filter((r) => r.address === c.address).map((r) => r.itemId));
    if (carrying.size * 2 >= posts.size) return c.address;
  }
  return null;
}

/**
 * A judge with the owner's coin first: where `ownerCoinOf` names one, the pick is it, held since it was
 * first picked; otherwise the judge as it was. The basis is the judge's own, so the card reads the same.
 */
/** A judgement of a subject's candidate rows, with whatever facts the caller hands over. */
export type Judge<X> = (rs: readonly CandidateRow[], prev: StoredPick | undefined, facts?: X) => OneCoinOutcome;

export function withOwnerCoin<X>(judge: Judge<X>, now: number): Judge<X> {
  return (rs, prev, facts) => {
    const own = ownerCoinOf(rs);
    const o = judge(rs, prev, facts);
    if (own === null) return o;
    const basis = o.kind === 'none' ? 'market_readings' : o.basis;
    const sinceMs = prev?.outcome === 'picked' && prev.address === own ? prev.decidedAtMs : now;
    return { kind: 'picked', address: own, sinceMs, confirmed: true, handedOverFrom: null, underShareSinceMs: null, basis, standings: [] };
  };
}
