import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import type { Person } from '@insidor/contracts/ports/people.ts';

import { callerRefOf, ownerRefOf, ownerRoute, parseFeedback } from './owner.ts';

const W = 'A1e82D9Lw4irgKMpXRpJbvLw8c7xCCyA42NdcxzKvvdL';
const person = (wallets: string[], handle: string | null): Person => ({ userId: 'u', handle, name: null, pictureUrl: null, wallets: wallets.map((address) => ({ address, kind: 'embedded' as const })) });

test('★ the owner is whoever policy lists, by signed wallet or X handle; an empty list is nobody', () => {
  const owner = { wallets: [W], xHandles: ['boss'] };
  assert.equal(ownerRefOf(person([W], null), owner), `wallet:${W}`);
  assert.equal(ownerRefOf(person([W.toLowerCase()], null), owner), null, 'a wallet is case-sensitive');
  assert.equal(ownerRefOf(person([], '@Boss'), owner), 'x:boss', 'a handle is not');
  assert.equal(ownerRefOf(person([W], 'boss'), { wallets: [], xHandles: [] }), null);
  assert.equal(ownerRefOf(person([W], 'boss'), undefined), null, 'no owner policy means nobody');
});

test('★ a caller handle may make the calls and is saved as itself, but is never the owner', async () => {
  const owner = { wallets: [W], xHandles: ['boss'], callerHandles: ['defi_woke'] };
  const wasim = person([], '@Defi_Woke');
  assert.equal(callerRefOf(wasim, owner), 'x:defi_woke');
  assert.equal(ownerRefOf(wasim, owner), null, 'not the owner: Pot, alerts and invites still say no');
  assert.equal(callerRefOf(person([W], null), owner), `wallet:${W}`, 'the owner still calls');
  assert.equal(callerRefOf(person([], 'someone'), owner), null);
  assert.equal(callerRefOf(wasim, { wallets: [], xHandles: [] }), null, 'no caller list means nobody');

  const writes: unknown[][] = [];
  const db = { query: async <R,>(_sql: string, params?: readonly unknown[]): Promise<R[]> => { writes.push([...(params ?? [])]); return [] as R[]; } };
  const ask = (seg: string[], body: unknown, method = 'POST') => ownerRoute({ method, seg, query: new URLSearchParams(), body }, wasim, { db, owner });
  assert.equal((await ask(['me', 'owner'], null, 'GET'))?.body, JSON.stringify({ owner: true }), 'the app draws the buttons');
  assert.equal((await ask(['owner', 'feedback'], { kind: 'post', itemId: 'x:1', call: 'not' }))?.status, 201);
  assert.equal(writes[0]?.[0], 'x:defi_woke', 'the row says who tapped');
  assert.equal((await ask(['owner', 'seen'], { posts: [{ itemId: 'x:1', surface: 'fyp', onScreenAt: Date.now() }] }))?.status, 403, 'seen-and-kept stays the owner\'s eye');
  assert.equal(writes.length, 1);
});

test('a call is checked before it is saved', () => {
  assert.equal(typeof parseFeedback(null), 'string');
  assert.equal(typeof parseFeedback({ kind: 'story', itemId: 'x:1', call: 'not' }), 'string');
  assert.equal(typeof parseFeedback({ kind: 'post', itemId: 'x 1', call: 'not' }), 'string');
  assert.equal(typeof parseFeedback({ kind: 'post', itemId: 'x:1', call: 'not', note: 'x'.repeat(201) }), 'string');
  const ok = parseFeedback({ kind: 'post', itemId: 'x:1', call: 'not', note: '  sports  ' });
  assert.ok(typeof ok !== 'string');
  assert.equal(ok.note, 'sports');
  assert.equal(ok.coin, null);
});
