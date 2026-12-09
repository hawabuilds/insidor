/**
 * The maker step (work/maker-coin.ts), replayed on 2 Dec's case: @AbhinavXJ's "college students thank
 * me later" (30 Nov, 576k views, coined as $JELLYKIT), then at 08:43 his post carrying $Jellykit's
 * address broken over two lines. Beside it the ones that must not push: a caller who names an address a
 * day, a maker warning people off a copy, a coin nothing ties to the maker's post, a repost. No network
 * and no database: the repo, the search and the queue are fakes.
 */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import type { Millis } from '@insidor/contracts';
import type { CoinSearchHit } from '@insidor/contracts/ports/coin-search.ts';
import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';
import type { AddressPost, MakerCoinedPost } from '@insidor/store';

import type { Logger } from '../log.ts';
import { aboutMaker, addressesIn, liveHit, makerCoinPass, makerCoinState, makerPosts, warns, type MakerCoinDeps } from './maker-coin.ts';

const quiet: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined, child: () => quiet };
const NOW = Date.parse('2026-12-02T08:54:00Z');
const MIN = 60_000;
const DAY = 86_400_000;

const JELLY = 'As3rxG4S3zAfWiKfxdJmZNP2YERkif94yio9MZ7Jpump';
const FIRST = '6fZGmytn9TRPUwMYAxehRNpbo7AFDsKGT7dsGBpupump';
const ABHINAV_TEXT =
  "I've made https://t.co/eo31h3c9Hd free to use for all students.\nIt already has 1,000,000 + users and I needed funds to keep it going and keep building it further.\n\n" +
  "Someone launched a coin on pumpfun for Jellykit and send the fees to me. I am not endorsing or advising anyone to buy the coin, but I'm claiming fees from this coin\n\n" +
  'As3rxG4S3zAfWiKfxdJmZNP2YERkif9\n4yio9MZ7Jpump';

const post = (itemId: string, authorKey: string, handle: string, text: string, postedAgoMs = 11 * MIN): AddressPost => ({
  itemId, authorKey, handle, picture: null, postedAt: NOW - postedAgoMs, firstSeenAt: NOW - MIN, text, media: [],
});
const coined = (itemId: string, postedAgoMs: number, reach: number, addresses: string[], names: string[]): MakerCoinedPost => ({ itemId, postedAt: NOW - postedAgoMs, reach, addresses, names });
const hit = (address: string, name: string, over: Partial<CoinSearchHit> = {}): CoinSearchHit => ({
  address, name, ticker: name, venue: 'curve', marketAddress: null, createdAt: NOW - 2 * 3_600_000, marketCapUsd: 52_000, volume1hUsd: 40_000, trades1h: 900, imageUrl: 'https://dd.dexscreener.com/a.png', source: 'dexscreener', ...over,
});

test('addresses: whole, broken over two lines, after a colon; never a word that only ends in pump', () => {
  assert.deepEqual(addressesIn(ABHINAV_TEXT), [JELLY]);
  assert.deepEqual(addressesIn(`CA: ${FIRST} go`), [FIRST]);
  assert.deepEqual(addressesIn(`solana:${JELLY}\n\n${JELLY}`), [JELLY]);
  assert.deepEqual(addressesIn('we pump it, the pumpkin pump'), []);
});

test('a warning is not a claim; "not endorsing … but claiming fees" is not a warning', () => {
  assert.equal(warns(ABHINAV_TEXT), false);
  assert.equal(warns(`Beware: this is NOT my coin ${JELLY}`), true);
  assert.equal(warns(`fake token, do not buy ${JELLY}`), true);
  assert.equal(warns(`I have no coin. ${JELLY} is a scam`), true);
});

