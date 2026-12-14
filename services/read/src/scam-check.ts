/**
 * A COIN'S SCAM CHECK FOR THE BRIEFING FEED (overnight.ts; the owner, 2026-11-24: "add scam detection to
 * the overnight feed so my morning briefing can filter out scam tokens"). For each coin: `scam`, a
 * `scamScore` 0-100, the `scamReasons` that made it, and `scamCheckedAt`. Owner-only: the briefing feed
 * is behind its key and this verdict reaches no screen of the app.
 *
 * ★ ONLY FROM WHAT WE ALREADY READ — NO NEW OUTSIDE SERVICE. Three sources:
 *   the mint account   one chain call (adapters' `tokenAccountState`, decoded by assess.ts
 *                      `toTransferRules`): mint authority live, freeze authority live, a Token-2022
 *                      transfer fee (a sell tax) or transfer hook. On Solana these ARE the honeypot:
 *                      a coin that cannot be sold is one that can be frozen, taxed or hooked.
 *   the holder read    the Info tab's (coin-holders.ts), called with the phone's own settings so its
 *                      one-minute copy stays the same for the phone: top-ten share outside pools, the
 *                      bundle's and snipers' share still held, the dev's, and the last hour's volume
 *                      less round trips and repeat-size trades (wash)
 *   what the row says  our own scam list (public.scam_coin, scam-coins.ts), the call's `thin_trading`
 *                      (calls.ts: a peak with too little money behind it), and the card's liquidity
 *
 * ★ HARD FLAGS AND A SCORE, BOTH SHOWN. A hard flag makes `scam` true whatever the score: on our scam
 * list, mint authority live, freeze authority live, a transfer fee, a transfer hook. The rest add
 * WEIGHTS below to a score capped at 100; `scam` is true at SCAM_AT or over. The weights are the
 * owner's briefing's, set 2026-11-24 and not tuned on outcomes — every reason that counted is listed,
 * so the score is never a number without its why.
 *
 * ★ WHAT IS NOT CHECKED SAYS SO (`scamNotChecked`), NEVER PASSES. The dev's earlier rugs: we keep a
 * launch's creator only since 0195 (24 Nov 2026) and no per-coin rug outcome, so there is no history to
 * read. Liquidity locked or burned: a coin on its launch curve has its liquidity held by the curve's
 * program (nothing to unlock); a coin in a pool is not checked. A source that did not answer is listed
 * the same way, and a coin with every source missing is `scam: null`, never `false`.
 *
 * Only a verdict whose sources all answered is kept KEEP_MS; one with an unread source is asked again.
 *
 * What breaks if changed carelessly: calling the holder read without the phone's `list` puts a body with
 * no holder count in its shared one-minute copy, and a phone opening that coin reads "unreadable"; and
 * reading `false` from a missing source turns an outage into a clean bill of health.
 */

import { toTransferRules } from '@insidor/venue-solana-pumpfun';

import { coinHolders, type HoldersDeps } from './coin-holders.ts';

/** `scam` is true at this score or over. */
export const SCAM_AT = 60;
/** How long one coin's verdict is kept: the briefing reads each coin once a morning, a reload costs nothing. */
const KEEP_MS = 15 * 60_000;
/** The mint account is kept longer: an authority once revoked cannot come back. */
const MINT_KEEP_MS = 6 * 60 * 60_000;
const KEEP_COINS = 500;

/** Each soft reason's weight and the bar it is measured against. Shares are 0-1. */
export const WEIGHTS = {
  top10Heavy: { at: 0.5, points: 30 },
  top10High: { at: 0.3, points: 15 },
  bundleHeavy: { at: 0.2, points: 30 },
  bundleHigh: { at: 0.1, points: 15 },
  devHolds: { at: 0.1, points: 15 },
  snipersHold: { at: 0.1, points: 10 },
  washShare: { at: 0.5, points: 20 },
  thinTrading: { points: 25 },
  lowLiquidity: { atUsd: 5_000, points: 10 },
} as const;

export interface ScamVerdict {
  readonly scam: boolean | null;
  readonly scamScore: number | null;
  readonly scamReasons: readonly string[];
  /** Checks that could not be made, and why: they neither raised nor cleared the score. */
  readonly scamNotChecked: readonly string[];
  readonly scamCheckedAt: string;
}

