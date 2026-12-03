/**
 * The pot's rules: every number from the sheet checked against the policy, a rung judged only on a
 * known entry and a fresh price, each rung selling its share and the last one everything left, and
 * the claim order that keeps a buy or a sell from ever happening twice.
 */

import { test } from 'node:test';
import { strict as assert } from 'node:assert';

import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';
import type { Person } from '@insidor/contracts/ports/people.ts';

import type { Db } from './deliver.ts';
import { NO_POT, dueRungs, plainRefusal, potRoute, readPotSettings, readRungs, rungMultiple, runPotBuys, sellTokens, type PotEnv, type Rung } from './pot.ts';

const P = DEFAULT_POLICY.notify.pot;
const OWNER = { wallets: ['OwnerWallet111'], xHandles: ['hawabuilds'] };
const person = (wallets: Person['wallets'], handle: string | null = null): Person => ({ userId: 'did:privy:u1', handle, name: null, pictureUrl: null, wallets });
const me = person([{ address: 'OwnerWallet111', kind: 'embedded' }]);
const stranger = person([{ address: 'Someone222', kind: 'embedded' }]);
const good = { isOn: true, buyLamports: 25_000_000, maxCapUsd: 100_000, slippageBps: 1_000, rungs: [{ kind: 'x', at: 5, sellPct: 50 }, { kind: 'pct', at: 100, sellPct: 50 }] };

test('a rung\'s target: "x" is the multiple itself, "pct" is a gain on the entry', () => {
  assert.equal(rungMultiple({ kind: 'x', at: 2, sellPct: 50 }), 2);
  assert.equal(rungMultiple({ kind: 'pct', at: 60, sellPct: 50 }), 1.6);
});

test('★ every number is checked against the policy, and the rungs come back lowest target first', () => {
  const r = readPotSettings(good, P);
  assert.ok('settings' in r);
  assert.deepEqual(r.settings.rungs.map((x) => rungMultiple(x)), [2, 5], '+100% (2x) sorts before 5x');
  const refused = (b: unknown): string => {
    const x = readPotSettings(b, P);
    return 'refused' in x ? x.refused : '';
  };
  assert.match(refused({ ...good, buyLamports: Math.round(P.maxBuySol * 1e9) + 1 }), /At most/, 'over the hard cap');
  assert.match(refused({ ...good, buyLamports: 1 }), /at least/, 'under the smallest choice');
  assert.match(refused({ ...good, buyLamports: 0.02 }), /at least/, 'a float is not lamports');
  assert.match(refused({ ...good, slippageBps: 4_999 }), /slippage/, 'only the offered slippages');
  assert.match(refused({ ...good, maxCapUsd: -1 }), /market cap/);
  assert.ok('settings' in readPotSettings({ ...good, maxCapUsd: null }, P), 'no cap limit is allowed');
  assert.match(refused({ ...good, isOn: 'yes' }), /on/);
});

test('★ rungs: bounds, at most maxRungs, never more than 100% sold together, no two at one target', () => {
  const refused = (rungs: unknown): string => {
    const x = readRungs(rungs, P);
    return 'refused' in x ? x.refused : '';
  };
  assert.match(refused([]), /Add/);
  assert.match(refused([{ kind: 'x', at: 1.05, sellPct: 100 }]), /multiple/, 'under rungX.min');
  assert.match(refused([{ kind: 'pct', at: 1, sellPct: 100 }]), /gain/, 'under rungPct.min');
  assert.match(refused([{ kind: 'x', at: 2, sellPct: 60 }, { kind: 'x', at: 3, sellPct: 60 }]), /more than 100%/);
  assert.match(refused([{ kind: 'x', at: 2, sellPct: 50 }, { kind: 'pct', at: 100, sellPct: 50 }]), /same target/, '2x and +100% are one target');
  assert.match(refused(Array.from({ length: P.maxRungs + 1 }, (_, i) => ({ kind: 'x', at: 2 + i, sellPct: 10 }))), /At most/);
  assert.match(refused([{ kind: 'x', at: 2, sellPct: 33.3 }]), /incomplete/, 'whole percents only');
});

const RUNGS: readonly Rung[] = [{ kind: 'x', at: 2, sellPct: 50 }, { kind: 'x', at: 5, sellPct: 50 }];

