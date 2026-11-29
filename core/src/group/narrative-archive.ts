/**
 * EVERY NARRATIVE, ANY AGE — a new post of a meme we already have a narrative for goes into that
 * narrative, however long ago it started.
 *
 * The owner, 2026-11-22, after the cat in the red striped tie came back as four narratives (16 Oct,
 * 25 Oct, 17 Nov, 21 Nov) and fifteen of its posts in none: "there shouldn't be a cut-off for a post
 * entering a particular narrative. A narrative could have started a couple of months ago, and the
 * post needs to go to that same narrative." The regroup (narrative.ts) sees only the last
 * `narrative.windowMs` of posts, so a meme quiet for two days had no post left to link a new one to:
 * the new posts made a second narrative, and a lone new post (no other post of it within the gap)
 * was in none at all. Measured 22 Nov: 77 of the last three days' good posts in no narrative, and 68
 * of the last 40 days' new narratives, carried an older narrative's own picture or video.
 *
 * What may link across any age is only what the subject rule (policy.v242, narrative.ts
 * `sharedDetail`) already counts as THE SAME CHARACTER OR MEME, made stricter for the distance:
 *
 *   the same video     the same uploaded video (the platform adapter's key), as `narrative.sameVideo`
 *   the same picture   picture vectors at least `archive.pictureBar` alike — over the window's
 *                      `subject.pictureLikely`, because across weeks a near-miss has had time to be
 *                      another story's stock picture (measured: 0.946-0.954 held an anteater and a
 *                      hack, two Elon stories; from 0.97 up, the same meme)
 *
 * Never meaning, never a shared topic word, never a name alone: those are what folded 89 narratives
 * into one "viral cat" story on 16-18 Oct, and the post vectors that would confirm a name are kept
 * only three days (store post-embeddings.ts).
 *
 * ★ HALF OF A GROUP, NOT ONE POST OF IT. A new group joins a narrative only when at least
 * `archive.minShare` of its posts carry that narrative's picture or video. One stock picture in a
 * group of 24 (the Creation of Adam under a Bitcoin crash) is that post's, not the group's. A lone
 * post is its own whole group. A group carried by only half its posts (one of two)
 * needs its picture at `archive.halfPictureBar`: measured over every narrative on 22 Nov, eight of the
 * eleven such merges under 0.99 were another story's picture.
 *
 * Pure. The runner holds every open narrative's pictures and videos (work/narrative-archive.ts) and
 * asks this per pass; tools/narrative-archive.ts runs the same rule once over every narrative already
 * made, newer into older.
 *
 * ★ THE SAME CHARACTER, ASKED (policy.v264 `archive.character`). Under the bar, a candidate whose picture
 * is at least `character.floor` alike to a narrative's may still be the same made-up character in a new
 * scene; `characterAsks` says which pairs to put to the open model, `characterJoins` turns its yeses into
 * joins. The model, not the likeness, decides; real people never count (prompts same-character.txt).
 *
 * What breaks if changed carelessly: the bar and the share. Lowered, an old narrative becomes a
 * magnet for every post that reuses a common picture, and nothing ever leaves it on its own.
 */

import type { Policy } from '@insidor/contracts/policy.ts';

/** One post as the archive holds it: its first picture's unit vector and its uploaded video's key. */
export interface ArchivePost {
  readonly itemId: string;
  readonly picture: ArrayLike<number> | null;
  readonly video: string | null;
}

/** A post of an open narrative, stamped with when the archive took it (`seq`, rising). */
export interface ArchiveEntry extends ArchivePost {
  readonly seq: number;
}

/** An open narrative: the posts it is matched by (deduplicated pictures, every video) and all its posts. */
export interface ArchiveNarrative {
  readonly id: string;
  readonly entries: readonly ArchiveEntry[];
  readonly members: ReadonlySet<string>;
}

/** A new group, or a lone post, the regroup made this pass. */
export interface ArchiveCandidate {
  readonly key: string;
  readonly posts: readonly ArchivePost[];
  /**
   * The archive's entries up to this seq were already compared with these posts and matched none:
   * only newer ones are compared now (a lone post is asked every pass while it is in the window). -1: all.
   */
  readonly since: number;
}

