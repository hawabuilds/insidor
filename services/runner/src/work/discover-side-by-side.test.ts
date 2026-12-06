/**
 * Two rules of the catch-all search: policy.v286 (`feed.paging.sideBySide`) and v287 (`feed.paging.carryUnread`).
 * The claims: an ask's languages go out together from its first page, so a deadline that one-at-a-time
 * asking overran reaches every language; a language stopped with pages still to come owes the older end
 * of its window, and the next ask of that window asks it — after every language's own window, from the
 * window's start to the oldest post read — until it is read, goes stale or the rule is off; a language
 * that read to the end owes nothing; and an owed end moves neither the window's clock nor any floor.
 *
 * Why these exist: on 2 Dec 2026 a third of the Turkish posts that reached 10,000 likes and nearly half
 * the English ones were never found. Thirteen languages asked one after another overran the 60-second
 * deadline, and a language cut after its first page had its whole window marked read.
 *
 * The source is a fake at the adapter's edge: each page holds posts one minute older than the last,
 * from the window's newest end, and records how many asks were in flight when each began.
 */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import type { Item, Millis, Policy } from '@insidor/contracts';
import { authorKey, itemId, sourceId } from '@insidor/contracts/ids.ts';
import type { Budget, CostEstimate, Meter, Metered } from '@insidor/contracts/ports/meter.ts';
import type { Capabilities, Discovered, DiscoveryQuery, PlatformAdapter, PlannedCall } from '@insidor/contracts/ports/platform.ts';
import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';
import type { PlatformRegistry } from '@insidor/platform-registry';

import type { Logger } from '../log.ts';
import { bandKey, discoverPass, memoryFreshClock, type FreshClock } from './discover.ts';
import { memoryLaneLedger } from './lane-ledger.ts';

const NOW = 1_800_000_000_000 as Millis;
const MIN = 60_000;
const USD_PER_POST = 0.00015;
const LANGS = ['en', 'ja', 'es', 'pt', 'tr'];
const quiet: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined, child: () => quiet };

/* Five languages on one 6-minute band that reads to the end, `maxPages` pages a language at most. */
const band = (o: { sideBySide?: boolean; carry?: boolean; maxPages?: number; passDeadlineMs?: number; maxWaitMs?: number } = {}): Policy => ({
  ...DEFAULT_POLICY,
  feed: {
    ...DEFAULT_POLICY.feed,
    langs: LANGS,
    fresh: { ...DEFAULT_POLICY.feed.fresh, enabled: true, bandAgesMin: [6], maxWindowMin: 15, late: { ...DEFAULT_POLICY.feed.fresh.late, on: false } },
    langSplit: { on: true, shares: Object.fromEntries(LANGS.map((l) => [l, 1 / LANGS.length])), bandsDailyUsd: 100, minPostsPerAsk: 2, maxEveryMs: 3_600_000 },
    searchDay: { ...DEFAULT_POLICY.feed.searchDay, on: false },
    paging: {
      ...DEFAULT_POLICY.feed.paging,
      sideBySide: o.sideBySide ?? true,
      carryUnread: { on: o.carry ?? true, maxWaitMs: o.maxWaitMs ?? 2 * 60 * MIN, maxPerWindow: 4 },
      searches: { band_6: { full: true, maxPages: o.maxPages ?? 3, passDeadlineMs: o.passDeadlineMs ?? 60_000, dailyUsd: 100 } },
    },
  },
});

interface Ask {
  readonly lang: string;
  readonly page: number;
  readonly beside: number;
  readonly q: DiscoveryQuery;
}

/** How many pages a window holds before the supplier says there are no more: by language, else `pagesDefault`. */
type Depth = (lang: string, q: DiscoveryQuery) => number;

let n = 0;
/** One post `minutesBack` minutes before the window's newest end. */
function post(lang: string, q: DiscoveryQuery, minutesBack: number): Item {
  n += 1;
  return {
    itemId: itemId(sourceId('x'), `${lang}${n}`), source: sourceId('x'), sourceItemId: `${lang}${n}`, origin: 'observed',
    authorKey: authorKey(sourceId('x'), `a${n}`), postedAt: (q.untilMs! - minutesBack * MIN) as Millis, firstSeenAt: NOW, lang, text: `post ${n}`,
    media: [], counters: {}, fingerprints: [], rebroadcastOf: null, reproductionOf: null, formatIds: [], rawRef: `t/${n}`,
  };
}

