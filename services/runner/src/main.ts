/**
 * The runner process: eight supervised loops, one Node process, one deployable.
 *
 * Seven of them are the decision stages. The eighth is discovery, which decides
 * nothing and is supervised for exactly the same reason they are — a loop that stops
 * finishing must be visible within one cadence, whether or not it was making
 * judgements. See loops/discover.ts for why it does not go through the shared stage
 * body, and config.ts for why `discover` is deliberately not a StageName.
 *
 * This file does four things and nothing else — load configuration, build the
 * runtime, start the loops, and shut them down cleanly. There is no logic here
 * because there is no logic in this package: every decision is made by a pure
 * function in core, every vendor call is made by an adapter, every statement of
 * SQL is in store. A service that grows an `if` about the product has taken a
 * decision out of the place where it can be replayed.
 *
 * SHUTDOWN IS PART OF THE CORRECTNESS STORY, not politeness. Every deploy
 * restarts this process; a restart that abandons an in-flight run leaves the
 * run row open forever and pages the watchdog for a fault that never happened.
 * SIGTERM aborts the signal, each loop's `finally` closes its row, and only
 * then does the pool close.
 */

import { setTimeout as delay } from 'node:timers/promises';

import { loadRunnerConfig } from './config.ts';
import { createHealthRegistry, startHealthServer } from './health.ts';
import { createHeartbeat } from './heartbeat.ts';
import { createLogger, errorText } from './log.ts';
import type { Loop } from './loop.ts';
import { supervise, type SupervisorDeps } from './supervisor.ts';
import { withRuntime } from './wiring.ts';
import { takeSentTally } from '@insidor/store';

import { admitLoop } from './loops/admit.ts';
import { detectLoop } from './loops/detect.ts';
import { discoverLoop } from './loops/discover.ts';
import { universeLoop } from './loops/universe.ts';
import { missedLoop } from './loops/missed.ts';
import { coinModelLoop } from './loops/coin-model.ts';
import { narrativesLoop } from './loops/narratives.ts';
import { refillLoop } from './loops/refill.ts';
import { findersLoop } from './loops/finders.ts';
import { oneCoinLoop } from './loops/one-coin.ts';
import { coinPostCheckLoop } from './loops/coin-post-check.ts';
import { linkFastLoop } from './loops/link-fast.ts';
import { judgingLoop } from './loops/judging.ts';
import { middleLoop } from './loops/middle.ts';
import { readingsLoop } from './loops/readings.ts';
import { linkedRereadLoop } from './loops/linked-reread.ts';
import { nameSearchLoop } from './loops/name-search.ts';
import { quotesLoop } from './loops/quotes.ts';
import { accountWatchLoop } from './loops/account-watch.ts';
import { keyPeopleLoop } from './loops/key-people.ts';
import { earlyLoop } from './loops/early.ts';
import { groupLoop } from './loops/group.ts';
import { qualifyLoop } from './loops/qualify.ts';
import { rankLoop } from './loops/rank.ts';
import { resolveLoop } from './loops/resolve.ts';
import { trackLoop } from './loops/track.ts';
import { startReembed } from './reembed-on-boot.ts';

const log = createLogger({ svc: 'runner' });

/** Abortable sleep. An unabortable one makes every deploy wait a full cadence. */
async function sleep(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return;
  try {
    await delay(ms, undefined, { signal });
  } catch {
    // Aborted: shutdown is in progress and there is nothing to wait for.
  }
}

/**
 * Six hours, and it is a re-check interval rather than a schedule.
 *
 * `ensurePartitions` creates today's AND tomorrow's, so one successful call buys at
 * least a day of headroom and the cadence only has to be comfortably under that. Six
 * hours means four attempts before the headroom runs out, so a database that was
 * unreachable at one attempt has three more before a single row could land in the
 * default partition — and it is not tied to the wall clock, so a process started at
 * 23:59 is not one minute away from its first rollover.
 */
const PARTITION_MAINTENANCE_MS = 21_600_000;

