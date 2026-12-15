/**
 * THE SCREENS A COIN PUSH PASSES AT THE MOMENT IT IS SENT (Policy.notify.launch.screens, policy.v263; the
 * owner, 2026-11-25: "build them", "without delaying push"). Of the 212 coins pushed 10-25 Nov, 116 had already
 * crashed when the push arrived or lost 70% within the hour; three facts we already record told 62 of them apart,
 * and none of the 13 real runners pushed in that time (reports/push-quality-2026-11-25.md):
 *
 *   bundle  a team-bundled launch whose creator sold in its first minute. The script: other wallets buy 30-50% of
 *           the supply in the launch block beside a small creator buy, the creator sells at once, and the coin is
 *           walked up to $40-80k under the hour's hot names and dropped to $1.5k.
 *   bot     the coin's buying is recycled wallets in tiny amounts, over its whole trading AND in the last minutes.
 *   price   our own trades put the coin under half the cap the card says: it already crashed and the card has not
 *           caught up. The push says the cap of our own trades in every case, and the $8k floor reads that number.
 *   dead    the same test on a coin that has STOPPED trading: its last candle is old, so there is no fresh price,
 *           and its last price is under half the card's (store 0198).
 *   dump    the holders are selling while recycled wallets keep the buying looking alive (policy.v273): over the
 *           last `dump.recentMinutes` closed minutes, `dump.minBuyers`+ buyers of whom under `dump.newShareBelow` are
 *           new, more SOL sold than bought, and the price under `dump.belowPeakShare` of its high in the last
 *           `dump.peakMinutes`. $Bedlington at 15:36 on 28 Nov: 311 buyers in three minutes, 7% new, 118 SOL out,
 *           at 0.27 of its fifteen-minute high. Replayed at the moment of each of the 446 pushes 10-28 Nov with
 *           trade minutes, it refuses $Bedlington alone; on every minute before the peak of the runner-list coins
 *           it matches only $BARRON, $Trump and two $GTA6s, all four called scams by the owner. ★ ALL FOUR PARTS:
 *           few new buyers alone is every bot-pumped coin still at its high, a fall alone is a runner's dip, and
 *           many coins fall with real new buyers selling into them.
 *   heavy   the creator opened with `heavyCreator.devBuySolFrom` to just under `devBuySolBelow` SOL, sold or held
 *   curve   the creator bought the whole launch curve in its opening buy (`wholeCurve.devBuySolFrom` SOL or more)
 *           and sold in the first minute (policy.v272). $Bedlington was pushed to everyone at 15:36 on 28 Nov
 *           saying $222.9K: its creator opened with 86.07 SOL, sold, walked it to $824K and it was $2.5K by 15:49.
 *           The owner checked every coin on our runner lists with this launch (six: $GROKIA, $KATIA, $iAgent,
 *           $GTASZN and two $JENSENs) and called all six scams. Pushes 10-28 Nov it refuses: $Bedlington, $Bella,
 *           $GTAKID, $ADIN, $SSB, $JENSEN. A creator who bought the curve and HELD was let through for $FOOD until
 *           policy.v317 (`heldToo`): the owner called $FOOD and $AMOR scams on 11 Dec, after $QOGE (creator 86.07 SOL,
 *           held, pushed at $26.8K 9 min in, a wash-traded climb to $122K, rugged to $1.2K 13 h later). Of 492 such
 *           held launches 28 Nov-11 Dec nearly all print a made-up price on a few hundred dollars traded.
 *   pool    a price nobody is paying: the newest market reading puts the cap at more than `pool.maxCapPerPool`
 *           times the money in its pool AND under `pool.minBuys1h` buys came in its last hour (policy.v270). $VIDA
 *           was pushed to everyone at 06:32 on 27 Nov saying $335.9M, twenty minutes after launch, on a $1.31M pool
 *           (256x) with 14 buys: its creator bought the whole curve and seeded the pool at a made-up price. $CATE
 *           (23 Nov, $3.65M, 27x, 14 buys) went to $1.3k within two hours; the owner called both scams.
 *           ★ BOTH HALVES. The ratio alone refuses a real runner: $NIHAO stood at 52x at hour 14 on $19M, with
 *           5,900 buys and $600k traded that hour (its pool simply did not grow with it); $TRUTH sat over 20x with
 *           ~180 buys. Few buys alone is any quiet coin. Together, on every reading in the first day of the 502
 *           coins on our runner lists, they match only $HODLER and $Nothing, both owner-called scams; on the pushes
 *           10-28 Nov they refuse $VIDA, $DCTY ($139M), $VTC ($37M), $CATE and one $GTA6 ($1.3k at hour three).
 *   painted a machine is painting the chart (policy.v291): on our own candles, every one of the last
 *           `painted.minutes` settled minutes has `painted.minBuysEachMinute`+ buys, its trades average under
 *           `painted.avgTradeUsdBelow` dollars each, and its cap is under `painted.capUsdBelow`. $NORESTOCK was pushed
 *           to everyone at 02:28 on 4 Dec saying $45K: 88-90 buys and 29-31 sells in every one of the ten minutes
 *           before, 1,184 trades for $6,937, a smooth staircase on to $88K and $1.4K two hours later. $Tesla (3 Dec
 *           22:15, $57K): ~280 buys a minute at $2.08, $1.4K five minutes later. At their pushes since 10 Nov it
 *           refuses 52 (the 47 before 27 Nov read on trade minutes, their candles being gone), every one under $5K
 *           within three hours.
 *   short   `painted` over three minutes instead of ten, on a coin from $8K to under $60K (policy.v329): $SKYDIVE's
 *           PvP push at 00:37 on 15 Dec had four painted minutes, not ten. Under $60K no runner of 8-14 Dec matches.
 *   quiet   a small coin nobody trades, from a creator who opened with 10+ SOL (policy.v329): $SANTA MODE, pushed on
 *           0-2 trades a minute, and $SKYDIVE's early pick on 1 trade in four minutes. Quiet alone is a runner resting
 *           (every quiet runner of 8-14 Dec had a creator buy of 6 SOL or less); the creator part is what makes it safe.
 *   freeze  the coin's issuer can still freeze holders' wallets and CoinGecko has not verified it (policy.v326):
 *           the one screen read off our own tables, by a short lookup run beside the reads below (freeze-check.ts,
 *           which carries the replay and why the mint authority alone is never enough). Its timeout, its budget and
 *           its absences all leave the fact null here, so the push goes as before.
 *
 * ★ A SCREEN, NEVER A WAIT. Read once, as the push is about to be queued; a good coin goes out exactly when it did.
 * A refused coin is spent, as the coin gate's refusals are (launch.ts): data showed none of the three ever turns
 * into a runner, and a crashed coin read again later would be pushed at its crashed price.
 *
 * ★ NOT RECORDED IS NOT JUDGED. A launch we did not watch, a coin with no trade minutes, a coin not charted: that
 * screen says nothing and the push goes as before. A failed read is the same (logged), so an outage of our own
 * tables never stops the one push. This is the opposite of coin-gate.ts on purpose: the gate decides whether a coin
 * may be announced at all, these only remove coins we can show are rubbish.
 *
 * ★ BUNDLE NEEDS ALL FOUR FACTS. The 30-50% share alone also holds sniped launches with no creator buy ($JENSEN of
 * 9 Nov, $BERNIE, real runners both), and the full fingerprint holds three real runners whose creators held. Only
 * the creator's first-minute sale separates them: 0 of 551 such launches were worth $50k a day later.
 *
 * ★ BOT NEEDS BOTH WINDOWS. The last minutes alone match real runners late in their first hour ($NIHAO, $LOOSY,
 * $JENSEN, $GTAVI); their whole trading never does. Checked on every minute of 44 real runners: none matched.
 *
 * ★ DEAD ONLY WHILE OUR CHART IS LIVE. The price screen alone reads only a candle from the last `price.freshMs`, so a
 * coin that crashed and then stopped trading was never judged: $StareCat fell from $48K to $1.3K at 13:23 on 25 Nov,
 * traded no more, and was pushed to everyone at 14:57 saying $27.9K. Chainwatch charts every trade the relay carries,
 * so a coin with no candle since its last one has not traded since, and that last price is its price now. That holds
 * only while chainwatch is writing: an old candle is read as the price only when some coin's candle is fresh. In an
 * outage every candle goes old at once, and a coin that ran through it must not be refused on its price before the
 * run. Replayed on the 220 coins pushed 10-26 Nov it refuses $StareCat alone; on the 17 real runners with our candles
 * and a market reading in their first three hours, it never once put a runner under half its reading.
 *
 * ★ AN OUTAGE HOLDS THE PUSH (policy.v282, `outageHold`). "Not recorded is not judged" is right for one coin chainwatch
 * missed, and wrong when chainwatch itself is down: then nothing is recorded, nothing is judged, and every push goes out
 * unscreened. Chainwatch ran out of memory at 11:00 UTC on 1 Dec and stayed down 29 hours; six Warren Buffett copy
 * coins were pushed to everyone in that time and all six were at ~$2K within hours. So while our chart has had no
 * candle on any coin for `staleMs`, `chainDown` says so and the callers hold the push (keys unspent): it is screened in
 * full once chainwatch writes again, inside its usual timing window, or never sent. A failed read of the chart is held
 * the same way: the screens cannot be shown to work, and a held push is late, never lost to a scam.
 *
 * ★ PAINTED READS THE CANDLES BECAUSE THE TRADE MINUTES STOP. `bot` and `dump` read our trade minutes, which chainwatch
 * fills for a coin's first watched hour only and for SOL-quoted coins only (chainwatch trade-watch.ts). $NORESTOCK was
 * 3.5 hours old at its push and $Tesla 7, so they had no minutes and nothing was judged; of the 26 SOL-quoted coins
 * over an hour old pushed to everyone since 10 Nov, 22 had none. Our candles are written for every coin with twenty
 * trades in half an hour (chainwatch chart-book.ts; a coin this screen can match always has them), for as long as it
 * trades, in any quote token we can price, and each carries its minute's buys, sells and dollars.
 *
 * ★ PAINTED NEEDS THE CAP LIMIT AND EVERY MINUTE. Tiny trades alone are not a scam: under $8 a trade over ten minutes
 * holds 13 of the 149 market-wide runners of 27 Nov-4 Dec before their peak, and 11 still when every minute must be
 * busy — a bump bot riding a coin already at $450K-$2M ($PEGE at $1.01M: 224-278 buys a minute at $3.72). Under $150K
 * no minute before the peak of any of them matches (none comes under $12 a trade), nor of the 105 older runners we
 * hold trade minutes for. A minute is read only once it has been closed for `settleMs`: our candles land 5-22 seconds
 * behind the trade, and a half-written minute is not what was replayed.
 *
 * Pure judging here, the reads at the foot. What breaks if changed carelessly: reading an unknown as a match (a coin
 * not watched would never be pushed), dropping the whole-life half of `bot`, or lifting `painted`'s cap limit (real
 * runners would be refused).
 */

