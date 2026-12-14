/**
 * THE PUBLIC CALLOUT SENDER (the owner, 2026-12-14, policy.v327 `notify.pumpCallout`): a coin push that reached
 * phones may also be posted as a text callout on the launchpad's callout board, from our one account, fully
 * automatically — a few a day, chosen by the trigger in callout-trigger.ts (at the push, on confirmation, or
 * both). The owner decided automatic posting with the platform risk understood; the account reads as a person.
 *
 * Per coin, in this order (the order is the safety):
 *   1. claim the coin in people.pump_callout (store 0234) — the primary key makes it at most once, for good;
 *   2. the day's rules (cap, gap, one coin per post) and the topics never called out;
 *   3. a random wait, then the words (callout-text.ts: the rewrite, checked, else the plain template);
 *   4. dry run: stop here and log the exact text. Live:
 *   5. the board's eligibility first (already called / restricted stop here), then a buy of `buySol` from the
 *      account's wallet — quoted, built and simulated by the trade service exactly as a person's Buy, signed here
 *      with the account's own key, sent and waited on — and NEVER SOLD (a closed position hides the callout);
 *   6. the board asked again until it sees the position (at most `holdWaitSeconds`), then ONE post; a post that
 *      timed out is `unsure` and never posted again;
 *   7. the outcome written; a rate limit pauses every callout `pauseMinutes`, a restriction stops them until the
 *      owner deletes the stop key, and both tell the owner (an outage push to her phone only).
 *
 * ★ THE PHONE PUSH NEVER WAITS ON THIS. The deliverer calls `onDelivered`, which only appends to an in-memory
 * queue: no database, no network, no await, and it cannot throw. Everything else runs in this module's own loop,
 * on its own one-connection pool with a query timeout, with its own fetch timeouts. A crash between the phone
 * push and the queue is caught by a sweep of people.alert's last pushes (by time, on 0211's index — never the
 * public.coin_alert_push view, which must only be read by address).
 *
 * ★ THE POST'S REAL REACH (policy.v328, attention.ts). When the sender takes a push at its moment it reads the pushed
 * post and the posts it quotes, answers, reposts or links again in one lookup, judges and writes on the largest
 * count, and keeps which post it was and whether it was only the stored reading (`attention_*`, store 0235).
 *
 * ★ DRY RUN UNTIL THE ACCOUNT EXISTS. Without PUMP_CALLOUT_SECRET (or with PUMP_CALLOUT_DRY_RUN=on) every step but
 * the buy and the post runs, and the text it would have posted is logged and kept. With the key, the sender goes
 * live only once the board answers an eligibility read for the account; until then it stays dry and says why.
 *
 * What breaks if changed carelessly: the claim must stay before every outside call, and the post must never be
 * retried after a timeout — either change can spend money twice or post a coin twice under the owner's name.
 */

import type { PumpCalloutPolicy } from '@insidor/contracts/policy.ts';
import { signAsPayer, type CalloutBoard, type CalloutKey } from '@insidor/venue-solana-pumpfun/callout.ts';

import { composeText, sensitiveTopic, type CalloutFacts, type RewriteDeps } from './callout-text.ts';
import type { Attention } from './attention.ts';
import type { Shadow } from './callout-shadow.ts';
import {
  atPushRule,
  confirmationRule,
  dayRule,
  e19AtPush,
  e19Stair,
  e19Watches,
  jitterMs,
  laneOf,
  priorHighCapUsd,
  utcDayStart,
  wantsAtPush,
  wantsConfirmation,
  wantsE19,
  VIRAL_EXEMPT,
  AT_PUSH_TRIGGERS,
  type Close,
  type Confirmation,
  type PushMoment,
  type Reading,
  type Trigger,
} from './callout-trigger.ts';
import type { Db } from './deliver.ts';

type Facts = Readonly<Record<string, unknown>>;
type Log = (level: 'info' | 'error', msg: string, f?: Record<string, unknown>) => void;

const MINUTE_MS = 60_000;
const SWEEP_EVERY_MS = 60_000;
const MAX_QUEUE = 50;
const MAX_WATCH = 200;
/** How often the watched coins' new closes are read (a close changes once a minute). */
const WATCH_EVERY_MS = 15_000;
/** One push's fan-out to every phone takes up to this long: a push of the same coin earlier than this is another push. */
const FANOUT_MS = 10 * MINUTE_MS;
/** How near the push a model push of the same coin must be to name the push's lane (the replay's rule). */
const MODEL_NEAR_MS = 30 * MINUTE_MS;
const LAND_WAIT_MS = 45_000;
const LAND_CHECK_MS = 2_000;
const LAMPORTS = 1e9;
/** Hatchr's schedule for the board to see a new position, in seconds after the buy lands. */
const HOLD_CHECKS_S = [1.5, 2.5, 4, 8, 15, 30, 60];
export const STOP_STREAM = 'pump-callout';
export const STOP_KEY = 'stop';

export interface Delivered {
  readonly subject: string;
  readonly facts: Facts;
  readonly pushedMs: number;
  /** A PvP switch: never called out for real (it reached only the first push's people), only seen by the shadow rule. */
  readonly shadowOnly?: boolean;
}

interface Watched extends Delivered {
  readonly address: string;
  /** The post's real reach read when the push was taken (attention.ts); absent: not read (a late or restarted push). */
  attention?: Attention | null;
  /** The e19 doors' view of the push moment. */
  moment?: PushMoment;
}

