/**
 * ★ THE ONE PUSH (notify launch.ts, the owner 2026-10-20) on the real schema (PGlite, every
 * migration), through the launch check and the deliverer: a busy pass meets the daily cap and the
 * biggest coins get through; a narrative picking a coin a post already pushed is not pushed again; a
 * coin older than the post's first showing on For You is not pushed, and nor is that post's later
 * coin. Nothing is fetched and nothing is sent anywhere.
 */

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';
import type { PushSender } from '@insidor/contracts/ports/people.ts';
import { deliverQueued, type Db } from '@insidor/notify/deliver.ts';
import { checkLaunches } from '@insidor/notify/launch.ts';

import { chartLive, migratedDb } from './db.ts';

const P = DEFAULT_POLICY.notify;
const MIN = 60_000;
const NOW = Math.floor(Date.now() / MIN) * MIN;
const iso = (ms: number) => new Date(ms).toISOString();
/* A separator after the number, so Coin1 and Coin11 never pad to the same address. */
const mint = (i: number) => `Coin${i}Z`.padEnd(40, '1');

async function setup(opts: { readonly chainwatch?: false } = {}) {
  const db = (await migratedDb()) as unknown as Db;
  const sent: string[] = [];
  const push: PushSender = { configured: true, publicKey: 'PUB', send: async (_t, m) => (sent.push(m.title), 'sent') };
  await db.query(`insert into people.profile (user_id, name) values ('u1', 'u1')`);
  await db.query(`insert into people.push_subscription (endpoint, user_id, p256dh, auth) values ('https://push.example/u1', 'u1', 'p', 'a')`);
  /* Chainwatch writing through every clock below (the latest is NOW + 33 min): pushes are not held for an outage. */
  if (opts.chainwatch !== false) await chartLive(db, NOW + 60 * MIN);
  /* A post first on For You an hour ago; its card's coin as the projector writes a pick. */
  const post = async (id: string, coin: { address: string; ticker: string; cap: number; launchedAgoMin: number; launchpad?: false; racingCoins?: readonly unknown[] } | null) => {
    /* The launchpad's own row for the coin (notify coin-gate.ts): only a coin it saw launch is pushed. */
    if (coin !== null && coin.launchpad !== false) {
      await db.query(
        `insert into public.asset (chain, address, asset_key, venue_id, minted_at, minted_at_source, minted_at_conf, minted_at_bound_s, symbol, name, declared_social, first_seen_at, origin)
         values ('solana', $1, $2, 'solana:pumpfun', $3, 'vendor_field', 'bounded', 300, $4, $4, '{}'::jsonb, $3, 'live_stream') on conflict do nothing`,
        [coin.address, `solana:${coin.address}`, iso(NOW - coin.launchedAgoMin * MIN), coin.ticker],
      );
    }
    const coins = coin === null ? { kind: 'none' } : { kind: 'matched', coin: { address: coin.address, ticker: coin.ticker, marketCapUsd: { v: coin.cap }, mintedAt: { at: NOW - coin.launchedAgoMin * MIN } }, evidence: { picked: true, ...(coin.racingCoins !== undefined ? { racingCoins: coin.racingCoins } : {}) } };
    await db.query(
      `insert into public.feed_post (feed_id, item_id, first_shown_at, last_shown_at, payload, payload_at) values ('fyp', $1, $2, $3, $4, $3)
       on conflict (feed_id, item_id) do update set payload = excluded.payload`,
      [id, iso(NOW - 60 * MIN), iso(NOW), JSON.stringify({ authorLabel: `@${id}`, excerpt: `Post ${id}`, coins })],
    );
  };
  const launches = () => checkLaunches(db, { policy: P, now: () => NOW, onPick: true });
  const deliver = async () => (await deliverQueued({ db, push, pushOn: true, policy: P, now: () => NOW })).map((o) => o.outcome);
  return { db, sent, post, launches, deliver };
}

