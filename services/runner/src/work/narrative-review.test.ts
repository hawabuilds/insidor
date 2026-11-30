import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Millis } from '@insidor/contracts';
import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';
import type { NarrativeReviewAnswer, NarrativeReviewPort, NarrativeSide, ReviewPost, SameNarrativeAnswer } from '@insidor/contracts/ports/narrative-review.ts';
import type { NarrativeCallRecord, NarrativePostRow, PostVerdict, ReviewRow, ReviewedSubject } from '@insidor/store';

import { narrativeReviewer, type NarrativeReviewDeps } from './narrative-review.ts';

const NOW = 1_764_500_000_000;
const spend = { usd: 0.003, vendor: 'router', endpoint: 'narrative-review', unit: 'per-call' as const, units: 1, at: NOW as Millis };
const log = { info: () => {}, warn: () => {}, error: () => {}, child: () => log } as unknown as NarrativeReviewDeps['log'];
const meter = { line: () => ({ capUsd: 10, spentUsd: 0 }) } as unknown as NarrativeReviewDeps['meter'];

const row = (itemId: string, body: string, extra: Partial<NarrativePostRow> = {}): NarrativePostRow => ({
  itemId, source: 'x', body, media: [], atMs: NOW, coinable: true, confidence: 0.9, lookedAt: 'text', proposedName: null, alternateNames: [], judgeId: null, kindLabel: null, ownerCall: null, ownTalk: false, authorKey: `x:${itemId}`, ...extra,
});

function world(opts: { members: Record<string, string[]>; posts: NarrativePostRow[]; answers: Record<string, NarrativeReviewAnswer | null>; same?: SameNarrativeAnswer; calls?: NarrativeCallRecord[]; hold?: string[] }) {
  const written: { review: ReviewRow; verdicts: readonly PostVerdict[] }[] = [];
  const released: { id: string; items: readonly string[] }[] = [];
  const titles: { id: string; title: string }[] = [];
  const merges: { from: string; into: string }[] = [];
  const hidden: { id: string; reason: string | null }[] = [];
  const verdicts: PostVerdict[] = [];
  const subjects: ReviewedSubject[] = [];
  const byId = new Map(opts.posts.map((p) => [p.itemId, p] as const));
  const asked: string[][] = [];
  const port: NarrativeReviewPort = {
    id: 'narrative-review:router/m@x',
    vendor: 'router',
    reviewEndpoint: 'narrative-review',
    sameEndpoint: 'same-narrative',
    async review(posts: readonly ReviewPost[]) {
      asked.push(posts.map((p) => p.text));
      const key = posts.map((p) => p.text).join('|');
      const answer = Object.entries(opts.answers).find(([k]) => key.includes(k))?.[1] ?? null;
      return { value: answer, spend };
    },
    async same(_a: NarrativeSide, _b: NarrativeSide) {
      return { value: opts.same ?? 'no', spend };
    },
  };
  const deps: NarrativeReviewDeps = {
    reviews: {
      migrated: async () => true,
      due: async (_since, _limit, skip = []) => Object.entries(opts.members).filter(([id]) => !skip.includes(id) && opts.members[id]!.some((m) => !verdicts.some((v) => v.narrativeId === id && v.itemId === m))).map(([id, members]) => ({ id, members, title: null, titleModel: null, newestPostAtMs: NOW })),
      verdicts: async (ids) => verdicts.filter((v) => ids.includes(v.narrativeId)),
      write: async (review, vs) => {
        written.push({ review, verdicts: vs });
        verdicts.push(...vs);
        if (review.character !== null && review.hidden === null) subjects.push({ id: review.narrativeId, character: review.character, event: review.event, title: review.title, newestPostAtMs: NOW, firstShownAtMs: review.narrativeId === 'old' ? NOW - 9e8 : NOW, members: opts.members[review.narrativeId] ?? [] });
      },
      writeVerdicts: async (vs) => void verdicts.push(...vs),
      setHidden: async (id, reason) => void hidden.push({ id, reason }),
      subjects: async () => subjects,
      askedPairs: async () => new Set(),
      writeMergeAnswer: async () => {},
      reach: async () => new Map(),
      runnerLinked: async () => new Set(),
      promotionFacts: async () => ({ posts: [], originals: new Map() }),
      ownerRepeat: async () => ({ accounts: new Map((opts.hold ?? []).map((a) => [a, 3] as const)), names: new Map() }),
      callsToday: async () => 0,
    },
    narratives: {
      standingRows: async (ids) => ids.flatMap((id) => { const r = byId.get(id); return r === undefined ? [] : [r]; }),
      pictureUris: async () => new Map(),
      calls: async () => opts.calls ?? [],
      release: async (id, items) => { released.push({ id, items }); return items.length; },
      setTitle: async (id, title) => void titles.push({ id, title }),
    },
    junk: null,
    merge: async (from, into) => { merges.push({ from, into }); return true; },
    port,
    meter,
    mode: 'live',
    policy: DEFAULT_POLICY,
    log,
    now: () => NOW as Millis,
  };
  return { deps, written, released, titles, merges, hidden, asked };
}

