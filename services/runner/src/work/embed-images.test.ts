/**
 * The image embedding step, with our own embedding port over a reply in the service's shape:
 * dry runs send nothing, live runs store each vector once, a refused budget leaves posts
 * without vectors rather than failing anything, and only pictures something will read are sent.
 */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import type { Millis } from '@insidor/contracts';
import type { ItemId } from '@insidor/contracts/ids.ts';
import type { UnembeddedImage } from '@insidor/store';
import type { Meter } from '@insidor/contracts/ports/meter.ts';
import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';
import { MODEL_DIMENSIONS, readReply, selfEmbed, SPACE } from '@insidor/embed-selfhost';
import { BudgetRefused } from '@insidor/vendor-kit';

import type { Logger } from '../log.ts';
import { embedImages } from './embed-images.ts';

/* A reply in the service's shape: one unit vector per input, or null for a picture it could not read. */
const unit = (): number[] => [1, ...new Array<number>(MODEL_DIMENSIONS - 1).fill(0)];
const reply = (read: readonly boolean[]) => ({
  model: 'm',
  space: SPACE,
  postSpace: `${SPACE}.post`,
  dimensions: MODEL_DIMENSIONS,
  vectors: read.map((r) => (r ? unit() : null)),
  pictures: read.map((r) => (r ? 'read' : 'unread')),
});

const quiet: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined, child: () => quiet };
const passed: NonNullable<UnembeddedImage['judgement']> = { coinable: true, confidence: 0.9, lookedAt: 'picture', proposedName: 'RACCOON' };
const QUEUE: readonly UnembeddedImage[] = [
  { itemId: 'x:1' as ItemId, uri: 'https://example.invalid/a.jpg', inNarrative: false, judgement: passed },
  { itemId: 'x:2' as ItemId, uri: 'https://example.invalid/b.jpg', inNarrative: true, judgement: null },
];

function setup(allow = true, queue: readonly UnembeddedImage[] = QUEUE) {
  let calls = 0;
  const recorded: string[] = [];
  const meter = {
    record: () => undefined,
    spentUsd: () => 0,
    mayspend: () => allow,
    line: () => ({ capUsd: 1, spentUsd: 0, stopAtUsd: 1, remainingUsd: 1, unrecordedUsd: 0 }),
  } as unknown as Meter;
  const embed = selfEmbed({
    client: { embed: async (inputs) => ((calls += 1), readReply(reply(inputs.map(() => true)), inputs.length)) },
    meter,
    now: () => 0 as Millis,
  });
  const images = {
    unembedded: async () => queue,
    record: async (_k: 'item' | 'asset', id: string) => void recorded.push(id),
  };
  return { embed, images, recorded, calls: () => calls };
}

test('★ a live pass embeds each queued picture once and stores it', async () => {
  const s = setup();
  const result = await embedImages({ embed: s.embed, images: s.images, mode: 'live', policy: DEFAULT_POLICY, log: quiet, now: () => 1 as Millis });
  assert.equal(s.calls(), 1);
  assert.deepEqual(s.recorded, ['x:1', 'x:2']);
  assert.equal(result.embedded, 2);
});

test('a dry run sends nothing and stores nothing', async () => {
  const s = setup();
  await embedImages({ embed: s.embed, images: s.images, mode: 'dry', policy: DEFAULT_POLICY, log: quiet, now: () => 1 as Millis });
  assert.equal(s.calls(), 0);
  assert.deepEqual(s.recorded, []);
});

test('★ a refused budget leaves the posts without vectors and fails nothing', async () => {
  const s = setup(false);
  const result = await embedImages({ embed: s.embed, images: s.images, mode: 'live', policy: DEFAULT_POLICY, log: quiet, now: () => 1 as Millis });
  assert.equal(result.embedded, 0);
  assert.deepEqual(s.recorded, []);
  assert.ok(BudgetRefused);
});

test('with no vendor configured nothing is asked', async () => {
  const s = setup();
  assert.deepEqual(await embedImages({ embed: null, images: s.images, mode: 'live', policy: DEFAULT_POLICY, log: quiet, now: () => 1 as Millis }), { queued: 0, embedded: 0 });
});

