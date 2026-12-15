/**
 * WHETHER A COIN'S ISSUER CAN STILL FREEZE ITS HOLDERS' WALLETS, AS COINGECKO'S ONCHAIN TOKEN INFO SAYS
 * (policy.v326, Policy.notify.launch.screens.freeze; the owner approved it 2026-12-14). The push screens
 * (push-screens.ts) refuse a coin whose freeze authority is live AND which CoinGecko has not verified: a
 * coin that can lock a buyer's tokens in their wallet the moment the push lands.
 *
 * ★ FREEZE AND UNVERIFIED, NEVER THE MINT AUTHORITY. Holding on a live mint authority would have refused 5
 * of the 747 real runners checked: four tokenized stocks (BULL, DELL, SNDK, USO: mint AND freeze live, which
 * is how a regulated issuer ships, and all four `gt_verified`) and $PEPE (PEPEqnuu: mint live, freeze off).
 * Freeze live and unverified refuses none of the 747. Drop the verified half and the stocks are refused.
 *
 * ★ AN ABSENCE DECIDES NOTHING. No key, the minute's budget spent, a timeout, a refusal, an error, or a coin
 * CoinGecko has not indexed yet (a young coin's Token Info comes back with every field null; seen 2026-12-14
 * on a pump.fun coin a minute old): each is an answer of `kind: 'none'` and the push goes out exactly as it
 * would have. An outage of CoinGecko is never a reason to hold a push ("not recorded is not judged").
 *
 * ★ A SCREEN, NEVER A WAIT. The lookup runs beside the screens' own database reads and every request is cut
 * at `timeoutMs` (1.5 s), so a push is late by at most that, and only when CoinGecko is slower than our own
 * tables. A pass names a handful of coins; the same coin is asked once per `keepMs` (an absence once per
 * `absentKeepMs`, so a young coin is asked again once CoinGecko catches up), and never more than `perMinute`
 * calls go out in any minute, nor more than `DAY_CAP` in a UTC day: past either, the coin is `busy` and goes unjudged.
 *
 * ★ ITS OWN KEY (COINGECKO_PUSH_KEY), NEVER `COINGECKO_API_KEY`. That one, set on a service, moves every market
 * read of the shared adapter onto the paid quota. The key goes in the `x-cg-pro-api-key` header of the pro host
 * (sent as the demo header it answers 401 and the screen silently judges nothing) and never into a log line.
 * The decoding follows services/read coin-gecko.ts `decodeInfo`, which reads the same answer for the coin page.
 *
 * What breaks if changed carelessly: reading `kind: 'none'` or a null freeze as a match (every push in a
 * CoinGecko outage, and every coin too young to be indexed, would be refused), or treating a missing
 * `gt_verified` as unverified (a field CoinGecko leaves out would start refusing coins).
 */

import type { NotifyPolicy } from '@insidor/contracts/policy.ts';

export type FreezePolicy = NotifyPolicy['launch']['screens']['freeze'];

const BASE = 'https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens';
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
/**
 * ★ AT MOST THIS MANY CALLS A UTC DAY (2026-12-15). The key is on the same Analyst plan (500k credits a month) as the
 * read service's, whose own caps (services/read main.ts `geckoBudget`) leave about 1,600 a day for this screen. A few
 * hundred pushes are screened a day; past the cap a coin is `busy` and its push goes out as it would have.
 */
export const DAY_CAP = 1_500;
/** Coins kept at most; the oldest is dropped past it. A day of pushes is a few hundred. */
const KEPT_MAX = 2_000;

export type FreezeWhy = 'not_configured' | 'not_indexed' | 'busy' | 'timeout' | 'unavailable';

/** CoinGecko's word on one coin. `freezeLive`/`verified` null: it did not say. */
export type FreezeAnswer =
  | { readonly kind: 'read'; readonly freezeLive: boolean | null; readonly verified: boolean | null }
  | { readonly kind: 'none'; readonly why: FreezeWhy };

const rec = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const yesNo = (v: unknown): boolean | null => (v === 'yes' ? true : v === 'no' ? false : null);

/** Token Info's body into an answer; `not_indexed` when CoinGecko knows nothing of the coin yet (every fact null). */
export function decodeFreeze(body: unknown): FreezeAnswer {
  const a = rec(rec(rec(body)['data'])['attributes']);
  const h = rec(a['holders']);
  /* The same "knows nothing yet" test as the coin page's decodeInfo: score, both authorities, holders, top ten. */
  const known = [a['gt_score'], a['mint_authority'], a['freeze_authority'], h['count'], rec(h['distribution_percentage'])['top_10']].some((v) => v !== null && v !== undefined);
  if (!known) return { kind: 'none', why: 'not_indexed' };
  return { kind: 'read', freezeLive: yesNo(a['freeze_authority']), verified: typeof a['gt_verified'] === 'boolean' ? a['gt_verified'] : null };
}