import { DEFAULT_POLICY, type NotifyPolicy } from '@insidor/contracts/policy.ts';

import type { Db } from './deliver.ts';
import { freezeHolds, type FreezeAnswer, type FreezeLookup } from './freeze-check.ts';

export type Screens = NotifyPolicy['launch']['screens'];

const MINUTE_MS = 60_000;

/** One minute of a coin's trading as we recorded it. */
export interface TradeMinute {
  /** The minute's start, epoch ms. */
  readonly t: number;
  readonly buys: number;
  readonly buyers: number;
  readonly newBuyers: number;
  readonly buySol: number;
  /** SOL sold in the minute and the cap in SOL at its last trade (store 0200); null when not read. */
  readonly sellSol?: number | null;
  readonly capSol?: number | null;
}

/** One minute of a coin on our own chart (store 0206), whatever its age or quote token. */
export interface CandleMinute {
  /** The minute's start, epoch ms. */
  readonly t: number;
  readonly buys: number;
  readonly sells: number;
  /** Dollars traded in the minute, both sides. */
  readonly volumeUsd: number;
  /** The cap at the minute's last trade, in dollars. */
  readonly capUsd: number;
}

/** What the screens read about one coin; null is "not recorded". */
export interface ScreenFacts {
  /** Share of the supply the launch block's buyers other than the creator bought. */
  readonly othersShare: number | null;
  readonly devBuySol: number | null;
  /** The creator sold in the launch's first minute; null when no opening buy was seen. */
  readonly devSold: boolean | null;
  /** The coin's trade minutes since `bot.lifeMs` ago, in time order. */
  readonly minutes: readonly TradeMinute[];
  /** Its cap on our own trades now; null when no candle is fresh enough. */
  readonly tradeCapUsd: number | null;
  /**
   * Its cap at its last candle when that candle is too old for `tradeCapUsd` and our chart is live (a fresh candle on
   * some coin): it has not traded since, so this is its price now. Null when not recorded or the chart is not live.
   */
  readonly lastTradeCapUsd: number | null;
  /** The newest market reading's cap, pool money and last hour's buys, of one moment, within `pool.freshMs`; null when not read. */
  readonly readingCapUsd: number | null;
  readonly poolUsd: number | null;
  readonly buys1h: number | null;
  /** Its candles over the minutes `painted` reads, in time order; empty when not charted or not read. */
  readonly candles: readonly CandleMinute[];
  /** CoinGecko's word on the coin's freeze authority and verification (freeze-check.ts); undefined: no word, not judged. */
  readonly freeze?: FreezeAnswer;
}