test('about the maker: a coin that linked the post, a same-named coin, or a name in the post; else null', () => {
  const mine = [coined('x:2127243601809928271', 2 * DAY, 576_657, [FIRST], ['JELLYKIT', 'Jellykit'])];
  assert.equal(aboutMaker({ address: FIRST, name: 'Jellykit', ticker: 'JELLYKIT' }, mine, ''), 'link');
  assert.equal(aboutMaker({ address: JELLY, name: 'Jellykit', ticker: 'Jellykit' }, mine, ''), 'name');
  assert.equal(aboutMaker({ address: JELLY, name: 'Jelly Kit', ticker: 'JK' }, [coined('p', DAY, 600_000, ['other'], ['STUDENTS'])], ABHINAV_TEXT), 'words');
  assert.equal(aboutMaker({ address: JELLY, name: 'Pupkit', ticker: 'PUPKIT' }, mine, ABHINAV_TEXT), null);
});

test('maker posts: another, earlier post, inside the window, over the views floor', () => {
  const p = post('x:2128047275910033741', 'x:a', 'AbhinavXJ', ABHINAV_TEXT);
  const all = [coined('x:2127243601809928271', 2 * DAY, 576_657, [FIRST], []), coined('x:small', DAY, 4_000, [FIRST], []), coined('x:old', 20 * DAY, 2_000_000, [FIRST], []), coined('x:2128047275910033741', 11 * MIN, 900_000, [JELLY], [])];
  assert.deepEqual(makerPosts(all, p, 14 * DAY, 100_000).map((c) => c.itemId), ['x:2127243601809928271']);
});

test('alive: exactly this address, at the cap floor and trades bar', () => {
  assert.equal(liveHit([hit(JELLY, 'Jellykit')], JELLY, 8_000, 20)?.address, JELLY);
  assert.equal(liveHit([hit(FIRST, 'Jellykit')], JELLY, 8_000, 20), null, 'another address');
  assert.equal(liveHit([hit(JELLY, 'Jellykit', { marketCapUsd: 5_000 })], JELLY, 8_000, 20), null, 'under the floor');
  assert.equal(liveHit([hit(JELLY, 'Jellykit', { trades1h: null })], JELLY, 8_000, 20), null, 'trades unknown is not alive');
});

interface World {
  readonly posts: AddressPost[];
  readonly coined: Record<string, MakerCoinedPost[]>;
  readonly texts: Record<string, string[]>;
  readonly hits: Record<string, CoinSearchHit[]>;
}

function deps(w: World, queued: { userId: string; facts: Record<string, unknown>; subject: string }[], kept: { address: string; itemId: string }[] = []): MakerCoinDeps {
  return {
    repo: {
      addressPosts: async () => w.posts,
      coinedPosts: async (a) => w.coined[a] ?? [],
      authorTexts: async (a) => w.texts[a] ?? [],
      recordPost: async (address, itemId) => void kept.push({ address, itemId }),
    },
    search: { search: async (term) => ({ hits: w.hits[term] ?? [], capped: false }) },
    push: { everyoneIds: async () => ['u1', 'u2'], queue: async (userId, a) => void queued.push({ userId, facts: a.facts, subject: a.subject }) },
    policy: DEFAULT_POLICY,
    mode: 'live',
    log: quiet,
    now: () => NOW as Millis,
  };
}

test("★ 2 Dec: AbhinavXJ's address post pushes $Jellykit to everyone, once", async () => {
  const w: World = {
    posts: [post('x:2128047275910033741', 'x:1663994484529717249', 'AbhinavXJ', ABHINAV_TEXT)],
    coined: { 'x:1663994484529717249': [coined('x:2127243601809928271', 2 * DAY + 5 * 3_600_000, 576_657, [FIRST], ['JELLYKIT', 'Jellykit'])] },
    texts: { 'x:1663994484529717249': [ABHINAV_TEXT] },
    hits: { [JELLY]: [hit(JELLY, 'Jellykit')] },
  };
  const queued: { userId: string; facts: Record<string, unknown>; subject: string }[] = [];
  const state = makerCoinState();
  const kept: { address: string; itemId: string }[] = [];
  const r = await makerCoinPass(deps(w, queued, kept), state);
  assert.deepEqual(r, { read: 1, makers: 1, pushed: 1 });
  assert.deepEqual(kept, [{ address: JELLY, itemId: 'x:2128047275910033741' }], 'the address post is kept as the coin\'s post');
  assert.deepEqual(queued.map((q) => q.userId), ['u1', 'u2']);
  assert.equal(queued[0]!.subject, JELLY);
  assert.equal(queued[0]!.facts['makerPost'], true);
  assert.equal(queued[0]!.facts['author'], '@AbhinavXJ');
  assert.equal((await makerCoinPass(deps(w, queued), state)).pushed, 0, 'decided: not pushed again');
});

