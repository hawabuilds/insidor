/**
 * THE ADULT SCREEN: porn and sexual posts are named ADULT before the kind question is asked, and
 * never reach the app (the owner, 2026-11-19: "make sure porn related content never reaches the app",
 * on a naked man under "Guys I really reeeallly like the new GTA" that sat on For You).
 *
 * ★ WHY A QUESTION OF ITS OWN, ONE POST A CALL. The kind question already had the picture, and on that
 * post it answered AD. Asked with ADULT among its kinds, ten posts a call, it still named 3 of 8 adult
 * posts in the owner's last fortnight (19 Nov): a batched call carries all ten pictures after all ten
 * texts, and the model loses which picture is whose. The same posts asked alone, with a short question
 * about nothing else, came back ADULT for every real one and CLEAN for every cat's bottom, a blue-footed
 * booby and a sex-scandal headline (tools: the 22-post check of 19 Nov). One post a call costs about
 * $0.0002 on the open model — a short prompt, a short answer.
 *
 * ★ IT WRAPS THE KIND JUDGE, so it is asked wherever the kind question is: a pass's own answers, the
 * kind catch-up, early judging, the resurfaced share and the viral exception all hand their posts to
 * `kindJudge`, and none of them can forget the screen. An ADULT post is answered here and is not asked
 * its kind; every other post goes on to the kind question unchanged.
 *
 * ★ FILED AS A KIND ANSWER. The answer goes back as a judged outcome named ADULT with its prompt id
 * starting `post-kind@` (as the shill rule's AD and the not-a-meme hold do): every reader that skips
 * kind answers (`post-kind%`) and the re-score check (`post-kind@%`) treat it as one, so it is never
 * mistaken for the post question's verdict, never re-scored away, and core `heldKind` holds it whatever
 * policy lists (kinds.ts). It is also written to internal.adult_post (0181), the one list the read and
 * push services consult, because most surfaces never read a judgement at all.
 *
 * What breaks if changed carelessly: an outage of this question leaves the post to the kind question
 * (whose prompt names ADULT too) — it does not hide every post, and it does not show it unscreened by
 * both. Changing `promptId` away from the `post-kind@` prefix makes an ADULT answer read as the post
 * question's "no", which the stale re-score then asks again and can overturn.
 */

import type { Judgement, Millis } from '@insidor/contracts';
import { itemId as toItemId, sourceId, type ItemId } from '@insidor/contracts/ids.ts';
import type { Budget, CostEstimate, Metered, Spend } from '@insidor/contracts/ports/meter.ts';
import type { JudgeOutcome, JudgePort, JudgeSubject } from '@insidor/contracts/ports/judge.ts';
import { ADULT, isAlwaysHeld } from '@insidor/core';

import { errorText, type Logger } from '../log.ts';

/** Where a found post is kept: the read and push services' one list (store PgAdultPostRepo, 0181). */
export interface AdultPostSink {
  record(rows: readonly { readonly itemId: ItemId; readonly judgeId: string; readonly promptId: string; readonly confidence: number; readonly at: Millis }[]): Promise<void>;
}

/** The subject id the scorer gives a post (`post-<id>` with `:` and `|` as `-`), back to its item id. */
export type ItemIdOf = (subject: JudgeSubject) => ItemId | null;

/**
 * score-posts `subjectIdFor` undone: `story_post-x-123` is `x:123`. The source is the part before the first
 * dash; an id with a `|` in it cannot be rebuilt and is null (its judgement still holds it).
 */
export const itemIdOfSubject: ItemIdOf = (subject) => {
  const m = /^(?:story_)?post-([a-z0-9_]+)-(.+)$/.exec(String(subject.storyId));
  if (m === null || m[1] === undefined || m[2] === undefined) return null;
  try {
    return toItemId(sourceId(m[1]), m[2]);
  } catch {
    return null;
  }
};

