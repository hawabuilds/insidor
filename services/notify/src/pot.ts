/**
 * THE POT, DECIDED HERE (the owner, 2026-11-28, the hackathon feature: "put some funds into a pot …
 * it uses amounts that you can previously set to instantly buy those tokens [we push] … and it will
 * sell as soon as it hits that sell target"). Store 0199; Policy.notify.pot; executed by
 * services/trade pot.ts, which builds, simulates and sends what this file decides.
 *
 *   GET  /pot/config     { allowed, mode, signerId, policyId, choices, perDay }
 *   GET  /pot            { pot | null, positions, today }
 *   PUT  /pot/wallet     { address }   register the pot after the phone made it and added our signer
 *   PUT  /pot            { isOn, buyLamports, maxCapUsd, slippageBps, rungs }
 *
 * THREE STEPS, EACH ITS OWN CLAIM, SO NOTHING IS EVER BOUGHT OR SOLD TWICE:
 *
 *   1. claimPotBuys — called by launch.ts in the same pass that queues a coin push: one `claimed`
 *      row per pot that is on (people.pot_buy, primary key person + coin), with the cap the push says.
 *   2. runPotBuys — every `buyLoopMs`: each claim is moved to `sent` by one UPDATE that only one
 *      process can win, THEN the trade service is asked. A crash after that leaves `sent` with no
 *      transaction and it is never retried: a lost buy, never a second one.
 *   3. runPotSells — every `sellLoopMs`: each held coin's cap on our own trades against its entry;
 *      a rung reached is claimed (people.pot_sell, primary key person + coin + rung), then sold.
 *
 * ★ FACTS, NOT GUESSES. A rung is judged only on a price from our own trades at most `priceFreshMs`
 * old: no fresh trade is no price, and nothing is sold on it — never a fall to zero. A buy skipped
 * says why in plain words (over your cap, pot empty, daily limit), and the phone shows that reason.
 *
 * ★ WHO MAY: owner only while `ownerOnly` (auto-buy.ts `isOwner`), plus the accounts in `alsoWallets`, and the pot wallet is checked with
 * the wallet provider when it is registered: it must be the caller's own, not their main wallet, and
 * carry our signer. The address in the request is never trusted alone.
 *
 * What breaks if changed carelessly: moving the `sent` update after the trade call reopens a double
 * buy on a restart; judging a rung on `public.market_reading` sells on a dead coin's repeated last
 * price (push-quality 2026-11-25).
 */

import type { NotifyPolicy, OwnerPolicy, PotPolicy } from '@insidor/contracts/policy.ts';
import type { Person } from '@insidor/contracts/ports/people.ts';
import { DEFAULT_POLICY } from '@insidor/contracts';

import { isOwner } from './auto-buy.ts';
import type { Db } from './deliver.ts';
import { json, type Reply } from './http.ts';

const LAMPORTS = 1_000_000_000;
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export interface Rung {
  readonly kind: 'x' | 'pct';
  readonly at: number;
  readonly sellPct: number;
}

export interface PotSettings {
  readonly isOn: boolean;
  readonly buyLamports: number;
  readonly maxCapUsd: number | null;
  readonly slippageBps: number;
  readonly rungs: readonly Rung[];
}

export interface Pot extends PotSettings {
  readonly address: string;
}

/** The pot's environment: the trade service and its secret, the wallet provider, our signer and its policy. */
export interface PotEnv {
  readonly tradeUrl: string | null;
  readonly secret: string | null;
  readonly signerId: string | null;
  readonly policyId: string | null;
  /** The provider's list of a person's wallets with the signers on each; null: not configured. */
  readonly userWallets: ((userId: string) => Promise<readonly { readonly id: string; readonly address: string; readonly signers: readonly string[] }[]>) | null;
  /** How many of a coin a wallet holds, in base units, from the chain; null: could not read. */
  readonly tokenBalance: ((owner: string, mint: string) => Promise<bigint | null>) | null;
  readonly fetch: typeof globalThis.fetch;
  readonly log: (msg: string, f: Record<string, unknown>) => void;
}

/** No pot configured: every route that needs the server's side says so; nothing trades. */
export const NO_POT: PotEnv = { tradeUrl: null, secret: null, signerId: null, policyId: null, userWallets: null, tokenBalance: null, fetch: globalThis.fetch, log: () => undefined };

export const minLamports = (p: PotPolicy): number => Math.round(Math.min(...p.amountChoicesSol) * LAMPORTS);
export const maxLamports = (p: PotPolicy): number => Math.round(p.maxBuySol * LAMPORTS);

/** A rung's target as a multiple of the entry cap: "x" 2 is 2, "pct" 60 is 1.6. */
export const rungMultiple = (r: Rung): number => (r.kind === 'x' ? r.at : 1 + r.at / 100);

