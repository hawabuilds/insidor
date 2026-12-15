/**
 * The read process. Load configuration, open one pool, listen, shut down.
 *
 * There is no logic here and there is none anywhere else in this package either.
 * The projection was built once, by services/project, running as the service role
 * which can read `public.observation` and apply the censoring rules. What arrives
 * here is finished wire JSON. This process selects it and hands it over.
 *
 * ★ THE POOL IS OPENED WITH cfg.databaseUrl, WHICH IS DATABASE_URL_APP AND NOTHING
 * ELSE. See config.ts: the app role has no USAGE on `internal` or `raw` and no
 * SELECT on `public.observation`, so the safety of this service is enforced by
 * Postgres rather than by review. There is no second credential in this file and
 * there must never be one (the LISTEN connection's URL is the same app login on the
 * session pooler, and config.ts refuses anything else) — the moment this process can also open a service-role
 * pool, every guarantee above becomes a claim about code that could be edited, and
 * the leak this whole architecture is arranged to make impossible becomes a leak
 * that is merely unlikely.
 */

import { Client, Pool } from 'pg';

import { DEFAULT_POLICY } from '@insidor/contracts';
import { OBSERVED_ASSET_ORIGINS } from '@insidor/contracts/asset.ts';
import { portfolioReader } from '@insidor/chain-portfolio';
import { dexscreenerProfiles, dexscreenerQuotes, dexscreenerSearch, httpClient as dexscreenerPairs, type CoinProfile } from '@insidor/market-dexscreener';
import { unclaimedCreatorFees } from '@insidor/venue-solana-pumpfun/curve-trade.ts';
import { geckoterminal } from '@insidor/market-geckoterminal';
import { geckoterminalHolders, keyHeaders } from '@insidor/market-geckoterminal/holders.ts';
import { geckoterminalTokenPrices } from '@insidor/market-geckoterminal/prices.ts';
import { chainClient, coinHolders as chainHolders, curveAddress, curveProgressOf, holderList as chainHolderList, INITIAL_REAL_TOKEN_UNITS } from '@insidor/venue-solana-pumpfun';
import { curvePlaces } from '@insidor/venue-solana-pumpfun/curve-rpc.ts';

import { createInstantSearch, meiliEngine, startSearchSync } from './instant-search.ts';
import { loadReadConfig } from './config.ts';
import { BOARD_CHANNEL, createNotifier, type ListenSocket } from './listen.ts';
import { SOL } from './holding-prices.ts';
import { createLogger, errorText } from './log.ts';
import { createPostSheet } from './post-sheet.ts';
import { createPrepared, type PreparedAnswers } from './prepared.ts';
import { handle } from './routes.ts';
import { createNarrativeLists } from './narrative-sorts.ts';
import { createDesktopColumns } from './desktop-columns.ts';
import { createSorts } from './post-sorts.ts';
import { createBadgePics } from './badge.ts';
import { createBadgeVideo } from './badge-video.ts';
import { createBadgeStill } from './badge-still.ts';
import { createBadgeLive } from './badge-live.ts';
import { createRunningCoins } from './running-coins.ts';
import { createCalls } from './calls.ts';
import { createOvernight } from './overnight.ts';
import { createMintRules, createScamCheck, transferRulesOf } from './scam-check.ts';
import { createLaunchOdds } from './launch-odds.ts';
import { createMarketWarm } from './market-warm.ts';
import { heldTradesFrom } from './own-market.ts';
import { archiveFromEnv, createEarlyBuys } from './early-buys.ts';
import { chainwatchVolume, LIST_PAGES } from './coin-holders.ts';
import { dexPool } from './dex-pool.ts';
import { coinHitFromQuote, createSearch } from './search.ts';
import { createTradeCard } from './trade-card.ts';
import { createWallet } from './wallet.ts';
import { createReadServer } from './server.ts';
import { createBoardStream } from './stream.ts';
import { createLiveCoins } from './live-coins.ts';
import { createTheses } from './theses.ts';
import { createCoinGecko, ourCreator } from './coin-gecko.ts';
import { createGeckoStream, type StreamSocket } from './gecko-stream.ts';
import { createDaySpend } from './day-spend.ts';
import { createGeckoBudget } from './gecko-budget.ts';
import { createGeckoPrimary, type GeckoQuote } from './gecko-primary.ts';
import type { CoinCaps } from './coin-caps.ts';
import { createOlderHistory, paidDays } from './older-history.ts';
import { archiveGet, archivePut, readArchiveConfig } from '@insidor/storage-supabase/r2-archive.ts';
import { createDeposits } from './deposits.ts';

const log = createLogger();

/**
 * Tuned to match the app role in store/src/client.ts, so the two agree about what
 * this credential is for. The statement timeout is the important one: a read surface
 * has a person waiting on the other end, and a query that has run for five seconds
 * has already failed as far as they are concerned. Better to release the connection
 * than to hold it for an answer nobody is still watching for.
 */
