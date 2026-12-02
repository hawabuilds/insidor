/**
 * ★ A DOLLAR PRICE FOR EVERY QUOTE TOKEN A TRADE IS PRICED IN, NOT ONLY SOL AND THE STABLECOINS (the
 * owner, 2026-11-14: DOOM's chart was empty and its page said "No trades yet" while it traded 600
 * times a day). DOOM trades only against AMC, a stock token, on PumpSwap. chart.ts priced a trade in
 * SOL or a dollar stablecoin and left every other trade out, and the market source does not price
 * that pool either, so no chart anywhere had it. Coins paired with a stock token or another coin
 * are a few percent of what we chart.
 *
 * Here every other quote token the trades name is priced in dollars from the pair source's batched
 * token read (DexScreener, already read by the read service): asked once a minute, thirty tokens a
 * request, the deepest pool's dollar price. A trade is priced only while its quote token's price is
 * younger than `FRESH_MS`; a token the source does not price, or one not yet read, leaves the trade
 * out exactly as before. Never a guessed price.
 *
 * Its own file because the refresh loop and its keep are not chart arithmetic: chart.ts asks `usd`
 * per trade and must never wait on the network.
 *
 * What breaks if changed carelessly: `FRESH_MS`. Priced from a stale quote, every candle of a coin
 * paired with a moving token moves with that token's old price.
 */

/** How often the tokens seen are priced again. */
export const REFRESH_MS = 60_000;
/** A quote token's price older than this prices nothing. */
export const FRESH_MS = 5 * 60_000;
/** The most quote tokens kept: a stream that names thousands is not a set of quote tokens. */
const KEEP_MAX = 600;

export interface QuotePriceSource {
  readonly batch: number;
  quotes(addresses: readonly string[]): Promise<ReadonlyMap<string, { readonly priceUsd: number | null }>>;
}

export interface QuotePrices {
  /** The token's dollar price if fresh, else null; a token asked about is priced on the next refresh. Never waits. */
  usd(mint: string): number | null;
  /** Prices every token asked about since the last pass, and the ones held. */
  refresh(): Promise<void>;
  /** Refreshes every `REFRESH_MS` until aborted. */
  run(signal: AbortSignal, sleep: (ms: number, signal: AbortSignal) => Promise<void>): Promise<void>;
}

export function createQuotePrices(deps: {
  readonly source: QuotePriceSource;
  readonly now: () => number;
  readonly note: (level: 'info' | 'warn', msg: string, fields: Readonly<Record<string, unknown>>) => void;
}): QuotePrices {
  const prices = new Map<string, { usd: number; at: number }>();
  const asked = new Set<string>();
  let failures = 0;

  const refresh = async (): Promise<void> => {
    /* A price past `FRESH_MS` prices nothing; let it go, so the keep holds only tokens still traded in (a
       trade in one asks for it again). Without this every token ever priced stayed for the process's life. */
    for (const [m, p] of prices) if (deps.now() - p.at >= FRESH_MS) prices.delete(m);
    const mints = [...new Set([...asked, ...prices.keys()])].slice(0, KEEP_MAX);
    if (mints.length === 0) return;
    for (let i = 0; i < mints.length; i += deps.source.batch) {
      const slice = mints.slice(i, i + deps.source.batch);
      try {
        const got = await deps.source.quotes(slice);
        const at = deps.now();
        for (const m of slice) {
          const usd = got.get(m)?.priceUsd ?? null;
          if (usd !== null && Number.isFinite(usd) && usd > 0) prices.set(m, { usd, at });
        }
        failures = 0;
      } catch (e) {
        failures += 1;
        if (failures === 1 || failures % 30 === 0) deps.note('warn', 'quote prices: the pair source did not answer; trades in these tokens wait unpriced', { tokens: slice.length, failures, err: e instanceof Error ? e.message : String(e) });
      }
    }
    asked.clear();
  };

  return {
    usd(mint) {
      const p = prices.get(mint);
      if (p !== undefined && deps.now() - p.at < FRESH_MS) return p.usd;
      if (asked.size < KEEP_MAX) asked.add(mint);
      return null;
    },
    refresh,
    async run(signal, sleep) {
      while (!signal.aborted) {
        await refresh().catch(() => undefined);
        await sleep(REFRESH_MS, signal);
      }
    },
  };
}
