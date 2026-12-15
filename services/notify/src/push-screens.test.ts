/** The three send-time screens of a coin push (push-screens.ts), on the coins of 10-25 Nov that showed each case. */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';

import { botBuying, chainDown, dumping, newestCandleMs, fakePrice, heavyCreator, painted, quietLaunch, wholeCurve, NO_FACTS, screenFacts, screenPush, teamBundle, type CandleMinute, type ScreenFacts, type TradeMinute } from './push-screens.ts';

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

test('★ a creator who bought the whole curve is refused, sold or held (v317); with heldToo off, only sold', () => {
  /* $Bedlington 6sZYmv (28 Nov 15:36): creator 86.07 SOL, sold in the first minute; $222.9K pushed, $2.5K at 15:49. */
  const bed: ScreenFacts = { ...NO_FACTS, devBuySol: 86.067926047, devSold: true, othersShare: 0.15 };
  assert.equal(wholeCurve(bed, S.wholeCurve), true);
  assert.equal(screenPush(bed, 222_866, NOW, S).refused, 'whole_curve');
  /* $QOGE DXdzFa (11 Dec 07:50, a model push at $26.8K): 86.07 SOL, held, rugged from $122K. The owner: $FOOD and $AMOR too. */
  const qoge: ScreenFacts = { ...bed, devSold: false, othersShare: 0.01 };
  assert.equal(wholeCurve(qoge, S.wholeCurve), true);
  assert.equal(screenPush(qoge, 26_834, NOW, S).refused, 'whole_curve');
  assert.equal(wholeCurve(qoge, { ...S.wholeCurve, heldToo: false }), false, 'v272: the sale was needed');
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
  /* The whole 85 SOL curve, held ($FOOD): not this screen's, the whole-curve screen's (v317). */
  assert.equal(heavyCreator({ ...wolf, devBuySol: 85.01 }, S.heavyCreator), false);
  assert.equal(screenPush({ ...wolf, devBuySol: 85.01 }, 47_507, NOW, S).refused, 'whole_curve');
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

/* ── painted (policy.v291): rows off internal.coin_candle_1m, [buys, sells, dollars traded, cap in dollars] ── */

type ChartRow = [number, number, number, number];
/** These minutes as candles, the last of them the minute before `endMs`. */
const chart = (rows: readonly ChartRow[], endMs: number): CandleMinute[] =>
  rows.map(([buys, sells, volumeUsd, capUsd], i) => ({ t: endMs - (rows.length - i) * MIN, buys, sells, volumeUsd, capUsd }));

/* $NORESTOCK BUccpN, 02:17-02:26 on 4 Dec: pushed to everyone at 02:28:11 saying $45.4K, 3.5 hours after its launch. */
const NORESTOCK: ChartRow[] = [
  [89, 29, 653, 44_833], [89, 29, 748, 44_981], [89, 29, 644, 44_988], [89, 29, 729, 45_058], [88, 30, 646, 45_191],
  [89, 29, 735, 45_262], [89, 29, 649, 45_280], [90, 30, 741, 45_293], [88, 30, 656, 45_286], [89, 31, 737, 45_418],
];
const NR_END = Date.UTC(2026, 11, 4, 2, 27);
const NR_PUSH = Date.UTC(2026, 11, 4, 2, 28, 11);

test('★ a chart painted by a machine is refused: every minute busy, in trades too small to be anyone\'s money', () => {
  /* 1,184 trades for $6,937 in ten minutes, $5.86 each; walked on to $88K and $1.4K two hours later. */
  const nr = chart(NORESTOCK, NR_END);
  assert.equal(painted(nr, NR_PUSH, S.painted), true);
  assert.equal(screenPush({ ...NO_FACTS, candles: nr }, 45_417, NR_PUSH, S).refused, 'painted');
  /* $Tesla 3cXEKk, 22:05-22:14 on 3 Dec: pushed to everyone at 22:15:30 saying $56.6K, seven hours old; $2.08 a
     trade, $1.4K five minutes later. */
  const tesla: ChartRow[] = [
    [268, 297, 1_170, 36_666], [285, 293, 1_112, 38_268], [279, 275, 1_213, 39_843], [271, 286, 1_112, 41_294], [271, 322, 1_307, 43_017],
    [277, 270, 1_446, 45_744], [297, 279, 1_160, 47_296], [291, 299, 1_202, 50_010], [297, 276, 1_129, 53_735], [315, 267, 1_040, 56_565],
  ];
  assert.equal(painted(chart(tesla, Date.UTC(2026, 11, 3, 22, 15)), Date.UTC(2026, 11, 3, 22, 15, 30), S.painted), true);
  /* $motion 67hmnG, 20:20-20:29 on 2 Dec (every pick, 20:30:38): priced in another token than SOL, so it never had a
     trade minute for `bot` to read; $3.81 a trade, under $5K nine minutes later. */
  const motion: ChartRow[] = [
    [207, 205, 1_248, 10_878], [205, 202, 1_746, 12_589], [213, 206, 1_623, 14_548], [207, 209, 1_009, 13_232], [215, 201, 742, 14_726],
    [215, 203, 1_404, 16_261], [242, 228, 2_826, 22_113], [211, 223, 1_096, 20_608], [228, 229, 3_118, 13_446], [221, 206, 1_484, 14_859],
  ];
  assert.equal(painted(chart(motion, Date.UTC(2026, 11, 2, 20, 30)), Date.UTC(2026, 11, 2, 20, 30, 38), S.painted), true);
});

test('★ a real runner is not refused: under $150K real money trades beside its bot, and the bot alone comes far above it', () => {
  /* $PEGE 3SGauS (1 Dec, a real runner to $2.34M at 09:13). Its ten minutes of smallest trades under $150K, 43 minutes
     after launch: 187-367 buys a minute, $14.15 a trade, at $92K. */
  const early: ChartRow[] = [
    [325, 63, 10_606, 216_388], [285, 49, 3_643, 158_130], [324, 35, 1_138, 180_673], [321, 40, 3_306, 157_707], [187, 26, 289, 167_337],
    [251, 37, 440, 173_776], [283, 71, 1_311, 193_085], [329, 60, 4_812, 139_651], [239, 123, 11_384, 287_619], [367, 48, 12_087, 92_111],
  ];
  assert.equal(painted(chart(early, NR_END), NR_PUSH, S.painted), false);
  /* 70 minutes after launch a bump bot rides it: 224-278 buys a minute at $3.72 a trade, exactly the painted shape,
     at $1.01M and six hours before its peak. The cap limit is what keeps it. */
  const riding: ChartRow[] = [
    [225, 77, 1_211, 969_004], [278, 62, 1_356, 1_013_830], [224, 52, 1_389, 1_073_163], [241, 103, 1_572, 1_050_377], [245, 77, 1_202, 1_033_761],
    [247, 79, 865, 1_039_227], [254, 75, 1_206, 1_035_229], [242, 71, 934, 1_037_451], [253, 69, 902, 1_033_921], [237, 84, 1_240, 1_006_413],
  ];
  assert.equal(painted(chart(riding, NR_END), NR_PUSH, S.painted), false);
  assert.equal(screenPush({ ...NO_FACTS, candles: chart(riding, NR_END) }, 1_006_413, NR_PUSH, S).refused, null);
  /* The limit reads the cap at the last of the ten minutes: just under it is refused, at it is not. */
  const capped = (capUsd: number): CandleMinute[] => chart(riding, NR_END).map((m, i) => (i === 9 ? { ...m, capUsd } : m));
  assert.equal(S.painted.capUsdBelow, 150_000);
  assert.equal(painted(capped(149_999), NR_PUSH, S.painted), true);
  assert.equal(painted(capped(150_000), NR_PUSH, S.painted), false);
});

test('★ painted judges only what our chart holds: a minute with no candle, a quiet minute or a minute still being written says nothing', () => {
  const nr = chart(NORESTOCK, NR_END);
  /* One of the ten minutes was not charted. */
  assert.equal(painted(nr.filter((_, i) => i !== 4), NR_PUSH, S.painted), false);
  assert.equal(painted([], NR_PUSH, S.painted), false);
  /* One minute under thirty buys: a machine that paused is not this machine. Thirty is enough. */
  assert.equal(painted(nr.map((m, i) => (i === 4 ? { ...m, buys: 29 } : m)), NR_PUSH, S.painted), false);
  assert.equal(painted(nr.map((m, i) => (i === 4 ? { ...m, buys: 30 } : m)), NR_PUSH, S.painted), true);
  /* ★ A minute closed under thirty seconds ago may be half written (our candles land 5-22 s behind): at 02:27:20
     the screen still reads 02:16-02:25, and 02:16 is not held here. Ten seconds on it reads 02:17-02:26. */
  assert.equal(S.painted.settleMs, 30_000);
  assert.equal(painted(nr, Date.UTC(2026, 11, 4, 2, 27, 20), S.painted), false);
  assert.equal(painted(nr, Date.UTC(2026, 11, 4, 2, 27, 30), S.painted), true);
  /* Five minutes later the same candles are old: the machine may have stopped, so nothing is said. */
  assert.equal(painted(nr, NR_PUSH + 5 * MIN, S.painted), false);
  /* $8 a trade is not under $8: ten minutes of 40 buys and 10 sells for $400 each. */
  const even = (volumeUsd: number): CandleMinute[] => chart(Array.from({ length: 10 }, (): ChartRow => [40, 10, volumeUsd, 45_000]), NR_END);
  assert.equal(painted(even(400), NR_PUSH, S.painted), false);
  assert.equal(painted(even(399), NR_PUSH, S.painted), true);
  /* Switched off with the rest. */
  assert.equal(screenPush({ ...NO_FACTS, candles: nr }, 45_417, NR_PUSH, { ...S, on: false }).refused, null);
});

test('★ the chart minutes read: closes become caps, a row missing a count is left out, a failed read judges nothing', async () => {
  const rows = NORESTOCK.map(([buys, sells, volume_usd, cap], i) => ({ address: 'BUccp', bucket: new Date(NR_END - (10 - i) * MIN), c: cap / 1e9, volume_usd, buys, sells }));
  const db = (minutes: readonly unknown[] | Error) => ({
    query: async (sql: string) => {
      if (!sql.includes('push_candle_minutes')) return [] as never;
      if (minutes instanceof Error) throw minutes;
      return minutes as never;
    },
  });
  /* Handed over in any order, kept in time order. */
  const f = await screenFacts(db([...rows].reverse()), ['BUccp'], NR_PUSH, S);
  assert.equal(f.get('BUccp')?.candles.length, 10);
  assert.equal(f.get('BUccp')?.candles[0]?.t, NR_END - 10 * MIN);
  assert.ok(Math.abs((f.get('BUccp')?.candles[9]?.capUsd ?? 0) - 45_418) < 1);
  assert.equal(screenPush(f.get('BUccp') ?? NO_FACTS, 45_417, NR_PUSH, S).refused, 'painted');
  /* A row with no buy count is a minute we cannot read, never a minute with no buys: the coin is not judged. The
     newest minute, so that neither painted screen (ten minutes, or the last three since policy.v329) has a whole run. */
  const gap = await screenFacts(db(rows.map((r, i) => (i === 9 ? { ...r, buys: null } : r))), ['BUccp'], NR_PUSH, S);
  assert.equal(gap.get('BUccp')?.candles.length, 9);
  assert.equal(screenPush(gap.get('BUccp') ?? NO_FACTS, 45_417, NR_PUSH, S).refused, null);
  /* The read failing (0206 not applied yet, a timeout): logged, nothing judged, the push goes as before. */
  const logged: string[] = [];
  const failed = await screenFacts(db(new Error('function public.push_candle_minutes(text[], timestamp with time zone) does not exist')), ['BUccp'], NR_PUSH, S, (msg) => logged.push(msg));
  assert.equal(failed.get('BUccp'), undefined);
  assert.equal(screenPush(failed.get('BUccp') ?? NO_FACTS, 45_417, NR_PUSH, S).refused, null);
  assert.equal(logged.length, 1);
});

/* ── policy.v329: the overnight pushes of 14-15 Dec the owner called scams ── */

/** Candles at these minutes (UTC, 15 Dec unless `day`), [buys, sells, dollars traded, cap in dollars]. */
const at = (rows: readonly (readonly [string, number, number, number, number])[], day = 15): CandleMinute[] =>
  rows.map(([hm, buys, sells, volumeUsd, capUsd]) => {
    const [h, m] = hm.split(':').map(Number);
    return { t: Date.UTC(2026, 11, day, h ?? 0, m ?? 0), buys, sells, volumeUsd, capUsd };
  });

test('★ $SKYDIVE\'s PvP push (00:37, 15 Dec): four painted minutes, refused by the short painted screen, not the ten-minute one', () => {
  const sky = at([['00:30', 4, 5, 91, 19_146], ['00:32', 1, 0, 6, 19_220], ['00:33', 2, 1, 41, 19_116], ['00:34', 207, 154, 1_672, 26_611], ['00:35', 246, 212, 973, 24_952], ['00:36', 262, 211, 1_072, 26_527], ['00:37', 266, 216, 1_566, 25_066]]);
  const push = Date.UTC(2026, 11, 15, 0, 37, 37);
  assert.equal(painted(sky, push, S.painted), false, 'ten minutes were never painted');
  assert.equal(painted(sky, push, S.paintedShort), true);
  assert.equal(screenPush({ ...NO_FACTS, candles: sky }, 26_472, push, S).refused, 'painted_short');
});

test('★ the short painted screen keeps to small coins: the nearest runner of 8-14 Dec was painted at $85K, and under the floor nothing is judged', () => {
  const rows = (cap: number) => at([['00:34', 207, 154, 1_672, cap], ['00:35', 246, 212, 973, cap], ['00:36', 262, 211, 1_072, cap]]);
  const push = Date.UTC(2026, 11, 15, 0, 37, 37);
  assert.equal(S.paintedShort.capUsdBelow, 60_000);
  assert.equal(painted(rows(59_999), push, S.paintedShort), true);
  assert.equal(painted(rows(60_000), push, S.paintedShort), false);
  assert.equal(painted(rows(85_000), push, S.paintedShort), false);
  assert.equal(painted(rows(7_999), push, S.paintedShort), false, 'under the push floor: a refusal would spend a coin that could still run');
});

test('★ $SANTA MODE (20:26, 14 Dec) and $SKYDIVE\'s early pick (23:51): nobody trading, a 10+ SOL creator: refused', () => {
  /* 0-2 trades a minute for ten minutes, none since 20:22; creator 11.6 SOL, held. */
  const santa = at([['20:16', 1, 0, 6, 17_732], ['20:17', 1, 1, 2, 17_724], ['20:18', 1, 1, 1, 17_721], ['20:20', 1, 0, 6, 17_763], ['20:22', 2, 1, 35, 17_779]], 14);
  const santaPush = Date.UTC(2026, 11, 14, 20, 26, 41);
  const santaFacts: ScreenFacts = { ...NO_FACTS, devBuySol: 11.6, devSold: false, lastTradeCapUsd: 17_779, candles: santa };
  assert.equal(quietLaunch(santaFacts, santaPush, S.quietLaunch), true);
  assert.equal(screenPush(santaFacts, 17_776, santaPush, S).refused, 'quiet_launch');
  /* 18 trades in its last three settled minutes; creator 18 SOL, sold; it dumped at 00:10. */
  const sky = at([['23:45', 14, 1, 1_028, 4_025], ['23:46', 5, 7, 3_356, 15_167], ['23:47', 8, 9, 500, 12_974], ['23:49', 0, 1, 26, 12_843]], 14);
  const skyFacts: ScreenFacts = { ...NO_FACTS, devBuySol: 18, devSold: true, tradeCapUsd: 12_843, candles: sky };
  assert.equal(quietLaunch(skyFacts, Date.UTC(2026, 11, 14, 23, 51, 14), S.quietLaunch), true);
});

test('★ quiet alone is a runner resting: a small creator, a bigger coin, or no price from our chart is never refused', () => {
  const santa = at([['20:22', 2, 1, 35, 17_779]], 14);
  const push = Date.UTC(2026, 11, 14, 20, 26, 41);
  const f: ScreenFacts = { ...NO_FACTS, devBuySol: 11.6, devSold: false, lastTradeCapUsd: 17_779, candles: santa };
  /* 7survuRu (9 Dec), a real runner to $266K, sat quiet at $17K: its creator bought 6 SOL. */
  assert.equal(quietLaunch({ ...f, devBuySol: 6 }, push, S.quietLaunch), false);
  assert.equal(quietLaunch({ ...f, devBuySol: null }, push, S.quietLaunch), false, 'no launch record: not judged');
  assert.equal(quietLaunch({ ...f, lastTradeCapUsd: null }, push, S.quietLaunch), false, 'not charted, or the chart is down: not judged');
  assert.equal(quietLaunch({ ...f, lastTradeCapUsd: 40_000 }, push, S.quietLaunch), false);
  assert.equal(quietLaunch({ ...f, lastTradeCapUsd: 7_999 }, push, S.quietLaunch), false, 'under the push floor');
  /* Busy: 20 trades in the three minutes is enough. */
  const busy = at([['20:23', 7, 0, 70, 17_800], ['20:24', 7, 0, 70, 17_800], ['20:25', 6, 0, 60, 17_800]], 14);
  assert.equal(quietLaunch({ ...f, candles: busy }, push, S.quietLaunch), false);
});