export const NO_FACTS: ScreenFacts = { othersShare: null, devBuySol: null, devSold: null, minutes: [], tradeCapUsd: null, lastTradeCapUsd: null, readingCapUsd: null, poolUsd: null, buys1h: null, candles: [] };

export type ScreenRefusal = 'team_bundle' | 'bot_buying' | 'painted' | 'painted_short' | 'quiet_launch' | 'stale_price' | 'dead_coin' | 'fake_price' | 'whole_curve' | 'heavy_creator' | 'dump' | 'freeze_live';

export function teamBundle(f: ScreenFacts, b: Screens['bundle']): boolean {
  if (f.othersShare === null || f.devBuySol === null || f.devSold !== true) return false;
  return f.othersShare >= b.othersShareFrom && f.othersShare < b.othersShareBelow && f.devBuySol >= b.devBuySolFrom && f.devBuySol < b.devBuySolBelow;
}

/** The reading puts the cap far past its pool AND almost nobody bought in its hour: a price nobody is paying. */
export function fakePrice(f: ScreenFacts, p: Screens['pool']): boolean {
  if (f.readingCapUsd === null || f.poolUsd === null || f.poolUsd <= 0 || f.buys1h === null) return false;
  return f.readingCapUsd > p.maxCapPerPool * f.poolUsd && f.buys1h < p.minBuys1h;
}

