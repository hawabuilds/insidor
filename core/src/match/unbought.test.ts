/**
 * The two chain tests of a cap nobody bought, on $mog's real accounts and curve (22 Nov 2026) and on
 * the coins they must never touch: a coin with a full list of holders, a small coin few people hold
 * at a cap they could carry, and any coin on the usual curve.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';

import { holdersOf, neverRose, thinlyHeld, topHeavy } from './unbought.ts';

const U = DEFAULT_POLICY.oneCoin.unbought;
const BARS = { ...U, maxCapPerHolder: DEFAULT_POLICY.oneCoin.maxCapPerBuyer };

/* $mog 4rtPE…, 22 Nov 22:15 UTC: a wallet holding half its 2B tokens, the curve, and two accounts with a hundredth of a percent each. */
const MOG = ['1008585380', '991158589', '155178', '100851'];
/* A coin people bought: twenty accounts, the curve the largest with two fifths of the supply. */
const BOUGHT = ['403000000', '61000000', '48000000', ...Array.from({ length: 17 }, (_, i) => String(30_000_000 - i * 1_000_000))];

test('★ $mog: four accounts hold it at $53K, over $4K for each of them — thinly held', () => {
  assert.equal(holdersOf(MOG), 4);
  assert.equal(thinlyHeld(MOG, 53_175.28, BARS), true);
  /* $CHUD BNksz… (pushed 19 Nov at $83,237), its accounts as the chain lists them on 22 Nov: the curve, two wallets, three emptied. */
  const chud = ['983966544', '353843', '82969', '0', '0', '0'];
  assert.equal(holdersOf(chud), 3);
  assert.equal(thinlyHeld(chud, 83_237, BARS), true);
  assert.equal(neverRose({ openedAt: 38.6, risen: 1 }, BARS), true, 'and its curve opened at 39 times the usual price, with under a cent paid in');
});

test('★ a full list is not a count, a small coin its holders can carry is not thin, and an unread cap or an empty list is no claim', () => {
  assert.equal(holdersOf(BOUGHT), BARS.listSize);
  assert.equal(thinlyHeld(BOUGHT, 5_000_000, BARS), false, 'twenty listed may be twenty thousand');
  /* Seven accounts at $15K, a coin minutes old: $2.1K each, under the bar. */
  assert.equal(thinlyHeld(['600000000', '90000000', '80000000', '70000000', '60000000', '50000000', '50000000'], 15_000, BARS), false);
  assert.equal(thinlyHeld(MOG, 16_000, BARS), false, 'exactly the bar for four is not over it');
  assert.equal(thinlyHeld(MOG, null, BARS), false, 'no cap read: no claim');
  assert.equal(thinlyHeld([], 53_175.28, BARS), false, 'nothing listed is a read that found nothing, not a coin nobody holds');
  assert.equal(thinlyHeld(['0', '0', '0'], 53_175.28, BARS), false);
  assert.equal(thinlyHeld(MOG, 53_175.28, { ...BARS, maxCapPerHolder: 0 }), false, 'zero switches it off, as the trade rule\'s bar');
  assert.equal(holdersOf(['500', '0', 'x', '12']), 2, 'an emptied account and a misread amount hold nothing (the amounts arrive in whole tokens)');
});

test('★ the curve is asked only where the supply is still nearly all in a few hands', () => {
  assert.equal(topHeavy(MOG, BARS), true, 'three accounts hold 99.99% of it');
  assert.equal(topHeavy(BOUGHT, BARS), false, 'the curve, and the two largest buyers, hold half');
  assert.equal(topHeavy(['100851', '991158589', '1008585380', '155178'], BARS), true, 'whatever order the list came in');
  assert.equal(topHeavy([], BARS), false);
  assert.equal(topHeavy(['0', '0'], BARS), false);
});

test('★ $mog never rose: its curve opened at 27 times the usual price and 81 cents of real money had not moved it; the usual curve is never touched', () => {
  assert.equal(neverRose({ openedAt: 26.759, risen: 1.00003 }, BARS), true);
  /* The usual curve, untouched or a fifth sold, at any cap: it opened where every coin opens. */
  assert.equal(neverRose({ openedAt: 1, risen: 1 }, BARS), false);
  assert.equal(neverRose({ openedAt: 1, risen: 1.422 }, BARS), false);
  /* A curve made to open high that people then paid a quarter up: it is running by its own measure. */
  assert.equal(neverRose({ openedAt: 26.759, risen: BARS.minRise }, BARS), false);
  assert.equal(neverRose({ openedAt: BARS.maxOpening, risen: 1 }, BARS), false, 'at the bar is not above it');
  assert.equal(neverRose(null, BARS), false, 'no curve to ask: no claim');
});
