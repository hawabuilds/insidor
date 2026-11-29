/**
 * The judge gate's rule (tools/judge-gate.ts): from our own judge's step and each judge's For You posts the
 * owner saw and called, tonight's move. Its own file so the rule is tested without a database.
 *
 * What breaks if changed carelessly: the order. "Worse" is checked before "as good", every night, so junk
 * pulls the bar up at once, while a step down needs a full week at the step.
 */

export const STEP = 0.05;
/** Past this bar the sample is too thin to mean anything: back to shadow. */
export const TOP = 0.99;
/** How much higher our picks' Not a meme rate may run than the judge's before the bar goes up. */
export const MARGIN = 0.1;
export const RAISE_MIN_SEEN = 20;
export const LOWER_MIN_SEEN = 30;
export const LOWER_AFTER_DAYS = 7;
const DAY = 86_400_000;

export interface Side { readonly shown: number; readonly seen: number; readonly not: number }
const rate = (s: Side): number | null => (s.seen === 0 ? null : s.not / s.seen);
const round = (x: number): number => Math.round(x * 1000) / 1000;

/** Tonight's decision, from the stage and the numbers. Pure. */
export function decide(
  stage: { readonly stage: 'shadow' | 'sample'; readonly bar: number | null; readonly sinceMs: number },
  model: Side,
  judge: Side,
  floor: number | null,
  nowMs: number,
): { readonly stage: 'shadow' | 'sample'; readonly bar: number | null; readonly moved: boolean; readonly why: string; readonly ready: boolean } {
  if (stage.stage !== 'sample' || stage.bar === null) return { stage: stage.stage, bar: stage.bar, moved: false, why: 'shadow: nothing of ours is shown; the gate waits', ready: false };
  const m = rate(model);
  const j = rate(judge);
  const say = `ours ${model.not}/${model.seen} Not a meme of ${model.shown} shown, the judge's ${judge.not}/${judge.seen} of ${judge.shown}`;
  if (m !== null && model.seen >= RAISE_MIN_SEEN && j !== null && m > j + MARGIN) {
    const up = round(Math.min(stage.bar + STEP, TOP));
    return stage.bar >= TOP
      ? { stage: 'shadow', bar: null, moved: true, why: `worse than the judge at the top bar (${say}): back to shadow`, ready: false }
      : { stage: 'sample', bar: up, moved: true, why: `worse than the judge (${say}): bar up to ${up}`, ready: false };
  }
  const days = (nowMs - stage.sinceMs) / DAY;
  if (days >= LOWER_AFTER_DAYS && m !== null && model.seen >= LOWER_MIN_SEEN && j !== null && m <= j) {
    const down = round(Math.max(stage.bar - STEP, floor ?? stage.bar - STEP));
    if (floor !== null && stage.bar <= floor + 1e-6) return { stage: 'sample', bar: stage.bar, moved: false, why: `as good as the judge at its own volume for ${Math.floor(days)} days (${say}): ready to decide alone`, ready: true };
    return { stage: 'sample', bar: down, moved: true, why: `as good as the judge for ${Math.floor(days)} days (${say}): bar down to ${down}`, ready: false };
  }
  return { stage: 'sample', bar: stage.bar, moved: false, why: `measuring at ${stage.bar} for ${Math.floor(days)} days: ${say}`, ready: false };
}

