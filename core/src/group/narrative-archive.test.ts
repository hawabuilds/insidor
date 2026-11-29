/** Every narrative, any age (narrative-archive.ts): only the same video or a near-identical picture, half a group, the owner's word. */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { DEFAULT_POLICY as P } from '@insidor/contracts/policy.ts';

import { archiveJoins, archiveKeeps, archiveSweep, characterAskId, characterAsks, characterJoins, type ArchiveNarrative, type ArchivePost } from './narrative-archive.ts';

const unit = (angle: number) => Float32Array.from([Math.cos(angle), Math.sin(angle)]);
/* cos(0.1) ≈ 0.995 (over the bar), cos(0.3) ≈ 0.955 (under it). */
const TIE_CAT = unit(0);
const post = (itemId: string, picture: Float32Array | null = null, video: string | null = null): ArchivePost => ({ itemId, picture, video });
const narrative = (id: string, posts: readonly ArchivePost[], seq = 1): ArchiveNarrative => ({ id, entries: posts.map((x) => ({ ...x, seq })), members: new Set(posts.map((x) => x.itemId)) });
const free = () => false;

test('★ a lone post of a two-month-old meme joins it on a near-identical picture; a merely similar one does not', () => {
  const old = narrative('n-oct', [post('a', TIE_CAT)]);
  const got = archiveJoins([{ key: 'x', posts: [post('x', unit(0.1))], since: -1 }, { key: 'y', posts: [post('y', unit(0.3))], since: -1 }], [old], free, P);
  assert.deepEqual([...got.keys()], ['x']);
  assert.equal(got.get('x')?.into, 'n-oct');
  assert.equal(got.get('x')?.how, 'picture');
});

test('the same uploaded video links whatever the picture', () => {
  const old = narrative('n-vid', [post('a', null, 'v1')]);
  const got = archiveJoins([{ key: 'x', posts: [post('x', unit(2), 'v1')], since: -1 }], [old], free, P);
  assert.deepEqual(got.get('x'), { into: 'n-vid', matched: ['x'], how: 'video', score: 1 });
});

test('★ a group joins only when half its posts carry the picture: one stock picture in four is that post\'s', () => {
  const adam = narrative('n-adam', [post('a', TIE_CAT)]);
  const one = { key: 'g1', posts: [post('b1', TIE_CAT), post('b2', unit(2)), post('b3', unit(2.5)), post('b4', unit(3))], since: -1 };
  const two = { key: 'g2', posts: [post('c1', TIE_CAT), post('c2', unit(0.05)), post('c3', unit(2))], since: -1 };
  const got = archiveJoins([one, two], [adam], free, P);
  assert.deepEqual([...got.keys()], ['g2']);
  assert.deepEqual(got.get('g2')?.matched, ['c1', 'c2']);
});

test('★ the owner\'s word holds: a post he removed from a narrative, or kept apart, never links back', () => {
  const old = narrative('n-oct', [post('a', TIE_CAT)]);
  const got = archiveJoins([{ key: 'x', posts: [post('x', TIE_CAT)], since: -1 }], [old], (item, id) => item === 'x' && id === 'n-oct', P);
  assert.equal(got.size, 0);
});

test('the narrative most of a group links to wins, then the closest picture, then the bigger one', () => {
  const small = narrative('n-small', [post('a', unit(0.05))]);
  const big = narrative('n-big', [post('b', TIE_CAT), post('b2', unit(1))]);
  const got = archiveJoins([{ key: 'x', posts: [post('x', TIE_CAT)], since: -1 }], [small, big], free, P);
  assert.equal(got.get('x')?.into, 'n-big');
});

test('a lone post already compared is compared only with pictures taken since', () => {
  const old = narrative('n-oct', [post('a', TIE_CAT)], 5);
  assert.equal(archiveJoins([{ key: 'x', posts: [post('x', TIE_CAT)], since: 5 }], [old], free, P).size, 0);
  assert.equal(archiveJoins([{ key: 'x', posts: [post('x', TIE_CAT)], since: 4 }], [old], free, P).size, 1);
});

test('a post already in the narrative, or a group already it, is not a join', () => {
  const old = narrative('n-oct', [post('a', TIE_CAT)]);
  assert.equal(archiveJoins([{ key: 'n-oct', posts: [post('z', TIE_CAT)], since: -1 }, { key: 'a', posts: [post('a', TIE_CAT)], since: -1 }], [old], free, P).size, 0);
});

