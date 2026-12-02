/** The three send-time screens of a coin push (push-screens.ts), on the coins of 10-25 Nov that showed each case. */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';

import { botBuying, chainDown, dumping, newestCandleMs, fakePrice, heavyCreator, wholeCurve, NO_FACTS, screenFacts, screenPush, teamBundle, type ScreenFacts, type TradeMinute } from './push-screens.ts';

const S = DEFAULT_POLICY.notify.launch.screens;
const MIN = 60_000;
const NOW = 1_795_600_000_000;

/** `n` closed minutes ending at NOW, each with these counts. */
const minutes = (n: number, m: Omit<TradeMinute, 't'>, endMs = NOW): TradeMinute[] =>
  Array.from({ length: n }, (_, i) => ({ t: endMs - (n - i) * MIN, ...m }));

test('★ a team-bundled launch whose creator sold in the first minute is refused; one whose creator held is not', () => {
  /* $GTA 6 Coin Fn8nii (24 Nov): others bought 36% in the launch block, creator 3.5 SOL, sold at once. */
  const gta: ScreenFacts = { ...NO_FACTS, othersShare: 0.36, devBuySol: 3.5, devSold: true };
  assert.equal(teamBundle(gta, S.bundle), true);
  assert.equal(screenPush(gta, 35_000, NOW, S).refused, 'team_bundle');
  /* $HOLD (10 Nov, a real runner to $1.3M): the same shape, its creator held. */
  assert.equal(teamBundle({ ...gta, othersShare: 0.37, devBuySol: 0.99, devSold: false }, S.bundle), false);
  /* $BERNIE (11 Nov): others 42% but no creator buy: a sniped launch, not the script. */
  assert.equal(teamBundle({ ...gta, othersShare: 0.42, devBuySol: 0, devSold: true }, S.bundle), false);
  /* $LOOSY (20 Nov, a real runner): others 88%, outside the band. */
  assert.equal(teamBundle({ ...gta, othersShare: 0.88, devBuySol: 0, devSold: true }, S.bundle), false);
});

test('★ not recorded is not judged: no launch row, no sale seen', () => {
  assert.equal(teamBundle({ ...NO_FACTS, othersShare: 0.4, devBuySol: 3.5, devSold: null }, S.bundle), false);
  assert.equal(teamBundle({ ...NO_FACTS, othersShare: null, devBuySol: 3.5, devSold: true }, S.bundle), false);
  assert.deepEqual(screenPush(NO_FACTS, 50_000, NOW, S), { refused: null, capUsd: 50_000 });
});

test('★ bot buying needs the whole trading AND the last minutes: a runner\'s late bot-like stretch is not refused', () => {
  /* The script: 120 buys a minute, 0.02 SOL each, one buyer in twenty new, from the start. */
  const script = minutes(30, { buys: 120, buyers: 100, newBuyers: 5, buySol: 2.4 });
  assert.equal(botBuying(script, NOW, S.bot), true);
  /* A runner ($NIHAO, 11 Nov): its first 40 minutes are real buyers, then five minutes look like the script. */
  const runner = [...minutes(40, { buys: 300, buyers: 250, newBuyers: 200, buySol: 150 }, NOW - 5 * MIN), ...minutes(5, { buys: 200, buyers: 150, newBuyers: 20, buySol: 6 })];
  assert.equal(botBuying(runner, NOW, S.bot), false);
  /* Too few buys lately to say anything. */
  assert.equal(botBuying(minutes(5, { buys: 8, buyers: 6, newBuyers: 0, buySol: 0.1 }), NOW, S.bot), false);
  assert.equal(botBuying([], NOW, S.bot), false);
  /* A minute still filling is not read. */
  assert.equal(botBuying(minutes(10, { buys: 120, buyers: 100, newBuyers: 5, buySol: 2.4 }, NOW + 30 * MIN), NOW, S.bot), false);
});

test('★ the push says the cap of our own trades, and a card twice that is refused', () => {
  /* $Jensen 8TXkY6 (23 Nov 17:00): the card said $222K, our trades $45K; worth $1.5K ten minutes later. */
  assert.deepEqual(screenPush({ ...NO_FACTS, tradeCapUsd: 44_651 }, 222_379, NOW, S), { refused: 'stale_price', capUsd: 44_651 });
  /* $PERRO (25 Nov, a real runner): card $70.6K, trades $58K: sent, saying $58K. */
  assert.deepEqual(screenPush({ ...NO_FACTS, tradeCapUsd: 57_978 }, 70_608, NOW, S), { refused: null, capUsd: 57_978 });
  /* No card cap: our own trades' is the number. */
  assert.deepEqual(screenPush({ ...NO_FACTS, tradeCapUsd: 20_000 }, null, NOW, S), { refused: null, capUsd: 20_000 });
});

