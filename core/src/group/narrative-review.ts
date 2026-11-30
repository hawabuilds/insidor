/**
 * A NARRATIVE READ WHOLE, BY CHARACTER AND EVENT (Policy.narrative.review, policy.v278) — the decisions
 * around the model's reading, never the reading itself.
 *
 * The owner, 2026-11-30: narratives "not ripping the characters correctly", "multiple narratives for
 * something that should be one", "it should be by character and event". The grouping links posts two at
 * a time; this is the first step that looks at a narrative's posts together. A model (services/runner
 * work/narrative-review.ts) names the character and the event and lists the posts about something else;
 * what follows from its answer is decided here:
 *
 *   which posts it reads   a few posts already read in (the most seen: they show the model what the
 *                          narrative is) and then the posts never read, most seen first, up to one
 *                          call's worth. A big narrative is read over several passes, each post once.
 *   what leaves            only a post read this time and called an outlier — never an anchor (it was
 *                          read in already), never a post the owner added or called a meme. ★ An answer
 *                          calling EVERY post an outlier keeps them all: it found nothing shared, which is
 *                          a reason to hide the narrative, not to empty it.
 *   hidden                 news, or fewer than `narrative.minPosts` posts left; never one a coin that ran
 *                          stands on or one the owner called on (`spared`).
 *   which pairs are asked  two narratives sharing a distinctive word of their characters (a name, not
 *                          "leopard" or "cat"), the closest few per narrative, each pair once. The model
 *                          then decides character AND event; a shared word only earns the question.
 *
 * Pure: the runner reads, asks and writes.
 *
 * What breaks if changed carelessly: the pair rule. A shared generic word (a kind of animal, "meme",
 * "viral") pairs every narrative of that kind, and each pair is a paid question; a name shared is rare.
 */

import type { Policy } from '@insidor/contracts/policy.ts';

export interface ReviewMember {
  readonly itemId: string;
  /** Its views as last read; null when never read (sorted after every post that has some). */
  readonly reach: number | null;
}

/** The posts one review reads: anchors already read in, then posts never read. */
export function reviewBatch(members: readonly ReviewMember[], readIn: ReadonlySet<string>, read: ReadonlySet<string>, p: Policy): { readonly anchors: readonly string[]; readonly fresh: readonly string[] } {
  const r = p.narrative.review;
  const byReach = (a: ReviewMember, b: ReviewMember) => (b.reach ?? -1) - (a.reach ?? -1) || a.itemId.localeCompare(b.itemId);
  const anchors = members.filter((m) => readIn.has(m.itemId)).sort(byReach).slice(0, r.anchors).map((m) => m.itemId);
  const fresh = members.filter((m) => !read.has(m.itemId)).sort(byReach).slice(0, Math.max(0, r.postsPerCall - anchors.length)).map((m) => m.itemId);
  return { anchors, fresh };
}

/**
 * The read posts' verdicts from the model's outlier list (by post id). `kept` are the posts that never
 * leave (the owner's adds and his "Is a meme"). Every post read calling out: none leaves (see the header).
 */
export function reviewVerdicts(fresh: readonly string[], anchors: readonly string[], outliers: ReadonlySet<string>, kept: ReadonlySet<string>): { readonly in: readonly string[]; readonly out: readonly string[] } {
  const out = fresh.filter((id) => outliers.has(id) && !kept.has(id));
  if (anchors.length === 0 && out.length === fresh.length) return { in: [...fresh], out: [] };
  const gone = new Set(out);
  return { in: fresh.filter((id) => !gone.has(id)), out };
}

/** Whether the tab hides the narrative, and why. `found` false: the model found nothing the posts share. */
export function reviewHidden(input: { readonly kind: 'meme' | 'news' | null; readonly remaining: number; readonly found: boolean; readonly spared: boolean }, p: Policy): 'news' | 'too_few' | null {
  if (input.spared) return null;
  if (p.narrative.review.hideNews && input.kind === 'news') return 'news';
  if (input.remaining < p.narrative.minPosts || !input.found) return 'too_few';
  return null;
}