/** The sheet's rungs checked against the policy; a reason when refused. Sorted by target, lowest first. */
export function readRungs(v: unknown, p: PotPolicy): { rungs: readonly Rung[] } | { refused: string } {
  if (!Array.isArray(v)) return { refused: 'Add a take-profit rule.' };
  if (v.length === 0) return { refused: 'Add a take-profit rule.' };
  if (v.length > p.maxRungs) return { refused: `At most ${p.maxRungs} take-profit rules.` };
  const rungs: Rung[] = [];
  for (const raw of v) {
    const r = (raw ?? {}) as Record<string, unknown>;
    const kind = r['kind'] === 'x' || r['kind'] === 'pct' ? r['kind'] : null;
    const at = typeof r['at'] === 'number' && Number.isFinite(r['at']) ? r['at'] : null;
    const sellPct = typeof r['sellPct'] === 'number' && Number.isInteger(r['sellPct']) ? r['sellPct'] : null;
    if (kind === null || at === null || sellPct === null) return { refused: 'A take-profit rule is incomplete.' };
    const bound = kind === 'x' ? p.rungX : p.rungPct;
    if (at < bound.min || at > bound.max) return { refused: kind === 'x' ? `A multiple must be ${bound.min}x to ${bound.max}x.` : `A gain must be +${bound.min}% to +${bound.max}%.` };
    if (sellPct < 1 || sellPct > 100) return { refused: 'Each rule sells 1% to 100%.' };
    rungs.push({ kind, at, sellPct });
  }
  if (rungs.reduce((s, r) => s + r.sellPct, 0) > 100) return { refused: 'The rules sell more than 100% together.' };
  rungs.sort((a, b) => rungMultiple(a) - rungMultiple(b));
  for (let i = 1; i < rungs.length; i++) if (rungMultiple(rungs[i]!) === rungMultiple(rungs[i - 1]!)) return { refused: 'Two rules have the same target.' };
  return { rungs };
}

/** The pot sheet's body checked against the policy, never trusted. */
export function readPotSettings(body: unknown, p: PotPolicy): { settings: PotSettings } | { refused: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b['isOn'] !== 'boolean') return { refused: 'Say whether the pot is on.' };
  const lamports = typeof b['buyLamports'] === 'number' && Number.isInteger(b['buyLamports']) ? b['buyLamports'] : null;
  if (lamports === null || lamports < minLamports(p)) return { refused: `Each buy is at least ${Math.min(...p.amountChoicesSol)} SOL.` };
  if (lamports > maxLamports(p)) return { refused: `At most ${p.maxBuySol} SOL a buy while the pot is being tested.` };
  const cap = b['maxCapUsd'] === null ? null : typeof b['maxCapUsd'] === 'number' && b['maxCapUsd'] > 0 && Number.isFinite(b['maxCapUsd']) ? b['maxCapUsd'] : undefined;
  if (cap === undefined) return { refused: 'Choose a market cap limit.' };
  const slippage = typeof b['slippageBps'] === 'number' && p.slippageChoicesBps.includes(b['slippageBps']) ? b['slippageBps'] : null;
  if (slippage === null) return { refused: 'Choose a slippage.' };
  const rungs = readRungs(b['rungs'], p);
  if ('refused' in rungs) return rungs;
  return { settings: { isOn: b['isOn'], buyLamports: lamports, maxCapUsd: cap, slippageBps: slippage, rungs: rungs.rungs } };
}

/**
 * The rungs due now, by index: reached by the cap now against the entry, and not yet claimed. Empty
 * without a fresh price or an entry: an unknown is never a trigger.
 */
export function dueRungs(rungs: readonly Rung[], entryCapUsd: number | null, capNowUsd: number | null, claimed: ReadonlySet<number>): readonly number[] {
  if (entryCapUsd === null || capNowUsd === null || entryCapUsd <= 0) return [];
  const m = capNowUsd / entryCapUsd;
  return rungs.flatMap((r, i) => (!claimed.has(i) && m >= rungMultiple(r) ? [i] : []));
}

/**
 * How many tokens a rung sells: its share of what was bought, never more than the wallet holds; and
 * everything held when this rung brings the sold share to 100%, so no dust is left behind.
 */
export function sellTokens(tokensIn: bigint, balance: bigint, rungs: readonly Rung[], i: number): bigint {
  const upTo = rungs.slice(0, i + 1).reduce((s, r) => s + r.sellPct, 0);
  if (upTo >= 100) return balance;
  const share = (tokensIn * BigInt(rungs[i]?.sellPct ?? 0)) / 100n;
  return share < balance ? share : balance;
}

/* ── the push's side ───────────────────────────────────────────────────────────────────────── */