test('switched off, nothing is refused and the card cap is said', () => {
  const off = { ...S, on: false };
  assert.deepEqual(screenPush({ ...NO_FACTS, othersShare: 0.36, devBuySol: 3.5, devSold: true, tradeCapUsd: 1_000 }, 35_000, NOW, off), { refused: null, capUsd: 35_000 });
});

test('★ the reads: a failed read judges nothing, a stale candle gives no cap, tokens become a share', async () => {
  const logged: string[] = [];
  const db = {
    query: async (sql: string) => {
      if (sql.includes('push_launch_facts')) return [{ address: 'A', bundle_tokens: 360_000_000, dev_buy_sol: 3.5, dev_sold: true }] as never;
      if (sql.includes('push_trade_minutes')) throw new Error('permission denied');
      return [{ address: 'A', bucket: new Date(NOW - MIN), c: 0.00004 }, { address: 'B', bucket: new Date(NOW - 10 * MIN), c: 0.00004 }] as never;
    },
  };
  const f = await screenFacts(db, ['A', 'B'], NOW, S, (msg) => logged.push(msg));
  assert.equal(f.get('A')?.othersShare, 0.36);
  assert.equal(f.get('A')?.tradeCapUsd, 40_000);
  assert.deepEqual(f.get('A')?.minutes, []);
  assert.equal(f.get('B'), undefined, 'a candle ten minutes old is no cap now');
  assert.equal(logged.length, 1);
});

test('★ a coin that crashed and stopped trading is refused on its last price, only while our chart is live', async () => {
  /* $StareCat CJvpkF (25 Nov): $48K at 13:22, $1.3K by 13:27, no trade after; pushed at 14:57 saying $27.9K. */
  const at = NOW, last = { address: 'CJvpk', bucket: new Date(at - 90 * MIN), c: 0.000001298 };
  const db = (newest: Date | null) => ({
    query: async (sql: string) => {
      if (sql.includes('push_chart_newest')) return [{ newest }] as never;
      if (sql.includes('push_last_candle')) return [last] as never;
      return [] as never;
    },
  });
  const live = await screenFacts(db(new Date(at - MIN)), ['CJvpk'], at, S);
  assert.equal(live.get('CJvpk')?.tradeCapUsd, null);
  assert.ok(Math.abs((live.get('CJvpk')?.lastTradeCapUsd ?? 0) - 1_298) < 1);
  assert.equal(screenPush(live.get('CJvpk') ?? NO_FACTS, 27_895, at, S).refused, 'dead_coin');
  /* ★ An outage: no coin has a fresh candle, so an old candle says nothing and the push goes as before. */
  const down = await screenFacts(db(new Date(at - 20 * MIN)), ['CJvpk'], at, S);
  assert.equal(down.get('CJvpk'), undefined);
  assert.equal(screenPush(down.get('CJvpk') ?? NO_FACTS, 27_895, at, S).refused, null);
  /* Nothing charted, or the read failed: not judged. */
  assert.equal((await screenFacts(db(null), ['CJvpk'], at, S)).get('CJvpk'), undefined);
});

test('a quiet coin still near the card\'s cap is sent, saying the card\'s cap; a fresh candle still wins', () => {
  /* Old candle at $20K, card $27.9K: not under half, so sent as before with the card's number. */
  assert.deepEqual(screenPush({ ...NO_FACTS, lastTradeCapUsd: 20_000 }, 27_895, NOW, S), { refused: null, capUsd: 27_895 });
  /* No card cap: nothing to compare, sent. */
  assert.equal(screenPush({ ...NO_FACTS, lastTradeCapUsd: 1_000 }, null, NOW, S).refused, null);
  /* Switched off: nothing refused. */
  assert.equal(screenPush({ ...NO_FACTS, lastTradeCapUsd: 1_000 }, 27_895, NOW, { ...S, on: false }).refused, null);
});