/** A character's distinctive words: letters and digits of any script, long enough, not a kind of thing. */
export function characterWords(character: string | null, p: Policy): ReadonlySet<string> {
  if (character === null) return new Set();
  const m = p.narrative.review.merge;
  const generic = new Set(m.genericWords);
  const words = character.toLowerCase().normalize('NFKC').split(/[^\p{L}\p{N}]+/u).filter((w) => w !== '');
  /* A word of a script without spaces (攀豹豹) is a whole name: its length in letters is not comparable. */
  return new Set(words.filter((w) => !generic.has(w) && (w.length >= m.minWordChars || /[^\p{Script=Latin}\p{N}]/u.test(w))));
}

export interface MergeSubject {
  readonly id: string;
  readonly character: string | null;
  readonly event: string | null;
  readonly title: string | null;
  readonly newestPostAtMs: number | null;
  readonly firstShownAtMs: number | null;
}

export interface MergePair {
  /** The narrative that moves (the newer). */
  readonly from: string;
  /** The one it moves into (the older, or the one the owner called on). */
  readonly into: string;
  readonly shared: readonly string[];
}

export const pairId = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);

/**
 * The pairs to ask this pass: each of `focus` against every other subject within `merge.lookbackMs` of it,
 * sharing a distinctive character word; the closest `perNarrative` each (most shared character words, then
 * event and title words); never a pair already asked, never two narratives the owner called on; at most
 * `perPass`. The older is kept; a narrative the owner called on is only ever kept.
 */
export function mergeCandidates(focus: readonly string[], subjects: readonly MergeSubject[], asked: ReadonlySet<string>, ownerCalled: ReadonlySet<string>, p: Policy): readonly MergePair[] {
  const m = p.narrative.review.merge;
  if (!m.on) return [];
  const byId = new Map(subjects.map((s) => [s.id, s] as const));
  const chars = new Map(subjects.map((s) => [s.id, characterWords(s.character, p)] as const));
  const more = new Map(subjects.map((s) => [s.id, characterWords(`${s.event ?? ''} ${s.title ?? ''}`, p)] as const));
  const older = (a: MergeSubject, b: MergeSubject): boolean => (a.firstShownAtMs ?? Infinity) < (b.firstShownAtMs ?? Infinity) || ((a.firstShownAtMs ?? Infinity) === (b.firstShownAtMs ?? Infinity) && a.id < b.id);
  const seen = new Set<string>();
  const out: { pair: MergePair; shared: number; extra: number }[] = [];
  for (const id of focus) {
    const x = byId.get(id);
    const cx = chars.get(id);
    if (x === undefined || cx === undefined || cx.size === 0) continue;
    const near: { y: MergeSubject; shared: string[]; extra: number }[] = [];
    for (const y of subjects) {
      if (y.id === x.id || asked.has(pairId(x.id, y.id)) || seen.has(pairId(x.id, y.id))) continue;
      if (ownerCalled.has(x.id) && ownerCalled.has(y.id)) continue;
      if (x.newestPostAtMs !== null && y.newestPostAtMs !== null && Math.abs(x.newestPostAtMs - y.newestPostAtMs) > m.lookbackMs) continue;
      const shared = [...cx].filter((w) => chars.get(y.id)?.has(w) === true);
      if (shared.length === 0) continue;
      const extra = [...(more.get(x.id) ?? [])].filter((w) => more.get(y.id)?.has(w) === true).length;
      near.push({ y, shared, extra });
    }
    near.sort((a, b) => b.shared.length - a.shared.length || b.extra - a.extra || a.y.id.localeCompare(b.y.id));
    for (const n of near.slice(0, m.perNarrative)) {
      seen.add(pairId(x.id, n.y.id));
      const keepX = ownerCalled.has(x.id) || (!ownerCalled.has(n.y.id) && older(x, n.y));
      out.push({ pair: { from: keepX ? n.y.id : x.id, into: keepX ? x.id : n.y.id, shared: n.shared }, shared: n.shared.length, extra: n.extra });
    }
  }
  return out.sort((a, b) => b.shared - a.shared || b.extra - a.extra || a.pair.from.localeCompare(b.pair.from)).slice(0, m.perPass).map((o) => o.pair);
}
