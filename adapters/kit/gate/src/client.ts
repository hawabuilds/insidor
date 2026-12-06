/**
 * THE SOCIAL API GATEWAY BOTH SHORT-VIDEO SOURCES ARE READ THROUGH (TikTok from 2026-12-06,
 * Instagram after it): one key, one balance, one price a call, one HTTP shape. Responsible for the
 * request, the vendor's envelope, and turning its refusals into our typed errors — nothing about
 * either platform's posts, which each adapter maps itself.
 *
 * WHY A SHARED KIT AND NOT A CLIENT IN EACH ADAPTER. The two sources bill one account under one
 * vendor token, and the owner's cap is one line for both ($3 a day for TikTok and Instagram
 * together, 2026-12-06). Two copies of the client would be two places to spell the token, the price
 * and the refusal, and the line is only one line if every call is booked under the same name.
 *
 * WHAT THE VENDOR DOES, measured 2026-12-06 with the owner's test balance:
 *   - every answer is `{ ok, meta: { cost_usd, balance_usd, cached, ... }, data }`; only an HTTP 200
 *     is billed, and a cached repeat is billed like a fresh one, so nothing here asks twice hoping
 *     for a free answer;
 *   - an unknown parameter is stripped, not refused, so a filter the vendor lacks (a date order) is
 *     silently ignored — the adapters filter what comes back instead of trusting a parameter;
 *   - `X-AAG-Max-Cost` refuses a call dearer than it, before it is billed: set to a few calls' price
 *     so a vendor price change cannot spend the day's line in one request.
 *
 * What breaks if changed carelessly: booking a failed call at the estimate (`NotCharged` is what
 * stops that), or reading the key anywhere but the injected config — a unit test must never reach
 * the network, and the key must never reach a log line.
 */

import { NotCharged, outOfCredit, rec, vendorAnswered } from '@insidor/vendor-kit';
import type { CredentialSpec, Rec } from '@insidor/vendor-kit';
import type { Price, PriceBook } from '@insidor/meter';

/** The token every call is booked under: one line in the ledger for both sources. */
export const GATE_VENDOR = 'agentapigate';
/** The environment variable holding the key. Shared by both sources: one account. */
export const GATE_KEY = 'AGENTAPIGATE_API_KEY';
export const DEFAULT_GATE_BASE_URL = 'https://api.agentapigate.ai';

/* The most one request may cost; the dearest call used is $0.003 (2026-12-06). */
const MAX_COST_USD = '0.0050';
const DEFAULT_TIMEOUT_MS = 30_000;

/** What a source needs from the environment to read through the gateway: the key, nothing else. */
export const gateCredentials = (source: string): CredentialSpec => ({
  source,
  requires: [
    {
      variable: GATE_KEY,
      note: 'the social API gateway key (TikTok and Instagram share it). Billed per successful call, $0.001 to $0.003.',
      fallback: null,
    },
  ],
});

/* ── prices ───────────────────────────────────────────────────────────── */

const price = (endpoint: string, usdPerUnit: number, unitName: string): Price => ({
  vendor: GATE_VENDOR,
  endpoint,
  unit: 'per-call',
  usdPerUnit,
  unitName,
  measuredAt: '2026-12-06',
});

/** Each endpoint the sources use, at the price its own dry run stated on 2026-12-06. */
export const GATE_ENDPOINTS = {
  tiktokSearch: 'tiktok.search',
  tiktokVideo: 'tiktok.video',
  tiktokUser: 'tiktok.user',
  tiktokSearchWords: 'tiktok.searchwords',
  instagramReels: 'instagram.reels',
  instagramUser: 'instagram.user',
} as const;

