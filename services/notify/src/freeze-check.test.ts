/**
 * The freeze screen (freeze-check.ts, push-screens.ts `freeze_live`): a live freeze on an unverified coin is refused;
 * a verified coin, a live mint authority alone, a coin not indexed yet, a timeout and no key all send the push.
 */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';

import { createFreezeLookup, DAY_CAP, decodeFreeze, freezeFromCheck, freezeHolds, type FreezeAnswer } from './freeze-check.ts';
import { NO_FACTS, screenFacts, screenPush, useFreezeLookup } from './push-screens.ts';

const S = DEFAULT_POLICY.notify.launch.screens;
const F = S.freeze;
const NOW = 1_795_600_000_000;

/** Token Info as CoinGecko sends it, with these attributes over a filled-in coin's. */
const info = (over: Record<string, unknown>): unknown => ({
  data: {
    id: 'solana_X',
    type: 'token',
    attributes: { address: 'X', gt_score: 52.3, mint_authority: 'no', freeze_authority: 'no', gt_verified: false, is_honeypot: 'unknown', holders: { count: 1_204, distribution_percentage: { top_10: '31.2' } }, ...over },
  },
});
/** A pump.fun coin a minute old: every fact null (seen 2026-12-14). */
const YOUNG = { data: { id: 'solana_Y', type: 'token', attributes: { address: 'Y', gt_score: null, mint_authority: null, freeze_authority: null, gt_verified: false, holders: { count: null, distribution_percentage: { top_10: null } } } } };

const judge = (a: FreezeAnswer): string | null => screenPush({ ...NO_FACTS, freeze: a }, 50_000, NOW, S).refused;

test('★ freeze live and unverified: refused as freeze_live', () => {
  const a = decodeFreeze(info({ freeze_authority: 'yes', gt_verified: false }));
  assert.deepEqual(a, { kind: 'read', freezeLive: true, verified: false });
  assert.equal(freezeHolds(a), true);
  assert.equal(judge(a), 'freeze_live');
});

test('★ freeze live but verified (the tokenized stocks BULL, DELL, SNDK, USO): sent', () => {
  const a = decodeFreeze(info({ mint_authority: 'yes', freeze_authority: 'yes', gt_verified: true }));
  assert.equal(freezeHolds(a), false);
  assert.equal(judge(a), null);
});

test('★ the mint authority alone never refuses (PEPEqnuu: mint live, freeze off)', () => {
  const a = decodeFreeze(info({ mint_authority: 'yes', freeze_authority: 'no', gt_verified: false }));
  assert.equal(judge(a), null);
});

test('★ null attributes (a coin not indexed yet) are not judged; nor a missing verified flag or freeze field', () => {
  assert.deepEqual(decodeFreeze(YOUNG), { kind: 'none', why: 'not_indexed' });
  assert.equal(judge(decodeFreeze(YOUNG)), null);
  assert.equal(judge(decodeFreeze({})), null);
  assert.equal(judge(decodeFreeze(info({ freeze_authority: 'yes', gt_verified: undefined }))), null, 'no verified flag is not "unverified"');
  assert.equal(judge(decodeFreeze(info({ freeze_authority: null }))), null);
  assert.equal(screenPush(NO_FACTS, 50_000, NOW, S).refused, null, 'no answer at all');
});

test('switched off in policy: never asked, never refused', async () => {
  const a = decodeFreeze(info({ freeze_authority: 'yes' }));
  assert.equal(screenPush({ ...NO_FACTS, freeze: a }, 50_000, NOW, { ...S, freeze: { ...F, on: false } }).refused, null);
  let calls = 0;
  const lookup = createFreezeLookup({ apiKey: 'k', fetch: (async () => { calls++; return new Response('{}'); }) as typeof fetch, now: () => NOW, policy: { ...F, on: false } });
  assert.equal((await lookup(['A'])).size, 0);
  assert.equal(calls, 0);
});

test('★ no key: nothing is asked, every coin is not_configured, said once at boot', async () => {
  const logged: string[] = [];
  let calls = 0;
  const lookup = createFreezeLookup({ apiKey: null, fetch: (async () => { calls++; return new Response('{}'); }) as typeof fetch, now: () => NOW, policy: F, log: (m) => logged.push(m) });
  const got = await lookup(['A', 'B']);
  assert.deepEqual(got.get('A'), { kind: 'none', why: 'not_configured' });
  assert.equal(judge(got.get('A') as FreezeAnswer), null);
  assert.equal(calls, 0);
  assert.equal(logged.length, 1);
});

