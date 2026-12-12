import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';
import type { BurstMinute, CoinClose, StoryTie } from '@insidor/store';

import type { Logger } from '../log.ts';
import { newStorySurgeState, pvpSubject, storySurgePass, surgeSubject, type StorySurgeDeps } from './story-surge.ts';

const quiet: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined, child: () => quiet } as unknown as Logger;
const at = (iso: string): number => Date.parse(iso);

const FIONA = 'B34nXKzCgsJb9ChLuSHPRpXLE3WFSWyeT8Cqkzzmpump';
const HIPPO_WIF_HAT = 'B7ncNzYdp71UxqmMQZFL8o2idEZdC1ix9W79J1t8pump';
const POSTS = ['x:2122759200870641865', 'x:2123085642837987806', 'x:2122850442086654035'];

/** 19 Nov as our candles saw it: FIONA $4.8K the hour before, 409 buys and $44K at 20:53; Hippowifhat ahead until 21:00. */
function world(nowIso: string, fionaCap: number, hippoCap: number, fionaBuys = 409) {
  const now = at(nowIso);
  const minute = Math.floor(now / 60_000) * 60_000;
  const queued: { userId: string; subject: string; facts: Readonly<Record<string, unknown>>; href: string }[] = [];
  const ties: StoryTie[] = POSTS.flatMap((itemId) => [
    { address: FIONA, itemId, name: 'FIONA' },
    { address: HIPPO_WIF_HAT, itemId, name: 'Fiona' },
  ]);
  const burst = (address: string, cap: number, buys: number, launched: string, symbol: string, name: string): BurstMinute => ({ address, bucketMs: minute, buys, capUsd: cap, launchedAtMs: at(launched), symbol, name });
  const deps: StorySurgeDeps = {
    bursts: async () => [burst(FIONA, fionaCap, fionaBuys, '2026-11-17T18:58:06Z', 'FIONA', 'Fiona the Hippo'), burst(HIPPO_WIF_HAT, hippoCap, 146, '2026-11-17T16:31:39Z', 'Fiona', 'Hippowifhat')],
    ties: async (addresses) => ties.filter((t) => addresses.includes(t.address)),
    coinsOfPosts: async (itemIds) => ties.filter((t) => itemIds.includes(t.itemId)),
    hours: async () => new Map([[FIONA, [{ bucketMs: at('2026-11-19T18:00:00Z'), capUsd: 4_791 }]], [HIPPO_WIF_HAT, [{ bucketMs: at('2026-11-19T19:00:00Z'), capUsd: 51_275 }]]]),
    closes: async (addresses): Promise<CoinClose[]> =>
      [
        { address: FIONA, symbol: 'FIONA', name: 'Fiona the Hippo', capUsd: fionaCap, atMs: minute },
        { address: HIPPO_WIF_HAT, symbol: 'Fiona', name: 'Hippowifhat', capUsd: hippoCap, atMs: minute },
      ].filter((c) => addresses.includes(c.address)),
    ownerWallets: ['owner-wallet'],
    owner: { ownerIds: async () => ['owner'], queue: async (userId, a) => void queued.push({ userId, subject: a.subject, facts: a.facts, href: a.href }) },
    policy: DEFAULT_POLICY,
    log: quiet,
    now: () => now,
  };
  return { deps, queued };
}

test('★ $FIONA: the owner hears of both Fiona coins surging at 20:53, each naming the other, and of the pass at 21:00', async () => {
  const state = newStorySurgeState();
  const first = world('2026-11-19T20:53:30Z', 44_151, 266_485);
  const found = await storySurgePass(first.deps, state);
  /* Both are surges: the death pumped Hippowifhat to five times its hour too. Each names the other: that is the PvP. */
  assert.deepEqual(found.surges.map((s) => s.address).sort(), [FIONA, HIPPO_WIF_HAT].sort());
  const surge = first.queued.find((q) => q.subject === surgeSubject(FIONA, at('2026-11-19T20:53:00Z')));
  assert.ok(surge !== undefined);
  assert.equal(surge.facts['what'], 'story-surge');
  assert.equal(surge.facts['story'], 'FIONA');
  assert.equal(surge.facts['buys'], 409);
  assert.equal(surge.facts['baselineUsd'], 4_791);
  assert.deepEqual((surge.facts['rivals'] as { ticker: string }[]).map((r) => r.ticker), ['Fiona']);
  assert.equal(surge.href, `/#/token/solana:${FIONA}`);

  /* The same minute again: nothing new is queued. */
  const again = world('2026-11-19T20:53:50Z', 60_000, 266_485);
  await storySurgePass(again.deps, state);
  assert.equal(again.queued.length, 0);

  /* 21:00: FIONA $169K, Hippowifhat $158K. The lead changed hands: held (v318), not told yet. */
  const first_lead = world('2026-11-19T21:00:30Z', 169_038, 157_974, 347);
  assert.equal((await storySurgePass(first_lead.deps, state)).passes.length, 0);
  assert.equal(first_lead.queued.length, 0);
  /* 21:10:30, FIONA still ahead the whole hold: the PvP. */
  const pass = world('2026-11-19T21:10:30Z', 169_038, 157_974, 347);
  const p = await storySurgePass(pass.deps, state);
  assert.deepEqual(p.passes.map((x) => [x.address, x.passed]), [[FIONA, HIPPO_WIF_HAT]]);
  const pvp = pass.queued.find((q) => q.subject === pvpSubject('FIONA', FIONA, at('2026-11-19T21:10:30Z')));
  assert.ok(pvp !== undefined);
  assert.equal((pvp.facts['passed'] as { ticker: string }).ticker, 'Fiona');

  /* 21:11, still ahead: nothing said twice. */
  const still = world('2026-11-19T21:11:30Z', 133_570, 130_000, 571);
  assert.equal((await storySurgePass(still.deps, state)).passes.length, 0);
  assert.equal(still.queued.length, 0);
});