test('★ a cap far past the money in its pool with almost no buyers is a made-up price, refused', () => {
  /* $VIDA ejz2TB (27 Nov 06:32): pushed to everyone saying $335.9M, $1.31M in its pool, 14 buys in its hour. */
  const vida: ScreenFacts = { ...NO_FACTS, readingCapUsd: 336_820_347, poolUsd: 1_314_572, buys1h: 14 };
  assert.equal(fakePrice(vida, S.pool), true);
  assert.equal(screenPush(vida, 335_947_765, NOW, S).refused, 'fake_price');
  /* $CATE fvbmfg (23 Nov 01:04): $3.65M on $134K, 14 buys; $1.3K two hours later. */
  assert.equal(fakePrice({ ...NO_FACTS, readingCapUsd: 3_653_076, poolUsd: 134_194, buys1h: 14 }, S.pool), true);
});

test('★ a real runner whose pool lagged its price is not refused: the buyers are there', () => {
  /* $NIHAO 8yLBuP (11 Nov 14:14, a real runner): $19.1M on $366K (52x), 5,932 buys in the hour. */
  assert.equal(fakePrice({ ...NO_FACTS, readingCapUsd: 19_061_198, poolUsd: 366_329, buys1h: 5_932 }, S.pool), false);
  /* At its push (00:16): $1.31M on $88K (14.8x), 2,193 buys. */
  assert.equal(fakePrice({ ...NO_FACTS, readingCapUsd: 1_308_308, poolUsd: 88_407, buys1h: 2_193 }, S.pool), false);
  /* A quiet coin on a normal pool: few buys, but its price is what its pool says. */
  assert.equal(fakePrice({ ...NO_FACTS, readingCapUsd: 300_000, poolUsd: 40_000, buys1h: 10 }, S.pool), false);
});

test('no reading, no pool or no buys count: not judged', () => {
  assert.equal(fakePrice({ ...NO_FACTS, readingCapUsd: 336_820_347, poolUsd: null, buys1h: 14 }, S.pool), false);
  assert.equal(fakePrice({ ...NO_FACTS, readingCapUsd: 336_820_347, poolUsd: 0, buys1h: 14 }, S.pool), false);
  assert.equal(fakePrice({ ...NO_FACTS, readingCapUsd: 336_820_347, poolUsd: 1_314_572, buys1h: null }, S.pool), false);
});

test('★ a creator who bought the whole curve and sold at once is refused; one who held is not', () => {
  /* $Bedlington 6sZYmv (28 Nov 15:36): creator 86.07 SOL, sold in the first minute; $222.9K pushed, $2.5K at 15:49. */
  const bed: ScreenFacts = { ...NO_FACTS, devBuySol: 86.067926047, devSold: true, othersShare: 0.15 };
  assert.equal(wholeCurve(bed, S.wholeCurve), true);
  assert.equal(screenPush(bed, 222_866, NOW, S).refused, 'whole_curve');
  /* $FOOD s1htGM (16 Nov, a real runner): the same 85 SOL opening buy, the creator held. */
  assert.equal(wholeCurve({ ...bed, devBuySol: 85.01, devSold: false }, S.wholeCurve), false);
  /* An ordinary creator buy that was sold: the bundle screen's business, not this one's. */
  assert.equal(wholeCurve({ ...bed, devBuySol: 3.5 }, S.wholeCurve), false);
  /* Sale not seen: not judged. */
  assert.equal(wholeCurve({ ...bed, devSold: null }, S.wholeCurve), false);
});

test('★ a creator who opened with 40 to 85 SOL is refused, sold or held; 85+ held and ordinary buys are not', () => {
  /* $WOLF21 3SwVWz (29 Nov 11:55, pushed to 138): creator 68 SOL, held, 74.6% of the launch block. */
  const wolf: ScreenFacts = { ...NO_FACTS, devBuySol: 68, devSold: false, othersShare: 0.05 };
  assert.equal(heavyCreator(wolf, S.heavyCreator), true);
  assert.equal(screenPush(wolf, 47_507, NOW, S).refused, 'heavy_creator');
  /* $Epstein 5TEXzc (29 Nov 08:52), the same template; and the band's edges. */
  assert.equal(heavyCreator({ ...wolf, devSold: true }, S.heavyCreator), true);
  assert.equal(heavyCreator({ ...wolf, devBuySol: 40 }, S.heavyCreator), true);
  assert.equal(heavyCreator({ ...wolf, devBuySol: 39.99 }, S.heavyCreator), false);
  /* $FOOD s1htGM, a real runner: the whole 85 SOL curve, held. Not refused. */
  assert.equal(heavyCreator({ ...wolf, devBuySol: 85.01 }, S.heavyCreator), false);
  assert.equal(screenPush({ ...wolf, devBuySol: 85.01 }, 47_507, NOW, S).refused, null);
  /* Not recorded: not judged. */
  assert.equal(heavyCreator({ ...wolf, devBuySol: null }, S.heavyCreator), false);
});