/** What one coin's check is given beyond its address. */
export interface ScamHints {
  /** On our scam list (scam-coins.ts). */
  readonly listed?: boolean;
  /** Why it is on the list (public.scam_coin.kind: bundle, volume_bot, drip, owner). */
  readonly listedAs?: string | null;
  /** calls.ts said the peak had too little money behind it. */
  readonly thinTrading?: boolean;
  /** The card's liquidity in dollars, when the row has a card. */
  readonly liquidityUsd?: number | null;
}

export interface MintRules {
  readonly complete: boolean;
  readonly issuanceRevoked: boolean | null;
  readonly freezeRevoked: boolean | null;
  readonly hasTransferFee: boolean;
  readonly hasTransferHook: boolean;
}

/** The list's kinds in words (store 0178). */
const LISTED_AS: Readonly<Record<string, string>> = {
  bundle: ' (dev bundled supply)',
  volume_bot: ' (fake volume)',
  drip: ' (slow dev sell-off)',
  owner: ' (marked by the owner)',
};

const pct = (share: number) => `${Math.round(share * 100)}%`;
const v = (m: unknown): unknown => (typeof m === 'object' && m !== null ? (m as Record<string, unknown>)['v'] : undefined);
const n = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const field = (o: unknown, k: string): unknown => (typeof o === 'object' && o !== null ? (o as Record<string, unknown>)[k] : undefined);

/**
 * The verdict from what was read. Pure. `holders` is the holder read's parsed body (null: unread),
 * `mint` the decoded mint account (null: unread).
 */
export function verdictOf(mint: MintRules | null, holders: unknown, hints: ScamHints, atMs: number): ScamVerdict {
  const reasons: string[] = [];
  const notChecked: string[] = ['dev_history: creators kept only since 24 Nov 2026, no rug outcomes kept'];
  let hard = false;
  let score = 0;
  const add = (reason: string, points: number) => {
    reasons.push(reason);
    score += points;
  };
  const hardFlag = (reason: string) => {
    reasons.push(reason);
    hard = true;
  };

  if (hints.listed === true) hardFlag(`on Insidor scam list${LISTED_AS[hints.listedAs ?? ''] ?? ''}`);

  if (mint === null || !mint.complete) {
    notChecked.push('mint_account: unread');
  } else {
    if (mint.issuanceRevoked === false) hardFlag('mint authority live');
    if (mint.freezeRevoked === false) hardFlag('freeze authority live');
    if (mint.hasTransferFee) hardFlag('transfer fee (sell tax)');
    if (mint.hasTransferHook) hardFlag('transfer hook');
  }

  const holdersRead = holders !== null && field(holders, 'kind') === 'read';
  if (!holdersRead) {
    notChecked.push('holders: unread');
    notChecked.push('liquidity_lock: unread');
  } else {
    const top10 = n(v(field(holders, 'top10')));
    if (top10 !== null) {
      if (top10 >= WEIGHTS.top10Heavy.at) add(`top 10 hold ${pct(top10)}`, WEIGHTS.top10Heavy.points);
      else if (top10 >= WEIGHTS.top10High.at) add(`top 10 hold ${pct(top10)}`, WEIGHTS.top10High.points);
    }
    const bundle = n(field(field(v(field(holders, 'bundle')), 'holds'), 'v'));
    if (bundle !== null) {
      if (bundle >= WEIGHTS.bundleHeavy.at) add(`bundle still holds ${pct(bundle)}`, WEIGHTS.bundleHeavy.points);
      else if (bundle >= WEIGHTS.bundleHigh.at) add(`bundle still holds ${pct(bundle)}`, WEIGHTS.bundleHigh.points);
    } else {
      notChecked.push('bundle: launch not recorded');
    }
    const dev = n(v(field(holders, 'dev')));
    if (dev !== null && dev >= WEIGHTS.devHolds.at) add(`dev holds ${pct(dev)}`, WEIGHTS.devHolds.points);
    const snipers = n(field(field(v(field(holders, 'snipers')), 'holds'), 'v'));
    if (snipers !== null && snipers >= WEIGHTS.snipersHold.at) add(`snipers hold ${pct(snipers)}`, WEIGHTS.snipersHold.points);
    const vol = v(field(holders, 'volume1h'));
    const total = n(field(vol, 'total'));
    const real = n(field(vol, 'real'));
    if (total !== null && real !== null && total > 0) {
      const wash = 1 - real / total;
      if (wash >= WEIGHTS.washShare.at) add(`${pct(wash)} of last hour's volume is wash`, WEIGHTS.washShare.points);
    } else {
      notChecked.push('wash_volume: hour not watched');
    }
    const top = field(holders, 'top');
    const onCurve = Array.isArray(top) && top.some((h) => field(h, 'kind') === 'curve');
    if (!onCurve) notChecked.push('liquidity_lock: in a pool, lock or burn not checked');
  }

  if (hints.thinTrading === true) add('thin trading behind its peak', WEIGHTS.thinTrading.points);
  if (typeof hints.liquidityUsd === 'number' && hints.liquidityUsd < WEIGHTS.lowLiquidity.atUsd) {
    add(`low liquidity ($${Math.round(hints.liquidityUsd).toLocaleString('en-US')})`, WEIGHTS.lowLiquidity.points);
  }

  const nothingRead = (mint === null || !mint.complete) && !holdersRead && hints.listed !== true;
  const scamScore = hard ? 100 : Math.min(100, score);
  return {
    scam: nothingRead ? null : hard || scamScore >= SCAM_AT,
    scamScore: nothingRead ? null : scamScore,
    scamReasons: reasons,
    scamNotChecked: notChecked,
    scamCheckedAt: new Date(atMs).toISOString(),
  };
}

