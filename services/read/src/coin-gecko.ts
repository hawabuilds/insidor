/**
 * GET /coin/:id/coingecko — what CoinGecko's onchain API says about a coin, for the coin page's
 * CoinGecko check, its "who made money" list and the creator's record (the Long Tail hackathon,
 * 2026-12-14: CoinGecko data must drive the page and be credited wherever it shows).
 *
 *   check     Token Info: CoinGecko's GT Score and its five parts, whether the mint and freeze
 *             authorities are still live, the holder count, the top-ten share with and without the
 *             pool wallets Top Holders labels LP, and the honeypot flag as CoinGecko gives it
 *   traders   Top Traders: the twenty wallets that made the most on the coin, what each bought and
 *             sold, and the share of what it bought it still holds
 *   creator   Wallet PnL on the coin's creator: the wallet we recorded (`ourCreator`), else the
 *             developer wallet Token Info names (2026-12-14: $Punch launched before our watch, and
 *             the owner asked why CoinGecko's own creator was not used; for $Punch it is the signer of
 *             the create transaction, checked on chain that day). What that wallet has made or lost
 *             across every coin it traded on Solana
 *
 * ★ ITS OWN KEY AND ITS OWN BUDGET (COINGECKO_COIN_PAGE_KEY), NOT `COINGECKO_API_KEY`. Setting that
 * one moves every market read of three services onto the paid host at 250 calls a minute each, which
 * would spend the plan's month in a day. This client asks at most `perMinute` calls in any minute and
 * `perDay` in any day (the day's count kept across restarts, day-spend.ts), and every answer is kept per coin, so one open page costs three calls per
 * `keepMs` (plus one an hour for the creator) however many people look. Past either cap a kept answer is served however old, and with none
 * the part says `busy`.
 *
 * ★ AN ABSENCE SAYS WHY. CoinGecko has nothing on a coin a few minutes old: Token Info answers with
 * every field null and Top Traders with an empty list (seen 2026-12-14 on a pump.fun coin 1 minute
 * old). That is `not_indexed`, kept only `youngKeepMs` so it fills in as soon as CoinGecko catches up,
 * never a score of 0 or "nobody made money". A creator we never recorded is `not_recorded`. "unknown"
 * from CoinGecko (its honeypot flag usually is) stays "unknown": we never pick a side for it.
 *
 * ★ FACTS ONLY. Every number is CoinGecko's, as it sent it; nothing here scores a wallet or says a
 * trader was right. The one thing computed is arithmetic on its own fields: the top-ten share less the
 * wallets it labels LP, and each trader's balance over what it bought.
 *
 * What breaks if changed carelessly: the header name. The paid host takes `x-cg-pro-api-key`; sent as
 * the demo header it answers 401 and every part reads `unavailable`. The key never reaches a log line
 * or a reply.
 */

import { traderLeft, type TraderLeft, type TransferRules } from '@insidor/contracts/coin-safety.ts';

import type { DayCounter } from './day-spend.ts';
import { createGeckoBudget, type GeckoBudget } from './gecko-budget.ts';
import type { Logger } from './log.ts';

const BASE = 'https://pro-api.coingecko.com/api/v3/onchain';
const TIMEOUT_MS = 8_000;
/** Wallets listed by Top Traders and Top Holders. */
export const TRADERS_SHOWN = 20;
const HOLDERS_ASKED = 20;
/* The still-holds share, the trader row and the honeypot row live in contracts coin-safety.ts, shared with the
   coin page and tools/risk.ts so the three never disagree. */
export { STILL_HOLDS_SHARE } from '@insidor/contracts/coin-safety.ts';
/** The credit CoinGecko's attribution guide asks for, sent with the data so every screen shows the same words. */
export const CREDIT = 'Data by Coingecko API';

export type GeckoWhy = 'not_configured' | 'not_indexed' | 'not_recorded' | 'busy' | 'unavailable';
type Missing = { readonly kind: 'missing'; readonly why: GeckoWhy };