test('★ a rung is due only on a known entry and a fresh price — an unknown is never a trigger', () => {
  assert.deepEqual(dueRungs(RUNGS, 10_000, 19_999, new Set()), []);
  assert.deepEqual(dueRungs(RUNGS, 10_000, 20_000, new Set()), [0]);
  assert.deepEqual(dueRungs(RUNGS, 10_000, 60_000, new Set()), [0, 1], 'a jump past both sells both');
  assert.deepEqual(dueRungs(RUNGS, 10_000, 60_000, new Set([0])), [1], 'a claimed rung is never due again');
  assert.deepEqual(dueRungs(RUNGS, null, 60_000, new Set()), [], 'no entry');
  assert.deepEqual(dueRungs(RUNGS, 10_000, null, new Set()), [], 'no fresh price: not a fall to zero, not a rise');
});

test('★ each rung sells its share of what was bought; the rung that reaches 100% sells everything left', () => {
  assert.equal(sellTokens(1_000n, 1_000n, RUNGS, 0), 500n);
  assert.equal(sellTokens(1_000n, 503n, RUNGS, 1), 503n, 'the last rung takes the dust too');
  assert.equal(sellTokens(1_000n, 300n, RUNGS, 0), 300n, 'never more than the wallet holds');
  assert.equal(sellTokens(1_000n, 1_000n, [{ kind: 'x', at: 2, sellPct: 30 }], 0), 300n, 'rungs under 100% keep the rest held');
});

test('refusals are said in words a person can act on', () => {
  assert.equal(plainRefusal('simulation', 'insufficient lamports 123'), 'Not enough SOL in the pot.');
  assert.equal(plainRefusal('not_tradable', undefined), 'This coin cannot be traded right now.');
});

/** A database stand-in: answers by the first words of each statement, and records every statement. */
function fakeDb(answer: (sql: string, params: readonly unknown[]) => unknown[]): Db & { log: { sql: string; params: readonly unknown[] }[] } {
  const log: { sql: string; params: readonly unknown[] }[] = [];
  return {
    log,
    query: async <R>(sql: string, params: readonly unknown[] = []) => {
      log.push({ sql, params });
      return answer(sql, params) as R[];
    },
  };
}

const deps = (env: PotEnv = NO_POT) => ({ policy: DEFAULT_POLICY.notify, owner: OWNER, env, now: () => 1_700_000_000_000 });

test('★ owner only while ownerOnly: config says not allowed and hides the signer; every other route is 403', async () => {
  const db = fakeDb(() => []);
  const env = { ...NO_POT, signerId: 'signer-1', policyId: 'policy-1' };
  const cfg = await potRoute(db, 'GET', ['pot', 'config'], stranger, null, deps(env));
  assert.equal(JSON.parse(cfg!.body).allowed, false);
  assert.equal(JSON.parse(cfg!.body).signerId, null);
  assert.equal((await potRoute(db, 'GET', ['pot'], stranger, null, deps(env)))!.status, 403);
  const mine = await potRoute(db, 'GET', ['pot', 'config'], me, null, deps(env));
  assert.equal(JSON.parse(mine!.body).allowed, true);
  assert.equal(JSON.parse(mine!.body).signerId, 'signer-1');
});

test('★ a pot wallet is registered only when the provider says it is the caller\'s, not their main one, and carries our signer', async () => {
  const db = fakeDb((sql) => (sql.startsWith('select wallet from people.profile') ? [{ wallet: 'OwnerWallet111' }] : []));
  const env = (signers: string[]): PotEnv => ({ ...NO_POT, signerId: 'signer-1', userWallets: async () => [{ id: 'w-pot-1', address: 'PotWa11et1111111111111111111111111111111', signers }] });
  const put = (address: string, e: PotEnv) => potRoute(db, 'PUT', ['pot', 'wallet'], me, { address }, deps(e));
  assert.equal((await put('Stranger1111111111111111111111111111111', env(['signer-1'])))!.status, 403, 'not in the provider\'s list');
  assert.equal((await put('PotWa11et1111111111111111111111111111111', env([])))!.status, 409, 'our signer is not on it');
  assert.equal((await put('PotWa11et1111111111111111111111111111111', env(['signer-1'])))!.status, 200);
  const insert = db.log.find((l) => l.sql.includes('insert into people.pot '));
  assert.equal(insert?.params[2], 'w-pot-1', 'the provider\'s id, never the request\'s');
  assert.equal(insert?.params[3], false, 'a new pot starts off');
});

