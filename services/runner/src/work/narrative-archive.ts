/**
 * THE RUNNER'S ARCHIVE OF EVERY OPEN NARRATIVE: what each one can be matched by — its uploaded videos
 * and a few of its pictures — held for the life of the process, so a pass can put a new post of an
 * old meme into its old narrative (policy.v252 `narrative.archive`, core group/narrative-archive.ts).
 *
 * Why it is held here and not read each pass: the regroup's own vectors are only its window's, and
 * the post vectors are deleted after three days (store post-embeddings.ts). The picture vectors are
 * kept for good (internal.image_embedding), but reading every open narrative's pictures every two
 * minutes would move tens of megabytes a pass for nothing: a narrative's pictures do not change.
 *
 * How it stays true without re-reading:
 *
 *   ids        every `archive.refreshMs` the open narratives' post ids are read again (ids only):
 *              the owner's merges, removals, splits and hides, and every post another step placed
 *   posts      a post's video key and picture are read once, when first seen there, at most
 *              `archive.loadPerPass` a pass — so the first passes after a start fill it gradually,
 *              and a pass never stalls on it
 *   the pass   what a pass itself places is added at once, from the vectors it already holds
 *
 * Only a narrative's matching posts are kept (core `archiveKeeps`: each video, a picture only when
 * unlike the ones it keeps, at most `maxPictures`), so the memory is a few thousand pictures, not
 * every post's.
 *
 * ★ EACH LOOSE POST IS COMPARED ONCE WITH EACH PICTURE. A good post nothing grouped is asked every
 * pass while it is in the window; `since` remembers the archive's stamp when it was last asked, so it
 * is compared only with pictures taken after. Without it, ~1,500 loose posts × the whole archive
 * every two minutes.
 *
 * What breaks if changed carelessly: the stamps. A picture taken again under a new stamp makes every
 * loose post compare with it again; a stamp reused hides a new picture from the posts already asked.
 */

import type { Policy } from '@insidor/contracts/policy.ts';
import { archiveKeeps, type ArchiveEntry, type ArchiveNarrative, type ArchivePost } from '@insidor/core';
import { videoKeyOf } from '@insidor/platform-registry';
import type { PgNarrativeRepo } from '@insidor/store';

import { errorText, type Logger } from '../log.ts';

export interface NarrativeArchiveDeps {
  readonly repo: Pick<PgNarrativeRepo, 'openMembers' | 'media' | 'vectors'>;
  readonly policy: () => Policy;
  readonly log: Logger;
}

/** A post the pass placed in a narrative, with what it already holds of it. */
export interface PlacedPost {
  readonly narrativeId: string;
  readonly itemId: string;
  readonly picture: ArrayLike<number> | null;
  readonly media: unknown;
}