/** The creator's opening buy took the whole curve, and sold in the first minute (or held too, `heldToo`). Not recorded: not judged. */
export function wholeCurve(f: ScreenFacts, w: Screens['wholeCurve']): boolean {
  if (f.devBuySol === null || f.devBuySol < w.devBuySolFrom) return false;
  return f.devSold === true || (w.heldToo && f.devSold !== null);
}

/**
 * The creator opened with most of the curve but not all of it, 40 to 85 SOL, whether it then sold or held (the owner,
 * 2026-11-29: $Epstein and $WOLF21, both 68 SOL, held, then bots painted the chart and it was pushed to everyone).
 * Of 1,909 launches in that band in the week to 28 Nov, none was trading over 500 SOL a day later; no runner-list coin
 * has a creator buy in it; the six pushes that had one all died. A creator who took the whole curve (85+) and held is
 * not refused here: the whole-curve screen's since v317 ($FOOD). Not recorded: not judged.
 */
export function heavyCreator(f: ScreenFacts, h: Screens['heavyCreator']): boolean {
  return f.devBuySol !== null && f.devBuySol >= h.devBuySolFrom && f.devBuySol < h.devBuySolBelow;
}

/**
 * Holders selling into recycled buyers, read on the closed minutes only. A minute whose selling or cap was not read
 * makes the window unjudged: never read as zero.
 */
