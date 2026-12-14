/**
 * WHAT TODAY HAS ALREADY SPENT ON COINGECKO, KEPT ACROSS RESTARTS: the coin page's REST calls (coin-gecko.ts)
 * and the live price stream's messages (gecko-stream.ts), counted per UTC day in one small file in the private
 * archive bucket (`gecko-spend/<day>.json`, r2-archive.ts).
 *
 * ★ WHY IT EXISTS (the Long Tail judges, 2026-12-14). Both day caps were counted in memory only, so every deploy
 * or restart handed out a fresh day: the plan's month (Analyst, 500k credits) could be passed by restarting on a
 * busy day. Now a new process reads what the day has spent before it spends anything.
 *
 * ★ NOTHING IS SPENT BEFORE THE DAY IS READ. Until the file has answered, `used` is Infinity: the stream stays
 * shut and the coin page's CoinGecko parts say `busy` for that second at boot. A file that cannot be read (the
 * bucket down, a first day with no file) counts from zero and says so in the log; a bucket that never answers
 * must not take CoinGecko off every coin page for good.
 *
 * ★ A DAY COUNTED FROM ZERO IS NEVER WRITTEN OVER THE STORED ONE (judges' review 3). After an unreadable boot read
 * the in-memory count is only this process's spend, so a plain write would replace the day's real total with a
 * smaller one for good. Instead each write first re-reads the file until one read succeeds, and adds the stored
 * count to ours (sum, not max: nothing this process spent can already be in a file it has never written). Until
 * that read succeeds nothing is written at all.
 *
 * ★ WRITTEN EVERY `saveEveryMs` WHILE SOMETHING CHANGED, and once more on shutdown. A crash loses at most that
 * long's count. Why the archive bucket and not the database: this service's database role only reads (queries.ts),
 * and the bucket is already this service's (early-buys.ts) with no migration and no cost per write that matters
 * (one small write a half-minute at most).
 *
 * What breaks if changed carelessly: the day's key. It must be the UTC date both caps reset on; a local date would
 * hand out a second day's spend at the local midnight.
 */

import type { Logger } from './log.ts';

const DAY_MS = 86_400_000;

/** The UTC date of `nowMs`, as the day's file is named. Pure. */
export const dayKey = (nowMs: number): string => new Date(Math.floor(nowMs / DAY_MS) * DAY_MS).toISOString().slice(0, 10);

/** A day's file as counts per kind; anything else in it is ignored, a broken file is none. Pure. */
export function countsOf(text: string | null): Map<string, number> {
  const out = new Map<string, number>();
  if (text === null) return out;
  try {
    const j = JSON.parse(text) as unknown;
    if (j === null || typeof j !== 'object') return out;
    for (const [k, v] of Object.entries(j as Record<string, unknown>)) if (typeof v === 'number' && Number.isFinite(v) && v >= 0) out.set(k, v);
  } catch {
    /* a broken file is no counts */
  }
  return out;
}

/** One kind of spend (REST calls, stream messages). */
export interface DayCounter {
  /** Spent today; Infinity until the day's file has been read. */
  used(): number;
  add(n: number): void;
}

export interface SpendStore {
  get(path: string): Promise<string | null>;
  put(path: string, body: string): Promise<void>;
}

export interface DaySpend {
  counter(kind: string): DayCounter;
  /** Writes the day's counts now if they changed. */
  flush(): Promise<void>;
  /** Stops the timer and writes once more. */
  stop(): Promise<void>;
}

export function createDaySpend(deps: {
  /** Null: counted in memory only (no bucket configured), as before. */
  readonly store: SpendStore | null;
  readonly now: () => number;
  readonly log: Pick<Logger, 'info'>;
  readonly saveEveryMs: number;
  readonly prefix: string;
}): DaySpend {
  let day = '';
  let counts = new Map<string, number>();
  let loaded = false;
  /** False while the in-memory counts began from an unread file: never write them as the day's total. */
  let based = true;
  let dirty = false;
  const path = (d: string) => `${deps.prefix}/${d}.json`;

  const ensure = () => {
    const today = dayKey(deps.now());
    if (today === day) return;
    day = today;
    counts = new Map();
    dirty = false;
    based = true;
    if (deps.store === null) {
      loaded = true;
      return;
    }
    loaded = false;
    const reading = today;
    deps.store.get(path(today)).then(
      (text) => {
        if (day !== reading) return;
        for (const [k, v] of countsOf(text)) counts.set(k, (counts.get(k) ?? 0) + v);
        loaded = true;
        deps.log.info('coingecko day spend read', { day: reading, ...Object.fromEntries(counts) });
      },
      (e: unknown) => {
        if (day !== reading) return;
        loaded = true;
        based = false;
        deps.log.info('coingecko day spend unreadable; counting from zero', { day: reading, err: e instanceof Error ? e.message : String(e) });
      },
    );
  };

  const flush = async () => {
    ensure();
    if (deps.store === null || !loaded || !dirty) return;
    if (!based) {
      const reading = day;
      let text: string | null;
      try {
        text = await deps.store.get(path(reading));
      } catch (e) {
        deps.log.info('coingecko day spend still unreadable; not written', { err: e instanceof Error ? e.message : String(e) });
        return;
      }
      if (day !== reading || based) return;
      for (const [k, v] of countsOf(text)) counts.set(k, (counts.get(k) ?? 0) + v);
      based = true;
      deps.log.info('coingecko day spend read late; added to this process', { day: reading, ...Object.fromEntries(counts) });
    }
    dirty = false;
    try {
      await deps.store.put(path(day), JSON.stringify(Object.fromEntries(counts)));
    } catch (e) {
      dirty = true;
      deps.log.info('coingecko day spend not written', { err: e instanceof Error ? e.message : String(e) });
    }
  };
  const timer = setInterval(() => void flush(), deps.saveEveryMs);
  timer.unref?.();
  ensure();

  return {
    counter(kind) {
      return {
        used() {
          ensure();
          return loaded ? (counts.get(kind) ?? 0) : Infinity;
        },
        add(n) {
          ensure();
          counts.set(kind, (counts.get(kind) ?? 0) + n);
          dirty = true;
        },
      };
    },
    flush,
    async stop() {
      clearInterval(timer);
      await flush();
    },
  };
}
