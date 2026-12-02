/**
 * AN OLDER COIN ON A NEW POST'S CARD, READ (Policy.oneCoin.olderOnCard, policy.v289; core match/older-on-card.ts).
 *
 * Two reads for rising.ts, both about a coin launched before the post:
 *
 *   `olderVerdictOf`      whether a coin we hold facts for is alive enough to stand: the verdict core gives on
 *                         its launch and its newest reading (CoinFacts.market is the newest we hold, any age).
 *                         The owner's story coin is held to it (`on`), and so is the character coin below.
 *   `loadCharacterCoins`  each post whose first picture the same-character question was asked about against a
 *                         picture of a narrative with a picked coin, and the coin core `characterCoin` names
 *                         from those answers (`character`). Stored answers only: the live join's
 *                         (`same-character@…`) and the nightly lesson's (`teach:same-character@…`) — the same
 *                         question to the same model, so a "yes" from either is the same fact. Nothing is asked.
 *
 * Why the stored answers and not the narrative's members: a post the live join never asked about (4ねにちわ on
 * 30 Nov: 0.82 alike to the Japanese Meme Man narrative, which no live question ever reached) is in no
 * narrative and has no candidate, so neither the pick nor the narrative ever named $hello for it, while the
 * nightly lesson had already been told "yes, the same character". And why not membership alone: a narrative
 * joins on words and meaning as well as pictures, and the owner's own word on cards is that an older coin needs
 * the same subject, not the same topic (measured 26 Nov-2 Dec: membership would have put an older picked coin on
 * 52 cards, the answers on 9).
 *
 * ★ ONLY A NARRATIVE'S PICK, NEVER A SCAM. The coin is the narrative's own picked coin (internal
 * .narrative_coin_pick, the runner's rule over its posts), with a coin marked a scam left out as the cards
 * leave it out everywhere (scam-coins.ts).
 *
 * ★ READ, NEVER CAUGHT. Every table read here (0027, 0028, 0093, 0113, 0178, public.item) is older than the projector's floor; a
 * failed statement would abort the projector's transaction, so nothing here hides one.
 *
 * What breaks if changed carelessly: the picture. The answers are keyed by picture address, and a post's
 * picture here must be the one the question was asked about (the group space's first embedded picture, as
 * store narratives `pictureUris` hands the join). Another picture of the post would match no answer and the
 * card would quietly lose its coin. The other side of an answer is found by the post whose FIRST picture it
 * is (public.item's first-media index, the only index on a picture address): an answer about a member's
 * second picture is not read, which loses a coin and never adds one.
 */

import type { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';
import { characterCoin, olderCoinVerdict, type CharacterAnswer, type OlderCoinVerdict } from '@insidor/core';
import type { Db } from '@insidor/store';

import type { CoinFacts } from './project.ts';
import { notScam } from './scam-coins.ts';

const amount = (n: { readonly known: boolean; readonly amount?: number } | undefined): number | null => (n !== undefined && n.known && typeof n.amount === 'number' ? n.amount : null);

/** The core verdict for a coin we hold facts for, against a post that went up at `postedAtMs`. */
export function olderVerdictOf(facts: CoinFacts, postedAtMs: number | null, nowMs: number, policy: typeof DEFAULT_POLICY): OlderCoinVerdict {
  const m = facts.market;
  const O = policy.oneCoin.olderOnCard;
  return olderCoinVerdict(
    {
      launchedAtMs: facts.mintedAt,
      reading: m === null ? null : { takenAtMs: m.takenAt, capUsd: amount(m.marketCapUsd), liquidityUsd: amount(m.liquidityUsd) },
    },
    postedAtMs,
    nowMs,
    { aliveWithinMs: O.aliveWithinMs, minCapUsd: O.minCapUsd, minLiquidityUsd: O.minLiquidityUsd, launchLeadMs: policy.oneCoin.launchLeadMs },
  );
}

/**
 * Each post's character coin, for the posts the stored answers name one for; others are absent. The coin's
 * age and market are the caller's to judge (`olderVerdictOf`): this says only which coin the picture names.
 */
export async function loadCharacterCoins(db: Db, itemIds: readonly string[], policy: typeof DEFAULT_POLICY): Promise<ReadonlyMap<string, string>> {
  if (!policy.oneCoin.olderOnCard.character || itemIds.length === 0) return new Map();
  /* ★ THE ORDER IS THE COST (measured on production, 2 Dec): from the posts' pictures to their answers (the
     pairs' key, then a hash over the small table), only the posts with a "yes", and from the other picture
     to the post that carries it by the first-picture index (public.item `item_first_media_idx`), then to its
     narrative and pick by their keys. Walked the other way — every picked narrative's members to their
     pictures — it is 6,500 lookups and 6.7 s a frame; this way 80 ms for For You's last 400 posts (450 ms
     cold). Materialized so the planner keeps it. */
  const rows = await db.query<{ item_id: string; narrative_id: string; address: string; answer: CharacterAnswer['answer'] }>(
    `with p as (
       select distinct on (subject_id) subject_id as item_id, uri from internal.image_embedding
        where subject_kind = 'item' and subject_id = any($1::text[]) and space = $2 order by subject_id, uri
     ),
     side as materialized (
       select p.item_id, c.uri_b as other, c.answer, c.prompt_id from p join internal.image_pair_check c on c.uri_a = p.uri
       union all
       select p.item_id, c.uri_a as other, c.answer, c.prompt_id from p join internal.image_pair_check c on c.uri_b = p.uri
     ),
     asked as materialized (
       select s.item_id, s.other, s.answer from side s
        where (starts_with(s.prompt_id, 'same-character@') or starts_with(s.prompt_id, 'teach:same-character@'))
          and s.item_id in (select y.item_id from side y where y.answer = 'yes')
     ),
     owners as materialized (
       select o.other, i.item_id as member
         from (select distinct other from asked) o
         cross join lateral (select x.item_id from public.item x where x.media -> 0 ->> 'uri' = o.other) i
     )
     select distinct s.item_id, k.narrative_id, k.address, s.answer, s.other
       from asked s
       join owners o on o.other = s.other
       join internal.narrative_member m on m.item_id = o.member
       join internal.narrative_coin_pick k on k.narrative_id = m.narrative_id
      where k.outcome = 'picked' and k.address is not null and ${notScam('k.address')}`,
    [[...itemIds], policy.group.image.space],
  );
  const answers = new Map<string, CharacterAnswer[]>();
  const coinOf = new Map<string, string>();
  for (const r of rows) {
    answers.set(r.item_id, [...(answers.get(r.item_id) ?? []), { narrativeId: r.narrative_id, answer: r.answer }]);
    coinOf.set(r.narrative_id, r.address);
  }
  const out = new Map<string, string>();
  for (const [itemId, a] of answers) {
    const coin = characterCoin(a, coinOf);
    if (coin !== null) out.set(itemId, coin);
  }
  return out;
}
