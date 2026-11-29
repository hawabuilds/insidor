/**
 * The judge scoreboard's arithmetic on made-up rows: the model held to the judge's volume, the
 * owner's words counted only where they exist, kept apart from his explicit yes, and each runner
 * placed by who passed one of its posts before it launched. The SQL is exercised by running
 * tools/judge-scoreboard.ts against the database.
 * Run: node --test --experimental-strip-types tools/lib/judge-scoreboard.test.ts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { disagreements, matchedCutoff, memesCaught, runnerVerdict, tally, type OwnerWord, type Runner, type ScoredPost } from './judge-scoreboard.ts';

const MIN = 60_000;
const T0 = Date.UTC(2026, 10, 20, 12, 0);
const post = (id: string, probability: number, judgeYes: boolean, word: OwnerWord = null, atMs = T0): ScoredPost => ({ itemId: id, judgedAtMs: atMs, scoredAtMs: atMs + MIN, probability, judgeYes, fitYes: probability >= 0.5, word });

test('the cutoff passes as many posts as the judge did', () => {
  const ps = [post('a', 0.9, false), post('b', 0.8, true), post('c', 0.7, false), post('d', 0.2, true), post('e', 0.1, false)];
  const c = matchedCutoff(ps);
  assert.equal(c, 0.8);
  assert.equal(ps.filter((p) => p.probability >= c!).length, ps.filter((p) => p.judgeYes).length);
  assert.equal(matchedCutoff([post('a', 0.9, false)]), null);
});

test('junk and memes count only where the owner said something; kept stays apart', () => {
  const ps = [post('a', 0.9, true, 'not'), post('b', 0.9, true, 'kept'), post('c', 0.9, false, null), post('d', 0.1, true, 'gold'), post('e', 0.9, false, 'missed')];
  const model = tally(ps, (p) => p.probability >= 0.5);
  assert.deepEqual(model, { passes: 4, labelled: 3, not: 1, yes: 1, kept: 1 });
  const judge = tally(ps, (p) => p.judgeYes);
  assert.deepEqual(judge, { passes: 3, labelled: 3, not: 1, yes: 1, kept: 1 });
  assert.deepEqual(memesCaught(ps, 0.5), { of: 2, judge: 1, model: 1, both: 0 });
});

test('a runner is placed by who passed one of its posts before it launched', () => {
  const L = T0 + 60 * MIN;
  const r = (posts: Runner['posts']): Runner => ({ address: 'x', label: '$X', launchedAtMs: L, peakUsd: 300_000, posts });
  const p = (judgedAtMs: number, judgeYes: boolean, probability: number | null, scoredAtMs: number | null = judgedAtMs, shownAtMs: number | null = null) => ({ itemId: 'i', judgedAtMs, scoredAtMs, probability, judgeYes, shownAtMs });

  const both = runnerVerdict(r([p(T0, true, 0.9, T0 + 5 * MIN, T0 + 20 * MIN)]), 0.5);
  assert.equal(both.bucket, 'both before launch');
  assert.equal(both.judgeLeadMin, 60);
  assert.equal(both.modelLeadMin, 55);
  assert.equal(both.shownLeadMin, 40);

  assert.equal(runnerVerdict(r([p(T0, true, 0.1)]), 0.5).bucket, 'judge only');
  assert.equal(runnerVerdict(r([p(T0, false, 0.9)]), 0.5).bucket, 'model only');
  assert.equal(runnerVerdict(r([p(T0, false, 0.1)]), 0.5).bucket, 'neither said yes');
  /* answered after the launch: nobody is charged with it */
  assert.equal(runnerVerdict(r([p(L + MIN, true, 0.9)]), 0.5).bucket, 'not judged before launch');
  /* the model's score written after the launch does not count, though the answer came before */
  assert.equal(runnerVerdict(r([p(T0, false, 0.9, L + MIN)]), 0.5).bucket, 'neither said yes');
  /* one post judged yes before, another scored yes before: both */
  assert.equal(runnerVerdict(r([p(T0, true, 0.1), p(T0 + MIN, false, 0.9)]), 0.5).bucket, 'both before launch');
});

test('disagreements are the newest each way', () => {
  const ps = [post('old', 0.9, false, null, T0), post('new', 0.9, false, null, T0 + MIN), post('j', 0.1, true, null, T0)];
  const d = disagreements(ps, 0.5, 1);
  assert.deepEqual(d.modelOnly.map((p) => p.itemId), ['new']);
  assert.deepEqual(d.judgeOnly.map((p) => p.itemId), ['j']);
});