/**
 * ★ THE MAINTENANCE THAT WAS DOCUMENTED AND NEVER RAN.
 *
 * `internal.decisions` is partitioned by day. 0006 creates a DEFAULT partition and says
 * a row landing in it means the partition-maintenance job stopped running. This process
 * IS that job — wiring.ts has said so since `Maintenance` was written — and until this
 * function existed nothing here called it. Only `decide-once.ts` did.
 *
 * The consequence was not the cosmetic one. Every decision this runner ever wrote landed
 * in `decisions_default`, so on day one a hundred percent of the log arrived in the
 * signal that means the system is broken. Worse, it broke a second documented command:
 * the next `pnpm db:decide` asked Postgres to create that day's partition, Postgres
 * re-validated the default against the new range, found the runner's rows there, and
 * raised — permanently, because stopping the runner does not remove the rows. Two
 * documented commands, and running one bricked the other until a destructive reset.
 *
 * ★ THE FIRST CALL IS AWAITED BEFORE ANY LOOP STARTS, which is the half that matters.
 * A version that only started this alongside the stages would race the first ADMIT pass
 * for the first rows of a boot, and the rows it lost that race for are exactly the ones
 * nobody would ever look for.
 *
 * It never throws. A partition that could not be created is a bookkeeping failure, and
 * the default partition is what makes it survivable — the decisions still get written.
 * Taking the runner down over it would be the maintenance of the safety net tearing the
 * net. It is logged at error level, every attempt, so it cannot be a quiet failure.
 */
type PartitionMaintenance = { ensurePartitions(now: number): Promise<readonly string[]> };

async function ensurePartitionsNow(maintenance: PartitionMaintenance): Promise<void> {
  try {
    const partitions = await maintenance.ensurePartitions(Date.now());
    log.info('decision partitions ensured', { partitions });
  } catch (e) {
    log.error('could not ensure decision partitions', { err: errorText(e) });
  }
}

/** Sleeps FIRST: the boot call is made by the caller, awaited, before a loop can run. */
async function maintainPartitions(
  maintenance: PartitionMaintenance,
  signal: AbortSignal,
): Promise<void> {
  while (!signal.aborted) {
    await sleep(PARTITION_MAINTENANCE_MS, signal);
    if (signal.aborted) return;
    await ensurePartitionsNow(maintenance);
  }
}