/**
 * One claim per pot that is on, for a coin push queued this pass (launch.ts). `everyPickOnly`: the
 * every-pick push, which reaches only people who switched it on, so only their pots buy it.
 */
export async function claimPotBuys(db: Db, p: PotPolicy, c: { readonly address: string; readonly symbol: string; readonly itemId: string | null; readonly capUsd: number | null; readonly everyPickOnly: boolean }): Promise<number> {
  if (!p.on) return 0;
  const rows = await db.query<{ n: number }>(
    `with q as (
       insert into people.pot_buy (user_id, mint, symbol, item_id, wallet, outcome, entry_cap_usd)
       select pt.user_id, $1, $2, $3, pt.wallet, 'claimed', $4 from people.pot pt
        where pt.is_on and (not $5::boolean or exists (select 1 from people.alert_prefs a where a.user_id = pt.user_id and a.prefs -> 'on' ->> 'everyPick' = 'true'))
       on conflict (user_id, mint) do nothing returning 1)
     select count(*)::int as n from q`,
    [c.address, c.symbol || null, c.itemId, c.capUsd, c.everyPickOnly],
  );
  return rows[0]?.n ?? 0;
}

/* ── the buyer ─────────────────────────────────────────────────────────────────────────────── */

interface TradeReply { signature?: string; landed?: boolean | null; tokens?: string | null; expectedOut?: string; error?: string; refusal?: string }

async function trade(env: PotEnv, body: Record<string, unknown>): Promise<{ ok: true; r: TradeReply } | { ok: false; why: string }> {
  if (env.tradeUrl === null || env.secret === null) return { ok: false, why: 'Pot trading is not set up on the server.' };
  try {
    const res = await env.fetch(`${env.tradeUrl}/pot/trade`, { method: 'POST', headers: { authorization: `Bearer ${env.secret}`, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) });
    const r = (await res.json().catch(() => ({}))) as TradeReply;
    if (!res.ok) return { ok: false, why: plainRefusal(r.refusal, r.error) };
    return { ok: true, r };
  } catch (e) {
    return { ok: false, why: e instanceof Error && e.name === 'TimeoutError' ? 'No answer from the trade service in time.' : 'The trade service could not be reached.' };
  }
}

/** A refusal in words a person can act on; the program's own error is in the trade service's log. */
export function plainRefusal(refusal: string | undefined, error: string | undefined): string {
  switch (refusal) {
    case 'simulation': return /insufficient|lamports|0x1\b/i.test(error ?? '') ? 'Not enough SOL in the pot.' : 'The buy would have failed on chain, so it was not sent.';
    case 'not_tradable': return 'This coin cannot be traded right now.';
    case 'unavailable': return 'Prices could not be read just now.';
    case 'over_cap': return 'Over the most one pot buy may spend.';
    case 'trading_off': return 'Trading is off.';
    case 'no_signer': return 'Pot signing is not set up on the server.';
    case 'no_route': return 'No market would fill this trade just now.';
    case 'signer_refused': return 'The wallet provider refused this trade.';
    case 'signer_down': return 'The wallet provider did not answer in time.';
    default: return (error ?? 'The trade failed.').slice(0, 140);
  }
}

interface ClaimRow { userId: string; mint: string; wallet: string; walletRef: string; isOn: boolean; buyLamports: string; maxCapUsd: string | null; slippageBps: number; entryCapUsd: string | null; claimedMs: number; today: number }

