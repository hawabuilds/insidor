/**
 * A coin's daily chart from its first day, when the one-day view's own read stops six months back.
 *
 * ★ WHY (the owner, 2026-12-14: $Punch, minted 5 Feb, drew nothing before 15 Jun). The market source answers
 * one OHLCV request with at most six months, newest first, whatever `limit` asks (its docs: "each call
 * retrieves a max 6-month range — use before_timestamp for older data"). The one-day view asks once without
 * `before_timestamp`, so every coin older than six months lost its start, and with it the launch the chart is
 * about. Measured that day: the keyless read gave 183 days from 15 Jun; the same keyless pool asked with
 * `before_timestamp` 15 Jun gave the other 131, back to 5 Feb.
 *
 * ★ HISTORY CUT = THE READ FILLS THE WHOLE SIX-MONTH WINDOW (`historyCut`). A coin younger than that gets its
 * whole life in the one read and costs nothing here. Only a series whose first day is at the window's edge is
 * paged back, `before_timestamp` one second before its first candle, until a page comes back shorter than the
 * window (the pool's first day is in it) or `MAX_PAGES` pages, two years, were read.
 *
 * ★ KEYLESS FIRST, THE PAID KEY ONLY WHERE KEYLESS STOPS. The pages are asked of the keyless API under its own
 * minute (the adapter's), as background reads that yield to people. The plan pages say the keyless and Basic
 * tiers keep six months of history, though on 14 Dec it served more; when it answers with nothing older, or
 * refuses for good (400/401/403/404, `lastingRefusal`), the same page is asked once of the paid host on the coin page's key (COINGECKO_COIN_PAGE_KEY), each
 * call taken from the service's one CoinGecko budget (gecko-budget.ts: 12 a minute, 13,000 a day, the day kept
 * across restarts). A passing failure (held back, 429, timeout) never goes to the paid key (judges' review,
 * 14 Dec): the keyless minute is spent by For You's read-ahead routinely, and each such page would take one of
 * the coin page's 12 a minute. Never `COINGECKO_API_KEY`: that moves every market read of three services to the paid host.
 *
 * ★ CLOSED DAYS NEVER CHANGE, SO THEY ARE READ ONCE. What a coin's pool held before the window is kept in
 * memory and in the private archive bucket (`older-candles/<mint>/<pool>.json`), so a restart reads it back
 * rather than asking again, with `through`, the read's first day they were read up to. As the window slides a day
 * a day, the gap is filled by one keyless page when the coin is next opened, and once `through` reaches the
 * read's first day nothing is asked, however quiet the coin (judges' review, 14 Dec: testing the last kept
 * candle instead re-read a page on every poll for a coin nobody traded the day before the window). A failed fill is not asked again for `RETRY_MS`: a page re-reads every few
 * seconds and must not send a page each time.
 *
 * ★ AND THE LAUNCH CURVE BEFORE THE POOL. A coin that sat on its launchpad curve for days before it moved to
 * its pool traded there first; the pool's first day is not the coin's. Once the pool's start is found, the
 * curve's days before it are asked once (`earlierPool`, the curve's address from the mint), keyless only: for
 * most coins it is empty (they leave the curve the day they launch), and an empty answer must not spend a paid
 * call per coin.
 *
 * ★ A PERSON NEVER WAITS LONG FOR IT. The read waits `waitMs` at most; past that the six-month chart answers
 * and the next poll has the rest. An outage here is never a chart: the six months still draw.
 *
 * ★ JOINED WITHOUT DUPLICATES (`joinOlder`). Only kept days before the read's first candle go in front; the
 * read's own days stand as they are, because its last day is still moving.
 *
 * What breaks if changed carelessly: the stop rule. A page "shorter than the window" is how the pool's first
 * day is recognised; asking past it costs a call that returns nothing, on every coin, for good.
 */

import { readCandles } from '@insidor/market-geckoterminal';

import type { GeckoBudget } from './gecko-budget.ts';
import type { Logger } from './log.ts';

