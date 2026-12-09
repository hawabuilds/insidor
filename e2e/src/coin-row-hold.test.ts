/**
 * THE COIN ROW'S HOLD AGAINST THE REAL SCHEMA (store 0217, Policy.notify.coinRowHold): the pipeline pass on an
 * in-process Postgres with every migration applied, a For You frame written as the projector writes it, and our
 * chart's minutes written as chainwatch writes them.
 *
 * What it proves that the pure tests (services/notify coin-row-hold.test.ts) cannot: the row is NOT queued when the
 * post gets its coin, IS queued hours later off the hold's own copy of what it says, with the cap of that moment and
 * to the people not watching the post THEN; a scam or a since-proven coin is closed unshown; and an outage of the
 * chart stops the hold's clock instead of running it out.
 *
 * Each case uses its own post ids: pipeline.ts holds the frame's rows by id for the process.
 */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';
import type { Db } from '@insidor/notify/deliver.ts';
import { checkPipeline } from '@insidor/notify/pipeline.ts';

import { chartLive, migratedDb } from './db.ts';

const P = DEFAULT_POLICY.notify;
const RULE = P.coinRowHold;
const MIN = 60_000;
const HOUR = 60 * MIN;
const T0 = Date.UTC(2026, 11, 6, 2, 0);
const iso = (ms: number) => new Date(ms).toISOString();

async function setup(prefix: string) {
  const db = (await migratedDb()) as unknown as Db;
  for (const u of ['u1', 'u2']) await db.query('insert into people.profile (user_id, name) values ($1, $1)', [u]);
  await db.query(`insert into public.board_view (view_id, tick, provenance) values ('default', 1, '{}')`);
  await db.query(`insert into public.rising_view (feed_id, tick) values ('fyp', 1)`);
  await db.query(`insert into public.author (author_key, source, source_author_id, handle) values ('x:cat', 'x', 'cat', 'ferrycat')`);
  const id = (name: string) => `x:${prefix}-${name}`;
  /** A post on For You, half an hour old at T0, with the coin line the card shows (none when `coins` is absent). */
  const post = async (name: string, coins?: unknown) => {
    await db.query(
      `insert into public.item (item_id, source, source_item_id, author_key, posted_at, first_seen_at, body, raw_ref, origin)
       values ($1, 'x', $2, 'x:cat', $3, $3, 'the ferry cat', 'r', 'observed') on conflict (item_id) do nothing`,
      [id(name), `${prefix}-${name}`, iso(T0 - 30 * MIN)],
    );
    await db.query(
      `insert into public.rising_row (feed_id, item_id, position, payload) values ('fyp', $1, 0, $2)
       on conflict (feed_id, item_id) do update set payload = excluded.payload`,
      [id(name), JSON.stringify({ authorLabel: '@ferrycat', thumbUrl: 'https://img.example/cat.jpg', coins: coins ?? { kind: 'none' } })],
    );
  };
  /** A launchpad coin launched ten minutes after the post, and the card's line for it. */
  const coin = async (address: string, symbol: string) => {
    await db.query(
      `insert into public.asset (chain, address, asset_key, venue_id, minted_at, minted_at_source, minted_at_conf, minted_at_bound_s, symbol, name, declared_social, first_seen_at, origin)
       values ('solana', $1, $2, 'solana:pumpfun', $3, 'vendor_field', 'bounded', 300, $4, $4, '{}'::jsonb, $3, 'live_stream')`,
      [address, `solana:${address}`, iso(T0 - 20 * MIN), symbol],
    );
  };
  const line = (address: string, ticker: string, capUsd: number, evidence: Record<string, unknown> = {}) => ({
    kind: 'matched',
    coin: { address, ticker, name: ticker, marketCapUsd: { v: capUsd }, imageUrl: 'https://img.example/logo.png', mintedAt: { at: T0 - 20 * MIN } },
    evidence: { linksPost: false, launchedAfterMs: 10 * MIN, ...evidence },
  });
  /** One minute of the coin on our chart, as chainwatch writes it: a close in dollars per token, the dollars and the buys. */
  const minute = async (address: string, atMs: number, capUsd: number, volumeUsd: number, buys: number) => {
    const at = iso(Math.floor(atMs / MIN) * MIN);
    await db.query(`insert into internal.chart_coin (address, recorded_from, from_launch, last_trade_at, pool) values ($1, $2, true, $2, 'pump') on conflict (address) do nothing`, [address, at]);
    await db.query(
      `insert into internal.coin_candle_1m (coin_id, bucket, o, h, l, c, volume_usd, buys, sells, o_ms, c_ms)
       select id, $2, $3, $3, $3, $3, $4, $5, 0, 0, 0 from internal.chart_coin where address = $1`,
      [address, at, capUsd / DEFAULT_POLICY.launchSignals.supplyTokens, volumeUsd, buys],
    );
  };
  /** The coin alerts queued so far. A post new to For You is also queued as "New on FYP", which is not this file's subject. */
  const coinAlerts = async () => (await db.query<{ n: number }>(`select count(*)::int as n from people.alert_queue where kind <> 'rising_post'`))[0]?.n ?? 0;
  /** One pipeline pass at `atMs`, and how many coin alerts it queued; `live` false is chainwatch down (no candle written at that minute). */
  const pass = async (atMs: number, live = true, policy = P) => {
    if (live) await chartLive(db, atMs);
    const before = await coinAlerts();
    await checkPipeline(db, { policy, now: () => atMs });
    return (await coinAlerts()) - before;
  };
  const queued = async () => db.query<{ userId: string; kind: string; subject: string; href: string; facts: Record<string, unknown> }>(`select user_id as "userId", kind, subject, href, facts from people.alert_queue where kind <> 'rising_post' order by queue_id`);
  const hold = async (name: string) =>
    (
      await db.query<{ outcome: string | null; firstCap: number | null; shownCap: number | null; facts: Record<string, unknown>; giveUpAt: number }>(
        `select outcome, first_cap_usd as "firstCap", shown_cap_usd as "shownCap", facts, extract(epoch from give_up_at)::float8 * 1000 as "giveUpAt" from people.coin_row_hold where item_id = $1`,
        [id(name)],
      )
    )[0];
  /* The first look alerts on nothing: every stream is seeded on the frame as it already was. */
  await post('old');
  assert.equal(await pass(T0), 0);
  return { db, id, post, coin, line, minute, pass, queued, hold };
}

