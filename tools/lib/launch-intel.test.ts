/**
 * The launch-intelligence arithmetic (launch-intel.ts) on made-up launches: early wallets, smart wallets
 * with bots left out, teams by creator, funder and shared early wallets, the rug and peak tables, and the
 * copy-tests of the early-pick line, the rug hold and the pick rule.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import type { LaunchRecord } from '../../adapters/storage/supabase/src/launch-archive.ts';
import {
  BOT_MAX_LAUNCHES, buildTeams, copyTestEarlyLine, copyTestPicks, copyTestRugHold, earlyWallets, MIN_GROUP, peakBucket, ran, rate, rugTable, sameAmountShare, smartHoldout, smartWallets, tallyWallets, teamHistory,
  TEAM_CREW_MIN_SHARED, TEAM_FUNDER_MAX_CREATORS, WINNER_MIN_BUYS, type PushCase, type TeamLaunch,
} from './launch-intel.ts';
import type { OutcomeRecord } from '../../adapters/storage/supabase/src/launch-archive.ts';

const launch = (over: Partial<LaunchRecord>): LaunchRecord => ({
  address: 'A', launchedAt: 0, pool: 'pump', creator: 'dev', buyers: 0, buys: 0, devBuyUsd: null, devBuySol: null, blockShare: null,
  firstBuyers: null, devSold: null, name: null, symbol: null, metadataUri: null, minuteBuys: null, ...over,
});

test('early wallets: first ten seconds, the creator left out, each once; the first-second list when no minute buys', () => {
  assert.deepEqual(earlyWallets(launch({ minuteBuys: [{ w: 'dev', sol: 1, ms: 0 }, { w: 'a', sol: 1, ms: 200 }, { w: 'a', sol: 1, ms: 900 }, { w: 'b', sol: 1, ms: 9_000 }, { w: 'late', sol: 1, ms: 30_000 }] })), ['a', 'b']);
  assert.deepEqual(earlyWallets(launch({ firstBuyers: ['x', 'y'] })), ['x', 'y']);
});

test('smart wallets: early to 2+ winners at 3x the base rate; a wallet in every launch is a bot, never smart', () => {
  const ls: { early: string[]; won: boolean }[] = [];
  for (let i = 0; i < 100; i += 1) ls.push({ early: ['bot', ...(i < 3 ? ['ace'] : []), ...(i % 5 === 0 ? ['meh'] : [])], won: i < 3 || i === 50 });
  const s = smartWallets(tallyWallets(ls));
  assert.deepEqual(s.map((x) => x.wallet), ['ace']);
  assert.ok(100 > BOT_MAX_LAUNCHES);
});

test('teams: the same creator, a funder of few creators, or three shared crew wallets join launches; snipers and exchanges never link', () => {
  const crew = (...ws: string[]) => ws.map((w, i) => ({ w, sol: 0.5, ms: 100 + i }));
  const t = (address: string, over: Partial<TeamLaunch>): TeamLaunch => ({ address, creator: null, funder: null, bundle: [], blockShare: null, devBuySol: null, symbol: null, won: null, rug: null, launchedAt: Number(address), devSellMs: null, bundleSellMs: null, ...over });
  const ls: TeamLaunch[] = [
    t('1', { creator: 'c1', rug: true }),
    t('2', { creator: 'c1', rug: true }),
    t('3', { funder: 'f1', creator: 'c2' }),
    t('4', { funder: 'f1', creator: 'c3', won: true }),
    t('5', { bundle: crew('w1', 'w2', 'w3', 'bot'), symbol: 'GTA6' }),
    t('6', { bundle: crew('w3', 'w2', 'w1'), symbol: 'GTA6' }),
    /* two shared wallets are not a crew */
    t('7', { bundle: crew('x1', 'x2') }),
    t('8', { bundle: crew('x1', 'x2') }),
    /* the bot is in every block: never a link */
    t('9', { bundle: crew('bot', 'y1') }),
    t('10', { bundle: crew('bot', 'y2') }),
  ];
  /* an exchange funding more creators than TEAM_FUNDER_MAX_CREATORS links nobody */
  for (let i = 0; i <= TEAM_FUNDER_MAX_CREATORS; i += 1) ls.push(t(String(100 + i), { funder: 'exchange', creator: `e${i}` }));
  const teams = buildTeams(ls, new Set(['bot']));
  const byKey = new Map(teams.map((x) => [x.launches.slice().sort().join(','), x]));
  assert.deepEqual([...byKey.keys()].sort(), ['1,2', '3,4', '5,6']);
  assert.equal(byKey.get('1,2')?.rugs, 2);
  assert.deepEqual(byKey.get('3,4')?.via, ['funder']);
  assert.equal(byKey.get('3,4')?.wins, 1);
  assert.equal(byKey.get('3,4')?.creators, 2);
  const crewTeam = byKey.get('5,6')!;
  assert.deepEqual(crewTeam.via, ['crew']);
  assert.deepEqual(crewTeam.profile.names, ['GTA6']);
  assert.equal(crewTeam.profile.sameAmountShare, 1);
  assert.deepEqual([...crewTeam.profile.crew].sort(), ['w1', 'w2', 'w3']);
  assert.ok(TEAM_CREW_MIN_SHARED === 3);
});

test('a team\'s history at each launch is only what came before it', () => {
  const t = (address: string, rug: boolean): TeamLaunch => ({ address, creator: 'c', funder: null, bundle: [], blockShare: null, devBuySol: null, symbol: null, won: null, rug, launchedAt: Number(address), devSellMs: null, bundleSellMs: null });
  const ls = [t('1', true), t('2', true), t('3', false)];
  const h = teamHistory(buildTeams(ls, new Set()), new Map(ls.map((l) => [l.address, l])));
  assert.deepEqual(h.get('1'), { rugKnown: 0, rugs: 0, winKnown: 0, wins: 0 });
  assert.deepEqual(h.get('3'), { rugKnown: 2, rugs: 2, winKnown: 0, wins: 0 });
});

