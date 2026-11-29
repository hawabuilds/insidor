/**
 * The pot's numbers and words as the screen writes them: rungs, their checks and summary, a
 * position's multiple and profit, and the withdrawal's fee keep.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import type { PotSell, Rung } from '../../shared/pot.ts';
import { readConfig, readPotRead } from '../../shared/pot.ts';
import {
  amountProblem, closed, depositWrapLamports, FEE_RESERVE_LAMPORTS, flipRung, lamportsBack, lamportsOf, levelOf, multipleOf, multipleText, nextRung, orderedRungs,
  isOpen, madeLine, profitLamports, resultOf, rungLabel, statusWords, rungProblem, rungsSummary, rungValue, sellWords, signedSol, withdrawAllLamports,
} from './pot-format.ts';

const C = { maxRungs: 3, rungX: { min: 1.2, max: 100 }, rungPct: { min: 10, max: 5000 } };
const x = (at: number, sellPct: number): Rung => ({ kind: 'x', at, sellPct });
const pct = (at: number, sellPct: number): Rung => ({ kind: 'pct', at, sellPct });

test('a percent rung is a gain: +60% is 1.6x, and both are written as the person set them', () => {
  assert.equal(levelOf(pct(60, 10)), 1.6);
  assert.equal(levelOf(x(2, 10)), 2);
  assert.equal(rungLabel(x(2.5, 10)), '2.5x');
  assert.equal(rungLabel(pct(60, 10)), '+60%');
  assert.deepEqual(orderedRungs([x(5, 50), pct(60, 50)]).map(rungLabel), ['+60%', '5x']);
  assert.deepEqual(flipRung(x(2, 50)), pct(100, 50));
  assert.deepEqual(flipRung(pct(60, 50)), x(1.6, 50));
});

test('★ rungs that cannot be saved say why; ones that can say nothing', () => {
  assert.equal(rungProblem([x(2, 50), x(5, 50)], C), null);
  assert.equal(rungProblem([], C), null);
  assert.match(rungProblem([x(2, 60), x(5, 50)], C) ?? '', /110%/);
  assert.match(rungProblem([x(1.1, 50)], C) ?? '', /between 1.2x and 100x/);
  assert.match(rungProblem([pct(5, 50)], C) ?? '', /between \+10% and \+5000%/);
  assert.match(rungProblem([x(2, 0)], C) ?? '', /between 1% and 100%/);
  assert.match(rungProblem([x(2, 20), pct(100, 20)], C) ?? '', /same price/, '2x and +100% are one rung');
  assert.match(rungProblem([x(2, 10), x(3, 10), x(4, 10), x(5, 10)], C) ?? '', /At most 3/);
});

test('the summary reads as a sentence, the last rung "rest" when the rungs sell everything', () => {
  assert.equal(rungsSummary([x(5, 50), x(2, 50)]), 'Sell 50% at 2x, rest at 5x');
  assert.equal(rungsSummary([x(2, 25)]), 'Sell 25% at 2x, keep 75%');
  assert.equal(rungsSummary([x(2, 100)]), 'Sell 100% at 2x');
  assert.equal(rungsSummary([pct(60, 30), x(3, 30)]), 'Sell 30% at +60%, 30% at 3x, keep 40%');
  assert.match(rungsSummary([]), /No take-profit/);
});

test('a new rung goes above the highest and sells what is left', () => {
  assert.deepEqual(nextRung([], C), x(2, 100));
  assert.deepEqual(nextRung([x(2, 50)], C), x(3, 50));
  assert.deepEqual(nextRung([x(2, 100)], C), x(3, 1), 'never 0%');
  assert.equal(rungValue('2.5x', 'x'), 2.5);
  assert.equal(rungValue('+60', 'pct'), 60);
  assert.equal(rungValue('', 'x'), null);
  assert.equal(rungValue('abc', 'x'), null);
});

test('SOL typed is whole lamports, never rounded up, and checked against the choices', () => {
  assert.equal(lamportsOf('0.05'), 50_000_000);
  assert.equal(lamportsOf('.5'), 500_000_000);
  assert.equal(lamportsOf('1'), 1_000_000_000);
  assert.equal(lamportsOf('0.0000000019'), 1);
  assert.equal(lamportsOf('abc'), null);
  assert.equal(lamportsOf(''), null);
  const c = { minLamports: 1_000_000, maxLamports: 50_000_000 };
  assert.equal(amountProblem(10_000_000, c), null);
  assert.equal(amountProblem(60_000_000, c), 'At most 0.05 SOL a buy.');
  assert.equal(amountProblem(500_000, c), 'At least 0.001 SOL a buy.');
  assert.equal(amountProblem(null, c), 'Type an amount in SOL.');
});

test('"Withdraw all" keeps 0.001 SOL for the fee, and offers nothing from a pot holding less', () => {
  assert.equal(withdrawAllLamports(51_000_000), 50_000_000);
  assert.equal(withdrawAllLamports(1_000_000), null);
  assert.equal(withdrawAllLamports(0), null);
});

const sell = (tokens: string | null, lamportsOut: number | null, outcome: PotSell['outcome'] = 'sold'): PotSell => ({ rung: 0, outcome, why: null, tokens, lamportsOut, capUsd: null, tx: null, at: 0 });

test('★ a multiple needs both caps: no fresh price is null, never 0x', () => {
  assert.equal(multipleOf({ entryCapUsd: 10_000, capUsd: 25_000 }), 2.5);
  assert.equal(multipleOf({ entryCapUsd: 10_000, capUsd: null }), null);
  assert.equal(multipleOf({ entryCapUsd: null, capUsd: 25_000 }), null);
  assert.equal(multipleText(2.5), '2.5x');
  assert.equal(multipleText(0.62), '0.62x');
  assert.equal(multipleText(14.4), '14x');
});

test('★ a profit is shown only once every coin bought is sold; before that, only the SOL back so far', () => {
  const open = { lamportsIn: 10_000_000, tokensIn: '1000', sells: [sell('500', 12_000_000)] };
  assert.equal(lamportsBack(open), 12_000_000);
  assert.equal(closed(open), false);
  assert.equal(profitLamports(open), null);
  const done = { lamportsIn: 10_000_000, tokensIn: '1000', sells: [sell('500', 12_000_000), sell('500', 20_000_000), sell('9', null, 'failed')] };
  assert.equal(closed(done), true);
  assert.equal(profitLamports(done), 22_000_000);
  assert.equal(signedSol(22_000_000), '+0.022 SOL');
  assert.equal(signedSol(-4_000_000), '-0.004 SOL');
  assert.equal(lamportsBack({ sells: [] }), null, 'nothing sold is no SOL back, not 0');
  assert.equal(lamportsBack({ sells: [sell('5', null)] }), null, 'a landed sell that did not say how much');
  assert.equal(closed({ tokensIn: null, sells: [] }), null);
});

test('each rung on a position says where it is, in words', () => {
  assert.equal(sellWords(x(2, 50), null).text, '50% at 2x, waiting');
  assert.deepEqual(sellWords(x(2, 50), sell('5', 12_000_000)), { text: 'Sold 50% at 2x for 0.012 SOL', tone: 'done' });
  assert.equal(sellWords(x(5, 50), { ...sell(null, null, 'failed'), why: 'No route for this coin' }).text, '50% at 5x failed: No route for this coin');
  assert.equal(sellWords(x(5, 50), sell(null, null, 'sent')).tone, 'wait');
});

test('the server\'s replies are read strictly: an unreadable number stays missing, never 0', () => {
  const c = readConfig({ allowed: true, mode: 'live', signerId: 's', limitsId: 'l', choices: { amountsLamports: [1, 'x'], rungX: { min: 1.2, max: 50 } }, perDay: 20 });
  assert.equal(c.allowed, true);
  assert.equal(c.mode, 'live');
  assert.deepEqual(c.choices.amountsLamports, [1]);
  assert.deepEqual(c.choices.rungX, { min: 1.2, max: 50 });
  assert.equal(readConfig({}).allowed, false);
  assert.equal(readConfig({ mode: 'other' }).mode, 'dry', 'anything but live is test mode');
  assert.equal(readConfig({ signerId: '' }).signerId, null);
  const r = readPotRead({
    pot: { address: 'P', isOn: true, buyLamports: 5, maxCapUsd: null, slippageBps: 500, rungs: [{ kind: 'x', at: 2, sellPct: 50 }, { kind: 'q', at: 1, sellPct: 1 }] },
    positions: [{ mint: 'M', outcome: 'held', capUsd: null, entryCapUsd: 9, boughtAt: 1, sells: [] }, { mint: 'N', outcome: 'weird' }],
    today: { buys: 2 },
  });
  assert.equal(r.pot?.rungs.length, 1);
  assert.equal(r.positions.length, 1);
  assert.equal(r.positions[0]?.capUsd, null);
  assert.equal(r.positions[0]?.lamportsIn, null);
  assert.equal(r.todayBuys, 2);
  assert.equal(readPotRead({ pot: null }).pot, null);
});

test('★ a buy shows what it made: SOL back plus what is still held at its price now, never the coin\'s fall after it was sold', () => {
  const rungs = [{ sellPct: 50 }, { sellPct: 50 }];
  const sell = (rung: number, lamportsOut: number) => ({ rung, outcome: 'sold' as const, why: null, tokens: null, lamportsOut, capUsd: null, tx: null, at: 0 });
  const base = { lamportsIn: 200_000_000, entryCapUsd: 45_000, capUsd: 1_800 };
  assert.equal(resultOf({ ...base, sells: [sell(0, 237_600_000), sell(1, 420_300_000)] }, rungs)!.toFixed(2), '3.29', 'sold out: the coin since fell to 0.04x, the buy made 3.29x');
  assert.equal(resultOf({ ...base, capUsd: 90_000, sells: [sell(0, 150_000_000)] }, rungs), 0.75 + 0.5 * 2, 'half sold, half held at 2x');
  assert.equal(resultOf({ ...base, capUsd: null, sells: [sell(0, 150_000_000)] }, rungs), null, 'a part held with no recent price: unknown, not a number');
  assert.equal(resultOf({ ...base, capUsd: 22_500, sells: [] }, rungs), 0.5, 'nothing sold: the coin\'s own multiple');
});

test('a coin row says what was sold, or the next target it waits for; open is bought and not sold out', () => {
  const rungs = [x(1.5, 50), x(3, 50)];
  const sold = (rung: number) => ({ rung, outcome: 'sold' as const, why: null, tokens: null, lamportsOut: 100, capUsd: null, tx: null, at: 5 });
  const held = { outcome: 'held' as const, why: null };
  assert.equal(statusWords({ ...held, sells: [] }, rungs), 'Waiting for 1.5x');
  assert.equal(statusWords({ ...held, sells: [sold(0)] }, rungs), 'Sold 50% at 1.5x');
  assert.equal(statusWords({ ...held, sells: [sold(0), sold(1)] }, rungs), 'Sold at 1.5x and 3x');
  assert.equal(statusWords({ outcome: 'skipped', why: 'Over your market cap limit.', sells: [] }, rungs), 'Over your market cap limit.');
  assert.equal(isOpen({ ...held, sells: [sold(0)] }, rungs), true);
  assert.equal(isOpen({ ...held, sells: [sold(0), sold(1)] }, rungs), false);
  assert.equal(isOpen({ outcome: 'failed', sells: [] }, rungs), false);
});

test('★ the made line is the pot\'s own record: out at each buy, back at each sell, the whole result at the end', () => {
  const rungs = [x(1.5, 50), x(3, 50)];
  const pos = { mint: 'M', symbol: 'A', itemId: null, outcome: 'held' as const, why: null, lamportsIn: 200, tokensIn: '1', entryCapUsd: 10, capUsd: 10, capAt: null, tx: null, boughtAt: 1_000, sells: [{ rung: 0, outcome: 'sold' as const, why: null, tokens: null, lamportsOut: 150, capUsd: null, tx: null, at: 2_000 }] };
  const line = madeLine([pos], rungs, 3_000);
  assert.deepEqual(line.map((p) => p[1]), [0, -200, -50, 50], 'half sold for 150, half held at 1x: back 150 + 100 held - 200 in');
  assert.deepEqual(madeLine([], rungs, 3_000), []);
});

test('★ a deposit arrives wrapped but for what tops the pot\'s plain SOL up to the fee reserve', () => {
  assert.equal(depositWrapLamports(400_000_000, 0), 350_000_000, 'empty pot: 0.05 kept plain, 0.35 wrapped');
  assert.equal(depositWrapLamports(400_000_000, 401_000_000), 400_000_000, 'reserve already met: all of it wrapped');
  assert.equal(depositWrapLamports(400_000_000, 20_000_000), 370_000_000, 'tops up only the gap');
  assert.equal(depositWrapLamports(30_000_000, 0), 0, 'a deposit under the gap is all plain');
  assert.equal(depositWrapLamports(400_000_000, null), 350_000_000, 'plain SOL not read: the reserve is topped up, never starved');
  assert.equal(FEE_RESERVE_LAMPORTS, 50_000_000);
});

test('a position read without its price time (an older server) reads it as unknown, never as now', () => {
  const r = readPotRead({ pot: null, positions: [{ mint: 'M', outcome: 'held', capUsd: 9, entryCapUsd: 9, boughtAt: 1, sells: [] }] });
  assert.equal(r.positions[0]?.capAt, null);
  const t = readPotRead({ pot: null, positions: [{ mint: 'M', outcome: 'held', capUsd: 9, capAt: 1_700_000_000_000, entryCapUsd: 9, boughtAt: 1, sells: [] }] });
  assert.equal(t.positions[0]?.capAt, 1_700_000_000_000);
});

test('★ a position you closed is closed: everything sold, whatever its take-profit steps did', () => {
  const rungs: Rung[] = [{ kind: 'x', at: 1.5, sellPct: 50 }, { kind: 'x', at: 3, sellPct: 50 }];
  const close = { rung: 9, outcome: 'sold' as const, why: null, tokens: '1', lamportsOut: 47_000_000, capUsd: null, tx: 'T', at: 5 };
  const base = { outcome: 'held' as const, why: null, sells: [] as PotSell[] };
  assert.equal(isOpen(base, rungs), true);
  assert.equal(isOpen({ ...base, sells: [close] }, rungs), false);
  assert.equal(statusWords({ ...base, sells: [close] }, rungs), 'Closed by you');
  assert.equal(isOpen({ ...base, sells: [{ ...close, outcome: 'failed' }] }, rungs), true, 'a close that failed leaves it open');
  assert.equal(resultOf({ lamportsIn: 200_000_000, entryCapUsd: 10, capUsd: null, sells: [close] }, rungs), 0.235, 'closed: what came back, no price needed');
});
