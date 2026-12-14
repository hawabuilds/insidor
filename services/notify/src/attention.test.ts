/**
 * The post's real reach at the push on stand-ins: the largest count of the pushed post and its originals, a stale
 * stored count kept (and said stale) when it is larger or the lookup fails, no count never read as 0, the walk's order
 * and its cap, and the fresh reading stored through the runner's write path for the posts we hold only.
 */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { DEFAULT_POLICY } from '@insidor/contracts';
import type { CounterSet, Observation } from '@insidor/contracts';

import { pickAttention, readAttention, statusIdsIn, wantedPosts, xLookup, type AttentionDeps, type OriginalRow } from './attention.ts';

const T = Date.parse('2026-12-09T12:40:20Z');
const P = DEFAULT_POLICY.notify.pumpCallout;
const PUSHED = 'x:2130635853492084908';
const ORIGINAL = 'x:2128754941787521466';

const counters = (views: number | null): CounterSet =>
  ({
    reach: { value: views, fidelity: { kind: 'exact' }, observedAt: T },
    approval: { value: 10, fidelity: { kind: 'exact' }, observedAt: T },
  }) as unknown as CounterSet;

/* $TWO on 9 Dec: the maker's post (6.5K) quoting @imadvay's original (158K when last read, on 5 Dec). */
const ROWS: OriginalRow[] = [
  { rel: 'self', hop: 0, orig_id: PUSHED, source: 'x', source_item_id: '2130635853492084908', handle: 'imadvay', posted_at: new Date('2026-12-09T12:09:07Z'), body: 'Made A token for my website TwoStrangers', reach: 6_496, reach_at: new Date('2026-12-09T12:39:48Z') },
  { rel: 'chain', hop: 1, orig_id: ORIGINAL, source: 'x', source_item_id: '2128754941787521466', handle: 'imadvay', posted_at: new Date('2026-12-04T07:35:03Z'), body: 'Made a small site where you chat with one random stranger. see x.com/someone/status/1999999999999999999', reach: 157_961, reach_at: new Date('2026-12-05T00:40:42Z') },
  { rel: 'story', hop: 0, orig_id: PUSHED, source: 'x', source_item_id: '2130635853492084908', handle: 'imadvay', posted_at: new Date('2026-12-09T12:09:07Z'), body: '', reach: 6_496, reach_at: null },
];

test('the largest count wins, from whichever post; a stale one says so; none is null, never 0', () => {
  const a = pickAttention(PUSHED, [
    { itemId: PUSHED, handle: 'imadvay', postedMs: 1, views: 680_370, readAtMs: T, stale: false },
    { itemId: ORIGINAL, handle: 'imadvay', postedMs: 0, views: 157_961, readAtMs: T - 5, stale: true },
  ]);
  assert.equal(a?.itemId, PUSHED);
  assert.equal(a?.original, false);
  const b = pickAttention(PUSHED, [
    { itemId: PUSHED, handle: 'imadvay', postedMs: 1, views: 6_496, readAtMs: T, stale: false },
    { itemId: ORIGINAL, handle: 'imadvay', postedMs: 0, views: 157_961, readAtMs: T - 5, stale: true },
  ]);
  assert.deepEqual([b?.itemId, b?.views, b?.stale, b?.original], [ORIGINAL, 157_961, true, true]);
  assert.equal(pickAttention(PUSHED, [{ itemId: PUSHED, handle: null, postedMs: null, views: null, readAtMs: null, stale: true }]), null);
  assert.equal(pickAttention(PUSHED, []), null);
});

test('x.com and twitter.com status links, once each; not other links', () => {
  assert.deepEqual(statusIdsIn('see https://x.com/imadvay/status/2128754941787521466 and twitter.com/i/web/status/123456789 and x.com/imadvay/status/2128754941787521466 pump.fun/coin/abc'), ['2128754941787521466', '123456789']);
  assert.deepEqual(statusIdsIn('no links here'), []);
});

test('the walk: the pushed post first, originals nearest first, linked ids last, at most maxPosts', () => {
  const w = wantedPosts(PUSHED, [...ROWS].reverse(), 4);
  assert.deepEqual(w.map((x) => [x.itemId, x.held]), [[PUSHED, true], [ORIGINAL, true], ['x:1999999999999999999', false]]);
  assert.equal(wantedPosts(PUSHED, ROWS, 2).length, 2);
});

