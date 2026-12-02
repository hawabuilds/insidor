/**
 * The projector's reading of a coin's facts for the older-coin verdict (older-on-card.ts `olderVerdictOf`):
 * a market number the venue did not give is unknown, never zero — a curve with no pool is not a thin pool,
 * and a coin with no reading at all is unread, not dead. The verdict itself is core's (match/older-on-card.ts).
 */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import type { Millis } from '@insidor/contracts';
import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';

import { olderVerdictOf } from './older-on-card.ts';
import type { CoinFacts, MarketNumber } from './project.ts';

const MIN = 60_000;
const DAY = 1_440 * MIN;
const NOW = 1_800_000_000_000;
const POSTED = NOW - 30 * MIN;
const known = (amount: number): MarketNumber => ({ known: true, amount });
const absent: MarketNumber = { known: false, why: 'no_market' } as MarketNumber;

const facts = (o: { mintedAt: number | null; at?: number; cap?: MarketNumber; liquidity?: MarketNumber } | null, read = true): CoinFacts =>
  ({
    coinId: 'solana:A', ticker: 'A', name: 'A', address: 'A', venueLabel: 'pump.fun', imageUrl: null,
    mintedAt: (o?.mintedAt ?? null) as Millis | null,
    market: !read || o === null
      ? null
      : {
          takenAt: (o.at ?? NOW - 3 * MIN) as Millis, priceUsd: absent, marketCapUsd: o.cap ?? absent, marketCapBasis: null, liquidityUsd: o.liquidity ?? absent,
          priceChange24h: absent, volume1hUsd: absent, trades1h: absent, tradable: false,
        },
  }) as CoinFacts;

test('★ $JAMES on Elon\'s second post: made a month before, read minutes ago with no market — dead', () => {
  assert.equal(olderVerdictOf(facts({ mintedAt: NOW - 31 * DAY }), POSTED, NOW, DEFAULT_POLICY), 'dead');
});

test('★ $hello on the CGI man\'s new post: two weeks old, $300k in a $60k pool — alive', () => {
  assert.equal(olderVerdictOf(facts({ mintedAt: NOW - 14 * DAY, cap: known(300_000), liquidity: known(60_000) }), POSTED, NOW, DEFAULT_POLICY), 'alive');
});

test('a coin on its curve has no pool to read: its cap alone decides', () => {
  assert.equal(olderVerdictOf(facts({ mintedAt: NOW - 3 * DAY, cap: known(20_000) }), POSTED, NOW, DEFAULT_POLICY), 'alive');
  assert.equal(olderVerdictOf(facts({ mintedAt: NOW - 3 * DAY, cap: known(20_000), liquidity: known(4_000) }), POSTED, NOW, DEFAULT_POLICY), 'dead');
});

test('★ no reading held, or none within the day: unread, never alive', () => {
  assert.equal(olderVerdictOf(facts({ mintedAt: NOW - 3 * DAY }, false), POSTED, NOW, DEFAULT_POLICY), 'unread');
  assert.equal(olderVerdictOf(facts({ mintedAt: NOW - 3 * DAY, at: NOW - 2 * DAY, cap: known(288_000), liquidity: known(50_000) }), POSTED, NOW, DEFAULT_POLICY), 'unread');
});

test('a coin made in the minutes before the post, or after it, is not an older coin', () => {
  assert.equal(olderVerdictOf(facts({ mintedAt: POSTED - 5 * MIN }), POSTED, NOW, DEFAULT_POLICY), 'made_with_post');
  assert.equal(olderVerdictOf(facts({ mintedAt: POSTED + 5 * MIN }), POSTED, NOW, DEFAULT_POLICY), 'made_with_post');
  /* An unknown launch is judged as an older coin: it never stands on the card by default. */
  assert.equal(olderVerdictOf(facts({ mintedAt: null }), POSTED, NOW, DEFAULT_POLICY), 'dead');
});