const DAY_MS = 86_400_000;
/** The source's range per request. */
const RANGE_MS = 182 * DAY_MS;
/** A read whose first day is at least this old filled the range: its start may be cut. Five days' slack for the vendor's edge. */
const CUT_EDGE_MS = RANGE_MS - 5 * DAY_MS;
/** A page reaching this far back from its `before` ran the whole range, so older days may exist. */
const FULL_PAGE_MS = RANGE_MS - 5 * DAY_MS;
/** Pages read back per fill: two years. */
export const MAX_PAGES = 4;
/** A fill that failed is not asked again for this long. */
const RETRY_MS = 60_000;
/** Coins kept in memory at most; the archive keeps the rest. */
const KEPT_MAX = 500;
const PAID_BASE = 'https://pro-api.coingecko.com/api/v3/onchain';
const PAID_TIMEOUT_MS = 8_000;

interface Day {
  readonly t: number;
}

/** Whether a daily read filled the whole range, so the pool's earlier days were left out. Pure. */
export function historyCut(candles: readonly Day[], nowMs: number): boolean {
  const first = candles[0];
  return first !== undefined && nowMs - first.t >= CUT_EDGE_MS;
}

/** Kept older days in front of a read, only those before its first candle; the read's own days as they are. Pure. */
export function joinOlder<C extends Day>(older: readonly C[], recent: readonly C[]): C[] {
  const first = recent[0];
  if (first === undefined) return [...recent];
  return [...older.filter((c) => c.t < first.t), ...recent];
}

/** Two sets of days as one, oldest first, one candle a day; `newer`'s candle stands where both hold a day. Pure. */
export function mergeDays<C extends Day>(kept: readonly C[], newer: readonly C[]): C[] {
  const byDay = new Map<number, C>();
  for (const c of kept) byDay.set(c.t, c);
  for (const c of newer) byDay.set(c.t, c);
  return [...byDay.values()].sort((a, b) => a.t - b.t);
}

/** Whether a page asked before `beforeMs` holds the pool's first day: empty, or not reaching back a whole range. Pure. */
export function reachedStart(page: readonly Day[], beforeMs: number): boolean {
  const first = page[0];
  return first === undefined || beforeMs - first.t < FULL_PAGE_MS;
}

/** A page of a pool's daily candles up to `beforeMs`, oldest first. */
export type DaysReader = (mint: string, pool: string, beforeMs: number) => Promise<readonly { t: number; o: number; h: number; l: number; c: number }[]>;

/**
 * The paid host's page, on the coin page's key: null when it refused or failed (logged without the key).
 * The caller has already taken the call from the budget.
 */
export function paidDays(apiKey: string, fetcher: typeof globalThis.fetch, log: Pick<Logger, 'info'>) {
  return async (mint: string, pool: string, beforeMs: number) => {
    const path = `/networks/solana/pools/${encodeURIComponent(pool)}/ohlcv/day`;
    try {
      const res = await fetcher(`${PAID_BASE}${path}?aggregate=1&limit=1000&before_timestamp=${Math.floor(beforeMs / 1000)}&token=${encodeURIComponent(mint)}&currency=usd`, {
        headers: { 'x-cg-pro-api-key': apiKey, accept: 'application/json' },
        signal: AbortSignal.timeout(PAID_TIMEOUT_MS),
      });
      if (!res.ok) {
        log.info('coingecko older candles refused', { path, status: res.status });
        return null;
      }
      return [...readCandles(await res.json())];
    } catch (e) {
      log.info('coingecko older candles failed', { path, err: e instanceof Error ? e.message : String(e) });
      return null;
    }
  };
}

export interface OlderStore {
  get(path: string): Promise<string | null>;
  put(path: string, body: string): Promise<void>;
}

