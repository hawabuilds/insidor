import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';
import type { ComebackCandle, ComebackPair, ComebackRecord, KeyWakePair } from '@insidor/store';

import type { Logger } from '../log.ts';
import { comebackPass, keyWakeFacts, keyWakes, type ComebackDeps } from './comeback.ts';

const quiet: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined, child: () => quiet } as unknown as Logger;
const at = (iso: string): number => Date.parse(iso);

const LAURA = 'FugyvQb7hrg71eL8iWu6cpZvg9HyJBXN761dzxNFpump';
const NOV_6 = 'x:saylor-6-nov';
const DEC_5 = 'x:2129236686974718114';

/** 5 Dec as our candles saw it: $LAURA at $6.4K before Saylor's 15:30 post, $16.5K on 13 buys at 15:40. */
function world(nowIso: string, written: Set<string> = new Set()) {
  const records: ComebackRecord[] = [];
  const candles: ComebackCandle[] = [
    { bucketMs: at('2026-12-05T13:10:00Z'), capUsd: 6_410, buys: 1 },
    { bucketMs: at('2026-12-05T15:35:00Z'), capUsd: 13_286, buys: 15 },
    { bucketMs: at('2026-12-05T15:40:00Z'), capUsd: 16_526, buys: 13 },
  ].filter((c) => c.bucketMs <= at(nowIso));
  const pairs: ComebackPair[] = [{ itemId: DEC_5, postedMs: at('2026-12-05T15:30:25Z'), address: LAURA, earlierItemId: NOV_6, authorPosts: 3, text: '"Déjà FUD" https://t.co/r35vAuA39P', symbol: 'LAURA' }];
  const deps: ComebackDeps = {
    busy: async () => (candles.some((c) => c.buys >= DEFAULT_POLICY.runnerLink.comeback.minBuys && c.capUsd >= DEFAULT_POLICY.runnerLink.comeback.minCapUsd) ? [LAURA] : []),
    pairs: async () => pairs,
    minutes: async () => new Map([[LAURA, candles]]),
    recorded: async () => written,
    record: async (r) => {
      const k = `${r.itemId}|${r.address}`;
      if (written.has(k)) return false;
      written.add(k);
      records.push(r);
      return true;
    },
    policy: DEFAULT_POLICY,
    log: quiet,
    now: () => at(nowIso),
  };
  return { deps, records, written };
}

test('★ $LAURA 5 Dec: nothing at 15:36, the comeback written at 15:40 and tied to the new post, and never twice', async () => {
  const early = world('2026-12-05T15:36:30Z');
  assert.equal((await comebackPass(early.deps)).woke.length, 0, '$13K is not yet $15K');

  const w = world('2026-12-05T15:40:30Z');
  const found = await comebackPass(w.deps);
  assert.deepEqual(found.woke.map((r) => [r.itemId, r.address, r.earlierItemId, r.capUsd, r.baselineUsd]), [[DEC_5, LAURA, NOV_6, 16_526, 6_410]]);
  assert.equal(found.woke[0]?.wokeAtMs, at('2026-12-05T15:40:00Z'));

  const again = world('2026-12-05T15:41:30Z', w.written);
  assert.equal((await comebackPass(again.deps)).woke.length, 0);
});

test('a pass with no busy older coin reads nothing else', async () => {
  const w = world('2026-12-05T15:00:00Z');
  let asked = false;
  const quietCoins = { ...w.deps, busy: async () => [], pairs: async () => ((asked = true), []) };
  assert.deepEqual(await comebackPass(quietCoins), { busy: 0, pairs: 0, woke: [], keyWoke: [] });
  assert.equal(asked, false);
});

test('a write that fails is logged and tried again on the next pass', async () => {
  const w = world('2026-12-05T15:40:30Z');
  let fail = true;
  const flaky = { ...w.deps, record: async (r: ComebackRecord) => { if (fail) throw new Error('down'); return w.deps.record(r); } };
  assert.equal((await comebackPass(flaky)).woke.length, 0);
  fail = false;
  assert.equal((await comebackPass(flaky)).woke.length, 1);
});

test('★ $GROKIA 12 Dec: the same wake after a post by an account posting 21 times that day ties nothing', async () => {
  const w = world('2026-12-05T15:40:30Z');
  const busyAuthor = { ...w.deps, pairs: async () => [{ itemId: 'x:2131779275099357313', postedMs: at('2026-12-05T15:30:25Z'), address: LAURA, earlierItemId: NOV_6, authorPosts: 21, text: "WE'RE RUNNING ROBLOX MEMES $Man", symbol: 'LAURA' }] };
  assert.equal((await comebackPass(busyAuthor)).woke.length, 0);
});

