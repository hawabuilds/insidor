/**
 * THE OWNER'S NAME FOR A NARRATIVE, ANY AGE — a new post that says the name the owner typed for a
 * narrative goes into that narrative, however long ago it started.
 *
 * The owner, 2026-11-22, after "Fat Lucia" (nine posts, each a different player's own screenshot of
 * Lucia made fat in GTA 6) had to be put together by hand: the any-age join (narrative-archive.ts)
 * links only the same video or a near-identical picture, and every screenshot is its own picture; the
 * judge names them all LUCIA, which hundreds of other GTA posts carry. So the next "fat Lucia" post
 * would stand alone again. The one thing that tells it apart is the name he gave the narrative. A post
 * whose words say "Fat Lucia" ("FAT LUCIA", "fat-lucia", "#FatLucia", "$FATLUCIA") is that meme.
 *
 * Why its own file and not a looser picture bar: a picture is evidence the meme is the same; a name
 * is a different kind of evidence, his own, and must stay as narrow as he typed it. The judge's names
 * never count here (LUCIA, CAT), only a title he wrote (`title_model = 'owner'`, 0130), and only
 * the whole of it, word for word in order (case and accents ignored, the words written together or
 * apart). One word alone is never enough (`ownerName.minWords`): "Fiona" or "Speed" is a kind of thing,
 * and one word is the magnet that folded 89 narratives into one "viral cat" story on 16-18 Oct. A
 * long title he typed as a description ("Brazil vs Egypt Meme War") is simply never said by a post,
 * and so never joins anything: the rule can only be as wide as the name.
 *
 * As the picture join: a group joins only when at least `ownerName.minShare` of its posts say the
 * name; a post he removed from a narrative, or kept apart from one of its posts, never joins it.
 *
 * Pure. The runner reads the owner's titles and asks this per pass, after the picture join, for the
 * groups and loose posts that join nothing else (work/narratives.ts).
 *
 * What breaks if changed carelessly: the boundary. Without it, "fat lucia" inside "fat luciano" would
 * join, and a short name would match inside other words.
 */

import type { Policy } from '@insidor/contracts/policy.ts';

/** An open narrative the owner named, with its posts. */
export interface OwnerNamed {
  readonly id: string;
  readonly title: string;
  readonly members: ReadonlySet<string>;
}

/** A new group, or a lone post, by its words. */
export interface NameCandidate {
  readonly key: string;
  readonly posts: readonly { readonly itemId: string; readonly text: string }[];
}

export interface NameJoin {
  readonly into: string;
  /** The candidate's posts that say the name. */
  readonly matched: readonly string[];
  readonly title: string;
}

/** Lower case, accents folded: "Lucía" and "LUCIA" are one word. */
const fold = (s: string): string => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

const escape = (w: string): string => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The name as a pattern, or null when it is too short to stand on its own: at least `minWords` words
 * and `minLetters` letters. Its words in order, written apart (any spaces, dashes, underscores, dots)
 * or together ("FatLucia"), never inside a longer word.
 */
export function ownerNamePattern(title: string, p: Policy): RegExp | null {
  const words = fold(title).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 0);
  const letters = words.reduce((n, w) => n + w.length, 0);
  if (words.length < p.narrative.ownerName.minWords || letters < p.narrative.ownerName.minLetters) return null;
  return new RegExp(`(?<![\\p{L}\\p{N}])${words.map(escape).join('[\\s\\-_.]*')}(?![\\p{L}\\p{N}])`, 'u');
}

/**
 * Which owner-named narrative each candidate joins, if any: the one whose name most of its posts say
 * (at least `minShare` of them), then the longer name (the more particular), then the bigger
 * narrative, then the id. A narrative whose id is the candidate's key is skipped, and a post already
 * in a narrative is not counted for it.
 */
export function ownerNameJoins(
  candidates: readonly NameCandidate[],
  named: readonly OwnerNamed[],
  blocked: (itemId: string, narrativeId: string) => boolean,
  p: Policy,
): ReadonlyMap<string, NameJoin> {
  const o = p.narrative.ownerName;
  const out = new Map<string, NameJoin>();
  if (!o.on) return out;
  const patterns = named.flatMap((n) => {
    const re = ownerNamePattern(n.title, p);
    return re === null ? [] : [{ n, re }];
  });
  if (patterns.length === 0) return out;
  for (const c of candidates) {
    if (c.posts.length === 0) continue;
    const texts = c.posts.map((x) => ({ itemId: x.itemId, text: fold(x.text) }));
    const hits = patterns.flatMap(({ n, re }) => {
      if (n.id === c.key) return [];
      const matched = texts.filter((x) => !n.members.has(x.itemId) && re.test(x.text) && !blocked(x.itemId, n.id)).map((x) => x.itemId);
      return matched.length > 0 && matched.length >= o.minShare * c.posts.length ? [{ n, matched }] : [];
    });
    const pick = hits.sort((x, y) => y.matched.length - x.matched.length || y.n.title.length - x.n.title.length || y.n.members.size - x.n.members.size || x.n.id.localeCompare(y.n.id))[0];
    if (pick !== undefined) out.set(c.key, { into: pick.n.id, matched: pick.matched, title: pick.n.title });
  }
  return out;
}