/** One reading of the post behind a push (attention.ts `readAttention`). */
export interface AttentionRead {
  readonly attention: Attention | null;
  readonly asked: number;
  readonly answered: number;
  readonly why: string | null;
}

/** The trade service's buy, as this sender uses it. */
export interface Trader {
  /** A buy of `lamports` from `wallet`, quoted, built and simulated: the unsigned transaction. */
  build(mint: string, wallet: string, lamports: bigint, slippageBps: number): Promise<string>;
  /** A signed transaction sent: its signature. */
  send(signedBase64: string): Promise<string>;
}

export interface Chain {
  landed(signature: string): Promise<{ readonly ok: boolean } | null>;
  /** The wallet's SOL, in SOL; null when it could not be read. */
  solBalance(address: string): Promise<number | null>;
}

export interface SenderDeps {
  readonly db: Db;
  readonly policy: PumpCalloutPolicy;
  readonly now: () => number;
  readonly random: () => number;
  readonly sleep: (ms: number) => Promise<void>;
  readonly log: Log;
  /** Absent: dry run. */
  readonly live: { readonly key: CalloutKey; readonly board: CalloutBoard; readonly trader: Trader; readonly chain: Chain } | null;
  readonly forceDry: boolean;
  readonly rewrite: RewriteDeps | null;
  /** Tells the owner (an outage push to her phone only). */
  readonly alarm: (what: string, facts: Record<string, unknown>) => Promise<void>;
  /** The post's real reach now (attention.ts); absent: the stored reading of the pushed post alone, marked stale. */
  readonly attention?: (itemId: string) => Promise<AttentionRead>;
  /** The shadow rule run beside the trigger (callout-shadow.ts): told every push, never posts. Absent: none. */
  readonly shadow?: Shadow;
}

export interface Sender {
  /** The deliverer's hook: appends, never waits, never throws. */
  onDelivered(kind: string, subject: string, facts: Facts): void;
  /** One pass of the sender's own loop. */
  tick(): Promise<void>;
  /** dry or live, and why. */
  mode(): { readonly live: boolean; readonly why: string };
  /** For the tests. */
  readonly queued: () => number;
}

const num = (v: unknown): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const ms = (v: unknown): number | null => (v instanceof Date ? v.getTime() : typeof v === 'string' ? Date.parse(v) : null);
const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 200);

/** Whether a delivered push is a PvP switch the shadow rule looks at (D04's PvP companion door); never called for real. */
export function shadowCallable(kind: string, facts: Facts): boolean {
  return kind === 'coin_launched' && facts['pvpSwitch'] === true && typeof facts['address'] === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(facts['address']);
}

/** Whether a delivered push may be called out at all: a public coin push with a coin; never the PvP follow-ups, which reach only the first push's people. */
export function callable(kind: string, facts: Facts): boolean {
  if (kind !== 'coin_launched') return false;
  if (facts['pvpSwitch'] === true || facts['pvpHeadsUp'] === true) return false;
  return typeof facts['address'] === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(facts['address']);
}