/* $Bedlington 6sZYmv's trade minutes 15:21-15:35 on 28 Nov (buyers, new buyers, SOL bought, SOL sold, cap in SOL). */
const BED_OPEN = Date.UTC(2026, 10, 28, 15, 36);
const bedRows: [number, number, number, number, number][] = [
  [130, 125, 17.8, 12, 10_898], [134, 130, 6.4, 2.7, 11_071], [139, 133, 28, 17.3, 11_572], [117, 105, 16.7, 30.5, 10_884],
  [149, 142, 16.9, 31.4, 10_186], [175, 150, 29.3, 59.4, 8_815], [157, 152, 12.2, 5.1, 9_115], [140, 133, 12.2, 2, 9_558],
  [158, 150, 13.6, 31.4, 8_760], [170, 146, 31.6, 58.3, 7_621], [168, 160, 14.6, 4.5, 8_032], [125, 48, 35.8, 61.4, 7_005],
  [125, 15, 53.8, 118.6, 4_703], [89, 4, 6.6, 56.4, 3_260], [97, 2, 26.4, 30.3, 3_148],
];
const bed: TradeMinute[] = bedRows.map(([buyers, newBuyers, buySol, sellSol, capSol], i) => ({ t: BED_OPEN - (15 - i) * MIN, buys: buyers, buyers, newBuyers, buySol, sellSol, capSol }));

test('★ holders selling into recycled buyers is refused, on the minutes closed at the push', () => {
  /* The push at 15:36:41: the minutes to 15:35 are closed. */
  assert.equal(dumping(bed, BED_OPEN + 41_000, S.dump), true);
  assert.equal(screenPush({ ...NO_FACTS, minutes: bed }, 222_866, BED_OPEN + 41_000, S).refused, 'dump');
  /* Two minutes earlier (15:34) the new buyers were still there: 53% of the last three minutes. Not yet. */
  assert.equal(dumping(bed.slice(0, 13), BED_OPEN - 2 * MIN + 10_000, S.dump), false);
});

test('a bot-pumped coin still at its high, or a dip with real new buyers, is not the dump', () => {
  /* Few new buyers but the price at its high (the every-pick GTA pushes of 17-18 Nov). */
  const flat = bed.map((m) => ({ ...m, newBuyers: 2, sellSol: 0, capSol: 5_000 }));
  assert.equal(dumping(flat, BED_OPEN + 41_000, S.dump), false);
  /* A fall with real new buyers selling into it ($CORAL, 23 Nov: 53% new). */
  const dip = bed.map((m) => ({ ...m, newBuyers: Math.round(m.buyers * 0.5) }));
  assert.equal(dumping(dip, BED_OPEN + 41_000, S.dump), false);
  /* Selling not read: not judged. */
  assert.equal(dumping(bed.map((m) => ({ ...m, sellSol: null })), BED_OPEN + 41_000, S.dump), false);
});

test('★ chainwatch down holds every push: no candle on any coin for five minutes, or the chart not read (policy.v282)', async () => {
  /* 1-2 Dec: the newest candle stood at 11:02 UTC for 29 hours, and six $BUFFETT copies were pushed unscreened. */
  assert.equal(S.outageHold.on, true);
  assert.equal(S.outageHold.staleMs, 5 * MIN);
  assert.equal(chainDown(NOW - MIN, NOW, S.outageHold), false);
  assert.equal(chainDown(NOW - 5 * MIN, NOW, S.outageHold), false);
  assert.equal(chainDown(NOW - 5 * MIN - 1, NOW, S.outageHold), true);
  assert.equal(chainDown(NOW - 29 * 60 * MIN, NOW, S.outageHold), true);
  /* Nothing charted or the read failed: the screens cannot be shown to work, so held. */
  assert.equal(chainDown(null, NOW, S.outageHold), true);
  /* Switched off: as before v282, never held. */
  assert.equal(chainDown(null, NOW, { ...S.outageHold, on: false }), false);

  const newest = new Date(NOW - 2 * MIN);
  assert.equal(await newestCandleMs({ query: async () => [{ newest }] as never }), newest.getTime());
  assert.equal(await newestCandleMs({ query: async () => [{ newest: null }] as never }), null);
  const logged: string[] = [];
  assert.equal(await newestCandleMs({ query: async () => { throw new Error('timeout'); } }, (msg) => logged.push(msg)), null);
  assert.equal(logged.length, 1);
});