test('★ a claim is moved to sent BEFORE the trade service is asked, and one that loses that update buys nothing', async () => {
  const order: string[] = [];
  let winUpdate = true;
  const claim = { userId: 'u1', mint: 'Mint1111111111111111111111111111111111111', wallet: 'PotW', walletRef: 'w1', isOn: true, buyLamports: '25000000', maxCapUsd: null, slippageBps: 1_000, entryCapUsd: '20000', claimedMs: 1_700_000_000_000, today: 0 };
  const db = fakeDb((sql) => {
    if (sql.trimStart().startsWith('select b.user_id')) return [claim];
    if (sql.includes("set outcome = 'sent', lamports_in")) {
      order.push('sent');
      return winUpdate ? [{}] : [];
    }
    if (sql.startsWith('update people.pot_buy set outcome = $3')) order.push('settled');
    return [];
  });
  const fetch = (async () => {
    order.push('trade');
    return new Response(JSON.stringify({ signature: 'sig', landed: true, tokens: '123' }), { status: 200 });
  }) as typeof globalThis.fetch;
  const env: PotEnv = { ...NO_POT, tradeUrl: 'http://trade', secret: 'x'.repeat(32), fetch };
  await runPotBuys(db, { ...P, mode: 'live' }, env, 1_700_000_001_000);
  assert.deepEqual(order, ['sent', 'trade', 'settled']);
  order.length = 0;
  winUpdate = false;
  await runPotBuys(db, { ...P, mode: 'live' }, env, 1_700_000_001_000);
  assert.deepEqual(order, ['sent'], 'another pass won it: no trade');
});

test('★ a claim over the person\'s cap, past its moment, or past the daily limit is skipped with its reason, and never traded', async () => {
  const base = { userId: 'u1', mint: 'M', wallet: 'PotW', walletRef: 'w1', isOn: true, buyLamports: '25000000', maxCapUsd: '50000', slippageBps: 1_000, entryCapUsd: '20000', claimedMs: 1_700_000_000_000, today: 0 };
  for (const [row, why] of [[{ ...base, entryCapUsd: '60000' }, /market cap limit/], [{ ...base, claimedMs: 1_600_000_000_000 }, /Too late/], [{ ...base, today: P.perDay }, /Daily limit/], [{ ...base, isOn: false }, /switched off/]] as const) {
    const db = fakeDb((sql) => (sql.trimStart().startsWith('select b.user_id') ? [row] : []));
    let traded = false;
    await runPotBuys(db, { ...P, mode: 'live' }, { ...NO_POT, tradeUrl: 'http://t', secret: 'x'.repeat(32), fetch: (async () => { traded = true; return new Response('{}'); }) as typeof globalThis.fetch }, 1_700_000_001_000);
    const settle = db.log.find((l) => l.sql.startsWith('update people.pot_buy set outcome = $3'));
    assert.equal(settle?.params[2], 'skipped');
    assert.match(String(settle?.params[3]), why);
    assert.equal(traded, false);
  }
});

test('★ an account on the pot\'s own list may have a pot; that does not make it the owner of anything else', async () => {
  const db = fakeDb(() => []);
  /* The list is written here, not read from the policy: who is on it is the owner's to change (emptied in
     policy.v290), and this test is about what being on it does. */
  const second = person([{ address: 'SecondAccount333', kind: 'embedded' }], null);
  const listed = { ...deps({ ...NO_POT, signerId: 's', policyId: 'p' }), policy: { ...DEFAULT_POLICY.notify, pot: { ...P, alsoWallets: ['SecondAccount333'] } } };
  const cfg = await potRoute(db, 'GET', ['pot', 'config'], second, null, listed);
  assert.equal(JSON.parse(cfg!.body).allowed, true);
  assert.equal(JSON.parse((await potRoute(db, 'GET', ['pot', 'config'], second, null, deps()))!.body).allowed, false, 'off the list: nothing of the pot is drawn');
  assert.equal((await potRoute(db, 'GET', ['pot', 'config'], stranger, null, deps()))!.body.includes('"allowed":false'), true);
  const { isOwner } = await import('./auto-buy.ts');
  assert.equal(isOwner(second, OWNER), false, 'still not Policy.owner: alarms and owner tools are unchanged');
});
