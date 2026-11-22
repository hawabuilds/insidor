/** The adult screen in front of the kind question: an ADULT post is answered as a held kind, listed, and not asked its kind; the rest are; an outage leaves the kind question to screen them. */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import type { Judgement } from '@insidor/contracts';
import { storyId } from '@insidor/contracts/ids.ts';
import type { JudgeOutcome, JudgePort, JudgeSubject } from '@insidor/contracts/ports/judge.ts';
import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';
import { heldKind } from '@insidor/core';

import type { Logger } from '../log.ts';
import { adultKindPromptId, itemIdOfSubject, withAdultScreen } from './adult-screen.ts';

const log: Logger = { info: () => {}, warn: () => {}, error: () => {}, child: () => log };
const budget = { capUsd: 10, spentUsd: 0, maxCalls: null, deadline: 0 } as never;
const subject = (id: string): JudgeSubject => ({ storyId: storyId(`post-x-${id}`), texts: [`post ${id}`], media: [], distinctAuthors: 1, distinctSources: 1 });
const answer = (name: string, promptId: string): Judgement =>
  ({ judgeId: 'judge:m', promptId, judgedAt: 5, coinable: name !== 'ADULT', confidence: 0.9, lookedAt: 'picture', proposedName: name, alternateNames: [], subjectSpans: [], rationaleRef: null, costUsd: 0.0002 }) as unknown as Judgement;

function port(promptId: string, answerOf: (s: JudgeSubject) => string | 'throw', asked: string[][]): JudgePort {
  return {
    id: `judge:${promptId}`,
    promptId,
    maxBatch: 10,
    estimate: () => ({ vendor: 'm', endpoint: 'judge', unit: 'per-call', estUnits: 1, usd: 0.01 }),
    async judge(subjects) {
      asked.push(subjects.map((s) => String(s.storyId)));
      if (subjects.some((s) => answerOf(s) === 'throw')) throw new Error('socket hang up');
      const value: JudgeOutcome[] = subjects.map((s) => ({ kind: 'judged', judgement: answer(answerOf(s), promptId) }));
      return { value, spend: { vendor: 'm', endpoint: 'judge', unit: 'per-call', units: subjects.length, usd: 0.01, at: 0 as never } };
    },
  };
}

test('★ an ADULT post is filed as a held kind under post-kind@, listed, and never asked its kind', async () => {
  const askedKind: string[][] = [];
  const listed: string[] = [];
  const kind = port('post-kind@k1', () => 'OTHER', askedKind);
  const adult = port('post-adult@a1', (s) => (String(s.storyId).endsWith('-1') ? 'ADULT' : 'CLEAN'), []);
  const screen = withAdultScreen(kind, adult, { sink: { record: async (rows) => void listed.push(...rows.map((r) => String(r.itemId))) }, itemIdOf: itemIdOfSubject, log, now: () => 0 as never });
  assert.equal(screen.promptId, 'post-kind@k1', 'the kind label every reader keys on is unchanged');
  const out = await screen.judge([subject('1'), subject('2')], budget);
  const first = out.value[0];
  assert.ok(first?.kind === 'judged');
  assert.equal(first.judgement.proposedName, 'ADULT');
  assert.equal(first.judgement.coinable, false);
  assert.ok(first.judgement.promptId.startsWith('post-kind@'), first.judgement.promptId);
  assert.equal(first.judgement.promptId, adultKindPromptId('post-adult@a1'));
  assert.notEqual(heldKind(first.judgement.proposedName, DEFAULT_POLICY.judge.heldKinds), null);
  assert.equal(out.value[1]?.kind === 'judged' ? out.value[1].judgement.proposedName : null, 'OTHER', 'the clean post gets its kind answer');
  assert.deepEqual(askedKind, [['story_post-x-2']]);
  assert.deepEqual(listed, ['x:1']);
});

test('an outage of the adult question leaves every post to the kind question', async () => {
  const askedKind: string[][] = [];
  const screen = withAdultScreen(port('post-kind@k1', () => 'ADULT', askedKind), port('post-adult@a1', () => 'throw', []), { sink: null, itemIdOf: itemIdOfSubject, log, now: () => 0 as never });
  const out = await screen.judge([subject('1'), subject('2')], budget);
  assert.deepEqual(askedKind, [['story_post-x-1', 'story_post-x-2']]);
  assert.equal(out.value.filter((o) => o.kind === 'judged').length, 2);
});

test('no adult judge: the kind judge itself', () => {
  const kind = port('post-kind@k1', () => 'OTHER', []);
  assert.equal(withAdultScreen(kind, null, { sink: null, itemIdOf: itemIdOfSubject, log, now: () => 0 as never }), kind);
});

test('the subject id undone: post-x-123 is x:123', () => {
  assert.equal(itemIdOfSubject(subject('123')), 'x:123');
  assert.equal(itemIdOfSubject({ ...subject('1'), storyId: storyId('story-abc') }), null);
});