test('★ a busy pass meets the daily cap: the biggest coins are pushed, the rest listed', async () => {
  const { db, sent, post, launches, deliver } = await setup();
  /* The hourly limit (six by default) is the person's own; raised here so the day's cap is what is tested. */
  await db.query(`insert into people.alert_prefs (user_id, prefs) values ('u1', '{"perHour": 60}')`);
  assert.equal(await launches(), 0, 'the first look');
  const n = P.launch.perDay + 1;
  for (let i = 1; i <= n; i++) await post(`x:${i}`, { address: mint(i), ticker: `C${i}`, cap: i * 10_000, launchedAgoMin: 10 });
  assert.equal(await launches(), n);
  const out = await deliver();
  assert.deepEqual(out, [...Array(P.launch.perDay).fill('push'), 'daily-limit']);
  assert.equal(sent[0], `$C${n} launched for a post you may have seen`, 'the biggest first');
  assert.ok(!sent.includes('$C1 launched for a post you may have seen'), 'the smallest is the one listed');
});

test('★ a coin older than the post on For You is not pushed, nor that post\'s later coin; a narrative\'s coin a post already pushed is not pushed again', async () => {
  const { db, sent, post, launches, deliver } = await setup();
  await post('x:a', null);
  await post('x:b', null);
  assert.equal(await launches(), 0);
  await post('x:a', { address: mint(1), ticker: 'OLD', cap: 900_000, launchedAgoMin: 90 });
  await post('x:b', { address: mint(2), ticker: 'NEW', cap: 20_000, launchedAgoMin: 5 });
  assert.equal(await launches(), 1, 'only the coin launched after For You showed its post');
  await post('x:a', { address: mint(3), ticker: 'LATER', cap: 50_000, launchedAgoMin: 2 });
  assert.equal(await launches(), 0, 'x:a had its first pick: a later coin is a hand-over');

  /* The narrative of x:b picks the same coin: already pushed. Its launch is known, so only the coin rule holds it back. */
  await db.query(
    `insert into public.asset (chain, address, asset_key, venue_id, minted_at, minted_at_source, minted_at_conf, minted_at_bound_s, symbol, name, declared_social, first_seen_at, origin)
     values ('solana', $1, $2, 'solana:pumpfun', $3, 'vendor_field', 'bounded', 300, 'NEW', 'New', '{}'::jsonb, $3, 'live_stream') on conflict do nothing`,
    [mint(2), `solana:${mint(2)}`, iso(NOW - 5 * MIN)],
  );
  await db.query(`insert into internal.narrative (narrative_id, state, anchor_item, member_count, title) values ('n-x:b', 'open', 'x:b', 1, 'B')`);
  await db.query(`insert into public.author (author_key, source, source_author_id, handle) values ('x:bee', 'x', 'bee', 'bee')`);
  await db.query(`insert into public.item (item_id, source, source_item_id, author_key, posted_at, first_seen_at, body, raw_ref, origin) values ('x:b', 'x', 'b', 'x:bee', now(), now(), 'b', 'r', 'observed')`);
  await db.query(`insert into internal.narrative_member (narrative_id, item_id) values ('n-x:b', 'x:b')`);
  await db.query(`insert into public.story_view (story_id, payload, found_at, views_total, dead) values ('n-x:b', $1, now(), 1, false)`, [JSON.stringify({ title: 'B', provenance: { kind: 'observed' }, coins: { kind: 'one', coin: { address: mint(2), ticker: 'NEW' } } })]);
  assert.equal(await launches(), 0, 'one coin, one push');
  assert.deepEqual(await deliver(), ['push']);
  assert.deepEqual(sent, ['$NEW launched for a post you may have seen']);
});