export interface GeckoCheck {
  readonly kind: 'read';
  /** When CoinGecko's answer was read, ms. */
  readonly at: number;
  readonly gtScore: number | null;
  readonly gtParts: { readonly pool: number | null; readonly transaction: number | null; readonly creation: number | null; readonly info: number | null; readonly holders: number | null } | null;
  /** 'yes' while the authority is live; null when CoinGecko did not say. */
  readonly mintAuthority: 'yes' | 'no' | null;
  readonly freezeAuthority: 'yes' | 'no' | null;
  readonly holderCount: number | null;
  /** Percent of supply, 0–100, as CoinGecko gives it. */
  readonly top10Pct: number | null;
  /** The same less the top-ten wallets CoinGecko labels LP; null when Top Holders was not read. */
  readonly top10ExPoolsPct: number | null;
  readonly honeypot: 'yes' | 'no' | 'unknown';
  readonly verified: boolean | null;
  /** The creator wallet Token Info names, and the percent of supply it still holds (0–100). */
  readonly developerAddress: string | null;
  readonly developerHoldingPct: number | null;
  /**
   * The coin was made on a launchpad such as pump.fun: Token Info carries launchpad details, or our own launch
   * record has the coin (chainwatch saw it launch). Never from the shape of its address: a vanity suffix can be
   * ground by anyone.
   */
  readonly launchpadCoin: boolean;
  /** Whether the token carries a transfer fee or hook ('some'), from the chain's token account; null: not read. */
  readonly transferRules: TransferRules;
}

export interface GeckoTrader {
  readonly address: string;
  readonly realizedUsd: number | null;
  readonly unrealizedUsd: number | null;
  readonly boughtUsd: number | null;
  readonly soldUsd: number | null;
  /** Balance over tokens bought, 0–1; null when it cannot be said (see `left`). */
  readonly heldShare: number | null;
  /** The row, by the shared rule (contracts coin-safety.ts `traderLeft`): holds, sold_out, by_transfer or unknown. */
  readonly left: TraderLeft;
  readonly url: string;
}

export interface GeckoTraders {
  readonly kind: 'read';
  readonly at: number;
  readonly list: readonly GeckoTrader[];
  /** Of the list, wallets holding at least STILL_HOLDS_SHARE of what they bought. */
  readonly stillHold: number;
  readonly soldOut: number;
}

export interface GeckoCreator {
  readonly kind: 'read';
  readonly at: number;
  readonly address: string;
  readonly realizedUsd: number | null;
  readonly unrealizedUsd: number | null;
  /** Coins the wallet has traded on Solana, as CoinGecko counts them. */
  readonly coins: number | null;
  readonly url: string;
}

export interface GeckoReply {
  readonly credit: string;
  readonly check: GeckoCheck | Missing;
  readonly traders: GeckoTraders | Missing;
  readonly creator: GeckoCreator | Missing;
}

const rec = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
/** CoinGecko sends most numbers as strings, some as numbers. */
const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
const yesNo = (v: unknown): 'yes' | 'no' | null => (v === 'yes' ? 'yes' : v === 'no' ? 'no' : null);
const attrs = (body: unknown): Record<string, unknown> => rec(rec(rec(body)['data'])['attributes']);
const solscan = (address: string): string => `https://solscan.io/account/${address}`;

