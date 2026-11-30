import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';

import { characterWords, mergeCandidates, pairId, reviewBatch, reviewHidden, reviewVerdicts, type MergeSubject } from './narrative-review.ts';

const p = DEFAULT_POLICY;
const DAY = 86_400_000;

test('a first review reads the most seen posts, a call at most', () => {
  const members = Array.from({ length: 15 }, (_, i) => ({ itemId: `p${i}`, reach: i * 100 }));
  const b = reviewBatch(members, new Set(), new Set(), p);
  assert.deepEqual(b.anchors, []);
  assert.equal(b.fresh.length, p.narrative.review.postsPerCall);
  assert.equal(b.fresh[0], 'p14');
});

test('a later review leads with the posts already read in and reads only the unread', () => {
  const members = [{ itemId: 'a', reach: 900 }, { itemId: 'b', reach: 50 }, { itemId: 'c', reach: null }, { itemId: 'x', reach: 10 }, { itemId: 'y', reach: 800 }];
  const b = reviewBatch(members, new Set(['a', 'b', 'y']), new Set(['a', 'b', 'x', 'y']), p);
  assert.deepEqual(b.anchors, ['a', 'y', 'b']);
  assert.deepEqual(b.fresh, ['c']);
});

test('an outlier leaves; the owner\'s posts and anchors never do', () => {
  const v = reviewVerdicts(['p1', 'p2', 'p3'], ['a1'], new Set(['p2', 'p3', 'a1']), new Set(['p3']));
  assert.deepEqual(v.out, ['p2']);
  assert.deepEqual(v.in, ['p1', 'p3']);
});

test('every post called out with nothing read in before: none leaves', () => {
  const v = reviewVerdicts(['p1', 'p2'], [], new Set(['p1', 'p2']), new Set());
  assert.deepEqual(v.out, []);
  assert.deepEqual(v.in, ['p1', 'p2']);
});

test('news is labelled, not hidden (policy.v280); a narrative left too small is hidden unless a runner coin or the owner spares it', () => {
  assert.equal(reviewHidden({ kind: 'news', remaining: 6, found: true, spared: false }, p), null);
  const hiding = { ...p, narrative: { ...p.narrative, review: { ...p.narrative.review, hideNews: true } } };
  assert.equal(reviewHidden({ kind: 'news', remaining: 6, found: true, spared: false }, hiding), 'news');
  assert.equal(reviewHidden({ kind: 'meme', remaining: 1, found: true, spared: false }, p), 'too_few');
  assert.equal(reviewHidden({ kind: 'meme', remaining: 5, found: false, spared: false }, p), 'too_few');
  assert.equal(reviewHidden({ kind: 'news', remaining: 1, found: true, spared: true }, p), null);
  assert.equal(reviewHidden({ kind: 'meme', remaining: 3, found: true, spared: false }, p), null);
});

test('a character\'s words: names stay, kinds of things go, a name in another script stays whole', () => {
  assert.deepEqual([...characterWords('Pan Baobao, the fat leopard at a Chinese zoo', p)].sort(), ['baobao']);
  assert.deepEqual([...characterWords('攀豹豹 leopard', p)], ['攀豹豹']);
  assert.equal(characterWords(null, p).size, 0);
});

const subject = (id: string, character: string, shownDay: number, event = '', title = ''): MergeSubject => ({ id, character, event, title, newestPostAtMs: shownDay * DAY, firstShownAtMs: shownDay * DAY });

test('Pan Baobao twice is asked; the snow leopard and the three-legged leopard are not', () => {
  const subjects = [
    subject('n17', 'Pan Baobao, the fat leopard', 17, 'zoo stops his diet'),
    subject('n25', 'Pan Baobao, the overweight leopard', 25, 'zoo gives up on his diet'),
    subject('snow', 'snow leopard pawing at glass', 25, 'paws at you meme'),
    subject('aren', 'Aren, the three-legged leopard', 4, 'walked 200 miles'),
  ];
  const pairs = mergeCandidates(['n25', 'snow'], subjects, new Set(), new Set(), p);
  assert.deepEqual(pairs, [{ from: 'n25', into: 'n17', shared: ['baobao'] }]);
});

test('a pair is asked once, and the narrative the owner called on is the one kept', () => {
  const subjects = [subject('old', 'Captain X Fortnite', 1), subject('new', 'Captain X Fortnite', 5)];
  assert.deepEqual(mergeCandidates(['new'], subjects, new Set([pairId('old', 'new')]), new Set(), p), []);
  assert.deepEqual(mergeCandidates(['new'], subjects, new Set(), new Set(['new']), p)[0], { from: 'old', into: 'new', shared: ['captain', 'fortnite'] });
  assert.deepEqual(mergeCandidates(['new'], subjects, new Set(), new Set(['new', 'old']), p), []);
});

test('narratives a month apart are not compared', () => {
  const subjects = [subject('a', 'Gehlee Dangca', 0), subject('b', 'Gehlee Dangca', 40)];
  assert.deepEqual(mergeCandidates(['b'], subjects, new Set(), new Set(), p), []);
});
