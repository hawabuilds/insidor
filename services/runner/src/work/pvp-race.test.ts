/**
 * The PvP race step over a fake store, on the 6 Dec $Thanos case: the post was pushed with a coin that sat at $5K;
 * $Thanos, tied to the same post, ran past it. The pass is written once, the post's pick moves to $Thanos with the
 * evidence saying why (so the one-coin rule leaves it there), and none of it happens for a coin the bundle screen
 * holds, over the owner's own call, or twice.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';
import type { CandidateRow, PickWrite, PushedPost, PvpRaceRecord, RaceCandle, StoredPick } from '@insidor/store';

import type { Logger } from '../log.ts';
import { newPvpRaceState, PVP_PASSED, pvpRacePass, type PvpRaceRun } from './pvp-race.ts';
import { heldByRunner } from './runner-handover.ts';

const quiet: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined, child: () => quiet } as unknown as Logger;
const MIN = 60_000;
const T0 = Date.parse('2026-12-06T11:00:00Z');
const POST = 'x:thanos-6-dec';
const m = (minute: number, capUsd: number, buys = 5): RaceCandle => ({ bucketMs: T0 + minute * MIN, capUsd, buys });

const MINUTES: Record<string, RaceCandle[]> = {
  OURS: [m(0, 6_000), m(30, 5_500), m(60, 5_000)],
  THANOS: [m(64, 12_000), m(65, 27_000, 40), m(66, 30_000, 35), m(67, 31_000)],
};

interface World {
  nowMs: number;
  written: PvpRaceRecord[];
  writes: PickWrite[];
  picks: Map<string, StoredPick>;
  called: Set<string>;
  unclean: Set<string>;
  minuteReads: { addresses: readonly string[]; sinceMs: number }[];
}

const world = (): World => ({ nowMs: T0 + 66 * MIN + 30_000, written: [], writes: [], picks: new Map([[POST, { subjectId: POST, address: 'OURS', outcome: 'picked', decidedAtMs: T0, evidence: {} }]]), called: new Set(), unclean: new Set(), minuteReads: [] });

const cand = (address: string, foundAtMs: number): CandidateRow => ({ itemId: POST, address, path: 'launch', evidence: { ties: ['link'] }, launchedAtMs: foundAtMs, foundAtMs });

const run = (w: World): PvpRaceRun => ({
  pushes: async (sinceMs) => [{ itemId: POST, address: 'OURS', pushedAtMs: T0 } satisfies PushedPost].filter((p) => p.pushedAtMs >= sinceMs),
  minutes: async (addresses, sinceMs) => {
    w.minuteReads.push({ addresses, sinceMs });
    return new Map(addresses.map((a) => [a, (MINUTES[a] ?? []).filter((x) => x.bucketMs >= sinceMs && x.bucketMs <= w.nowMs)] as const));
  },
  recorded: async () => new Set(w.written.map((r) => `${r.itemId}|${r.address}|${r.kind}`)),
  record: async (r) => {
    if (w.written.some((x) => x.itemId === r.itemId && x.address === r.address && x.kind === r.kind)) return false;
    w.written.push(r);
    return true;
  },
  candidatesOf: async () => [cand('OURS', T0 - 10 * MIN), cand('THANOS', T0 + 50 * MIN)],
  picks: async (ids) => new Map([...w.picks].filter(([id]) => ids.includes(id))),
  ownerCalled: async (ids) => new Set(ids.filter((id) => w.called.has(id))),
  clean: async (addresses) => new Set(addresses.filter((a) => !w.unclean.has(a))),
  writePicks: async (picks) => {
    w.writes.push(...picks);
    for (const p of picks) w.picks.set(p.subjectId, { subjectId: p.subjectId, address: p.address, outcome: p.outcome, decidedAtMs: p.decidedAtMs, evidence: p.evidence });
    return picks.length;
  },
  policy: DEFAULT_POLICY,
  log: quiet,
  now: () => w.nowMs,
});

test('★ $Thanos 6 Dec: the pass is written at its second minute above, and the pick moves to it with the reason', async () => {
  const w = world();
  const got = await pvpRacePass(run(w), newPvpRaceState());
  assert.deepEqual(got.map((r) => [r.kind, r.address, r.against, r.atMs, r.capUsd, r.againstCapUsd]), [['passed', 'THANOS', 'OURS', T0 + 66 * MIN, 30_000, 5_000]]);
  assert.equal(w.writes.length, 1);
  assert.equal(w.writes[0]?.address, 'THANOS');
  assert.equal(w.writes[0]?.evidence[PVP_PASSED], true);
  assert.equal(w.writes[0]?.evidence['handedOverFrom'], 'OURS');
  assert.equal(heldByRunner(w.picks.get(POST)), true, 'the one-coin rule must not take it back');
});

test('the next pass reads only the new minutes, writes nothing twice and does not move the pick again', async () => {
  const w = world();
  const state = newPvpRaceState();
  await pvpRacePass(run(w), state);
  w.nowMs += MIN;
  w.picks.set(POST, { subjectId: POST, address: 'OTHER', outcome: 'picked', decidedAtMs: w.nowMs, evidence: {} });
  w.minuteReads.length = 0;
  const again = await pvpRacePass(run(w), state);
  assert.equal(again.length, 0);
  assert.equal(w.writes.length, 1, 'a later rule moving the pick is not fought');
  assert.ok(w.minuteReads.every((r) => r.sinceMs >= T0 + 64 * MIN), 'only the minutes since the last read');
});

test('a coin the bundle screen holds is never written nor switched to, and does not become the leader', async () => {
  const w = world();
  w.unclean.add('THANOS');
  assert.equal((await pvpRacePass(run(w), newPvpRaceState())).length, 0);
  assert.equal(w.writes.length, 0);
});

test('over the owner\'s own call the pass is written (it is news) but the pick stays', async () => {
  const w = world();
  w.called.add(POST);
  assert.equal((await pvpRacePass(run(w), newPvpRaceState())).length, 1);
  assert.equal(w.writes.length, 0);
});

test('a post pushed longer ago than the window is not raced', async () => {
  const w = world();
  w.nowMs = T0 + DEFAULT_POLICY.runnerLink.pvpRace.withinMs + MIN;
  assert.equal((await pvpRacePass(run(w), newPvpRaceState())).length, 0);
  assert.equal(w.minuteReads.length, 0);
});