test('switched off: nothing joins', () => {
  const off = { ...P, narrative: { ...P.narrative, archive: { ...P.narrative.archive, on: false } } };
  assert.equal(archiveJoins([{ key: 'x', posts: [post('x', TIE_CAT)], since: -1 }], [narrative('n', [post('a', TIE_CAT)])], free, off).size, 0);
});

test('the archive keeps one copy of a reposted picture, each new video, and at most maxPictures', () => {
  assert.equal(archiveKeeps(post('b', unit(0.01)), [post('a', TIE_CAT)], P), false);
  assert.equal(archiveKeeps(post('b', unit(1)), [post('a', TIE_CAT)], P), true);
  assert.equal(archiveKeeps(post('b', null, 'v1'), [post('a', null, 'v1')], P), false);
  assert.equal(archiveKeeps(post('b', null, 'v2'), [post('a', null, 'v1')], P), true);
  const full = Array.from({ length: P.narrative.archive.maxPictures }, (_, i) => post(`k${i}`, unit(i)));
  assert.equal(archiveKeeps(post('b', unit(0.5 + P.narrative.archive.maxPictures)), full, P), false);
});

test('★ the sweep merges newer into older, never chains, and never merges an owner-called narrative away', () => {
  const sweep = archiveSweep(
    [
      { id: 'n-nov', posts: [post('c', TIE_CAT)], oldestMs: 300 },
      { id: 'n-oct', posts: [post('a', TIE_CAT)], oldestMs: 100 },
      { id: 'n-late', posts: [post('d', unit(0.02))], oldestMs: 400 },
      { id: 'n-owner', posts: [post('e', TIE_CAT)], oldestMs: 200 },
      { id: 'n-other', posts: [post('f', unit(2))], oldestMs: 250 },
    ],
    new Set(['n-owner']),
    free,
    P,
  );
  assert.deepEqual(sweep.map((m) => [m.from, m.into]), [['n-nov', 'n-oct'], ['n-late', 'n-oct']]);
});

test('★ a group carried by only half its posts needs its picture at halfPictureBar; more than half, the plain bar', () => {
  const old = narrative('n-mcrib', [post('a', TIE_CAT)]);
  /* cos(0.15) ≈ 0.989: over pictureBar, under halfPictureBar. */
  const half = { key: 'half', posts: [post('h1', unit(0.15)), post('h2', unit(2))], since: -1 };
  const most = { key: 'most', posts: [post('m1', unit(0.15)), post('m2', unit(0.15)), post('m3', unit(2))], since: -1 };
  const sure = { key: 'sure', posts: [post('s1', unit(0.05)), post('s2', unit(2))], since: -1 };
  assert.deepEqual([...archiveJoins([half, most, sure], [old], free, P).keys()].sort(), ['most', 'sure']);
});

/* ── the same character in a new scene (policy.v264) ── cos(0.5) ≈ 0.88 and cos(0.7) ≈ 0.76 are in the band [floor 0.7, bar 0.97); cos(1.0) ≈ 0.54 is under it. */
const never = () => false;
/* Off in the live policy from v265 (too many wrong joins); these tests hold the rule itself, switched on. */
const ON = { ...P, narrative: { ...P.narrative, archive: { ...P.narrative.archive, character: { ...P.narrative.archive.character, on: true } } } };

test('★ the $hello case: a post of the character in a new scene asks about its narrative; a picture at the bar or under the floor asks nothing', () => {
  const man = narrative('n-mememan', [post('anchor', TIE_CAT)]);
  const asks = characterAsks([
    { key: 'post:swimmer', posts: [post('swimmer', unit(0.5))], since: -1 },
    { key: 'post:far', posts: [post('far', unit(1.0))], since: -1 },
    { key: 'post:same', posts: [post('same', unit(0.1))], since: -1 },
  ], [man], new Set(), free, never, ON);
  assert.deepEqual(asks.map((a) => [a.key, a.narrativeId, a.entryId]), [['post:swimmer', 'n-mememan', 'anchor']]);
  assert.ok(asks[0]!.score > ON.narrative.archive.character.floor && asks[0]!.score < P.narrative.archive.pictureBar);
});

