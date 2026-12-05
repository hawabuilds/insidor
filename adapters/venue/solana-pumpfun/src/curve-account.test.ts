/**
 * The curve account, decoded from bytes laid out as the chain holds them (a live curve's values,
 * recorded 2026-10-12): believed only when the launchpad's program owns it and it carries the
 * curve marker; progress measured as tokens sold; and where its price stands against where it opened,
 * on $mog's curve as the chain held it on 2026-11-22 and $PUMP's on 2026-11-23.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { INITIAL_REAL_TOKEN_UNITS, PROGRAM_ID, curveProgressOf, curveStandingOf, curveStandingOfWhole, readCurveAccount } from './curve-account.ts';

function account(fields: { vToken: bigint; vSol: bigint; rToken: bigint; rSol: bigint; complete: boolean }): Uint8Array {
  const b = new Uint8Array(166);
  b.set([0x17, 0xb7, 0xf8, 0x37, 0x60, 0xd8, 0xac, 0x60], 0);
  const v = new DataView(b.buffer);
  [fields.vToken, fields.vSol, fields.rToken, fields.rSol, 1_000_000_000_000_000n].forEach((n, i) => v.setBigUint64(8 + i * 8, n, true));
  b[48] = fields.complete ? 1 : 0;
  return b;
}

const LIVE = { vToken: 899_902_613_359_807n, vSol: 35_770_544_630n, rToken: 620_002_613_359_807n, rSol: 5_770_544_630n, complete: false };

test('★ a live curve: its reserves, and progress as tokens sold out of 793.1M', () => {
  const curve = readCurveAccount(account(LIVE), PROGRAM_ID);
  assert.equal(curve?.realSolLamports, 5_770_544_630n);
  assert.equal(curve?.virtualTokenUnits !== undefined && curve.virtualTokenUnits - curve.realTokenUnits, 279_900_000_000_000n, 'the account checks itself: 1,073M virtual less 793.1M for sale');
  assert.equal(Math.round((curve === null ? 0 : curveProgressOf(curve)) * 1000) / 10, 21.8);
  assert.equal(curveProgressOf({ ...curve!, complete: true }), 1);
  assert.equal(curveProgressOf({ ...curve!, realTokenUnits: INITIAL_REAL_TOKEN_UNITS }), 0);
});

/* $mog 4rtPE… as read on 22 Nov 2026, 22:20 UTC: 809 SOL of virtual reserve, 0.0115 SOL of real money, 8.8M tokens sold. */
const MOG = { vToken: 1_064_158_589_809_751n, vSol: 809_425_398_348n, rToken: 784_258_589_809_751n, rSol: 11_509_339n, complete: false };

/* $PUMP HVW8R… as read on 23 Nov 2026: a sixth of its tokens for sale gone, and one lamport of real SOL in the curve. */
const PUMP = { vToken: 934_347_296_428_390n, vSol: 556_038_463_307n, rToken: 654_447_296_428_390n, rSol: 1n, complete: false };

test('★ where a curve opened and how far real money moved it: the usual curve opens at 1; $mog opened at 27 times that with 81 cents paid in', () => {
  const round = (n: number | undefined, places = 1000) => Math.round((n ?? NaN) * places) / places;
  /* The usual curve a fifth sold: opened at the usual price, and the 5.77 SOL paid in has its price up 42%. */
  const live = curveStandingOf(readCurveAccount(account(LIVE), PROGRAM_ID)!);
  assert.equal(round(live?.openedAt), 1);
  assert.equal(round(live?.risen), 1.422);
  /* Untouched, it has risen nothing: exactly 1, never a rounding of it. */
  assert.deepEqual(curveStandingOf(readCurveAccount(account({ vToken: 1_073_000_000_000_000n, vSol: 30_000_000_000n, rToken: INITIAL_REAL_TOKEN_UNITS, rSol: 0n, complete: false }), PROGRAM_ID)!), { openedAt: 1, risen: 1 });
  const mog = curveStandingOf(readCurveAccount(account(MOG), PROGRAM_ID)!);
  assert.equal(round(mog?.openedAt), 26.759);
  assert.equal(round(mog?.risen, 100_000), 1.00003, '0.0115 SOL against 803: three thousandths of a percent');
});

test('★ the rise is what real money made, not the tokens sold: $PUMP, a sixth of its tokens gone with nothing paid in, has risen nothing', () => {
  const pump = curveStandingOf(readCurveAccount(account(PUMP), PROGRAM_ID)!);
  assert.equal(Math.round((pump?.openedAt ?? 0) * 10) / 10, 16.1);
  assert.equal(Math.round((pump?.risen ?? 0) * 1_000_000) / 1_000_000, 1, 'by tokens sold it would read 32% up');
});

test('a curve that cannot say where it stands answers null: complete, emptied, or holding more tokens than a curve starts with', () => {
  const curve = readCurveAccount(account(LIVE), PROGRAM_ID)!;
  assert.equal(curveStandingOf({ ...curve, complete: true }), null);
  assert.equal(curveStandingOf({ ...curve, virtualTokenUnits: 0n }), null);
  assert.equal(curveStandingOf({ ...curve, virtualSolLamports: 0n }), null);
  assert.equal(curveStandingOf({ ...curve, realTokenUnits: INITIAL_REAL_TOKEN_UNITS + 1n }), null);
});

test('★ an account the launchpad does not own, or without the curve marker, is not a curve', () => {
  assert.equal(readCurveAccount(account(LIVE), 'SomeOtherProgram1111111111111111111111111111'), null);
  const wrong = account(LIVE);
  wrong[0] = 0;
  assert.equal(readCurveAccount(wrong, PROGRAM_ID), null);
  assert.equal(readCurveAccount(new Uint8Array(20), PROGRAM_ID), null);
});

test('the account is asked for by address and decoded; an address with nothing there is null', async () => {
  const { chainClient } = await import('./client.ts');
  const replies = [
    { jsonrpc: '2.0', id: 1, result: { value: { owner: PROGRAM_ID, data: [Buffer.from(account(LIVE)).toString('base64'), 'base64'] } } },
    { jsonrpc: '2.0', id: 1, result: { value: null } },
  ];
  const fetch = (async () => new Response(JSON.stringify(replies.shift()), { status: 200 })) as unknown as typeof globalThis.fetch;
  const chain = chainClient({ launchpadBaseUrl: '', rpcUrl: 'https://rpc.invalid', fetch });
  assert.equal((await chain.curveAccount('Curve1'))?.realTokenUnits, LIVE.rToken);
  assert.equal(await chain.curveAccount('Nothing1'), null);
});

test('★ the relay\'s whole-unit reserves give the same standing as the account: $mog and a usual curve', () => {
  for (const c of [MOG, LIVE]) {
    const raw = curveStandingOf({ virtualTokenUnits: c.vToken, virtualSolLamports: c.vSol, realTokenUnits: c.rToken, realSolLamports: c.rSol, totalSupplyUnits: 0n, complete: false });
    const whole = curveStandingOfWhole({ virtualTokens: Number(c.vToken) / 1e6, virtualSol: Number(c.vSol) / 1e9, realTokens: Number(c.rToken) / 1e6, realSol: Number(c.rSol) / 1e9 });
    assert.ok(raw !== null && whole !== null);
    assert.ok(Math.abs(raw.openedAt - whole.openedAt) < 1e-9 * raw.openedAt);
    assert.ok(Math.abs(raw.risen - whole.risen) < 1e-6 * raw.risen);
  }
  assert.equal(curveStandingOfWhole({ virtualTokens: Number.NaN, virtualSol: 30, realTokens: 1, realSol: 1 }), null);
});