test('★ the row is not written when the post gets its coin; it is written 18.5 hours later, when the coin is bought, saying the cap then', async () => {
  const { id, post, coin, line, minute, pass, queued, hold, db } = await setup('a');
  const DOOM = 'ENJWvWhje5rgKTpuQQZQq1zQG8QKVmr7mWbZSH6npump';
  await coin(DOOM, 'DOOM');
  await post('doom', line(DOOM, 'DOOM', 1_570));
  assert.equal(await pass(T0 + MIN), 0, 'a coin at its birth cap with no buyer: nothing is said');
  const held = await hold('doom');
  assert.equal(held?.outcome, null);
  assert.equal(held?.firstCap, 1_570, 'what the card showed is kept beside the hold');
  assert.equal(held?.facts['mcUsd'], undefined, 'and is not among the things the row will say');
  assert.deepEqual([held?.facts['symbol'], held?.facts['author'], held?.facts['launchedAfterMs'], held?.facts['image'], held?.facts['logo']], ['DOOM', '@ferrycat', 10 * MIN, 'https://img.example/cat.jpg', 'https://img.example/logo.png']);
  assert.equal(held?.giveUpAt, T0 + MIN + RULE.giveUpMs);

  /* The post leaves the For You frame; a few buys trickle in, short of the bar. */
  await db.query(`delete from public.rising_row where item_id = $1`, [id('doom')]);
  await minute(DOOM, T0 + 3 * HOUR, 1_650, 40, 3);
  assert.equal(await pass(T0 + 3 * HOUR + 30_000), 0, 'three buys is not real buying');
  assert.equal((await hold('doom'))?.outcome, null);

  /* 18.5 hours on, u2 is now watching the post (the watch tells them itself), and the coin is bought: 21 buys, $799 in its first minute. */
  await db.query(`insert into people.post_watch (user_id, item_id) values ('u2', $1)`, [id('doom')]);
  const run = T0 + 18 * HOUR + 30 * MIN;
  await minute(DOOM, run, 2_945, 799, 21);
  assert.equal(await pass(run + 30_000), 0, 'real buying, but under the $5K floor (v305): it waits');
  assert.equal((await hold('doom'))?.outcome, null);
  const over = run + 5 * MIN;
  await minute(DOOM, over, 5_128, 1_210, 22);
  assert.equal(await pass(over + 30_000), 1, 'written on the pass that first reads buying at the floor, to the one person not watching the post');
  const rows = (await queued()).filter((q) => q.kind === 'fyp_coin');
  assert.deepEqual(rows.map((q) => [q.userId, q.subject, q.href]), [['u1', id('doom'), `/#/token/${encodeURIComponent(`solana:${DOOM}`)}`]]);
  assert.equal(Math.round(Number(rows[0]?.facts['mcUsd'])), 5_128, 'the cap of that minute, never the $1,570 of its birth');
  assert.deepEqual([rows[0]?.facts['symbol'], rows[0]?.facts['author'], rows[0]?.facts['launchedAfterMs'], rows[0]?.facts['address']], ['DOOM', '@ferrycat', 10 * MIN, DOOM], 'the same row it would have been, off the hold\'s own copy');
  const shown = await hold('doom');
  assert.equal(shown?.outcome, 'shown');
  assert.equal(Math.round(shown?.shownCap ?? 0), 5_128);

  await minute(DOOM, over + MIN, 6_443, 1_445, 21);
  assert.equal(await pass(over + MIN + 30_000), 0, 'once');
});