export async function runPotBuys(db: Db, p: PotPolicy, env: PotEnv, nowMs: number): Promise<number> {
  if (!p.on) return 0;
  const claims = await db.query<ClaimRow>(
    `select b.user_id as "userId", b.mint, b.wallet, pt.wallet_ref as "walletRef", pt.is_on as "isOn", pt.buy_lamports as "buyLamports", pt.max_cap_usd as "maxCapUsd",
            pt.slippage_bps as "slippageBps", b.entry_cap_usd as "entryCapUsd", (extract(epoch from b.claimed_at) * 1000)::float8 as "claimedMs",
            (select count(*)::int from people.pot_buy t where t.user_id = b.user_id and t.outcome in ('sent', 'held', 'dry') and t.claimed_at > now() - interval '1 day') as today
       from people.pot_buy b join people.pot pt on pt.user_id = b.user_id and pt.wallet = b.wallet
      where b.outcome = 'claimed' order by b.claimed_at limit 20`,
  );
  const settle = (c: ClaimRow, outcome: string, reason: string | null, extra: { tx?: string | null; tokens?: string | null; lamports?: number | null } = {}) =>
    db.query(`update people.pot_buy set outcome = $3, reason = $4, tx = coalesce($5, tx), tokens_in = coalesce($6::numeric, tokens_in), lamports_in = coalesce($7::bigint, lamports_in), settled_at = now() where user_id = $1 and mint = $2`,
      [c.userId, c.mint, outcome, reason, extra.tx ?? null, extra.tokens ?? null, extra.lamports ?? null]);
  let n = 0;
  await Promise.all(claims.map(async (c) => {
    const cap = c.entryCapUsd === null ? null : Number(c.entryCapUsd);
    const lamports = Math.min(Number(c.buyLamports), maxLamports(p));
    /* The reasons a claim is not bought, each said as it is. */
    if (!c.isOn) return settle(c, 'skipped', 'The pot was switched off.');
    if (nowMs - Number(c.claimedMs) > p.buyMaxAgeMs) return settle(c, 'skipped', 'Too late: the push was minutes ago.');
    if (c.maxCapUsd !== null && cap !== null && cap > Number(c.maxCapUsd)) return settle(c, 'skipped', `Over your market cap limit ($${Math.round(Number(c.maxCapUsd)).toLocaleString('en-US')}).`);
    if (c.today >= p.perDay) return settle(c, 'skipped', `Daily limit reached (${p.perDay} buys).`);
    /* ★ Moved to `sent` by one statement only one process can win, BEFORE the trade is asked (the header). */
    const won = await db.query(`update people.pot_buy set outcome = 'sent', lamports_in = $3 where user_id = $1 and mint = $2 and outcome = 'claimed' returning 1`, [c.userId, c.mint, lamports]);
    if (won.length === 0) return;
    if (p.mode === 'dry') return settle(c, 'dry', 'Test mode: nothing was sent.');
    /* `record`: what the trade service needs to record the landed buy on chain (insidor_pot): the cap it is measured from. */
    const t = await trade(env, { walletId: c.walletRef, wallet: c.wallet, mint: c.mint, side: 'buy', amount: String(lamports), slippageBps: c.slippageBps, record: c.entryCapUsd === null ? null : { entryCapUsd: Math.round(Number(c.entryCapUsd)) } });
    if (!t.ok) {
      env.log('pot buy refused', { mint: c.mint, why: t.why });
      return settle(c, 'failed', t.why);
    }
    n++;
    const r = t.r;
    if (r.landed === false) return settle(c, 'failed', 'The buy landed and failed on chain.', { tx: r.signature ?? null });
    if (r.landed === true && r.tokens != null && /^\d+$/.test(r.tokens) && r.tokens !== '0') return settle(c, 'held', null, { tx: r.signature ?? null, tokens: r.tokens });
    /* Sent, not seen yet: the sell pass reads the wallet and settles it (reconcile). */
    return settle(c, 'sent', null, { tx: r.signature ?? null });
  }));
  return n;
}

/* ── the seller ────────────────────────────────────────────────────────────────────────────── */

/** Each coin's cap now from our own trades, only when its last candle is fresh; otherwise absent. */
export async function freshCaps(db: Db, mints: readonly string[], nowMs: number, freshMs: number): Promise<ReadonlyMap<string, number>> {
  const out = new Map<string, number>();
  if (mints.length === 0) return out;
  const supply = DEFAULT_POLICY.launchSignals.supplyTokens;
  const rows = await db.query<{ address: string; bucket: unknown; c: unknown }>('select address, bucket, c from public.push_last_candle($1::text[])', [[...new Set(mints)]]);
  for (const r of rows) {
    const t = r.bucket instanceof Date ? r.bucket.getTime() : Date.parse(String(r.bucket));
    const close = Number(r.c);
    /* The candle's minute starts at `bucket`; it is fresh while that minute is within freshMs. */
    if (Number.isFinite(t) && Number.isFinite(close) && close > 0 && t >= nowMs - freshMs) out.set(r.address, close * supply);
  }
  return out;
}

/**
 * What a held coin is worth for SHOWING it, not for selling it: its last one-minute close from the past day,
 * with the minute it is from (the owner, 2026-11-29: a thinly traded coin the pot held read "no recent trades").
 * The sells keep `freshCaps` and its few minutes: a rung is never judged on an old price; the screen says how old.
 */
const SHOWN_PRICE_FOR_MS = 86_400_000;
export async function shownCaps(db: Db, mints: readonly string[], nowMs: number): Promise<ReadonlyMap<string, { readonly capUsd: number; readonly at: number }>> {
  const out = new Map<string, { capUsd: number; at: number }>();
  if (mints.length === 0) return out;
  const supply = DEFAULT_POLICY.launchSignals.supplyTokens;
  const rows = await db.query<{ address: string; bucket: unknown; c: unknown }>('select address, bucket, c from public.push_last_candle($1::text[])', [[...new Set(mints)]]);
  for (const r of rows) {
    const t = r.bucket instanceof Date ? r.bucket.getTime() : Date.parse(String(r.bucket));
    const close = Number(r.c);
    if (Number.isFinite(t) && Number.isFinite(close) && close > 0 && t >= nowMs - SHOWN_PRICE_FOR_MS) out.set(r.address, { capUsd: close * supply, at: t });
  }
  return out;
}

