/**
 * The key-people step (work/key-people.ts), replayed on 23 Nov's case: @rajgokal's white-jacket
 * Jensen at 14:39, the hour's hot names JENSEN / JENSENHUANG / LEATHERJACKET, $JENSEN running at
 * ~$1.9M traded in the hour, a dead $JENSEN copy, and $Jacket the coin-and-post question says "no"
 * to. No network and no database: the source, the search, the question and the queue are fakes.
 */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import type { Author, Item, Millis } from '@insidor/contracts';
import { authorKey, itemId, sourceId } from '@insidor/contracts/ids.ts';
import type { CoinSearchHit } from '@insidor/contracts/ports/coin-search.ts';
import type { CoinPostCheckPort, CoinPostSides } from '@insidor/contracts/ports/judge.ts';
import type { Discovered, DiscoveryQuery } from '@insidor/contracts/ports/platform.ts';
import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';
import type { KeyPostAnswer } from '@insidor/store';

import type { Logger } from '../log.ts';
import { compactName, keyPeoplePass, keyPeopleState, ownKeyPost, runningCandidates, searchNames, type KeyPeopleDeps } from './key-people.ts';
import { memoryLaneLedger } from './lane-ledger.ts';
import { NOW, openMeter, pagingSource } from './lane-search-fakes.ts';

const quiet: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined, child: () => quiet };
const PEOPLE = ['rajgokal', 'cz_binance'];
const JENSEN = '9scVbbC7HUwXaBmo8bnYfm2Pa5oouZpjy2NvrvwLpump';
const COPY = 'CopyJensen1111111111111111111111111111pump';
const JACKET = 'Dir5hrXWcFn3uTw8gCtM3ShZQwGYcdUhixU7iNhepump';

function post(id: string, author: string, text: string, over: Partial<Item> = {}): Item {
  return {
    itemId: itemId(sourceId('x'), id), source: sourceId('x'), sourceItemId: id, origin: 'observed',
    authorKey: authorKey(sourceId('x'), author), postedAt: (NOW - 60_000) as Millis, firstSeenAt: NOW, lang: 'en', text,
    media: [{ kind: 'video', uri: 'https://pbs.twimg.com/amplify_video_thumb/1/img/a.jpg', width: 848, height: 480, durationMs: 5041 }],
    counters: {}, fingerprints: [], rebroadcastOf: null, reproductionOf: null, formatIds: [], rawRef: `t/${id}`, ...over,
  };
}
const author = (key: string, handle: string): Author => ({ authorKey: authorKey(sourceId('x'), key), source: sourceId('x'), sourceAuthorId: key, handle, displayName: handle } as unknown as Author);

const RAJ = post('2124875549499883587', 'raj', 'if you’re in high fashion and you make a white leather bomber, you should have exactly one focus right now https://t.co/SQc2hucyFS');
const REPLY = post('r1', 'raj', '@someone thanks ser');
const REPOST = post('r2', 'cz', 'RT @x: gm', { rebroadcastOf: itemId(sourceId('x'), 'orig') });

const hit = (address: string, ticker: string, name: string, vol: number | null, trades: number | null, cap: number): CoinSearchHit => ({
  address, name, ticker, venue: 'pool', marketAddress: `m-${address}`, createdAt: 1, marketCapUsd: cap, volume1hUsd: vol, trades1h: trades, imageUrl: `https://img.test/${ticker}.png`, source: 'dexscreener',
});

const yes = (name: string): KeyPostAnswer => ({ itemId: String(RAJ.itemId), coinable: true, confidence: 0.95, lookedAt: 'videoFrame', proposedName: name, alternateNames: ['WHITELEATHERBOMBER'], kindLabel: null });

interface World {
  readonly asked: string[];
  readonly checked: string[];
  readonly recorded: string[];
  readonly queued: { userId: string; subject: string; facts: Readonly<Record<string, unknown>> }[];
  readonly queries: DiscoveryQuery[];
}