export function createSender(deps: SenderDeps): Sender {
  const P = deps.policy;
  const queue: Delivered[] = [];
  const watch = new Map<string, Watched>();
  const seenSubjects = new Set<string>();
  let lastSweepMs = 0;
  let sweptOnce = false;
  let lastWatchMs = 0;
  /** The watched coins' minute closes so far, by minute: read once, then only the newest minutes. */
  const closesBy = new Map<string, Map<number, number>>();
  let pausedUntilMs = 0;
  let live = deps.live !== null && !deps.forceDry;
  let liveWhy = deps.forceDry ? 'PUMP_CALLOUT_DRY_RUN is on' : deps.live === null ? 'no PUMP_CALLOUT_SECRET' : 'the board has not answered yet';
  let probed = false;
  let lastProbeMs = 0;
  const mode = () => ({ live: live && probed, why: liveWhy });

  function remember(subject: string): boolean {
    if (seenSubjects.has(subject)) return false;
    seenSubjects.add(subject);
    if (seenSubjects.size > 2_000) seenSubjects.delete(seenSubjects.values().next().value as string);
    return true;
  }

  function onDelivered(kind: string, subject: string, facts: Facts): void {
    try {
      if (!P.on) return;
      const shadowOnly = deps.shadow !== undefined && shadowCallable(kind, facts);
      if ((!callable(kind, facts) && !shadowOnly) || !remember(subject)) return;
      queue.push({ subject, facts, pushedMs: deps.now(), ...(shadowOnly ? { shadowOnly } : {}) });
      if (queue.length > MAX_QUEUE) queue.shift();
    } catch {
      /* Never into the deliverer. */
    }
  }

  /* ── reads ── */

  async function rowOf(address: string): Promise<string | null> {
    const [r] = await deps.db.query<{ status: string }>('select status from people.pump_callout where address = $1', [address]);
    return r?.status ?? null;
  }

  async function readingOf(address: string): Promise<Reading | null> {
    const [r] = await deps.db.query<{ v: unknown; cap: unknown; at: unknown }>(
      `select volume_1h_usd as v, market_cap_usd as cap, taken_at as at from public.market_reading
        where asset_key = $1 and taken_at > $2::timestamptz order by asset_key, taken_at desc limit 1`,
      [`solana:${address}`, new Date(deps.now() - P.atPush.readingMaxAgeMinutes * MINUTE_MS).toISOString()],
    );
    const at = r === undefined ? null : ms(r.at);
    return r === undefined || at === null ? null : { volume1hUsd: num(r.v), capUsd: num(r.cap), takenMs: at };
  }

  async function stopped(): Promise<boolean> {
    const r = await deps.db.query('select 1 from people.pipeline_seen where stream = $1 and key = $2', [STOP_STREAM, STOP_KEY]);
    return r.length > 0;
  }

  /**
   * The pushes of the last window, from people.alert by time: the net under a crash, and the watch after a restart.
   * The first sweep reaches back over the whole watch window; later ones only over the push moment's, since every
   * push since is already remembered.
   */
  async function sweep(): Promise<void> {
    const watchMin = wantsE19(P) ? P.e19.stair.withinMinutes : wantsConfirmation(P) ? P.confirmation.withinMinutes : 0;
    const windowMin = sweptOnce ? P.maxLateMinutes : Math.max(P.maxLateMinutes, watchMin);
    sweptOnce = true;
    const rows = await deps.db.query<{ subject: string; facts: unknown; at: unknown }>(
      `select distinct on (subject) subject, facts, at from people.alert
        where at > $1::timestamptz and kind = 'coin_launched' and delivery = 'push'
        order by subject, at limit 200`,
      [new Date(deps.now() - windowMin * MINUTE_MS).toISOString()],
    );
    for (const r of rows) {
      const facts = (typeof r.facts === 'string' ? JSON.parse(r.facts) : r.facts) as Facts;
      const at = ms(r.at);
      const shadowOnly = deps.shadow !== undefined && shadowCallable('coin_launched', facts);
      if (at === null || (!callable('coin_launched', facts) && !shadowOnly) || !remember(r.subject)) continue;
      queue.push({ subject: r.subject, facts, pushedMs: at, ...(shadowOnly ? { shadowOnly } : {}) });
    }
  }

  /* ── the day ── */

  const COUNTED = () => (mode().live ? ['bought', 'posted', 'unsure'] : ['dry_run']);

  async function day(): Promise<{ calledToday: number; lastCalledMs: number | null; itemsToday: Set<string> }> {
    const rows = await deps.db.query<{ item_id: string | null; claimed_at: unknown }>(
      `select item_id, claimed_at from people.pump_callout where claimed_at >= $1::timestamptz and status = any($2::text[]) order by claimed_at desc`,
      [new Date(utcDayStart(deps.now())).toISOString(), COUNTED()],
    );
    return { calledToday: rows.length, lastCalledMs: rows.length === 0 ? null : ms(rows[0]!.claimed_at), itemsToday: new Set(rows.flatMap((r) => (r.item_id === null ? [] : [r.item_id]))) };
  }

  async function recentTexts(): Promise<string[]> {
    const rows = await deps.db.query<{ text: string }>(`select text from people.pump_callout where text is not null and status = any($1::text[]) order by claimed_at desc limit 6`, [['dry_run', 'bought', 'posted', 'unsure']]);
    return rows.map((r) => r.text.split('\n')[0] ?? '');
  }

  /* ── the claim and its outcome ── */

  /** The reach columns of a claim or skip (store 0235): the count, its post, whether stale, when read; all null unread. */
  const reachCols = (d: Watched): unknown[] => {
    const a = d.attention ?? null;
    return [a?.views ?? null, a?.itemId ?? null, a === null ? null : a.stale, a?.readAtMs == null ? null : new Date(a.readAtMs).toISOString()];
  };

  async function claim(d: Watched, trigger: Trigger, triggerCapUsd: number | null): Promise<boolean> {
    const f = d.facts;
    const rows = await deps.db.query(
      `insert into people.pump_callout (address, subject, item_id, symbol, trigger, status, pushed_at, push_cap_usd, trigger_cap_usd,
                                        attention_views, attention_item, attention_stale, attention_read_at)
       values ($1, $2, $3, $4, $5, 'claimed', $6, $7, $8, $9, $10, $11, $12)
       on conflict (address) do update set status = 'claimed', trigger = excluded.trigger, reason = null, claimed_at = now(), trigger_cap_usd = excluded.trigger_cap_usd,
              attention_views = coalesce(excluded.attention_views, people.pump_callout.attention_views),
              attention_item = coalesce(excluded.attention_item, people.pump_callout.attention_item),
              attention_stale = coalesce(excluded.attention_stale, people.pump_callout.attention_stale),
              attention_read_at = coalesce(excluded.attention_read_at, people.pump_callout.attention_read_at)
         where people.pump_callout.status = 'skipped'
       returning 1`,
      [d.address, d.subject, typeof f['item'] === 'string' ? f['item'] : null, typeof f['symbol'] === 'string' ? f['symbol'] : null, trigger, new Date(d.pushedMs).toISOString(), num(f['mcUsd']), triggerCapUsd, ...reachCols(d)],
    );
    return rows.length > 0;
  }

  async function settle(address: string, status: string, fields: { reason?: string | null; text?: string | null; source?: string | null; buy?: string | null; calloutId?: string | null; error?: string | null }): Promise<void> {
    await deps.db.query(
      `update people.pump_callout set status = $2, reason = coalesce($3, reason), text = coalesce($4, text), text_source = coalesce($5, text_source),
              buy_signature = coalesce($6, buy_signature), callout_id = coalesce($7, callout_id), error = coalesce($8, error),
              done_at = case when $2 in ('claimed', 'bought') then done_at else now() end
        where address = $1`,
      [address, status, fields.reason ?? null, fields.text ?? null, fields.source ?? null, fields.buy ?? null, fields.calloutId ?? null, fields.error ?? null],
    );
  }

  /** A coin the rule said no to, written as skipped (a later trigger may still claim it). */
  async function skip(d: Watched, trigger: Trigger, why: string): Promise<void> {
    const f = d.facts;
    await deps.db.query(
      `insert into people.pump_callout (address, subject, item_id, symbol, trigger, status, reason, pushed_at, push_cap_usd, done_at,
                                        attention_views, attention_item, attention_stale, attention_read_at)
       values ($1, $2, $3, $4, $5, 'skipped', $6, $7, $8, now(), $9, $10, $11, $12) on conflict (address) do nothing`,
      [d.address, d.subject, typeof f['item'] === 'string' ? f['item'] : null, typeof f['symbol'] === 'string' ? f['symbol'] : null, trigger, why, new Date(d.pushedMs).toISOString(), num(f['mcUsd']), ...reachCols(d)],
    );
  }

  /* ── the words ── */

  async function calloutFacts(d: Watched, reading: Reading | null, confirm: { capUsd: number; fromCapUsd: number } | null): Promise<CalloutFacts> {
    const f = d.facts;
    const item = typeof f['item'] === 'string' ? f['item'] : null;
    let link: string | null = null;
    let views = num(f['views']);
    let postAgeMinutes: number | null = null;
    let handle = typeof f['author'] === 'string' && f['author'] !== '' ? f['author'] : null;
    let excerpt = typeof f['excerpt'] === 'string' ? f['excerpt'] : '';
    const nowMs = deps.now();
    if (item !== null) {
      const [r] = await deps.db.query<{ source: string; id: string; posted: unknown; reach: unknown; handle: string | null; body: string }>(
        `select i.source, i.source_item_id as id, coalesce(i.posted_at, i.first_seen_at) as posted, i.body,
                greatest((i.counters->'reach'->>'value')::float8, (select ob.value::float8 from public.observation ob where ob.item_id = i.item_id and ob.kind = 'reach' order by ob.captured_at desc limit 1)) as reach,
                a.handle
           from public.item i left join public.author a on a.author_key = i.author_key where i.item_id = $1`,
        [item],
      );
      if (r !== undefined) {
        handle = handle ?? (r.handle === null ? null : `@${r.handle}`);
        if (r.source === 'x' && /^\d+$/.test(r.id)) link = `x.com/i/status/${r.id}`;
        else if (r.source === 'tiktok' && r.handle !== null && /^\d+$/.test(r.id)) link = `tiktok.com/@${r.handle}/video/${r.id}`;
        const posted = ms(r.posted);
        postAgeMinutes = posted === null ? null : (nowMs - posted) / MINUTE_MS;
        /* The post's real reach when it was read at the push (attention.ts), else what the push carried, else stored. */
        views = d.attention?.views ?? views ?? num(r.reach);
        if (excerpt === '') excerpt = r.body.slice(0, 400);
      }
    }
    const [asset] = await deps.db.query<{ minted: unknown }>(`select minted_at as minted from public.asset where chain = 'solana' and address = $1`, [d.address]);
    const minted = ms(asset?.minted);
    const a = d.attention ?? null;
    const at = (h: string | null): string | null => (h === null || h === '' ? null : h.startsWith('@') ? h : `@${h}`);
    return {
      symbol: typeof f['symbol'] === 'string' ? f['symbol'] : '',
      author: at(handle),
      excerpt,
      link,
      views: a?.views ?? views,
      viewsOfOriginal: a !== null && a.original,
      originalAuthor: a !== null && a.original ? at(a.handle) : null,
      postAgeMinutes,
      coinAgeMinutes: minted === null ? null : (nowMs - minted) / MINUTE_MS,
      volume1hUsd: reading?.volume1hUsd ?? null,
      fromCapUsd: confirm?.fromCapUsd ?? null,
      fromMinutesAgo: confirm === null ? null : (nowMs - d.pushedMs) / MINUTE_MS,
      capNowUsd: confirm?.capUsd ?? null,
    };
  }

  /* ── live steps ── */

  async function pause(reason: string, code: string): Promise<void> {
    pausedUntilMs = deps.now() + P.pauseMinutes * MINUTE_MS;
    deps.log('error', 'pump callout: paused', { reason, code, minutes: P.pauseMinutes });
    await deps.alarm('callout', { state: 'down', reason: `${reason} (${code}); paused ${P.pauseMinutes} min` }).catch(() => undefined);
  }

  async function stop(code: string): Promise<void> {
    await deps.db.query('insert into people.pipeline_seen (stream, key) values ($1, $2) on conflict do nothing', [STOP_STREAM, STOP_KEY]);
    deps.log('error', 'pump callout: stopped until the owner resumes it', { code });
    await deps.alarm('callout', { state: 'down', reason: `the account is restricted (${code}); stopped until resumed` }).catch(() => undefined);
  }

  async function waitLanded(chain: Chain, signature: string): Promise<boolean | null> {
    for (let waited = 0; waited < LAND_WAIT_MS; waited += LAND_CHECK_MS) {
      await deps.sleep(LAND_CHECK_MS);
      try {
        const tx = await chain.landed(signature);
        if (tx !== null) return tx.ok;
      } catch {
        /* not an answer; look again */
      }
    }
    return null;
  }

  async function goLive(d: Watched, text: string): Promise<void> {
    const L = deps.live!;
    const sol = await L.chain.solBalance(L.key.address).catch(() => null);
    if (sol === null || sol < P.minWalletSol) {
      await settle(d.address, 'failed', { error: sol === null ? 'wallet balance unreadable' : `wallet has ${sol.toFixed(4)} SOL` });
      if (sol !== null) await pause('the callout wallet is low', `${sol.toFixed(4)} SOL`);
      return;
    }
    const first = await L.board.eligibility(d.address);
    if (first.kind === 'already') return settle(d.address, 'refused', { error: 'already called by this account' });
    if (first.kind === 'restricted') {
      await settle(d.address, 'refused', { error: first.code });
      return stop(first.code);
    }
    if (first.kind === 'rate_limited') {
      await settle(d.address, 'refused', { error: first.code });
      return pause('the board is limiting calls', first.code);
    }
    if (first.kind === 'other') return settle(d.address, 'failed', { error: `eligibility: ${first.code}` });
    if (first.kind === 'not_holding') {
      let signature: string;
      try {
        const unsigned = await L.trader.build(d.address, L.key.address, BigInt(Math.round(P.buySol * LAMPORTS)), P.slippageBps);
        signature = await L.trader.send(signAsPayer(unsigned, L.key));
      } catch (e) {
        return settle(d.address, 'failed', { error: `buy: ${errText(e)}` });
      }
      /* From here money is spent: the row says bought before anything else can fail. */
      await settle(d.address, 'bought', { buy: signature });
      const landed = await waitLanded(L.chain, signature);
      if (landed === false) return settle(d.address, 'failed', { error: 'the buy failed on chain' });
      let seen = false;
      let waited = 0;
      for (const s of HOLD_CHECKS_S) {
        if (waited + s > P.holdWaitSeconds) break;
        await deps.sleep(s * 1000);
        waited += s;
        const e = await L.board.eligibility(d.address).catch((err: unknown) => ({ kind: 'other' as const, code: errText(err) }));
        if (e.kind === 'eligible') {
          seen = true;
          break;
        }
        if (e.kind === 'already') return settle(d.address, 'refused', { error: 'already called by this account' });
        if (e.kind === 'restricted') return stop(e.code);
        if (e.kind === 'rate_limited') return pause('the board is limiting calls', e.code);
      }
      if (!seen) return settle(d.address, 'bought', { error: `the board did not see the position in ${P.holdWaitSeconds}s` });
    }
    const out = await L.board.create(d.address, text);
    deps.log(out.kind === 'posted' ? 'info' : 'error', 'pump callout: posted', { address: d.address, outcome: out.kind, ...(out.kind === 'posted' ? { calloutId: out.calloutId } : 'code' in out ? { code: out.code } : {}), text });
    if (out.kind === 'posted') return settle(d.address, 'posted', { calloutId: out.calloutId });
    if (out.kind === 'already') return settle(d.address, 'refused', { error: 'already called by this account' });
    if (out.kind === 'unsure') return settle(d.address, 'unsure', { error: out.code });
    await settle(d.address, 'refused', { error: out.code });
    if (out.kind === 'restricted') return stop(out.code);
    if (out.kind === 'rate_limited') return pause('the board is limiting calls', out.code);
  }

  /* ── one coin, from its trigger to its outcome ── */

  async function work(d: Watched, trigger: Trigger, reading: Reading | null, confirm: { capUsd: number; fromCapUsd: number } | null): Promise<void> {
    if (!(await claim(d, trigger, confirm?.capUsd ?? reading?.capUsd ?? null))) return;
    try {
      const itemId = typeof d.facts['item'] === 'string' ? d.facts['item'] : null;
      const rule = dayRule(await day(), itemId, deps.now(), P);
      if (!rule.ok) return settle(d.address, 'skipped', { reason: rule.why });
      const facts = await calloutFacts(d, reading, confirm);
      if (sensitiveTopic(facts.excerpt)) return settle(d.address, 'skipped', { reason: 'topic never called out' });
      /* A call decided at the push goes out fast: a short wait, and the plain words if the model is slow. */
      const fast = AT_PUSH_TRIGGERS.has(trigger);
      await deps.sleep(jitterMs(P, deps.random(), fast));
      const rewrite = deps.rewrite === null || !fast ? deps.rewrite : { ...deps.rewrite, timeoutMs: Math.min(deps.rewrite.timeoutMs, P.atPushRewriteMs) };
      const composed = await composeText(facts, await recentTexts(), P.maxChars, rewrite);
      if (composed === 'skip') return settle(d.address, 'skipped', { reason: 'topic never called out (rewrite)' });
      if (composed === null) return settle(d.address, 'failed', { error: 'no text passed the check' });
      if (!mode().live) {
        await settle(d.address, 'dry_run', { text: composed.text, source: composed.source });
        deps.log('info', 'pump callout (dry run): would post', { address: d.address, symbol: facts.symbol, trigger, source: composed.source, ...(composed.why === null ? {} : { rewriteRefused: composed.why }), why: liveWhy, text: composed.text });
        return;
      }
      await settle(d.address, 'claimed', { text: composed.text, source: composed.source });
      await goLive(d, composed.text);
    } catch (e) {
      deps.log('error', 'pump callout: failed', { address: d.address, err: errText(e) });
      /* Only a row not yet bought may be called failed here: a bought one keeps its signature and status. */
      await deps.db.query(`update people.pump_callout set status = 'failed', error = $2, done_at = now() where address = $1 and status = 'claimed'`, [d.address, errText(e)]).catch(() => undefined);
    }
  }

  /* ── the probe that turns live on ── */

  async function probe(): Promise<void> {
    if (deps.live === null || deps.forceDry || probed || deps.now() - lastProbeMs < 10 * MINUTE_MS) return;
    lastProbeMs = deps.now();
    const [r] = await deps.db.query<{ address: string }>(`select facts->>'address' as address from people.alert where at > now() - interval '2 days' and kind = 'coin_launched' and delivery = 'push' and facts ? 'address' order by at desc limit 1`);
    if (r === undefined) return;
    try {
      const e = await deps.live.board.eligibility(r.address);
      if (e.kind === 'eligible' || e.kind === 'not_holding' || e.kind === 'already') {
        probed = true;
        liveWhy = 'live';
        deps.log('info', 'pump callout: the board answered for the account; live', { wallet: deps.live.key.address, answer: e.kind });
      } else {
        liveWhy = `the board answered ${e.kind} ${'code' in e ? e.code : ''}`.trim();
        deps.log('error', 'pump callout: staying dry', { why: liveWhy });
      }
    } catch (err) {
      liveWhy = `the board could not be read: ${errText(err)}`;
      deps.log('error', 'pump callout: staying dry', { why: liveWhy });
    }
  }

  /* ── the post's real reach, and the e19 doors' view of the push ── */

  /** The newest stored count of the pushed post alone: the fallback when the walk itself could not be read. */
  async function storedReach(item: string): Promise<Attention | null> {
    const [r] = await deps.db.query<{ reach: unknown; posted: unknown; handle: string | null }>(
      `select greatest((i.counters->'reach'->>'value')::float8, (select ob.value::float8 from public.observation ob where ob.item_id = i.item_id and ob.kind = 'reach' order by ob.captured_at desc limit 1)) as reach,
              coalesce(i.posted_at, i.first_seen_at) as posted, a.handle
         from public.item i left join public.author a on a.author_key = i.author_key where i.item_id = $1`,
      [item],
    );
    const v = num(r?.reach);
    return r === undefined || v === null ? null : { views: v, itemId: item, handle: r.handle, postedMs: ms(r.posted), readAtMs: null, stale: true, original: false };
  }

  /** The post's real reach when a push is taken at its moment (attention.ts); never throws, never 0 for unknown. */
  async function attentionFor(d: Watched): Promise<Attention | null> {
    const item = typeof d.facts['item'] === 'string' ? d.facts['item'] : null;
    if (item === null) return null;
    const started = deps.now();
    try {
      if (deps.attention === undefined) return await storedReach(item);
      const r = await deps.attention(item);
      const a = r.attention;
      deps.log('info', 'pump callout: post reach read', {
        address: d.address,
        item,
        views: a?.views ?? null,
        from: a?.itemId ?? null,
        original: a?.original ?? null,
        stale: a?.stale ?? null,
        asked: r.asked,
        answered: r.answered,
        ...(r.why === null ? {} : { why: r.why }),
        ms: deps.now() - started,
      });
      return a;
    } catch (e) {
      deps.log('error', 'pump callout: the post reach walk failed; the stored count', { address: d.address, item, err: errText(e) });
      return storedReach(item).catch(() => null);
    }
  }

  /** What the e19 doors know of the push at its moment: fresh, lane, the ticker's crowd, the high before it. */
  async function momentOf(d: Watched): Promise<PushMoment> {
    const f = d.facts;
    const item = typeof f['item'] === 'string' ? f['item'] : null;
    const symbol = typeof f['symbol'] === 'string' ? f['symbol'].trim() : '';
    const capUsd = num(f['mcUsd']);
    const pushedAt = new Date(d.pushedMs);
    const [seen] = await deps.db.query<{ coin: boolean; post: boolean; model: boolean }>(
      `select exists(select 1 from people.alert where kind = 'coin_launched' and coalesce(delivery, '') <> 'refused' and delivery = 'push'
                       and coalesce(nullif(facts ->> 'address', ''), subject) = $1 and at > $2::timestamptz and at < $3::timestamptz) as coin,
              ($4::text is not null and exists(select 1 from people.alert where kind = 'coin_launched' and delivery = 'push'
                       and at > $2::timestamptz and at < $5::timestamptz and facts ->> 'item' = $4)) as post,
              exists(select 1 from internal.model_push where address = $1 and pushed_at between $6::timestamptz and $7::timestamptz) as model`,
      [
        d.address,
        new Date(d.pushedMs - P.e19.freshDays * 86_400_000).toISOString(),
        new Date(d.pushedMs - FANOUT_MS).toISOString(),
        item,
        new Date(utcDayStart(d.pushedMs)).toISOString(),
        new Date(d.pushedMs - MODEL_NEAR_MS).toISOString(),
        new Date(d.pushedMs + MODEL_NEAR_MS).toISOString(),
      ],
    );
    const [same] = symbol === ''
      ? [undefined]
      : await deps.db.query<{ n: unknown }>(
          `select count(*) as n from public.asset where chain = 'solana' and upper(symbol) = upper($1)
             and minted_at > $2::timestamptz - interval '24 hours' and minted_at <= $2::timestamptz and first_seen_at <= $2::timestamptz`,
          [symbol, pushedAt.toISOString()],
        );
    const before = await deps.db.query<{ bucket: unknown; c: unknown }>('select bucket, c from public.push_candle_minutes($1::text[], $2::timestamptz)', [
      [d.address],
      new Date(d.pushedMs - (P.e19.social.priorHighMinutes + 1) * MINUTE_MS).toISOString(),
    ]);
    const closes = before.flatMap((r) => {
      const b = ms(r.bucket);
      const c = num(r.c);
      return b === null || c === null ? [] : [{ bucketMs: b, c }];
    });
    const a = d.attention ?? null;
    return {
      fresh: seen !== undefined && !seen.coin && !seen.post,
      capUsd,
      lane: laneOf(f, seen?.model === true),
      views: a?.views ?? null,
      viewsPostAgeMinutes: a === null || a.postedMs === null ? null : (d.pushedMs - a.postedMs) / MINUTE_MS,
      sameSymbol24h: same === undefined ? null : num(same.n),
      priorHighCapUsd: priorHighCapUsd(closes, d.pushedMs, capUsd, P),
      makerVolume1hUsd: num(f['volume1hUsd']),
    };
  }

  /** Hands a push to the shadow rule; its failure is logged and never stops the real callout. */
  async function toShadow(d: Watched): Promise<void> {
    if (deps.shadow === undefined) return;
    try {
      const m = d.moment ?? (await momentOf(d));
      d.moment = m;
      const f = d.facts;
      deps.shadow.take({
        ...m,
        lane: d.shadowOnly === true ? 'pvp_switch' : m.lane,
        address: d.address,
        subject: d.subject,
        itemId: typeof f['item'] === 'string' ? f['item'] : null,
        symbol: typeof f['symbol'] === 'string' ? f['symbol'] : null,
        pushedMs: d.pushedMs,
        rivals: num(f['rivals']),
      });
    } catch (e) {
      deps.log('error', 'pump callout shadow: the push could not be taken', { address: d.address, err: errText(e) });
    }
  }

  /** One push under e19: the two doors at its moment, then the staircase watch, else skipped with the reason. */
  async function takeE19(d: Watched, status: string | null): Promise<void> {
    const m = d.moment ?? (await momentOf(d));
    d.moment = m;
    let why: string;
    if (status !== null) why = 'judged at the push already';
    else if (deps.now() - d.pushedMs > P.maxLateMinutes * MINUTE_MS) why = 'too late for the push moment';
    else {
      const v = e19AtPush(m, P);
      if (v.ok) {
        if (v.notes.includes(VIRAL_EXEMPT)) {
          deps.log('info', 'pump callout: viral exemption from the run-before screen', {
            address: d.address,
            symbol: d.facts['symbol'] ?? null,
            views: m.views,
            capUsd: m.capUsd,
            viewsPerCapUsd: m.views !== null && m.capUsd !== null ? Math.round(m.views / m.capUsd) : null,
            priorHighCapUsd: m.priorHighCapUsd === null ? null : Math.round(m.priorHighCapUsd),
            from: d.attention?.itemId ?? null,
            original: d.attention?.original ?? null,
            stale: d.attention?.stale ?? null,
          });
        }
        deps.log('info', 'pump callout: e19 door', { address: d.address, door: v.door, capUsd: m.capUsd, views: m.views, from: d.attention?.itemId ?? null, stale: d.attention?.stale ?? null, ...(v.notes.length === 0 ? {} : { notes: v.notes }) });
        await work(d, v.door, null, null);
        return;
      }
      why = v.why;
    }
    if (e19Watches(m, P) && deps.now() - d.pushedMs <= P.e19.stair.withinMinutes * MINUTE_MS) {
      if (watch.size < MAX_WATCH) watch.set(d.address, d);
      deps.log('info', 'pump callout: watching for the staircase', { address: d.address, lane: m.lane, atPush: why });
    } else if (status === null) await skip(d, 'social', why);
  }

  /** The watched coins' closes: the first read from just before the push, then only the newest minutes. */
  async function watchedCloses(): Promise<Map<string, Close[]>> {
    const since = Math.min(
      ...[...watch.values()].map((w) => {
        const known = closesBy.get(w.address);
        const last = known === undefined || known.size === 0 ? null : Math.max(...known.keys());
        return last === null ? w.pushedMs - (wantsE19(P) ? (P.e19.social.priorHighMinutes + 1) : 3) * MINUTE_MS : last - 2 * MINUTE_MS;
      }),
    );
    const rows = await deps.db.query<{ address: string; bucket: unknown; c: unknown }>('select address, bucket, c from public.push_candle_minutes($1::text[], $2::timestamptz)', [[...watch.keys()], new Date(since).toISOString()]);
    for (const r of rows) {
      const b = ms(r.bucket);
      const c = num(r.c);
      if (b === null || c === null) continue;
      const m = closesBy.get(r.address) ?? new Map<number, number>();
      m.set(b, c);
      closesBy.set(r.address, m);
    }
    const out = new Map<string, Close[]>();
    for (const a of watch.keys()) out.set(a, [...(closesBy.get(a) ?? new Map<number, number>()).entries()].map(([bucketMs, c]) => ({ bucketMs, c })));
    return out;
  }

  async function tick(): Promise<void> {
    if (!P.on) return;
    if (deps.now() < pausedUntilMs) return;
    if (await stopped()) return;
    await probe();
    if (deps.now() - lastSweepMs >= SWEEP_EVERY_MS) {
      lastSweepMs = deps.now();
      await sweep();
    }
    /* New pushes: the post's real reach read once, then judged at the push, or put on the watch. */
    while (queue.length > 0) {
      const next = queue.shift()!;
      const d: Watched = { ...next, address: next.facts['address'] as string };
      if (d.shadowOnly === true) {
        await toShadow(d);
        continue;
      }
      const status = await rowOf(d.address);
      if (status === null && deps.now() - d.pushedMs <= P.maxLateMinutes * MINUTE_MS) d.attention = await attentionFor(d);
      /* The shadow rule sees every push, whatever the real trigger already did with it. */
      await toShadow(d);
      if (status !== null && status !== 'skipped') continue;
      if (wantsE19(P)) {
        await takeE19(d, status);
        continue;
      }
      let atPushWhy: string | null = null;
      if (wantsAtPush(P) && status === null) {
        if (deps.now() - d.pushedMs > P.maxLateMinutes * MINUTE_MS) atPushWhy = 'too late for the push moment';
        else {
          const reading = await readingOf(d.address);
          const v = atPushRule(reading, deps.now(), P);
          if (v.ok) {
            await work(d, 'at_push', reading, null);
            continue;
          }
          atPushWhy = v.why;
        }
      }
      if (wantsConfirmation(P) && deps.now() - d.pushedMs <= P.confirmation.withinMinutes * MINUTE_MS) {
        if (watch.size < MAX_WATCH) watch.set(d.address, d);
      } else if (atPushWhy !== null) await skip(d, 'at_push', atPushWhy);
    }
    /* The watch: our own closes since each watched push, read at most every WATCH_EVERY_MS. */
    if (deps.now() - lastWatchMs < WATCH_EVERY_MS) return;
    lastWatchMs = deps.now();
    if (deps.shadow !== undefined) {
      try {
        await deps.shadow.step();
      } catch (e) {
        deps.log('error', 'pump callout shadow: pass failed', { err: errText(e) });
      }
    }
    if (watch.size === 0) return;
    const closes = await watchedCloses();
    const trigger: Trigger = wantsE19(P) ? 'stair' : 'confirmation';
    for (const w of [...watch.values()]) {
      const mine = closes.get(w.address) ?? [];
      const v: Confirmation = wantsE19(P) ? e19Stair(mine, w.pushedMs, num(w.facts['mcUsd']), deps.now(), P) : confirmationRule(mine, w.pushedMs, num(w.facts['mcUsd']), deps.now(), P);
      if (v.kind === 'wait') continue;
      watch.delete(w.address);
      closesBy.delete(w.address);
      if (v.kind === 'expired') {
        await skip(w, trigger, v.why);
        continue;
      }
      const now = await rowOf(w.address);
      if (now !== null && now !== 'skipped') continue;
      deps.log('info', 'pump callout: confirmed', { address: w.address, trigger, multiple: Number(v.multiple.toFixed(2)), fromCapUsd: Math.round(v.fromCapUsd), capUsd: Math.round(v.capUsd) });
      await work(w, trigger, await readingOf(w.address), { capUsd: v.capUsd, fromCapUsd: v.fromCapUsd });
    }
  }

  return { onDelivered, tick, mode, queued: () => queue.length };
}