interface HeldRow { userId: string; mint: string; wallet: string; walletRef: string; slippageBps: number; rungs: unknown; outcome: string; tokensIn: string | null; entryCapUsd: string | null; claimedMs: number; claimedRungs: number[] | null }

const asRungs = (v: unknown): readonly Rung[] => (Array.isArray(v) ? v.flatMap((r) => {
  const o = (r ?? {}) as Record<string, unknown>;
  return (o['kind'] === 'x' || o['kind'] === 'pct') && typeof o['at'] === 'number' && typeof o['sellPct'] === 'number' ? [{ kind: o['kind'], at: o['at'], sellPct: o['sellPct'] }] : [];
}) : []);

/** How long a sent buy may stay unseen in the wallet before it is called failed. */
const UNSEEN_AFTER_MS = 180_000;

/**
 * ★ A POSITION YOU CLOSE YOURSELF (the owner, 2026-11-29: "give me an option to close these positions myself"). Its
 * sell is a pot_sell row at rung CLOSE_RUNG, the last the table allows, so it can never clash with a take-profit step;
 * the take-profit loop leaves any coin with that row alone, and the phone shows the coin as closed. The claim is made
 * before the trade, as every sell's is, so two taps or two phones sell once.
 */
export const CLOSE_RUNG = 9;

export async function closePosition(db: Db, env: PotEnv, userId: string, mint: string): Promise<{ readonly ok: true; readonly signature: string | null; readonly lamportsOut: string | null } | { readonly ok: false; readonly why: string }> {
  const [b] = await db.query<{ wallet: string; walletRef: string; slippageBps: number }>(
    `select b.wallet, pt.wallet_ref as "walletRef", pt.slippage_bps as "slippageBps" from people.pot_buy b join people.pot pt on pt.user_id = b.user_id and pt.wallet = b.wallet
      where b.user_id = $1 and b.mint = $2 and b.outcome in ('held', 'sent')`, [userId, mint]);
  if (b === undefined) return { ok: false, why: 'The pot does not hold this coin.' };
  const balance = env.tokenBalance === null ? null : await env.tokenBalance(b.wallet, mint).catch(() => null);
  if (balance === null) return { ok: false, why: 'The pot could not be read just now. Try again in a moment.' };
  if (balance <= 0n) return { ok: false, why: 'Nothing left to sell.' };
  const won = await db.query(
    `insert into people.pot_sell (user_id, mint, rung, outcome, reason) values ($1, $2, $3, 'claimed', 'Closed by you')
     on conflict (user_id, mint, rung) do update set outcome = 'claimed', reason = 'Closed by you', claimed_at = now()
       where people.pot_sell.outcome = 'failed'
     returning 1`, [userId, mint, CLOSE_RUNG]);
  if (won.length === 0) return { ok: false, why: 'This coin is already being closed.' };
  const t = await trade(env, { walletId: b.walletRef, wallet: b.wallet, mint, side: 'sell', amount: balance.toString(), slippageBps: b.slippageBps });
  if (!t.ok) {
    await db.query(`update people.pot_sell set outcome = 'failed', reason = $4, settled_at = now() where user_id = $1 and mint = $2 and rung = $3`, [userId, mint, CLOSE_RUNG, t.why]);
    return { ok: false, why: t.why };
  }
  const out = typeof t.r.expectedOut === 'string' && /^\d+$/.test(t.r.expectedOut) ? t.r.expectedOut : null;
  const outcome = t.r.landed === false ? 'failed' : t.r.landed === true ? 'sold' : 'sent';
  await db.query(`update people.pot_sell set outcome = $4, reason = $5, tokens = $6::numeric, tx = $7, lamports_out = $8::bigint, settled_at = now() where user_id = $1 and mint = $2 and rung = $3`,
    [userId, mint, CLOSE_RUNG, outcome, outcome === 'failed' ? 'The sell landed and failed on chain.' : 'Closed by you', balance.toString(), t.r.signature ?? null, out]);
  if (outcome === 'failed') return { ok: false, why: 'The sell landed and failed on chain. Try again.' };
  return { ok: true, signature: t.r.signature ?? null, lamportsOut: out };
}