function deps(world: World, over: { answer?: KeyPostAnswer | null; items?: readonly Item[]; check?: (s: CoinPostSides) => 'yes' | 'no' } = {}): KeyPeopleDeps {
  const items = over.items ?? [RAJ, REPLY, REPOST];
  const source = pagingSource(world.queries, () => 0, { discovery: ['keyword', 'catchall', 'account'] });
  return {
    sources: () => [{
      ...source,
      discover: async (q: DiscoveryQuery) => {
        world.queries.push(q);
        return { value: { items, authors: [author('raj', 'rajgokal'), author('cz', 'cz_binance')], cursor: null, hasMore: false }, spend: { vendor: 'x', endpoint: 'search', unit: 'per-item-returned', units: items.length, usd: 0.00015 * items.length, at: NOW } } as never as { value: Discovered };
      },
    } as never],
    people: PEOPLE,
    repo: {
      hotNames: async () => [{ name: 'JENSEN', posts: 17 }, { name: 'JENSENHUANG', posts: 5 }, { name: 'LEATHERJACKET', posts: 4 }],
      answers: async (ids) => new Map(over.answer === null ? [] : ids.filter((id) => id === String(RAJ.itemId)).map((id) => [id, over.answer ?? yes('WHITEJACKET')] as const)),
      coinAnswers: async () => new Map(),
      scams: async () => new Set(),
    },
    scoring: { judge: null, scores: {} as never },
    search: {
      search: async (term) => {
        world.asked.push(term);
        if (term === 'JENSEN') return { hits: [hit(COPY, 'JENSEN', 'Jensen', 500, 3, 4_000), hit(JENSEN, 'JENSEN', 'Jensen the White', 1_967_213, 7_400, 170_000)], capped: false };
        if (term === 'LEATHERJACKET') return { hits: [hit(JACKET, 'Jacket', 'White Leather Jacket', 300_000, 900, 300_000)], capped: false };
        return { hits: [], capped: false };
      },
    },
    coinCheck: {
      id: 'judge:test', promptId: 'coin-post@test',
      check: async (s: CoinPostSides) => {
        world.checked.push(s.coin.ticker ?? '');
        return { value: (over.check ?? ((x) => (x.coin.name === 'Jensen the White' ? 'yes' : 'no')))(s), spend: { vendor: 't', endpoint: 'c', unit: 'call', units: 1, usd: 0.0003, at: NOW } } as never;
      },
    } as CoinPostCheckPort,
    checks: {
      sides: async () => [],
      record: async (item, address, answer) => {
        world.recorded.push(`${item}|${address}|${String(answer)}`);
      },
    },
    push: {
      everyoneIds: async () => ['u1', 'u2'],
      queue: async (userId, a) => {
        world.queued.push({ userId, subject: a.subject, facts: a.facts });
      },
    },
    store: async (xs) => xs.length,
    uncredited: async (ids) => ids.length,
    ledger: memoryLaneLedger(),
    meter: openMeter,
    mode: 'live',
    policy: DEFAULT_POLICY,
    log: quiet,
    now: () => NOW,
  };
}

const world = (): World => ({ asked: [], checked: [], recorded: [], queued: [], queries: [] });