/* ── the trade service and the chain, as the sender uses them ───────────── */

/** The trade service's public quote and build (the Buy sheet's own path), then its send. */
export function tradeServiceTrader(tradeUrl: string, fetchFn: typeof globalThis.fetch, timeoutMs: number): Trader {
  const call = async (path: string, init?: RequestInit): Promise<Record<string, unknown>> => {
    const res = await fetchFn(`${tradeUrl}${path}`, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) throw new Error(`${path.split('?')[0]} ${res.status} ${typeof body['error'] === 'string' ? body['error'] : ''}`.trim());
    return body;
  };
  return {
    async build(mint, wallet, lamports, slippageBps) {
      const q = await call(`/quote?${new URLSearchParams({ mint, side: 'buy', amount: lamports.toString(), wallet, slippageBps: String(slippageBps) })}`);
      const b = await call('/build', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ quote: q['quote'], wallet }) });
      if (typeof b['transaction'] !== 'string') throw new Error('no transaction built');
      return b['transaction'];
    },
    async send(signed) {
      const s = await call('/send', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ transaction: signed }) });
      if (typeof s['signature'] !== 'string') throw new Error('no signature');
      return s['signature'];
    },
  };
}

/** The wallet's SOL from the chain's RPC (getBalance). */
export async function solBalanceOf(rpcUrl: string, fetchFn: typeof globalThis.fetch, address: string): Promise<number | null> {
  const res = await fetchFn(rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getBalance', params: [address, { commitment: 'confirmed' }] }), signal: AbortSignal.timeout(8_000) });
  const body = (await res.json()) as { result?: { value?: unknown } };
  const v = num(body.result?.value);
  return v === null ? null : v / LAMPORTS;
}