export async function runPotSells(db: Db, p: PotPolicy, env: PotEnv, nowMs: number): Promise<number> {
  if (!p.on) return 0;
  const rows = await db.query<HeldRow>(
    `select b.user_id as "userId", b.mint, b.wallet, pt.wallet_ref as "walletRef", pt.slippage_bps as "slippageBps", pt.rungs, b.outcome, b.tokens_in::text as "tokensIn",
            b.entry_cap_usd as "entryCapUsd", (extract(epoch from b.claimed_at) * 1000)::float8 as "claimedMs",
            (select array_agg(s.rung::int) from people.pot_sell s where s.user_id = b.user_id and s.mint = b.mint) as "claimedRungs"
       from people.pot_buy b join people.pot pt on pt.user_id = b.user_id and pt.wallet = b.wallet
      where (b.outcome = 'held' or (b.outcome = 'sent' and b.tx is not null))
        and not exists (select 1 from people.pot_sell c where c.user_id = b.user_id and c.mint = b.mint and c.rung = $1 and c.outcome <> 'failed')
      limit 200`,
    [CLOSE_RUNG],
  );
  if (rows.length === 0) return 0;
  /* Sent but not seen: the wallet's balance says whether it landed. */
  for (const r of rows.filter((x) => x.outcome === 'sent')) {
    const bal = env.tokenBalance === null ? null : await env.tokenBalance(r.wallet, r.mint).catch(() => null);
    if (bal !== null && bal > 0n) await db.query(`update people.pot_buy set outcome = 'held', tokens_in = $3, settled_at = now() where user_id = $1 and mint = $2 and outcome = 'sent'`, [r.userId, r.mint, bal.toString()]);
    else if (nowMs - r.claimedMs > UNSEEN_AFTER_MS) await db.query(`update people.pot_buy set outcome = 'failed', reason = 'The buy never reached the pot.', settled_at = now() where user_id = $1 and mint = $2 and outcome = 'sent'`, [r.userId, r.mint]);
  }
  const held = rows.filter((x) => x.outcome === 'held' && x.tokensIn !== null);
  const caps = await freshCaps(db, held.map((h) => h.mint), nowMs, p.priceFreshMs);
  /* A buy with no entry cap (no trade of ours at the push) takes the first fresh one after it as its entry. */
  for (const h of held.filter((x) => x.entryCapUsd === null && caps.has(x.mint))) {
    await db.query('update people.pot_buy set entry_cap_usd = $3 where user_id = $1 and mint = $2 and entry_cap_usd is null', [h.userId, h.mint, caps.get(h.mint)]);
  }
  let n = 0;
  for (const h of held) {
    const rungs = asRungs(h.rungs);
    const capNow = caps.get(h.mint) ?? null;
    const due = dueRungs(rungs, h.entryCapUsd === null ? null : Number(h.entryCapUsd), capNow, new Set(h.claimedRungs ?? []));
    for (const i of due) {
      /* ★ The rung's claim first (primary key person + coin + rung): one sell per rung, ever. */
      const won = await db.query(`insert into people.pot_sell (user_id, mint, rung, outcome, cap_usd) values ($1, $2, $3, 'claimed', $4) on conflict do nothing returning 1`, [h.userId, h.mint, i, capNow]);
      if (won.length === 0) continue;
      const settle = (outcome: string, reason: string | null, extra: { tokens?: string; tx?: string | null; lamports?: string | null } = {}) =>
        db.query('update people.pot_sell set outcome = $4, reason = $5, tokens = coalesce($6::numeric, tokens), tx = coalesce($7, tx), lamports_out = coalesce($8::bigint, lamports_out), settled_at = now() where user_id = $1 and mint = $2 and rung = $3',
          [h.userId, h.mint, i, outcome, reason, extra.tokens ?? null, extra.tx ?? null, extra.lamports ?? null]);
      const balance = env.tokenBalance === null ? null : await env.tokenBalance(h.wallet, h.mint).catch(() => null);
      if (balance === null) {
        await settle('failed', 'The pot could not be read just now.');
        continue;
      }
      const tokens = sellTokens(BigInt(h.tokensIn ?? '0'), balance, rungs, i);
      if (tokens <= 0n) {
        await settle('failed', 'Nothing left to sell.');
        continue;
      }
      if (p.mode === 'dry') {
        await settle('dry', 'Test mode: nothing was sent.', { tokens: tokens.toString() });
        continue;
      }
      const t = await trade(env, { walletId: h.walletRef, wallet: h.wallet, mint: h.mint, side: 'sell', amount: tokens.toString(), slippageBps: h.slippageBps, record: capNow === null ? null : { rung: i, capUsd: Math.round(capNow) } });
      if (!t.ok) {
        env.log('pot sell refused', { mint: h.mint, rung: i, why: t.why });
        await settle('failed', t.why, { tokens: tokens.toString() });
        continue;
      }
      n++;
      const r = t.r;
      const out = typeof r.expectedOut === 'string' && /^\d+$/.test(r.expectedOut) ? r.expectedOut : null;
      await settle(r.landed === false ? 'failed' : r.landed === true ? 'sold' : 'sent', r.landed === false ? 'The sell landed and failed on chain.' : null, { tokens: tokens.toString(), tx: r.signature ?? null, lamports: out });
    }
  }
  return n;
}