/** The prompt id an ADULT answer is filed under: the kind question's label, then the adult wording's own. */
export const adultKindPromptId = (adultPromptId: string): string => `post-kind@adult-${adultPromptId.split('@').pop() ?? adultPromptId}`;

const add = (a: Spend, b: Spend): Spend => ({ ...a, usd: a.usd + b.usd, units: a.units + (a.vendor === b.vendor && a.endpoint === b.endpoint ? b.units : 0) });

/**
 * The kind judge with the adult question in front of it. `adult` null: the kind judge alone. The
 * returned port keeps the kind judge's id, prompt id and batch, so `kindLabelOf` and every log that
 * names it are unchanged.
 */
export function withAdultScreen(
  kind: JudgePort,
  adult: JudgePort | null,
  deps: { readonly sink: AdultPostSink | null; readonly itemIdOf: ItemIdOf; readonly log: Logger; readonly now: () => Millis },
): JudgePort {
  if (adult === null) return kind;
  const screen: JudgePort = {
    id: kind.id,
    promptId: kind.promptId,
    maxBatch: kind.maxBatch,
    estimate(subjects: readonly JudgeSubject[]): CostEstimate {
      const k = kind.estimate(subjects);
      return { ...k, usd: k.usd + adult.estimate(subjects).usd };
    },
    async judge(subjects: readonly JudgeSubject[], budget: Budget): Promise<Metered<readonly JudgeOutcome[]>> {
      let screened: Metered<readonly JudgeOutcome[]> | null = null;
      try {
        screened = await adult.judge(subjects, budget);
      } catch (e) {
        /* A budget refusal or an outage: the kind question, which names ADULT too, still screens them. */
        deps.log.warn('the adult question failed; the kind question screens these posts alone', { posts: subjects.length, err: errorText(e) });
      }
      const outcomes = new Map<number, JudgeOutcome>();
      const found: { itemId: ItemId; judgeId: string; promptId: string; confidence: number; at: Millis }[] = [];
      screened?.value.forEach((o, i) => {
        if (o.kind !== 'judged' || !isAlwaysHeld(o.judgement.proposedName)) return;
        const judgement: Judgement = { ...o.judgement, proposedName: ADULT, coinable: false, promptId: adultKindPromptId(o.judgement.promptId) };
        outcomes.set(i, { kind: 'judged', judgement });
        const subject = subjects[i];
        const id = subject === undefined ? null : deps.itemIdOf(subject);
        if (id !== null) found.push({ itemId: id, judgeId: judgement.judgeId, promptId: judgement.promptId, confidence: judgement.confidence, at: judgement.judgedAt });
      });
      if (found.length > 0) {
        deps.log.info('posts named adult: held on every surface', { posts: found.map((f) => String(f.itemId)) });
        if (deps.sink !== null) {
          try {
            await deps.sink.record(found);
          } catch (e) {
            /* The judgement still holds it on For You and the narratives; the read side's list misses it. */
            deps.log.warn('could not write the adult list; the judgement still holds these posts', { posts: found.length, err: errorText(e) });
          }
        }
      }
      const rest = subjects.flatMap((s, i) => (outcomes.has(i) ? [] : [{ s, i }]));
      let spend = screened?.spend ?? null;
      if (rest.length > 0) {
        const asked = await kind.judge(rest.map((r) => r.s), budget);
        asked.value.forEach((o, j) => {
          const r = rest[j];
          if (r !== undefined) outcomes.set(r.i, o);
        });
        spend = spend === null ? asked.spend : add(asked.spend, spend);
      }
      return {
        value: subjects.map((s, i) => outcomes.get(i) ?? { kind: 'unavailable', storyId: s.storyId, detail: 'no outcome' }),
        spend: spend ?? { vendor: 'none', endpoint: 'judge', unit: 'per-call', units: 0, usd: 0, at: deps.now() },
      };
    },
  };
  return screen;
}
