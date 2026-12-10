/**
 * THE PVP RACE AFTER A PUSH, IN THE RUNNER (Policy.runnerLink.pvpRace, policy.v309; core match/pvp-race.ts; 0223):
 * every `everyMs`, each post first pushed in the last `withinMs`, the coin it was pushed with and every coin tied to
 * it, read on our minute candles from the push on; a row written the minute a rival catches up with the leading
 * coin or passes it, and on a pass the post's pick moved to the passer.
 *
 * The case (the owner, 2026-12-10): "These switches are way too late … we can get notified before it surpasses it
 * and then be notified again when it surpasses it." The hand-over (runner-handover.ts) waits for three times the
 * held coin's hour and the race on the card (core coin-race.ts) looks only at the first thirty minutes, so $GOAT
 * switched at its $136K top and $Singularity never. The people the push reached hold the first coin; a rival being
 * bought toward it is news to them at whatever hour it comes. Notify tells them (services/notify pvp-race-push.ts).
 *
 * Its own step, run inside the one-coin pass beside the hand-over (work/one-coin.ts) so that it meets the post's
 * coins exactly as every other rule does — past the judge's "no" and the bundle screen (a scam rival is never a
 * racer) — and writes the pick through the same gate (`gateWrite`), never over the owner's call on the post.
 *
 * ★ ONLY NEW MINUTES ARE READ. Each coin's minutes are kept here and only the minutes since the last read (and the
 * one before it, which may still have been filling) are asked for; the pushes likewise from the last read on. A
 * pass then costs a few rows, not two days of every racer's candles every half minute (the database read ceiling,
 * 24 Nov). A restart reads each coin once from its push again, and the rows already written are never written
 * twice.
 *
 * ★ THE PICK MOVES ONLY AT THE MOMENT OF A PASS. The pass writes the new leader as the post's pick once, when its
 * row is first written; later passes do not hold it there. Another rule that moves the pick afterwards (the
 * hand-over on a later runner, the owner's call) is not fought every half minute.
 *
 * What breaks if changed carelessly: racing the coins without `fromOf`. A rival tied to the post days after the
 * push would be judged on minutes from before anyone tied it, and a coin that ran on its own the day before would
 * read as passing the moment it is found.
 */

import type { Policy } from '@insidor/contracts/policy.ts';
import { postRace, type RaceEvent } from '@insidor/core';
import type { CandidateRow, PickWrite, PushedPost, PvpRaceRecord, RaceCandle, StoredPick } from '@insidor/store';

import { errorText, type Logger } from '../log.ts';

/** The evidence word a pass leaves on the pick it moved (the reason, as `runner_handover` is the hand-over's). */
export const PVP_PASSED = 'pvp_passed';

/** A minute candle may still be filling when it is read: the minutes from this long before the last read are read again. */
const REREAD_MS = 120_000;

export interface PvpRaceState {
  /** When the step last ran (it runs every `everyMs`, not every one-coin pass). */
  at: number;
  /** The pushes are read from here on. 0: from `withinMs` ago. */
  pushesFrom: number;
  readonly posts: Map<string, PushedPost>;
  readonly minutes: Map<string, RaceCandle[]>;
  readonly readTo: Map<string, number>;
}

export const newPvpRaceState = (): PvpRaceState => ({ at: 0, pushesFrom: 0, posts: new Map(), minutes: new Map(), readTo: new Map() });

/** The step's own store reads and its record (store pvp-race.ts). */
export interface PvpRaceDeps {
  readonly pushes: (sinceMs: number) => Promise<readonly PushedPost[]>;
  readonly minutes: (addresses: readonly string[], sinceMs: number) => Promise<ReadonlyMap<string, readonly RaceCandle[]>>;
  readonly recorded: (itemIds: readonly string[]) => Promise<ReadonlySet<string>>;
  readonly record: (r: PvpRaceRecord) => Promise<boolean>;
}

