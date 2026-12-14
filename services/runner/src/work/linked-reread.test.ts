/**
 * The post a coin links, read again while people look at the coin: a due post is fetched again even
 * though we hold it, stored with no lane credited, and its cost added to its own ledger lane. Off, a
 * pass reads nothing and asks no table; an unreadable ledger reads nothing; a batch that would take
 * the day past its cap is not read; a source with no adapter is skipped.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Item, Millis } from '@insidor/contracts';
import { DEFAULT_POLICY, type Policy } from '@insidor/contracts/policy.ts';
import type { PlatformAdapter } from '@insidor/contracts/ports/platform.ts';
import { inMemoryMeter } from '@insidor/meter';
import type { LinkedRereadDue } from '@insidor/store';

import type { Logger } from '../log.ts';
import { memoryLaneLedger, type LaneLedger } from './lane-ledger.ts';
import { linkedRereadMemory, linkedRereadPass, type LinkedRereadDeps } from './linked-reread.ts';

const NOW = 1_800_000_000_000 as Millis;
const PER_READ = 0.00015;
const quiet: Logger = { info: () => {}, warn: () => {}, error: () => {}, child: () => quiet } as unknown as Logger;

const post = (itemId: string, views: number): Item =>
  ({ itemId, sourceItemId: itemId.split(':')[1], postedAt: NOW - 86_400_000, authorKey: 'a', text: '', rebroadcastOf: null, reproductionOf: null, counters: { reach: { value: views, fidelity: { kind: 'exact' }, observedAt: NOW } } }) as unknown as Item;

function harness(o: { policy?: Policy; due?: LinkedRereadDue[]; ledger?: LaneLedger; gone?: string[]; now?: () => Millis } = {}) {
  const looked: string[][] = [];
  const stored: Item[] = [];
  const credited: string[] = [];
  const asked: number[][] = [];
  const x = {
    id: 'x',
    estimate: (call: { sourceItemIds?: readonly string[] }) => ({ vendor: 'x', endpoint: 'lookup', usd: PER_READ * (call.sourceItemIds?.length ?? 1) }),
    lookup: async (ids: readonly string[]) => {
      looked.push([...ids]);
      const back = ids.filter((sid) => !(o.gone ?? []).includes(sid));
      return { value: { items: back.map((sid) => post(`x:${sid}`, 3_900_000)), authors: [], cursor: null, hasMore: false }, spend: { vendor: 'x', endpoint: 'lookup', unit: 'per-item', units: ids.length, usd: PER_READ * ids.length, at: NOW } };
    },
  } as unknown as PlatformAdapter;
  const ledger = o.ledger ?? memoryLaneLedger();
  const deps: LinkedRereadDeps = {
    due: async (a, b, c, d) => {
      asked.push([a, b, c, d]);
      return o.due ?? [{ itemId: 'x:1', source: 'x', sourceItemId: '1' }, { itemId: 'x:2', source: 'x', sourceItemId: '2' }];
    },
    platforms: { has: (s: string) => s === 'x', get: () => x } as unknown as LinkedRereadDeps['platforms'],
    /* Both posts are held already: the pass must read them anyway. */
    items: { byIds: async (ids) => new Map(ids.map((id) => [id, post(String(id), 0)] as const)), markFoundBy: async (ids) => void credited.push(...ids) },
    store: async (items) => (stored.push(...items), items.length),
    meter: inMemoryMeter({ dailyCapUsd: 10, perVendorCapUsd: { x: 1 }, softStop: 1, now: () => NOW }),
    mode: 'live',
    ledger,
    policy: o.policy ?? DEFAULT_POLICY,
    log: quiet,
    now: o.now ?? (() => NOW),
  };
  return { deps, looked, stored, credited, asked, ledger };
}

const withReread = (r: Partial<Policy['feed']['linkedReread']>): Policy => ({ ...DEFAULT_POLICY, feed: { ...DEFAULT_POLICY.feed, linkedReread: { ...DEFAULT_POLICY.feed.linkedReread, ...r } } });

