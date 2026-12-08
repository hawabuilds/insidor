/**
 * GET /wallet/:address/trades?before=<ms> — a wallet's trade history: every buy, sell, send and
 * coin launch it made through Insidor, newest first, a page at a time (the owner, 2026-12-08:
 * "build trade history"). Read from our own trade record (public.trade, 0062), written by the
 * trade service when it builds, sends and sees a transaction land, for the phone app and the
 * website alike.
 *
 * Its own file, apart from wallet.ts, because a history is a list of facts about single
 * transactions and wallet.ts is a valuation of what is held now; and so the row rules are pure and
 * tested without a database.
 *
 * ★ ONLY WHAT WAS SIGNED AND HANDED TO THE CHAIN. A row is listed once it was sent: `sent` (the chain
 * took it, not yet seen landed), `confirmed` or `failed`. A transaction that was built but never
 * signed, refused at simulation, or refused at send (`built`, `refused`, `send_fail`) moved nothing
 * and is not a trade, so it is left off.
 * ★ NOT SEEN IS NOT FAILED. A `sent` row stays "pending" on screen, never "failed": a lookup that
 * found nothing says nothing about the trade (records.ts says the same).
 * ★ AMOUNTS STAY EXACT. Base units travel as text (lamports for SOL, the coin's own units for a
 * coin); the app scales them with the decimals it knows, so nothing is rounded on the way.
 * ★ THE MARKET CAP IS THE ONE STAMPED ON THE TRADE, NOT TODAY'S. It is a reading from the ten minutes
 *   before the trade landed (0109), so it is near the fill, not the fill itself; none is a dash.
 * ★ ONLY TRADES MADE THROUGH INSIDOR. A buy in another wallet app is not in the record; the wallet's
 * holdings still show it, its history does not, and the app says so.
 *
 * Like /wallet/:address this needs no key: everything here is a fact already on the chain.
 *
 * What breaks if changed carelessly: the page is cut on `coalesce(sent_at, built_at)`, the column
 * trade_wallet_idx (0062) is ordered by; ordering by anything else reads every row the wallet has.
 */

import type { Row } from './queries.ts';

/** How many trades a page holds. */
export const TRADES_PAGE = 30;

/** The statuses of a transaction that was signed and handed to the chain (see the header). */
const LISTED = ['sent', 'confirmed', 'failed'] as const;

/* One page of a wallet's trades, newest first, before `$2` (ms); `$3` rows (one more than a page,
   to know whether another page follows). Read through trade_wallet_idx. */
export const TRADES_SQL = `
select t.kind, t.mint, t.to_address, t.in_amount::text as in_amount, t.out_amount::text as out_amount,
       t.status, t.signature, t.error, t.market_cap_usd,
       (extract(epoch from coalesce(t.sent_at, t.built_at)) * 1000)::bigint as at,
       n.ticker, n.name
  from public.trade t
  left join public.coin_name n on n.address = t.mint
 where t.wallet = $1
   and t.status = any('{${LISTED.join(',')}}'::text[])
   and coalesce(t.sent_at, t.built_at) < $2
 order by coalesce(t.sent_at, t.built_at) desc
 limit $3`;

export type TradeKind = 'buy' | 'sell' | 'transfer' | 'launch';
export type TradeStatus = 'pending' | 'confirmed' | 'failed';

export interface TradeEntry {
  readonly kind: TradeKind;
  /** The coin; null for a SOL send. */
  readonly mint: string | null;
  readonly ticker: string | null;
  readonly name: string | null;
  /** A send's recipient; null otherwise. */
  readonly to: string | null;
  /** Base units as text: a buy's SOL in and coins out, a sell's coins in and SOL out, a send's lamports. Null when not recorded. */
  readonly inAmount: string | null;
  readonly outAmount: string | null;
  readonly status: TradeStatus;
  readonly signature: string | null;
  /** Why a landed transaction failed, as the chain said; null otherwise. */
  readonly error: string | null;
  /** The coin's market cap near when a landed buy or sell filled (0109's stamp, a reading in the ten minutes before), dollars; null when not stamped. */
  readonly marketCapUsd: number | null;
  /** When it was sent (ms). */
  readonly at: number;
}

const KINDS: readonly TradeKind[] = ['buy', 'sell', 'transfer', 'launch'];
const amount = (v: unknown): string | null => (typeof v === 'string' && /^\d+(\.0+)?$/.test(v) && !/^0+(\.0+)?$/.test(v) ? v.replace(/\.0+$/, '') : null);
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);

/** Rows as entries. A row with no known kind or no time is not drawn: it could not be said truthfully. */
export function tradeEntries(rows: readonly Row[]): TradeEntry[] {
  return rows.flatMap((r): TradeEntry[] => {
    const kind = KINDS.find((k) => k === r['kind']);
    const at = Number(r['at']);
    const s = r['status'];
    const status: TradeStatus | null = s === 'confirmed' ? 'confirmed' : s === 'failed' ? 'failed' : s === 'sent' ? 'pending' : null;
    if (kind === undefined || status === null || !Number.isFinite(at) || at <= 0) return [];
    return [{
      kind,
      mint: text(r['mint']),
      ticker: text(r['ticker']),
      name: text(r['name']),
      to: text(r['to_address']),
      inAmount: amount(r['in_amount']),
      outAmount: amount(r['out_amount']),
      status,
      signature: text(r['signature']),
      error: status === 'failed' ? text(r['error']) : null,
      marketCapUsd: typeof r['market_cap_usd'] === 'number' && Number.isFinite(r['market_cap_usd']) && r['market_cap_usd'] > 0 ? r['market_cap_usd'] : null,
      at,
    }];
  });
}

/** A page from the rows read (`TRADES_PAGE + 1` asked for): the trades, and the cursor of the next page or null on the last. */
export function tradesPage(rows: readonly Row[]): { trades: TradeEntry[]; next: number | null } {
  const more = rows.length > TRADES_PAGE;
  const trades = tradeEntries(rows.slice(0, TRADES_PAGE));
  const last = trades[trades.length - 1];
  return { trades, next: more && last !== undefined ? last.at : null };
}

/** `before` from the query: a positive whole number of ms, else "from now". */
export function beforeOf(raw: string | null, now: number): number {
  const n = raw === null ? NaN : Number(raw);
  return Number.isInteger(n) && n > 0 && n <= now + 60_000 ? n : now + 60_000;
}
