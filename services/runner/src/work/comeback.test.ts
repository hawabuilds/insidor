import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';
import type { ComebackCandle, ComebackPair, ComebackRecord } from '@insidor/store';

import type { Logger } from '../log.ts';
import { comebackPass, type ComebackDeps } from './comeback.ts';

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
  const pairs: ComebackPair[] = [{ itemId: DEC_5, postedMs: at('2026-12-05T15:30:25Z'), address: LAURA, earlierItemId: NOV_6 }];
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
  assert.deepEqual(await comebackPass(quietCoins), { busy: 0, pairs: 0, woke: [] });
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