/* $GROKIA 12 Dec as our candles saw it: $11.3K on 6 buys in the 16:57 minute, then 82 buys at $27K at 16:58, $56K by
   17:01. @elonmusk reposted @SXSIcom's six-models song at 16:57:18; two of @jessepollak's posts went up at 16:57-16:58. */
const GROKIA = '4htgg1WaAis8nui7d5PrHiou6YyNykzzA35yA53Vpump';
const GROKIA_MINUTES: ComebackCandle[] = [
  { bucketMs: at('2026-12-12T12:00:00Z'), capUsd: 11_000, buys: 2 },
  { bucketMs: at('2026-12-12T16:57:00Z'), capUsd: 11_343, buys: 6 },
  { bucketMs: at('2026-12-12T16:58:00Z'), capUsd: 27_005, buys: 82 },
  { bucketMs: at('2026-12-12T16:59:00Z'), capUsd: 38_909, buys: 172 },
  { bucketMs: at('2026-12-12T17:01:00Z'), capUsd: 56_350, buys: 93 },
];
const ELON_RT: KeyWakePair = { itemId: 'x:2131795542099575056', postedMs: at('2026-12-12T16:57:18Z'), address: GROKIA, handle: 'elonmusk', kind: 'repost', text: 'six models got in a room and wrote a song about the others', symbol: 'Grokia' };
const JESSE: KeyWakePair = { itemId: 'x:jesse-agents', postedMs: at('2026-12-12T16:57:10Z'), address: GROKIA, handle: 'jessepollak', kind: 'post', text: 'man I love building with agents', symbol: 'Grokia' };
const LATE: KeyWakePair = { ...JESSE, itemId: 'x:jesse-later', postedMs: at('2026-12-12T17:00:30Z') };

test('★ $GROKIA 12 Dec: one key wake at 16:58, $11.3K → $27K, naming every key post before it and none after', () => {
  const K = { ...DEFAULT_POLICY.runnerLink.comeback, withinMs: DEFAULT_POLICY.runnerLink.comeback.keyWake.withinMs };
  const wakes = keyWakes([ELON_RT, JESSE, LATE], new Map([[GROKIA, GROKIA_MINUTES]]), K);
  assert.equal(wakes.length, 1, 'a post after the wake starts no second one: the coin was not quiet before it');
  const w = wakes[0]!;
  assert.deepEqual([w.wokeAtMs, Math.round(w.capUsd), w.buys], [at('2026-12-12T16:58:00Z'), 27_005, 82]);
  assert.deepEqual(w.posts.map((p) => p.itemId), ['x:jesse-agents', 'x:2131795542099575056'], 'oldest first; the rule never picks one');
  const f = keyWakeFacts(w);
  assert.equal(f['what'], 'key-wake');
  assert.deepEqual((f['posts'] as { by: string; minutesBefore: number }[]).map((p) => [p.by, p.minutesBefore]), [['@jessepollak', 0.8], ['@elonmusk', 0.7]]);
});

test('★ the key wake tells the owner once, never ties or pushes, and stays quiet with nobody to tell or the switch off', async () => {
  const queued: { userId: string; subject: string; kind: string }[] = [];
  const told = new Set<string>();
  const deps = (policy = DEFAULT_POLICY): ComebackDeps => ({
    busy: async () => [GROKIA],
    pairs: async () => [],
    minutes: async () => new Map([[GROKIA, GROKIA_MINUTES]]),
    recorded: async () => new Set(),
    record: async () => true,
    keyPairs: async () => [ELON_RT],
    keyPeople: ['elonmusk'],
    owner: { ownerIds: async () => ['owner-1'], queue: async (userId, a) => void queued.push({ userId, subject: a.subject, kind: a.kind }) },
    ownerWallets: ['wallet'],
    told,
    policy,
    log: quiet,
    now: () => at('2026-12-12T17:00:00Z'),
  });
  const first = await comebackPass(deps());
  assert.equal(first.keyWoke.length, 1);
  assert.deepEqual(first.woke, [], 'nothing is tied: the comeback row and its push are not written');
  assert.deepEqual(queued, [{ userId: 'owner-1', subject: `key-wake:${GROKIA}:${at('2026-12-12T16:58:00Z')}`, kind: 'outage' }]);
  assert.equal((await comebackPass(deps())).keyWoke.length, 0, 'told once');
  const off = { ...DEFAULT_POLICY, runnerLink: { ...DEFAULT_POLICY.runnerLink, comeback: { ...DEFAULT_POLICY.runnerLink.comeback, keyWake: { on: false, withinMs: 300_000 } } } };
  told.clear();
  assert.equal((await comebackPass(deps(off))).keyWoke.length, 0);
  const stale = { ...deps(), now: () => at('2026-12-12T17:30:00Z') };
  assert.equal((await comebackPass(stale)).keyWoke.length, 0, 'a wake older than pushWithinMs is not news');
});