export function dumping(minutes: readonly TradeMinute[], nowMs: number, d: Screens['dump']): boolean {
  const open = nowMs - (nowMs % MINUTE_MS);
  const recent = minutes.filter((m) => m.t < open && m.t >= open - d.recentMinutes * MINUTE_MS);
  const span = minutes.filter((m) => m.t < open && m.t >= open - d.peakMinutes * MINUTE_MS);
  if (recent.length === 0 || recent.some((m) => m.sellSol == null || m.capSol == null)) return false;
  let buyers = 0, newBuyers = 0, net = 0;
  for (const m of recent) { buyers += m.buyers; newBuyers += m.newBuyers; net += m.buySol - (m.sellSol ?? 0); }
  if (buyers < d.minBuyers || newBuyers >= d.newShareBelow * buyers || net >= 0) return false;
  const now = recent[recent.length - 1]?.capSol ?? null;
  let high = 0;
  for (const m of span) if (m.capSol != null && m.capSol > high) high = m.capSol;
  return now !== null && high > 0 && now < d.belowPeakShare * high;
}

/** Buys, buyers, new buyers and SOL bought over these minutes. */
function sums(ms: readonly TradeMinute[]): { buys: number; buyers: number; newBuyers: number; sol: number } {
  let buys = 0, buyers = 0, newBuyers = 0, sol = 0;
  for (const m of ms) { buys += m.buys; buyers += m.buyers; newBuyers += m.newBuyers; sol += m.buySol; }
  return { buys, buyers, newBuyers, sol };
}

/** Recycled wallets buying in tiny amounts, over the coin's closed minutes AND its last `recentMs` of them. */
export function botBuying(minutes: readonly TradeMinute[], nowMs: number, b: Screens['bot']): boolean {
  const closed = minutes.filter((m) => m.t + MINUTE_MS <= nowMs && m.t >= nowMs - b.lifeMs);
  const recent = sums(closed.filter((m) => m.t + MINUTE_MS > nowMs - b.recentMs));
  if (recent.buys < b.recentMinBuys || recent.buyers === 0) return false;
  if (recent.sol / recent.buys >= b.recentAvgBuySolBelow || recent.newBuyers / recent.buyers >= b.recentNewShareBelow) return false;
  const life = sums(closed);
  return life.buyers > 0 && life.newBuyers / life.buyers < b.lifeNewShareBelow && life.sol / life.buys < b.lifeAvgBuySolBelow;
}

/**
 * A machine painting the chart of a small coin, read on our own candles: every one of the last `minutes` minutes
 * closed for `settleMs` is busy, in trades too small to be anyone's money. A minute with no candle, or a quiet one,
 * ends it: the machine does not pause, and a minute we did not chart is not judged. The cap is the last of those
 * minutes', the one the replay judged, never a later price (the header's ★).
 */
export function painted(candles: readonly CandleMinute[], nowMs: number, p: Screens['painted'] | Screens['paintedShort']): boolean {
  const settled = nowMs - p.settleMs;
  const open = settled - (settled % MINUTE_MS);
  const at = new Map<number, CandleMinute>();
  for (const m of candles) at.set(m.t, m);
  let usd = 0, trades = 0, capUsd: number | null = null;
  for (let t = open - p.minutes * MINUTE_MS; t < open; t += MINUTE_MS) {
    const m = at.get(t);
    if (m === undefined || m.buys < p.minBuysEachMinute) return false;
    usd += m.volumeUsd;
    trades += m.buys + m.sells;
    capUsd = m.capUsd;
  }
  const from = 'capUsdFrom' in p ? p.capUsdFrom : 0;
  return capUsd !== null && trades > 0 && usd / trades < p.avgTradeUsdBelow && capUsd >= from && capUsd < p.capUsdBelow;
}