async function main(): Promise<void> {
  // The ONE read of process.env in this service. Throws, loudly, listing every
  // missing key, before anything is opened.
  const cfg = loadRunnerConfig(process.env);
  log.info('booting', {
    host: cfg.host,
    healthPort: cfg.healthPort,
    heartbeat: cfg.heartbeat.kind,
    /* Printed on every boot including the ordinary one. A field that appears only
       when something is off is a field nobody knows the normal value of. */
    discovery: cfg.discovery.kind,
  });

  // Everything runs INSIDE the runtime callback, because the singleton advisory
  // lock lives exactly as long as the session that holds it. Returning from here
  // is what releases the lock and closes the pool, in that order, and it happens
  // only once the loops have stopped.
  await withRuntime(cfg, log, async (runtime) => {
    const startedAt = Date.now();
    const health = createHealthRegistry(cfg.host, startedAt);
    const server = startHealthServer(cfg.healthPort, health, () => Date.now(), log);

    const ac = new AbortController();
    /* The one-off fill into our own embedding model's space (reembed-on-boot.ts), when the policy
       asks for it. NOT awaited here: it runs beside the loops and is settled at shutdown with them. */
    const reembedding = startReembed({ cfg, db: runtime.db, log, signal: ac.signal });
    const supervisorDeps: SupervisorDeps = {
      stageRuns: runtime.stageRuns,
      heartbeat: createHeartbeat(cfg.heartbeat, log),
      health,
      host: cfg.host,
      log,
      signal: ac.signal,
      now: () => Date.now(),
      sleep,
      random: Math.random,
    };

    const loops: readonly Loop[] = [
      /* ★ FIRST IN THE LIST AND LAST TO START (see its offset). It is the only loop
         that talks to a vendor, and it is the one that must run whether any source is
         live or not: with none configured it declares that plainly, records it, and
         returns — which is what keeps "we ingest from nothing" a visible state rather
         than an absence of log lines. */
      discoverLoop({
        platforms: runtime.platforms,
        store: runtime.store,
        discovery: cfg.discovery,
        policy: runtime.loopDeps.policy,
        meter: runtime.meter,
        /* `SPEND` reaches the loops that can contact a vendor: this one, and — through
           `storeWork` in wiring.ts — QUALIFY's judge and TRACK's re-read. The other stages
           read rows we already hold and have no paid path to switch off. */
        mode: cfg.spend.kind,
        log,
        watch: runtime.watch,
        floors: runtime.feedFloors,
        /* The same ledger as the middle lane's: a search reading past short pages keeps its day there. */
        ledger: runtime.middleLane.ledger,
        /* The X search day (`feed.searchDay`): one bill for every catch-all search and the middle lane. */
        searchDay: runtime.searchDay,
        /* ★ No steps after the pass any more: judging is its own loop (loops/judging.ts, below). */
        /* The catch-all's targets are set from the posts supplier's line — search and re-reads
           share it — never above the day's cap. */
        dailyCapUsd: Math.min(
          cfg.spend.dailyBudgetUsd,
          runtime.loopDeps.policy.budget.dailyUsd,
          runtime.loopDeps.policy.budget.supplierLines.posts,
        ),
      }),
      /* Judging, every minute, apart from the pass that stores what it judges (loops/judging.ts, 2026-11-30). */
      judgingLoop([['score-posts', runtime.scorePosts]], log, 'judging'),
      judgingLoop(
        [
          ['name-guesses', runtime.guessNames],
          ['crypto-attention', runtime.cryptoAttention],
          ['embed-images', runtime.embedImages],
          ['backfill', runtime.backfill],
        ],
        log,
        'enrich',
      ),
      /* The middle lane (`feed.middle`): its own loop and its own daily cap, kept in the database
         (0088). Out of the discover pass, whose last steps judge new posts (loops/middle.ts). */
      middleLoop({
        platforms: runtime.platforms,
        store: runtime.store,
        policy: runtime.loopDeps.policy,
        meter: runtime.meter,
        mode: cfg.spend.kind,
        log,
        floors: runtime.feedFloors,
        dailyCapUsd: Math.min(
          cfg.spend.dailyBudgetUsd,
          runtime.loopDeps.policy.budget.dailyUsd,
          runtime.loopDeps.policy.budget.supplierLines.posts,
        ),
        middle: runtime.middleLane,
        searchDay: runtime.searchDay,
      }),
      /* Every new coin's metadata, and where it came from. Its own loop so a slow gateway
         never holds up the search. */
      /* ★ COIN KEEP OFF (the owner, 2026-11-03: "i dont want to delete anything"). Its read (store
         coin-universe.ts NAMED_COINS / KEPT_ALWAYS) ran into the 300 s limit and was cancelled on
         every pass that night — never finishing, one of the database's heaviest readers while it was
         pinned at 99% — and what it exists to do is delete coins. Nothing is deleted while it is off. */
      universeLoop(runtime.universe, runtime.lookUpCoins, null),
      /* The owner's pasted missed posts, on the learning book: its own loop so a paste is worked
         within a minute whether discovery is on or not (loops/missed.ts). */
      missedLoop(runtime.missedPosts),
      /* The posts the judge passed, regrouped into narratives: its own loop so the owner's calls on a
         narrative take effect within a pass whatever discovery is doing (loops/narratives.ts). */
      narrativesLoop(runtime.loopDeps.policy.narrative.everyMs, runtime.narratives),
      /* Our own coin model, the safety net behind the judge: the posts it said no to scored once each,
         in its own loop so the discover pass and the judge never wait on it (loops/coin-model.ts). */
      coinModelLoop(runtime.coinModel),
      /* Older feed posts' video files, read again on the posts line: its own loop so a post opened
         in the sheet with no playable file gets one within a minute (loops/refill.ts). */
      refillLoop(runtime.refillPosts),
      /* For You's view readings and opened sheets (`feed.readings`, off until the owner approves the
         cost): its own loop, deadline and daily cap, so it can never hold up discovery, the judge or
         TRACK (loops/readings.ts). */
      readingsLoop(runtime.loopDeps.policy.feed.readings.everyMs, runtime.readings),
      /* The post each looked-at coin links, read again (`feed.linkedReread`): its own loop and daily cap,
         so the token page's view count is current without holding up anything else (loops/linked-reread.ts). */
      linkedRereadLoop(runtime.loopDeps.policy.feed.linkedReread.everyMs, runtime.linkedReread),
      /* The narrative-name and quote searches (`feed.narrativeNames`, `feed.reproductions`, the owner 2026-10-18):
         each its own loop, deadline and daily cap, so neither can hold up discovery or the judge. */
      /* Turns at the faster of the name search's cadence and the meme-war word search's (`feed.fightWords`). */
      nameSearchLoop(Math.min(runtime.loopDeps.policy.feed.narrativeNames.everyMs, runtime.loopDeps.policy.feed.fightWords.on ? runtime.loopDeps.policy.feed.fightWords.everyMs : Number.POSITIVE_INFINITY), runtime.nameSearch),
      quotesLoop(runtime.loopDeps.policy.feed.reproductions.everyMs, runtime.quoteSearch),
      /* The account watch (`feed.accountWatch`): the accounts whose posts get coined again and again,
         asked by name every few minutes, its own loop, deadline and daily cap (loops/account-watch.ts). */
      accountWatchLoop(runtime.loopDeps.policy.feed.accountWatch.everyMs, runtime.accountWatch),
      /* The key people (`feed.keyPeople`, the owner 2026-11-24): their own posts every minute, judged at
         once, tied to a running coin and pushed; its own loop, deadline and daily cap (loops/key-people.ts).
         The maker step (`feed.makerCoin`) rides in the same turn: a coined post's maker posting a coin's address. */
      keyPeopleLoop(runtime.loopDeps.policy.feed.keyPeople.everyMs, runtime.keyPeople, runtime.makerCoin),
      /* Early judging (`judge.early`, work/early-judge.ts): the likeliest catch-all posts judged before
         their views clear For You's bar. Its own loop, cadence and daily cap, never in the discovery
         pass, so a slow judge here cannot hold up the normal judging or the feed. */
      earlyLoop(runtime.loopDeps.policy.judge.early.everyMs, runtime.earlyJudge),
      /* The ways to find a post besides the searches: a new coin's links within seconds of its
         launch, reposts, trend and learned words (loops/finders.ts). Every switch off: a pass does nothing. */
      findersLoop({
        everyMs: runtime.loopDeps.policy.finders.coinLinks.everyMs,
        repostsEveryMs: runtime.loopDeps.policy.finders.reposts.everyMs,
        ...runtime.finders,
        log,
      }),
      /* One post, one coin (Policy.oneCoin): new launches matched to posts and each post's single coin
         judged on who is buying it, every five seconds, in shadow until the owner says live (loops/one-coin.ts). */
      oneCoinLoop(runtime.loopDeps.policy.oneCoin.everyMs, runtime.oneCoin),
      /* The link fast lane (Policy.oneCoin.fastLink): a coin linking its post matched and its first pick judged within
         seconds, in its own loop so the full pass's minutes never hold it up (loops/link-fast.ts). */
      linkFastLoop(runtime.loopDeps.policy.oneCoin.fastLink.everyMs, runtime.linkFast),
      /* Name-only coins on screen put to the judge, words and pictures (Policy.oneCoin.postCheck): its own
         loop, so a slow host never holds up a match (loops/coin-post-check.ts). */
      coinPostCheckLoop(runtime.loopDeps.policy.oneCoin.postCheck.everyMs, runtime.coinPostCheck),
      admitLoop(runtime.loopDeps),
      trackLoop(runtime.loopDeps),
      detectLoop(runtime.loopDeps),
      groupLoop(runtime.loopDeps),
      qualifyLoop(runtime.loopDeps),
      resolveLoop(runtime.loopDeps),
      /* Off unless RANK=on — see RunnerConfig.rank. Said once at boot rather than thrown
         every few minutes. */
      ...(cfg.rank === 'on' ? [rankLoop(runtime.loopDeps)] : []),
    ];
    if (cfg.rank === 'off') log.info('rank loop off; set RANK=on once the stage is built', {});

    /* ★ BEFORE THE LOOPS, AND AWAITED. See maintainPartitions: the first decision of a
       boot must not be able to precede the partition it belongs in. */
    await ensurePartitionsNow(runtime.maintenance);
    const maintaining = maintainPartitions(runtime.maintenance, ac.signal);

    const running = loops.map((loop) => supervise(loop, supervisorDeps));
    log.info('supervising', { loops: loops.map((l) => l.stage) });

    /* Which statements fill the runner's network egress — the largest line on the hosting bill
       (2026-11-07: ~45 GB a day to the database, and Postgres records no parameter sizes). */
    const tallying = setInterval(() => {
      const t = takeSentTally(10);
      const rows = (xs: typeof t.top) => xs.map((s) => ({ mb: Math.round(s.chars / 1e4) / 100, calls: s.calls, sql: s.sql.slice(0, 120) }));
      log.info('db sent tally', { mb: Math.round(t.totalChars / 1e4) / 100, top: rows(t.top) });
      log.info('db received tally', { mb: Math.round(t.gotChars / 1e4) / 100, top: rows(t.topGot) });
    }, 600_000);
    tallying.unref();

    // Both listeners stay registered, so a second SIGTERM from an impatient
    // deploy is absorbed rather than killing the process mid-run: `resolve` on
    // an already-settled promise is a no-op.
    const signalled = new Promise<string>((resolve) => {
      process.on('SIGTERM', () => resolve('SIGTERM'));
      process.on('SIGINT', () => resolve('SIGINT'));
    });

    const reason = await Promise.race([
      signalled,
      Promise.allSettled(running).then(() => 'every loop returned'),
    ]);
    log.info('shutting down', { reason, graceMs: cfg.shutdownGraceMs });
    ac.abort();

    // Bounded: a loop wedged on a hung vendor call must not hold the deploy
    // open forever. Its run row stays open, which is the correct record of
    // what happened.
    /* `maintaining` is in here rather than in the race above: it returns only when the
       signal aborts, so a version that let it decide "every loop returned" would hold a
       finished runner open for six hours. Settled here so the pool does not close under
       an in-flight CREATE TABLE. */
    await Promise.race([
      Promise.allSettled([...running, maintaining, reembedding]),
      delay(cfg.shutdownGraceMs),
    ]);

    /**
     * ★ THE LEDGER IS FLUSHED LAST, AFTER THE LOOPS AND BEFORE THE POOL CLOSES.
     *
     * Spend is written BEHIND the call — `Meter.record` is synchronous because it runs
     * inside an adapter, on the path of every request — so at this instant the last
     * few writes of the process may still be in flight. Exiting without waiting drops
     * exactly the spend of the final pass, and the process most likely to be shut down
     * mid-pass is the one being redeployed, which is also the one about to start again
     * with a budget it believes is untouched.
     *
     * ★ AND IT IS RACED AGAINST THE SAME GRACE PERIOD, for the reason the line above
     * is: a database that has gone away must not hold a deploy open. Losing the flush
     * is not silent — those dollars are already counted on `BudgetLine.unrecordedUsd`
     * and were logged when their write failed.
     */
    await Promise.race([runtime.meter.drain(), delay(cfg.shutdownGraceMs)]);
    const unrecorded = runtime.meter.unrecordedUsd();
    if (unrecorded > 0) {
      log.warn('shutting down with spend that never reached the ledger', {
        unrecordedUsd: unrecorded,
      });
    }

    server.close();
  });

  log.info('stopped');
  process.exit(0);
}