export interface OlderHistoryDeps {
  /** The keyless page (the adapter's `daysBefore`, as a background read); throws when refused or held back. */
  readonly keyless: DaysReader;
  /** The paid page (`paidDays`); null when no key is configured. Asked only under `budget`. */
  readonly paid: ((mint: string, pool: string, beforeMs: number) => Promise<{ t: number; o: number; h: number; l: number; c: number }[] | null>) | null;
  readonly budget: GeckoBudget | null;
  /** Where read days are kept across restarts; null: memory only. */
  readonly store: OlderStore | null;
  readonly now: () => number;
  readonly log: Pick<Logger, 'info'>;
  /** How long a read waits for older days before answering with what it has. */
  readonly waitMs: number;
  /** The coin's launchpad curve's address, the pool it traded in before its pool; null when it has none. */
  readonly earlierPool?: ((mint: string) => string | null) | null;
}

type Candle = { t: number; o: number; h: number; l: number; c: number };
/**
 * What is kept of a pool: its traded days before the window, whether its first day was reached (`start`), whether
 * the launch curve was asked (`curve`), and `through`, the read's first day the kept days were read up to. ★ `through`,
 * not the last kept day, says what is caught up: a quiet coin has no candle on the days nobody traded, so its last
 * kept day can sit before the window for good, and a test on it would read a page on every poll.
 */
type Entry = { days: Candle[]; start: boolean; curve: boolean; through: number };

/**
 * A refusal that will not clear by asking again (the plan does not serve it, or the pool is unknown): only these,
 * and an empty answer, may send a page to the paid key. Held back, 429, 5xx and timeouts clear on their own and are
 * asked of the keyless API again after RETRY_MS; sent to the paid key they would spend the coin page's minute on a
 * busy keyless minute. Pure.
 */
export function lastingRefusal(e: unknown): boolean {
  const status = (e as { status?: unknown } | null)?.status;
  return status === 400 || status === 401 || status === 403 || status === 404;
}