export const GATE_PRICES: PriceBook = {
  [`${GATE_VENDOR}:${GATE_ENDPOINTS.tiktokSearch}`]: price(GATE_ENDPOINTS.tiktokSearch, 0.001, 'search page of up to 30 videos'),
  [`${GATE_VENDOR}:${GATE_ENDPOINTS.tiktokVideo}`]: price(GATE_ENDPOINTS.tiktokVideo, 0.001, 'one video'),
  [`${GATE_VENDOR}:${GATE_ENDPOINTS.tiktokUser}`]: price(GATE_ENDPOINTS.tiktokUser, 0.001, 'a creator page of up to 30 videos'),
  [`${GATE_VENDOR}:${GATE_ENDPOINTS.tiktokSearchWords}`]: price(GATE_ENDPOINTS.tiktokSearchWords, 0.003, 'the rising search words'),
  [`${GATE_VENDOR}:${GATE_ENDPOINTS.instagramReels}`]: price(GATE_ENDPOINTS.instagramReels, 0.003, 'reels search page of up to 30'),
  [`${GATE_VENDOR}:${GATE_ENDPOINTS.instagramUser}`]: price(GATE_ENDPOINTS.instagramUser, 0.002, 'an account page of up to 30 reels'),
};

/* ── the balance, as its last answer stated it ────────────────────────── */

export interface GateBalance {
  readonly usd: number;
  readonly at: number;
}
let lastBalance: GateBalance | null = null;
/** For a health line: what the account held after the newest answer. Null before the first. */
export const lastGateBalance = (): GateBalance | null => lastBalance;

/* ── the client ───────────────────────────────────────────────────────── */

export interface GateAnswer {
  /** The vendor's `data`; never null on a success. */
  readonly data: Rec;
  /** What the vendor said this call cost; null when it did not say. */
  readonly costUsd: number | null;
}

export interface GateClient {
  /**
   * One GET. `endpoint` is ours (GATE_ENDPOINTS), for the error message; `path` the vendor's.
   * Null when the vendor answered that the thing asked for does not exist (a deleted video): a
   * fact about the thing, never an outage, and not billed.
   */
  get(endpoint: string, path: string, params: Readonly<Record<string, string | number>>): Promise<GateAnswer | null>;
}

export interface GateConfig {
  readonly apiKey: string;
  readonly baseUrl?: string;
  /** Injected, never imported: a unit test must not be able to reach the network. */
  readonly fetch: typeof globalThis.fetch;
  readonly timeoutMs?: number;
  /** Injected so a recorded answer replays the same; the balance's time only. */
  readonly now: () => number;
}

const numberOr = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Null when no key is set: the source is dormant, and nothing here may pretend otherwise. */
export function gateClient(config: GateConfig): GateClient | null {
  const key = config.apiKey.trim();
  if (key === '') return null;
  const base = (config.baseUrl ?? DEFAULT_GATE_BASE_URL).replace(/\/+$/, '');

  return {
    async get(endpoint, path, params) {
      const query = new URLSearchParams(Object.entries(params).map(([k, v]): [string, string] => [k, String(v)])).toString();
      const url = `${base}${path}${query === '' ? '' : `?${query}`}`;
      const ask = () =>
        config.fetch(url, {
          headers: { authorization: `Bearer ${key}`, accept: 'application/json', 'x-aag-max-cost': MAX_COST_USD },
          signal: AbortSignal.timeout(config.timeoutMs ?? DEFAULT_TIMEOUT_MS),
        });
      let res = await ask();
      /* One retry on the vendor's own fault; neither attempt is billed when it fails. */
      if (res.status >= 500) res = await ask();
      if (res.status === 402) throw outOfCredit(GATE_VENDOR, endpoint, 'balance spent', 402);
      if (res.status === 404) return null;
      if (!res.ok) throw new NotCharged(GATE_VENDOR, endpoint, `responded ${res.status}`, res.status);
      const body = rec(await res.json());
      if (body.ok === false) throw new NotCharged(GATE_VENDOR, endpoint, 'answered not ok');
      vendorAnswered(GATE_VENDOR);
      const meta = rec(body.meta);
      const balance = numberOr(meta.balance_usd);
      if (balance !== null) lastBalance = { usd: balance, at: config.now() };
      return { data: rec(body.data), costUsd: numberOr(meta.cost_usd) };
    },
  };
}