test('★ a coin-first post is pushed on its first pick, launched before For You took it, even when a dud copycat linked it first', async () => {
  const { db, sent, post, launches, deliver } = await setup();
  await post('x:cf1', null);
  await post('x:cf2', null);
  assert.equal(await launches(), 0, 'the first look');
  /* Both coins launched 70 minutes ago, before the posts were first on For You (an hour ago). */
  await post('x:cf1', { address: mint(7), ticker: 'LAURA', cap: 60_000, launchedAgoMin: 70 });
  await post('x:cf2', { address: mint(8), ticker: 'LATE', cap: 90_000, launchedAgoMin: 70 });
  const record = (item: string, coin: string, first: string) =>
    db.query(
      `insert into internal.coin_first_post (item_id, coin_address, launched_at, via, first_coin_address, first_seen_at, admitted_at, updated_at)
       values ($1, $2, $3, 'link', $4, $3, $5, $5)`,
      [item, coin, iso(NOW - 70 * MIN), first, iso(NOW - 60 * MIN)],
    );
  await record('x:cf1', mint(7), mint(7));
  await record('x:cf2', mint(8), mint(9));
  assert.equal(await launches(), 2, 'the first pick of each post, whoever linked it first');
  assert.deepEqual(await deliver(), ['push', 'push']);
  assert.deepEqual([...sent].sort(), ['$LATE launched for a post you may have seen', '$LAURA launched for a post you may have seen']);
});

test('★ a coin the launchpad never saw launch is not pushed, and its post stays spent', async () => {
  const { sent, post, launches, deliver } = await setup();
  await post('x:m', null);
  assert.equal(await launches(), 0, 'the first look');
  await post('x:m', { address: mint(11), ticker: 'METEORA', cap: 80_000, launchedAgoMin: 5, launchpad: false });
  assert.equal(await launches(), 0, 'no launchpad row: not pushed');
  await post('x:m', { address: mint(12), ticker: 'LATER', cap: 50_000, launchedAgoMin: 2 });
  assert.equal(await launches(), 0, 'its later coin is a hand-over, never news');
  assert.deepEqual(await deliver(), []);
  assert.deepEqual(sent, []);
});

test('★ the post that started a narrative: the same one push says so, and a later post of it keeps the normal wording', async () => {
  const { db, sent, post, launches, deliver } = await setup();
  await post('x:s1', null);
  await post('x:s2', null);
  assert.equal(await launches(), 0, 'the first look');
  await db.query(`insert into public.author (author_key, source, source_author_id, handle) values ('x:tr', 'x', 'tr', 'tr')`);
  /* x:s1 posted first (the start), x:s2 an hour later; both had by us two hours ago, before either coin. */
  for (const [id, postedAgoMin] of [['x:s1', 300], ['x:s2', 240]] as const) {
    await db.query(`insert into public.item (item_id, source, source_item_id, author_key, posted_at, first_seen_at, body, raw_ref, origin) values ($1, 'x', $1, 'x:tr', $2, $3, 'b', 'r', 'observed')`, [id, iso(NOW - postedAgoMin * MIN), iso(NOW - 120 * MIN)]);
  }
  await db.query(`insert into internal.narrative (narrative_id, state, anchor_item, member_count, title) values ('n-dog', 'open', 'x:s1', 2, 'Dogzilla')`);
  await db.query(`insert into internal.narrative_member (narrative_id, item_id) values ('n-dog', 'x:s1'), ('n-dog', 'x:s2')`);
  await db.query(`insert into public.story_view (story_id, payload, found_at, views_total, dead) values ('n-dog', $1, now(), 1, false)`, [JSON.stringify({ title: 'Dogzilla', provenance: { kind: 'observed' }, coins: { kind: 'none' } })]);
  await post('x:s1', { address: mint(21), ticker: 'DOGZILLA', cap: 40_000, launchedAgoMin: 5 });
  await post('x:s2', { address: mint(22), ticker: 'DOGZ', cap: 30_000, launchedAgoMin: 5 });
  assert.equal(await launches(), 2, 'one push per coin, as before: the wording is the only change');
  assert.deepEqual(await deliver(), ['push', 'push']);
  assert.deepEqual(sent, ['$DOGZILLA launched from the post that started Dogzilla', '$DOGZ launched for a post you may have seen']);
});

