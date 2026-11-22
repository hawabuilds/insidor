/** The projector files a post the owner's repeat list holds as OWNER_REPEAT, and the feed holds it. */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';

import { withOwnerRepeat } from './owner-repeat.ts';

const P = DEFAULT_POLICY;
const row = (over: { source_author_id?: string; proposed_name?: string | null; kind_label?: string | null } = {}) => ({
  item_id: 'x:1',
  source: 'x',
  source_author_id: over.source_author_id ?? '42',
  proposed_name: over.proposed_name === undefined ? 'FIONA' : over.proposed_name,
  kind_label: over.kind_label === undefined ? null : over.kind_label,
});
const hold = { accounts: new Map([['x:ohio', 6]]), names: new Map([['gehlee', 16]]) };

test('★ a listed name or account is filed OWNER_REPEAT', () => {
  assert.equal(withOwnerRepeat([row({ proposed_name: 'GEHLEE' })], hold, P)[0]?.kind_label, 'OWNER_REPEAT');
  assert.equal(withOwnerRepeat([row({ source_author_id: 'ohio' })], hold, P)[0]?.kind_label, 'OWNER_REPEAT');
  assert.equal(withOwnerRepeat([row({ proposed_name: 'GEHLEE', kind_label: 'OTHER' })], hold, P)[0]?.kind_label, 'OWNER_REPEAT', 'OTHER holds nothing, so the list decides');
});

test('a post nobody listed is left as it was', () => {
  const r = row();
  assert.equal(withOwnerRepeat([r], hold, P)[0], r);
});

test('a post another kind already holds keeps its own kind', () => {
  assert.equal(withOwnerRepeat([row({ proposed_name: 'GEHLEE', kind_label: 'SPORT' })], hold, P)[0]?.kind_label, 'SPORT');
});

test('an empty list changes nothing', () => {
  const r = row({ proposed_name: 'GEHLEE' });
  assert.deepEqual(withOwnerRepeat([r], { accounts: new Map(), names: new Map() }, P), [r]);
});