/**
 * A small coin nobody is trading, from a creator who opened big (policy.v329). Its last `minutes` minutes settled for
 * `settleMs` hold under `tradesBelow` buys and sells in all; a minute with no candle counts as none, which is true
 * only because the caller has its price from our chart (`tradeCapUsd` or, while the chart is live, `lastTradeCapUsd`):
 * a coin we never charted or a chart that is down is not judged. Each part alone refuses real runners (the type).
 */
export function quietLaunch(f: ScreenFacts, nowMs: number, q: Screens['quietLaunch']): boolean {
  const capUsd = f.tradeCapUsd ?? f.lastTradeCapUsd;
  if (capUsd === null || capUsd < q.capUsdFrom || capUsd >= q.capUsdBelow || f.devBuySol === null || f.devBuySol < q.devBuySolFrom) return false;
  const settled = nowMs - q.settleMs;
  const open = settled - (settled % MINUTE_MS);
  let trades = 0;
  for (const m of f.candles) if (m.t >= open - q.minutes * MINUTE_MS && m.t < open) trades += m.buys + m.sells;
  return trades < q.tradesBelow;
}

/**
 * The screens' word on one push: why it is refused (null: send it), and the cap it should say — our own trades'
 * when fresh, else the card's (`cardCapUsd`, which may itself be null).
 */
export function screenPush(f: ScreenFacts, cardCapUsd: number | null, nowMs: number, s: Screens): { readonly refused: ScreenRefusal | null; readonly capUsd: number | null } {
  const capUsd = f.tradeCapUsd ?? cardCapUsd;
  if (!s.on) return { refused: null, capUsd: cardCapUsd };
  if (s.freeze.on && freezeHolds(f.freeze)) return { refused: 'freeze_live', capUsd };
  if (dumping(f.minutes, nowMs, s.dump)) return { refused: 'dump', capUsd };
  if (wholeCurve(f, s.wholeCurve)) return { refused: 'whole_curve', capUsd };
  if (heavyCreator(f, s.heavyCreator)) return { refused: 'heavy_creator', capUsd };
  if (fakePrice(f, s.pool)) return { refused: 'fake_price', capUsd };
  if (teamBundle(f, s.bundle)) return { refused: 'team_bundle', capUsd };
  if (botBuying(f.minutes, nowMs, s.bot)) return { refused: 'bot_buying', capUsd };
  if (painted(f.candles, nowMs, s.painted)) return { refused: 'painted', capUsd };
  if (painted(f.candles, nowMs, s.paintedShort)) return { refused: 'painted_short', capUsd };
  if (quietLaunch(f, nowMs, s.quietLaunch)) return { refused: 'quiet_launch', capUsd };
  if (f.tradeCapUsd !== null && cardCapUsd !== null && f.tradeCapUsd < s.price.staleBelow * cardCapUsd) return { refused: 'stale_price', capUsd };
  if (f.tradeCapUsd === null && f.lastTradeCapUsd !== null && cardCapUsd !== null && f.lastTradeCapUsd < s.price.staleBelow * cardCapUsd) return { refused: 'dead_coin', capUsd };
  return { refused: null, capUsd };
}

/** Chainwatch is not writing: our newest candle on any coin is older than `staleMs`, or it could not be read. */
export function chainDown(newestCandleMs: number | null, nowMs: number, h: Screens['outageHold']): boolean {
  if (!h.on) return false;
  return newestCandleMs === null || newestCandleMs < nowMs - h.staleMs;
}

/* ── the reads (store 0196) ─────────────────────────────────────────── */

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};
const ms = (v: unknown): number | null => {
  const n = v instanceof Date ? v.getTime() : Date.parse(String(v));
  return Number.isFinite(n) ? n : null;
};

/** The newest candle's minute on our chart (store 0198), epoch ms; null when none or the read failed (logged). */
export async function newestCandleMs(db: Db, log?: (msg: string, f: Record<string, unknown>) => void): Promise<number | null> {
  try {
    const rows = await db.query<{ newest: unknown }>('select public.push_chart_newest() as newest', []);
    return rows[0]?.newest == null ? null : ms(rows[0].newest);
  } catch (e) {
    log?.('push screens: the chart could not be read; pushes are held this pass', { err: e instanceof Error ? e.message.slice(0, 200) : String(e) });
    return null;
  }
}

