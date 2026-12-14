/**
 * THE SWARM'S WINNER, D04, RUN LIVE IN SHADOW BESIDE THE CALLOUT TRIGGER (policy.v328,
 * Policy.notify.pumpCallout.shadowD04; the callout study's WINNER.md and verify/winner.mjs; store 0235).
 *
 * The study verified D04 on the seven days it was evolved on (in-sample 23.4, out-of-sample not better than random
 * three a day) and asked for seven days in shadow before it may post. So this module decides exactly what D04 would
 * call, live, on the same pushes the sender takes, and only LOGS and KEEPS each call — its time, door, role and the
 * cap at that moment — in people.pump_callout_shadow. It never claims, buys or posts, and it never touches
 * people.pump_callout: the real trigger's day cap and gap do not see it, and it does not see them.
 *
 * Its own file because its doors and its day lock (lead and companion doors, the day's "mood") are a whole second
 * rule; pump-callout.ts hands it each push's moment and nothing flows back.
 *
 * Where live differs from the replay, and why (each a data limit, never a choice of outcome):
 *   - Closes are our one-minute candles (public.push_candle_minutes): a "held" level is two consecutive closes at
 *     or over it, in place of the replay's 2-trades / 1-minute confirmed level, which needs each trade's time.
 *   - The post's views are the real reach read at the push (attention.ts), as e19 uses: the replay had only the
 *     pushed post's own last stored count.
 *   - After a restart, a door whose moment has passed by more than `maxLateMinutes` is not recorded: a shadow call
 *     must be one that could have been posted then.
 *
 * What breaks if changed carelessly: the day lock must read only calls ALREADY made and closes ALREADY closed, in time
 * order — a lock that looks at a later call of the same day is hindsight, and the shadow would flatter D04.
 */

import type { ShadowD04Policy } from '@insidor/contracts/policy.ts';

import type { Lane, PushMoment } from './callout-trigger.ts';
import type { Db } from './deliver.ts';

const MINUTE_MS = 60_000;
export const SHADOW_RULE = 'd04';

export type ShadowLane = Lane | 'pvp_switch';
export type ShadowDoor = 'strong' | 'maker' | 'stair' | 'surge' | 'sleeper' | 'comeback' | 'norival' | 'pvp';
export type Role = 'lead' | 'comp';

/** One minute of our chart: its start, close (dollars per token) and dollars traded. */
export interface Bar {
  readonly bucketMs: number;
  readonly c: number;
  readonly v: number | null;
}

/** A post reach reading, by when we read it. */
export interface ReachReading {
  readonly atMs: number;
  readonly value: number;
}

/** What D04 knows of a push at its moment. */
export interface ShadowPush extends Omit<PushMoment, 'lane'> {
  readonly address: string;
  readonly subject: string;
  readonly itemId: string | null;
  readonly symbol: string | null;
  readonly pushedMs: number;
  readonly lane: ShadowLane;
  /** Rival coins tied to the post, as an early pick carries it; null when the push did not say. */
  readonly rivals: number | null;
}

/** A door's moment: lead or companion, due at a time; delayed doors need the close then over a floor. */
export interface DoorEvent {
  readonly door: ShadowDoor;
  readonly role: Role;
  readonly dueMs: number;
  readonly floor: boolean;
}

const WIN_LANES: ReadonlySet<ShadowLane> = new Set(['early_pick', 'maker_coin', 'launch_model', 'comeback', 'pvp_switch']);
const inBand = (x: ShadowPush, S: ShadowD04Policy): boolean => x.capUsd !== null && x.capUsd >= S.minCapUsd && x.capUsd <= S.maxCapUsd;

/** Whether D04 looks at a push at all: fresh, and its cap at the push in the band. */
export const shadowable = (x: ShadowPush, S: ShadowD04Policy): boolean => S.on && x.fresh && inBand(x, S);