test('a coin in its launch hours, or tied to no post, is never a story surge; one tied post is enough since v308', async () => {
  const w = world('2026-11-19T20:53:30Z', 44_151, 266_485);
  const young = { ...w.deps, bursts: async () => (await w.deps.bursts(0, 0, 0)).map((b) => ({ ...b, launchedAtMs: at('2026-11-19T19:00:00Z') })) };
  assert.equal((await storySurgePass(young, newStorySurgeState())).surges.length, 0);
  const none = { ...w.deps, ties: async () => [] };
  assert.equal((await storySurgePass(none, newStorySurgeState())).surges.length, 0);
  assert.equal(w.queued.length, 0);
  /* $LAURA had one Saylor post behind it: v308 watches every coin we ever tied, so one post is a story. */
  const lone = { ...w.deps, ties: async (addresses: readonly string[]) => (await w.deps.ties(addresses, 0)).filter((t) => t.address === FIONA).slice(0, 1) };
  assert.deepEqual((await storySurgePass(lone, newStorySurgeState())).surges.map((s) => s.address), [FIONA]);
});

test('a queue that fails is tried again on the next pass', async () => {
  const state = newStorySurgeState();
  const w = world('2026-11-19T20:53:30Z', 44_151, 266_485);
  let fail = true;
  const flaky = { ...w.deps, owner: { ownerIds: async () => ['owner'], queue: async () => { if (fail) throw new Error('down'); } } };
  await storySurgePass(flaky, state);
  assert.equal(state.told.size, 0);
  fail = false;
  await storySurgePass(flaky, state);
  assert.equal(state.told.size, 2);
});

test('★ a lead that flips back inside the hold is never told (PATRICK, 11 Dec: four changes in 25 minutes)', async () => {
  const state = newStorySurgeState();
  await storySurgePass(world('2026-11-19T20:53:30Z', 44_151, 266_485).deps, state);
  /* FIONA ahead at 21:00, Hippowifhat back ahead at 21:04, FIONA again at 21:06: no PvP while nobody holds it. */
  for (const [t, fiona, hippo] of [['2026-11-19T21:00:30Z', 169_038, 157_974], ['2026-11-19T21:04:30Z', 140_000, 160_000], ['2026-11-19T21:06:30Z', 170_000, 150_000], ['2026-11-19T21:12:30Z', 171_000, 150_000]] as const) {
    const w = world(t, fiona, hippo, 347);
    assert.equal((await storySurgePass(w.deps, state)).passes.length, 0, t);
    assert.equal(w.queued.length, 0, t);
  }
  /* 21:16:30: FIONA has led since 21:06:30, the whole hold: told once. */
  const told = world('2026-11-19T21:16:30Z', 172_000, 150_000, 347);
  assert.equal((await storySurgePass(told.deps, state)).passes.length, 1);
});

test('with the hold at 0 a new leader is told at once, as before v318', async () => {
  const state = newStorySurgeState();
  const policy = { ...DEFAULT_POLICY, runnerLink: { ...DEFAULT_POLICY.runnerLink, surge: { ...DEFAULT_POLICY.runnerLink.surge, pvpHoldMs: 0 } } };
  await storySurgePass({ ...world('2026-11-19T20:53:30Z', 44_151, 266_485).deps, policy }, state);
  const w = world('2026-11-19T21:00:30Z', 169_038, 157_974, 347);
  assert.equal((await storySurgePass({ ...w.deps, policy }, state)).passes.length, 1);
});
