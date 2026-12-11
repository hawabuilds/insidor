import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';

import { followsNarrative, oneNarrativeCoin, type NarrativeMember } from './narrative-coin.ts';

const B = DEFAULT_POLICY.oneCoin.narrativeCoin;
const m = (itemId: string, own: string | null, tied: string[], over: Partial<NarrativeMember> = {}): NarrativeMember => ({ itemId, own, ownTies: [], tied: new Set(tied), keepsOwn: false, ...over });

test('★ $Singularity: the coin worth most now among the posts\' coins, not the narrative\'s first pick', () => {
  const members = [m('a', 'SING', ['SING', 'SI']), m('b', 'SING', ['SING']), m('c', 'SI', ['SI', 'SING']), m('d', null, [])];
  const caps = new Map([['SING', 1_260_000], ['SI', 123_000]]);
  assert.equal(oneNarrativeCoin(members, 'SI', 'SI', (a) => caps.get(a) ?? null, B), 'SING');
});

test('★ Baby Hippo Suzy: posts with no coin tied do not dilute the share', () => {
  const members = [m('a', 'Suzy', ['Suzy', 'SUZY']), m('b', 'SUZY', ['SUZY', 'Suzy']), m('c', 'Suzy', ['Suzy']), m('d', 'SUZY', ['SUZY']), ...Array.from({ length: 20 }, (_, i) => m(`x${i}`, null, []))];
  const caps = new Map([['Suzy', 583_000], ['SUZY', 130_000]]);
  assert.equal(oneNarrativeCoin(members, null, null, (a) => caps.get(a) ?? null, B), 'Suzy');
});

test('a held coin stays until another is worth switchRatio times it', () => {
  const members = [m('a', 'X', ['X', 'Y']), m('b', 'Y', ['X', 'Y']), m('c', null, ['X', 'Y'])];
  const close = new Map([['X', 100_000], ['Y', 140_000]]);
  assert.equal(oneNarrativeCoin(members, 'X', 'X', (a) => close.get(a) ?? null, B), 'X');
  const far = new Map([['X', 100_000], ['Y', 160_000]]);
  assert.equal(oneNarrativeCoin(members, 'X', 'X', (a) => far.get(a) ?? null, B), 'Y');
});

test('★ a loose bucket or a corner of two posts: nothing is chosen', () => {
  const loose = Array.from({ length: 10 }, (_, i) => m(`p${i}`, `C${i}`, [`C${i}`]));
  assert.equal(oneNarrativeCoin(loose, null, null, () => 50_000, B), null);
  const corner = [m('a', 'X', ['X']), m('b', 'X', ['X'])];
  assert.equal(oneNarrativeCoin(corner, null, null, () => 50_000, B), null, 'under minPosts');
});

test('an unread cap never wins', () => {
  const members = [m('a', 'A', ['A', 'B']), m('b', 'B', ['A', 'B']), m('c', null, ['A', 'B'])];
  assert.equal(oneNarrativeCoin(members, null, null, (a) => (a === 'A' ? null : 20_000), B), 'B');
  assert.equal(oneNarrativeCoin(members, null, null, () => null, B), null);
});

test('★ a post keeps its own coin: its own proof, the owner or the race, or a coin worth at least the narrative\'s', () => {
  const caps = new Map([['X', 50_000], ['Y', 20_000], ['BIG', 106_000]]);
  const cap = (a: string) => caps.get(a) ?? null;
  assert.equal(followsNarrative(m('a', null, []), 'X', cap), true, 'no coin: takes the narrative\'s');
  assert.equal(followsNarrative(m('a', 'Y', ['Y'], { ownTies: ['name_judge'] }), 'X', cap), true, 'a smaller name-only coin gives way');
  assert.equal(followsNarrative(m('a', 'BIG', ['BIG'], { ownTies: ['name_judge'] }), 'X', cap), false, '$ELON: never a smaller coin');
  assert.equal(followsNarrative(m('a', 'Y', ['Y'], { ownTies: ['link'] }), 'X', cap), false);
  assert.equal(followsNarrative(m('a', 'Y', ['Y'], { ownTies: ['name_stated'] }), 'X', cap), false);
  assert.equal(followsNarrative(m('a', 'Y', ['Y'], { keepsOwn: true }), 'X', cap), false);
  assert.equal(followsNarrative(m('a', 'X', ['X']), 'X', cap), false, 'already holds it');
});

test('★ a topic is not one subject: over maxPosts posts there is no one coin (GTA6 Banned in Iraq, 1,283 posts, 10 Dec)', () => {
  /* v314 lifted the live bar to Infinity (the owner); the cut itself is tested at v313's 100, the value to restore. */
  const capped = { ...B, maxPosts: 100 };
  const topic = Array.from({ length: capped.maxPosts + 1 }, (_, i) => m(`p${i}`, i % 2 === 0 ? 'GTA' : null, i % 2 === 0 ? ['GTA'] : []));
  assert.equal(oneNarrativeCoin(topic, 'GTA', null, () => 500_000, capped), null);
  assert.equal(oneNarrativeCoin(topic.slice(0, capped.maxPosts), 'GTA', null, () => 500_000, capped), 'GTA', 'at the bar it still counts');
  assert.equal(oneNarrativeCoin(topic, 'GTA', null, () => 500_000, B), 'GTA', 'with no limit, a narrative of any size has its coin');
});