test("★ Raj's post: the hour's hot names are searched, the running coins asked, and $JENSEN pushed to everyone", async () => {
  const w = world();
  const r = await keyPeoplePass(deps(w), keyPeopleState());
  assert.equal(w.queries.length, 1, 'one grouped ask');
  assert.deepEqual(w.queries[0]?.terms, PEOPLE);
  assert.equal(w.queries[0]?.mode, 'account');
  assert.deepEqual(w.asked, ['JENSEN', 'JENSENHUANG', 'LEATHERJACKET', 'WHITEJACKET', 'WHITELEATHERBOMBER'], 'hot names first, then its own two');
  assert.deepEqual([...w.checked].sort(), ['JENSEN', 'Jacket'], 'the dead copy is never asked about');
  assert.equal(w.recorded.length, 2, 'each answer is stored as the coin-and-post question\'s');
  assert.equal(r.followed, 1, 'the reply and the repost are not followed');
  assert.equal(r.pushed, 1);
  assert.deepEqual(w.queued.map((q) => [q.userId, q.subject]), [['u1', JENSEN], ['u2', JENSEN]]);
  const f = w.queued[0]?.facts ?? {};
  assert.equal(f['keyPerson'], true);
  assert.equal(f['symbol'], 'JENSEN');
  assert.equal(f['author'], '@rajgokal');
  assert.equal(f['item'], String(RAJ.itemId));
  assert.equal(f['volume1hUsd'], 1_967_213);
});

test('a pushed post is never pushed again on the next pass', async () => {
  const w = world();
  const state = keyPeopleState();
  await keyPeoplePass(deps(w), state);
  await keyPeoplePass(deps(w), state);
  assert.equal(w.queued.length, 2, 'two people, once');
});

test('the judge said no: nothing is searched, asked or pushed', async () => {
  const w = world();
  await keyPeoplePass(deps(w, { answer: { ...yes('GM'), coinable: false } }), keyPeopleState());
  assert.deepEqual(w.asked, []);
  assert.deepEqual(w.queued, []);
});

test('no answer yet (no judge wired): the post waits, nothing is pushed', async () => {
  const w = world();
  const state = keyPeopleState();
  const r = await keyPeoplePass(deps(w, { answer: null }), state);
  assert.equal(r.followed, 1);
  assert.deepEqual(w.queued, []);
  assert.equal(state.posts.size, 1, 'kept for the next pass');
});

test('every coin "no": nothing is pushed, and the post is looked at again next pass', async () => {
  const w = world();
  const state = keyPeopleState();
  await keyPeoplePass(deps(w, { check: () => 'no' }), state);
  assert.deepEqual(w.queued, []);
  assert.equal(state.posts.size, 1);
});

test('own post: by a key person, not a repost, not a reply', () => {
  assert.equal(ownKeyPost(RAJ, 'rajgokal', PEOPLE), true);
  assert.equal(ownKeyPost(RAJ, '@RajGokal', PEOPLE), true);
  assert.equal(ownKeyPost(REPLY, 'rajgokal', PEOPLE), false);
  assert.equal(ownKeyPost(REPOST, 'cz_binance', PEOPLE), false);
  assert.equal(ownKeyPost(RAJ, 'someone', PEOPLE), false);
  assert.equal(ownKeyPost(RAJ, null, PEOPLE), false);
});

test('search names: hot first, then the post\'s own, compacted, each once', () => {
  assert.deepEqual(searchNames(['JENSEN'], { proposedName: 'Jensen!', alternateNames: ['white jacket', 'third'] }, 2), ['JENSEN', 'WHITEJACKET']);
  assert.equal(compactName('ネコ マリオ'), 'ネコマリオ');
});

test('running candidates: dollars AND trades over the bars, never a scam, most traded first, one per coin', () => {
  const bars = { minVolume1hUsd: 20_000, minTrades1h: 20 };
  const hits = [hit('A', 'A', 'a', 50_000, 100, 1), hit('B', 'B', 'b', 900_000, 30, 1), hit('C', 'C', 'c', 900_000, 5, 1), hit('D', 'D', 'd', null, 500, 1), hit('A', 'A', 'a', 60_000, 120, 1), hit('S', 'S', 's', 1e9, 1e6, 1)];
  assert.deepEqual(runningCandidates(hits, bars, new Set(['S']), 3).map((h) => [h.address, h.volume1hUsd]), [['B', 900_000], ['A', 60_000]]);
  assert.deepEqual(runningCandidates(hits, bars, new Set(), 1).map((h) => h.address), ['S']);
});
