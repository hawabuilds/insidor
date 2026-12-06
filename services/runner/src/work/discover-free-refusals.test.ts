/**
 * A search the supplier refuses and says it charged nothing for (work/free-refusals.ts). The claims:
 * a page refused for nothing is asked again and its posts stored, with nothing charged for the
 * refusal; from the first such refusal the rest of the ask goes side by side, while an ask the
 * supplier answers is still paged one language at a time; a page refused past the limit, or past
 * the ask's deadline, fails its language by name and keeps that language's window open; any other
 * failure is asked once and charged as before; and side by side, a page in flight is counted at its
 * quote, so no cap is crossed by pages already approved.
 *
 * Why these exist: on 22 Nov 2026 the supplier refused two searches in three for twelve hours, each
 * after about seventeen seconds, and a search that asked its languages one after another reached
 * three of thirteen before its minute was up.
 *
 * The source is a fake at the adapter's edge, scripted per language and per ask, that records how
 * many asks were in flight when each began.
 */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import type { Item, Millis, Policy } from '@insidor/contracts';
import { authorKey, itemId, sourceId } from '@insidor/contracts/ids.ts';
import type { Budget, CostEstimate, Meter, Metered } from '@insidor/contracts/ports/meter.ts';
import type { Capabilities, Discovered, DiscoveryQuery, PlatformAdapter, PlannedCall } from '@insidor/contracts/ports/platform.ts';
import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';
import type { PlatformRegistry } from '@insidor/platform-registry';
import { NotCharged, OutOfCredit } from '@insidor/vendor-kit';

import type { Logger } from '../log.ts';
import { discoverPass, memoryFreshClock, type FreshClock } from './discover.ts';
import { FREE_REASKS, SIDE_BY_SIDE } from './free-refusals.ts';
import { memoryLaneLedger, type LaneLedger } from './lane-ledger.ts';

const NOW = 1_800_000_000_000 as Millis;
const MIN = 60_000;
const USD_PER_POST = 0.00015;
const PAGE_USD = DEFAULT_POLICY.feed.pageLimit * USD_PER_POST;
const LANGS = ['en', 'ja', 'es', 'pt', 'tr'];
const quiet: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined, child: () => quiet };

/* Five languages on one 6-minute band that reads to the end, three pages a language at most. */
const band = (passDeadlineMs = 60_000): Policy => ({
  ...DEFAULT_POLICY,
  feed: {
    ...DEFAULT_POLICY.feed,
    langs: LANGS,
    fresh: { ...DEFAULT_POLICY.feed.fresh, enabled: true, bandAgesMin: [6], maxWindowMin: 15, late: { ...DEFAULT_POLICY.feed.fresh.late, on: false } },
    langSplit: { on: true, shares: Object.fromEntries(LANGS.map((l) => [l, 1 / LANGS.length])), bandsDailyUsd: 100, minPostsPerAsk: 2, maxEveryMs: 3_600_000 },
    searchDay: { ...DEFAULT_POLICY.feed.searchDay, on: false },
    /* One page at a time until a refusal: the rule these tests are about (`sideBySide` off; discover-side-by-side.test.ts has it on). */
    paging: { ...DEFAULT_POLICY.feed.paging, sideBySide: false, searches: { band_6: { full: true, maxPages: 3, passDeadlineMs, dailyUsd: 100 } } },
  },
});

/** What one ask answers: posts with more to come or not, the supplier's free refusal, a failure it charged for, or a refusal for billing. */
type Answer = { readonly n: number; readonly more: boolean } | 'free' | 'down' | 'billing';
/** `nth`: how many times this language's page has been asked before, from 0. */
type Script = (lang: string, page: number, nth: number) => Answer;

interface Ask {
  readonly lang: string;
  readonly page: number;
  /** Asks already in flight when this one began. */
  readonly beside: number;
  readonly q: DiscoveryQuery;
}