test('a candidate a picture or video already joined asks nothing; nor one at the bar with any narrative', () => {
  const man = narrative('n-mememan', [post('anchor', TIE_CAT)]);
  const other = narrative('n-other', [post('o', unit(0.6))]);
  assert.equal(characterAsks([{ key: 'g', posts: [post('x', unit(0.5))], since: -1 }], [man], new Set(['g']), free, never, ON).length, 0);
  /* At the bar with n-other (the archive rule's call), so nothing is asked about n-mememan either. */
  assert.equal(characterAsks([{ key: 'g', posts: [post('x', unit(0.62))], since: -1 }], [man, other], new Set(), free, never, ON).length, 0);
});

test('the closest narratives first, at most `narrativesPerPost`; a settled pair and the owner\'s block are never asked', () => {
  const n = [narrative('n1', [post('a', unit(0.3))]), narrative('n2', [post('b', unit(0.4))]), narrative('n3', [post('c', unit(-0.5))])];
  const cand = [{ key: 'post:x', posts: [post('x', TIE_CAT)], since: -1 }];
  const asks = characterAsks(cand, n, new Set(), free, never, ON);
  assert.equal(asks.length, ON.narrative.archive.character.narrativesPerPost);
  assert.deepEqual(asks.map((a) => a.narrativeId), ['n1', 'n2'].slice(0, ON.narrative.archive.character.narrativesPerPost));
  const settled = (id: string) => id === characterAskId('x', 'n1', 'a');
  assert.deepEqual(characterAsks(cand, n, new Set(), free, settled, ON).map((a) => a.narrativeId)[0], 'n2');
  assert.deepEqual(characterAsks(cand, n, new Set(), (item, id) => item === 'x' && id === 'n1', never, ON).map((a) => a.narrativeId)[0], 'n2');
});

test('★ only a yes joins: the closest narrative said yes to, the whole group with it', () => {
  const n = [narrative('n1', [post('a', unit(0.3))]), narrative('n2', [post('b', unit(0.4))])];
  const asks = characterAsks([{ key: 'g', posts: [post('x', TIE_CAT), post('y', unit(2))], since: -1 }], n, new Set(), free, never, ON);
  assert.equal(characterJoins(asks, new Set()).size, 0);
  assert.deepEqual(characterJoins(asks, new Set([characterAskId('x', 'n2', 'b')])).get('g'), { into: 'n2', matched: ['x'], how: 'character', score: asks.find((a) => a.narrativeId === 'n2')!.score });
  assert.equal(characterJoins(asks, new Set([characterAskId('x', 'n1', 'a'), characterAskId('x', 'n2', 'b')])).get('g')?.into, 'n1');
});

test('off, nothing is asked', () => {
  const off = { ...P, narrative: { ...P.narrative, archive: { ...P.narrative.archive, character: { ...P.narrative.archive.character, on: false } } } };
  assert.equal(characterAsks([{ key: 'p', posts: [post('x', unit(0.5))], since: -1 }], [narrative('n', [post('a', TIE_CAT)])], new Set(), free, never, off).length, 0);
});

test('★ a narrative with a second picture in the band: both are asked and both must say yes, so one odd post of it cannot pull posts in', () => {
  const jensen = narrative('n-jensen', [post('hippo-poster', unit(0.3)), post('jensen', unit(0.6))]);
  const asks = characterAsks([{ key: 'post:x', posts: [post('x', TIE_CAT)], since: -1 }], [jensen], new Set(), free, never, ON);
  assert.deepEqual(asks.map((a) => a.entryId), ['hippo-poster', 'jensen']);
  assert.equal(characterJoins(asks, new Set([characterAskId('x', 'n-jensen', 'hippo-poster')])).size, 0);
  assert.equal(characterJoins(asks, new Set([characterAskId('x', 'n-jensen', 'hippo-poster'), characterAskId('x', 'n-jensen', 'jensen')])).get('post:x')?.into, 'n-jensen');
  /* A no on either picture settles the narrative: nothing more is asked about it. */
  assert.equal(characterAsks([{ key: 'post:x', posts: [post('x', TIE_CAT)], since: -1 }], [jensen], new Set(), free, (id) => id === characterAskId('x', 'n-jensen', 'jensen'), ON).length, 0);
});
