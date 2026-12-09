/**
 * The counter series. Append only.
 *
 * There is no update method and no delete method in this file, and that is not an
 * oversight to be corrected later — it is the asset. Nobody sells you what a
 * counter read at 03:14 last Tuesday, and every rate the system computes is a
 * difference between two of these rows. A correction is a new reading.
 *
 * The one rule worth restating at the storage layer: `ratePerMin` is null when the
 * reading was censored, and null is not zero. Zero says the item is flat, flat
 * reads downstream as cooling, and cooling demotes exactly the item that is
 * accelerating. The database enforces the pairing (`rate_xor_censor`), so a caller
 * that tries to write a zero in place of a censor reason gets an error rather than
 * a plausible number.
 */

import { COUNTER_KINDS, toStoredRate } from '@insidor/contracts';
import type { CensorReason, CounterKind, Fidelity, Millis, Observation, Rate } from '@insidor/contracts';
import type { ItemId } from '@insidor/contracts/ids.ts';
import type { ObservationRepo } from '@insidor/contracts/ports/store.ts';

import type { Db } from '../client.ts';
import { reBrand, toMillisRequired, toTimestamp } from '../rows.ts';
import type { TimestampColumn } from '../rows.ts';

/**
 * One post's held series: every reading at or after `from` as of the last read, the newest one's
 * instant, and when its count last agreed with the table — at `countedAt`, over the window from
 * `countedSince`, with every own write up to `checkedSeq` visible to it.
 */
interface HeldSeries {
  readonly from: number;
  readonly rows: Observation[];
  newestMs: number;
  usedAt: number;
  countedAt: number;
  countedSince: number;
  checkedSeq: number;
}

interface ObservationRow {
  item_id: string;
  kind: CounterKind;
  captured_at: TimestampColumn;
  value: number | null;
  fidelity_kind: Fidelity['kind'];
  fidelity_digits: number | null;
  observed_at: TimestampColumn;
  lag_ms: number | null;
  rate_per_min: number | null;
  censored: CensorReason | null;
  rate_over_ms: number | null;
  rate_level: number | null;
  rate_last_level: number | null;
}

const SELECT_OBSERVATION = `
  select item_id, kind, captured_at, value, fidelity_kind, fidelity_digits,
         observed_at, lag_ms, rate_per_min, censored,
         rate_over_ms, rate_level, rate_last_level
    from public.observation
`;

/** A held series unused this long is dropped: a post leaves every stage's page within the hour. */
const HELD_SERIES_IDLE_MS = 30 * 60_000;

/**
 * How long a held series goes without its count being checked against the table, when nothing this
 * process wrote could be missing from it. The count is what notices a change made OUTSIDE this
 * repository — post-slim's hourly delete, a tool's backfill, a second runner during a deploy — and
 * such a change now reaches the held series within this long rather than on the next call. A change
 * this process makes itself (`append`) is still noticed on the next call. See `seriesForItems`.
 */
const HELD_SERIES_RECOUNT_MS = 30 * 60_000;

/** Readings written in one statement by `append`. */
const APPEND_BATCH = 1_000;

export class PgObservationRepo implements ObservationRepo {
  readonly #db: Db;
  /**
   * Series `seriesForItems` has read, by post: every reading at or after `from` as of the last
   * catch-up, and the newest reading's instant. See `seriesForItems`.
   */
  readonly #held = new Map<string, HeldSeries>();
  #sweptAt = 0;
  readonly #now: () => number;
  /** Bumped by each own write a held series may lack; a series is current up to the value it was last checked at. */
  #seq = 0;
  /** By post: the newest own write its held series may lack (`#seq` at the write). */
  readonly #marks = new Map<string, number>();
  /** By post: `seriesForItems` calls in flight on it, whose answer may predate a write landing now. */
  readonly #reading = new Map<string, number>();

  /** `now` is the clock the held series' ages are kept by: the wall clock, a fake one in tests. */
  constructor(db: Db, now: () => number = Date.now) {
    this.#db = db;
    this.#now = now;
  }

