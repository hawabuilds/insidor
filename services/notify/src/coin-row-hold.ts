/**
 * A FOR YOU POST'S COIN ROW IS WRITTEN WHEN THE COIN HAS REAL BUYING, NOT WHEN IT IS BORN (Policy.notify.coinRowHold,
 * policy.v304; store 0217; the owner, 2026-12-09: hold the row, never drop it).
 *
 * The list row "Coin launched for this post … $1.7K MC" (`fyp_coin`, pipeline.ts) used to be written the moment a
 * For You post got its first coin. A launchpad coin has no buyers at that moment, so the list filled with coins at
 * their birth cap that nobody ever bought: 515 of the owner's 549 rows of 2-9 Dec traded under $1,000 afterwards.
 * A floor on the cap would have cut them and, with them, $Jesus (said at $1.9K, bought 1.5 hours later, $134.9K at
 * its highest close) and $DOOM ($1.6K, 18.5 hours, $47.2K). So nothing is dropped. A row whose coin already shows
 * the buying when first seen goes out at once, as before; every other row is HELD (people.coin_row_hold) and
 * written on the pass our own chart first shows `minBuys` buys and `minTradedUsd` dollars inside `windowMs`,
 * saying the cap of that moment. Past `giveUpMs` without it, the hold is closed unshown. The bar's numbers and the
 * replay that chose them are on the policy's type.
 *
 * ★ THE CAP SAID IS THE CAP WHEN THE ROW IS WRITTEN. A held row's cap is the newest candle's close on the pass it
 * is shown. The cap the card showed at first sight is kept beside the hold (`first_cap_usd`) and never said again:
 * "launched … $1.6K MC" about a coin now at $2.9K would be a number that stopped being true eighteen hours ago.
 *
 * ★ ONLY OUR OWN CHART COUNTS AS BUYING, SO A LARGE QUOTED CAP WITH NO TRADES IS HELD TOO. Before this, a coin first
 * seen at $49K with nothing on our chart was listed at once. Of the 23 rows of 2-9 Dec first said at $5K or more
 * whose minutes we hold whole, 13 had no trade in the half hour before the row, and the 13 traded $11 between
 * them afterwards ($GARY: said $49.4K, last trade 2 h 38 min earlier, $10 since). A quoted cap is the price of the
 * last trade, however old; it says someone bought once, not that anyone is buying. Such a row waits for a trade
 * like any other.
 *
 * ★ AN OUTAGE IS NOT A QUIET COIN. While chainwatch is not writing candles (push-screens.ts `chainDown`, the launch
 * push's own test and its five minutes) or the chart cannot be read, nothing is judged: a first-seen row is held,
 * a held row is neither shown on a guess nor given up, and the time since the last pass is added to every open
 * hold's `give_up_at`. So a row is late by the length of the outage and still gets its whole `giveUpMs` of a
 * chart that was being written. Chainwatch was down 29 hours on 1-2 Dec; without this a two-day hold would have
 * been judged for nineteen.
 *
 * ★ A HOLD THAT MUST END NEEDS ITS OWN TABLE. young-hold.ts keeps its hold as a key in people.pipeline_seen, which
 * suits a wait of minutes on a push that is due again every pass. This wait is hours, the post has left the For
 * You frame by the time it ends (so what the row says is kept with the hold), and pipeline_seen is append-only
 * and held in memory on that promise (seen.ts): a key there could never be closed.
 *
 * When a held row's buying comes it is checked again as a first-seen row is: a coin marked a scam since is closed
 * as `scam`, and a post and coin said as "Coin links this post" in the meantime is closed as `proven` — the
 * stronger row was already written. Who gets the row is decided by the caller at that moment, not at first sight.
 *
 * Its own file because pipeline.ts decides WHAT is news on a frame, and this decides WHEN one kind of it is said;
 * the decision (`realBuying`, `rowDecision`) is pure and tested on recorded minutes, the pass is the database
 * around it.
 *
 * What breaks if changed carelessly: reading "no candles" as "no buying" while the chart is down (every held row
 * would be given up through an outage, and a runner inside it lost for good); closing a hold as shown BEFORE its
 * row is queued (a restart between the two loses the row; queued first, a repeat is dropped by the alert claim);
 * and judging on anything but our own minutes — a market quote is the stale number this file exists to stop saying.
 */

import { DEFAULT_POLICY, type NotifyPolicy } from '@insidor/contracts/policy.ts';

import { scamCoins } from './coin-gate.ts';
import type { Db } from './deliver.ts';
import { chainDown, newestCandleMs } from './push-screens.ts';
import type { Facts } from './text.ts';

export type CoinRowHoldRule = NotifyPolicy['coinRowHold'];