export interface ArchiveJoin {
  readonly into: string;
  /** The candidate's posts that carry the narrative's picture or video (or, for `character`, the post the model said yes for). */
  readonly matched: readonly string[];
  readonly how: 'video' | 'picture' | 'character';
  /** The best picture likeness among them; 1 for a video. */
  readonly score: number;
}

const dot = (a: ArrayLike<number>, b: ArrayLike<number>): number => {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) s += (a[i] ?? 0) * (b[i] ?? 0);
  return s;
};

/** How a post links to an entry: the same video, or a picture at the bar; null for neither. */
function linkOf(post: ArchivePost, entry: ArchiveEntry, p: Policy): { how: 'video' | 'picture'; score: number } | null {
  if (post.video !== null && post.video === entry.video) return { how: 'video', score: 1 };
  if (post.picture === null || entry.picture === null) return null;
  const s = dot(post.picture, entry.picture);
  return s >= p.narrative.archive.pictureBar ? { how: 'picture', score: s } : null;
}

/**
 * Which open narrative each candidate joins, if any: the one most of its posts link to (at least
 * `minShare` of them), then the closest picture, then the bigger narrative, then the id. `blocked`
 * is the owner's word — a post he removed from a narrative, or kept apart from one of its posts,
 * never links to it. A narrative whose id is a candidate's key (a group already in it) is skipped.
 */
export function archiveJoins(
  candidates: readonly ArchiveCandidate[],
  archive: readonly ArchiveNarrative[],
  blocked: (itemId: string, narrativeId: string) => boolean,
  p: Policy,
): ReadonlyMap<string, ArchiveJoin> {
  const a = p.narrative.archive;
  const out = new Map<string, ArchiveJoin>();
  if (!a.on) return out;
  /* The videos by key, so a video post finds its narratives without a scan. */
  const byVideo = new Map<string, Set<string>>();
  for (const n of archive) for (const e of n.entries) if (e.video !== null) byVideo.set(e.video, (byVideo.get(e.video) ?? new Set()).add(n.id));
  const sizeOf = new Map(archive.map((n) => [n.id, n.members.size] as const));
  for (const c of candidates) {
    if (c.posts.length === 0) continue;
    const hits = new Map<string, { matched: Set<string>; how: 'video' | 'picture'; score: number }>();
    for (const post of c.posts) {
      for (const n of archive) {
        if (n.id === c.key || n.members.has(post.itemId)) continue;
        let best: { how: 'video' | 'picture'; score: number } | null = null;
        if (post.video !== null && (byVideo.get(post.video)?.has(n.id) ?? false)) {
          /* A video is compared whatever its seq: the lookup is free, and a re-check never adds a wrong link. */
          best = { how: 'video', score: 1 };
        } else if (post.picture !== null) {
          for (const e of n.entries) {
            if (e.seq <= c.since) continue;
            const l = linkOf(post, e, p);
            if (l !== null && (best === null || l.score > best.score)) best = l;
          }
        }
        if (best === null || blocked(post.itemId, n.id)) continue;
        const h = hits.get(n.id) ?? { matched: new Set<string>(), how: best.how, score: 0 };
        h.matched.add(post.itemId);
        if (best.score > h.score) h.score = best.score;
        if (best.how === 'video') h.how = 'video';
        hits.set(n.id, h);
      }
    }
    const pick = [...hits]
      .filter(([, h]) => h.matched.size >= a.minShare * c.posts.length)
      /* ★ Carried by only half the group (no more): the picture must be `halfPictureBar` alike. One post of
         two at 0.977-0.985 was a hot dog under the McRib, a trillion-dollar coin under the national debt. */
      .filter(([, h]) => h.how === 'video' || h.matched.size > a.minShare * c.posts.length || h.score >= a.halfPictureBar)
      .sort((x, y) => y[1].matched.size - x[1].matched.size || y[1].score - x[1].score || (sizeOf.get(y[0]) ?? 0) - (sizeOf.get(x[0]) ?? 0) || x[0].localeCompare(y[0]))[0];
    if (pick === undefined) continue;
    out.set(c.key, { into: pick[0], matched: c.posts.map((x) => x.itemId).filter((id) => pick[1].matched.has(id)), how: pick[1].how, score: pick[1].score });
  }
  return out;
}

/* ── the same character in a new scene (policy.v264 `archive.character`) ── */