function deps(lookup: AttentionDeps['lookup']): AttentionDeps & { stored: Observation[]; views: { itemId: string; views: number }[] } {
  const stored: Observation[] = [];
  const views: { itemId: string; views: number }[] = [];
  return {
    db: { query: async <R>(sql: string) => (sql.includes('push_originals') ? (ROWS as unknown as R[]) : []) },
    policy: P,
    kinetics: DEFAULT_POLICY.kinetics,
    lookup,
    store: {
      latestForItems: async () => new Map(),
      append: async (o) => {
        stored.push(...o);
        return o.length;
      },
      noteViews: async (rows) => {
        views.push(...rows);
      },
    },
    now: () => T,
    log: () => undefined,
    stored,
    views,
  };
}

test('$TWO: one lookup of the pushed post and its original; the original fresh at millions wins; both stored as readings', async () => {
  const asked: string[][] = [];
  const d = deps(async (ids) => {
    asked.push([...ids]);
    return new Map([
      ['2130635853492084908', { counters: counters(680_370), handle: 'imadvay', postedMs: null }],
      ['2128754941787521466', { counters: counters(281_913_921), handle: 'imadvay', postedMs: null }],
    ]);
  });
  const r = await readAttention(d, PUSHED);
  assert.equal(asked.length, 1);
  assert.deepEqual(asked[0], ['2130635853492084908', '2128754941787521466', '1999999999999999999']);
  assert.deepEqual([r.attention?.itemId, r.attention?.views, r.attention?.stale, r.attention?.original], [ORIGINAL, 281_913_921, false, true]);
  /* Only the posts we hold are stored (a reading needs its post); the linked id we do not hold is not. */
  assert.deepEqual([...new Set(d.stored.map((o) => String(o.itemId)))].sort(), [ORIGINAL, PUSHED].sort());
  assert.ok(d.stored.every((o) => o.capturedAt === T));
  assert.deepEqual(d.views.map((v) => [v.itemId, v.views]).sort(), [[ORIGINAL, 281_913_921], [PUSHED, 680_370]].sort());
});

test('a lookup that fails or is too slow: the newest stored count, marked stale, nothing stored', async () => {
  const failed = deps(async () => {
    throw new Error('payment required');
  });
  const r = await readAttention(failed, PUSHED);
  assert.deepEqual([r.attention?.itemId, r.attention?.views, r.attention?.stale], [ORIGINAL, 157_961, true]);
  assert.match(r.why ?? '', /payment required/);
  assert.equal(failed.stored.length, 0);

  const slow = deps(() => new Promise(() => undefined));
  const s = await readAttention({ ...slow, policy: { ...P, attention: { ...P.attention, lookupTimeoutMs: 20 } } }, PUSHED);
  assert.equal(s.attention?.stale, true);
  assert.match(s.why ?? '', /no answer in 20 ms/);
});

test('a post the lookup leaves out keeps its stored count, stale; the answered one is fresh', async () => {
  const d = deps(async () => new Map([['2130635853492084908', { counters: counters(7_000), handle: 'imadvay', postedMs: null }]]));
  const r = await readAttention(d, PUSHED);
  assert.deepEqual([r.attention?.itemId, r.attention?.views, r.attention?.stale], [ORIGINAL, 157_961, true]);
  assert.deepEqual([...new Set(d.stored.map((o) => String(o.itemId)))], [PUSHED]);
});

test('no X key or lookup off: stored counts only, said why', async () => {
  assert.equal((await readAttention(deps(null), PUSHED)).why, 'no X key');
  const off = deps(async () => new Map());
  assert.equal((await readAttention({ ...off, policy: { ...P, attention: { ...P.attention, on: false } } }, PUSHED)).why, 'lookup off');
});

test('the X lookup: counters by id, account and time; a post left out is absent, never zeros', async () => {
  const look = xLookup({ lookup: async () => [{ id: '1', viewCount: 5_000, likeCount: 3, author: { userName: 'a' }, createdAt: 'Tue Dec 09 12:09:07 +0000 2026' }, { nothing: true }] }, () => T);
  const m = await look(['1', '2']);
  assert.equal(m.size, 1);
  assert.equal(m.get('1')?.counters.reach?.value, 5_000);
  assert.equal(m.get('1')?.handle, 'a');
  assert.equal(m.get('1')?.postedMs, Date.parse('2026-12-09T12:09:07Z'));
});
