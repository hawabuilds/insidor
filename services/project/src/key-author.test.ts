/**
 * A key person's own post skipping For You's views bar (key-author.ts). The fixture is 2026-11-23's:
 * @rajgokal's "white leather bomber" (Jensen the White), judged a yes at 920 views.
 */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';
import { KEY_ACCOUNTS, KEY_PEOPLE } from '@insidor/platform-x/key-accounts.ts';

import { keyAuthorLets, looksLikeReply } from './key-author.ts';

const raj = { handle: 'rajgokal', body: 'if you’re in high fashion and you make a white leather bomber, you should have exactly one focus right now https://t.co/SQc2hucyFS', ownYes: true };

test("Raj's own yes post skips the views bar, with or without the @ and in any case", () => {
  assert.equal(keyAuthorLets(raj, DEFAULT_POLICY), true);
  assert.equal(keyAuthorLets({ ...raj, handle: '@RajGokal' }, DEFAULT_POLICY), true);
});

test('without the judge\'s own yes it does not', () => {
  assert.equal(keyAuthorLets({ ...raj, ownYes: false }, DEFAULT_POLICY), false);
});

test('a brand account\'s own post does not: its yes posts were promotions', () => {
  assert.equal(keyAuthorLets({ ...raj, handle: 'phantom', body: 'touching palm trees &gt; touching grass' }, DEFAULT_POLICY), false);
  assert.equal(keyAuthorLets({ ...raj, handle: 'solana', body: 'Breakpoint mode activated 🇬🇧' }, DEFAULT_POLICY), false);
});

test('a reply does not, a post that mentions someone later does', () => {
  assert.equal(looksLikeReply('@Pumpfun @SuiNetwork https://t.co/DwH7HUeosM'), true);
  assert.equal(keyAuthorLets({ ...raj, handle: 'a1lon9', body: '@Pumpfun @SuiNetwork https://t.co/DwH7HUeosM' }, DEFAULT_POLICY), false);
  assert.equal(keyAuthorLets({ ...raj, body: 'gm to @solana' }, DEFAULT_POLICY), true);
});

test('an unknown account, or no handle, does not', () => {
  assert.equal(keyAuthorLets({ ...raj, handle: 'someone' }, DEFAULT_POLICY), false);
  assert.equal(keyAuthorLets({ ...raj, handle: null }, DEFAULT_POLICY), false);
});

test('off with the key-accounts switch', () => {
  const off = { ...DEFAULT_POLICY, judge: { ...DEFAULT_POLICY.judge, resurface: { ...DEFAULT_POLICY.judge.resurface, keyAccountsOn: false } } };
  assert.equal(keyAuthorLets(raj, off), false);
});

test('every key person is a key account too', () => {
  for (const p of KEY_PEOPLE) assert.ok(KEY_ACCOUNTS.includes(p), p);
});
