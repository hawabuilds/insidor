/** Every narrative, any age (narrative-archive.ts): only the same video or a near-identical picture, half a group, the owner's word. */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { DEFAULT_POLICY as P } from '@insidor/contracts/policy.ts';

import { archiveJoins, archiveKeeps, archiveSweep, type ArchiveNarrative, type ArchivePost } from './narrative-archive.ts';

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