test('★ a coin already being bought when the post gets it goes out at once, as it always did, with the cap the card shows', async () => {
  const { id, post, coin, line, minute, pass, queued, hold } = await setup('b');
  const HOT = 'HUvN69Hot1111111111111111111111111111111pump';
  await coin(HOT, 'JENSEN');
  await minute(HOT, T0 - 2 * MIN, 29_500, 700, 30);
  await minute(HOT, T0, 30_800, 900, 40);
  await post('hot', line(HOT, 'JENSEN', 29_000));
  assert.equal(await pass(T0 + MIN), 2, 'both people, on the pass that finds it');
  const rows = (await queued()).filter((q) => q.kind === 'fyp_coin');
  assert.deepEqual(rows.map((q) => [q.userId, q.subject, q.facts['mcUsd']]), [['u1', id('hot'), 29_000], ['u2', id('hot'), 29_000]]);
  assert.equal(await hold('hot'), undefined, 'never held');
  assert.equal(await pass(T0 + 2 * MIN), 0);
});

test('★ when the buying comes the coin is checked again: a scam is never shown, and a coin said as "Coin links this post" meanwhile is not said twice', async () => {
  const { id, post, coin, line, minute, pass, queued, hold, db } = await setup('c');
  const SCAM = 'Scam1111111111111111111111111111111111pump';
  const LINK = 'Link1111111111111111111111111111111111pump';
  await coin(SCAM, 'SCAM');
  await coin(LINK, 'LINK');
  await post('scam', line(SCAM, 'SCAM', 1_900));
  await post('link', line(LINK, 'LINK', 1_900));
  assert.equal(await pass(T0 + MIN), 0);
  assert.deepEqual([(await hold('scam'))?.outcome, (await hold('link'))?.outcome], [null, null]);

  /* The coin's own links are read and carry the post: said as proven, to everyone, and the held row is closed with it. */
  await post('link', line(LINK, 'LINK', 1_900, { linksPost: true }));
  assert.equal(await pass(T0 + HOUR), 2);
  assert.deepEqual((await queued()).map((q) => [q.kind, q.subject]), [['fyp_proven', `${id('link')}|${LINK}`], ['fyp_proven', `${id('link')}|${LINK}`]]);
  assert.equal((await hold('link'))?.outcome, 'proven');

  /* Both are bought hard two hours on; the scam was marked in between. */
  await db.query(`insert into internal.scam_coin (address, kind) values ($1, 'bundle')`, [SCAM]);
  await minute(SCAM, T0 + 2 * HOUR, 9_000, 4_000, 90);
  await minute(LINK, T0 + 2 * HOUR, 9_000, 4_000, 90);
  assert.equal(await pass(T0 + 2 * HOUR + 30_000), 0);
  assert.equal((await hold('scam'))?.outcome, 'scam');
  assert.equal((await queued()).filter((q) => q.kind === 'fyp_coin').length, 0);
});

