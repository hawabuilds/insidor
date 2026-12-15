/**
 * The alert service, assembled. The routes always answer. With NOTIFY=on, these loops run (since
 * 2026-10-20 only a coin just launched for a For You post, launch.ts, and the owner's alarms reach a
 * phone; the rest are written to the list, core alerts.ts 4i):
 * deliver what is queued and push the held groups of follows and likes (seconds), check the
 * watched posts (seconds, watch.ts), check prices, curves and created coins' first buyers
 * (minutes), check the pipeline, what is blowing up on For You and the starred narratives, the owner's outage alarm (each minute, alarm.ts) and his
 * health alarm and Not-a-meme alarm (every five minutes, health-alarm.ts and junk.ts) — each pass independent, a failed pass logged
 * and tried again next time.
 *
 * Every answer a push service gives is logged (host and status, never the device's address) and
 * kept per device for the routes and the deliverer to write on its row (devices.ts).
 */

import pg from 'pg';

import { DEFAULT_POLICY } from '@insidor/contracts';
import { portfolioReader, positionsFrom, tradesFromTx } from '@insidor/chain-portfolio';
import { privyIdentity } from '@insidor/identity-privy';
import { walletApi } from '@insidor/identity-privy/wallets.ts';
import { chainClient } from '@insidor/venue-solana-pumpfun';
import { dexscreenerQuotes } from '@insidor/market-dexscreener';
import { webPushSender } from '@insidor/push-webpush';
import { curveOf } from '@insidor/venue-solana-pumpfun/curve-facts.ts';

import { ALARM_LOOP_MS, alarmMemory, checkAlarms, JUDGE_VENDOR_OF_ROLE } from './alarm.ts';
import { checkHealth, HEALTH_LOOP_MS, healthMemory } from './health-alarm.ts';
import { checkJunk, JUNK_LOOP_MS, junkMemory } from './junk.ts';
import { checkLaunches, queuePicks } from './launch.ts';
import { queueSubjectNews } from './subject-news.ts';
import { queueComebacks } from './comeback-push.ts';
import { queueNewsPushes } from './news-push.ts';
import { queueRaces } from './pvp-race-push.ts';
import { calloutBoard, calloutKey, probeBoard } from '@insidor/venue-solana-pumpfun/callout.ts';
import { createSender, solBalanceOf, tradeServiceTrader } from './pump-callout.ts';
import { readAttention, xLookup } from './attention.ts';
import { createShadow } from './callout-shadow.ts';
import { httpClient } from '@insidor/platform-x/client.ts';
import { DEFAULT_BASE_URL } from '@insidor/platform-x/credentials.ts';
import { PgObservationRepo } from '@insidor/store/repo/observations.ts';
import { PgReadingsRepo } from '@insidor/store/repo/readings.ts';
import { ownerIds } from './alarm.ts';
import { queue as queueAlert } from './deliver.ts';
import { claimPotBuys, NO_POT, runPotBuys, runPotSells, type PotEnv } from './pot.ts';
import { loadNotifyConfig } from './config.ts';
import { checkBlowingUp } from './blowing-up.ts';
import { checkCreatorBuyers, type CreatorState } from './creator-buyers.ts';
import { deliverGroups, deliverQueued } from './deliver.ts';
import { earlyScreen } from './early-screen.ts';
import { sendCrash } from './send-crash.ts';
import { createFreezeLookup } from './freeze-check.ts';
import { useFreezeLookup } from './push-screens.ts';
import { checkStarred } from './starred.ts';
import { pacer, serve } from './http.ts';
import { checkMarket, type MarketPorts } from './market.ts';
import type { Answer } from './devices.ts';
import { checkPipeline } from './pipeline.ts';
import { handle } from './routes.ts';
import { checkWatched, type WatchState } from './watch.ts';

const P = DEFAULT_POLICY.notify;
const cfg = loadNotifyConfig(process.env);
/* The people role's pool. Every statement here is one standalone query — no LISTEN, no lock, no
   SET, no transaction held across calls — so DATABASE_URL_PEOPLE may be the transaction-mode
   pooler (6543), and is on Railway. Three clients and closed after ten idle seconds: each
   process's pool adds up against the same pooler, and a request here is short. */