/** The doors decided at the push (some posted a fixed delay after it). Unknown screens pass, as the replay scored them. */
export function atPushDoors(x: ShadowPush, S: ShadowD04Policy): readonly DoorEvent[] {
  if (!shadowable(x, S)) return [];
  const cap = x.capUsd!;
  const out: DoorEvent[] = [];
  const measurable = x.views !== null && x.views >= S.socMinReach && x.viewsPostAgeMinutes !== null && x.viewsPostAgeMinutes >= S.socMinPostAgeMinutes;
  if (measurable && x.views! / cap >= S.socReachPerCapUsd && (x.sameSymbol24h ?? 0) <= S.socMaxSameSymbol24h && (x.priorHighCapUsd ?? 0) <= S.socMaxPriorHigh * cap) {
    out.push({ door: 'strong', role: 'lead', dueMs: x.pushedMs, floor: false });
  }
  if (x.lane === 'maker_coin' && x.makerVolume1hUsd !== null && x.makerVolume1hUsd >= S.makerVolumeToCap * cap) out.push({ door: 'maker', role: 'lead', dueMs: x.pushedMs, floor: false });
  if (x.lane === 'comeback') out.push({ door: 'comeback', role: 'comp', dueMs: x.pushedMs, floor: false });
  if (x.lane === 'early_pick' && x.rivals !== null && x.rivals <= S.norivalMaxRivals && (x.sameSymbol24h ?? 0) <= S.norivalMaxSameSymbol24h) {
    out.push({ door: 'norival', role: 'comp', dueMs: x.pushedMs + S.norivalDelaySeconds * 1000, floor: true });
  }
  if (x.lane === 'pvp_switch') out.push({ door: 'pvp', role: 'comp', dueMs: x.pushedMs + S.pvpDelaySeconds * 1000, floor: true });
  return out;
}

/** The close at or before the push: every multiple below is against it. */
export const baselineOf = (bars: readonly Bar[], pushedMs: number): Bar | undefined => bars.filter((b) => b.bucketMs <= pushedMs && b.c > 0).at(-1);

/** The last close at or before `atMs`. */
export const closeAt = (bars: readonly Bar[], atMs: number): number | null => bars.filter((b) => b.bucketMs <= atMs && b.c > 0).at(-1)?.c ?? null;

/** Per-push memory of the path doors: doors that can no longer fire, the sleeper's verdict, the surge's next check. */
export interface PathState {
  stairDead: boolean;
  surgeDead: boolean;
  sleep: 'unknown' | 'slept' | 'dead';
  surgeNextMs: number;
}
export const newPathState = (): PathState => ({ stairDead: false, surgeDead: false, sleep: 'unknown', surgeNextMs: 0 });

/**
 * The lead path doors at `nowMs` on the closes so far: the held staircase, the reach surge and the sleeper (early
 * picks). Mutates `st` with what can never fire again. Returns the first door that fires, or null.
 */
export function pathDoor(x: ShadowPush, bars: readonly Bar[], reach: readonly ReachReading[], nowMs: number, st: PathState, S: ShadowD04Policy, spent: ReadonlySet<ShadowDoor> = new Set()): ShadowDoor | null {
  if (!shadowable(x, S)) return null;
  const base = baselineOf(bars, x.pushedMs);
  if (base === undefined) return null;
  const since = (nowMs - x.pushedMs) / MINUTE_MS;
  const after = bars.filter((b) => b.bucketMs > x.pushedMs && b.bucketMs <= nowMs && b.c > 0).sort((a, b) => a.bucketMs - b.bucketMs);
  let high = base.c;
  let pullback = 0;
  let low = base.c;
  let top = base.c;
  for (const b of after) {
    high = Math.max(high, b.c);
    pullback = Math.max(pullback, 1 - b.c / high);
    low = Math.min(low, b.c);
    top = Math.max(top, b.c);
  }
  const last = after.at(-1);
  const prev = after.at(-2);
  const m = (c: number) => c / base.c;

  /* Held staircase: the finding lanes. */
  if (WIN_LANES.has(x.lane) && !st.stairDead && !spent.has('stair')) {
    if (pullback > S.stairMaxPullback || since > S.stairWithinMinutes) st.stairDead = true;
    else if (since >= S.stairAfterMinutes && last !== undefined && prev !== undefined && m(last.c) >= S.stairMultiple && m(prev.c) >= S.stairMultiple) return 'stair';
  }
  if (x.lane !== 'early_pick' || x.views === null || x.views <= 0) return null;

  /* Reach surge. */
  if (!st.surgeDead && !spent.has('surge')) {
    if (m(low) < S.surgeFloor || since > S.surgeWithinMinutes) st.surgeDead = true;
    else if (since >= S.surgeAfterMinutes && nowMs >= st.surgeNextMs && last !== undefined) {
      st.surgeNextMs = nowMs + S.surgeEveryMinutes * MINUTE_MS;
      const r = [...reach].filter((k) => k.atMs <= nowMs).sort((a, b) => a.atMs - b.atMs);
      const newest = r.at(-1);
      const baseRead = newest === undefined ? undefined : r.filter((k) => k.atMs <= newest.atMs - S.surgeBaseMinutes * MINUTE_MS).at(-1);
      const capNow = x.capUsd! * m(last.c);
      if (m(last.c) >= S.surgeLow && m(last.c) <= S.surgeHigh && newest !== undefined && nowMs - newest.atMs <= S.surgeReadMaxAgeMinutes * MINUTE_MS && baseRead !== undefined && newest.value - baseRead.value >= S.surgeReachPerCap * capNow) return 'surge';
    }
  }

  /* Sleeper: judged once at `sleepMinutes`, then wakes on the first minute that trades and closes at or over the push. */
  if (st.sleep === 'unknown' && since >= S.sleepMinutes) st.sleep = m(low) >= S.sleepLow && m(top) <= S.sleepHigh ? 'slept' : 'dead';
  if (st.sleep === 'slept' && !spent.has('sleeper') && since <= S.sleepWithinMinutes && last !== undefined && (last.v ?? 0) >= S.sleepMinVolumeUsd && m(last.c) >= S.sleepWake) {
    const r = [...reach].filter((k) => k.atMs <= nowMs).sort((a, b) => a.atMs - b.atMs);
    const atPush = r.filter((k) => k.atMs <= x.pushedMs).at(-1)?.value ?? x.views;
    const newest = r.at(-1)?.value ?? atPush;
    if (newest >= atPush) return 'sleeper';
  }
  return null;
}