let n = 0;
function item(lang: string): Item {
  n += 1;
  return {
    itemId: itemId(sourceId('x'), `${lang}${n}`), source: sourceId('x'), sourceItemId: `${lang}${n}`, origin: 'observed',
    authorKey: authorKey(sourceId('x'), `a${n}`), postedAt: NOW - 10 * MIN, firstSeenAt: NOW, lang, text: `post ${n}`,
    media: [], counters: {}, fingerprints: [], rebroadcastOf: null, reproductionOf: null, formatIds: [], rawRef: `t/${n}`,
  };
}

/** Answers from `script`; `took` runs while an ask is in flight (a pause, the clock, the meter). */
function source(asks: Ask[], script: Script, took: (answer: Answer) => Promise<void> | void = () => undefined): PlatformAdapter {
  const caps: Capabilities = {
    source: sourceId('x'), counters: ['reach'], absent: [], fidelity: { reach: { kind: 'exact' } },
    discovery: ['keyword', 'catchall'], observeBatchSize: 100, lineage: true, billing: 'per-item-returned',
    narrowedSearch: { filter: true, reproductionsOf: true },
  };
  const times = new Map<string, number>();
  let flying = 0;
  return {
    id: sourceId('x'),
    capabilities: caps,
    discover: async (q: DiscoveryQuery, _b: Budget) => {
      const lang = q.filter?.langs?.[0] ?? '-';
      const page = q.cursor === null ? 0 : Number(q.cursor);
      const key = `${lang}:${page}`;
      const nth = times.get(key) ?? 0;
      times.set(key, nth + 1);
      asks.push({ lang, page, beside: flying, q });
      const answer = script(lang, page, nth);
      flying += 1;
      try {
        await took(answer);
      } finally {
        flying -= 1;
      }
      if (answer === 'free') throw new NotCharged('x', 'GET /search', 'responded 503', 503);
      if (answer === 'billing') throw new OutOfCredit('x', 'GET /search', 'payment required', 402);
      if (answer === 'down') throw new Error(`${lang} is down`);
      const items = Array.from({ length: answer.n }, () => item(lang));
      return { value: { items, authors: [], cursor: answer.more ? String(page + 1) : null, hasMore: answer.more }, spend: { vendor: 'x', endpoint: 'search', unit: 'per-item-returned', units: Math.max(1, answer.n), usd: Math.max(1, answer.n) * USD_PER_POST, at: NOW } } as unknown as Metered<Discovered>;
    },
    observe: async () => { throw new Error('not used'); },
    estimate: (call: PlannedCall): CostEstimate => {
      const units = call.kind === 'discover' ? call.query.limit : call.sourceItemIds.length;
      return { vendor: 'x', endpoint: 'search', unit: 'per-item-returned', estUnits: units, usd: units * USD_PER_POST };
    },
    toItem: () => item('en'),
    baselineKey: () => 'x',
  };
}

const registry = (adapter: PlatformAdapter) => ({ get: () => adapter, all: () => [adapter], has: () => true, absent: () => [] }) as unknown as PlatformRegistry;
const openMeter = { record: () => undefined, spentUsd: () => 0, mayspend: () => true, line: () => ({ capUsd: 100, spentUsd: 0, stopAtUsd: 100, remainingUsd: 100, unrecordedUsd: 0 }) } as unknown as Meter;

interface Opts {
  readonly policy?: Policy;
  readonly clock?: FreshClock;
  readonly ledger?: LaneLedger;
  readonly meter?: Meter;
  readonly now?: () => Millis;
  readonly took?: (answer: Answer) => Promise<void> | void;
}