test('★ a PvP on a post already pushed: only whom the first push reached are told, once, when the made coin is ahead; a name guess is not (31 Oct)', async () => {
  const { db, sent, post, launches, deliver } = await setup();
  await db.query(`insert into people.alert_prefs (user_id, prefs) values ('u1', '{"perHour": 60}')`);
  /* u2 joins after the first push: never told of the PvP. */
  assert.equal(await launches(), 0, 'the first look');
  await post('x:sw', { address: mint(81), ticker: 'FIRST', cap: 15_000, launchedAgoMin: 30 });
  assert.equal(await launches(), 1);
  assert.deepEqual(await deliver(), ['push']);
  await db.query(`insert into people.profile (user_id, name) values ('u2', 'u2')`);
  await db.query(`insert into people.push_subscription (endpoint, user_id, p256dh, auth) values ('https://push.example/u2', 'u2', 'p', 'a')`);
  const pick = (address: string) => db.query(`insert into internal.post_coin_pick (item_id, address, outcome, decided_at, evidence, updated_at) values ('x:sw', $1, 'picked', now(), '{}'::jsonb, now())
    on conflict (item_id) do update set address = excluded.address`, [address]);
  const tie = (address: string, ties: string[]) => db.query(`insert into internal.one_coin_candidate (item_id, address, path, evidence, launched_at, found_at, updated_at) values ('x:sw', $1, 'launch', $2, now(), now(), now())`, [address, JSON.stringify({ ties })]);
  const race = (made: string, madeCap: number, firstCap: number) => [{ address: made, marketCapUsd: { v: madeCap } }, { address: mint(81), marketCapUsd: { v: firstCap } }];
  /* The pick moves to a coin linked from the post, at $40K, launched after For You had the post — but the first is still ahead. */
  const made = mint(82);
  await post('x:sw', { address: made, ticker: 'MADE', cap: 40_000, launchedAgoMin: 10, racingCoins: race(made, 40_000, 45_000) });
  await pick(made);
  await tie(made, ['link', 'name_judge']);
  assert.equal(await launches(), 0, 'not ahead of the first: nothing, and the post is not spent');
  /* Now it is ahead: one PvP alert, to u1 alone, opening the coin that passed — as every coin push does
     (the owner, 2026-12-13, df52991e8; it opened the post before). */
  await post('x:sw', { address: made, ticker: 'MADE', cap: 51_000, launchedAgoMin: 10, racingCoins: race(made, 51_000, 12_000) });
  assert.equal(await launches(), 1, 'u1 only');
  assert.deepEqual(await deliver(), ['push']);
  assert.equal(sent.at(-1), "PvP on @x:sw's post: $MADE just passed $FIRST");
  const [row] = await db.query<{ user_id: string; body: string; href: string }>(`select user_id, body, href from people.alert where facts ->> 'pvpSwitch' = 'true'`);
  assert.deepEqual(row, { user_id: 'u1', body: '$MADE $51K, $FIRST $12K. Tap to see both.', href: `/#/token/${encodeURIComponent(`solana:${made}`)}` });
  assert.equal(await launches(), 0, 'once per post');
  /* A later switch to a coin tied only by a name guess is not told. */
  const guessed = mint(83);
  await post('x:sw', { address: guessed, ticker: 'GUESS', cap: 60_000, launchedAgoMin: 5 });
  await pick(guessed);
  await tie(guessed, ['name_guess']);
  assert.equal(await launches(), 0);
});