const POOL_MAX = 3;
const IDLE_CLIENT_MS = 10_000;
const pool = new pg.Pool({ connectionString: cfg.databaseUrl, max: POOL_MAX, idleTimeoutMillis: IDLE_CLIENT_MS, application_name: 'insidor-notify', keepAlive: true });
const db = { query: async <R>(sql: string, params?: readonly unknown[]) => (await pool.query(sql, params as unknown[])).rows as R[] };
const log = (level: 'info' | 'error', msg: string, f: Record<string, unknown> = {}) => (level === 'error' ? console.error : console.log)(JSON.stringify({ level, msg, ...f }));
/* ★ A DROPPED IDLE CONNECTION IS LOGGED, NEVER FATAL. When the database's pooler drops a
   connection this pool holds idle, pg emits 'error' on the pool, and an 'error' event nobody listens
   for ends the process. On 2026-10-21 at about 12:09 UTC it did, in this service and its twin at once
   ("Connection terminated unexpectedly", then ELIFECYCLE exit 1), and both were down until Railway
   restarted them at 12:18: every Notifications open in between said it could not load. The TLS
   fields in that dump (authorizationError SELF_SIGNED_CERT_IN_CHAIN) are the socket's own record of
   an unverified certificate, which this connection accepts and had worked under for days; they are
   not why it dropped. The pool opens a new connection on the next query; a query that was on the
   dropped one fails alone, as a 500 for that one request. */
pool.on('error', (e) => log('error', 'idle database connection dropped; the next query opens a new one', { err: e.message.slice(0, 200) }));
/* The push service's last answer per device, filed by endpoint for devices.ts; each one logged by host. */
const answers = new Map<string, Answer>();
const push = webPushSender(cfg.vapid, undefined, (r) => {
  answers.set(r.endpoint, { status: r.status, reason: r.reason, host: r.host });
  if (answers.size > 5_000) answers.clear();
  log(r.ok ? 'info' : 'error', r.ok ? 'push taken' : 'push refused', { host: r.host, status: r.status, ...(r.reason === '' ? {} : { reason: r.reason }) });
});
/* The market source's quotes (free), for the cap a coin push says. */
const dex = dexscreenerQuotes({ baseUrl: 'https://api.dexscreener.com', fetch: globalThis.fetch, timeoutMs: 6_000 });
const quotes = async (mints: readonly string[]) => new Map([...(await dex.quotes(mints))].map(([mint, q]) => [mint, { marketCapUsd: q.marketCapUsd, change: { h24: q.change.h24 } }]));
/* A new coin's metadata document, for a watched post's link (watch.ts): a short, bounded, free read. */
const METADATA_TIMEOUT_MS = 2_500;
const METADATA_MAX_BYTES = 64 * 1024;
const fetchText = async (url: string): Promise<string | null> => {
  const r = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(METADATA_TIMEOUT_MS) });
  if (!r.ok) return null;
  const text = await r.text();
  return text.slice(0, METADATA_MAX_BYTES);
};

/* ★ The freeze screen (freeze-check.ts): every coin push's screens ask it, cut at 1.5 s. No key: off, said once. */
useFreezeLookup(createFreezeLookup({ apiKey: cfg.freezeKey, fetch: globalThis.fetch, now: Date.now, policy: P.launch.screens.freeze, log: (msg, f) => log('info', msg, f) }));