test('the mixed leopard narrative loses its footballer, and is titled by its character and event', async () => {
  const w = world({
    members: { mix: ['a', 'b', 'c', 'd'] },
    posts: [row('a', 'snow leopard paws at glass'), row('b', 'snow leopard paw again'), row('c', 'Thiago Pitarch on IG'), row('d', 'snow leopard hello')],
    answers: { 'Thiago': { character: 'snow leopard', event: 'paws at the glass', title: 'Snow Leopard Paws at Glass', kind: 'meme', outliers: ['P3'] } },
  });
  const r = await narrativeReviewer(w.deps).pass();
  assert.equal(r.reviewed, 1);
  assert.deepEqual(w.released, [{ id: 'mix', items: ['c'] }]);
  assert.deepEqual(w.titles, [{ id: 'mix', title: 'Snow Leopard Paws at Glass' }]);
  assert.equal(w.written[0]?.review.hidden, null);
});

test('news is labelled, not hidden; an unusable answer writes nothing and is not paid for again this hour', async () => {
  const w = world({
    members: { news: ['a', 'b'], broken: ['c', 'd'] },
    posts: [row('a', 'Mike Love has died at 85'), row('b', 'Beach Boys founder dies'), row('c', 'x1'), row('d', 'x2')],
    answers: { 'Mike Love': { character: 'Mike Love', event: 'death', title: 'Mike Love Dies', kind: 'news', outliers: [] } },
  });
  const reviewer = narrativeReviewer(w.deps);
  await reviewer.pass();
  assert.equal(w.written.find((x) => x.review.narrativeId === 'news')?.review.hidden, null);
  assert.equal(w.written.find((x) => x.review.narrativeId === 'news')?.review.kind, 'news');
  assert.equal(w.written.some((x) => x.review.narrativeId === 'broken'), false);
  const before = w.asked.length;
  await reviewer.pass();
  assert.equal(w.asked.length, before);
});

test('For You\'s repeat hold takes a post out before the model reads it, and an owner\'s add never leaves', async () => {
  const calls: NarrativeCallRecord[] = [{ id: 1, atMs: NOW, narrativeId: 'n', verdict: 'add_post', otherId: 'c', coin: null, members: [], otherMembers: [] }];
  const w = world({
    members: { n: ['a', 'b', 'c', 'held'] },
    posts: [row('a', 'cat one'), row('b', 'cat two'), row('c', 'owner added'), row('held', 'spam account post')],
    answers: { 'cat one': { character: 'Tom the cat', event: 'falls asleep', title: 'Tom Falls Asleep', kind: 'meme', outliers: ['P1', 'P2', 'P3'] } },
    calls,
    hold: ['x:held'],
  });
  await narrativeReviewer(w.deps).pass();
  const v = w.written[0]?.verdicts ?? [];
  assert.deepEqual(v.find((x) => x.itemId === 'held'), { narrativeId: 'n', itemId: 'held', verdict: 'out', reason: 'owner_repeat' });
  assert.equal(v.find((x) => x.itemId === 'c')?.verdict, 'in');
  assert.equal(w.asked[0]?.includes('spam account post'), false);
});

test('two narratives of Pan Baobao\'s diet are merged, newer into older', async () => {
  const w = world({
    members: { old: ['a', 'b'], new: ['c', 'd'] },
    posts: [row('a', 'Pan Baobao zoo diet'), row('b', 'fat leopard Pan Baobao'), row('c', 'zoo gives up Pan Baobao diet'), row('d', 'chonky leopard Pan Baobao')],
    answers: {
      'Pan Baobao zoo diet': { character: 'Pan Baobao, the fat leopard', event: 'zoo stops his diet', title: 'Zoo Stops Pan Baobao Diet', kind: 'meme', outliers: [] },
      'zoo gives up': { character: 'Pan Baobao, the overweight leopard', event: 'zoo gives up on his diet', title: 'Zoo Gives Up on Pan Baobao Diet', kind: 'meme', outliers: [] },
    },
    same: 'yes',
  });
  const r = await narrativeReviewer(w.deps).pass();
  assert.equal(r.merged, 1);
  assert.deepEqual(w.merges, [{ from: 'new', into: 'old' }]);
});

test('the junk-only sweep spends nothing', async () => {
  const w = world({ members: { n: ['a', 'held'] }, posts: [row('a', 'a post'), row('held', 'held post')], answers: {}, hold: ['x:held'] });
  const r = await narrativeReviewer(w.deps).pass({ junkOnly: true });
  assert.equal(w.asked.length, 0);
  assert.equal(r.junk.owner_repeat, 1);
  assert.deepEqual(w.hidden, [{ id: 'n', reason: 'too_few' }]);
});