/* Three, not five: the pool sits behind the transaction pooler and a page's reads are short,
   and every process's pool adds up against the same pooler (store/src/client.ts counts it). */
const POOL_MAX = 3;
/**
 * An unused client is closed after this long. Two minutes, not ten seconds: opening a connection to
 * the database costs several round trips (TCP, TLS, the login exchange), about half a second from
 * another continent, and paying that on the first read after every ten quiet seconds was most of a
 * cold request. Three connections held is the most this pool can ever hold anyway (POOL_MAX).
 */
const IDLE_CLIENT_MS = 120_000;
/** A market data request is abandoned after this long: a person is waiting on the token page. */
const MARKET_TIMEOUT_MS = 6_000;
/** A curve account read is kept this long; the page polls, and a curve moves trade by trade. */
const CURVE_KEEP_MS = 15_000;
/** chainwatch is on the same private network: a reply slower than this is taken as no reply, and the market source answers. */
const HELD_TRADES_TIMEOUT_MS = 400;
/** A coin's profile (links, day volume) is kept this long: a page polls, and links rarely change. */
const PROFILE_KEEP_MS = 60_000;
/** Profiles held at once; past it the oldest-kept go, so a day of opened coins cannot grow the process. */
const PROFILES_KEPT = 2_000;
const STATEMENT_TIMEOUT_MS = 5_000;
/**
 * Built at boot and kept current from then on (prepared.ts): For You, the board, and the Narratives
 * tab's first page in its default sort and the next most used, exactly as the phone asks for them.
 */
const WARM_URLS = ['/rising/fyp', '/rising/fyp/tick', '/board/default', '/narratives/default/all?sort=new&offset=0', '/narratives/default/all?sort=trending&offset=0'];
const IDLE_IN_TRANSACTION_TIMEOUT_MS = 30_000;

/**
 * A channel name is a SQL identifier, so `LISTEN $1` is a syntax error and the name has to
 * reach the statement as text. That is the one place in this service where a value is
 * concatenated into SQL, so the value is checked against a shape that cannot carry a quote,
 * a semicolon or a space — and it is a module constant in listen.ts, never anything a
 * request touched. The view id travels in the notification payload, where it is data.
 */
const SAFE_CHANNEL = /^[a-z_][a-z0-9_]{0,62}$/;

/**
 * The dedicated listening connection.
 *
 * ★ NOT FROM THE POOL, and listen.ts explains why at length: `LISTEN` is session state,
 * `pg-pool` destroys an idle client after ten seconds, and the subscription then disappears
 * with no error and no event. One `Client`, held for the process lifetime, reopened by the
 * notifier's reconnect loop whenever it dies.
 *
 * It uses cfg.listenUrl — the SAME app credential as the pool, on the session pooler,
 * because the pool may be on the transaction pooler where a LISTEN silently does nothing.
 * There is no second credential in this process and there must never be one; config.ts
 * refuses a listen URL with a different login, and is the argument.
 */
function pgListenSocket(connectionString: string): ListenSocket {
  const client = new Client({
    connectionString,
    application_name: 'insidor-read-listen',
    keepAlive: true,
  });

  let announced = false;
  let onClosed: (reason: string) => void = () => {};
  /* Fired at most once per socket. A pg Client can emit both 'error' and 'end' for the same
     death, and two losses would schedule two reconnect loops for one dropped connection. */
  const closedOnce = (reason: string): void => {
    if (announced) return;
    announced = true;
    onClosed(reason);
  };

  /* Registered before connect, deliberately: an unhandled 'error' on an EventEmitter takes
     the process down, and a database restart is not a reason for the read surface to die. */
  client.on('error', (e: unknown) => closedOnce(errorText(e)));
  client.on('end', () => closedOnce('the listening connection ended'));

  return {
    connect: async () => {
      await client.connect();
    },
    listen: async (channel) => {
      if (!SAFE_CHANNEL.test(channel)) throw new Error('refusing to LISTEN on a channel name that is not a plain identifier');
      await client.query(`listen ${channel}`);
    },
    onNotification: (handler) => {
      client.on('notification', (message) => {
        if (message.channel !== BOARD_CHANNEL) return;
        handler(message.payload ?? null);
      });
    },
    onClosed: (handler) => {
      onClosed = handler;
    },
    end: async () => {
      announced = true;
      await client.end();
    },
  };
}