/** `extend(mint, pool, candles)`: the one-day read with the pool's older days in front when it was cut; the read as it is otherwise. */
export function createOlderHistory(deps: OlderHistoryDeps) {
  const kept = new Map<string, Entry>();
  const loading = new Map<string, Promise<void>>();
  const failedAt = new Map<string, number>();
  const pathOf = (mint: string, pool: string) => `older-candles/${mint}/${pool}.json`;

  /* Every map here is held to KEPT_MAX coins: the oldest is dropped (in flight: no new fill starts). */
  const capped = <V>(m: Map<string, V>, key: string, value: V) => {
    if (m.size >= KEPT_MAX && !m.has(key)) m.delete(m.keys().next().value ?? '');
    m.set(key, value);
  };
  const remember = (key: string, entry: Entry) => capped(kept, key, entry);

  async function stored(mint: string, pool: string): Promise<Entry | null> {
    if (deps.store === null) return null;
    const text = await deps.store.get(pathOf(mint, pool)).catch(() => null);
    if (text === null) return null;
    try {
      const j = JSON.parse(text) as { start?: unknown; days?: unknown; curve?: unknown; through?: unknown };
      if (!Array.isArray(j.days)) return null;
      const days = j.days.filter((c): c is Candle => c !== null && typeof c === 'object' && ['t', 'o', 'h', 'l', 'c'].every((k) => Number.isFinite((c as Record<string, unknown>)[k])));
      const through = typeof j.through === 'number' && Number.isFinite(j.through) ? j.through : 0;
      return { days: days.sort((a, b) => a.t - b.t), start: j.start === true, curve: j.curve === true, through };
    } catch {
      return null;
    }
  }

  /* One page: keyless first; the paid host only when keyless answered with nothing or refused for good, and only
     with room in the budget. A passing failure (held back, 429, timeout) is thrown, to be asked keyless again. */
  async function page(mint: string, pool: string, beforeMs: number): Promise<Candle[]> {
    let free: Candle[];
    try {
      free = [...(await deps.keyless(mint, pool, beforeMs))];
    } catch (e) {
      if (!lastingRefusal(e)) throw e;
      free = [];
    }
    if (free.length > 0) return free;
    if (deps.paid !== null && deps.budget !== null && deps.budget.take(1)) {
      const bought = await deps.paid(mint, pool, beforeMs);
      if (bought === null) throw new Error('older candles unread');
      return bought;
    }
    return free;
  }

  async function fill(key: string, mint: string, pool: string, firstT: number): Promise<void> {
    const entry: Entry = kept.get(key) ?? (await stored(mint, pool)) ?? { days: [], start: false, curve: false, through: 0 };
    let { days, start, curve } = entry;
    /* The days the window slid past since the kept days were read (one a day): pages back from the read's first
       candle until they reach `through`. Only for kept history; a first fill pages back below. */
    if (start || days.length > 0) {
      let cursor = firstT - 1_000;
      for (let i = 0; i < MAX_PAGES && cursor >= entry.through; i++) {
        const got = await page(mint, pool, cursor);
        days = mergeDays(days, got.filter((c) => c.t < firstT));
        const oldest = got[0];
        if (oldest === undefined || reachedStart(got, cursor)) break;
        cursor = oldest.t - 1_000;
      }
    }
    for (let i = 0; i < MAX_PAGES && !start; i++) {
      const before = (days[0]?.t ?? firstT) - 1_000;
      const got = await page(mint, pool, before);
      days = mergeDays(days, got.filter((c) => c.t < firstT));
      start = reachedStart(got, before);
    }
    /* The launch curve's days before the pool's first, once, keyless only. An unknown curve (404) or an empty
       answer is "no curve days" and never asked again; only a passing failure is asked again after RETRY_MS. */
    const earlier = deps.earlierPool?.(mint) ?? null;
    if (earlier === null || earlier === pool) curve = true;
    if (start && !curve && earlier !== null) {
      const before = (days[0]?.t ?? firstT) - 1_000;
      try {
        const got = await deps.keyless(mint, earlier, before);
        days = mergeDays(got.filter((c) => c.t < (days[0]?.t ?? firstT)), days);
        curve = true;
      } catch (e) {
        if (lastingRefusal(e)) curve = true;
        else capped(failedAt, key, deps.now());
      }
    }
    const next: Entry = { days, start, curve, through: Math.max(entry.through, firstT) };
    remember(key, next);
    if (deps.store !== null && (days.length !== entry.days.length || start !== entry.start || curve !== entry.curve || next.through !== entry.through)) {
      await deps.store.put(pathOf(mint, pool), JSON.stringify(next)).catch((e: unknown) => {
        deps.log.info('older candles not archived', { mint, err: e instanceof Error ? e.message : String(e) });
      });
    }
  }

  /* Caught up: the pool's first day found, the curve asked, and read through this read's first day. */
  const ready = (entry: Entry | undefined, firstT: number): boolean => entry !== undefined && entry.start && entry.curve && entry.through >= firstT;

  return async function extend<C extends Candle>(mint: string, pool: string, candles: readonly C[]): Promise<readonly (C | Candle)[]> {
    const first = candles[0];
    if (first === undefined || !historyCut(candles, deps.now())) return candles;
    const key = `${mint}:${pool}`;
    if (!ready(kept.get(key), first.t)) {
      let pending = loading.get(key);
      if (pending === undefined && loading.size < KEPT_MAX && deps.now() - (failedAt.get(key) ?? 0) >= RETRY_MS) {
        pending = fill(key, mint, pool, first.t)
          .catch((e: unknown) => {
            capped(failedAt, key, deps.now());
            deps.log.info('older candles unread', { mint, err: e instanceof Error ? e.message : String(e) });
          })
          .finally(() => loading.delete(key));
        loading.set(key, pending);
      }
      if (pending !== undefined) {
        const timeout = new Promise<void>((resolve) => setTimeout(resolve, deps.waitMs).unref());
        await Promise.race([pending, timeout]);
      }
    }
    const entry = kept.get(key);
    return entry === undefined ? candles : joinOlder<C | Candle>(entry.days, candles);
  };
}