test('★ a coin under twenty minutes old waits five minutes: pushed once it holds up, never if it collapses (policy.v277)', async () => {
  const { db, sent, post, deliver } = await setup();
  let clock = NOW + 20_000;
  const launches = () => checkLaunches(db, { policy: P, now: () => clock, onPick: true });
  await post('x:y1', null);
  await post('x:y2', null);
  assert.equal(await launches(), 0, 'the first look');
  /* Our own trades: a few buys a minute (no screen's pattern), the cap in SOL at each minute's last trade. */
  const trade = (address: string, minuteMs: number, capSol: number) =>
    db.query(
      `insert into internal.coin_trade_minute (address, minute, buys, sells, buyers, new_buyers, buy_sol, sell_sol, net_sol, creator_sold_sol, last_mcap_sol, last_mcap_usd)
       values ($1, $2, 5, 2, 5, 4, 2, 1, 1, 0, $3, null)`,
      [address, iso(minuteMs), capSol],
    );
  for (const m of [3, 2, 1]) { await trade(mint(21), NOW - m * MIN, 300); await trade(mint(22), NOW - m * MIN, 300); }
  await post('x:y1', { address: mint(21), ticker: 'HOLDS', cap: 30_000, launchedAgoMin: 5 });
  await post('x:y2', { address: mint(22), ticker: 'RUGS', cap: 30_000, launchedAgoMin: 5 });
  assert.equal(await launches(), 0, 'both five minutes old: held, nothing sent');
  const holds = await db.query<{ key: string }>(`select key from people.pipeline_seen where stream = 'launch' and key like 'y:%' order by key`);
  assert.deepEqual(holds.map((h) => h.key), [`y:${mint(21)}@${clock}@300`, `y:${mint(22)}@${clock}@300`]);
  clock = NOW + 2 * MIN + 20_000;
  assert.equal(await launches(), 0, 'inside the five minutes: still waiting');
  for (let m = 0; m <= 6; m++) { await trade(mint(21), NOW + m * MIN, 320); await trade(mint(22), NOW + m * MIN, m < 1 ? 280 : 40); }
  clock = NOW + 6 * MIN + 20_000;
  assert.equal(await launches(), 1, 'HOLDS kept its price: sent; RUGS fell to 40 of 300: waits');
  clock = NOW + 31 * MIN;
  assert.equal(await launches(), 0, 'RUGS never came back: dropped after half an hour');
  await trade(mint(22), NOW + 32 * MIN, 900);
  clock = NOW + 33 * MIN;
  assert.equal(await launches(), 0, 'and spent: a later bounce is never pushed');
  assert.deepEqual(await deliver(), ['push']);
  assert.deepEqual(sent, ['$HOLDS launched for a post you may have seen']);
});

test('★ chainwatch down: a due push is held, unspent, and sent once the chart is live again (policy.v282)', async () => {
  /* 1-2 Dec: chainwatch down 29 hours, every screen blind, six $BUFFETT copies pushed to everyone unscreened. */
  const { db, sent, post, deliver } = await setup({ chainwatch: false });
  let clock = NOW;
  const launches = () => checkLaunches(db, { policy: P, now: () => clock, onPick: true });
  await post('x:o1', null);
  assert.equal(await launches(), 0, 'the first look');
  await post('x:o1', { address: mint(31), ticker: 'BUFFETT', cap: 90_000, launchedAgoMin: 40 });
  await chartLive(db, NOW - 20 * MIN);
  assert.equal(await launches(), 0, 'the newest candle is twenty minutes old: held');
  const spent = await db.query<{ key: string }>(`select key from people.pipeline_seen where stream = 'launch' and key <> '#seeded'`);
  assert.deepEqual(spent, [], 'held, not spent');
  clock = NOW + 2 * MIN;
  await chartLive(db, NOW + MIN);
  assert.equal(await launches(), 1, 'chainwatch writes again: judged by the screens and sent');
  assert.equal(await launches(), 0, 'once');
  assert.deepEqual(await deliver(), ['push']);
  assert.deepEqual(sent, ['$BUFFETT launched for a post you may have seen']);
});