/** A call already made, for the day's lock. */
export interface ShadowCall {
  readonly address: string;
  readonly role: Role;
  readonly door: ShadowDoor;
  readonly calledMs: number;
  /** Our close at the call (dollars per token). */
  readonly close: number;
}

/** A call's best HELD close since it (two consecutive closes), over its close then; 1 when nothing closed since. */
export function liveMultiple(c: ShadowCall, bars: readonly Bar[], nowMs: number): number {
  const after = bars.filter((b) => b.bucketMs > c.calledMs && b.bucketMs <= nowMs && b.c > 0).sort((a, b) => a.bucketMs - b.bucketMs);
  let best = c.close;
  for (let i = 1; i < after.length; i++) best = Math.max(best, Math.min(after[i]!.c, after[i - 1]!.c));
  return best / c.close;
}

/** The day's mood: the mean live multiple of its calls so far; 0 with none. */
export function moodOf(calls: readonly ShadowCall[], barsOf: (address: string) => readonly Bar[], nowMs: number): number {
  if (calls.length === 0) return 0;
  return calls.reduce((s, c) => s + liveMultiple(c, barsOf(c.address), nowMs), 0) / calls.length;
}

/** The day lock: a cap, no new lead once the mood reaches `leadMood`, companions only after a call and under `companionMood`. */
export function admits(calls: readonly ShadowCall[], role: Role, mood: number, S: ShadowD04Policy): { readonly ok: true } | { readonly ok: false; readonly why: string } {
  if (calls.length >= S.perDay) return { ok: false, why: 'day cap' };
  if (calls.length > 0 && mood >= S.leadMood) return { ok: false, why: `day mood ${mood.toFixed(2)} at the lock` };
  if (role === 'comp') {
    if (calls.length === 0) return { ok: false, why: 'a companion cannot open a day' };
    if (mood >= Math.min(S.companionMood, S.leadMood)) return { ok: false, why: `day mood ${mood.toFixed(2)} too high for a companion` };
  }
  return { ok: true };
}

/* ── the live runner ─────────────────────────────────────────────────────── */

export interface ShadowDeps {
  readonly db: Db;
  readonly policy: ShadowD04Policy;
  readonly maxLateMinutes: number;
  readonly now: () => number;
  readonly log: (level: 'info' | 'error', msg: string, f?: Record<string, unknown>) => void;
}

interface Watched {
  readonly x: ShadowPush;
  readonly st: PathState;
  pending: DoorEvent[];
  called: boolean;
  /** Doors that fired and were held by the lock: each door fires once per push, as in the replay. */
  readonly spent: Set<ShadowDoor>;
}