/* ★ The pot (pot.ts): the provider's wallet list (app secret only, no signing key here) and the chain's balance read. */
const potChain = cfg.rpcUrl === null ? null : chainClient({ launchpadBaseUrl: '', rpcUrl: cfg.rpcUrl, fetch: globalThis.fetch });
const potWallets = cfg.pot.appSecret === null ? null : walletApi({ appId: cfg.appId, appSecret: cfg.pot.appSecret, fetch: globalThis.fetch });
const potEnv: PotEnv = {
  ...NO_POT,
  tradeUrl: cfg.pot.tradeUrl,
  secret: cfg.pot.secret,
  signerId: cfg.pot.signerId,
  policyId: cfg.pot.policyId,
  userWallets: potWallets === null ? null : (userId) => potWallets.userWallets(userId),
  tokenBalance: potChain === null ? null : async (owner, mint) => {
    const b = await potChain.tokenBalance(owner, mint);
    return /^\d+$/.test(b.amount) ? BigInt(b.amount) : null;
  },
  log: (msg, f) => log('info', msg, f),
};
/* A coin push queued: every pot that is on claims its buy in the same pass (pot.ts claimPotBuys). */
const onPushed = async (c: { address: string; symbol: string; itemId: string | null; capUsd: number | null; everyPickOnly: boolean }): Promise<void> => {
  try {
    const n = await claimPotBuys(db, P.pot, c);
    if (n > 0) {
      log('info', 'pot buys claimed', { address: c.address, pots: n });
      /* ★ Bought the moment the push is queued, not at the next buy pass: not awaited, so the push pass goes on.
         The pass below stays as the net; only one of them can move a claim to sent (pot.ts runPotBuys). */
      void runPotBuys(db, P.pot, potEnv, Date.now()).catch((e: unknown) => log('error', 'pot buys failed', { err: e instanceof Error ? e.message.slice(0, 200) : String(e) }));
    }
  } catch (e) {
    log('error', 'pot claim failed', { address: c.address, err: e instanceof Error ? e.message.slice(0, 200) : String(e) });
  }
};

/* ★ THE PUBLIC CALLOUT SENDER (pump-callout.ts): its own one-connection pool, its own loop, fed by the deliverer's
   hook without a wait. No PUMP_CALLOUT_SECRET: a dry run that logs the text it would post. The key is never logged. */
const calloutPool = new pg.Pool({ connectionString: cfg.databaseUrl, max: 1, idleTimeoutMillis: IDLE_CLIENT_MS, application_name: 'insidor-notify-callout', keepAlive: true, query_timeout: 10_000, connectionTimeoutMillis: 8_000 });
calloutPool.on('error', (e) => log('error', 'callout database connection dropped', { err: e.message.slice(0, 200) }));
const calloutDb = { query: async <R>(sql: string, params?: readonly unknown[]) => (await calloutPool.query(sql, params as unknown[])).rows as R[] };
const calloutLive = (() => {
  const secret = process.env['PUMP_CALLOUT_SECRET']?.trim() ?? '';
  if (secret === '') return null;
  if (cfg.rpcUrl === null || cfg.pot.tradeUrl === null) {
    log('error', 'pump callout: the key is set but the chain or the trade service is not; dry run');
    return null;
  }
  try {
    const key = calloutKey(secret);
    const rpcUrl = cfg.rpcUrl;
    const chain = chainClient({ launchpadBaseUrl: '', rpcUrl, fetch: globalThis.fetch });
    return {
      key,
      board: calloutBoard({ key, fetch: globalThis.fetch, now: Date.now, timeoutMs: 20_000 }),
      trader: tradeServiceTrader(cfg.pot.tradeUrl, globalThis.fetch, 30_000),
      chain: { landed: async (sig: string) => chain.landed(sig), solBalance: (a: string) => solBalanceOf(rpcUrl, globalThis.fetch, a) },
    };
  } catch (e) {
    log('error', 'pump callout: the key could not be read; dry run', { err: e instanceof Error ? e.message : 'error' });
    return null;
  }
})();
const openRouterKey = process.env['OPENROUTER_API_KEY']?.trim() ?? '';
/* The post's real reach at the push (attention.ts): the runner's X client and key, one lookup per push taken, with
   its whole wait bounded by policy; the reading is stored through the runner's own write path. No key: stored only. */