/** One minute of a coin on our own chart: its close as a cap in dollars, the dollars traded and the buys. */
export interface BuyMinute {
  /** The minute's start, epoch ms. */
  readonly t: number;
  readonly capUsd: number;
  readonly volumeUsd: number;
  readonly buys: number;
}

/**
 * The cap at the newest minute, when the minutes of the last `windowMs` (the open one included: a candle is
 * written within seconds of its trades, and the sums only grow as it fills) hold the bar's buys and dollars; else null.
 */
export function realBuying(rule: CoinRowHoldRule, minutes: readonly BuyMinute[], nowMs: number): { readonly capUsd: number } | null {
  let traded = 0;
  let buys = 0;
  let newest: BuyMinute | null = null;
  for (const m of minutes) {
    if (m.t > nowMs || m.t < nowMs - rule.windowMs) continue;
    traded += m.volumeUsd;
    buys += m.buys;
    if (newest === null || m.t > newest.t) newest = m;
  }
  return newest !== null && traded >= rule.minTradedUsd && buys >= rule.minBuys ? { capUsd: newest.capUsd } : null;
}

export type RowDecision = { readonly kind: 'show'; readonly capUsd: number } | { readonly kind: 'wait' } | { readonly kind: 'give_up' };

/**
 * The pure step for one row on one pass. `giveUpAtMs`: null for a row seen for the first time, else its hold's.
 * `minutes`: the coin's minutes of the last `windowMs`; null when the chart was not being written or could not be
 * read, which is never a reason to show or to give up.
 */
export function rowDecision(rule: CoinRowHoldRule, giveUpAtMs: number | null, minutes: readonly BuyMinute[] | null, nowMs: number): RowDecision {
  if (minutes === null) return { kind: 'wait' };
  const buying = realBuying(rule, minutes, nowMs);
  /* Real buying AND a cap at the floor (v305): under it the row waits, as a quiet coin does. */
  if (buying !== null && buying.capUsd >= rule.minCapUsd) return { kind: 'show', capUsd: buying.capUsd };
  return giveUpAtMs !== null && nowMs >= giveUpAtMs ? { kind: 'give_up' } : { kind: 'wait' };
}

/* ── the database around it (store 0217, 0206, 0198) ──────────────── */

/** A coin row as the pipeline would write it: the post, the coin, and what the row says. */
export interface CoinRow {
  readonly itemId: string;
  readonly address: string;
  readonly facts: Facts;
}

export interface HoldPorts {
  readonly rule: CoinRowHoldRule;
  readonly nowMs: number;
  /** No candle on any coin for this long is chainwatch down (Policy.notify.launch.screens.outageHold.staleMs). */
  readonly chartStaleMs: number;
  /** The `post|coin` pairs said as "Coin links this post", this pass's included. */
  readonly proven: ReadonlySet<string>;
  readonly log?: (msg: string, f: Record<string, unknown>) => void;
}

export interface HoldPass {
  /** The rows to write now: first-seen ones already past the bar, as they came, and held ones whose buying has come, saying the cap now. */
  readonly show: readonly CoinRow[];
  /** The held ones among `show`, to be closed with `closeShown` once their rows are queued. */
  readonly shown: readonly { readonly itemId: string; readonly capUsd: number }[];
}

interface OpenHold {
  readonly itemId: string;
  readonly address: string;
  readonly heldAtMs: number;
  readonly giveUpAtMs: number;
}

type Outcome = 'shown' | 'gave_up' | 'scam' | 'proven';

/** The most coins one call of the chart's minutes answers for (store 0206 reads the first 200 it is given). */
const MAX_COINS = 200;

/** When each database's last pass ran, for the time an outage adds to the open holds. Per Db, as seen.ts: a test's database shares nothing. */
const LAST_PASS = new WeakMap<Db, number>();

/**
 * ★ THE OPEN HOLDS ARE KEPT BETWEEN WRITES, NOT READ EVERY PASS. About 160 rows are open at once and all but a
 * handful of them are the rows the pass before was sent: read every half minute that is the same answer 2,880 times
 * a day (what seen.ts and the chart's listed coins were rewritten to stop). This service is the only writer, so the
 * set is read whole, kept until this file writes to the table (`changed`), and read again at least every
 * `REREAD_MS`, which bounds how long a hold closed by hand in the database is still judged here. A stale set can
 * only cost a wasted look: every close is `where outcome is null`, and a row is shown off a hold still open.
 */
const OPEN = new WeakMap<Db, { readonly holds: OpenHold[] | null; readonly readAtMs: number }>();
const REREAD_MS = 10 * 60_000;
const changed = (db: Db): void => void OPEN.delete(db);

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};
const iso = (ms: number): string => new Date(ms).toISOString();
const errOf = (e: unknown): string => (e instanceof Error ? e.message.slice(0, 200) : String(e));