const num = (v: unknown): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const ms = (v: unknown): number | null => (v instanceof Date ? v.getTime() : typeof v === 'string' ? Date.parse(v) : null);
const dayOf = (msAt: number): string => new Date(msAt).toISOString().slice(0, 10);

export interface Shadow {
  /** A push at its moment (or found again after a restart). */
  take(x: ShadowPush): void;
  /** One pass: due doors, path doors, the day lock, and each call kept. */
  step(): Promise<void>;
  readonly watching: () => number;
}

export function createShadow(deps: ShadowDeps): Shadow {
  const S = deps.policy;
  const watch = new Map<string, Watched>();
  const bars = new Map<string, Map<number, Bar>>();
  const reach = new Map<string, { readMs: number; rows: ReachReading[] }>();
  const days = new Map<string, ShadowCall[]>();
  let restored = false;
  const life = Math.max(S.stairWithinMinutes, S.sleepWithinMinutes, S.surgeWithinMinutes) * MINUTE_MS;

  function take(x: ShadowPush): void {
    if (!shadowable(x, S) || watch.has(x.address)) return;
    const late = deps.now() - x.pushedMs > deps.maxLateMinutes * MINUTE_MS;
    /* At-push doors only when taken at the push; a delayed door still counts if its moment is not yet past. */
    const pending = atPushDoors(x, S).filter((e) => !late || e.dueMs >= deps.now() - deps.maxLateMinutes * MINUTE_MS);
    watch.set(x.address, { x, st: newPathState(), pending, called: false, spent: new Set() });
  }

  const barsOf = (a: string): Bar[] => [...(bars.get(a)?.values() ?? [])].sort((p, q) => p.bucketMs - q.bucketMs);

  async function restore(): Promise<void> {
    const rows = await deps.db.query<{ address: string; push_day: unknown; role: Role; door: ShadowDoor; called_at: unknown; close: unknown }>(
      `select address, push_day::text as push_day, role, door, called_at, close_at_call as close from people.pump_callout_shadow
        where rule = $1 and called_at > $2::timestamptz order by called_at`,
      [SHADOW_RULE, new Date(deps.now() - 2 * 86_400_000).toISOString()],
    );
    for (const r of rows) {
      const at = ms(r.called_at);
      const close = num(r.close);
      if (at === null || close === null) continue;
      const d = String(r.push_day);
      days.set(d, [...(days.get(d) ?? []), { address: r.address, role: r.role, door: r.door, calledMs: at, close }]);
    }
  }

  async function readBars(addresses: readonly string[]): Promise<void> {
    if (addresses.length === 0) return;
    const since = Math.min(
      ...addresses.map((a) => {
        const known = bars.get(a);
        const w = watch.get(a);
        if (known === undefined || known.size === 0) return (w?.x.pushedMs ?? deps.now() - life) - 3 * MINUTE_MS;
        return Math.max(...known.keys()) - 2 * MINUTE_MS;
      }),
    );
    const rows = await deps.db.query<{ address: string; bucket: unknown; c: unknown; volume_usd: unknown }>('select address, bucket, c, volume_usd from public.push_candle_minutes($1::text[], $2::timestamptz)', [
      [...addresses],
      new Date(since).toISOString(),
    ]);
    for (const r of rows) {
      const b = ms(r.bucket);
      const c = num(r.c);
      if (b === null || c === null) continue;
      const m = bars.get(r.address) ?? new Map<number, Bar>();
      m.set(b, { bucketMs: b, c, v: num(r.volume_usd) });
      bars.set(r.address, m);
    }
  }

  async function readReach(itemId: string): Promise<ReachReading[]> {
    const held = reach.get(itemId);
    if (held !== undefined && deps.now() - held.readMs < S.surgeEveryMinutes * MINUTE_MS) return held.rows;
    const rows = await deps.db.query<{ value: unknown; at: unknown }>(
      `select value, captured_at as at from public.observation where item_id = $1 and kind = 'reach' and censored is null and value is not null
          and captured_at > $2::timestamptz order by captured_at`,
      [itemId, new Date(deps.now() - (S.surgeBaseMinutes + 2 * S.surgeReadMaxAgeMinutes) * MINUTE_MS).toISOString()],
    );
    const out = rows.flatMap((r) => {
      const at = ms(r.at);
      const v = num(r.value);
      return at === null || v === null ? [] : [{ atMs: at, value: v }];
    });
    reach.set(itemId, { readMs: deps.now(), rows: out });
    return out;
  }

  async function call(w: Watched, door: ShadowDoor, role: Role, atMs: number, closeThen: number | null): Promise<void> {
    const d = dayOf(w.x.pushedMs);
    const mine = days.get(d) ?? [];
    const nowMs = deps.now();
    w.spent.add(door);
    if (mine.some((c) => c.address === w.x.address)) {
      w.called = true;
      return;
    }
    const mood = moodOf(mine, barsOf, nowMs);
    const ok = admits(mine, role, mood, S);
    if (!ok.ok) {
      deps.log('info', 'pump callout shadow: D04 door held by its day lock', { address: w.x.address, symbol: w.x.symbol, door, role, why: ok.why });
      return;
    }
    const base = baselineOf(barsOf(w.x.address), w.x.pushedMs);
    const close = closeThen ?? closeAt(barsOf(w.x.address), atMs) ?? base?.c ?? null;
    const capUsd = w.x.capUsd !== null && base !== undefined && close !== null ? (w.x.capUsd * close) / base.c : door === 'strong' || door === 'maker' || door === 'comeback' ? w.x.capUsd : null;
    w.called = true;
    if (close !== null) days.set(d, [...mine, { address: w.x.address, role, door, calledMs: atMs, close }]);
    deps.log('info', 'pump callout shadow: D04 would call', { address: w.x.address, symbol: w.x.symbol, door, role, at: new Date(atMs).toISOString(), capUsd: capUsd === null ? null : Math.round(capUsd), pushCapUsd: w.x.capUsd, dayMood: Number(mood.toFixed(2)), lane: w.x.lane });
    await deps.db.query(
      `insert into people.pump_callout_shadow (rule, address, subject, item_id, symbol, lane, push_day, door, role, pushed_at, called_at, push_cap_usd, cap_usd, close_at_call, day_mood)
       values ($1, $2, $3, $4, $5, $6, $7::date, $8, $9, $10, $11, $12, $13, $14, $15) on conflict (rule, address) do nothing`,
      [SHADOW_RULE, w.x.address, w.x.subject, w.x.itemId, w.x.symbol, w.x.lane, d, door, role, new Date(w.x.pushedMs).toISOString(), new Date(atMs).toISOString(), w.x.capUsd, capUsd, close, mood],
    );
  }

  async function step(): Promise<void> {
    if (!S.on) return;
    if (!restored) {
      restored = true;
      await restore();
    }
    const nowMs = deps.now();
    for (const [a, w] of watch) if (nowMs - w.x.pushedMs > life) {
      watch.delete(a);
      bars.delete(a);
    }
    if (watch.size === 0) return;
    /* Coins already called stay read while their day is open: the lock's mood reads them. */
    await readBars([...watch.keys()]);
    for (const w of [...watch.values()].sort((p, q) => p.x.pushedMs - q.x.pushedMs)) {
      if (w.called) continue;
      /* Due doors first, in time order: a lead before a companion at the same moment. */
      w.pending.sort((p, q) => p.dueMs - q.dueMs || (p.role === q.role ? 0 : p.role === 'lead' ? -1 : 1));
      while (!w.called && w.pending.length > 0 && w.pending[0]!.dueMs <= nowMs) {
        const e = w.pending.shift()!;
        if (nowMs - e.dueMs > deps.maxLateMinutes * MINUTE_MS) continue;
        if (e.floor) {
          const b = barsOf(w.x.address);
          const base = baselineOf(b, w.x.pushedMs);
          const c = closeAt(b, e.dueMs);
          if (base === undefined || c === null || c / base.c < S.delayedFloor) continue;
          await call(w, e.door, e.role, e.dueMs, c);
        } else await call(w, e.door, e.role, e.dueMs, null);
      }
      if (w.called) continue;
      const r = w.x.lane === 'early_pick' && w.x.itemId !== null ? await readReach(w.x.itemId) : [];
      const door = pathDoor(w.x, barsOf(w.x.address), r, nowMs, w.st, S, w.spent);
      if (door !== null) await call(w, door, 'lead', nowMs, null);
    }
  }

  return { take, step, watching: () => watch.size };
}
