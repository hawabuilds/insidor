/**
 * Configuration, read exactly once, at boot, in exactly one place.
 *
 * ★ THE ONE LINE IN THIS PACKAGE THAT MATTERS: this service connects with
 * DATABASE_URL_APP and there is no other branch. That credential is the app role,
 * which has no USAGE on `internal` or `raw` and no SELECT on `public.observation`.
 * Its safety is therefore not a promise made in a code review, it is a property of
 * the connection the process holds: a bug in this package — a stray join, an
 * accidental `select *` against the wrong table, a route someone adds in a hurry —
 * cannot read a decision, a policy, a label or a censor reason, because the
 * database refuses the role, not the query.
 *
 * That property survives exactly as long as nobody adds a fallback. So:
 *
 *   1. A missing DATABASE_URL_APP FAILS THE PROCESS AT BOOT. It never falls back to
 *      DATABASE_URL. DATABASE_URL is the internal role — the one that can read every
 *      judgement the system has ever made — and a browser-facing service holding it
 *      is one templating mistake away from publishing the machinery the whole product
 *      rule exists to keep off screen. A read service that will not start is a
 *      five-minute outage; a read service holding the wrong role is unrecoverable,
 *      because you cannot un-serve a payload.
 *
 *   2. DATABASE_URL_APP being byte-identical to DATABASE_URL is also refused. That is
 *      the same mistake wearing the right variable name, and it is the likely one: a
 *      shell that exports one URL for every service, or a deploy config filled in by
 *      copy and paste. The check costs nothing and catches the version of the failure
 *      that would otherwise look correctly configured.
 *
 * PORT and READ_ALLOWED_ORIGINS DO have defaults, unlike every value in
 * services/runner/src/config.ts, and the difference is worth stating because it is
 * not laziness. A defaulted cadence or a defaulted "alerts off" fails SILENTLY —
 * the process runs, looks healthy, and does nothing. A wrong port or a wrong CORS
 * origin fails INSTANTLY and visibly, in the browser's console, on the first
 * request, before anything has been served. Defaults are only dangerous where the
 * wrong value is quiet.
 */

/** Port 8787 by default: the app's dev server is on 5173 and the two must not collide. */
const DEFAULT_PORT = 8787;

/** The market data hosts, by plan. A wrong URL fails loudly on the first token page. */
const MARKET_DATA_URLS = {
  free: 'https://api.geckoterminal.com/api/v2',
  demo: 'https://api.coingecko.com/api/v3/onchain',
  pro: 'https://pro-api.coingecko.com/api/v3/onchain',
} as const;

function marketDataFrom(env: Env): ReadConfig['marketData'] {
  const apiKey = trimmed(env, 'COINGECKO_API_KEY');
  const plan = apiKey === null ? 'free' : trimmed(env, 'COINGECKO_API_PLAN') === 'demo' ? 'demo' : 'pro';
  return { plan, apiKey, baseUrl: trimmed(env, 'MARKET_DATA_URL') ?? MARKET_DATA_URLS[plan] };
}

/** The Vite dev server's origin. See app/vite.config.ts, which pins `server.port`. */
const DEFAULT_ORIGIN = 'http://localhost:5173';