test('★ a picture that can never reach a screen is not paid for: a failed name test, a yes far under the bar, any no', async () => {
  const P = DEFAULT_POLICY;
  const longName = { ...passed, proposedName: 'one two three four five six' };
  const unsureYes = { ...passed, confidence: P.qualify.minJudgeConfidence.picture - P.rising.boostBarMargin - 0.1 };
  const lowNo = { coinable: false, confidence: 0.15, lookedAt: 'picture' as const, proposedName: null };
  const nearYes = { ...passed, confidence: P.qualify.minJudgeConfidence.picture - P.rising.boostBarMargin };
  const s = setup(true, [
    { itemId: 'x:1' as ItemId, uri: 'https://example.invalid/a.jpg', inNarrative: false, judgement: longName },
    { itemId: 'x:2' as ItemId, uri: 'https://example.invalid/b.jpg', inNarrative: false, judgement: unsureYes },
    { itemId: 'x:3' as ItemId, uri: 'https://example.invalid/c.jpg', inNarrative: false, judgement: nearYes },
    { itemId: 'x:4' as ItemId, uri: 'https://example.invalid/d.jpg', inNarrative: true, judgement: longName },
    { itemId: 'x:5' as ItemId, uri: 'https://example.invalid/e.jpg', inNarrative: false, judgement: lowNo },
  ]);
  const result = await embedImages({ embed: s.embed, images: s.images, mode: 'live', policy: P, log: quiet, now: () => 1 as Millis });
  assert.equal(result.queued, 2, 'the yes near the bar (for the picture boost) and the narrative post');
  assert.deepEqual(s.recorded, ['x:3', 'x:4']);
});

test('★ a picture the vendor could not read is skipped on the next pass, and the pass still stores the rest (2026-10-16)', async () => {
  const dead = 'https://example.invalid/cover.jpeg';
  const queue: readonly UnembeddedImage[] = [...QUEUE, { itemId: 'x:3' as ItemId, uri: dead, inNarrative: true, judgement: null }];
  const sent: string[][] = [];
  const recorded: string[] = [];
  const meter = { record: () => undefined, spentUsd: () => 0, mayspend: () => true, line: () => ({ capUsd: 1, spentUsd: 0, stopAtUsd: 1, remainingUsd: 1, unrecordedUsd: 0 }) } as unknown as Meter;
  const embed = selfEmbed({
    client: {
      embed: async (inputs) => {
        sent.push(inputs.map((i) => i.imageUrl ?? ''));
        /* The service answers the picture it could not fetch with a null vector, the rest as read. */
        return readReply(reply(inputs.map((i) => i.imageUrl !== dead)), inputs.length);
      },
    },
    meter,
    now: () => 0 as Millis,
  });
  const images = { unembedded: async () => queue.filter((q) => !recorded.includes(q.itemId)), record: async (_k: 'item' | 'asset', id: string) => void recorded.push(id) };
  const unread = new Set<string>();
  const first = await embedImages({ embed, images, mode: 'live', policy: DEFAULT_POLICY, log: quiet, now: () => 1 as Millis, unread });
  assert.deepEqual(first, { queued: 3, embedded: 2 });
  assert.equal(unread.size, 1);
  sent.length = 0;
  const second = await embedImages({ embed, images, mode: 'live', policy: DEFAULT_POLICY, log: quiet, now: () => 1 as Millis, unread });
  assert.deepEqual(second, { queued: 0, embedded: 0 });
  assert.deepEqual(sent, [], 'the unread picture is not asked again');
});

test('★ the pictures just embedded are named by the character model and stored, log-only (2026-11-23)', async () => {
  const s = setup();
  const asked: string[][] = [];
  const stored: { itemId: string; name: string; model: string }[] = [];
  const client = { name: async (urls: readonly string[]) => (asked.push([...urls]), { model: 'abc', names: [{ name: 'CJ', p: 0.9, second: 'none', secondP: 0.05 }, null] }) };
  const repo = { record: async (rows: readonly { itemId: string; name: string; model: string }[]) => (stored.push(...rows), rows.length) };
  const result = await embedImages({ embed: s.embed, images: s.images, mode: 'live', policy: DEFAULT_POLICY, log: quiet, now: () => 1 as Millis, characters: { client, repo } });
  assert.equal(result.embedded, 2);
  assert.deepEqual(asked, [['https://example.invalid/a.jpg', 'https://example.invalid/b.jpg']]);
  assert.deepEqual(stored.map((r) => [r.itemId, r.name, r.model]), [['x:1', 'CJ', 'abc']]);
});

test('★ a character model that fails or is not loaded never costs the pass its vectors', async () => {
  for (const name of [async () => null, async () => { throw new Error('down'); }]) {
    const s = setup();
    const result = await embedImages({ embed: s.embed, images: s.images, mode: 'live', policy: DEFAULT_POLICY, log: quiet, now: () => 1 as Millis, characters: { client: { name }, repo: { record: async () => 0 } } });
    assert.deepEqual(s.recorded, ['x:1', 'x:2']);
    assert.equal(result.embedded, 2);
  }
});