/**
 * One question for the open model: is the post's picture the same made-up character as the narrative
 * picture `entryId`'s? `score` is the two pictures' likeness (for a second picture, the first's: the
 * narrative's rank); `key` the candidate's.
 */
export interface CharacterAsk {
  readonly key: string;
  readonly postId: string;
  readonly narrativeId: string;
  readonly entryId: string;
  readonly score: number;
}

/** The asked pair's id: one post against one picture of one narrative is asked once. */
export const characterAskId = (postId: string, narrativeId: string, entryId: string): string => `${postId}|${narrativeId}|${entryId}`;

/**
 * ★ WHICH CANDIDATES ASK THE MODEL, AND ABOUT WHICH NARRATIVES. A picture vector reads the whole scene,
 * so the same made-up character in a new scene ($hello's CGI man in a watermelon suit, by a river, in a
 * kitchen) is 0.63-0.90 alike to its narrative's pictures and never reaches `pictureBar`. A candidate
 * that joined nothing by picture or video (`joined` holds those keys) asks about the
 * `narrativesPerPost` narratives its pictures are most alike to, from `floor` up to `pictureBar` — the
 * likeness of a narrative is its best entry against the candidate's best post — closest first. A
 * candidate any of whose posts is at the bar with a narrative asks nothing: that is a picture join's
 * call, and the archive rule already made it. Pairs `asked` before, the owner's blocks, a narrative the
 * post is in and the candidate's own narrative are never asked. Pure: the runner asks and caps.
 *
 * ★ A SECOND PICTURE, WHEN THE NARRATIVE HAS ONE. When the narrative keeps another picture the same post
 * is also in the band with, that one is asked too, and the join needs both yeses: one odd post of a
 * narrative (a hippo poster kept in a Jensen narrative) must not pull posts in on its own.
 */
export function characterAsks(
  candidates: readonly ArchiveCandidate[],
  archive: readonly ArchiveNarrative[],
  joined: ReadonlySet<string>,
  blocked: (itemId: string, narrativeId: string) => boolean,
  asked: (askId: string) => boolean,
  p: Policy,
): readonly CharacterAsk[] {
  const a = p.narrative.archive;
  const c = a.character;
  if (!a.on || !c.on) return [];
  const out: CharacterAsk[] = [];
  for (const cand of candidates) {
    if (joined.has(cand.key) || cand.posts.length === 0) continue;
    const best = new Map<string, { postId: string; entryId: string; score: number; second: string | null }>();
    let atBar = false;
    for (const post of cand.posts) {
      if (post.picture === null) continue;
      for (const n of archive) {
        if (n.id === cand.key || n.members.has(post.itemId)) continue;
        const scored: { id: string; s: number }[] = [];
        for (const e of n.entries) {
          if (e.picture === null) continue;
          const s = dot(post.picture, e.picture);
          if (s >= a.pictureBar) atBar = true;
          scored.push({ id: e.itemId, s });
        }
        scored.sort((x, y) => y.s - x.s || x.id.localeCompare(y.id));
        const top = scored[0];
        const held = best.get(n.id);
        if (top === undefined || (held !== undefined && top.s <= held.score)) continue;
        const next = scored[1];
        best.set(n.id, { postId: post.itemId, entryId: top.id, score: top.s, second: next !== undefined && next.s >= c.floor ? next.id : null });
      }
    }
    if (atBar) continue;
    const ranked = [...best]
      .filter(([id, b]) => b.score >= c.floor && b.score < a.pictureBar && !blocked(b.postId, id))
      .sort((x, y) => y[1].score - x[1].score || x[0].localeCompare(y[0]))
      .slice(0, c.narrativesPerPost);
    for (const [id, b] of ranked) {
      const entries = b.second === null ? [b.entryId] : [b.entryId, b.second];
      /* A pair settled as no or unsure settles the narrative: its other picture is not asked. */
      if (entries.some((e) => asked(characterAskId(b.postId, id, e)))) continue;
      for (const e of entries) out.push({ key: cand.key, postId: b.postId, narrativeId: id, entryId: e, score: b.score });
    }
  }
  return out;
}

/**
 * The joins the model's answers make: each candidate joins the closest narrative whose every asked
 * picture it was told "yes" about, its whole group with it (the group's posts already share one
 * subject). Only "yes" joins: "no", "unsure" and no answer leave it where it was. `yes` holds
 * `characterAskId`s, this pass's and earlier passes' alike, so a yes stands while the post is loose.
 */