  /**
   * Append readings. `do nothing` on conflict, because re-reading the same instant
   * is a retry, not a correction — and the append-only trigger would refuse the
   * update anyway, which is a worse way to find out.
   *
   * A row-at-a-time loop is correct and fast enough at this volume. When the
   * tracking fan-out makes it not, the replacement is COPY into this same table,
   * not a batching layer above it.
   */
  /**
   * ★ ONE STATEMENT PER BATCH, NOT ONE PER READING (2026-11-03). Each reading was its own INSERT: a
   * discovery pass storing ~660 posts sent ~4,000 of them one after another, and on the disk-bound
   * database that night a pass took 15 to 75 minutes where it took 90 seconds a week before — posts
   * reached For You hours old. The rows, the values and `on conflict do nothing` are exactly as before;
   * only the round trips are fewer. The count is still the rows actually written.
   */
  async append(observations: readonly Observation[]): Promise<number> {
    let written = 0;
    for (let i = 0; i < observations.length; i += APPEND_BATCH) {
      const batch = observations.slice(i, i + APPEND_BATCH);
      const cols: unknown[][] = Array.from({ length: 13 }, () => []);
      for (const observation of batch) {
        // toStoredRate is the ONLY sanctioned flattening of the union, and this is the
        // only place in the system allowed to perform one. The remaining fields of
        // whichever branch it was are written beside it, so the reading round-trips
        // whole instead of being reassembled by guesswork on the way out.
        const stored = toStoredRate(observation.rate);
        const rate = observation.rate;
        const row = [
          observation.itemId,
          observation.kind,
          toTimestamp(observation.capturedAt),
          observation.counter.value,
          observation.counter.fidelity.kind,
          observation.counter.fidelity.kind === 'quantized' ? observation.counter.fidelity.significantDigits : null,
          toTimestamp(observation.counter.observedAt),
          observation.counter.lagMs ?? null,
          stored.ratePerMin,
          stored.censored,
          rate.kind === 'measured' ? rate.overMs : null,
          rate.kind === 'measured' ? rate.level : null,
          rate.kind === 'censored' ? rate.lastLevel : null,
        ];
        row.forEach((v, k) => cols[k]!.push(v));
      }
      const rows = await this.#db.query<{ item_id: string }>(
        `insert into public.observation (
           item_id, kind, captured_at, value, fidelity_kind, fidelity_digits,
           observed_at, lag_ms, rate_per_min, censored,
           rate_over_ms, rate_level, rate_last_level
         )
         select * from unnest($1::text[], $2::text[], $3::timestamptz[], $4::float8[], $5::text[], $6::int4[],
                              $7::timestamptz[], $8::int4[], $9::float8[], $10::text[], $11::int4[], $12::float8[], $13::float8[])
         on conflict (item_id, kind, captured_at) do nothing
         returning item_id`,
        cols,
      );
      written += rows.length;
      this.#markOwnWrites(batch);
    }
    return written;
  }

  /**
   * After a write has COMMITTED: flag each post whose held series could now lack one of these
   * readings, so the next `seriesForItems` checks its count rather than waiting out
   * `HELD_SERIES_RECOUNT_MS`. A reading newer than the held newest needs no flag — the next catch-up
   * fetches it — unless a read on that post is in flight, whose answer (taken before this commit) may
   * raise the newest past it or replace the series whole. A reading already held needs none either.
   * Flagging one too many costs one post's count; flagging one too few serves a series short.
   */
  #markOwnWrites(batch: readonly Observation[]): void {
    for (const o of batch) {
      const id = String(o.itemId);
      const s = this.#held.get(id);
      const inFlight = this.#reading.has(id);
      if (s === undefined && !inFlight) continue;
      if (s !== undefined && !inFlight) {
        if (o.capturedAt > s.newestMs) continue;
        if (s.rows.some((x) => x.capturedAt === o.capturedAt && x.kind === o.kind)) continue;
      }
      this.#marks.set(id, ++this.#seq);
    }
  }

  /** The previous reading a rate is differenced against. */
  async latest(itemId: ItemId, kind: CounterKind): Promise<Observation | null> {
    const rows = await this.#db.query<ObservationRow>(
      `${SELECT_OBSERVATION}
        where item_id = $1 and kind = $2
        order by captured_at desc
        limit 1`,
      [itemId, kind],
    );
    const row = rows[0];
    return row ? toObservation(row) : null;
  }

  /**
   * The window a baseline or an EWMA is computed over. Oldest first.
   *
   * `untilMs` is optional and exclusive. The port asks only for a lower bound; the
   * upper one exists for replay, where the whole point is to see no datum newer
   * than the decision being reproduced. Omitting it reads up to now.
   */
  async series(
    itemId: ItemId,
    kind: CounterKind,
    sinceMs: Millis,
    untilMs?: Millis,
  ): Promise<readonly Observation[]> {
    const rows = await this.#db.query<ObservationRow>(
      `${SELECT_OBSERVATION}
        where item_id = $1 and kind = $2 and captured_at >= $3
          and ($4::timestamptz is null or captured_at < $4)
        order by captured_at asc`,
      [itemId, kind, toTimestamp(sinceMs), untilMs === undefined ? null : toTimestamp(untilMs)],
    );
    return rows.map(toObservation);
  }

  /**
   * Every reading of every counter, for a page of items, in one round trip.
   *
   * WHY IT EXISTS ALONGSIDE `series`. The port's shape is (one item, one counter),
   * which is the right shape for differencing a rate. It is the wrong shape for a
   * stage loop: DETECT and TRACK are handed a batch of up to a thousand items and
   * need every kind on each of them, so the port's shape is `batch × kinds` round
   * trips — two to six thousand queries to decide one pass. That is not a tuning
   * detail; it is the difference between a loop that finishes inside its cadence
   * and one that never does, and a loop that overruns its cadence silently starts
   * skipping reads, which puts the read grid back under the control of load.
   *
   * Newest LAST within each item, which is the order both `DetectInput.observations`
   * and `TrackInput.observations` document ("newest last"). The map is keyed by item
   * so an item with no readings is an absent key rather than an empty array somebody
   * has to remember is different from "we did not ask".
   */
  async seriesForItems(
    itemIds: readonly ItemId[],
    sinceMs: Millis,
  ): Promise<ReadonlyMap<ItemId, readonly Observation[]>> {
    if (itemIds.length === 0) return new Map();
    const ids = [...new Set(itemIds.map(String))];
    for (const id of ids) this.#reading.set(id, (this.#reading.get(id) ?? 0) + 1);
    try {
      return await this.#seriesForItems(ids, sinceMs);
    } finally {
      for (const id of ids) {
        const n = (this.#reading.get(id) ?? 1) - 1;
        if (n <= 0) this.#reading.delete(id);
        else this.#reading.set(id, n);
      }
    }
  }

  async #seriesForItems(ids: readonly string[], sinceMs: Millis): Promise<ReadonlyMap<ItemId, readonly Observation[]>> {
    const found = new Map<ItemId, Observation[]>();
    const now = this.#now();

    /* ★ HELD SERIES, CAUGHT UP RATHER THAN RE-READ. TRACK, DETECT and the sorters ask for the same
       posts' week of readings every pass — ~5,000 rows a read, 350M rows in nine days, almost all
       of them returned the pass before. A series held from at or before `sinceMs` is brought up to
       date with the readings after its newest, then (when something could have changed, below) its
       count inside the window is checked against the table's: readings are append only, so equal
       counts mean the same rows, and a post whose count differs (a late reading, or post-slim's
       delete) is read whole again. */
    const covered = ids.filter((id) => {
      const s = this.#held.get(id);
      return s !== undefined && s.from <= sinceMs;
    });
    const coveredSet = new Set(covered);
    const reread = new Set(ids.filter((id) => !coveredSet.has(id)));
    if (covered.length > 0) {
      const newer = await this.#db.query<ObservationRow>(
        `select o.item_id, o.kind, o.captured_at, o.value, o.fidelity_kind, o.fidelity_digits,
                o.observed_at, o.lag_ms, o.rate_per_min, o.censored,
                o.rate_over_ms, o.rate_level, o.rate_last_level
           from unnest($1::text[], $2::float8[]) as w(item_id, after_ms)
           join public.observation o on o.item_id = w.item_id and o.captured_at > to_timestamp(w.after_ms / 1000.0)
          order by o.item_id, o.captured_at asc`,
        [covered, covered.map((id) => this.#held.get(id)?.newestMs ?? 0)],
      );
      for (const row of newer) {
        const s = this.#held.get(row.item_id);
        if (s === undefined) continue;
        const o = toObservation(row);
        const at = s.rows.findIndex((x) => x.capturedAt === o.capturedAt && x.kind === o.kind);
        if (at >= 0) s.rows[at] = o;
        else s.rows.push(o);
        if (o.capturedAt > s.newestMs) s.newestMs = o.capturedAt;
      }
      /* ★ COUNTED ONLY WHEN SOMETHING COULD HAVE CHANGED (2026-12-09). The count was 10% of all
         database time: sort-top hands over all ~20,000 For You posts every five minutes, four in five
         with no reading in the week, and each post's count is a probe into cold index pages — a call
         waited 40-75 s on disk. Kinds in the condition do not help (measured: more pages, not fewer).
         Now a post is counted when this process wrote a reading its series may lack (`append`'s
         flag), when this window reaches further back than the last count did, or when its last count
         is `HELD_SERIES_RECOUNT_MS` old — the one thing that changed: a delete or write from outside
         this process reaches the series within that, not on the next call. */
      const due = covered.filter((id) => {
        const s = this.#held.get(id);
        return s === undefined || (this.#marks.get(id) ?? 0) > s.checkedSeq || sinceMs < s.countedSince || now - s.countedAt >= HELD_SERIES_RECOUNT_MS;
      });
      if (due.length > 0) {
        /* Every write flagged before this is sent is committed, so the count's snapshot sees it. */
        const seqAtSend = this.#seq;
        const counts = await this.#db.query<{ item_id: string; n: number }>(
          `select item_id, count(*)::int as n from public.observation
            where item_id = any($1::text[]) and captured_at >= $2 group by item_id`,
          [due, toTimestamp(sinceMs)],
        );
        const counted = new Map(counts.map((c) => [c.item_id, Number(c.n)] as const));
        for (const id of due) {
          const s = this.#held.get(id);
          const mine = s === undefined ? -1 : s.rows.reduce((n, o) => n + (o.capturedAt >= sinceMs ? 1 : 0), 0);
          if (s === undefined || mine !== (counted.get(id) ?? 0)) {
            reread.add(id);
            continue;
          }
          s.countedAt = now;
          s.countedSince = sinceMs;
          s.checkedSeq = Math.max(s.checkedSeq, seqAtSend);
        }
      }
    }
    if (reread.size > 0) {
      const seqAtSend = this.#seq;
      const rows = await this.#db.query<ObservationRow>(
        `${SELECT_OBSERVATION}
          where item_id = any($1::text[]) and captured_at >= $2
          order by item_id, captured_at asc`,
        [[...reread], toTimestamp(sinceMs)],
      );
      const fresh = new Map<string, Observation[]>([...reread].map((id) => [id, []] as const));
      for (const row of rows) fresh.get(row.item_id)?.push(toObservation(row));
      for (const [id, list] of fresh) {
        this.#held.set(id, {
          from: sinceMs,
          rows: list,
          newestMs: list.reduce((m, o) => Math.max(m, o.capturedAt), sinceMs),
          usedAt: now,
          countedAt: now,
          countedSince: sinceMs,
          checkedSeq: seqAtSend,
        });
      }
    }

    /* A concurrent pass may have re-read a post from a later instant while this one waited: such a
       post is read here directly, not served short. */
    const short: string[] = [];
    for (const id of ids) {
      const s = this.#held.get(id);
      if (s === undefined || s.from > sinceMs) {
        short.push(id);
        continue;
      }
      s.usedAt = now;
      s.rows.sort((a, b) => a.capturedAt - b.capturedAt);
      const list = s.rows.filter((o) => o.capturedAt >= sinceMs);
      if (list.length > 0) found.set(reBrand<ItemId>(id), list);
    }
    if (short.length > 0) {
      const rows = await this.#db.query<ObservationRow>(
        `${SELECT_OBSERVATION}
          where item_id = any($1::text[]) and captured_at >= $2
          order by item_id, captured_at asc`,
        [short, toTimestamp(sinceMs)],
      );
      for (const row of rows) {
        const key = reBrand<ItemId>(row.item_id);
        const list = found.get(key);
        if (list === undefined) found.set(key, [toObservation(row)]);
        else list.push(toObservation(row));
      }
    }
    if (now - this.#sweptAt >= HELD_SERIES_IDLE_MS) {
      this.#sweptAt = now;
      for (const [k, s] of this.#held) if (now - s.usedAt >= HELD_SERIES_IDLE_MS) this.#held.delete(k);
      for (const [k, seq] of this.#marks) {
        const s = this.#held.get(k);
        if ((s === undefined || seq <= s.checkedSeq) && !this.#reading.has(k)) this.#marks.delete(k);
      }
    }
    return found;
  }

  /**
   * The newest reading of each counter on each item: the `previous` a fresh reading's rates are
   * differenced against, without fetching a day of readings to keep only the last.
   *
   * For a loop that reads the same sixty posts every minute, `seriesForItems` over the rate
   * window would return tens of thousands of rows a pass to use sixty times four of them.
   */
  async latestForItems(itemIds: readonly ItemId[]): Promise<ReadonlyMap<ItemId, readonly Observation[]>> {
    const found = new Map<ItemId, Observation[]>();
    if (itemIds.length === 0) return found;
    /* One index probe per item and kind (the primary key, newest first), not a scan of every
       reading: a post read every minute has thousands. */
    const rows = await this.#db.query<ObservationRow>(
      `select o.*
         from unnest($1::text[]) as t(item_id)
        cross join unnest($2::text[]) as k(kind)
        cross join lateral (
          ${SELECT_OBSERVATION}
           where item_id = t.item_id and kind = k.kind
           order by captured_at desc
           limit 1) o`,
      [[...itemIds], [...COUNTER_KINDS]],
    );
    for (const row of rows) {
      const key = reBrand<ItemId>(row.item_id);
      const list = found.get(key);
      if (list === undefined) found.set(key, [toObservation(row)]);
      else list.push(toObservation(row));
    }
    return found;
  }

  /**
   * Censoring rate by week, by reason.
   *
   * Kept next to the writes on purpose. A rising censoring rate is the earliest
   * sign a source changed shape under us, and it is invisible to any check that
   * only looks at whether rows are arriving — they still arrive, they just stop
   * carrying rates.
   */
  async censoringByWeek(
    sinceMs: Millis,
  ): Promise<{ week: Millis; reason: CensorReason | null; count: number }[]> {
    const rows = await this.#db.query<{ week: TimestampColumn; reason: CensorReason | null; count: string }>(
      `select date_trunc('week', captured_at) as week, censored as reason, count(*)::text as count
         from public.observation
        where captured_at >= $1
        group by 1, 2
        order by 1, 2`,
      [toTimestamp(sinceMs)],
    );
    return rows.map((row) => ({
      week: toMillisRequired(row.week, 'week'),
      reason: row.reason,
      count: Number(row.count),
    }));
  }
}