const xKey = process.env['X_API_KEY']?.trim() ?? '';
const xLookupFn = (() => {
  if (xKey === '') return null;
  try {
    return xLookup(httpClient({ apiKey: xKey, baseUrl: process.env['X_API_BASE']?.trim() || DEFAULT_BASE_URL, fetch: globalThis.fetch, timeoutMs: P.pumpCallout.attention.lookupTimeoutMs }), Date.now);
  } catch (e) {
    log('error', 'pump callout: the X key could not be used; stored reach only', { err: e instanceof Error ? e.message.slice(0, 200) : 'error' });
    return null;
  }
})();
const calloutObservations = new PgObservationRepo(calloutDb);
const calloutReadings = new PgReadingsRepo(calloutDb);
/* The swarm's winner D04 beside the trigger, in shadow: logged and kept in people.pump_callout_shadow, never posted. */
const calloutShadow = createShadow({ db: calloutDb, policy: P.pumpCallout.shadowD04, maxLateMinutes: P.pumpCallout.maxLateMinutes, now: Date.now, log: (level, msg, f = {}) => log(level, msg, f) });
const callouts = createSender({
  shadow: calloutShadow,
  db: calloutDb,
  policy: P.pumpCallout,
  now: Date.now,
  random: Math.random,
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  log: (level, msg, f = {}) => log(level, msg, f),
  live: calloutLive,
  forceDry: process.env['PUMP_CALLOUT_DRY_RUN']?.trim() === 'on',
  rewrite: openRouterKey === '' ? null : { apiKey: openRouterKey, model: process.env['PUMP_CALLOUT_MODEL']?.trim() || 'google/gemini-3.8-flash', fetch: globalThis.fetch, timeoutMs: 20_000 },
  attention: (itemId) =>
    readAttention(
      {
        db: calloutDb,
        policy: P.pumpCallout,
        kinetics: DEFAULT_POLICY.kinetics,
        lookup: xLookupFn,
        store: {
          latestForItems: async (ids) => calloutObservations.latestForItems(ids as never) as never,
          append: (obs) => calloutObservations.append(obs),
          noteViews: (rows) => calloutReadings.noteViews(rows),
        },
        now: Date.now,
        log: (level, msg, f = {}) => log(level, msg, f),
      },
      itemId,
    ),
  alarm: async (what, facts) => {
    const owners = await ownerIds(calloutDb, DEFAULT_POLICY.owner.wallets);
    const hour = new Date().toISOString().slice(0, 13);
    for (const userId of owners) await queueAlert(calloutDb, { userId, kind: 'outage', subject: `callout|${String(facts['reason'] ?? '')}|${hour}`, rung: 0, facts: { what, ...facts }, href: '/#/alerts' });
  },
});
log('info', 'pump callout sender', { on: P.pumpCallout.on, trigger: P.pumpCallout.trigger, postReach: xLookupFn === null ? 'no X key: stored counts only' : 'one lookup a push', shadow: P.pumpCallout.shadowD04.on ? 'd04' : 'off', mode: callouts.mode().why, wallet: calloutLive?.key.address ?? null, rewrite: openRouterKey === '' ? 'no key: plain template' : 'on' });
/* Whether the board can be reached from this host at all (an unsigned read: 401 is reachable, a 403 page is the edge blocking). */
void probeBoard(globalThis.fetch, 'So11111111111111111111111111111111111111112', 10_000).then((r) => log('info', 'pump callout: board reachability', r));

const deps = {
  db,
  onDelivered: callouts.onDelivered,
  pot: potEnv,
  identity: privyIdentity({ appId: cfg.appId }),
  push,
  pushOn: cfg.notifyOn,
  policy: P,
  now: Date.now,
  pace: pacer(P.perClient, P.windowMs),
  answers,
  log: (msg: string, fields: Record<string, unknown>) => log('info', msg, fields),
  owner: DEFAULT_POLICY.owner,
  /* The early pick's push, screened at delivery as the launch push is where it is made (early-screen.ts). */
  earlyScreen: earlyScreen(db, P, Date.now, (msg, f) => log('info', msg, f)),
  /* Every coin push, looked at once more before each phone (send-crash.ts, policy.v329). */
  sendCrash: sendCrash(db, P, Date.now, (msg, f) => log('info', msg, f)),
};