/** What the one-coin pass lends the step: its screened reads, its gate and its write. */
export interface PvpRaceRun extends PvpRaceDeps {
  readonly candidatesOf: (itemIds: readonly string[]) => Promise<readonly CandidateRow[]>;
  readonly picks: (itemIds: readonly string[]) => Promise<ReadonlyMap<string, StoredPick>>;
  readonly ownerCalled: (itemIds: readonly string[]) => Promise<ReadonlySet<string>>;
  /** The coins of these that the bundle screen reads clean now (read first where needed). */
  readonly clean: (addresses: readonly string[]) => Promise<ReadonlySet<string>>;
  readonly writePicks: (picks: readonly PickWrite[], previous: ReadonlyMap<string, StoredPick>) => Promise<number>;
  readonly policy: Policy;
  readonly log: Logger;
  readonly now: () => number;
}

const key = (itemId: string, address: string, kind: RaceEvent['kind']): string => `${itemId}|${address}|${kind}`;

const tiesOf = (r: CandidateRow | undefined): string[] => {
  const t = r?.evidence['ties'];
  return Array.isArray(t) ? t.filter((x): x is string => typeof x === 'string') : [];
};

/** Merge new minutes into a coin's kept ones: a minute read again replaces the old reading of it. */
function merge(kept: readonly RaceCandle[], fresh: readonly RaceCandle[]): RaceCandle[] {
  const by = new Map(kept.map((m) => [m.bucketMs, m] as const));
  for (const m of fresh) by.set(m.bucketMs, m);
  return [...by.values()].sort((a, b) => a.bucketMs - b.bucketMs);
}

