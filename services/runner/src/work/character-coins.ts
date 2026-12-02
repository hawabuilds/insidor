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
 * them all. And the path: as `launch`, an older coin would be judged as if made for the post. And the asks:
 * sent all at once, or one per write rather than one per picture pair, they pass the day's cap and pay for
 * the same question many times over (2 Dec: about $4.50 in a day).
 */

import type { CandidateRow, PgOneCoinRepo } from '@insidor/store';

import type { CharacterJoined } from './narratives.ts';

/** The ties that say the coin's creators made it for this narrative's character. */
const CREATOR_TIES: ReadonlySet<string> = new Set(['link', 'picture']);

/* Asks in flight at once: few enough that the day's cap, counted from stored answers, is passed by at most this
   many less one; enough that a big narrative's coins are asked in minutes, not the length of a pass. */
const ASKS_AT_ONCE = 4;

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
  /* ★ ONE ASK A PICTURE PAIR, A FEW AT A TIME (2026-12-02, the owner: "fix the leak"). Copies of one coin share
     its logo, so many writes are the same two pictures; and the day's cap (`checkPair`) counts answers already
     stored, so asks sent all at once each saw the cap unspent. Every write was asked in parallel until then: on
     2 Dec 2,592 paid same-character calls left 497 answers (the rest the same pair again, stored once) and the
     400-a-day cap was passed by hundreds in a minute — about $4.50 of $5.76 that day bought nothing. */
  const pairKey = (a: string, b: string): string => (a < b ? `${a}\n${b}` : `${b}\n${a}`);
  const pairs = new Map<string, readonly [string, string]>();
  for (const w of writes) {
    const a = posts.get(w.itemId);
    const b = logos.get(w.address);
    if (a !== undefined && b !== undefined && !pairs.has(pairKey(a, b))) pairs.set(pairKey(a, b), [a, b]);
  }
  const answers = new Map<string, 'yes' | 'no' | 'unsure' | null>();
  const queue = [...pairs.entries()];
  await Promise.all(Array.from({ length: Math.min(ASKS_AT_ONCE, queue.length) }, async () => {
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) answers.set(next[0], await deps.ask(next[1][0], next[1][1]));
  }));
  const agreed = writes.filter((w) => {
    const a = posts.get(w.itemId);
    const b = logos.get(w.address);
    const answer = a === undefined || b === undefined ? null : (answers.get(pairKey(a, b)) ?? null);
    const pictureTied = Array.isArray(w.evidence['fromTies']) && (w.evidence['fromTies'] as unknown[]).includes('picture');
    return answer === 'yes' || (answer === null && pictureTied);
  });
  if (agreed.length === 0) return 0;
  const wrote = await deps.coins.upsertCandidates(agreed, nowMs);
  await deps.coins.watch([...new Set(agreed.map((w) => w.address))], 'character', nowMs, nowMs + deps.watchMs);
  return wrote;
}
