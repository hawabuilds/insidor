/**
 * The uncharged failure: still an outage to a caller that only knows outages, told apart by anything
 * that asks, and the only two failures the money path may book at nothing.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { OutOfCredit } from './billing.ts';
import { BudgetRefused, VendorShapeError, VendorUnavailable } from './errors.ts';
import { costNothing, isNotCharged, NotCharged } from './not-charged.ts';

test('a call the vendor did not charge for is an outage that says so, with its status', () => {
  const e = new NotCharged('posts-vendor', 'GET /search', 'responded 503', 503);
  assert.ok(e instanceof VendorUnavailable);
  assert.equal(e.name, 'NotCharged');
  assert.equal(e.status, 503);
  assert.equal(e.message, 'posts-vendor unavailable at GET /search: responded 503, not charged');
  assert.equal(isNotCharged(e), true);
  assert.equal(isNotCharged(new VendorUnavailable('posts-vendor', 'GET /search', 'responded 503', 503)), false);
});

test('★ only the vendor\'s word and a billing refusal cost nothing; every other failure was billed for all we know', () => {
  assert.equal(costNothing(new NotCharged('v', 'GET /', 'responded 503', 503)), true);
  assert.equal(costNothing(new OutOfCredit('v', 'GET /', 'payment required', 402)), true);
  assert.equal(costNothing(new VendorUnavailable('v', 'GET /', 'responded 503', 503)), false);
  assert.equal(costNothing(new VendorUnavailable('v', 'GET /', 'request failed: The operation was aborted due to timeout')), false);
  assert.equal(costNothing(new VendorShapeError('v', 'tweets', 'is a string')), false);
  assert.equal(costNothing(new BudgetRefused('v', 'search', 'soft stop reached')), false);
  assert.equal(costNothing(new Error('anything else')), false);
  assert.equal(costNothing(undefined), false);
});