export interface ReadConfig {
  /**
   * The APP role's connection string, from DATABASE_URL_APP. Read-only, `public`
   * only, and denied `public.observation`. Never DATABASE_URL.
   */
  readonly databaseUrl: string;
  /**
   * The SAME app credential for the one dedicated LISTEN connection, from
   * DATABASE_URL_APP_SESSION, or DATABASE_URL_APP when that is unset. It exists because the
   * pool may sit behind the transaction-mode pooler (port 6543), where a LISTEN is dropped
   * with no error, while the listener must hold a session (5432). It is not a second
   * credential: a different login than DATABASE_URL_APP's, or the transaction pooler, or
   * DATABASE_URL itself, is refused at boot — so rule 1 above still holds for both.
   */
  readonly listenUrl: string;
  readonly port: number;
  /**
   * Exact origins allowed to read this surface, matched whole — never a prefix and
   * never a wildcard. A prefix match on "http://localhost:5173" also admits
   * "http://localhost:51731.evil.example", which is a real registrable host.
   */
  readonly allowedOrigins: readonly string[];
  /**
   * The coin watcher's live feed on Railway's private network (LIVE_UPSTREAM_URL, e.g.
   * `http://chainwatch.railway.internal:8080/live`): every trade of the coins phones have open
   * (live-coins.ts). OPTIONAL: unset, GET /live/coins answers and stays quiet, and the screens show
   * the age of the numbers they read. Only an `http(s)://` address is taken.
   */
  readonly liveUpstreamUrl: string | null;
  /**
   * Where a coin's price history and trades are read from (market.ts). With
   * `COINGECKO_API_KEY`, CoinGecko's on-chain API — the pro host, or the public one when
   * `COINGECKO_API_PLAN=demo` — under that plan's request cap; without it, GeckoTerminal's
   * free API under the free cap. `MARKET_DATA_URL` overrides the host.
   */
  readonly marketData: { readonly plan: 'free' | 'demo' | 'pro'; readonly apiKey: string | null; readonly baseUrl: string };
  /**
   * `MARKET_OLDER_CANDLES=free`: an older coin's chart — one our own candles do not cover, so the market
   * source draws it (market.ts) — is read from the keyless public market API, not the paid key (the owner,
   * 2026-10-29: "only for older coin candles"). Everything else keeps `marketData`. Unset: the paid key, as before.
   */
  readonly olderCandlesFree: boolean;
  /**
   * The Solana RPC a coin's bonding curve is read through, built from `HELIUS_API_KEY`. Null
   * when unset: the token page then shows curve progress as a dash, never a guess.
   */
  readonly rpcUrl: string | null;
  /** The parsed-transactions endpoint for a wallet's buy history; null when no key is set. */
  readonly parseUrl: string | null;
  /**
   * Our own search engine on Railway's private network (SEARCH_URL, SEARCH_KEY; instant-search.ts).
   * Null when either is unset: instant search answers 503 and the website waits for the full search.
   */
  readonly searchEngine: { readonly url: string; readonly key: string } | null;
  /**
   * fomoapi.io Bearer key (`FOMOAPI_KEY`). Set: theses are read for every token page from
   * fomoapi.io, filtered to holders above $250. Null: the theses section is simply absent.
   * Never logged, never returned in a reply.
   */
  readonly fomoApiKey: string | null;
  /**
   * CoinGecko key for the coin page's CoinGecko check, top traders and creator record
   * (`COINGECKO_COIN_PAGE_KEY`; coin-gecko.ts). Its own variable, never `COINGECKO_API_KEY`: that one
   * moves every market read onto the paid host. Null: those parts answer "not_configured".
   * Never logged, never returned in a reply.
   */
  readonly coinGeckoPageKey: string | null;
  /**
   * Aurora Intents key (`AURORA_INTENTS_KEY`). Set: the Receive sheet offers deposits from other
   * chains that land as SOL (deposits.ts). Null: those chains answer "not_configured" and only the
   * Solana address is shown. It rides in Aurora's URL path, so it is never logged.
   */
  readonly auroraIntentsKey: string | null;
  /**
   * PICTURE_BASE: the public bucket our picture copies sit in (its post-pics/, author-pics/ and
   * coin-logos/ folders, the ones the phone loads first), read by the badge's picture route
   * (badge.ts). Null: that route is a 404. Only an https address is taken.
   */
  readonly pictureBase: string | null;
  /**
   * OVERNIGHT_KEY: the key the owner's briefing assistant reads GET /overnight with (overnight.ts).
   * Null: that route is a 404. Refused at boot when shorter than OVERNIGHT_KEY_MIN characters — a
   * short key on a public URL is a guessable one. Never logged, never returned in a reply.
   */
  readonly overnightKey: string | null;
}

/** The shortest briefing key accepted. */
const OVERNIGHT_KEY_MIN = 24;

export class ConfigError extends Error {
  constructor(problems: readonly string[]) {
    super(`configuration is not usable; the read service will not start:\n  - ${problems.join('\n  - ')}`);
    this.name = 'ConfigError';
  }
}

type Env = Readonly<Record<string, string | undefined>>;

/** The transaction-mode pooler's port: a LISTEN cannot live there. */
const TRANSACTION_POOLER_PORT = '6543';