function toObservation(row: ObservationRow): Observation {
  return {
    itemId: reBrand<ItemId>(row.item_id),
    capturedAt: toMillisRequired(row.captured_at, 'captured_at'),
    kind: row.kind,
    counter: {
      value: row.value,
      fidelity: toFidelity(row.fidelity_kind, row.fidelity_digits),
      observedAt: toMillisRequired(row.observed_at, 'observed_at'),
      // Spread rather than `?? undefined`: under exactOptionalPropertyTypes an
      // explicit undefined is not the same as an absent key, and lagMs is only
      // meaningful when the source admitted its own staleness.
      ...(row.lag_ms === null ? {} : { lagMs: row.lag_ms }),
    },
    rate: toRate(row),
  };
}

/**
 * The flat columns back into the union.
 *
 * ★ There is no branch here that produces a zero rate from a censored row, and
 * there never may be. `rate_per_min` null means we learned nothing; a 0 says the
 * item is flat, flat reads downstream as cooling, and cooling demotes exactly the
 * item that is accelerating. The database's `rate_xor_censor` constraint guarantees
 * one of the two columns is set, so a row with neither was written around it and
 * throws rather than defaulting to either answer.
 */
function toRate(row: ObservationRow): Rate {
  if (row.rate_per_min !== null) {
    if (row.rate_over_ms === null || row.rate_level === null) {
      throw new TypeError('a measured rate arrived without its interval or its level');
    }
    return {
      kind: 'measured',
      perMin: row.rate_per_min,
      overMs: row.rate_over_ms,
      level: row.rate_level,
    };
  }
  if (row.censored === null) {
    throw new TypeError('an observation arrived with neither a rate nor a censor reason');
  }
  return { kind: 'censored', reason: row.censored, lastLevel: row.rate_last_level };
}

function toFidelity(kind: Fidelity['kind'], digits: number | null): Fidelity {
  if (kind === 'quantized') {
    if (digits === null) {
      throw new TypeError('quantized fidelity arrived without significant digits');
    }
    return { kind: 'quantized', significantDigits: digits };
  }
  return { kind };
}
