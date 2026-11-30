/**
 * A VERY YOUNG COIN IS PUSHED ONLY IF IT SURVIVES A FEW MINUTES (Policy.notify.launch.youngHold, policy.v277; the
 * owner, 2026-11-30: "reduce the push of bad coins … keeps the runners").
 *
 * A coin push that is due while the coin is under `youngerThanMs` old is not sent at once. Its price on our own trades
 * is noted, and the push waits `waitMs`. From then on, each pass sends it as soon as its last closed minute is at least
 * `keepShare` of the noted price AND at least `highShare` of its high since the hold began; past `giveUpMs` without
 * that, it is never sent. Every other rule of the push (screens, floor, gate, one coin per post) is judged as ever, at
 * the moment it is finally sent.
 *
 * Why a wait for these and nothing else. Replayed on the 480 coins pushed 26 Oct-30 Nov that today's screens let
 * through (scratchpad study, 30 Nov): 209 were pure losers (crashed within the hour, never 2x). No screen on what is
 * known AT the push separated them without refusing real runners — at the push moment a runner and a rug look alike
 * (a model on 94 facts still put $BRUH and $NIHAO in its riskiest 5%). What separates them is the next few minutes,
 * and only for young coins, which crash fastest. With 20 min / 5 min / 0.5 / 0.6 it drops 88 pushes, 71 of them pure
 * losers and 3 that later reached 2x; pure losers 209 -> 150; the Pot (0.1 SOL a push, half at 2x, half at 3x)
 * -26.9 -> -21.8 SOL, better before AND after 13 Nov. Real runners dropped: none of 31 pushed, and none at any of 764
 * would-be push moments (every minute of the first 20) of the 63 market-wide runners we hold trade minutes for. Runners
 * held went out ~5 min later at a median x1.0 of their price ($Kibo cheaper, $Huang and $Donkey dearer).
 *
 * The hold is a key in the launch stream (people.pipeline_seen): `y:<address>@<held at ms>@<cap in SOL>`, so a
 * restart keeps it and no table is needed. While held, the push's own keys stay unspent, so the next pass finds the
 * coin due again; once sent or dropped they are spent as for any push.
 *
 * ★ NOT RECORDED IS NOT JUDGED. No trade minute to note a price (a coin chainwatch did not watch, an outage), or none
 * since the hold began: the push goes as it would have, never held for want of our own data.
 *
 * What breaks if changed carelessly: holding older coins too (a wait on every push was replayed on 25 Nov and costs
 * runners 15-80% of their entry), or reading a missing price as a crash (an outage would then drop every young push).
 */

import type { NotifyPolicy } from '@insidor/contracts/policy.ts';

import type { Db } from './deliver.ts';

export type YoungHoldRule = NotifyPolicy['launch']['youngHold'];

const MINUTE_MS = 60_000;

/** One closed minute's cap in SOL, as our trades recorded it. */
export interface CapMinute {
  readonly t: number;
  readonly capSol: number;
}

export interface Hold {
  readonly atMs: number;
  readonly capSol: number;
}

const PREFIX = 'y:';

export const holdKey = (address: string, h: Hold): string => `${PREFIX}${address}@${h.atMs}@${h.capSol}`;

/** The hold noted for this coin in the stream's keys, if any (the earliest, should two ever be written). */
export function holdOf(seen: Iterable<string>, address: string): Hold | null {
  const head = `${PREFIX}${address}@`;
  let out: Hold | null = null;
  for (const k of seen) {
    if (!k.startsWith(head)) continue;
    const [at, cap] = k.slice(head.length).split('@');
    const atMs = Number(at), capSol = Number(cap);
    if (!Number.isFinite(atMs) || !Number.isFinite(capSol) || capSol <= 0) continue;
    if (out === null || atMs < out.atMs) out = { atMs, capSol };
  }
  return out;
}

export type HoldDecision =
  | { readonly kind: 'send' }
  | { readonly kind: 'start'; readonly hold: Hold }
  | { readonly kind: 'wait' }
  | { readonly kind: 'drop'; readonly capSol: number; readonly highSol: number };

/** The last closed minute's cap at `nowMs`, or null. */
function lastClosed(minutes: readonly CapMinute[], nowMs: number, fromMs = -Infinity): CapMinute | null {
  const open = nowMs - (nowMs % MINUTE_MS);
  let out: CapMinute | null = null;
  for (const m of minutes) if (m.t < open && m.t >= fromMs && (out === null || m.t > out.t)) out = m;
  return out;
}

/**
 * The pure step for one due push. `minutes`: the coin's closed trade minutes with a cap, at least since the hold
 * began (or the last few, for a coin not held yet).
 */
export function holdDecision(rule: YoungHoldRule, launchedMs: number | null, hold: Hold | null, minutes: readonly CapMinute[], nowMs: number): HoldDecision {
  if (!rule.on) return { kind: 'send' };
  if (hold === null) {
    if (launchedMs === null || nowMs - launchedMs >= rule.youngerThanMs) return { kind: 'send' };
    const now = lastClosed(minutes, nowMs, nowMs - 3 * MINUTE_MS);
    return now === null ? { kind: 'send' } : { kind: 'start', hold: { atMs: nowMs, capSol: now.capSol } };
  }
  if (nowMs < hold.atMs + rule.waitMs) return { kind: 'wait' };
  const since = minutes.filter((m) => m.t >= hold.atMs - (hold.atMs % MINUTE_MS));
  const now = lastClosed(since, nowMs);
  if (now === null) return { kind: 'send' };
  let high = hold.capSol;
  for (const m of since) if (m.t < nowMs - (nowMs % MINUTE_MS) && m.capSol > high) high = m.capSol;
  if (now.capSol >= rule.keepShare * hold.capSol && now.capSol >= rule.highShare * high) return { kind: 'send' };
  return nowMs >= hold.atMs + rule.giveUpMs ? { kind: 'drop', capSol: now.capSol, highSol: high } : { kind: 'wait' };
}

/**
 * Each coin's closed trade minutes with a cap since `sinceMs` (store 0200's push_trade_flow, the screens' own read).
 * A read that fails is logged and reads as none: the push goes as it would have.
 */
export async function capMinutes(db: Db, addresses: readonly string[], sinceMs: number, log?: (msg: string, f: Record<string, unknown>) => void): Promise<ReadonlyMap<string, CapMinute[]>> {
  const out = new Map<string, CapMinute[]>();
  if (addresses.length === 0) return out;
  try {
    const rows = await db.query<{ address: string; minute: unknown; last_mcap_sol: unknown }>(
      'select address, minute, last_mcap_sol from public.push_trade_flow($1::text[], $2::timestamptz)',
      [[...new Set(addresses)], new Date(sinceMs).toISOString()],
    );
    for (const r of rows) {
      const t = r.minute instanceof Date ? r.minute.getTime() : Date.parse(String(r.minute));
      const cap = typeof r.last_mcap_sol === 'string' ? Number(r.last_mcap_sol) : r.last_mcap_sol;
      if (!Number.isFinite(t) || typeof cap !== 'number' || !Number.isFinite(cap) || cap <= 0) continue;
      (out.get(r.address) ?? out.set(r.address, []).get(r.address)!).push({ t, capSol: cap });
    }
  } catch (e) {
    log?.('young hold: the trade minutes could not be read; held pushes go as they are', { err: e instanceof Error ? e.message.slice(0, 200) : String(e) });
  }
  return out;
}