function parsedUrl(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

function trimmed(env: Env, key: string): string | null {
  const raw = env[key];
  if (raw === undefined) return null;
  const value = raw.trim();
  return value === '' ? null : value;
}

export function loadReadConfig(env: Env): ReadConfig {
  const problems: string[] = [];

  const databaseUrl = trimmed(env, 'DATABASE_URL_APP');
  const internalUrl = trimmed(env, 'DATABASE_URL');

  if (databaseUrl === null) {
    problems.push(
      'DATABASE_URL_APP is required and was not set. This service is only safe because it ' +
        'holds the app role, which cannot reach internal.*, raw.* or public.observation. ' +
        'Do NOT point it at DATABASE_URL to get it started — that hands the browser-facing ' +
        'process the role that can read every judgement we have ever recorded.',
    );
  } else if (internalUrl !== null && databaseUrl === internalUrl) {
    problems.push(
      'DATABASE_URL_APP is identical to DATABASE_URL, so the read service would connect as ' +
        'the internal role under the app role\'s name. Create a separate LOGIN user granted ' +
        'insidor_app and point DATABASE_URL_APP at that.',
    );
  }

  const listenUrl = trimmed(env, 'DATABASE_URL_APP_SESSION') ?? databaseUrl;
  if (databaseUrl !== null && listenUrl !== null) {
    const pooled = parsedUrl(databaseUrl);
    const session = parsedUrl(listenUrl);
    if (pooled === null || session === null) {
      problems.push('DATABASE_URL_APP or DATABASE_URL_APP_SESSION is not a valid connection URL.');
    } else if (session.port === TRANSACTION_POOLER_PORT) {
      problems.push(
        `The LISTEN connection would use the transaction-mode pooler (port ${TRANSACTION_POOLER_PORT}), ` +
          'which drops a LISTEN with no error, so the live board would never hear a frame. Set ' +
          'DATABASE_URL_APP_SESSION to the same app login on the session pooler (5432).',
      );
    } else if (session.username !== pooled.username || (internalUrl !== null && listenUrl === internalUrl)) {
      problems.push(
        'DATABASE_URL_APP_SESSION must be the same app login as DATABASE_URL_APP, on the session ' +
          'pooler. A different login here is a second credential in a browser-facing process.',
      );
    }
  }

  let port = DEFAULT_PORT;
  const rawPort = trimmed(env, 'PORT');
  if (rawPort !== null) {
    const parsed = Number(rawPort);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65_535) {
      problems.push(`PORT must be an integer in [1, 65535], got ${JSON.stringify(rawPort)}`);
    } else {
      port = parsed;
    }
  }

  const rawOrigins = trimmed(env, 'READ_ALLOWED_ORIGINS');
  const allowedOrigins =
    rawOrigins === null
      ? [DEFAULT_ORIGIN]
      : rawOrigins
          .split(',')
          .map((o) => o.trim())
          .filter((o) => o !== '');
  if (allowedOrigins.length === 0) {
    problems.push('READ_ALLOWED_ORIGINS was set but listed no origin. Unset it to accept the dev origin, or name one.');
  }

  const overnightKey = trimmed(env, 'OVERNIGHT_KEY');
  if (overnightKey !== null && overnightKey.length < OVERNIGHT_KEY_MIN) {
    problems.push(`OVERNIGHT_KEY must be at least ${OVERNIGHT_KEY_MIN} characters. Unset it to turn the briefing feed off.`);
  }

  if (problems.length > 0) throw new ConfigError(problems);

  /* Non-null by construction: `problems` is non-empty whenever databaseUrl is null,
     and the throw above is unconditional. Stated rather than asserted, because a
     non-null assertion here would be the one place a misconfigured URL could pass. */
  const heliusKey = trimmed(env, 'HELIUS_API_KEY');
  return {
    databaseUrl: databaseUrl ?? '',
    listenUrl: listenUrl ?? '',
    port,
    allowedOrigins,
    liveUpstreamUrl: ((u) => (u !== null && /^https?:\/\//.test(u) ? u : null))(trimmed(env, 'LIVE_UPSTREAM_URL')),
    marketData: marketDataFrom(env),
    olderCandlesFree: trimmed(env, 'MARKET_OLDER_CANDLES') === 'free',
    rpcUrl: heliusKey === null ? null : `https://mainnet.helius-rpc.com/?api-key=${heliusKey}`,
    parseUrl: heliusKey === null ? null : `https://api.helius.xyz/v0/transactions?api-key=${heliusKey}`,
    searchEngine: ((url, key) => (url !== null && /^https?:\/\//.test(url) && key !== null ? { url, key } : null))(trimmed(env, 'SEARCH_URL'), trimmed(env, 'SEARCH_KEY')),
    fomoApiKey: trimmed(env, 'FOMOAPI_KEY'),
    coinGeckoPageKey: trimmed(env, 'COINGECKO_COIN_PAGE_KEY'),
    auroraIntentsKey: trimmed(env, 'AURORA_INTENTS_KEY'),
    overnightKey,
    pictureBase: ((u) => (u !== null && /^https:\/\/[^/]+/.test(u) ? u.replace(/\/+$/, '') : null))(trimmed(env, 'PICTURE_BASE')),
  };
}
