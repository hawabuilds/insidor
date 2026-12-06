/**
 * Asking the judge whether two pictures show the same subject — once per pair, inside a daily
 * cap, and never in a dry run.
 *
 * GROUP's pull calls this for a borderline pair (similarity between `group.image.borderline`
 * and `.likely`) and hands the answer to core as data; core never asks anything itself.
 *
 * ★ NO ANSWER IS NOT A NO, AND NOT A YES. A dry run, the cap reached, a refused budget, an
 * unreadable picture or a garbled reply all return null: the pair simply carries no picture
 * evidence this pass. Only a stored "yes" ever counts, and the store keeps every answer so the
 * same two pictures are never paid for twice.
 */

import type { Millis } from '@insidor/contracts';
import type { JudgePort, SameSubjectAnswer } from '@insidor/contracts/ports/judge.ts';
import type { Policy } from '@insidor/contracts/policy.ts';
import type { PgImagePairRepo } from '@insidor/store';
import { BudgetRefused } from '@insidor/vendor-kit';

import { errorText, type Logger } from '../log.ts';

export interface PairCheckDeps {
  /** Only its same-subject question is asked: the open model's or the main judge's (Policy.judge.askWith). */
  readonly judge: Pick<JudgePort, 'id' | 'sameSubject' | 'sameSubjectPromptId'> | null;
  readonly pairs: Pick<PgImagePairRepo, 'answer' | 'record' | 'countSince'>;
  readonly mode: 'dry' | 'live';
  readonly policy: Policy;
  readonly log: Logger;
  readonly now: () => Millis;
}

const DAY_MS = 86_400_000;
/** How long one question may take before it is abandoned. */
const PAIR_DEADLINE_MS = 60_000;

/**
 * The day's cap and its count for one question. GROUP's borderline pairs count every stored answer
 * against `group.image.pairChecksPerDay`, as before; the same-character question (narratives.ts,
 * Policy.narrative.archive.character) counts only its own prompt's answers against its own `perDay`.
 */
export interface PairCap {
  readonly perDay: number;
  /** Count only answers whose prompt id starts with this; absent: every answer. */
  readonly promptPrefix?: string;
  /**
   * ★ Spread over the UTC day: by now at most `perDay` times the share of the day gone plus this much
   * ahead may have been asked; absent or null, the whole day at once. An hour not spent is kept for later.
   */
  readonly paceAheadMs?: number | null;
}

/** How many of the day's `perDay` questions may have been asked by `now` (see `PairCap.paceAheadMs`). */
export function pairsAllowedBy(now: number, perDay: number, paceAheadMs: number | null | undefined): number {
  if (paceAheadMs === null || paceAheadMs === undefined) return perDay;
  const intoDay = now - Math.floor(now / DAY_MS) * DAY_MS;
  return Math.min(perDay, Math.floor((perDay * Math.min(DAY_MS, intoDay + paceAheadMs)) / DAY_MS));
}

export async function checkPair(deps: PairCheckDeps, itemUri: string, memberUri: string, cap?: PairCap): Promise<SameSubjectAnswer | null> {
  const judge = deps.judge;
  if (judge === null || judge.sameSubject === undefined || judge.sameSubjectPromptId === undefined) return null;
  const promptId = judge.sameSubjectPromptId;

  const known = await deps.pairs.answer(itemUri, memberUri, promptId);
  if (known !== null) return known;
  if (deps.mode === 'dry') return null;

  const now = deps.now();
  const perDay = cap?.perDay ?? deps.policy.group.image.pairChecksPerDay;
  const asked = await deps.pairs.countSince((Math.floor(now / DAY_MS) * DAY_MS) as Millis, cap?.promptPrefix);
  const allowed = pairsAllowedBy(now, perDay, cap?.paceAheadMs);
  if (asked >= allowed) {
    deps.log.info('picture-pair checks at the day\'s cap or its pace so far; this pair carries no picture evidence yet', { cap: perDay, allowedByNow: allowed, prompt: cap?.promptPrefix ?? 'all' });
    return null;
  }

  try {
    const image = (uri: string) => ({ kind: 'image' as const, uri, width: null, height: null, durationMs: null });
    const result = await judge.sameSubject(image(itemUri), image(memberUri), {
      capUsd: deps.policy.budget.supplierLines.judge,
      spentUsd: 0,
      maxCalls: 1,
      deadline: (now + PAIR_DEADLINE_MS) as Millis,
    });
    if (result.value !== null) {
      await deps.pairs.record(itemUri, memberUri, promptId, result.value, judge.id, now, result.spend.usd);
    }
    return result.value;
  } catch (e) {
    if (e instanceof BudgetRefused) deps.log.warn('same-subject check paused for budget', {});
    else deps.log.error('same-subject check failed', { err: errorText(e) });
    return null;
  }
}