test('★ a timeout sends the push: the read is cut at timeoutMs, and the coin is not judged', async () => {
  const hang = ((_: unknown, init?: RequestInit) => new Promise<Response>((_r, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
  })) as typeof fetch;
  const lookup = createFreezeLookup({ apiKey: 'k', fetch: hang, now: () => NOW, policy: { ...F, timeoutMs: 30 } });
  const t0 = performance.now();
  const got = await lookup(['A']);
  assert.ok(performance.now() - t0 < 1_000);
  assert.deepEqual(got.get('A'), { kind: 'none', why: 'timeout' });
  assert.equal(judge(got.get('A') as FreezeAnswer), null);
});

test('the key goes in the pro header, answers are kept per coin, and the minute budget leaves the rest unjudged', async () => {
  const asked: string[] = [];
  let header: string | null = null;
  const f = (async (url: string, init?: RequestInit) => {
    asked.push(url);
    header = new Headers(init?.headers).get('x-cg-pro-api-key');
    return new Response(JSON.stringify(info({ freeze_authority: 'yes' })), { status: 200 });
  }) as typeof fetch;
  let now = NOW;
  const lookup = createFreezeLookup({ apiKey: 'secret', fetch: f, now: () => now, policy: { ...F, perMinute: 2 } });
  const first = await lookup(['A', 'B', 'C']);
  assert.equal(header, 'secret');
  assert.ok(asked[0]?.endsWith('/onchain/networks/solana/tokens/A/info'));
  assert.equal(first.get('A')?.kind, 'read');
  assert.deepEqual(first.get('C'), { kind: 'none', why: 'busy' });
  await lookup(['A', 'B']);
  assert.equal(asked.length, 2, 'kept: asked once');
  now += F.keepMs;
  await lookup(['A']);
  assert.equal(asked.length, 3, 'past keepMs it is asked again');
});

test('a refused or failed read is not judged', async () => {
  const lookup = createFreezeLookup({ apiKey: 'k', fetch: (async () => new Response('', { status: 500 })) as typeof fetch, now: () => NOW, policy: F });
  assert.deepEqual((await lookup(['A'])).get('A'), { kind: 'none', why: 'unavailable' });
  const thrown = createFreezeLookup({ apiKey: 'k', fetch: (async () => { throw new Error('ECONNRESET'); }) as typeof fetch, now: () => NOW, policy: F });
  assert.deepEqual((await thrown(['A'])).get('A'), { kind: 'none', why: 'unavailable' });
});

test('★ screenFacts carries the lookup\'s answer to every caller, and a lookup that throws judges nothing', async () => {
  const db = { query: async () => [] as never };
  try {
    useFreezeLookup(async (mints) => new Map(mints.map((m) => [m, decodeFreeze(info({ freeze_authority: m === 'BAD' ? 'yes' : 'no' }))] as const)));
    const f = await screenFacts(db, ['BAD', 'OK'], NOW, S);
    assert.equal(screenPush(f.get('BAD') ?? NO_FACTS, 50_000, NOW, S).refused, 'freeze_live');
    assert.equal(screenPush(f.get('OK') ?? NO_FACTS, 50_000, NOW, S).refused, null);
    const logged: string[] = [];
    useFreezeLookup(async () => { throw new Error('boom'); });
    const g = await screenFacts(db, ['BAD'], NOW, S, (m) => logged.push(m));
    assert.equal(screenPush(g.get('BAD') ?? NO_FACTS, 50_000, NOW, S).refused, null);
    assert.equal(logged.length, 1);
  } finally {
    useFreezeLookup(null);
  }
});

test('pnpm risk reads the coin page check through the same rule: held only on freeze live AND verified false', () => {
  const held = (freezeAuthority: 'yes' | 'no' | null, verified: boolean | null) => freezeHolds(freezeFromCheck({ freezeAuthority, verified }));
  assert.equal(held('yes', false), true);
  assert.equal(held('yes', null), false, 'a verified CoinGecko left out is not judged');
  assert.equal(held('yes', true), false);
  assert.equal(held('no', false), false);
  assert.equal(held(null, false), false);
});

test('★ at most DAY_CAP calls a UTC day; past it a coin is busy (its push goes out), and the next day asks again', async () => {
  let asked = 0;
  const f = (async () => {
    asked++;
    return new Response(JSON.stringify(info({ freeze_authority: 'no' })), { status: 200 });
  }) as typeof fetch;
  let now = Math.floor(NOW / 86_400_000) * 86_400_000;
  const lookup = createFreezeLookup({ apiKey: 'k', fetch: f, now: () => now, policy: { ...F, perMinute: 1_000_000 } });
  await lookup(Array.from({ length: DAY_CAP + 5 }, (_, i) => `M${i}`));
  assert.equal(asked, DAY_CAP);
  assert.deepEqual((await lookup(['late'])).get('late'), { kind: 'none', why: 'busy' });
  now += 86_400_000;
  assert.equal((await lookup(['late'])).get('late')?.kind, 'read');
});