/** The open holds, oldest first; null when the table is not there yet (code deployed before 0217): rows then go as they did before it. */
async function openHolds(db: Db, nowMs: number, log: HoldPorts['log']): Promise<OpenHold[] | null> {
  const kept = OPEN.get(db);
  if (kept !== undefined && nowMs >= kept.readAtMs && nowMs - kept.readAtMs < REREAD_MS) return kept.holds;
  let holds: OpenHold[] | null;
  try {
    const rows = await db.query<{ itemId: string; address: string; heldAtMs: unknown; giveUpAtMs: unknown }>(
      `select item_id as "itemId", address, extract(epoch from held_at)::float8 * 1000 as "heldAtMs", extract(epoch from give_up_at)::float8 * 1000 as "giveUpAtMs"
         from people.coin_row_hold where outcome is null order by held_at`,
    );
    holds = rows.map((r) => ({ itemId: r.itemId, address: r.address, heldAtMs: Math.round(Number(r.heldAtMs)), giveUpAtMs: Math.round(Number(r.giveUpAtMs)) }));
  } catch (e) {
    const code = (e as { code?: unknown }).code;
    if (code !== '42P01' && code !== '42501') throw e;
    log?.('coin row hold: people.coin_row_hold cannot be read (store 0217 not applied?); coin rows are written at first sight', { err: errOf(e) });
    holds = null;
  }
  OPEN.set(db, { holds, readAtMs: nowMs });
  return holds;
}

/**
 * Each coin's minutes on our chart since `sinceMs` (store 0206, the painted screen's read), `MAX_COINS` a call.
 * Null when a read fails (logged): the chart was not read, which is not "no buying". A candle row missing a count is
 * left out, as push-screens.ts leaves it: never a minute with no buys.
 */
export async function buyMinutes(db: Db, addresses: readonly string[], sinceMs: number, log?: HoldPorts['log']): Promise<ReadonlyMap<string, BuyMinute[]> | null> {
  const coins = [...new Set(addresses)];
  const supply = DEFAULT_POLICY.launchSignals.supplyTokens;
  const out = new Map<string, BuyMinute[]>();
  try {
    for (let i = 0; i < coins.length; i += MAX_COINS) {
      const rows = await db.query<{ address: string; bucket: unknown; c: unknown; volume_usd: unknown; buys: unknown }>(
        'select address, bucket, c, volume_usd, buys from public.push_candle_minutes($1::text[], $2::timestamptz)',
        [coins.slice(i, i + MAX_COINS), iso(sinceMs)],
      );
      for (const r of rows) {
        const t = r.bucket instanceof Date ? r.bucket.getTime() : Date.parse(String(r.bucket));
        const close = num(r.c), volumeUsd = num(r.volume_usd), buys = num(r.buys);
        if (!Number.isFinite(t) || close === null || close <= 0 || volumeUsd === null || buys === null) continue;
        (out.get(r.address) ?? out.set(r.address, []).get(r.address)!).push({ t, capUsd: close * supply, volumeUsd, buys });
      }
    }
  } catch (e) {
    log?.('coin row hold: the chart minutes could not be read; held rows wait', { err: errOf(e) });
    return null;
  }
  return out;
}

async function close(db: Db, itemIds: readonly string[], outcome: Outcome, nowMs: number): Promise<void> {
  if (itemIds.length === 0) return;
  changed(db);
  await db.query(`update people.coin_row_hold set outcome = $2, ended_at = $3::timestamptz where item_id = any($1::text[]) and outcome is null`, [[...itemIds], outcome, iso(nowMs)]);
}

/** Start a hold for each row: what it says, less its cap, which is kept apart and never said later (see the header). */
async function hold(db: Db, rows: readonly CoinRow[], rule: CoinRowHoldRule, nowMs: number, log: HoldPorts['log']): Promise<void> {
  for (const r of rows) {
    const { mcUsd, ...said } = r.facts;
    changed(db);
    await db.query(
      `insert into people.coin_row_hold (item_id, address, facts, first_cap_usd, held_at, give_up_at)
       values ($1, $2, $3::jsonb, $4, $5::timestamptz, $6::timestamptz) on conflict (item_id) do nothing`,
      [r.itemId, r.address, JSON.stringify(said), num(mcUsd), iso(nowMs), iso(nowMs + rule.giveUpMs)],
    );
    log?.('coin row held until its coin has real buying', { post: r.itemId, address: r.address, firstCapUsd: num(mcUsd) });
  }
}

/**
 * One pass of the hold. `fresh`: this pass's first-seen coin rows, already through the coin gate and the scam
 * check. Returns the rows to write now; the caller queues them, then closes the held ones with `closeShown`.
 */
