/** Which kind answers hold a post: the policy's list, and ADULT whatever the list says. */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';

import { heldKind, isAlwaysHeld, UNWANTED_KINDS } from './kinds.ts';
import { viralEligible } from './viral.ts';

test('a label holds only while the policy lists it', () => {
  assert.equal(heldKind('SPORT', ['SPORT']), 'SPORT');
  assert.equal(heldKind(' sport ', ['SPORT']), 'SPORT', 'as the model may case and pad it');
  assert.equal(heldKind('AD', ['SPORT']), null);
  assert.equal(heldKind('OTHER', ['SPORT']), null);
  assert.equal(heldKind('MADE_UP', ['MADE_UP']), null, 'an unknown label holds nothing');
  assert.equal(heldKind(null, ['SPORT']), null);
});

test('★ ADULT holds with an empty list, in any case, and the live policy lists it', () => {
  assert.equal(heldKind('ADULT', []), 'ADULT');
  assert.equal(heldKind('adult', []), 'ADULT');
  assert.equal(isAlwaysHeld(' Adult '), true);
  assert.equal(isAlwaysHeld('TRAGEDY'), false);
  assert.ok(DEFAULT_POLICY.judge.heldKinds.includes('ADULT'));
  assert.equal(heldKind('ADULT', DEFAULT_POLICY.judge.heldKinds), 'ADULT');
});

test('the owner\'s unwanted kinds (plush, mascot, reality TV) are held by the live policy and only a viral moment lifts them', () => {
  for (const k of UNWANTED_KINDS) {
    assert.equal(heldKind(k, DEFAULT_POLICY.judge.heldKinds), k);
    assert.equal(heldKind(` ${k.toLowerCase()} `, DEFAULT_POLICY.judge.heldKinds), k, 'read as the model may vary it');
    assert.equal(heldKind(k, []), null, 'held only while policy lists it');
    assert.equal(viralEligible(true, k, DEFAULT_POLICY), true);
  }
});