export function narrativeArchive(deps: NarrativeArchiveDeps) {
  /* What each post can be matched by, kept only for posts a narrative keeps as an entry. */
  const kept = new Map<string, ArchiveEntry>();
  /* Every post already looked at (kept or not): never read again. */
  const seen = new Set<string>();
  const narrativeOf = new Map<string, string>();
  const membersOf = new Map<string, Set<string>>();
  const entriesOf = new Map<string, ArchiveEntry[]>();
  /* The posts in an open narrative not looked at yet, read `loadPerPass` a pass. */
  let pending: string[] = [];
  let readAtMs = Number.NEGATIVE_INFINITY;
  let seq = 0;
  /* Each loose post's stamp when it was last compared (the pass prunes it to the window). */
  const asked = new Map<string, number>();

  /** Takes a post into its narrative: always a member, an entry when the narrative keeps it. */
  function take(narrativeId: string, post: ArchivePost, p: Policy): void {
    const before = narrativeOf.get(post.itemId);
    if (before !== undefined && before !== narrativeId) membersOf.get(before)?.delete(post.itemId);
    narrativeOf.set(post.itemId, narrativeId);
    membersOf.set(narrativeId, (membersOf.get(narrativeId) ?? new Set()).add(post.itemId));
    seen.add(post.itemId);
    const entries = entriesOf.get(narrativeId) ?? [];
    if (entries.some((e) => e.itemId === post.itemId) || !archiveKeeps(post, entries, p)) return;
    seq += 1;
    const entry: ArchiveEntry = { ...post, seq };
    kept.set(post.itemId, entry);
    entries.push(entry);
    entriesOf.set(narrativeId, entries);
  }

  /** The ids again (every `refreshMs`), then up to `loadPerPass` new posts' videos and pictures. */
  async function refresh(nowMs: number): Promise<void> {
    const p = deps.policy();
    const a = p.narrative.archive;
    if (!a.on) return;
    try {
      if (nowMs - readAtMs >= a.refreshMs) {
        const rows = await deps.repo.openMembers();
        readAtMs = nowMs;
        narrativeOf.clear();
        membersOf.clear();
        for (const r of rows) {
          narrativeOf.set(r.itemId, r.narrativeId);
          membersOf.set(r.narrativeId, (membersOf.get(r.narrativeId) ?? new Set()).add(r.itemId));
        }
        /* Each narrative's entries from the posts already kept, oldest stamp first, so a stamp never changes. */
        entriesOf.clear();
        for (const e of [...kept.values()].sort((x, y) => x.seq - y.seq)) {
          const id = narrativeOf.get(e.itemId);
          if (id === undefined) {
            kept.delete(e.itemId);
            continue;
          }
          const entries = entriesOf.get(id) ?? [];
          entries.push(e);
          entriesOf.set(id, entries);
        }
        pending = rows.map((r) => r.itemId).filter((id) => !seen.has(id));
      }
      const batch = pending.splice(0, a.loadPerPass);
      if (batch.length === 0) return;
      const media = new Map<string, unknown>();
      const pictures = new Map<string, Float32Array>();
      for (let i = 0; i < batch.length; i += 500) {
        const ids = batch.slice(i, i + 500);
        for (const [id, m] of await deps.repo.media(ids)) media.set(id, m);
        for (const [id, v] of await deps.repo.vectors(ids, p.group.image.space, 'picture')) pictures.set(id, v);
      }
      for (const id of batch) {
        const narrativeId = narrativeOf.get(id);
        if (narrativeId === undefined) continue;
        take(narrativeId, { itemId: id, picture: pictures.get(id) ?? null, video: videoKeyOf(media.get(id)) }, p);
      }
    } catch (e) {
      /* A failed read leaves the archive as it was: posts are matched against what it holds. */
      deps.log.warn('narrative archive not read this pass; matched against what it holds', { err: errorText(e) });
    }
  }

  /** What this pass placed, taken at once (its pictures are the pass's own). */
  function add(placed: readonly PlacedPost[]): void {
    const p = deps.policy();
    if (!p.narrative.archive.on) return;
    for (const x of placed) take(x.narrativeId, { itemId: x.itemId, picture: x.picture, video: videoKeyOf(x.media) }, p);
  }

  /** Every open narrative the archive holds, as core `archiveJoins` reads them. */
  function view(): readonly ArchiveNarrative[] {
    return [...membersOf].map(([id, members]) => ({ id, members, entries: entriesOf.get(id) ?? [] }));
  }

  return {
    refresh,
    add,
    view,
    /** The stamp a loose post was last compared at; -1 when never. */
    since: (itemId: string): number => asked.get(itemId) ?? -1,
    /** These loose posts were compared with everything the archive holds now; the rest are forgotten. */
    asked: (itemIds: readonly string[]): void => {
      const now = new Set(itemIds);
      for (const id of [...asked.keys()]) if (!now.has(id)) asked.delete(id);
      for (const id of itemIds) asked.set(id, seq);
    },
    size: () => ({ narratives: membersOf.size, entries: kept.size, pending: pending.length }),
  };
}

export type NarrativeArchive = ReturnType<typeof narrativeArchive>;
