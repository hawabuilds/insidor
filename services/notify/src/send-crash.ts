/**
 * THE LAST LOOK BEFORE A COIN PUSH REACHES A PHONE (Policy.notify.launch.sendCrash, policy.v329). Every coin push is
 * judged once, by the screens, before the first person gets it; the deliverer then sends it one person at a time,
 * about fifty seconds end to end for everyone. $Leu's early pick was judged at 23:02:45 on 14 Dec at $14.2K while its
 * holders were already selling: that minute closed at $1.5K on 633 sells to 130 buys, and phones were still told
 * "$14.2K" at 23:03:37. The owner: "it rugged literally two minutes after".
 *
 * So before each coin push goes to a phone, this reads our own newest candles for the coin (the minute being written
 * and the one before it) and says DROP when the price there is under `belowShare` of the cap the push says, on heavy
 * one-way selling (`minSells`+ sells, `sellsPerBuy` times the buys), for a push saying under `capUsdBelow`.
 *
 * ★ WHY IT IS SEPARATE FROM THE SCREENS. The screens decide once whether a coin may be pushed at all, and a refusal
 * spends it. This decides only whether the rest of a push already going out still should: a drop is unclaimed and
 * unlisted, so it costs nothing but the phones not yet reached. Splitting one push into some sent and some not is
 * on purpose here: the alternative is telling the later half a price that no longer exists.
 *
 * ★ ALL THREE PARTS. A halving alone is a misread print or a runner's dip; the selling is what makes it a rug. On the
 * 806 runners charted 8-14 Dec, no minute under $1M before the peak was followed within two minutes by this (the two
 * that were started from misread $1-2M prints); at the pushes of 8-14 Dec it cuts short $Leu, $MISO, $SHIBAGETTI and
 * $MELONCAT, each at ~$1.6K within the minute.
 *
 * ★ NOT RECORDED IS NOT JUDGED. No candle in those two minutes, a failed read, a push with no cap or no address: sent
 * as before. What breaks if changed carelessly: dropping the selling test (misread prints would stop real pushes), or
 * a long `keepMs` (the answer would go stale on exactly the coin that is falling).
 */

import { DEFAULT_POLICY, type NotifyPolicy } from '@insidor/contracts/policy.ts';

import type { Db, SendCrash } from './deliver.ts';

const MINUTE_MS = 60_000;

export type SendCrashRule = NotifyPolicy['launch']['sendCrash'];

/** Our candles over the minutes read: the price at the newest, and the buys and sells across them. */
export interface RecentTrading {
  readonly capUsd: number;
  readonly buys: number;
  readonly sells: number;
}

/** Whether the coin crashed under the push's cap while it was being sent. Pure. */
export function crashedWhileSending(said: number | null, now: RecentTrading | null, r: SendCrashRule): boolean {
  if (!r.on || said === null || !(said > 0) || said >= r.capUsdBelow || now === null) return false;
  return now.capUsd < r.belowShare * said && now.sells >= r.minSells && now.sells >= r.sellsPerBuy * now.buys;
}

/** The deliverer's check, reading our candles (store 0206) at most every `keepMs` per coin. */
export function sendCrash(db: Db, policy: NotifyPolicy, now: () => number, log?: (msg: string, f: Record<string, unknown>) => void): SendCrash {
  const r = policy.launch.sendCrash;
  const supply = DEFAULT_POLICY.launchSignals.supplyTokens;
  const kept = new Map<string, { readonly atMs: number; readonly trading: RecentTrading | null }>();
  return async (address, saidCapUsd) => {
    if (!r.on || saidCapUsd === null) return false;
    const nowMs = now();
    for (const [a, k] of kept) if (nowMs - k.atMs > r.keepMs) kept.delete(a);
    let trading = kept.get(address)?.trading;
    if (trading === undefined) {
      trading = null;
      try {
        const since = nowMs - (nowMs % MINUTE_MS) - MINUTE_MS;
        const rows = await db.query<{ bucket: unknown; c: unknown; buys: unknown; sells: unknown }>(
          'select bucket, c, buys, sells from public.push_candle_minutes($1::text[], $2::timestamptz)',
          [[address], new Date(since).toISOString()],
        );
        let newest = -Infinity, cap: number | null = null, buys = 0, sells = 0;
        for (const row of rows) {
          const t = row.bucket instanceof Date ? row.bucket.getTime() : Date.parse(String(row.bucket));
          const c = Number(row.c);
          buys += Number(row.buys) || 0;
          sells += Number(row.sells) || 0;
          if (Number.isFinite(t) && Number.isFinite(c) && c > 0 && t > newest) { newest = t; cap = c * supply; }
        }
        trading = cap === null ? null : { capUsd: cap, buys, sells };
      } catch (e) {
        log?.('send crash check: the chart could not be read; the push goes as before', { address, err: e instanceof Error ? e.message.slice(0, 200) : String(e) });
      }
      kept.set(address, { atMs: nowMs, trading });
    }
    const drop = crashedWhileSending(saidCapUsd, trading, r);
    if (drop) log?.('coin push stopped: the coin crashed while it was being sent', { address, saidCapUsd, capUsd: trading?.capUsd ?? null, buys: trading?.buys ?? null, sells: trading?.sells ?? null });
    return drop;
  };
}