function source(asks: Ask[], depth: Depth, took: () => Promise<void> | void = () => undefined): PlatformAdapter {
  const caps: Capabilities = {
    source: sourceId('x'), counters: ['reach'], absent: [], fidelity: { reach: { kind: 'exact' } },
    discovery: ['keyword', 'catchall'], observeBatchSize: 100, lineage: true, billing: 'per-item-returned',
    narrowedSearch: { filter: true, reproductionsOf: true },
  };
  let flying = 0;
  return {
    id: sourceId('x'),
    capabilities: caps,
    discover: async (q: DiscoveryQuery, _b: Budget) => {
      const lang = q.filter?.langs?.[0] ?? '-';
      const page = q.cursor === null ? 0 : Number(q.cursor);
      asks.push({ lang, page, beside: flying, q });
      flying += 1;
      try {
        await took();
      } finally {
        flying -= 1;
      }
      const more = page + 1 < depth(lang, q);
      /* Page p holds one post p + 1 minutes before the window's newest end: newest first, as the supplier answers. */
      const items = [post(lang, q, page + 1)];
      return { value: { items, authors: [], cursor: more ? String(page + 1) : null, hasMore: more }, spend: { vendor: 'x', endpoint: 'search', unit: 'per-item-returned', units: 1, usd: USD_PER_POST, at: NOW } } as unknown as Metered<Discovered>;
    },
    observe: async () => { throw new Error('not used'); },
    estimate: (call: PlannedCall): CostEstimate => {
      const units = call.kind === 'discover' ? call.query.limit : call.sourceItemIds.length;
      return { vendor: 'x', endpoint: 'search', unit: 'per-item-returned', estUnits: units, usd: units * USD_PER_POST };
    },
    toItem: () => post('en', { untilMs: NOW } as DiscoveryQuery, 0),
    baselineKey: () => 'x',
  };
}

const registry = (adapter: PlatformAdapter) => ({ get: () => adapter, all: () => [adapter], has: () => true, absent: () => [] }) as unknown as PlatformRegistry;
const openMeter = { record: () => undefined, spentUsd: () => 0, mayspend: () => true, line: () => ({ capUsd: 100, spentUsd: 0, stopAtUsd: 100, remainingUsd: 100, unrecordedUsd: 0 }) } as unknown as Meter;

async function pass(depth: Depth, o: { policy?: Policy; clock?: FreshClock; at?: Millis; now?: () => Millis; took?: () => Promise<void> | void } = {}) {
  const asks: Ask[] = [];
  const stored: string[] = [];
  const setLang: Record<string, number> = {};
  const at = o.at ?? NOW;
  await discoverPass({
    platforms: registry(source(asks, depth, o.took)),
    store: async (items) => {
      stored.push(...items.map((i) => i.lang ?? '-'));
      return items.length;
    },
    plan: { terms: [], cadenceMs: 120_000 },
    policy: o.policy ?? band(), meter: openMeter, mode: 'live', log: quiet, now: o.now ?? (() => at), signal: new AbortController().signal,
    floors: {
      floors: async () => ({ all: 510, slow: 9_000 }),
      set: async () => undefined,
      langFloors: async () => Object.fromEntries(LANGS.map((l) => [l, 1_000])),
      setLang: async (lang, floor) => void (setLang[lang] = floor),
    },
    dailyCapUsd: 17,
    lanes: ['all', 'media'],
    fresh: o.clock ?? memoryFreshClock(),
    ledger: memoryLaneLedger(),
  });
  return { asks, stored, setLang };
}

const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 3));
const langsOf = (asks: readonly Ask[]): string[] => [...new Set(asks.map((a) => a.lang))];
/* Every window holds three pages, except `deep`'s, which holds `pages`. */
const deepIn = (deep: string, pages: number): Depth => (lang) => (lang === deep ? pages : 1);

test('★ side by side, an ask\'s languages go out together from the first page', async () => {
  const r = await pass(() => 1, { took: pause });
  assert.equal(r.asks.length, LANGS.length);
  /* At most `SIDE_BY_SIDE` (three) in flight: the fourth and fifth wait for a page to come back. */
  assert.deepEqual(r.asks.map((a) => a.beside), [0, 1, 2, 2, 2], 'three in flight at once, never more');
  const off = await pass(() => 1, { policy: band({ sideBySide: false }), took: pause });
  assert.equal(Math.max(...off.asks.map((a) => a.beside)), 0, 'off: one at a time, as before');
});

test('★ a deadline that one-at-a-time asking overran reaches every language side by side', async () => {
  /* Each page takes 20 s of the clock; a 30 s deadline. One at a time, the third language's page is the last
     asked; side by side, all five go out before any comes back. */
  const run = async (sideBySide: boolean) => {
    let clock = NOW as number;
    let inFlight = 0;
    return pass(() => 1, {
      policy: band({ sideBySide, passDeadlineMs: 30_000 }),
      now: () => clock as Millis,
      took: async () => {
        inFlight += 1;
        await pause();
        /* The clock moves once per wave of pages in flight together, not once per page. */
        if (inFlight === 1 || !sideBySide) clock += 20_000;
        inFlight -= 1;
      },
    });
  };
  const queued = await run(false);
  assert.ok(langsOf(queued.asks).length < LANGS.length, `one at a time reached ${langsOf(queued.asks).length} of ${LANGS.length}`);
  const together = await run(true);
  assert.deepEqual(langsOf(together.asks).sort(), [...LANGS].sort(), 'side by side: every language asked');
});