/** Token Info into a check; `not_indexed` when CoinGecko knows nothing yet (every fact null). */
export function decodeInfo(body: unknown, holders: unknown, at: number): GeckoCheck | Missing {
  const a = attrs(body);
  const h = rec(a['holders']);
  const dist = rec(h['distribution_percentage']);
  const parts = rec(a['gt_score_details']);
  const check: GeckoCheck = {
    kind: 'read',
    at,
    gtScore: num(a['gt_score']),
    gtParts: Object.keys(parts).length === 0 ? null : { pool: num(parts['pool']), transaction: num(parts['transaction']), creation: num(parts['creation']), info: num(parts['info']), holders: num(parts['holders']) },
    mintAuthority: yesNo(a['mint_authority']),
    freezeAuthority: yesNo(a['freeze_authority']),
    holderCount: num(h['count']),
    top10Pct: num(dist['top_10']),
    top10ExPoolsPct: null,
    honeypot: a['is_honeypot'] === 'yes' ? 'yes' : a['is_honeypot'] === 'no' ? 'no' : 'unknown',
    verified: typeof a['gt_verified'] === 'boolean' ? a['gt_verified'] : null,
    developerAddress: typeof a['developer_address'] === 'string' && a['developer_address'] !== '' ? a['developer_address'] : null,
    developerHoldingPct: num(a['developer_holding_percentage']),
    launchpadCoin: Object.keys(rec(a['launchpad_details'])).length > 0,
    transferRules: null,
  };
  if (check.gtScore === null && check.mintAuthority === null && check.freezeAuthority === null && check.holderCount === null && check.top10Pct === null) {
    return { kind: 'missing', why: 'not_indexed' };
  }
  return { ...check, top10ExPoolsPct: exPools(check.top10Pct, holders) };
}

/** The top-ten share less the top-ten wallets CoinGecko labels LP. Null when Top Holders was not read. */
function exPools(top10: number | null, holders: unknown): number | null {
  if (top10 === null) return null;
  const list = attrs(holders)['holders'];
  if (!Array.isArray(list) || list.length === 0) return null;
  let pools = 0;
  for (const raw of list) {
    const h = rec(raw);
    const rank = num(h['rank']);
    if (rank === null || rank > 10) continue;
    if (typeof h['label'] === 'string' && /\blp\b|pool/i.test(h['label'])) pools += num(h['percentage']) ?? 0;
  }
  return Math.max(0, top10 - pools);
}

export function decodeTraders(body: unknown, at: number): GeckoTraders | Missing {
  const list = attrs(body)['traders'];
  if (!Array.isArray(list)) return { kind: 'missing', why: 'unavailable' };
  if (list.length === 0) return { kind: 'missing', why: 'not_indexed' };
  const out: GeckoTrader[] = [];
  for (const raw of list.slice(0, TRADERS_SHOWN)) {
    const t = rec(raw);
    const address = typeof t['address'] === 'string' ? t['address'] : null;
    if (address === null || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) continue;
    const bought = num(t['total_buy_token_amount']);
    const sold = num(t['total_sell_token_amount']);
    const balance = num(t['token_balance']);
    out.push({
      address,
      realizedUsd: num(t['realized_pnl_usd']),
      unrealizedUsd: num(t['unrealized_pnl_usd']),
      boughtUsd: num(t['total_buy_usd']),
      soldUsd: num(t['total_sell_usd']),
      ...traderLeft({ bought, sold, balance }),
      url: solscan(address),
    });
  }
  /* Counted by the same rule every surface's rows use (contracts coin-safety.ts), so the count and the rows agree. */
  const stillHold = out.filter((t) => t.left === 'holds').length;
  return { kind: 'read', at, list: out, stillHold, soldOut: out.filter((t) => t.left === 'sold_out').length };
}

export function decodeWallet(body: unknown, address: string, at: number): GeckoCreator | Missing {
  const a = attrs(body);
  if (Object.keys(a).length === 0) return { kind: 'missing', why: 'unavailable' };
  const sol = (Array.isArray(a['networks']) ? a['networks'] : []).map(rec).find((n) => n['network'] === 'solana');
  return {
    kind: 'read',
    at,
    address,
    realizedUsd: num(sol?.['realized_pnl_usd'] ?? a['total_realized_pnl_usd']),
    unrealizedUsd: num(sol?.['unrealized_pnl_usd'] ?? a['total_unrealized_pnl_usd']),
    coins: num(sol?.['tokens'] ?? a['total_tokens']),
    url: solscan(address),
  };
}