export async function coinRowHoldPass(db: Db, fresh: readonly CoinRow[], ports: HoldPorts): Promise<HoldPass> {
  const { rule, nowMs, log } = ports;
  const lastPassMs = LAST_PASS.get(db);
  LAST_PASS.set(db, nowMs);
  const open = await openHolds(db, nowMs, log);
  if (open === null) return { show: fresh, shown: [] };
  /* Switched off: nothing new is held; rows already held are still judged, so none is stranded. */
  const judged = rule.on ? fresh : [];
  const show: CoinRow[] = rule.on ? [] : [...fresh];
  if (judged.length === 0 && open.length === 0) return { show, shown: [] };

  /* Said as "Coin links this post" since it was held: the stronger row is written, this one never is. */
  const proven = open.filter((h) => ports.proven.has(`${h.itemId}|${h.address}`));
  await close(db, proven.map((h) => h.itemId), 'proven', nowMs);
  const held = open.filter((h) => !proven.includes(h));

  const down = chainDown(await newestCandleMs(db, log), nowMs, { on: true, staleMs: ports.chartStaleMs });
  const minutes = down ? null : await buyMinutes(db, [...judged, ...held].map((r) => r.address), nowMs - rule.windowMs, log);
  if (minutes === null) {
    /* Not judged (see the header): the open holds' clocks stop for as long as the chart does, and what is new waits with them. */
    if (held.length > 0 && lastPassMs !== undefined && nowMs > lastPassMs) {
      changed(db);
      await db.query(`update people.coin_row_hold set give_up_at = give_up_at + make_interval(secs => $1::float8 / 1000) where outcome is null`, [nowMs - lastPassMs]);
    }
    await hold(db, judged, rule, nowMs, log);
    if (down) log?.('coin row hold: our chart is not being written; no coin row is judged this pass', { held: held.length + judged.length });
    return { show, shown: [] };
  }

  const toHold: CoinRow[] = [];
  for (const r of judged) {
    if (rowDecision(rule, null, minutes.get(r.address) ?? [], nowMs).kind === 'show') show.push(r);
    else toHold.push(r);
  }
  await hold(db, toHold, rule, nowMs, log);

  const due: { readonly h: OpenHold; readonly capUsd: number }[] = [];
  const gone: OpenHold[] = [];
  for (const h of held) {
    const d = rowDecision(rule, h.giveUpAtMs, minutes.get(h.address) ?? [], nowMs);
    if (d.kind === 'show') due.push({ h, capUsd: d.capUsd });
    else if (d.kind === 'give_up') gone.push(h);
  }
  await close(db, gone.map((h) => h.itemId), 'gave_up', nowMs);
  for (const h of gone) log?.('coin row given up: its coin never had real buying', { post: h.itemId, address: h.address, heldMs: nowMs - h.heldAtMs });
  if (due.length === 0) return { show, shown: [] };

  /* Checked again as a first-seen row is: a scam coin is never announced (coin-gate.ts), however it trades. */
  const scam = await scamCoins(db, due.map((d) => d.h.address));
  await close(db, due.filter((d) => scam.has(d.h.address)).map((d) => d.h.itemId), 'scam', nowMs);
  const good = due.filter((d) => !scam.has(d.h.address));
  if (good.length === 0) return { show, shown: [] };
  const said = new Map(
    (await db.query<{ itemId: string; facts: Facts | string }>(`select item_id as "itemId", facts from people.coin_row_hold where item_id = any($1::text[]) and outcome is null`, [good.map((d) => d.h.itemId)])).map(
      (r) => [r.itemId, typeof r.facts === 'string' ? (JSON.parse(r.facts) as Facts) : r.facts] as const,
    ),
  );
  const shown: { itemId: string; capUsd: number }[] = [];
  for (const { h, capUsd } of good) {
    const facts = said.get(h.itemId);
    if (facts === undefined) continue;
    show.push({ itemId: h.itemId, address: h.address, facts: { ...facts, mcUsd: capUsd } });
    shown.push({ itemId: h.itemId, capUsd });
    log?.('coin row shown: its coin has real buying', { post: h.itemId, address: h.address, heldMs: nowMs - h.heldAtMs, capUsd });
  }
  return { show, shown };
}

/** Close the holds whose rows were just queued, with the cap each row said. After the queueing, never before (see the header). */
export async function closeShown(db: Db, shown: HoldPass['shown'], nowMs: number): Promise<void> {
  for (const s of shown) {
    changed(db);
    await db.query(`update people.coin_row_hold set outcome = 'shown', ended_at = $2::timestamptz, shown_cap_usd = $3 where item_id = $1 and outcome is null`, [s.itemId, iso(nowMs), s.capUsd]);
  }
}