test('same-amount share: a script buys one amount', () => {
  assert.equal(sameAmountShare([0.5, 0.5, 0.5, 1.2]), 0.75);
  assert.equal(sameAmountShare([0.5]), null);
});

test('a rate under the minimum group says too few, never a percentage', () => {
  assert.equal(rate(1, MIN_GROUP - 1).pct, null);
  assert.equal(rate(15, 60).pct, 25);
  const t = rugTable(Array.from({ length: 40 }, (_, i) => ({ f: { devSoldEarly: i < 20, blockShare: null, devBuySol: null, buyers: 0, smart: 0, teamRugShare: null }, rug: i < 15 })));
  assert.equal(t['all launches']?.pct, 37.5);
  assert.equal(t['dev sold in first minute']?.pct, null);
});

test('peak buckets by hours after launch', () => {
  const H = 3_600_000;
  assert.equal(peakBucket(0, 30 * 60_000), 'under 1 hour');
  assert.equal(peakBucket(0, 5 * H), '1-12 hours');
  assert.equal(peakBucket(0, 20 * H), '12-24 hours');
  assert.equal(peakBucket(0, 50 * H), '1-3 days');
  assert.equal(peakBucket(0, 100 * H), '3-7 days');
});

test('copy-tests: a higher early line drops pushes that never crossed it and keeps, later, those that did', () => {
  const c = (capAtPush: number, peak1h: number, ranAfter: boolean, early = true, rugRisk = false): PushCase => ({ address: 'x', capAtPush, early, peak1h, ranAfter, rugRisk });
  const r = copyTestEarlyLine([c(12_200, 12_500, false), c(12_100, 40_000, true), c(20_000, 90_000, true), c(12_300, 12_900, true)], 13_000);
  assert.equal(r.dropped, 2);
  assert.equal(r.droppedGood, 1);
  assert.equal(r.delayed, 1);
  const h = copyTestRugHold([c(20_000, 1, false, false, true), c(20_000, 1, true, false, false)]);
  assert.equal(h.held, 1);
  assert.equal(h.heldGood, 0);
});

test('pick copy-test: against the biggest coin an hour in, as picked and with the rug and smart-wallet rule', () => {
  const r = copyTestPicks([
    { picked: 'rug', candidates: [{ address: 'rug', peak1h: 10, rugRisk: true, smart: 0 }, { address: 'good', peak1h: 90, rugRisk: false, smart: 1 }] },
    { picked: 'a', candidates: [{ address: 'a', peak1h: 50, rugRisk: false, smart: 0 }, { address: 'b', peak1h: 20, rugRisk: false, smart: 0 }] },
    { picked: 'a', candidates: [{ address: 'a', peak1h: null, rugRisk: false, smart: 0 }] },
  ]);
  assert.equal(r.asPicked.n, 2);
  assert.equal(r.asPicked.hits, 1);
  assert.equal(r.withRule.hits, 2);
});

const outcome = (over: Partial<OutcomeRecord>): OutcomeRecord => ({
  address: 'A', launchedAt: 0, horizon: '24h', complete: true, peakCapUsd: null, peakAt: null, endCapUsd: null, crashAt: null, graduatedAt: null,
  devFirstSellAt: null, devSoldShare: null, bundleFirstSellAt: null, bundleSoldShare: null, trades: 0, buys: 0, top10Share: null, holders: null, ...over,
} as OutcomeRecord);

test('a run is a pump.fun peak of $100k+ on enough buys; graduating is not running; other launchpads cannot tell', () => {
  assert.equal(ran({ h24: outcome({ peakCapUsd: 300_000, buys: WINNER_MIN_BUYS }) }, 'pump'), true);
  /* a price a handful of trades made */
  assert.equal(ran({ h24: outcome({ peakCapUsd: 300_000, buys: 12 }) }, 'pump'), false);
  /* graduated within a minute, never at $100k */
  assert.equal(ran({ h24: outcome({ peakCapUsd: 70_000, buys: 900, graduatedAt: 30_000 }) }, 'pump'), false);
  /* the 17–18 Nov Meteora "peaks" */
  assert.equal(ran({ h24: outcome({ peakCapUsd: 21_800_000, buys: 2_396 }) }, 'meteora-launchpad'), null);
  assert.equal(ran({ h24: outcome({ peakCapUsd: 21_800_000, buys: 2_396 }) }, null), null);
  /* not fully watched and no run seen: unknown, never a no */
  assert.equal(ran({ h24: outcome({ complete: false, peakCapUsd: 5_000, buys: 3 }) }, 'pump'), null);
  assert.equal(ran({}, 'pump'), null);
});

test('cannot-tell launches teach the smart list nothing; the hold-out scores the list on launches it never saw', () => {
  const t = tallyWallets([{ early: ['a'], won: true }, { early: ['a'], won: null }, { early: ['b'], won: false }]);
  assert.equal(t.n, 2);
  assert.equal(t.tally.get('a')?.launches, 1);
  const test: { early: string[]; won: boolean | null }[] = [];
  for (let i = 0; i < 200; i += 1) test.push({ early: i < 40 ? ['smart'] : ['x'], won: i < 40 ? i < 8 : i % 40 === 0 });
  test.push({ early: ['smart'], won: null });
  const h = smartHoldout(test, new Set(['smart']));
  assert.equal(h.withSmart.n, 40);
  assert.equal(h.withSmart.pct, 20);
  assert.equal(h.all.n, 200);
  assert.equal(h.lift, Math.round((20 / h.all.pct!) * 10) / 10);
});
