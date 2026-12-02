/**
 * An older coin on a new post's card (older-on-card.ts): alive or not shown, and the coin a post's
 * picture names by its character. Cases from the owner's corrections of 2 Dec 2026: $hello (made
 * 14 Nov, $160k) on 4ねにちわ, and $JAMES (made 31 Oct, no market) on Elon's second "Starlink saves lives".
 */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { characterCoin, olderCoinVerdict, standsOnCard, type CharacterAnswer } from './older-on-card.ts';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const BARS = { aliveWithinMs: DAY, minCapUsd: 15_000, minLiquidityUsd: 10_000, launchLeadMs: 10 * MIN };
const POSTED = 1_796_000_000_000;
const NOW = POSTED + 2 * HOUR;

const read = (agoMs: number, capUsd: number | null, liquidityUsd: number | null) => ({ takenAtMs: NOW - agoMs, capUsd, liquidityUsd });

test('★ $JAMES on the second Starlink post: made a month before, read a minute ago with no market — dead, off the card', () => {
  const v = olderCoinVerdict({ launchedAtMs: POSTED - 30 * DAY, reading: read(MIN, null, null) }, POSTED, NOW, BARS);
  assert.equal(v, 'dead');
  assert.equal(standsOnCard(v), false);
});

test('★ $hello on 4ねにちわ: made 16 days before, $162k in a $34k pool an hour ago — alive, on the card', () => {
  const v = olderCoinVerdict({ launchedAtMs: POSTED - 16 * DAY, reading: read(HOUR, 162_060, 33_916) }, POSTED, NOW, BARS);
  assert.equal(v, 'alive');
  assert.equal(standsOnCard(v), true);
});

test('a coin made with the post or after it is not an older coin: it stands whatever its market says', () => {
  assert.equal(olderCoinVerdict({ launchedAtMs: POSTED + 5 * MIN, reading: null }, POSTED, NOW, BARS), 'made_with_post');
  assert.equal(olderCoinVerdict({ launchedAtMs: POSTED - 5 * MIN, reading: read(MIN, null, null) }, POSTED, NOW, BARS), 'made_with_post', 'inside the launch lead');
  assert.equal(olderCoinVerdict({ launchedAtMs: POSTED - 11 * MIN, reading: read(MIN, null, null) }, POSTED, NOW, BARS), 'dead', 'just past the lead: older');
});

test('★ unread is not alive: a last reading older than the day, or none, is "we cannot tell" and the card does not offer it', () => {
  /* paws: $288k on its last reading, two and a half days before the card. */
  assert.equal(olderCoinVerdict({ launchedAtMs: POSTED - 30 * DAY, reading: read(2.5 * DAY, 287_858, 57_342) }, POSTED, NOW, BARS), 'unread');
  assert.equal(olderCoinVerdict({ launchedAtMs: POSTED - 30 * DAY, reading: null }, POSTED, NOW, BARS), 'unread');
  assert.equal(standsOnCard('unread'), false);
});

test('an unknown launch is judged as an older coin: we cannot say it was made with the post', () => {
  assert.equal(olderCoinVerdict({ launchedAtMs: null, reading: read(MIN, 50_000, 20_000) }, POSTED, NOW, BARS), 'alive');
  assert.equal(olderCoinVerdict({ launchedAtMs: null, reading: read(MIN, null, null) }, POSTED, NOW, BARS), 'dead');
  assert.equal(olderCoinVerdict({ launchedAtMs: POSTED - DAY, reading: read(MIN, 50_000, 20_000) }, null, NOW, BARS), 'alive', 'a post of unknown time: the same');
});

test('the bars: under the cap, or in a thin pool, is dead; a coin on its curve (no pool, no liquidity) is not thin', () => {
  assert.equal(olderCoinVerdict({ launchedAtMs: POSTED - DAY, reading: read(MIN, 3_607, 3_769) }, POSTED, NOW, BARS), 'dead', 'Himmel at $3.6k');
  assert.equal(olderCoinVerdict({ launchedAtMs: POSTED - DAY, reading: read(MIN, 40_000, 4_000) }, POSTED, NOW, BARS), 'dead', 'a $4k pool');
  assert.equal(olderCoinVerdict({ launchedAtMs: POSTED - DAY, reading: read(MIN, 40_000, null) }, POSTED, NOW, BARS), 'alive', 'on its curve');
  assert.equal(olderCoinVerdict({ launchedAtMs: POSTED - DAY, reading: read(MIN, 15_000, 10_000) }, POSTED, NOW, BARS), 'alive', 'at the bars');
});

const yes = (narrativeId: string): CharacterAnswer => ({ narrativeId, answer: 'yes' });
const no = (narrativeId: string): CharacterAnswer => ({ narrativeId, answer: 'no' });

test('★ the CGI man: a "yes" to one of the Japanese Meme Man narrative\'s pictures names its coin', () => {
  const coins = new Map([['n-mememan', 'HELLO'], ['n-frog', 'NAIWA']]);
  assert.equal(characterCoin([yes('n-mememan')], coins), 'HELLO');
  assert.equal(characterCoin([yes('n-mememan'), yes('n-mememan')], coins), 'HELLO', 'two pictures, both yes');
});

test('★ never denied: a "no" or an "unsure" to any picture of the narrative and it does not count', () => {
  const coins = new Map([['n-mememan', 'HELLO']]);
  assert.equal(characterCoin([yes('n-mememan'), no('n-mememan')], coins), null);
  assert.equal(characterCoin([yes('n-mememan'), { narrativeId: 'n-mememan', answer: 'unsure' }], coins), null);
  assert.equal(characterCoin([no('n-mememan')], coins), null);
  assert.equal(characterCoin([], coins), null);
});

test('two narratives naming two coins is a question we cannot answer: none; the same coin twice, or a narrative with no coin, is no conflict', () => {
  const coins = new Map([['n-a', 'GTA'], ['n-b', 'GTA'], ['n-c', 'DOOM']]);
  assert.equal(characterCoin([yes('n-a'), yes('n-c')], coins), null);
  assert.equal(characterCoin([yes('n-a'), yes('n-b')], coins), 'GTA');
  assert.equal(characterCoin([yes('n-a'), yes('n-nocoin')], coins), 'GTA');
  assert.equal(characterCoin([yes('n-nocoin')], coins), null);
  assert.equal(characterCoin([yes('n-a'), no('n-c')], coins), 'GTA', 'a narrative denied names nothing');
});