/** A read-only query, as `deps.db.query` and the store's `asDb(pool).query` both are. */
type Query = (sql: string, params: readonly unknown[]) => Promise<readonly Record<string, unknown>[]>;
const wallet = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

/**
 * ★ OUR CREATOR, ONE WALLET. The coin's creator as WE recorded it: `public.asset.creator`, else the opening buyer
 * chainwatch saw in the launch transaction (`internal.launch_open.dev`, through `public.coin_launch_bundle`). Only
 * when both are empty does the route fall back to CoinGecko's `developer_address`; when ours exists it is the only
 * one read, so a page never shows two creators. Checked 2026-12-14: on 3 coins with both, they agreed; $ULA had
 * ours only in launch_open, which this read used to miss. Never pump.fun's bonding-curve `creator` field: after
 * launch it is often a fee-sharing account or a reassigned wallet, not who made the coin. A failed read is null.
 */
export async function ourCreator(query: Query, mint: string): Promise<string | null> {
  const asset = await query('select creator from public.asset where asset_key = $1', [`solana:${mint}`]).catch(() => []);
  const a = wallet(asset[0]?.['creator']);
  if (a !== null) return a;
  const launch = await query('select dev from public.coin_launch_bundle($1)', [mint]).catch(() => []);
  return wallet(launch[0]?.['dev']);
}

export interface GeckoDeps {
  /** CoinGecko key (COINGECKO_COIN_PAGE_KEY). Null: every part answers not_configured and nothing is asked. Never logged. */
  readonly apiKey: string | null;
  readonly fetch: typeof globalThis.fetch;
  readonly now: () => number;
  readonly log: Pick<Logger, 'info'>;
  /** The wallet chainwatch recorded as the coin's creator; null when not recorded. */
  readonly creatorOf: (mint: string) => Promise<string | null>;
  /** How long a coin's check and traders are kept. */
  readonly keepMs: number;
  /** How long the creator's record is kept (it moves slowly). */
  readonly creatorKeepMs: number;
  /** How long a "not indexed yet" answer is kept, so a young coin fills in soon. */
  readonly youngKeepMs: number;
  readonly perMinute: number;
  readonly perDay: number;
  /**
   * The day's calls so far, kept across restarts (day-spend.ts), so a deploy never hands out a fresh day; Infinity
   * until read, when every part says `busy`. Absent: counted in memory from the first call, as before.
   */
  readonly day?: DayCounter;
  /**
   * The service's one budget for this key (gecko-budget.ts), shared with older-history.ts; when set, `perMinute`,
   * `perDay` and `day` are its business. Absent: a budget of this client's own from those three.
   */
  readonly budget?: GeckoBudget;
  /** Our own launch record has this coin (chainwatch saw it launch on the launchpad). Absent or failed: not known. */
  readonly launchRecorded?: (mint: string) => Promise<boolean>;
  /** The token's transfer rules from the chain (scam-check.ts `createMintRules`). Absent: null, not read. */
  readonly transferRules?: (mint: string) => Promise<TransferRules>;
}

type Kept<T> = { readonly at: number; readonly value: T };