// Fail loudly. A process that survives its own unhandled rejection is a process
// running in a state nobody designed, and it will keep writing decisions.
process.on('uncaughtException', (e) => {
  log.error('uncaught exception', { err: errorText(e) });
  process.exit(1);
});
process.on('unhandledRejection', (e) => {
  log.error('unhandled rejection', { err: errorText(e) });
  process.exit(1);
});

/*
 * ★ A RUNNER THAT FINDS THE LOCK HELD WAITS FOR IT IN THIS PROCESS, rather than exiting. On a deploy
 * the platform starts the new runner while the old one still holds insidor.runner; the new one used
 * to exit at once, the platform restarted it a few times inside the old one's shutdown, gave up, and
 * then stopped the old one — leaving no runner at all (six times on 2026-10-19/20, the longest 33
 * minutes with nothing searched or judged). Waiting here, the new runner takes the lock the moment
 * the old one lets it go. Only the held lock is waited out: any other boot failure exits as before.
 */
const LOCK_WAIT_START_MS = 2_000;
const LOCK_WAIT_MAX_MS = 15_000;

async function boot(): Promise<void> {
  for (let waitMs = LOCK_WAIT_START_MS; ; waitMs = Math.min(waitMs * 2, LOCK_WAIT_MAX_MS)) {
    try {
      await main();
      return;
    } catch (e) {
      if (!errorText(e).includes('already holds')) throw e;
      log.warn('the lock is still held by the runner being replaced; waiting for it', { retryInMs: waitMs });
      await delay(waitMs);
    }
  }
}

boot().catch((e: unknown) => {
  log.error('boot failed', { err: errorText(e) });
  process.exit(1);
});
