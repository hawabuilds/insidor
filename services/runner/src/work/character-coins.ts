/**
 * A POST THAT JOINED ON THE SAME CHARACTER TAKES ITS NARRATIVE'S COINS (policy.v264,
 * Policy.narrative.archive.character; the owner, 2026-11-26: "i want it so that we would have caught it
 * the first time").
 *
 * $hello (死ねにちわー, 2Lw9FQ…) launched on 14 Nov naming a post of the "Meme Man Goes Viral on Japanese X"
 * narrative, tied to it by its link and its picture at $4k, and was left "waiting": a narrative's coin is
 * judged only in the hour after one of its posts' candidates is found (work/one-coin.ts `openCandidates`),
 * and none was found again. When the same CGI man came back on For You in new scenes (18-26 Nov), joining
 * those posts to the narrative alone would have changed nothing: no candidate was new, so nobody judged
 * the coin again, and a narrative shows the runner's pick only when its own posts picked it (core
 * `pickFitsNarrative`). So each such post takes, as its own candidates, the coins the narrative's other
 * posts are tied to by a LINK or a PICTURE — the creators pointing at this character, never a shared
 * name — through the older-coin path (`existing`, tie `character`): found now, they open the post for its
 * watch hour, the post and its narrative are judged on them by the usual rule and bars, and the coin is
 * watched on the trade feed.
 *
 * ★ THE COIN'S OWN PICTURE MUST BE THE CHARACTER TOO. A post is taken into a narrative on the open
 * model's yes, and about one in six such yeses was wrong in the 14-26 Nov replay (two different cats, a
 * horse and BoJack). So a coin is handed over only when the same question, asked of the post's picture and
 * the coin's own picture, says yes as well: every $hello post passed it; of the 22 replayed hand-overs it
 * let through, 3 were wrong. When the coin's picture cannot be read now (its host gone: $hello's logo
 * address answers 404 today) or the question gets no answer, a coin the narrative holds by a PICTURE tie is
 * still handed over — its picture matched the character's when we had it — and a link-only coin is not.
 *
 * Why its own file: the narratives pass decides who joined; the one-coin repo owns candidates. This is the
 * one place a narrative's membership writes a post's candidates, so a later change to either side reads
 * here what the other promised.
 *
 * What breaks if changed carelessly: the ties kept. A name tie here would hand every post of a big
 * narrative its dozens of same-name copies (14 Nov's "MEME" coins), and the older-coin path would judge
 * them all. And the path: as `launch`, an older coin would be judged as if made for the post.
 */

import type { CandidateRow, PgOneCoinRepo } from '@insidor/store';

import type { CharacterJoined } from './narratives.ts';

/** The ties that say the coin's creators made it for this narrative's character. */
const CREATOR_TIES: ReadonlySet<string> = new Set(['link', 'picture']);

export interface CharacterCoinDeps {
  readonly coins: Pick<PgOneCoinRepo, 'candidatesOf' | 'upsertCandidates' | 'watch'>;
  /** Each post's picture address (store narratives `pictureUris`), and each coin's (`coinPictureUris`). */
  readonly postPictures: (itemIds: readonly string[]) => Promise<ReadonlyMap<string, string>>;
  readonly coinPictures: (addresses: readonly string[]) => Promise<ReadonlyMap<string, string>>;
  /** The same-character question (work/image-pairs.ts `checkPair` under its own cap); null: not asked or no answer. */
  readonly ask: (postUri: string, coinUri: string) => Promise<'yes' | 'no' | 'unsure' | null>;
  /** The posts each narrative holds now (store narratives `byIds`). */
  readonly members: (narrativeIds: readonly string[]) => Promise<ReadonlyMap<string, readonly string[]>>;
  /** How long a coin taken this way is watched on the trade feed (Policy.oneCoin.watchMs). */
  readonly watchMs: number;
}

const tiesOf = (r: CandidateRow): readonly string[] => {
  const t = r.evidence['ties'];
  return Array.isArray(t) ? t.filter((x): x is string => typeof x === 'string') : [];
};

/** The candidates written for the joined posts, and the coins watched; returns how many rows were written. */
export async function inheritCharacterCoins(deps: CharacterCoinDeps, joins: readonly CharacterJoined[], nowMs: number): Promise<number> {
  if (joins.length === 0) return 0;
  const membersOf = await deps.members([...new Set(joins.map((j) => j.narrativeId))]);
  const others = [...new Set([...membersOf.values()].flat())];
  const rows = await deps.coins.candidatesOf(others);
  const byItem = new Map<string, CandidateRow[]>();
  for (const r of rows) byItem.set(r.itemId, [...(byItem.get(r.itemId) ?? []), r]);
  const writes: CandidateRow[] = [];
  for (const j of joins) {
    const seen = new Set<string>();
    for (const m of membersOf.get(j.narrativeId) ?? []) {
      if (m === j.itemId) continue;
      for (const r of byItem.get(m) ?? []) {
        if (seen.has(r.address) || !tiesOf(r).some((t) => CREATOR_TIES.has(t))) continue;
        seen.add(r.address);
        writes.push({
          itemId: j.itemId,
          address: r.address,
          path: 'existing',
          evidence: { ties: ['character', 'existing'], narrative: j.narrativeId, from: m, fromTies: tiesOf(r) },
          launchedAtMs: r.launchedAtMs,
          foundAtMs: nowMs,
        });
      }
    }
  }
  if (writes.length === 0) return 0;
  const [posts, logos] = await Promise.all([deps.postPictures([...new Set(writes.map((w) => w.itemId))]), deps.coinPictures([...new Set(writes.map((w) => w.address))])]);
  const agreed = (
    await Promise.all(writes.map(async (w) => {
      const a = posts.get(w.itemId);
      const b = logos.get(w.address);
      const answer = a === undefined || b === undefined ? null : await deps.ask(a, b);
      const pictureTied = Array.isArray(w.evidence['fromTies']) && (w.evidence['fromTies'] as unknown[]).includes('picture');
      return answer === 'yes' || (answer === null && pictureTied) ? w : null;
    }))
  ).filter((w): w is CandidateRow => w !== null);
  if (agreed.length === 0) return 0;
  const wrote = await deps.coins.upsertCandidates(agreed, nowMs);
  await deps.coins.watch([...new Set(agreed.map((w) => w.address))], 'character', nowMs, nowMs + deps.watchMs);
  return wrote;
}
