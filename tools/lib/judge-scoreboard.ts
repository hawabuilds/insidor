/**
 * THE JUDGE SCOREBOARD'S ARITHMETIC (reports/model-judge-plan.md, phase 3; the owner, 2026-11-23:
 * "build the scoreboard"): our own model and the live judge on the SAME posts, the model held to the
 * judge's own volume, measured on what the plan's switch bar measures — real runners passed before
 * the runner launched (by name), the owner's Not a meme among each one's passes, his memes each one
 * passed, and the newest disagreements.
 *
 * Its own file, apart from the SQL in tools/judge-scoreboard.ts, so every count is tested on made-up
 * rows (judge-scoreboard.test.ts), the way goals.ts and coin-picks.ts are.
 *
 * ★ THE SAME VOLUME. The model's own threshold is a choice the fit made on old posts; at it, the
 * model can pass twice the judge's posts and look better on runners only because it lets more in.
 * `matchedCutoff` sets the model's bar so it passes as many of the window's posts as the judge did,
 * and every count below is read at that bar. The fit's own bar is printed beside it, never used.
 *
 * ★ THE OWNER'S WORD EXISTS ONLY WHERE HE LOOKED. He taps posts he was shown, and he is shown the
 * judge's passes. A post only the model passes almost never has a label: it is counted as "no word
 * yet", never as a meme and never as junk, and the junk rate says how many passes it rests on.
 * "Kept" (seen and not tapped) is the judge's by construction, so it is counted apart from his
 * explicit yes (gold, meme taps, taught missed posts) and never decides anything here.
 *
 * ★ A RUNNER BEFORE ITS LAUNCH. Each judge's time is when its answer existed: the judge's first
 * answer, the model's scoring (which can trail the answer by its loop's lag). A runner none of whose
 * posts was answered before it launched is "not judged before launch": a finding problem, not a
 * judging one, and neither judge is charged with it.
 *
 * What breaks if changed carelessly: the cutoff must be matched on the window's posts, not per
 * runner, or the model is given a different volume for each question.
 */

export type OwnerWord = 'not' | 'gold' | 'meme' | 'missed' | 'kept' | null;

export interface ScoredPost {
  readonly itemId: string;
  /** The judge's first live answer. */
  readonly judgedAtMs: number;
  /** When our model's score was written. */
  readonly scoredAtMs: number;
  readonly probability: number;
  readonly judgeYes: boolean;
  /** The model's pass at its fit's own threshold (`would_add`), for information only. */
  readonly fitYes: boolean;
  readonly word: OwnerWord;
}

/** The model's bar that passes as many of `posts` as the judge did; null when the judge passed none. */
export function matchedCutoff(posts: readonly ScoredPost[]): number | null {
  const k = posts.filter((p) => p.judgeYes).length;
  if (k === 0) return null;
  const sorted = posts.map((p) => p.probability).sort((a, b) => b - a);
  return sorted[Math.min(k, sorted.length) - 1] ?? null;
}

export interface Tally {
  readonly passes: number;
  /** Passes with any word of the owner's (kept included). */
  readonly labelled: number;
  readonly not: number;
  /** His explicit yes: gold, meme taps, taught missed posts. */
  readonly yes: number;
  readonly kept: number;
}

export function tally(posts: readonly ScoredPost[], pass: (p: ScoredPost) => boolean): Tally {
  const ps = posts.filter(pass);
  return {
    passes: ps.length,
    labelled: ps.filter((p) => p.word !== null).length,
    not: ps.filter((p) => p.word === 'not').length,
    yes: ps.filter((p) => p.word === 'gold' || p.word === 'meme' || p.word === 'missed').length,
    kept: ps.filter((p) => p.word === 'kept').length,
  };
}

/** Of the owner's explicit yes posts among `posts`, how many each judge passed. */
export function memesCaught(posts: readonly ScoredPost[], cutoff: number): { readonly of: number; readonly judge: number; readonly model: number; readonly both: number } {
  const ys = posts.filter((p) => p.word === 'gold' || p.word === 'meme' || p.word === 'missed');
  return {
    of: ys.length,
    judge: ys.filter((p) => p.judgeYes).length,
    model: ys.filter((p) => p.probability >= cutoff).length,
    both: ys.filter((p) => p.judgeYes && p.probability >= cutoff).length,
  };
}

export interface RunnerPost {
  readonly itemId: string;
  readonly judgedAtMs: number;
  readonly scoredAtMs: number | null;
  readonly probability: number | null;
  readonly judgeYes: boolean;
  readonly shownAtMs: number | null;
}

export interface Runner {
  readonly address: string;
  readonly label: string;
  readonly launchedAtMs: number;
  readonly peakUsd: number;
  readonly posts: readonly RunnerPost[];
}

export type RunnerBucket = 'both before launch' | 'judge only' | 'model only' | 'neither said yes' | 'not judged before launch';
export const RUNNER_BUCKETS: readonly RunnerBucket[] = ['both before launch', 'judge only', 'model only', 'neither said yes', 'not judged before launch'];

export interface RunnerVerdict {
  readonly runner: Runner;
  readonly bucket: RunnerBucket;
  /** Minutes the judge's earliest yes came before the launch; null without a yes before it. */
  readonly judgeLeadMin: number | null;
  readonly modelLeadMin: number | null;
  /** Minutes For You actually showed a post of it before the launch (the judge's real outcome, after every other gate). */
  readonly shownLeadMin: number | null;
}

const lead = (launch: number, at: number | null | undefined): number | null => (at === null || at === undefined || at >= launch ? null : (launch - at) / 60_000);
const earliest = (xs: readonly (number | null)[]): number | null => {
  const ok = xs.filter((x): x is number => x !== null);
  return ok.length === 0 ? null : Math.min(...ok);
};

export function runnerVerdict(r: Runner, cutoff: number): RunnerVerdict {
  const L = r.launchedAtMs;
  const before = r.posts.filter((p) => p.judgedAtMs < L);
  const judgeAt = earliest(before.filter((p) => p.judgeYes).map((p) => p.judgedAtMs));
  const modelAt = earliest(r.posts.filter((p) => p.probability !== null && p.probability >= cutoff && p.scoredAtMs !== null && p.scoredAtMs < L).map((p) => p.scoredAtMs));
  const shownAt = earliest(r.posts.map((p) => p.shownAtMs));
  const j = lead(L, judgeAt);
  const m = lead(L, modelAt);
  const bucket: RunnerBucket = before.length === 0 ? 'not judged before launch' : j !== null && m !== null ? 'both before launch' : j !== null ? 'judge only' : m !== null ? 'model only' : 'neither said yes';
  return { runner: r, bucket, judgeLeadMin: j, modelLeadMin: m, shownLeadMin: lead(L, shownAt) };
}

export const median = (xs: readonly number[]): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? (s[m] ?? null) : ((s[m - 1] ?? 0) + (s[m] ?? 0)) / 2;
};

/** The newest posts where the two differ, each way, newest first. */
export function disagreements(posts: readonly ScoredPost[], cutoff: number, n: number): { readonly judgeOnly: readonly ScoredPost[]; readonly modelOnly: readonly ScoredPost[] } {
  const newest = [...posts].sort((a, b) => b.judgedAtMs - a.judgedAtMs);
  return {
    judgeOnly: newest.filter((p) => p.judgeYes && p.probability < cutoff).slice(0, n),
    modelOnly: newest.filter((p) => !p.judgeYes && p.probability >= cutoff).slice(0, n),
  };
}