async function pass(script: Script, o: Opts = {}) {
  const asks: Ask[] = [];
  const stored: string[] = [];
  const ledger = o.ledger ?? memoryLaneLedger();
  const now = o.now ?? (() => NOW);
  const result = await discoverPass({
    platforms: registry(source(asks, script, o.took)),
    store: async (items) => {
      stored.push(...items.map((i) => i.lang ?? '-'));
      return items.length;
    },
    plan: { terms: [], cadenceMs: 120_000 },
    policy: o.policy ?? band(), meter: o.meter ?? openMeter, mode: 'live', log: quiet, now, signal: new AbortController().signal,
    floors: {
      floors: async () => ({ all: 510, slow: 9_000 }),
      set: async () => undefined,
      langFloors: async () => Object.fromEntries(LANGS.map((l) => [l, 1_000])),
      setLang: async () => undefined,
    },
    dailyCapUsd: 17,
    lanes: ['all', 'media'],
    fresh: o.clock ?? memoryFreshClock(),
    ledger,
  });
  return { asks, stored, result, spent: (await ledger.spent('search:band_6', now())) ?? 0 };
}

const count = (xs: readonly string[], x: string): number => xs.filter((v) => v === x).length;
const one: Script = () => ({ n: 1, more: false });
/* Long enough that asks begun together are still in flight together. */
const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 3));

test('★ a page refused for nothing is asked again and stored: no language fails, and nothing is charged for the refusal', async () => {
  const clock = memoryFreshClock();
  const first = await pass((lang, _page, nth) => (lang === 'en' && nth === 0 ? 'free' : { n: lang === 'en' ? 3 : 1, more: false }), { clock });
  assert.equal(first.result.failed, 0);
  assert.equal(first.result.answered, 1);
  assert.deepEqual(first.asks.filter((a) => a.lang === 'en').map((a) => a.page), [0, 0], 'the same page twice: the cursor did not move on the refusal');
  assert.equal(count(first.stored, 'en'), 3);
  assert.equal(first.stored.length, 3 + 4);
  /* Six asks went out and five answered: the day and the pass are charged for the five. */
  assert.equal(first.asks.length, 6);
  assert.ok(Math.abs(first.spent - 7 * USD_PER_POST) < 1e-12, 'what the answered pages were billed, and no quote for the refusal');
  assert.ok(Math.abs(first.result.estimatedUsd - 5 * PAGE_USD) < 1e-12);
  /* English answered, so its window moved on with the others': the next pass asks it from where this one ended. */
  const second = await pass(one, { clock, now: () => (NOW + 2 * MIN) as Millis });
  const en = second.asks.find((a) => a.lang === 'en')!;
  assert.equal(en.q.sinceMs, first.asks.find((a) => a.lang === 'en')!.q.untilMs);
});

test('★ from the first free refusal the rest of the ask goes side by side; an ask the supplier answers is paged one language at a time', async () => {
  const good = await pass(() => ({ n: 1, more: true }), { took: pause });
  assert.equal(good.asks.length, LANGS.length * 3);
  assert.equal(Math.max(...good.asks.map((a) => a.beside)), 0, 'nothing refused: never two asks in flight, as before');

  const bad = await pass((lang, _page, nth) => (lang === 'en' && nth === 0 ? 'free' : one(lang, 0, 0)), { took: pause });
  assert.equal(bad.result.failed, 0);
  assert.deepEqual(bad.asks.slice(0, LANGS.length).map((a) => a.lang), LANGS, 'the first round is still asked in its order');
  assert.deepEqual(bad.asks.slice(0, LANGS.length).map((a) => a.beside), [0, 0, 1, 2, 2], 'English was refused alone; the other four went out side by side, three at most');
  assert.ok(Math.max(...bad.asks.map((a) => a.beside)) < SIDE_BY_SIDE);
  assert.equal(count(bad.stored, 'en'), 1, 'and English was asked again in the next round');
});