/**
 * The freeze lookup, set once at boot by main.ts (only it holds the key). Unset, as in every test that does not
 * set it and in a service without COINGECKO_PUSH_KEY, the freeze screen judges nothing. One per process rather than
 * a port on every caller, so that every coin push that reads these facts (launch, every pick, the PvP switch and
 * race, comebacks, news, the early pick) is screened by it, with no caller able to forget it.
 */
let freezeLookup: FreezeLookup | null = null;
export function useFreezeLookup(lookup: FreezeLookup | null): void {
  freezeLookup = lookup;
}

/** At most this many coins a read: a push pass names a handful. */
const MAX_COINS = 200;

/**
 * The screens' facts for these coins. A read that fails leaves its facts unrecorded (and is logged): the pushes
 * go as before, never stopped by our own tables.
 */
export async function screenFacts(db: Db, addresses: readonly string[], nowMs: number, s: Screens, log?: (msg: string, f: Record<string, unknown>) => void): Promise<ReadonlyMap<string, ScreenFacts>> {
  const coins = [...new Set(addresses)].slice(0, MAX_COINS);
  const out = new Map<string, ScreenFacts>();
  if (coins.length === 0 || !s.on) return out;
  const supply = DEFAULT_POLICY.launchSignals.supplyTokens;
  const read = async <R>(what: string, sql: string, params: readonly unknown[]): Promise<R[]> => {
    try {
      return await db.query<R>(sql, params);
    } catch (e) {
      log?.('push screens: a read failed; that screen judges nothing this pass', { what, err: e instanceof Error ? e.message.slice(0, 200) : String(e) });
      return [];
    }
  };
  /* Beside the reads, never after them: its own timeout bounds it, and a failure is no answer (not judged). */
  const lookup = freezeLookup;
  const freezes: Promise<ReadonlyMap<string, FreezeAnswer>> = lookup === null || !s.freeze.on
    ? Promise.resolve(new Map())
    : lookup(coins).catch((e: unknown) => {
      log?.('push screens: the freeze lookup failed; that screen judges nothing this pass', { err: e instanceof Error ? e.message.slice(0, 200) : String(e) });
      return new Map();
    });
  const [launches, minutes, candles, newest, readings, flows, charted] = await Promise.all([
    read<{ address: string; bundle_tokens: unknown; dev_buy_sol: unknown; dev_sold: boolean | null }>('launch', 'select address, bundle_tokens, dev_buy_sol, dev_sold from public.push_launch_facts($1::text[])', [coins]),
    read<{ address: string; minute: unknown; buys: unknown; buyers: unknown; new_buyers: unknown; buy_sol: unknown }>('minutes', 'select address, minute, buys, buyers, new_buyers, buy_sol from public.push_trade_minutes($1::text[], $2::timestamptz)', [coins, new Date(nowMs - s.bot.lifeMs).toISOString()]),
    read<{ address: string; bucket: unknown; c: unknown }>('candle', 'select address, bucket, c from public.push_last_candle($1::text[])', [coins]),
    read<{ newest: unknown }>('chart', 'select public.push_chart_newest() as newest', []),
    /* By asset_key, the reading table's index (0010/0165); by address alone it is a scan of the whole table. */
    read<{ address: string; cap: unknown; liq: unknown; b: unknown }>(
      'reading',
      `select distinct on (asset_key) address, market_cap_usd as cap, liquidity_usd as liq, buys_1h as b from public.market_reading
        where asset_key = any($1::text[]) and taken_at > $2::timestamptz order by asset_key, taken_at desc`,
      [coins.map((a) => `solana:${a}`), new Date(nowMs - s.pool.freshMs).toISOString()],
    ),
    /* The selling side, for the dump screen (store 0200); only the minutes it reads. */
    read<{ address: string; minute: unknown; sell_sol: unknown; last_mcap_sol: unknown }>('flow', 'select address, minute, sell_sol, last_mcap_sol from public.push_trade_flow($1::text[], $2::timestamptz)', [coins, new Date(nowMs - (s.dump.peakMinutes + 1) * MINUTE_MS).toISOString()]),
    /* Our own chart's minutes, for the painted screen (store 0206); only the minutes it reads. */
    read<{ address: string; bucket: unknown; c: unknown; volume_usd: unknown; buys: unknown; sells: unknown }>(
      'chart minutes',
      'select address, bucket, c, volume_usd, buys, sells from public.push_candle_minutes($1::text[], $2::timestamptz)',
      [coins, new Date(nowMs - s.painted.settleMs - (s.painted.minutes + 1) * MINUTE_MS).toISOString()],
    ),
  ]);
  const flow = new Map<string, { sellSol: number | null; capSol: number | null }>();
  for (const f of flows) {
    const t = ms(f.minute);
    if (t !== null) flow.set(`${f.address}|${t}`, { sellSol: num(f.sell_sol), capSol: num(f.last_mcap_sol) });
  }
  /* Our chart is live: some coin has a fresh candle. Only then is an old candle a dead coin's price (the header). */
  const newestMs = newest.length > 0 && newest[0]?.newest != null ? ms(newest[0].newest) : null;
  const chartLive = newestMs !== null && newestMs >= nowMs - s.price.freshMs;
  const get = (a: string): ScreenFacts => out.get(a) ?? NO_FACTS;
  for (const l of launches) {
    const tokens = num(l.bundle_tokens);
    out.set(l.address, { ...get(l.address), othersShare: tokens === null ? null : tokens / supply, devBuySol: num(l.dev_buy_sol), devSold: l.dev_sold ?? null });
  }
  const byCoin = new Map<string, TradeMinute[]>();
  for (const m of minutes) {
    const t = ms(m.minute);
    if (t === null) continue;
    const list = byCoin.get(m.address) ?? [];
    const fl = flow.get(`${m.address}|${t}`);
    list.push({ t, buys: num(m.buys) ?? 0, buyers: num(m.buyers) ?? 0, newBuyers: num(m.new_buyers) ?? 0, buySol: num(m.buy_sol) ?? 0, sellSol: fl?.sellSol ?? null, capSol: fl?.capSol ?? null });
    byCoin.set(m.address, list);
  }
  for (const [a, list] of byCoin) out.set(a, { ...get(a), minutes: list.sort((x, y) => x.t - y.t) });
  for (const c of candles) {
    const t = ms(c.bucket), close = num(c.c);
    if (t === null || close === null || close <= 0) continue;
    if (t >= nowMs - s.price.freshMs) out.set(c.address, { ...get(c.address), tradeCapUsd: close * supply });
    else if (chartLive) out.set(c.address, { ...get(c.address), lastTradeCapUsd: close * supply });
  }
  for (const r of readings) {
    const cap = num(r.cap), liq = num(r.liq);
    if (cap !== null && liq !== null) out.set(r.address, { ...get(r.address), readingCapUsd: cap, poolUsd: liq, buys1h: num(r.b) });
  }
  /* A candle row missing a count is left out, so its minute reads as not charted: never as a minute with no buys. */
  const chart = new Map<string, CandleMinute[]>();
  for (const m of charted) {
    const t = ms(m.bucket), close = num(m.c), volumeUsd = num(m.volume_usd), buys = num(m.buys), sells = num(m.sells);
    if (t === null || close === null || close <= 0 || volumeUsd === null || buys === null || sells === null) continue;
    const list = chart.get(m.address) ?? [];
    list.push({ t, buys, sells, volumeUsd, capUsd: close * supply });
    chart.set(m.address, list);
  }
  for (const [a, list] of chart) out.set(a, { ...get(a), candles: list.sort((x, y) => x.t - y.t) });
  for (const [a, answer] of await freezes) if (answer.kind === 'read') out.set(a, { ...get(a), freeze: answer });
  return out;
}