/**
 * The mint account's rules, read once per coin and kept MINT_KEEP_MS (an authority once revoked cannot come back).
 * Shared by this check and the coin page's honeypot row (coin-gecko.ts `transferRules`), so one cache and one
 * decoding serve both. Null: no chain configured, or the read failed (never "no rules").
 */
export function createMintRules(mintAccount: ((address: string) => Promise<unknown>) | null, now: () => number = Date.now) {
  const mints = new Map<string, { at: number; rules: MintRules }>();
  return async function mintRules(address: string): Promise<MintRules | null> {
    if (mintAccount === null) return null;
    const hit = mints.get(address);
    if (hit !== undefined && now() - hit.at < MINT_KEEP_MS) return hit.rules;
    try {
      const rules = toTransferRules(await mintAccount(address));
      if (rules.complete) {
        if (mints.size >= KEEP_COINS) mints.clear();
        mints.set(address, { at: now(), rules });
      }
      return rules;
    } catch {
      return null;
    }
  };
}
export type MintRulesRead = ReturnType<typeof createMintRules>;

/** A transfer fee or hook ('some'), neither ('none'), or not read (null): the coin page's `transferRules`. */
export function transferRulesOf(rules: MintRules | null): 'none' | 'some' | null {
  if (rules === null || !rules.complete) return null;
  return rules.hasTransferFee || rules.hasTransferHook ? 'some' : 'none';
}

export interface ScamCheckDeps {
  /** The mint account read (the adapter's `tokenAccountState`); null: no chain configured. */
  readonly mintAccount: ((address: string) => Promise<unknown>) | null;
  /** A shared mint-rules reader (createMintRules); absent: one is made from `mintAccount`. */
  readonly mintRules?: MintRulesRead;
  /** The Info tab's holder deps exactly as the phone's route gets them. Absent: holders unread. */
  readonly holders?: HoldersDeps;
  readonly now?: () => number;
}

/** One verdict per coin, kept KEEP_MS; a failed source is said in the verdict, never thrown. */
export function createScamCheck(deps: ScamCheckDeps) {
  const now = deps.now ?? Date.now;
  const kept = new Map<string, { at: number; verdict: ScamVerdict }>();
  const mintRules = deps.mintRules ?? createMintRules(deps.mintAccount, now);

  async function holdersOf(address: string): Promise<unknown> {
    if (deps.holders === undefined) return null;
    try {
      const r = await coinHolders(`solana:${address}`, deps.holders);
      return r.status === 200 ? JSON.parse(r.body) : null;
    } catch {
      return null;
    }
  }

  return async function check(address: string, hints: ScamHints = {}): Promise<ScamVerdict> {
    const hintKey = `${address}:${hints.listed === true ? 1 : 0}${hints.thinTrading === true ? 1 : 0}:${hints.liquidityUsd ?? ''}`;
    const hit = kept.get(hintKey);
    if (hit !== undefined && now() - hit.at < KEEP_MS) return hit.verdict;
    const [mint, holders] = await Promise.all([mintRules(address), holdersOf(address)]);
    const verdict = verdictOf(mint, holders, hints, now());
    /* Only a verdict whose sources all answered is kept: one with an unread source is asked again next time. */
    if (!verdict.scamNotChecked.some((r) => r.endsWith(': unread'))) {
      if (kept.size >= KEEP_COINS) kept.clear();
      kept.set(hintKey, { at: now(), verdict });
    }
    return verdict;
  };
}

export type ScamCheck = ReturnType<typeof createScamCheck>;