test('★ an outage is not a quiet coin: with chainwatch down nothing is shown or given up, the hold\'s clock stops, and a coin nobody buys is given up only after its two days of a live chart', async () => {
  const { post, coin, line, minute, pass, queued, hold } = await setup('d');
  const QUIET = 'Quiet111111111111111111111111111111111pump';
  const LATE = 'Late1111111111111111111111111111111111pump';
  await coin(QUIET, 'QUIET');
  await coin(LATE, 'LATE');
  await post('quiet', line(QUIET, 'QUIET', 1_900));
  assert.equal(await pass(T0 + MIN), 0);
  const due = T0 + MIN + RULE.giveUpMs;
  assert.equal((await hold('quiet'))?.giveUpAt, due);

  /* Chainwatch stops. A post gets a coin quoted at $49K during the outage: not judged, held. */
  await post('late', line(LATE, 'LATE', 49_000));
  assert.equal(await pass(T0 + HOUR, false), 0, 'first seen with the chart down: held, not written on the card\'s word');
  assert.equal((await hold('late'))?.outcome, null);
  assert.equal((await hold('quiet'))?.giveUpAt, due + (HOUR - MIN), 'the hour the chart was down is not counted against the hold');
  /* Still down a day later, and at what would have been its give-up. */
  assert.equal(await pass(T0 + 25 * HOUR, false), 0);
  assert.equal(await pass(due + MIN, false), 0);
  assert.equal((await hold('quiet'))?.outcome, null, 'past its first date with the chart down: not given up');
  const moved = (await hold('quiet'))?.giveUpAt ?? 0;
  assert.equal(moved, due + (due + MIN - (T0 + MIN)), 'every pass of the outage moved it on');

  /* Chainwatch writes again, with the buying of the coin that was first seen in the outage. */
  const back = due + 10 * MIN;
  await minute(LATE, back, 52_000, 2_400, 60);
  assert.equal(await pass(back + 30_000), 2, 'late, never lost: written once the chart shows it');
  assert.equal(Math.round(Number((await queued()).find((q) => q.kind === 'fyp_coin')?.facts['mcUsd'])), 52_000);
  assert.equal((await hold('quiet'))?.outcome, null, 'and the quiet coin has its two days of a live chart still to run');
  assert.equal(await pass(moved - MIN), 0);
  assert.equal((await hold('quiet'))?.outcome, null);
  assert.equal(await pass(moved + MIN), 0);
  assert.equal((await hold('quiet'))?.outcome, 'gave_up', 'given up on the first live pass past it, and never written');
  assert.equal((await queued()).filter((q) => q.kind === 'fyp_coin').length, 2);
});

test('switched off: a row is written at first sight, and one held before the switch is still judged', async () => {
  const { post, coin, line, minute, pass, queued, hold } = await setup('e');
  const off = { ...P, coinRowHold: { ...RULE, on: false } };
  const HELD = 'Held1111111111111111111111111111111111pump';
  const NEW = 'New11111111111111111111111111111111111pump';
  await coin(HELD, 'HELD');
  await coin(NEW, 'NEW');
  await post('held', line(HELD, 'HELD', 1_900));
  assert.equal(await pass(T0 + MIN), 0);
  await post('new', line(NEW, 'NEW', 1_900));
  assert.equal(await pass(T0 + 2 * MIN, true, off), 2, 'as before v304');
  assert.equal(await hold('new'), undefined);
  await minute(HELD, T0 + HOUR, 5_100, 650, 25);
  assert.equal(await pass(T0 + HOUR + 30_000, true, off), 2);
  assert.equal((await hold('held'))?.outcome, 'shown');
  assert.deepEqual((await queued()).filter((q) => q.kind === 'fyp_coin').map((q) => Math.round(Number(q.facts['mcUsd']))), [1_900, 1_900, 5_100, 5_100]);
});