export function characterJoins(asks: readonly CharacterAsk[], yes: ReadonlySet<string>): ReadonlyMap<string, ArchiveJoin> {
  const byNarrative = new Map<string, CharacterAsk[]>();
  for (const x of asks) {
    const k = `${x.key}|${x.narrativeId}`;
    byNarrative.set(k, [...(byNarrative.get(k) ?? []), x]);
  }
  const out = new Map<string, ArchiveJoin>();
  for (const group of [...byNarrative.values()].sort((l, r) => r[0]!.score - l[0]!.score || l[0]!.narrativeId.localeCompare(r[0]!.narrativeId))) {
    const x = group[0]!;
    if (out.has(x.key) || !group.every((g) => yes.has(characterAskId(g.postId, g.narrativeId, g.entryId)))) continue;
    out.set(x.key, { into: x.narrativeId, matched: [x.postId], how: 'character', score: x.score });
  }
  return out;
}

/**
 * Whether the archive keeps this post as one of a narrative's entries: each video it does not hold
 * yet (a key is cheap), and a picture only when it is under `archive.samePicture` to every picture the narrative already
 * keeps and the narrative keeps fewer than `maxPictures` — most of a narrative's posts are the same
 * picture, and comparing each of them again buys nothing.
 */
export function archiveKeeps(post: ArchivePost, kept: readonly ArchivePost[], p: Policy): boolean {
  const a = p.narrative.archive;
  if (post.video !== null && !kept.some((k) => k.video === post.video)) return true;
  if (post.picture === null) return false;
  const pictures = kept.filter((k) => k.picture !== null);
  if (pictures.length >= a.maxPictures) return false;
  return pictures.every((k) => k.picture === null || post.picture === null || dot(post.picture, k.picture) < a.samePicture);
}

/** A narrative as the one-off sweep reads it: its posts, and when its first one went up. */
export interface SweepNarrative {
  readonly id: string;
  readonly posts: readonly ArchivePost[];
  readonly oldestMs: number;
}

/**
 * The narratives already made that are one meme, newer into older: each narrative, oldest first,
 * asked against every narrative that began before it, by `archiveJoins`'s own rule (its posts as one
 * group). A narrative merged away is never a target after; a match on one leads to where it went, so
 * nothing chains. `untouchable` (the owner's calls, his hidden ones) is never merged away; it may
 * still be merged into.
 */
export function archiveSweep(
  narratives: readonly SweepNarrative[],
  untouchable: ReadonlySet<string>,
  blocked: (itemId: string, narrativeId: string) => boolean,
  p: Policy,
): readonly { readonly from: string; readonly into: string; readonly join: ArchiveJoin }[] {
  const order = [...narratives].sort((x, y) => x.oldestMs - y.oldestMs || x.id.localeCompare(y.id));
  /* Each narrative that stays, as one target, grown with what merges into it. A narrative becomes a
     target only when it merged nowhere, and nothing later merges a target away, so a match is always
     to where the posts end up: no chains. */
  const targets: { id: string; entries: ArchiveEntry[]; members: Set<string> }[] = [];
  const byId = new Map<string, (typeof targets)[number]>();
  const out: { from: string; into: string; join: ArchiveJoin }[] = [];
  for (const n of order) {
    const join = untouchable.has(n.id) ? undefined : archiveJoins([{ key: n.id, posts: n.posts, since: -1 }], targets, blocked, p).get(n.id);
    const t = join === undefined ? undefined : byId.get(join.into);
    if (join !== undefined && t !== undefined) {
      for (const x of n.posts) {
        t.members.add(x.itemId);
        if (archiveKeeps(x, t.entries, p)) t.entries.push({ ...x, seq: 0 });
      }
      out.push({ from: n.id, into: t.id, join });
      continue;
    }
    const entries: ArchiveEntry[] = [];
    for (const x of n.posts) if (archiveKeeps(x, entries, p)) entries.push({ ...x, seq: 0 });
    const made = { id: n.id, entries, members: new Set(n.posts.map((x) => x.itemId)) };
    targets.push(made);
    byId.set(n.id, made);
  }
  return out;
}