export function createCoinGecko(deps: GeckoDeps): (mint: string) => Promise<GeckoReply> {
  const off: Missing = { kind: 'missing', why: 'not_configured' };
  if (deps.apiKey === null) return async () => ({ credit: CREDIT, check: off, traders: off, creator: off });

  const KEPT_MAX = 1_000;
  const checks = new Map<string, Kept<GeckoCheck | Missing>>();
  const traders = new Map<string, Kept<GeckoTraders | Missing>>();
  const creators = new Map<string, Kept<GeckoCreator | Missing>>();
  const budget = deps.budget ?? createGeckoBudget({ perMinute: deps.perMinute, perDay: deps.perDay, now: deps.now, ...(deps.day === undefined ? {} : { day: deps.day }) });

  const keep = <T>(m: Map<string, Kept<T>>, k: string, v: Kept<T>) => {
    if (m.size >= KEPT_MAX && !m.has(k)) m.delete(m.keys().next().value ?? '');
    m.set(k, v);
  };
  /* Takes `n` calls from the minute and the day, or none (gecko-budget.ts). */
  const room = (_now: number, n: number): boolean => budget.take(n);
  const get = async (path: string): Promise<unknown | null> => {
    try {
      const res = await deps.fetch(`${BASE}${path}`, { headers: { 'x-cg-pro-api-key': deps.apiKey ?? '', accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) {
        deps.log.info('coingecko coin page read refused', { path: path.split('?')[0], status: res.status });
        return null;
      }
      return await res.json();
    } catch (e) {
      deps.log.info('coingecko coin page read failed', { path: path.split('?')[0], err: e instanceof Error ? e.message : String(e) });
      return null;
    }
  };
  const fresh = <T extends { kind: string }>(k: Kept<T> | undefined, now: number, keepMs: number): boolean =>
    k !== undefined && now - k.at < (k.value.kind === 'missing' ? deps.youngKeepMs : keepMs);
  const busy: Missing = { kind: 'missing', why: 'busy' };
  const failed: Missing = { kind: 'missing', why: 'unavailable' };

  const token = (mint: string) => `/networks/solana/tokens/${encodeURIComponent(mint)}`;

  return async (mint) => {
    const now = deps.now();
    const work: Promise<void>[] = [];

    let checkRead: Promise<void> = Promise.resolve();
    if (!fresh(checks.get(mint), now, deps.keepMs) && room(now, 2)) {
      checkRead = Promise.all([
        get(`${token(mint)}/info`),
        get(`${token(mint)}/top_holders?holders=${HOLDERS_ASKED}`),
        deps.launchRecorded?.(mint).catch(() => false) ?? Promise.resolve(false),
        deps.transferRules?.(mint).catch(() => null) ?? Promise.resolve(null),
      ]).then(([info, holders, recorded, rules]) => {
        const c = info === null ? failed : decodeInfo(info, holders, now);
        /* Two facts CoinGecko does not give, joined to its check for the honeypot row (contracts honeypotRow). */
        keep(checks, mint, { at: now, value: c.kind === 'read' ? { ...c, launchpadCoin: c.launchpadCoin || recorded, transferRules: rules } : c });
      });
      work.push(checkRead);
    }
    if (!fresh(traders.get(mint), now, deps.keepMs) && room(now, 1)) {
      work.push(
        get(`${token(mint)}/top_traders?traders=${TRADERS_SHOWN}&sort=realized_pnl_usd_desc`).then((body) => {
          keep(traders, mint, { at: now, value: body === null ? failed : decodeTraders(body, now) });
        }),
      );
    }
    if (!fresh(creators.get(mint), now, deps.creatorKeepMs)) {
      work.push(
        deps.creatorOf(mint).then(async (ours) => {
          /* Ours first (seen at launch); else the developer wallet CoinGecko's own Token Info names. */
          let wallet = ours;
          if (wallet === null) {
            await checkRead;
            const c = checks.get(mint)?.value;
            wallet = c !== undefined && c.kind === 'read' ? c.developerAddress : null;
            if (wallet === null && c === undefined) return;
          }
          if (wallet === null) return keep(creators, mint, { at: now, value: { kind: 'missing', why: 'not_recorded' } as Missing });
          if (!room(now, 1)) return;
          const body = await get(`/wallets/${encodeURIComponent(wallet)}/pnl?networks=solana&per_page=1`);
          keep(creators, mint, { at: now, value: body === null ? failed : decodeWallet(body, wallet, now) });
        }, () => undefined),
      );
    }
    await Promise.all(work);

    return {
      credit: CREDIT,
      check: checks.get(mint)?.value ?? busy,
      traders: traders.get(mint)?.value ?? busy,
      creator: creators.get(mint)?.value ?? busy,
    };
  };
}