async function main(): Promise<void> {
  // The ONE read of process.env in this service. Throws, loudly, before anything is
  // opened, if DATABASE_URL_APP is missing — and never substitutes DATABASE_URL.
  const cfg = loadReadConfig(process.env);

  const pool = new Pool({
    connectionString: cfg.databaseUrl,
    application_name: 'insidor-read',
    max: POOL_MAX,
    statement_timeout: STATEMENT_TIMEOUT_MS,
    idle_in_transaction_session_timeout: IDLE_IN_TRANSACTION_TIMEOUT_MS,
    idleTimeoutMillis: IDLE_CLIENT_MS,
    keepAlive: true,
  });

  /* An idle client that errors emits on the pool, and an unhandled 'error' event on
     an EventEmitter takes the process down. A database restart is not a reason for
     the read surface to die. */
  pool.on('error', (e) => log.error('idle client failed', { err: errorText(e) }));

  const deps = {
    db: { query: async (sql: string, params: readonly unknown[]) => (await pool.query(sql, [...params])).rows },
    log,
  };

  /* The live channel and the thing that feeds it. The stream holds the browsers; the
     notifier holds the one database subscription and fans out to them. They are separate
     because the failure modes are separate: a browser going away is routine and costs one
     socket, the database going away is an outage that every attached browser has to be told
     about — and the telling is what makes a dead board look different from a quiet one. */
  const stream = createBoardStream(deps);
  /* Made below, once every route's dependency exists; a frame announced before then has nothing kept to rebuild. */
  let kept: PreparedAnswers | null = null;
  const notifier = createNotifier({
    open: () => pgListenSocket(cfg.listenUrl),
    log,
    /* The tick is not used to decide anything: the frame is re-read from the table through
       the same statements the polled route uses. Acting on a number from a payload anyone
       can forge is the one thing this must not do. */
    onFrame: (viewId) => {
      stream.publish(viewId);
      kept?.changed();
    },
    onListening: () => stream.linkUp(),
    onLost: () => stream.linkDown(),
  });

  /* A coin's market data, read when a token page opens (market.ts). The curve reader needs an
     RPC; without one, curve progress is a dash. Each curve read is kept fifteen seconds. */
  const chain = cfg.rpcUrl === null ? null : chainClient({ launchpadBaseUrl: '', rpcUrl: cfg.rpcUrl, fetch: globalThis.fetch });
  const curves = new Map<string, { at: number; progress: number | null }>();
  const pictures = new Map<string, string | null>();
  /* ★ A token page's pool from the keyless pair source (dex-pool.ts), so the market source's minute
     buys candles and trades only; the market source finds the pool itself only when that fails. */
  const poolOf = dexPool(dexscreenerPairs({ baseUrl: 'https://api.dexscreener.com', fetch: globalThis.fetch, timeoutMs: MARKET_TIMEOUT_MS }).pairsForToken);
  const marketData = geckoterminal({
    plan: cfg.marketData.plan,
    ...(cfg.marketData.apiKey === null ? {} : { apiKey: cfg.marketData.apiKey }),
    baseUrl: cfg.marketData.baseUrl,
    fetch: globalThis.fetch,
    timeoutMs: MARKET_TIMEOUT_MS,
    now: Date.now,
    poolOf,
  });
  /* ★ An older coin's chart from the keyless public API when `MARKET_OLDER_CANDLES=free` (config.ts).
     ★ NOT A SECOND CLIENT WHEN THE MAIN ONE IS ALREADY KEYLESS (2026-11-14, SKYNET "could not be read"):
     two clients of one free API kept two caches and two minute budgets, so the For You read-ahead
     warmed the one token pages never read, and every cold page asked the vendor itself. One client
     shares one cache: what the read-ahead, search and the profile read, a token page shows at once. */
  const olderCoins = cfg.olderCandlesFree && cfg.marketData.plan !== 'free'
    ? geckoterminal({ plan: 'free', baseUrl: 'https://api.geckoterminal.com/api/v2', fetch: globalThis.fetch, timeoutMs: MARKET_TIMEOUT_MS, now: Date.now, poolOf })
    : undefined;
  /* ★ What today has spent on CoinGecko, kept across restarts in the private archive bucket (day-spend.ts), so a deploy
     never hands out a fresh day. Written every 30 s while it changes. No bucket configured: counted in memory. */
  const spendArchive = readArchiveConfig(process.env);
  const geckoSpend = createDaySpend({
    store: spendArchive === null ? null : {
      get: async (path) => {
        const bytes = await archiveGet(spendArchive, globalThis.fetch, path, 5_000);
        return bytes === null ? null : new TextDecoder().decode(bytes);
      },
      put: (path, body) => archivePut(spendArchive, globalThis.fetch, path, body, 'application/json', 10_000),
    },
    now: Date.now,
    log: deps.log,
    saveEveryMs: 30_000,
    prefix: 'gecko-spend',
  });
  /* ★ CoinGecko's live price for the open coin pages our recording does not trade live (gecko-stream.ts), on the coin
     page's key: ten coins at most, each dropped a minute after its page stops reading, a tick served two minutes, and
     15,000 messages a UTC day (1,500 credits; with the REST reads' 13,000 below, 14,500 a day, 449,500 in a 31-day
     month, under the Analyst plan's 500k). Both day counts survive a restart (geckoSpend above). No key: nothing is
     streamed and pages move as before. */
  const liveStream = createGeckoStream({
    apiKey: cfg.coinGeckoPageKey,
    now: Date.now,
    log: deps.log,
    connect: (url, headers) => new WebSocket(url, { headers }) as unknown as StreamSocket,
    max: 10,
    idleMs: 60_000,
    freshMs: 120_000,
    perDay: 15_000,
    day: geckoSpend.counter('stream'),
  });
  /* ★ The service's one budget for the coin page's CoinGecko key (gecko-budget.ts): 12 calls a minute and 13,000 a day,
     the day kept across restarts. Spent by the coin page's check, traders and creator (coin-gecko.ts, below), by a
     one-day chart's days older than the keyless read's six months (older-history.ts), and by the market's prices, caps
     and charts (gecko-primary.ts, below), never by two budgets of 12.
     ★ THE MONTH (Analyst plan, 500,000 credits): 13,000 REST + 1,500 of stream (15,000 messages) = 14,500 a day,
     449,500 in a 31-day month; the 50,500 left (about 1,600 a day) is notify's freeze screen (its own key on the same
     plan, one call per screened coin, kept 5 minutes, capped at 1,500 a day there). Raise the day only with that sum
     redone. 650 an hour (the day over 24 is 542) spreads the day so a busy morning cannot spend it all. */
  const geckoBudget = createGeckoBudget({ perMinute: 12, perDay: 13_000, perHour: 650, now: Date.now, day: geckoSpend.counter('rest') });
  /* ★ CoinGecko first for every price, cap and chart (gecko-primary.ts), our own data whenever it does not answer:
     each coin's quote kept a minute (a coin not indexed yet half a minute), thirty coins a call, a read waiting 600 ms
     on it at most; quotes leave 4 of the minute's 12 calls for the charts and checks a person is waiting on, and charts
     leave 3 for the coin page's check, which asks three at once.
     No key: null, and every screen reads as it did before. */
  const geckoPrimary = createGeckoPrimary({
    apiKey: cfg.coinGeckoPageKey,
    fetch: globalThis.fetch,
    now: Date.now,
    log: deps.log,
    budget: geckoBudget,
    timeoutMs: 4_000,
    waitMs: 600,
    quoteKeepMs: 60_000,
    absentKeepMs: 30_000,
    failKeepMs: 15_000,
    quoteLeave: 4,
    chartLeave: 3,
  });
  /* A one-day chart from the coin's first day (older-history.ts): keyless pages first, on the client token pages read
     older coins from, as background reads; the paid key only where keyless has nothing older. Kept for good in the
     archive bucket. A person waits 2.5 s at most; the next poll has the rest. */
  const olderClient = olderCoins ?? marketData;
  const olderHistory = createOlderHistory({
    keyless: (mint, pool, beforeMs) => olderClient.daysBefore(mint, pool, beforeMs, { background: true }).then((rows) => [...rows]),
    paid: cfg.coinGeckoPageKey === null ? null : paidDays(cfg.coinGeckoPageKey, globalThis.fetch, deps.log),
    budget: geckoBudget,
    store: spendArchive === null ? null : {
      get: async (path) => {
        const bytes = await archiveGet(spendArchive, globalThis.fetch, path, 5_000);
        return bytes === null ? null : new TextDecoder().decode(bytes);
      },
      put: (path, body) => archivePut(spendArchive, globalThis.fetch, path, body, 'application/json', 10_000),
    },
    now: Date.now,
    log: deps.log,
    waitMs: 2_500,
    earlierPool: (mint) => (mint.endsWith('pump') ? curveAddress(mint) : null),
  });
  const market = {
    market: marketData,
    primary: geckoPrimary,
    olderHistory,
    liveStream,
    ...(olderCoins === undefined ? {} : { olderCoins }),
    readAhead: true,
    /* Our own candles and chainwatch's latest trades first (own-market.ts); the source above otherwise. */
    heldTrades: heldTradesFrom(cfg.liveUpstreamUrl, HELD_TRADES_TIMEOUT_MS),
    curveProgress:
      chain === null
        ? null
        : async (address: string) => {
            const kept = curves.get(address);
            if (kept !== undefined && Date.now() - kept.at < CURVE_KEEP_MS) return kept.progress;
            const account = await chain.curveAccount(address);
            const progress = account === null ? null : curveProgressOf(account);
            curves.set(address, { at: Date.now(), progress });
            return progress;
          },
    /* The pool's other token's own picture (market.ts `picture`): read from the chain once per token and
       kept, a few hundred tokens at most (SOL, the stablecoins, the stock tokens), so it costs nothing per page. */
    picture:
      chain === null
        ? null
        : async (mint: string) => {
            if (pictures.has(mint)) return pictures.get(mint) ?? null;
            const found = (await chain.imageUris([mint])).get(mint) ?? null;
            if (pictures.size > 2_000) pictures.clear();
            pictures.set(mint, found);
            return found;
          },
    /* A coin no source names a pool for yet: its own curve, by its mint (market.ts `curveOfMint`).
       Not kept: it is asked only for a coin with no pool, usually in its first minute. */
    curveOfMint:
      chain === null
        ? null
        : async (mint: string) => {
            const address = curveAddress(mint);
            const account = await chain.curveAccount(address);
            if (account === null) return null;
            return {
              address,
              progress: curveProgressOf(account),
              complete: account.complete,
              untouched: account.realSolLamports === 0n && account.realTokenUnits === INITIAL_REAL_TOKEN_UNITS,
            };
          },
  };

  const lookupQuotes = dexscreenerQuotes({ baseUrl: 'https://api.dexscreener.com', fetch: globalThis.fetch, timeoutMs: MARKET_TIMEOUT_MS });
  /* The Search tab: our own rows plus the keyless pair source, searched live (search.ts).
     ★ Not the market source since 2026-11-13: on its free minute every keystroke's search spent what a
     token page's chart needs, and its 429s left charts unread; the pair source allows 300 a minute. */
  const search = createSearch({
    ...deps,
    policy: DEFAULT_POLICY.search,
    sources: [
      /* `launchpadToo`: a second question so a common word's other-chain pairs do not crowd the
         launchpad's coins out of the vendor's 30 (adapters/market/dexscreener search.ts). */
      { name: 'dexscreener', source: dexscreenerSearch({ baseUrl: 'https://api.dexscreener.com', fetch: globalThis.fetch, timeoutMs: MARKET_TIMEOUT_MS, launchpadToo: true }) },
    ],
    curveProgress: market.curveProgress,
    /* Only coins that went through pump.fun's curve are searchable (search.ts header): each hit's curve, 100
       mints a call, one call for a whole search's coins. */
    curvePlaces: cfg.rpcUrl === null ? null : async (mints) => (await curvePlaces({ rpcUrl: cfg.rpcUrl ?? '', fetch: globalThis.fetch, timeoutMs: MARKET_TIMEOUT_MS }, mints)).places,
    images: chain === null ? null : (mints) => chain.imageUris(mints),
    market: marketData,
    /* A held coin we never indexed, opened by its address (search.ts `open`): the keyless pair
       source says whether anything lists it and where it trades; its picture is its own, from
       the chain (the header's rule), or none. */
    lookup: async (address) => {
      const [quotes, pictures] = await Promise.all([
        lookupQuotes.quotes([address]),
        chain === null ? Promise.resolve(new Map<string, string>()) : chain.imageUris([address]).catch(() => new Map<string, string>()),
      ]);
      return coinHitFromQuote(address, quotes.get(address), pictures.get(address) ?? null);
    },
    now: Date.now,
  });

  /* The Portfolio tab: public chain data for a wallet, read-only, no key (wallet.ts). */
  const rpcUrl = cfg.rpcUrl;
  const wallet = createWallet({
    ...deps,
    policy: DEFAULT_POLICY.wallet,
    reader: rpcUrl === null ? null : portfolioReader({ rpcUrl, parseUrl: cfg.parseUrl, fetch: globalThis.fetch, timeoutMs: MARKET_TIMEOUT_MS }),
    quotes: dexscreenerQuotes({ baseUrl: 'https://api.dexscreener.com', fetch: globalThis.fetch, timeoutMs: MARKET_TIMEOUT_MS }),
    /* What the pair source cannot price — a coin paired only with another coin — priced from
       every pool it trades in, on its own small budget (holding-prices.ts). */
    tokenPrices: geckoterminalTokenPrices({
      plan: cfg.marketData.plan,
      baseUrl: cfg.marketData.baseUrl,
      headers: keyHeaders(cfg.marketData.plan, cfg.marketData.apiKey),
      fetch: globalThis.fetch,
      timeoutMs: MARKET_TIMEOUT_MS,
      now: Date.now,
    }),
    images: chain === null ? null : (mints) => chain.imageUris(mints),
    primary: geckoPrimary,
    creatorFees: rpcUrl === null ? null : (creator) => unclaimedCreatorFees(rpcUrl, creator),
    /* The profile's best catch and hit rate (catches.ts): the token page's own candles, kept by the adapter. */
    candles: async (mint, timeframe) => (await marketData.coin(mint, timeframe)).candles,
    now: Date.now,
  });

  /* The token page's Info tab and link buttons (coin-about.ts): the market source's profile of the
     coin, kept a minute per coin, and the holder count, on its own small budget. */
  const profiles = dexscreenerProfiles({ baseUrl: 'https://api.dexscreener.com', fetch: globalThis.fetch, timeoutMs: MARKET_TIMEOUT_MS });
  const keptProfiles = new Map<string, { at: number; profile: CoinProfile | null }>();
  const holders = geckoterminalHolders({
    baseUrl: cfg.marketData.baseUrl,
    headers: keyHeaders(cfg.marketData.plan, cfg.marketData.apiKey),
    fetch: globalThis.fetch,
    timeoutMs: MARKET_TIMEOUT_MS,
    now: Date.now,
  });
  /* CoinGecko's quotes for these coins (gecko-primary.ts); none when no key or it does not answer in time. */
  const geckoQuotes = (addresses: readonly string[]): Promise<ReadonlyMap<string, GeckoQuote>> =>
    geckoPrimary === null ? Promise.resolve(new Map()) : geckoPrimary.quotes(addresses).catch(() => new Map());
  const about = {
    /* The market source's profile, with CoinGecko's cap over its own whenever CoinGecko gave one (`marketCapBy`). */
    profile: async (address: string) => {
      const [quote, read] = await Promise.all([
        geckoQuotes([address]).then((q) => q.get(address) ?? null),
        (async () => {
          const kept = keptProfiles.get(address);
          if (kept !== undefined && Date.now() - kept.at < PROFILE_KEEP_MS) return kept.profile;
          const profile = (await profiles.profiles([address])).get(address) ?? null;
          if (keptProfiles.size >= PROFILES_KEPT) keptProfiles.delete(keptProfiles.keys().next().value ?? '');
          keptProfiles.set(address, { at: Date.now(), profile });
          return profile;
        })().then((p) => ({ ok: true as const, p }), (e: unknown) => ({ ok: false as const, e })),
      ]);
      /* The source's outage is the page's outage only when CoinGecko gave no cap either. */
      if (quote?.capUsd == null) {
        if (!read.ok) throw read.e;
        return read.p;
      }
      /* The source unread: only the cap is known (`unread` keeps the other fields' reason as unreadable). */
      const base = read.ok ? read.p : null;
      return { imageUrl: null, links: [], volume24hUsd: null, liquidityUsd: null, ...base, marketCapUsd: quote.capUsd, marketCapBy: 'market' as const, marketCapAt: quote.at, ...(read.ok ? {} : { unread: true }) };
    },
    holders: (address: string) => holders.holders(address),
  };

  /* The phone's post sheet (post-sheet.ts): the post, its author and its coins by market cap,
     priced by the same keyless token read the Portfolio tab uses, kept a minute per post. */
  const postSheet = createPostSheet({
    ...deps,
    quotes: dexscreenerQuotes({ baseUrl: 'https://api.dexscreener.com', fetch: globalThis.fetch, timeoutMs: MARKET_TIMEOUT_MS }),
    images: chain === null ? null : (mints) => chain.imageUris(mints),
    keepMs: DEFAULT_POLICY.search.keepMs,
    now: Date.now,
  });

  /* The flex card after a sell (trade-card.ts): our own trade record, priced in dollars by SOL's
     one-minute candles at each trade's landing from the token page's market data source. */
  const tradeCard = createTradeCard({
    db: deps.db,
    log: deps.log,
    now: Date.now,
    solCandles: async (untilMs, minutes) => (await marketData.history(SOL, untilMs, 1, minutes)).candles,
  });
  /* fomo theses for the chart's trader bubbles (theses.ts). fomoapi.io Bearer key (FOMOAPI_KEY),
     $250+ positions only; newest page every 15 min, four pages of history every 2 h. Null key: theses section absent, nothing asked. */
  /* The mint account's transfer rules, read once per coin per 6 h: the coin page's honeypot row and the briefing's
     scam check (scam-check.ts) share this one cached reader. */
  const mintRules = createMintRules(chain === null ? null : (address: string) => chain.tokenAccountState(address));
  /* CoinGecko's check, top traders and creator record for the coin page (coin-gecko.ts), on its own key and the
     shared budget above (`geckoBudget`: 12 calls a minute and 13,000 a day with the charts and prices), each coin kept
     5 minutes, its creator an hour, a coin CoinGecko has not indexed yet a minute. */
  const coinGecko = createCoinGecko({
    apiKey: cfg.coinGeckoPageKey,
    fetch: globalThis.fetch,
    now: Date.now,
    log: deps.log,
    creatorOf: (mint) => ourCreator((sql, params) => deps.db.query(sql, params), mint),
    /* For the honeypot row (contracts coin-safety.ts honeypotRow): our launch record, and the token's transfer
       rules from the chain through the scam check's own cached reader (one account read per coin per 6 h). */
    launchRecorded: async (mint) => (await deps.db.query('select 1 from public.coin_launch_bundle($1)', [mint]).catch(() => [])).length > 0,
    transferRules: async (mint) => transferRulesOf(await mintRules(mint)),
    keepMs: 300_000,
    creatorKeepMs: 3_600_000,
    youngKeepMs: 60_000,
    perMinute: 12,
    perDay: 13_000,
    budget: geckoBudget,
  });
  const theses = createTheses({ apiKey: cfg.fomoApiKey, fetch: globalThis.fetch, now: Date.now, log: deps.log, recentKeepMs: 900_000, historyKeepMs: 7_200_000, perMinute: 20 });
  /* Deposits from other chains that land as SOL, through Aurora Intents (deposits.ts). Null key: Solana only. */
  const deposits = createDeposits({ apiKey: cfg.auroraIntentsKey, fetch: globalThis.fetch, now: Date.now, log: deps.log, perMinute: 120 });
  /* Insidor's own calls (calls.ts): worked out in the background from the first request, one coin at a time. */
  const calls = createCalls({ db: deps.db, log: deps.log, origins: OBSERVED_ASSET_ORIGINS });
  /* The badge's pictures (badge.ts): our bucket's copies, shrunk to pixel rows. No PICTURE_BASE: a 404. */
  const badgePics = createBadgePics({ base: cfg.pictureBase, fetch: (url) => globalThis.fetch(url, { signal: AbortSignal.timeout(4_000) }) });
  /* The badge feed's unread caps (badge.ts): the token page's kept profiles, the rest in one batched call. */
  const badgeCaps = async (addresses: readonly string[]): Promise<ReadonlyMap<string, number>> => {
    const now = Date.now();
    const stale = addresses.filter((a) => { const k = keptProfiles.get(a); return k === undefined || now - k.at >= PROFILE_KEEP_MS; });
    if (stale.length > 0) {
      const read = await profiles.profiles(stale);
      for (const a of stale) {
        if (keptProfiles.size >= PROFILES_KEPT) keptProfiles.delete(keptProfiles.keys().next().value ?? '');
        keptProfiles.set(a, { at: now, profile: read.get(a) ?? null });
      }
    }
    return new Map(addresses.flatMap((a) => { const cap = keptProfiles.get(a)?.profile?.marketCapUsd; return typeof cap === 'number' ? [[a, cap] as const] : []; }));
  };
  /* Each asked coin's cap now (coin-caps.ts): the same kept profiles as the coin page and the badge, with
     the moment each was read, so the screen can tell a kept minute from a stale hour. */
  /* ★ CoinGecko's cap first (gecko-primary.ts, credited as `by: 'market'`), the market source's profile for every coin
     CoinGecko gave none. When CoinGecko answered for some, the backup's outage costs only the others. */
  const coinCaps: CoinCaps = async (addresses) => {
    const gecko = await geckoQuotes(addresses);
    const capped = (a: string) => gecko.get(a)?.capUsd != null;
    const rest = addresses.filter((a) => !capped(a));
    if (rest.length > 0) await badgeCaps(rest).catch((e: unknown) => {
      if (rest.length === addresses.length) throw e;
    });
    return new Map(addresses.flatMap((a) => {
      const g = gecko.get(a);
      if (g !== undefined && g.capUsd !== null) return [[a, { usd: g.capUsd, atMs: g.at, by: 'market' as const }] as const];
      const k = keptProfiles.get(a);
      const cap = k?.profile?.marketCapUsd;
      return k !== undefined && typeof cap === 'number' ? [[a, { usd: cap, atMs: k.at }] as const] : [];
    }));
  };
  /* The Info tab's holders (coin-holders.ts): three chain calls a coin, kept a minute there. */
  const rpcForHolders = cfg.rpcUrl;
  /* ★ Each coin's first-minute buys (early-buys.ts): chainwatch's book for the last hour, the launch archive since 8 Nov. */
  const early = createEarlyBuys({ chainwatchUrl: cfg.liveUpstreamUrl, archive: archiveFromEnv(process.env), fetch: globalThis.fetch });
  const holderList = {
    read: rpcForHolders === null ? null : (mint: string, wallets: readonly string[], solOf: readonly string[]) => chainHolders({ rpcUrl: rpcForHolders, fetch: globalThis.fetch, timeoutMs: MARKET_TIMEOUT_MS }, mint, wallets, solOf),
    early,
    ...(rpcForHolders === null ? {} : { list: (mint: string, decimals: number) => chainHolderList({ rpcUrl: rpcForHolders, fetch: globalThis.fetch, timeoutMs: MARKET_TIMEOUT_MS }, mint, decimals, LIST_PAGES) }),
    price: async (mint: string) => (await lookupQuotes.quotes([mint])).get(mint)?.priceUsd ?? null,
    ...(cfg.liveUpstreamUrl === null ? {} : { volume: chainwatchVolume(cfg.liveUpstreamUrl) }),
  };
  /* ★ Search as you type, from our own engine (instant-search.ts), and the loops that keep it filled. */
  const engine = cfg.searchEngine === null ? null : meiliEngine(cfg.searchEngine.url, cfg.searchEngine.key);
  if (engine !== null) startSearchSync({ db: deps.db, engine, log: deps.log, now: Date.now });
  const instantSearch = createInstantSearch({ db: deps.db, engine, log: deps.log, policy: DEFAULT_POLICY.search, now: Date.now, caps: coinCaps, market: async (term) => { const r = JSON.parse((await search.coinsOf(term)).body) as { coins?: { items?: Record<string, unknown>[] } }; return r.coins?.items ?? []; }, images: chain === null ? null : (mints) => chain.imageUris(mints) });
  const routeDeps = { ...deps, market, search, instantSearch, wallet, tradeCard, about, holders: holderList, postSheet, sorts: createSorts(), desktopColumns: createDesktopColumns(), narrativeLists: createNarrativeLists(), runningCoins: createRunningCoins(Date.now, DEFAULT_POLICY, deps.log), launchOdds: createLaunchOdds(), theses, coinGecko, deposits, calls, badgePics, badgeCaps, coinCaps };
  /* The replies phones ask for most, kept ready (prepared.ts): rebuilt through the same `handle` a
     request runs, so a kept reply and a live one say the same thing. The notifier above tells it
     when a board frame lands. */
  const prepared = createPrepared({ db: deps.db, log, build: (url) => handle('GET', url, routeDeps, '') });
  kept = prepared;
  /* ★ Every trade of the coins on the phones' screens, from the coin watcher (live-coins.ts). */
  const liveCoins = createLiveCoins(cfg.liveUpstreamUrl, log);
  /* The briefing's scam check (scam-check.ts): the mint account read, and the Info tab's holder read with the phone's own settings. */
  const scamCheck = createScamCheck({
    mintAccount: chain === null ? null : (address: string) => chain.tokenAccountState(address),
    mintRules,
    holders: { ...holderList, db: deps.db, log: deps.log },
  });
  const overnight = createOvernight({ db: deps.db, key: cfg.overnightKey, calls, runningCoins: routeDeps.runningCoins, scamCheck });
  const server = createReadServer({ ...routeDeps, allowedOrigins: cfg.allowedOrigins, stream, prepared, liveCoins, overnight });
  /* The badge's sockets: video (badge-video.ts) and full-resolution pictures (badge-still.ts), the only upgrades this service answers. */
  const badgeVideo = createBadgeVideo({ db: deps.db, log });
  /* The badge's full-resolution pictures (badge-still.ts), on the same kind of socket. */
  const badgeStill = createBadgeStill({ base: cfg.pictureBase, log, fetch: (url) => globalThis.fetch(url, { signal: AbortSignal.timeout(4_000) }) });
  /* The badge feed's one open connection (badge-live.ts): the same answers as the routes and sockets above. */
  const badgeLive = createBadgeLive({ ask: (path) => handle('GET', path, routeDeps, ''), caps: badgeCaps, pics: badgePics, still: badgeStill.still, video: badgeVideo.stream, prepare: badgeVideo.prepare, log });
  server.on('upgrade', (req, socket) => {
    if (!badgeLive.upgrade(req, socket) && !badgeVideo.upgrade(req, socket) && !badgeStill.upgrade(req, socket)) socket.destroy();
  });

  server.listen(cfg.port, () => log.info('listening', { port: cfg.port, origins: cfg.allowedOrigins }));
  notifier.start();
  prepared.start();
  /* The first screens of the app, built at boot so the first phone after a deploy does not wait. */
  prepared.warm(WARM_URLS);
  /* ★ The token pages people are about to open, read ahead (market-warm.ts): the first tap is instant. */
  const marketWarm = createMarketWarm({ db: deps.db, log, market: marketData });
  marketWarm.start();

  const stop = async (signal: string): Promise<void> => {
    log.info('shutting down', { signal, streams: stream.size() });
    /* Streams first. They are the only responses that never finish on their own, so a
       `server.close()` ahead of this would wait for connections that are designed not to
       end and the process would hang until the platform killed it. */
    stream.close();
    liveCoins.close();
    marketWarm.stop();
    liveStream.stop();
    await geckoSpend.stop();
    prepared.close();
    await notifier.close();
    server.close();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGTERM', () => void stop('SIGTERM'));
  process.on('SIGINT', () => void stop('SIGINT'));
}

// Fail loudly. A read service surviving its own unhandled rejection is a process in
// a state nobody designed, still answering the browser.
process.on('uncaughtException', (e) => {
  log.error('uncaught exception', { err: errorText(e) });
  process.exit(1);
});
process.on('unhandledRejection', (e) => {
  log.error('unhandled rejection', { err: errorText(e) });
  process.exit(1);
});

main().catch((e: unknown) => {
  log.error('boot failed', { err: errorText(e) });
  process.exit(1);
});