test('★ a held linked post is fetched again, stored with no lane, and charged to its own lane', async () => {
  const h = harness();
  const r = await linkedRereadPass(h.deps);
  assert.deepEqual(h.looked, [['1', '2']]);
  assert.deepEqual(h.stored.map((i) => i.counters.reach?.value), [3_900_000, 3_900_000]);
  assert.deepEqual(h.credited, [], 'no finder lane is credited');
  assert.deepEqual([r.due, r.read, r.held], [2, 2, null]);
  assert.ok(Math.abs((await h.ledger.spent('linked_reread', NOW))! - 2 * PER_READ) < 1e-12);
});

test('the window the pass asks for comes from the policy', async () => {
  const h = harness();
  await linkedRereadPass(h.deps);
  const p = DEFAULT_POLICY.feed.linkedReread;
  assert.deepEqual(h.asked, [[NOW - p.wantedWithinMs, NOW - p.maxPostAgeMs, NOW - p.minGapMs, p.perPass]]);
});

test('★ off: nothing is asked or read', async () => {
  const h = harness({ policy: withReread({ on: false }) });
  const r = await linkedRereadPass(h.deps);
  assert.equal(r.held, 'off');
  assert.deepEqual([h.asked, h.looked], [[], []]);
});

test('★ an unreadable ledger reads nothing (fails closed)', async () => {
  const h = harness({ ledger: { spent: async () => null, add: async () => {} } });
  const r = await linkedRereadPass(h.deps);
  assert.equal(r.held, 'ledger');
  assert.deepEqual(h.looked, []);
});

test('★ a batch that would take the day past its cap is not read', async () => {
  const cap = DEFAULT_POLICY.feed.linkedReread.dailyUsd;
  const h = harness({ ledger: memoryLaneLedger({ linked_reread: cap - PER_READ }) });
  const r = await linkedRereadPass(h.deps);
  assert.equal(r.held, 'cap');
  assert.deepEqual(h.looked, []);
});

test('a post of a source with no adapter is skipped; nothing due reads nothing', async () => {
  const h = harness({ due: [{ itemId: 'tt:1', source: 'tt', sourceItemId: '1' }] });
  assert.deepEqual([(await linkedRereadPass(h.deps)).read, h.looked], [0, []]);
  const none = harness({ due: [] });
  assert.deepEqual(await linkedRereadPass(none.deps), { due: 0, read: 0, usd: 0, held: null });
});

test('★ a post the source does not return is not asked again for a day; the others still are', async () => {
  let now = NOW;
  const h = harness({ gone: ['2'], now: () => now as Millis });
  const memory = linkedRereadMemory();
  await linkedRereadPass(h.deps, memory);
  now += 300_000;
  await linkedRereadPass(h.deps, memory);
  now += DEFAULT_POLICY.feed.linkedReread.wantedWithinMs;
  await linkedRereadPass(h.deps, memory);
  assert.deepEqual(h.looked, [['1', '2'], ['1'], ['1', '2']]);
});

test('★ v325, $Poppy: the posts the news push waits on are read first, asked with its window, a post named twice read once', async () => {
  const h = harness({ due: [{ itemId: 'x:2', source: 'x', sourceItemId: '2' }, { itemId: 'x:3', source: 'x', sourceItemId: '3' }] });
  const newsAsked: number[][] = [];
  const deps: LinkedRereadDeps = {
    ...h.deps,
    newsDue: async (...a) => {
      newsAsked.push(a);
      return [{ itemId: 'x:poppy', source: 'x', sourceItemId: 'poppy' }, { itemId: 'x:2', source: 'x', sourceItemId: '2' }];
    },
  };
  await linkedRereadPass(deps);
  assert.deepEqual(h.looked, [['poppy', '2', '3']]);
  const N = DEFAULT_POLICY.notify.launch.newsPush;
  const R = DEFAULT_POLICY.feed.linkedReread;
  assert.deepEqual(newsAsked, [[NOW - N.withinMs, N.olderThanMs, NOW - N.postMaxAgeMs, NOW - R.news.minGapMs, N.minReach, R.perPass]]);
  /* Off: the news push's posts are not asked for. */
  newsAsked.length = 0;
  await linkedRereadPass({ ...deps, policy: withReread({ news: { on: false, minGapMs: R.news.minGapMs } }) });
  assert.deepEqual(newsAsked, []);
});
