/**
 * EACH ASKED COIN'S MARKET CAP NOW — GET /coins/caps?ids=<address>,<address>…, for the screens that
 * show a coin no live list keeps fresh: the watchlist, the wallet's holdings and the alert rows.
 *
 * ★ WHY IT EXISTS (the owner, 2026-12-09: "market cap should be displayed accurately inside alerts and
 *   everywhere on the app"). The web app kept every coin's last cap from whichever read last named it
 *   and showed it with no age: an alert said "$3.6K MC" for days, a watched coin's cap froze the moment
 *   it left For You. This route gives those screens the same cap the coin page reads, at the same age.
 *
 * ★ EACH CAP CARRIES THE MOMENT IT WAS READ (`atMs`). The caller shows it as current only while it is
 *   inside the policy's market freshness bar (`market.readingFreshnessMs`, the bar the feeds dash
 *   their own coins at), so an answer kept a minute is never older than a frame would be.
 *
 * ★ A COIN THE SOURCE DOES NOT PRICE IS LEFT OUT, never answered 0: absent is a dash on screen.
 *   An outage answers 503 and names no coin, so the screen keeps its dash rather than a guess.
 *
 * ★ COINGECKO'S CAP FIRST (main.ts `coinCaps`, gecko-primary.ts), the market source's for a coin CoinGecko gave none;
 *   a cap CoinGecko drew carries `by: 'market'`, and only those are credited to it on screen.
 *
 * Apart from routes.ts because it owns its two rules — which ids are a Solana address and how many one
 * ask may name — and routes.ts stays a list of routes. The reading and its one-minute keep are main.ts's
 * (`coinCaps`, the coin page's own kept profiles), so the coin page and these rows never disagree.
 *
 * What breaks if changed carelessly: raise `MAX_IDS` and one ask becomes many source calls; drop the
 * address check and any text reaches the source's URL.
 */

/** A cap, when it was read, and `by: 'market'` when CoinGecko drew it (the screen credits CoinGecko for it). */
export type CoinCap = { readonly usd: number; readonly atMs: number; readonly by?: 'market' };
export type CoinCaps = (addresses: readonly string[]) => Promise<ReadonlyMap<string, CoinCap>>;

/** Base58, the length of a Solana address. */
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
/** Two of the source's batches: the most a screen shows at once (a watchlist page, a wallet, a page of alerts). */
export const MAX_IDS = 60;

/** The ids of an ask, each a Solana address, at most `MAX_IDS`, no repeats; null when any is not an address. */
export function capIds(raw: string | null): readonly string[] | null {
  if (raw === null || raw.trim() === '') return null;
  const ids = [...new Set(raw.split(',').map((s) => s.trim()).filter((s) => s !== ''))];
  if (ids.length === 0 || ids.length > MAX_IDS || !ids.every((id) => ADDRESS.test(id))) return null;
  return ids;
}

export async function coinCapsReply(raw: string | null, caps: CoinCaps): Promise<{ readonly status: number; readonly body: string }> {
  const ids = capIds(raw);
  if (ids === null) return { status: 400, body: '{"error":"bad request"}' };
  let found: ReadonlyMap<string, CoinCap>;
  try {
    found = await caps(ids);
  } catch {
    return { status: 503, body: '{"error":"market source unavailable"}' };
  }
  const out: Record<string, { usd: number; atMs: number; by?: 'market' }> = {};
  for (const id of ids) {
    const c = found.get(id);
    if (c !== undefined && Number.isFinite(c.usd) && c.usd > 0) out[id] = { usd: c.usd, atMs: c.atMs, ...(c.by === 'market' ? { by: 'market' as const } : {}) };
  }
  return { status: 200, body: JSON.stringify({ caps: out }) };
}
