/**
 * The briefing's scam check (scam-check.ts): hard flags, the score's reasons, and that a source we could
 * not read is said and never passes. Pure verdicts plus the kept checker against fakes; no chain.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { SILENT } from './log.ts';
import { SCAM_AT, createScamCheck, verdictOf, type MintRules } from './scam-check.ts';

const AT = 1_800_000_000_000;
const CLEAN_MINT: MintRules = { complete: true, issuanceRevoked: true, freezeRevoked: true, hasTransferFee: false, hasTransferHook: false };

function holders(over: { top10?: number; bundle?: number | null; dev?: number; snipers?: number; total?: number; real?: number; curve?: boolean } = {}) {
  return {
    kind: 'read',
    top: [{ wallet: 'p', kind: over.curve === true ? 'curve' : 'pool' }],
    top10: { v: over.top10 ?? 0.15 },
    bundle: over.bundle === null ? { v: null, why: 'not_recorded' } : { v: { wallets: 3, holds: { v: over.bundle ?? 0 } } },
    snipers: { v: { wallets: 0, holds: { v: over.snipers ?? 0 } } },
    dev: { v: over.dev ?? 0 },
    volume1h: { v: { total: over.total ?? 100_000, real: over.real ?? 90_000 } },
  };
}

test('a clean coin: not a scam, score 0, and what was not checked is said', () => {
  const v = verdictOf(CLEAN_MINT, holders({ curve: true }), {}, AT);
  assert.equal(v.scam, false);
  assert.equal(v.scamScore, 0);
  assert.deepEqual(v.scamReasons, []);
  assert.ok(v.scamNotChecked.some((r) => r.startsWith('dev_history')));
  assert.ok(!v.scamNotChecked.some((r) => r.startsWith('liquidity_lock')), 'a coin on its curve has nothing to unlock');
  assert.equal(v.scamCheckedAt, new Date(AT).toISOString());
});

test('each honeypot mechanism is a hard flag: score 100 whatever the holders', () => {
  for (const [mint, reason] of [
    [{ ...CLEAN_MINT, issuanceRevoked: false }, 'mint authority live'],
    [{ ...CLEAN_MINT, freezeRevoked: false }, 'freeze authority live'],
    [{ ...CLEAN_MINT, hasTransferFee: true }, 'transfer fee (sell tax)'],
    [{ ...CLEAN_MINT, hasTransferHook: true }, 'transfer hook'],
  ] as const) {
    const v = verdictOf(mint, holders(), {}, AT);
    assert.equal(v.scam, true, reason);
    assert.equal(v.scamScore, 100);
    assert.ok(v.scamReasons.includes(reason));
  }
  assert.equal(verdictOf(null, null, { listed: true }, AT).scam, true);
});

test('soft reasons add up; the bar is SCAM_AT', () => {
  const heavy = verdictOf(CLEAN_MINT, holders({ top10: 0.8, bundle: 0.25 }), {}, AT);
  assert.deepEqual(heavy.scamReasons, ['top 10 hold 80%', 'bundle still holds 25%']);
  assert.equal(heavy.scamScore, 60);
  assert.equal(heavy.scam, 60 >= SCAM_AT);
  const light = verdictOf(CLEAN_MINT, holders({ top10: 0.35 }), {}, AT);
  assert.equal(light.scam, false);
  assert.equal(light.scamScore, 15);
  const wash = verdictOf(CLEAN_MINT, holders({ total: 100, real: 20 }), { thinTrading: true, liquidityUsd: 1_200 }, AT);
  assert.deepEqual(wash.scamReasons, ["80% of last hour's volume is wash", 'thin trading behind its peak', 'low liquidity ($1,200)']);
  assert.equal(wash.scamScore, 55);
});

test('a missing source is listed, never read as clean; nothing read at all is scam null', () => {
  const noHolders = verdictOf(CLEAN_MINT, null, {}, AT);
  assert.ok(noHolders.scamNotChecked.includes('holders: unread'));
  const noBundle = verdictOf(CLEAN_MINT, holders({ bundle: null }), {}, AT);
  assert.ok(noBundle.scamNotChecked.includes('bundle: launch not recorded'));
  const nothing = verdictOf(null, null, {}, AT);
  assert.equal(nothing.scam, null);
  assert.equal(nothing.scamScore, null);
});

test('the checker decodes the mint account, survives a failed read, and keeps its verdict', async () => {
  let reads = 0;
  const account = { value: { data: { parsed: { info: { mintAuthority: 'Auth111', freezeAuthority: null, extensions: {} } } } } };
  const check = createScamCheck({ mintAccount: async () => (reads++, account), now: () => AT });
  const v = await check('Coin1111');
  assert.equal(v.scam, true);
  assert.ok(v.scamReasons.includes('mint authority live'));
  await check('Coin1111');
  assert.equal(reads, 1);
  const broken = createScamCheck({ mintAccount: async () => { throw new Error('rpc down'); }, now: () => AT });
  assert.equal((await broken('Coin2222')).scam, null);
  let tries = 0;
  const flaky = createScamCheck({ mintAccount: async () => { tries++; throw new Error('429'); }, now: () => AT });
  await flaky('Coin3333');
  await flaky('Coin3333');
  assert.equal(tries, 2, 'a verdict with an unread source is not kept');
  void SILENT;
});
