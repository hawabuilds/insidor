/**
 * The maker watch (work/maker-watch.ts) on $TWO's case: @imadvay, whose post coins were linking, asked
 * by name beside the other makers, his posts stored with no lane (so never judged here), and a group
 * that fails keeping its own minutes while the others move on. No network and no database.
 */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import type { Author, Item } from '@insidor/contracts';
import type { DiscoveryQuery } from '@insidor/contracts/ports/platform.ts';
import { DEFAULT_POLICY, type Policy } from '@insidor/contracts/policy.ts';

import type { Logger } from '../log.ts';
import type { FoundLane } from './arrivals.ts';
import { memoryLaneLedger } from './lane-ledger.ts';
import { NOW, openMeter, pagingSource } from './lane-search-fakes.ts';
import { groupSince, makerHandles, makerWatchPass, makerWatchState, type MakerWatchDeps } from './maker-watch.ts';

const quiet: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined, child: () => quiet };

interface World {
  readonly queries: DiscoveryQuery[];
  readonly lanes: (FoundLane | null | undefined)[];
  listReads: number;
}

function deps(w: World, list: readonly string[], over: { policy?: Policy; fail?: (q: DiscoveryQuery) => boolean; now?: () => number } = {}): MakerWatchDeps {
  const source = pagingSource(w.queries, () => 3, { discovery: ['keyword', 'catchall', 'account'] });
  return {
    sources: () => [{
      ...source,
      discover: async (...args: Parameters<typeof source.discover>) => {
        if (over.fail?.(args[0]) === true) throw new Error('vendor down');
        return source.discover(...args);
      },
    }],
    exclude: ['rajgokal'],
    makers: async () => {
      w.listReads += 1;
      return list;
    },
    store: async (items: readonly Item[], _a: readonly Author[], lane?: FoundLane | null) => {
      w.lanes.push(lane);
      return items.length;
    },
    uncredited: async (ids) => ids.length,
    ledger: memoryLaneLedger(),
    meter: openMeter,
    mode: 'live',
    policy: over.policy ?? DEFAULT_POLICY,
    log: quiet,
    now: (over.now ?? (() => NOW)) as MakerWatchDeps['now'],
  };
}

const world = (): World => ({ queries: [], lanes: [], listReads: 0 });
const many = (n: number) => Array.from({ length: n }, (_v, i) => `maker_${i}`);

test('the handles: lower case, no @, the key people left out, a name the source refuses dropped, each once', () => {
  assert.deepEqual(makerHandles(['@ImAdvay', 'imadvay', 'RajGokal', 'bad name', 'way_too_long_handle_x', 'WatcherGuru'], ['rajgokal'], 10), ['imadvay', 'watcherguru']);
  assert.deepEqual(makerHandles(many(5), [], 3), ['maker_0', 'maker_1', 'maker_2']);
});

test('a group starts at its least-recently answered account, never past the window', () => {
  const since = new Map([['a', NOW - 120_000], ['b', NOW - 60_000]]);
  assert.equal(groupSince(['a', 'b'], since, NOW, 60_000, 900_000), NOW - 120_000);
  assert.equal(groupSince(['c'], since, NOW, 60_000, 900_000), NOW - 60_000, 'a new account: the last minute');
  assert.equal(groupSince(['a'], new Map([['a', NOW - 3_600_000]]), NOW, 60_000, 900_000), NOW - 900_000);
});

test('★ $TWO: imadvay is asked by name with the other makers, all groups at once, and stored with no lane', async () => {
  const w = world();
  const list = ['imadvay', ...many(44)];
  const r = await makerWatchPass(deps(w, list), makerWatchState());
  assert.equal(r.watched, 45);
  assert.equal(w.queries.length, 3, '45 accounts in groups of 20');
  assert.ok(w.queries.every((q) => q.mode === 'account' && (q.terms?.length ?? 0) <= 20));
  assert.ok(w.queries.some((q) => q.terms?.includes('imadvay')));
  assert.ok(w.lanes.length > 0 && w.lanes.every((l) => l === null), 'never credited to a lane: never judged here');
});

test('the list is read again only every listEveryMs', async () => {
  const w = world();
  const state = makerWatchState();
  let now = NOW;
  const d = deps(w, ['imadvay'], { now: () => now });
  await makerWatchPass(d, state);
  now += 60_000;
  await makerWatchPass(d, state);
  assert.equal(w.listReads, 1);
  now += DEFAULT_POLICY.feed.makerCoin.watch.listEveryMs;
  await makerWatchPass(d, state);
  assert.equal(w.listReads, 2);
});

test('a failing group keeps its minutes; the others move on', async () => {
  const w = world();
  const state = makerWatchState();
  await makerWatchPass(deps(w, ['imadvay', ...many(25)], { fail: (q) => q.terms?.includes('imadvay') === true }), state);
  assert.equal(state.since.get('imadvay'), undefined, 'failed: asked from its old minute again');
  assert.equal(state.since.get('maker_24'), NOW);
});

test('off, or the maker step off: nothing is asked', async () => {
  const w = world();
  const off = { ...DEFAULT_POLICY, feed: { ...DEFAULT_POLICY.feed, makerCoin: { ...DEFAULT_POLICY.feed.makerCoin, watch: { ...DEFAULT_POLICY.feed.makerCoin.watch, on: false } } } };
  const stepOff = { ...DEFAULT_POLICY, feed: { ...DEFAULT_POLICY.feed, makerCoin: { ...DEFAULT_POLICY.feed.makerCoin, on: false } } };
  assert.equal((await makerWatchPass(deps(w, ['imadvay'], { policy: off }), makerWatchState())).asks, 0);
  assert.equal((await makerWatchPass(deps(w, ['imadvay'], { policy: stepOff }), makerWatchState())).asks, 0);
  assert.equal(w.queries.length, 0);
});