/** The rule: freeze live AND CoinGecko says unverified. Anything not said is not judged. */
export function freezeHolds(a: FreezeAnswer | undefined): boolean {
  return a !== undefined && a.kind === 'read' && a.freezeLive === true && a.verified === false;
}

/**
 * The coin page's check (services/read coin-gecko.ts, `freezeAuthority` 'yes'/'no'/null) as this screen's answer,
 * so `pnpm risk` (tools/risk.ts) prints HELD exactly when `freezeHolds` would refuse the push. A null `verified`
 * stays null: not said is not judged.
 */
export function freezeFromCheck(c: { readonly freezeAuthority: 'yes' | 'no' | null; readonly verified: boolean | null }): FreezeAnswer {
  return { kind: 'read', freezeLive: c.freezeAuthority === 'yes' ? true : c.freezeAuthority === 'no' ? false : null, verified: c.verified };
}

export type FreezeLookup = (mints: readonly string[]) => Promise<ReadonlyMap<string, FreezeAnswer>>;

export interface FreezeDeps {
  /** COINGECKO_PUSH_KEY. Null: the screen is off, nothing is asked (logged once). Never logged itself. */
  readonly apiKey: string | null;
  readonly fetch: typeof globalThis.fetch;
  readonly now: () => number;
  readonly policy: FreezePolicy;
  readonly log?: (msg: string, f: Record<string, unknown>) => void;
}

/** The lookup the screens ask: every coin answered within `timeoutMs`, absences included. */
export function createFreezeLookup(deps: FreezeDeps): FreezeLookup {
  const P = deps.policy;
  if (deps.apiKey === null) {
    deps.log?.('freeze screen off: COINGECKO_PUSH_KEY is not set, no push is judged on it', {});
    return async (mints) => new Map(mints.map((m) => [m, { kind: 'none', why: 'not_configured' } as const]));
  }
  const key = deps.apiKey;
  const kept = new Map<string, { readonly at: number; readonly answer: FreezeAnswer }>();
  const sent: number[] = [];
  let day = { key: -1, used: 0 };

  const room = (now: number): boolean => {
    while (sent.length > 0 && now - (sent[0] ?? 0) >= MINUTE_MS) sent.shift();
    const today = Math.floor(now / DAY_MS);
    if (day.key !== today) day = { key: today, used: 0 };
    if (sent.length >= P.perMinute || day.used >= DAY_CAP) return false;
    sent.push(now);
    day.used += 1;
    return true;
  };
  const keep = (mint: string, at: number, answer: FreezeAnswer): void => {
    if (kept.size >= KEPT_MAX && !kept.has(mint)) kept.delete(kept.keys().next().value ?? '');
    kept.set(mint, { at, answer });
  };
  const ask = async (mint: string): Promise<FreezeAnswer> => {
    try {
      const res = await deps.fetch(`${BASE}/${encodeURIComponent(mint)}/info`, { headers: { 'x-cg-pro-api-key': key, accept: 'application/json' }, signal: AbortSignal.timeout(P.timeoutMs) });
      if (!res.ok) {
        deps.log?.('freeze screen: coingecko refused the read; the push is not judged on it', { address: mint, status: res.status });
        return { kind: 'none', why: 'unavailable' };
      }
      return decodeFreeze(await res.json());
    } catch (e) {
      const timedOut = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError');
      deps.log?.('freeze screen: coingecko read failed; the push is not judged on it', { address: mint, err: timedOut ? 'timeout' : e instanceof Error ? e.message.slice(0, 200) : String(e) });
      return { kind: 'none', why: timedOut ? 'timeout' : 'unavailable' };
    }
  };

  return async (mints) => {
    const out = new Map<string, FreezeAnswer>();
    if (!P.on) return out;
    const now = deps.now();
    const work: Promise<void>[] = [];
    for (const mint of new Set(mints)) {
      const k = kept.get(mint);
      if (k !== undefined && now - k.at < (k.answer.kind === 'read' ? P.keepMs : P.absentKeepMs)) {
        out.set(mint, k.answer);
        continue;
      }
      if (!room(now)) {
        out.set(mint, { kind: 'none', why: 'busy' });
        continue;
      }
      work.push(ask(mint).then((answer) => {
        keep(mint, now, answer);
        out.set(mint, answer);
      }));
    }
    await Promise.all(work);
    return out;
  };
}