test('not pushed: a caller, a warning, an unrelated coin, a quiet coin, no coined post', async () => {
  const maker = [coined('x:viral', DAY, 576_657, [FIRST], ['JELLYKIT'])];
  const run = async (w: Partial<World>) => {
    const queued: { userId: string; facts: Record<string, unknown>; subject: string }[] = [];
    await makerCoinPass(deps({ posts: [], coined: { 'x:a': maker }, texts: {}, hits: { [JELLY]: [hit(JELLY, 'Jellykit')] }, ...w }, queued), makerCoinState());
    return queued.length;
  };
  const p = post('x:1', 'x:a', 'maker', ABHINAV_TEXT);
  assert.equal(await run({ posts: [p] }), 2, 'the control pushes');
  assert.equal(await run({ posts: [p], texts: { 'x:a': [`${FIRST} today`, 'CA 9scVbbC7HUwXaBmo8bnYfm2Pa5oouZpjy2NvrvwLpump'] } }), 0, 'names three addresses: a caller');
  assert.equal(await run({ posts: [post('x:1', 'x:a', 'maker', `Beware, fake coin: ${JELLY}`)] }), 0, 'a warning');
  assert.equal(await run({ posts: [post('x:1', 'x:a', 'maker', `gm ${JELLY}`)], hits: { [JELLY]: [hit(JELLY, 'Pupkit')] } }), 0, 'nothing ties the coin to the maker');
  assert.equal(await run({ posts: [p], hits: { [JELLY]: [hit(JELLY, 'Jellykit', { trades1h: 3 })] } }), 0, 'not trading');
  assert.equal(await run({ posts: [p], coined: {} }), 0, 'no coined post');
  assert.equal(await run({ posts: [post('x:1', 'x:a', 'maker', ABHINAV_TEXT, 5 * 3_600_000)] }), 0, 'posted too long ago');
});

test('a coin not yet trading is looked at again next pass, while the post is in the window', async () => {
  const w: World = { posts: [post('x:1', 'x:a', 'maker', ABHINAV_TEXT)], coined: { 'x:a': [coined('x:viral', DAY, 576_657, [FIRST], ['JELLYKIT'])] }, texts: {}, hits: { [JELLY]: [hit(JELLY, 'Jellykit', { trades1h: 3 })] } };
  const queued: { userId: string; facts: Record<string, unknown>; subject: string }[] = [];
  const state = makerCoinState();
  assert.equal((await makerCoinPass(deps(w, queued), state)).pushed, 0);
  w.hits[JELLY] = [hit(JELLY, 'Jellykit')];
  assert.equal((await makerCoinPass(deps(w, queued), state)).pushed, 1);
});

test("★ 9 Dec $TWO: the push is not lost when keeping the post fails; nothing is kept for a push that failed", async () => {
  const w: World = { posts: [post('x:1', 'x:a', 'maker', ABHINAV_TEXT)], coined: { 'x:a': [coined('x:viral', DAY, 576_657, [FIRST], ['JELLYKIT'])] }, texts: {}, hits: { [JELLY]: [hit(JELLY, 'Jellykit')] } };
  const queued: { userId: string; facts: Record<string, unknown>; subject: string }[] = [];
  const broken = { ...deps(w, queued), repo: { ...deps(w, queued).repo, recordPost: async () => { throw new Error('db down'); } } };
  assert.equal((await makerCoinPass(broken, makerCoinState())).pushed, 1);
  assert.equal(queued.length, 2);
  const kept: { address: string; itemId: string }[] = [];
  const failing = { ...deps(w, queued, kept), push: { everyoneIds: async () => ['u1'], queue: async () => { throw new Error('queue down'); } } };
  assert.equal((await makerCoinPass(failing, makerCoinState())).pushed, 0);
  assert.deepEqual(kept, []);
});
