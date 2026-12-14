/**
 * The shared safety rules (coin-safety.ts): the trader row (holds, sold out, by transfer, unknown) and the
 * honeypot row. They are tested together, in one place, because three surfaces call them: the coin page, the read
 * service's still-hold and sold-out counts, and `pnpm risk`. If a rule drifts here unnoticed, all three move with
 * it; if a surface stops calling these, the page, the counts and the tool disagree again, as they did on
 * 2026-12-14 (10 vs 11 sold out, "unknown" vs "No").
 *
 * The cases pin the product rule too: a figure the source left out is `unknown`, never "sold out" or "by
 * transfer", unless the wallet's own sells settle it; a tiny buy is a buy (no dust rule, the owner's call); and
 * our honeypot "No" needs three read facts, never an address's shape.
 */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { honeypotRow, leftOfShare, traderLeft } from './coin-safety.ts';

const left = (bought: number | null, sold: number | null, balance: number | null) => traderLeft({ bought, sold, balance }).left;

test('bought none: by transfer; a tiny buy is read on its share like any buy (no dust rule)', () => {
  assert.deepEqual(traderLeft({ bought: 0, sold: 5_000_000, balance: 0 }), { left: 'by_transfer', heldShare: null });
  /* 2orG, 2026-12-14: a few tokens bought against millions sold, none left: sold out, by its own figures. */
  assert.equal(left(700, 5_000_000, 0), 'sold_out');
  /* A tiny buy and a big balance reads as holding it all: the share is the source's figures, not trimmed. */
  assert.deepEqual(traderLeft({ bought: 10, sold: 5_000_000, balance: 3_000_000 }), { left: 'holds', heldShare: 1 });
  assert.deepEqual(traderLeft({ bought: 5, sold: null, balance: 5 }), { left: 'holds', heldShare: 1 });
});

test('bought not given is unknown, never by transfer', () => {
  assert.equal(left(null, 5_000_000, 0), 'unknown');
  assert.equal(left(null, null, null), 'unknown');
});

test('balance not given: sold out only when its sells reach 95% of its buys; else unknown', () => {
  /* The $Punch top trader: bought 9.17M, sold 21.7M, balance left out. */
  assert.deepEqual(traderLeft({ bought: 9_170_898, sold: 21_701_989, balance: null }), { left: 'sold_out', heldShare: null });
  assert.equal(left(1_000, 950, null), 'sold_out');
  assert.equal(left(1_000, 949, null), 'unknown');
  assert.equal(left(1_000, null, null), 'unknown');
});

test('a buyer still holds at 5% of what it bought or more, sold out below', () => {
  assert.equal(left(1_000, 1_000, 50), 'holds');
  assert.equal(left(1_000, 1_000, 49), 'sold_out');
  assert.deepEqual(traderLeft({ bought: 1_000, sold: null, balance: 2_000 }), { left: 'holds', heldShare: 1 });
});

test('a reply kept from before the row was sent reads its share the old way; no share is unknown', () => {
  assert.equal(leftOfShare(null), 'unknown');
  assert.equal(leftOfShare(0.04), 'sold_out');
  assert.equal(leftOfShare(0.05), 'holds');
});

test("honeypot: the source's yes/no as given; our 'No' needs a launchpad coin, freeze renounced and no transfer rules", () => {
  const ours = { honeypot: 'unknown' as const, freezeAuthority: 'no' as const, launchpadCoin: true, transferRules: 'none' as const };
  assert.deepEqual(honeypotRow({ ...ours, honeypot: 'yes' }), { value: 'yes', ours: false });
  assert.deepEqual(honeypotRow({ ...ours, honeypot: 'no', launchpadCoin: false }), { value: 'no', ours: false });
  assert.deepEqual(honeypotRow(ours), { value: 'no', ours: true });
  /* Not a launchpad coin by any read fact (an address that merely looks like one is not passed in): unknown. */
  assert.deepEqual(honeypotRow({ ...ours, launchpadCoin: false }), { value: 'unknown', ours: false });
  assert.deepEqual(honeypotRow({ ...ours, freezeAuthority: 'yes' }), { value: 'unknown', ours: false });
  assert.deepEqual(honeypotRow({ ...ours, freezeAuthority: null }), { value: 'unknown', ours: false });
  /* A transfer fee or hook can stop or tax a sale; rules not read settle nothing. */
  assert.deepEqual(honeypotRow({ ...ours, transferRules: 'some' }), { value: 'unknown', ours: false });
  assert.deepEqual(honeypotRow({ ...ours, transferRules: null }), { value: 'unknown', ours: false });
});