/* ── the routes ────────────────────────────────────────────────────────────────────────────── */

interface PotRow { address: string; walletRef: string; isOn: boolean; buyLamports: string; maxCapUsd: string | null; slippageBps: number; rungs: unknown }
const POT_SQL = `select wallet as address, wallet_ref as "walletRef", is_on as "isOn", buy_lamports as "buyLamports", max_cap_usd as "maxCapUsd", slippage_bps as "slippageBps", rungs from people.pot where user_id = $1`;
const potOf = (r: PotRow): Pot => ({ address: r.address, isOn: r.isOn, buyLamports: Number(r.buyLamports), maxCapUsd: r.maxCapUsd === null ? null : Number(r.maxCapUsd), slippageBps: r.slippageBps, rungs: asRungs(r.rungs) });

/**
 * Default rules for a new pot: off, the smallest amount, half at 1.5x and the rest at 3x. Chosen on the
 * launch pushes sent after the push screens went live (25 Nov 14:47 to 28 Nov, 15 coins, 0.1 SOL each,
 * tools/pot-replay.ts --dump): +59%, still +28% without the three best coins; "half at 2x, rest at 5x"
 * was +48% but -14% without them. Fifteen coins is a small sample: re-read it as pushes accrue.
 */
const defaults = (p: PotPolicy): PotSettings => ({ isOn: false, buyLamports: minLamports(p), maxCapUsd: null, slippageBps: p.slippageChoicesBps[p.slippageChoicesBps.length - 1] ?? 1_500, rungs: [{ kind: 'x', at: 1.5, sellPct: 50 }, { kind: 'x', at: 3, sellPct: 50 }] });