/** One pass. Returns the moments written. */
export async function pvpRacePass(run: PvpRaceRun, state: PvpRaceState): Promise<readonly PvpRaceRecord[]> {
  const P = run.policy.runnerLink.pvpRace;
  if (!P.on) return [];
  const now = run.now();
  const windowFrom = now - P.withinMs;
  /* The pushes since the last read; the earliest push of a post is its first. */
  for (const p of await run.pushes(Math.max(windowFrom, state.pushesFrom - REREAD_MS))) {
    const had = state.posts.get(p.itemId);
    if (had === undefined || p.pushedAtMs < had.pushedAtMs) state.posts.set(p.itemId, p);
  }
  state.pushesFrom = now;
  for (const [id, p] of state.posts) if (p.pushedAtMs < windowFrom) state.posts.delete(id);
  const posts = [...state.posts.values()];
  if (posts.length === 0) return [];

  const cands = await run.candidatesOf(posts.map((p) => p.itemId));
  const byPost = new Map<string, CandidateRow[]>();
  for (const r of cands) byPost.set(r.itemId, [...(byPost.get(r.itemId) ?? []), r]);
  /* Each coin's race starts at the push, or at its tie when that came later. */
  const fromOf = new Map(posts.map((p) => [p.itemId, new Map<string, number>([[p.address, p.pushedAtMs], ...(byPost.get(p.itemId) ?? []).filter((r) => r.address !== p.address).map((r) => [r.address, Math.max(p.pushedAtMs, r.foundAtMs)] as const)])] as const));

  /* Only new minutes (the header): a coin met for the first time from its earliest start, the rest since their last read. */
  const wanted = new Map<string, number>();
  for (const m of fromOf.values()) for (const [a, from] of m) wanted.set(a, Math.min(wanted.get(a) ?? Infinity, from));
  const fresh = [...wanted].filter(([a]) => !state.readTo.has(a));
  const known = [...wanted].filter(([a]) => state.readTo.has(a));
  const reads = [
    ...(fresh.length === 0 ? [] : [run.minutes(fresh.map(([a]) => a), Math.min(...fresh.map(([, f]) => f)))]),
    ...(known.length === 0 ? [] : [run.minutes(known.map(([a]) => a), Math.min(...known.map(([a]) => state.readTo.get(a) ?? now)) - REREAD_MS)]),
  ];
  for (const got of await Promise.all(reads)) for (const [a, m] of got) state.minutes.set(a, merge(state.minutes.get(a) ?? [], m));
  for (const a of wanted.keys()) state.readTo.set(a, now);
  for (const a of [...state.minutes.keys()]) if (!wanted.has(a)) {
    state.minutes.delete(a);
    state.readTo.delete(a);
  }

  const bars = { headsUp: P.headsUp, passed: P.passed, printBand: P.printBand };
  /* ★ A coin the bundle screen holds back is never announced or switched to — and it does not race either: were
     a scam coin left in, its "pass" would make it the leader the clean coins then race against. Each round asks the
     screen about the coins with a moment not asked about yet, takes out the ones it holds and races again; a coin
     leaves at most once, so the rounds end. */
  const checked = new Map<string, boolean>();
  const out1 = new Map<string, readonly RaceEvent[]>();
  for (;;) {
    for (const p of posts) {
      const from = fromOf.get(p.itemId) ?? new Map<string, number>();
      const coins = new Map([...from.keys()].filter((a) => a === p.address || checked.get(a) !== false).map((a) => [a, state.minutes.get(a) ?? []] as const));
      out1.set(p.itemId, postRace(p.address, coins, from, bars));
    }
    const ask = [...new Set([...out1.values()].flatMap((es) => es.map((e) => e.address)))].filter((a) => !checked.has(a));
    if (ask.length === 0) break;
    const clean = await run.clean(ask);
    for (const a of ask) checked.set(a, clean.has(a));
    const held = ask.filter((a) => !clean.has(a));
    if (held.length > 0) run.log.info('pvp race: coins the screens do not read clean are left out of the race', { coins: held });
  }
  /* The pushed coin keeps its place in its own race whatever the screen says now, but is not announced retaking it. */
  const raced = posts.map((p) => ({ p, events: (out1.get(p.itemId) ?? []).filter((e) => checked.get(e.address) === true) })).filter((x) => x.events.length > 0);
  if (raced.length === 0) return [];
  const done = await run.recorded(raced.map((x) => x.p.itemId));
  const open = raced.map((x) => ({ ...x, events: x.events.filter((e) => !done.has(key(x.p.itemId, e.address, e.kind))) })).filter((x) => x.events.length > 0);
  if (open.length === 0) return [];

  const out: PvpRaceRecord[] = [];
  const passes: { readonly itemId: string; readonly e: RaceEvent }[] = [];
  for (const { p, events } of open) {
    for (const e of events) {
      const r: PvpRaceRecord = { itemId: p.itemId, address: e.address, kind: e.kind, against: e.against, atMs: e.atMs, capUsd: e.capUsd, againstCapUsd: e.oursCapUsd, buys: e.buys };
      try {
        if (!(await run.record(r))) continue;
      } catch (err) {
        run.log.error('pvp race: a moment could not be written; trying again next pass', { item: p.itemId, address: e.address, kind: e.kind, err: errorText(err) });
        break;
      }
      out.push(r);
      if (e.kind === 'passed') passes.push({ itemId: p.itemId, e });
      run.log.info(e.kind === 'passed' ? 'pvp race: a rival passed the leading coin' : 'pvp race: a rival is catching up with the leading coin', { item: p.itemId, address: e.address, against: e.against, capUsd: Math.round(e.capUsd), againstCapUsd: Math.round(e.oursCapUsd), buys: e.buys, minutesAfterPush: Math.round((e.atMs - p.pushedAtMs) / 60_000) });
    }
  }

  /* ★ The pick moves at the moment of a pass, to the newest passer of each post (the header). */
  if (P.switchPick && passes.length > 0) {
    const last = new Map<string, RaceEvent>();
    for (const x of passes) last.set(x.itemId, x.e);
    const ids = [...last.keys()];
    const called = await run.ownerCalled(ids);
    const previous = await run.picks(ids);
    const writes: PickWrite[] = [];
    for (const [itemId, e] of last) {
      if (called.has(itemId) || previous.get(itemId)?.address === e.address) continue;
      writes.push({
        subjectId: itemId,
        address: e.address,
        outcome: 'picked',
        decidedAtMs: now,
        evidence: {
          mode: run.policy.oneCoin.mode,
          basis: 'trades',
          reason: PVP_PASSED,
          [PVP_PASSED]: true,
          handedOverFrom: e.against,
          ties: tiesOf(byPost.get(itemId)?.find((r) => r.address === e.address)),
          capUsd: e.capUsd,
          fromCapUsd: e.oursCapUsd,
          standings: [],
        },
        basis: 'trades',
      });
    }
    if (writes.length > 0) {
      await run.writePicks(writes, previous);
      for (const w of writes) run.log.info('pvp race: the post\'s pick moved to the coin that passed', { item: w.subjectId, address: w.address, from: w.evidence['handedOverFrom'] });
    }
  }
  return out;
}