test('★ a page refused past the limit fails its language by name, uncharged, and its window stays open; the others are stored', async () => {
  const clock = memoryFreshClock();
  const first = await pass((lang) => (lang === 'en' ? 'free' : one(lang, 0, 0)), { clock });
  assert.equal(count(first.asks.map((a) => a.lang), 'en'), 1 + FREE_REASKS);
  assert.equal(first.result.failed, 1);
  const failure = first.result.outcomes.find((o) => o.kind === 'failed');
  assert.match(failure?.kind === 'failed' ? failure.reason : '', /^lang en: .*responded 503, not charged$/);
  assert.equal(first.result.answered, 1, 'the ask answered: four languages did');
  assert.equal(first.stored.length, 4);
  assert.equal(count(first.stored, 'en'), 0);
  assert.ok(Math.abs(first.spent - 4 * USD_PER_POST) < 1e-12, 'four answered pages; four refusals of English cost nothing');
  assert.ok(Math.abs(first.result.estimatedUsd - 4 * PAGE_USD) < 1e-12);
  /* English's window was never marked read: the next pass asks it from before the refused window's
     end (as far back as a first ask reaches), and the others from where theirs ended. */
  const second = await pass(one, { clock, now: () => (NOW + 2 * MIN) as Millis });
  const ask = (r: typeof first, lang: string): DiscoveryQuery => r.asks.find((a) => a.lang === lang)!.q;
  assert.ok(ask(second, 'en').sinceMs! < ask(first, 'en').untilMs!);
  assert.equal(ask(second, 'ja').sinceMs, ask(first, 'ja').untilMs);
  assert.equal(second.asks[0]?.lang, 'en', 'and, having waited longest, it goes first');
});

test('a failure the supplier charged for is asked once and charged its quote, as before; a refusal for billing is asked once and charged nothing', async () => {
  const down = await pass((lang) => (lang === 'en' ? 'down' : one(lang, 0, 0)));
  assert.equal(count(down.asks.map((a) => a.lang), 'en'), 1);
  assert.equal(down.result.failed, 1);
  assert.ok(Math.abs(down.spent - (4 * USD_PER_POST + PAGE_USD)) < 1e-12, 'billed for all we know: its quote is on the day');
  assert.equal(Math.max(...down.asks.map((a) => a.beside)), 0, 'and it does not send the others out together');

  const empty = await pass((lang) => (lang === 'en' ? 'billing' : one(lang, 0, 0)));
  assert.equal(count(empty.asks.map((a) => a.lang), 'en'), 1);
  assert.equal(empty.result.failed, 1);
  assert.ok(Math.abs(empty.spent - 4 * USD_PER_POST) < 1e-12, 'an account that cannot pay was not charged');
});

test('★ the deadline ends the re-asks: a language still refused when the ask\'s time is up fails, and the pass moves on', async () => {
  let clock = NOW as number;
  /* Each refusal takes seventeen seconds of the clock, as the supplier's do; a thirty-second ask has room for two. */
  const r = await pass((lang) => (lang === 'en' ? 'free' : one(lang, 0, 0)), {
    policy: band(30_000),
    now: () => clock as Millis,
    took: (answer) => {
      if (answer === 'free') clock += 17_000;
    },
  });
  assert.equal(count(r.asks.map((a) => a.lang), 'en'), 2);
  assert.equal(r.result.failed, 1);
  assert.equal(r.stored.length, 4);
});

test('★ side by side, a page in flight is counted at its quote: the meter is not crossed by pages already approved', async () => {
  /* A line with room for two pages at their quote. It hears of a page's bill only when the page is back. */
  let billed = 0;
  const cap = 2 * PAGE_USD + 1e-9;
  const meter = { record: () => undefined, spentUsd: () => billed, mayspend: (_v: string, usd: number) => billed + usd <= cap, line: () => ({ capUsd: cap, spentUsd: billed, stopAtUsd: cap, remainingUsd: cap - billed, unrecordedUsd: 0 }) } as unknown as Meter;
  const r = await pass((lang) => (lang === 'en' ? 'free' : { n: DEFAULT_POLICY.feed.pageLimit, more: false }), {
    meter,
    took: async (answer) => {
      await pause();
      if (typeof answer === 'object') billed += PAGE_USD;
    },
  });
  /* English, refused; then two of the four others, together. The third would have made three quotes on a line of two. */
  assert.deepEqual(r.asks.map((a) => a.lang), ['en', 'ja', 'es']);
  assert.ok(billed <= cap);
  assert.equal(r.stored.length, 2 * DEFAULT_POLICY.feed.pageLimit);
});