export async function potRoute(db: Db, method: string, seg: readonly string[], me: Person, body: unknown, deps: { readonly policy: NotifyPolicy; readonly owner: OwnerPolicy; readonly env: PotEnv; readonly now: () => number }): Promise<Reply | null> {
  if (seg[0] !== 'pot') return null;
  const p = deps.policy.pot;
  /* Owner-only, plus the pot's own short list of accounts by sign-in wallet (Policy.notify.pot.alsoWallets). */
  const allowed = p.on && (!p.ownerOnly || isOwner(me, deps.owner) || me.wallets.some((w) => p.alsoWallets.includes(w.address)));
  if (seg.length === 2 && seg[1] === 'config' && method === 'GET') {
    return json(200, {
      allowed,
      mode: p.mode,
      signerId: allowed ? deps.env.signerId : null,
      /* `limitsId`, not the provider's own name: the app's words (check-app-vocabulary) never say "policy". */
      limitsId: allowed ? deps.env.policyId : null,
      choices: { amountsLamports: p.amountChoicesSol.map((s) => Math.round(s * LAMPORTS)), minLamports: minLamports(p), maxLamports: maxLamports(p), capsUsd: p.capChoicesUsd, slippagesBps: p.slippageChoicesBps, maxRungs: p.maxRungs, rungX: p.rungX, rungPct: p.rungPct },
      perDay: p.perDay,
    });
  }
  if (!allowed) return json(403, { error: 'The pot is not available yet.' });

  if (seg.length === 1 && method === 'GET') {
    const [row] = await db.query<PotRow>(POT_SQL, [me.userId]);
    const buys = await db.query<{ mint: string; symbol: string | null; itemId: string | null; outcome: string; reason: string | null; lamportsIn: string | null; tokensIn: string | null; entryCapUsd: string | null; tx: string | null; boughtAt: number }>(
      `select mint, symbol, item_id as "itemId", outcome, reason, lamports_in as "lamportsIn", tokens_in::text as "tokensIn", entry_cap_usd as "entryCapUsd", tx,
              (extract(epoch from claimed_at) * 1000)::float8 as "boughtAt"
         from people.pot_buy where user_id = $1 order by claimed_at desc limit 50`, [me.userId]);
    const sells = buys.length === 0 ? [] : await db.query<{ mint: string; rung: number; outcome: string; reason: string | null; tokens: string | null; lamportsOut: string | null; capUsd: string | null; tx: string | null; at: number }>(
      `select mint, rung, outcome, reason, tokens::text as tokens, lamports_out as "lamportsOut", cap_usd as "capUsd", tx, (extract(epoch from claimed_at) * 1000)::float8 as at
         from people.pot_sell where user_id = $1 and mint = any($2::text[]) order by rung`, [me.userId, buys.map((b) => b.mint)]);
    let caps: ReadonlyMap<string, { readonly capUsd: number; readonly at: number }> = new Map();
    try {
      caps = await shownCaps(db, buys.filter((b) => b.outcome === 'held').map((b) => b.mint), deps.now());
    } catch {
      /* No price is a dash on the phone, never a zero. */
    }
    const n = (v: string | null): number | null => (v === null ? null : Number(v));
    return json(200, {
      pot: row === undefined ? null : potOf(row),
      positions: buys.map((b) => ({
        mint: b.mint, symbol: b.symbol, itemId: b.itemId, outcome: b.outcome, why: b.reason, lamportsIn: n(b.lamportsIn), tokensIn: b.tokensIn, entryCapUsd: n(b.entryCapUsd),
        capUsd: caps.get(b.mint)?.capUsd ?? null, capAt: caps.get(b.mint)?.at ?? null, tx: b.tx, boughtAt: Number(b.boughtAt),
        sells: sells.filter((s) => s.mint === b.mint).map((s) => ({ rung: s.rung, outcome: s.outcome, why: s.reason, tokens: s.tokens, lamportsOut: n(s.lamportsOut), capUsd: n(s.capUsd), tx: s.tx, at: Number(s.at) })),
      })),
      today: { buys: buys.filter((b) => ['sent', 'held', 'dry'].includes(b.outcome) && deps.now() - Number(b.boughtAt) < 86_400_000).length },
    });
  }

  if (seg.length === 2 && seg[1] === 'wallet' && method === 'PUT') {
    const address = typeof (body as Record<string, unknown> | null)?.['address'] === 'string' ? String((body as Record<string, unknown>)['address']) : '';
    if (!ADDRESS.test(address)) return json(400, { error: 'That is not a wallet address.' });
    if (deps.env.userWallets === null || deps.env.signerId === null) return json(503, { error: "The pot isn't set up on the server yet." });
    /* ★ Checked with the provider, never taken from the request alone (the header). */
    const [profile] = await db.query<{ wallet: string | null }>('select wallet from people.profile where user_id = $1', [me.userId]);
    const main = profile?.wallet ?? me.wallets.find((w) => w.kind === 'embedded')?.address ?? null;
    if (address === main) return json(400, { error: 'The pot must be a separate wallet, not your main one.' });
    let wallets: Awaited<ReturnType<NonNullable<PotEnv['userWallets']>>>;
    try {
      wallets = await deps.env.userWallets(me.userId);
    } catch (e) {
      deps.env.log('pot wallet check failed', { err: e instanceof Error ? e.message.slice(0, 120) : String(e) });
      return json(502, { error: 'The wallet could not be checked just now. Try again.' });
    }
    const w = wallets.find((x) => x.address === address);
    if (w === undefined) return json(403, { error: 'That wallet is not yours.' });
    if (!w.signers.includes(deps.env.signerId)) return json(409, { error: 'Insidor was not added to this wallet yet. Try again.' });
    const d = defaults(p);
    await db.query(
      `insert into people.pot (user_id, wallet, wallet_ref, is_on, buy_lamports, max_cap_usd, slippage_bps, rungs) values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
       on conflict (user_id) do update set wallet = excluded.wallet, wallet_ref = excluded.wallet_ref, is_on = false, updated_at = now()`,
      [me.userId, address, w.id, d.isOn, d.buyLamports, d.maxCapUsd, d.slippageBps, JSON.stringify(d.rungs)],
    );
    const [row] = await db.query<PotRow>(POT_SQL, [me.userId]);
    return json(200, { pot: row === undefined ? null : potOf(row) });
  }

  if (seg.length === 2 && seg[1] === 'close' && method === 'POST') {
    const mint = typeof (body as Record<string, unknown> | null)?.['mint'] === 'string' ? String((body as Record<string, unknown>)['mint']) : '';
    if (!ADDRESS.test(mint)) return json(400, { error: 'That is not a coin address.' });
    const r = await closePosition(db, deps.env, me.userId, mint);
    return r.ok ? json(200, { closed: true, signature: r.signature, lamportsOut: r.lamportsOut }) : json(409, { error: r.why });
  }

  if (seg.length === 1 && method === 'PUT') {
    const read = readPotSettings(body, p);
    if ('refused' in read) return json(400, { error: read.refused });
    const s = read.settings;
    const rows = await db.query<PotRow>(
      `update people.pot set is_on = $2, buy_lamports = $3, max_cap_usd = $4, slippage_bps = $5, rungs = $6::jsonb, updated_at = now() where user_id = $1
       returning wallet as address, wallet_ref as "walletRef", is_on as "isOn", buy_lamports as "buyLamports", max_cap_usd as "maxCapUsd", slippage_bps as "slippageBps", rungs`,
      [me.userId, s.isOn, s.buyLamports, s.maxCapUsd, s.slippageBps, JSON.stringify(s.rungs)],
    );
    if (rows[0] === undefined) return json(409, { error: 'Create your pot first.' });
    return json(200, { pot: potOf(rows[0]) });
  }
  return null;
}