serve(cfg.allowedOrigins, async (req) => {
  try {
    return await handle(req, deps);
  } catch (e) {
    log('error', 'request failed', { path: req.url.split('?')[0], err: e instanceof Error ? e.message : String(e) });
    return { status: 500, body: '{"error":"server error"}' };
  }
}).listen(cfg.port, () => log('info', 'listening', { port: cfg.port, notify: cfg.notifyOn ? 'on' : 'off', push: push.configured ? 'configured' : 'no keys', chain: cfg.rpcUrl === null ? 'none' : 'on' }));

function every(ms: number, name: string, work: () => Promise<unknown>): void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const r = await work();
      if (typeof r === 'number' && r > 0) log('info', name, { queued: r });
    } catch (e) {
      log('error', `${name} failed`, { err: e instanceof Error ? e.message : String(e) });
    } finally {
      running = false;
    }
  };
  void tick();
  setInterval(() => void tick(), ms);
}

if (cfg.notifyOn) {
  every(P.deliverLoopMs, 'delivered', async () => (await deliverQueued(deps)).length);
  /* New followers and likes, pushed as one group (deliver.ts `deliverGroups`). */
  every(P.deliverLoopMs, 'grouped pushes', async () => (await deliverGroups(deps)).length);
  /* THE ONE PUSH (2026-10-20, launch.ts): a coin just launched and picked for a For You post, to everyone. Every other kind below is listed only. */
  every(P.pipelineLoopMs, 'launch alerts', () => checkLaunches(db, { policy: P, now: Date.now, quotes, log: (msg, f) => log('info', msg, f), onPushed }));
  /* ★ An older coin that woke when its poster posted again (comeback-push.ts, Policy.runnerLink.comeback): pushed once per post and coin. */
  every(P.pipelineLoopMs, 'subject news alerts', () => queueSubjectNews(db, { policy: P, now: Date.now, quotes, log: (msg, f) => log('info', msg, f) }));
  every(P.pipelineLoopMs, 'comeback alerts', () => queueComebacks(db, { policy: P, now: Date.now, quotes, log: (msg, f) => log('info', msg, f) }));
  /* ★ An older coin a fresh, widely seen post is about (news-push.ts, Policy.notify.launch.newsPush, v324): pushed once per post and coin. */
  every(P.pipelineLoopMs, 'news alerts', () => queueNewsPushes(db, { policy: P, now: Date.now, quotes, log: (msg, f) => log('info', msg, f) }));
  every(P.pipelineLoopMs, 'pvp race alerts', () => queueRaces(db, { policy: P, now: Date.now, quotes, log: (msg, f) => log('info', msg, f) }));
  /* Every pick (launch.ts queuePicks), only to the people who switched it on. */
  every(P.pipelineLoopMs, 'every pick alerts', () => queuePicks(db, { policy: P, now: Date.now, quotes, log: (msg, f) => log('info', msg, f), onPushed }));
  /* The pot (pot.ts): claimed buys sent at once, held coins measured against their take-profit rules. */
  /* Not awaited: a buy waiting on the chain must not hold the next push's buy. Two passes over one claim are safe —
     only one can move it from claimed to sent (pot.ts runPotBuys). */
  every(P.pot.buyLoopMs, 'pot buys', async () => {
    void runPotBuys(db, P.pot, potEnv, Date.now()).then((n) => n > 0 && log('info', 'pot buys sent', { n }), (e: unknown) => log('error', 'pot buys failed', { err: e instanceof Error ? e.message.slice(0, 200) : String(e) }));
    return 0;
  });
  every(P.pot.sellLoopMs, 'pot sells', () => runPotSells(db, P.pot, potEnv, Date.now()));
  /* The public callout sender's own loop (pump-callout.ts): never inside the deliverer's. */
  every(P.pumpCallout.loopMs, 'pump callouts', () => callouts.tick());
  /* The notification design (2026-10-18): For You posts and new narratives blowing up, starred narratives' speed and big accounts. */
  every(P.pipelineLoopMs, 'blowing up alerts', () => checkBlowingUp(db, DEFAULT_POLICY, Date.now()));
  every(P.pipelineLoopMs, 'starred narrative alerts', () => checkStarred(db, P, Date.now()));
  /* The owner's outage alarm (alarm.ts): For You stalled, no judge answering, the backup failing too, the database unreadable —
     watched from here because this service is neither the runner nor the projector. */
  const alarm = alarmMemory();
  every(ALARM_LOOP_MS, 'outage alarms', () => checkAlarms({ db, now: Date.now, ownerWallets: DEFAULT_POLICY.owner.wallets, primaryJudgeVendor: JUDGE_VENDOR_OF_ROLE[DEFAULT_POLICY.judge.primary], push, ttlS: P.pushTtlS, directPush: P.launch.ownerAlarmsPush, log }, alarm));
  /* The health check around the clock (health-alarm.ts, 2026-10-29): pictures, coin-logo copies, the Tape, judging. */
  const health = healthMemory();
  every(HEALTH_LOOP_MS, 'health alarms', () => checkHealth({ db, now: Date.now, fetch: globalThis.fetch, pictureBase: cfg.pictureBase, readUrl: cfg.readUrl, ownerWallets: DEFAULT_POLICY.owner.wallets, log }, health));
  /* The owner's Not-a-meme alarm (junk.ts): his taps per 100 For You posts shown, clearly above the 3 days before. */
  const junk = junkMemory();
  every(JUNK_LOOP_MS, 'not a meme alarms', () => checkJunk({ db, now: Date.now, ownerWallets: DEFAULT_POLICY.owner.wallets, log }, junk));
  every(P.pipelineLoopMs, 'pipeline alerts', () => checkPipeline(db, { quotes, ownerWallets: DEFAULT_POLICY.owner.wallets, policy: P, now: Date.now, log: (msg, f) => log('info', msg, f) }));
  const watchState: WatchState = { cursor: null };
  every(P.watchLoopMs, 'watched post alerts', () => checkWatched(db, { policy: P, now: Date.now, quotes, fetchText }, watchState));
  if (cfg.rpcUrl !== null) {
    const rpcUrl = cfg.rpcUrl;
    const reader = portfolioReader({ rpcUrl, parseUrl: cfg.parseUrl, fetch: globalThis.fetch, timeoutMs: 10_000 });
    const bases = new Map<string, { at: number; value: ReadonlyMap<string, number> }>();
    const ports: MarketPorts = {
      async balances(wallet) {
        const b = await reader.balances(wallet);
        return new Map(b.tokens.map((t) => [t.mint, Number(t.amount) / 10 ** t.decimals]));
      },
      async costBasis(wallet) {
        const kept = bases.get(wallet);
        if (kept !== undefined && Date.now() - kept.at < P.positionsKeepMs) return kept.value;
        const txs = await reader.parse(await reader.signatures(wallet, DEFAULT_POLICY.wallet.signaturesRead));
        const positions = positionsFrom(txs.flatMap((tx) => tradesFromTx(tx, wallet)));
        const value = new Map([...positions].filter(([, p]) => p.qty > 0 && p.costSol > 0).map(([mint, p]) => [mint, p.costSol / p.qty]));
        bases.set(wallet, { at: Date.now(), value });
        return value;
      },
      async quotes(mints) {
        const q = await dex.quotes(mints);
        return new Map([...q].map(([mint, c]) => [mint, { ticker: c.ticker ?? '', priceUsd: c.priceUsd, priceSol: c.priceSol }]));
      },
      curve: (mint) => curveOf(rpcUrl, mint),
    };
    every(P.marketLoopMs, 'market alerts', () => checkMarket(db, ports, P));
    /* A coin you made getting its first buyers (creator-buyers.ts): its newest transactions, parsed. */
    const creatorState: CreatorState = { next: 0 };
    const recentTxs = async (address: string, limit: number) => reader.parse(await reader.signatures(address, limit));
    every(P.marketLoopMs, 'creator alerts', () => checkCreatorBuyers(db, { recentTxs, quotes }, P, creatorState));
  } else {
    log('info', 'market alerts off: no HELIUS_API_KEY for the chain');
  }
}
