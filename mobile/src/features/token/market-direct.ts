/**
 * ★ THE PHONE ASKS THE MARKET SOURCE ITSELF WHEN THE READ SERVICE COULD NOT (the owner, 2026-11-14,
 * the day before Breakpoint: "every chart for every token should load instantly ... no message saying
 * trades are not available or chart cannot be shown").
 *
 * The market source's free API limits requests per network address, and every service of ours runs
 * behind one: the runner, chainwatch and the read service share one allowance. When the others have
 * spent it, the read service's request for a coin's candles or trades is refused (seen 2026-11-14:
 * SKYNET's chart, refused on the second request from inside the service). A phone has an allowance
 * of its own. The source answers browsers (CORS open) and its edge caches each answer a minute, so a
 * page asking for the ONE view it shows costs that person a request or two.
 *
 * Only the part the read came back without, for the pool the read named (`poolAddress`), in the same
 * units the read service asks for (dollars, priced as this coin's side), so what is drawn is the same
 * fact the service would have drawn. The read service stays first; this is never asked while it
 * answers.
 *
 * What breaks if changed carelessly: `token=<mint>` on the candle request. Without it the source
 * prices the pool's other side, and a coin paired with a stock token draws the stock's chart.
 */

import { readMarketSource, type Candle, type MarketTimeframe, type MarketTrade } from '../../shared/api/index.ts';

/** The most candles one request returns. */
const LIMIT = 1_000;
/** An answer is kept this long: the page re-reads every few seconds and the source's edge keeps a minute anyway. */
const KEEP_MS = 30_000;
const TIMEOUT_MS = 6_000;

/** Each view's request; 15m and 4h merged from 5m and 1h, as the read service builds them. */
const REQUEST: Readonly<Record<MarketTimeframe, { readonly unit: 'minute' | 'hour' | 'day'; readonly aggregate: number; readonly mergeMs: number | null }>> = {
  '1m': { unit: 'minute', aggregate: 1, mergeMs: null },
  '5m': { unit: 'minute', aggregate: 5, mergeMs: null },
  '15m': { unit: 'minute', aggregate: 5, mergeMs: 15 * 60_000 },
  '1h': { unit: 'hour', aggregate: 1, mergeMs: null },
  '4h': { unit: 'hour', aggregate: 1, mergeMs: 4 * 3_600_000 },
  '1D': { unit: 'day', aggregate: 1, mergeMs: null },
};

const rec = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {});
const list = (v: unknown): readonly unknown[] => (Array.isArray(v) ? v : []);
const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

/** The source's candle answer as candles, oldest first, merged to `mergeMs` when set. Pure. */
export function candlesOf(raw: unknown, mergeMs: number | null): Candle[] {
  const rows = list(rec(rec(rec(raw)['data'])['attributes'])['ohlcv_list'])
    .flatMap((row) => {
      const [t, o, h, l, c] = list(row).map(num);
      return t == null || o == null || h == null || l == null || c == null ? [] : [{ t: t * 1_000, o, h, l, c }];
    })
    .sort((a, b) => a.t - b.t);
  if (mergeMs === null) return rows;
  const out: Candle[] = [];
  for (const c of rows) {
    const t = Math.floor(c.t / mergeMs) * mergeMs;
    const last = out[out.length - 1];
    if (last !== undefined && last.t === t) out[out.length - 1] = { t, o: last.o, h: Math.max(last.h, c.h), l: Math.min(last.l, c.l), c: c.c };
    else out.push({ ...c, t });
  }
  return out;
}

const measured = (n: number | null) => (n === null ? { known: false as const, pending: 'not_reported' as const } : { known: true as const, amount: n });

/** The source's trades answer as this coin's trades, newest first, as the read service sends them. Pure. */
export function tradesOf(raw: unknown, mint: string): MarketTrade[] {
  return list(rec(raw)['data']).flatMap((d) => {
    const a = rec(rec(d)['attributes']);
    const tx = text(a['tx_hash']);
    if (tx === null) return [];
    const buy = text(a['to_token_address']) === mint;
    const sell = text(a['from_token_address']) === mint;
    if (!buy && !sell) return [];
    const at = text(a['block_timestamp']);
    const ms = at === null ? NaN : Date.parse(at);
    return [{
      tx,
      side: buy ? 'buy' : 'sell',
      tokenAmount: measured(num(buy ? a['to_token_amount'] : a['from_token_amount'])),
      usd: measured(num(a['volume_in_usd'])),
      priceUsd: measured(num(buy ? a['price_to_in_usd'] : a['price_from_in_usd'])),
      at: Number.isFinite(ms) ? { known: true, at: ms } : { known: false, pending: 'not_reported' },
      maker: text(a['tx_from_address']),
    } as MarketTrade];
  });
}

const kept = new Map<string, { at: number; value: Promise<unknown> }>();

/** One request, kept `KEEP_MS` and shared by every caller; a failure is forgotten at once so the next read tries again. */
function ask(path: string): Promise<unknown> {
  const hit = kept.get(path);
  if (hit !== undefined && Date.now() - hit.at < KEEP_MS) return hit.value;
  const value = readMarketSource(path, TIMEOUT_MS);
  kept.set(path, { at: Date.now(), value });
  value.catch(() => kept.delete(path));
  if (kept.size > 200) kept.delete(kept.keys().next().value ?? '');
  return value;
}

/** The pool's candles for a view, in dollars for this coin's side. */
export async function directCandles(pool: string, mint: string, tf: MarketTimeframe): Promise<Candle[]> {
  const r = REQUEST[tf];
  const raw = await ask(`${pool}/ohlcv/${r.unit}?aggregate=${r.aggregate}&limit=${LIMIT}&token=${mint}&currency=usd`);
  return candlesOf(raw, r.mergeMs);
}

/** The pool's latest trades of this coin. */
export async function directTrades(pool: string, mint: string): Promise<MarketTrade[]> {
  return tradesOf(await ask(`${pool}/trades`), mint);
}
