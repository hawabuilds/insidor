/** The owner's name, any age (narrative-owner-name.ts): his whole title, word for word, never one word, never inside another word. */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { DEFAULT_POLICY as P } from '@insidor/contracts/policy.ts';

import { ownerNameJoins, ownerNamePattern, type OwnerNamed } from './narrative-owner-name.ts';

const named = (id: string, title: string, members: readonly string[] = ['m']): OwnerNamed => ({ id, title, members: new Set(members) });
const lone = (itemId: string, text: string) => ({ key: `post:${itemId}`, posts: [{ itemId, text }] });
const free = () => false;

test('★ a new "fat Lucia" post joins Fat Lucia however it writes the name', () => {
  const fat = named('n-fat', 'Fat Lucia');
  const got = ownerNameJoins([
    lone('a', "In case you were wondering, here's how fat Lucia can get in GTA 6"),
    lone('b', 'FAT LUCÍA is back 😭'),
    lone('c', '#FatLucia trending'),
    lone('d', 'send $FATLUCIA'),
    lone('e', 'fat-lucia edit'),
  ], [fat], free, P);
  assert.deepEqual([...got.keys()], ['post:a', 'post:b', 'post:c', 'post:d', 'post:e']);
  assert.equal(got.get('post:a')?.into, 'n-fat');
});

test('★ the words must be his, in order and whole: Lucia alone, another order, a longer word never join', () => {
  const fat = named('n-fat', 'Fat Lucia');
  const got = ownerNameJoins([
    lone('a', 'Lucia looks so hot in a suit'),
    lone('b', 'Lucia got fat'),
    lone('c', 'fat luciano castro'),
    lone('d', 'nonfat lucia latte'),
  ], [fat], free, P);
  assert.equal(got.size, 0);
});

test('★ one word is never a name to join on: a title of one word, or too few letters, has no pattern', () => {
  assert.equal(ownerNamePattern('Fiona', P), null);
  assert.equal(ownerNamePattern('Mo Bo', P), null);
  assert.notEqual(ownerNamePattern('Cat shadow boxing', P), null);
});

test('a group joins only when half its posts say the name', () => {
  const fat = named('n-fat', 'Fat Lucia');
  const half = { key: 'g1', posts: [{ itemId: 'a', text: 'fat lucia' }, { itemId: 'b', text: 'gta 6 is out' }] };
  const third = { key: 'g2', posts: [{ itemId: 'c', text: 'fat lucia' }, { itemId: 'd', text: 'gta' }, { itemId: 'e', text: 'gta' }] };
  const got = ownerNameJoins([half, third], [fat], free, P);
  assert.deepEqual([...got.keys()], ['g1']);
  assert.deepEqual(got.get('g1')?.matched, ['a']);
});

test('★ the owner\'s word holds: a post he removed or kept apart never joins back; a member is not counted again', () => {
  const fat = named('n-fat', 'Fat Lucia', ['in']);
  const got = ownerNameJoins([lone('out', 'fat lucia'), lone('in', 'fat lucia')], [fat], (item, n) => item === 'out' && n === 'n-fat', P);
  assert.equal(got.size, 0);
});

test('the longer, more particular name wins when a post says two of his names', () => {
  const got = ownerNameJoins([lone('a', 'cat shadow boxing at 3am, cat shadow boxing champion')], [named('n-a', 'Cat shadow'), named('n-b', 'Cat shadow boxing')], free, P);
  assert.equal(got.get('post:a')?.into, 'n-b');
});

test('off: nothing joins by name', () => {
  const off = { ...P, narrative: { ...P.narrative, ownerName: { ...P.narrative.ownerName, on: false } } };
  assert.equal(ownerNameJoins([lone('a', 'fat lucia')], [named('n-fat', 'Fat Lucia')], free, off).size, 0);
});