test('★ a language stopped with pages to come owes the older end of its window; the next ask asks it, after every language\'s own window', async () => {
  const clock = memoryFreshClock();
  /* Turkish's window holds five pages and the band reads three: two pages unread. */
  const first = await pass(deepIn('tr', 5), { clock });
  const trFirst = first.asks.filter((a) => a.lang === 'tr');
  assert.deepEqual(trFirst.map((a) => a.page), [0, 1, 2]);
  const window = trFirst[0]!.q;
  /* Its window still moved on: the newest part was read. */
  assert.equal(clock.lastUntil(bandKey('x', 6, 'tr')), window.untilMs);
  const owed = clock.owed!(bandKey('x', 6, 'tr'));
  assert.equal(owed.length, 1);
  /* Page 3 (index 2) held a post three minutes before the window's end: unread from the window's start to one second past it. */
  assert.equal(owed[0]!.since, window.sinceMs);
  assert.equal(owed[0]!.until, window.untilMs! - 3 * MIN + 1_000);

  const second = await pass(deepIn('tr', 5), { clock, at: (NOW + 2 * MIN) as Millis });
  const firstRound = second.asks.filter((a) => a.page === 0);
  const tail = firstRound.find((a) => a.lang === 'tr' && a.q.untilMs === owed[0]!.until);
  assert.ok(tail !== undefined, 'the unread end was asked');
  assert.equal(tail.q.sinceMs, window.sinceMs);
  assert.equal(firstRound.indexOf(tail), firstRound.length - 1, 'after every language\'s own window');
  /* The unread end holds five pages in the fake and three are read: it owes its own older end, and the first is paid. */
  const still = clock.owed!(bandKey('x', 6, 'tr'));
  assert.ok(still.every((t) => t !== owed[0]), 'the first owed end is paid');
  assert.ok(still.some((t) => t.since === window.sinceMs && t.until < owed[0]!.until), 'what it did not read is owed in turn, older');
  assert.ok(still.every((t) => t.owedAt === NOW || t.since !== window.sinceMs), 'and keeps when it was first owed, so the wait is bounded');
});

test('★ a language that read to the end owes nothing, and an owed end read to the end is paid', async () => {
  const clock = memoryFreshClock();
  await pass(deepIn('tr', 2), { clock });
  for (const lang of LANGS) assert.equal(clock.owed!(bandKey('x', 6, lang)).length, 0, `${lang}: read to the end`);

  await pass(deepIn('tr', 4), { clock, at: (NOW + 2 * MIN) as Millis });
  assert.equal(clock.owed!(bandKey('x', 6, 'tr')).length, 1);
  /* The next pass's Turkish windows hold one page: the owed end is read to the end and paid. */
  const third = await pass(() => 1, { clock, at: (NOW + 4 * MIN) as Millis });
  assert.equal(third.asks.filter((a) => a.lang === 'tr').length, 2, 'its own window and the owed end');
  assert.equal(clock.owed!(bandKey('x', 6, 'tr')).length, 0);
  const fourth = await pass(() => 1, { clock, at: (NOW + 6 * MIN) as Millis });
  assert.equal(fourth.asks.filter((a) => a.lang === 'tr').length, 1, 'nothing owed: its own window only');
});

test('an owed end past `maxWaitMs` is dropped unasked; with the rule off nothing is owed, as before', async () => {
  const clock = memoryFreshClock();
  await pass(deepIn('tr', 5), { clock, policy: band({ maxWaitMs: 10 * MIN }) });
  assert.equal(clock.owed!(bandKey('x', 6, 'tr')).length, 1);
  const late = await pass(() => 1, { clock, policy: band({ maxWaitMs: 10 * MIN }), at: (NOW + 11 * MIN) as Millis });
  assert.equal(late.asks.filter((a) => a.lang === 'tr').length, 1, 'stale: its own window only');
  assert.equal(clock.owed!(bandKey('x', 6, 'tr')).length, 0);

  const offClock = memoryFreshClock();
  await pass(deepIn('tr', 5), { clock: offClock, policy: band({ carry: false }) });
  assert.equal(offClock.owed!(bandKey('x', 6, 'tr')).length, 0);
});

test('★ an owed end moves no floor and no clock: floors are what they would have been without it', async () => {
  const withCarry = memoryFreshClock();
  const without = memoryFreshClock();
  await pass(deepIn('tr', 5), { clock: withCarry });
  await pass(deepIn('tr', 5), { clock: without, policy: band({ carry: false }) });
  const a = await pass(deepIn('tr', 5), { clock: withCarry, at: (NOW + 2 * MIN) as Millis });
  const b = await pass(deepIn('tr', 5), { clock: without, policy: band({ carry: false }), at: (NOW + 2 * MIN) as Millis });
  assert.ok(a.asks.length > b.asks.length, 'the owed end was asked');
  assert.deepEqual(a.setLang, b.setLang, 'every language\'s floor moved exactly as without it');
  for (const lang of LANGS) assert.equal(withCarry.lastUntil(bandKey('x', 6, lang)), without.lastUntil(bandKey('x', 6, lang)), `${lang}: the clock is where it would have been`);
});
