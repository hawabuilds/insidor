/**
 * ★ AN OLDER COIN ON A NEW POST'S CARD (policy.v289, Policy.oneCoin.olderOnCard; the owner, 2026-12-02) on the
 * real schema (PGlite, every migration), through the projector's own frame (rising.ts `buildRising`) and the
 * notifier's own reads. Two corrections, one rule — an older coin stands on a card only while it is alive:
 *
 *   missed   a new post of a recurring character ("4ねにちわ", $hello's CGI man): the same-character question
 *            said yes to a picture of the character's narrative, whose picked coin launched two weeks before
 *            and trades now. The card shows that coin, "Same character" among its facts — and no push of any
 *            kind goes out for it. A "no" to another of the narrative's pictures, or a coin with no market,
 *            and the card stays as it was.
 *   wrong    Elon's second "Starlink saves lives": the owner confirmed $JAMES on the first a month before, the
 *            two posts are the same story, and $JAMES has no market now. The card shows the runner's pick
 *            for the post ($LIFE) instead; with the rule off it showed $JAMES, and alive it would still.
 *
 * Each case has its own database so one's pushes cannot be the other's. Nothing is fetched or sent.
 */

import { strict as assert } from 'node:assert';
import { before, describe, test } from 'node:test';

import type { Millis } from '@insidor/contracts';
import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';
import { coinGate, coinGateFacts } from '@insidor/notify/coin-gate.ts';
import type { Db as NotifyDb } from '@insidor/notify/deliver.ts';
import { checkLaunches } from '@insidor/notify/launch.ts';
import { fypCoinEvents, fypCoinPasses, risingRows } from '@insidor/notify/pipeline.ts';
import { buildRising, writeRising } from '@insidor/project/src/rising.ts';
import type { Db } from '@insidor/store';

import { chartLive, migratedDb } from './db.ts';

const MIN = 60_000;
const DAY = 1_440 * MIN;
const NOW = Math.floor(Date.now() / MIN) * MIN;
const iso = (ms: number) => new Date(ms).toISOString();
const policy = {
  ...DEFAULT_POLICY,
  oneCoin: { ...DEFAULT_POLICY.oneCoin, mode: 'live' as const },
  rising: { ...DEFAULT_POLICY.rising, varietyOn: false, authorShare: { ...DEFAULT_POLICY.rising.authorShare, on: false } },
};
const PICTURES = DEFAULT_POLICY.group.image.space;
const POSTS = DEFAULT_POLICY.group.image.postSpace;
const zeros = `[${Array.from({ length: 1024 }, (_, i) => (i === 0 ? 1 : 0)).join(',')}]`;

const HELLO = `Hey${'1'.repeat(37)}pump`;
const GONE = `Gone${'1'.repeat(36)}pump`;
const JAMES = `JAMES${'1'.repeat(35)}pump`;
const LIFE = `LiFE${'1'.repeat(36)}pump`;

const frame = async (db: Db, p = policy) => (await buildRising(db, NOW as Millis, new Map(), 30 * MIN, p)).fyp;
const cardOf = async (db: Db, id: string, p = policy) => (await frame(db, p)).find((x) => x.id === id);
const shownCoin = (card: Awaited<ReturnType<typeof cardOf>>) => (card?.coins.kind === 'matched' ? card.coins.coin.address : card?.coins.kind);

async function author(db: Db): Promise<void> {
  await db.query(`insert into public.author (author_key, source, source_author_id, handle) values ('x:a', 'x', 'a', 'poster'), ('x:elon', 'x', 'elon', 'elonmusk')`);
}

/** A post with one picture; `fyp`: judged a meme, found, and over For You's views bar. */
async function post(db: Db, id: string, o: { at: number; body: string; picture?: string; name?: string; fyp?: boolean; by?: string }): Promise<void> {
  await db.query(
    `insert into public.item (item_id, source, source_item_id, author_key, posted_at, first_seen_at, body, media, raw_ref, origin)
     values ($1, 'x', $2, $3, $4, $4, $5, $6::jsonb, 'r', 'observed')`,
    [id, id.slice(2), o.by ?? 'x:a', iso(o.at), o.body, JSON.stringify(o.picture === undefined ? [] : [{ uri: o.picture, kind: 'image' }])],
  );
  if (o.picture !== undefined) {
    await db.query(`insert into internal.image_embedding (subject_kind, subject_id, uri, space, embedding, embedded_at) values ('item', $1, $2, $3, $4::vector, now())`, [id, o.picture, PICTURES, zeros]);
  }
  await db.query(
    `insert into internal.post_judgement (item_id, judged_at, member_count, judge_id, prompt_id, looked_at, coinable, confidence, proposed_name, alternate_names, subject_spans, cost_usd)
     values ($1, $2, 1, 'judge:test', 'post-v1', 'text', true, 0.99, $3, '[]', '[]', 0)`,
    [id, iso(o.at + MIN), o.name ?? 'Meme'],
  );
  if (o.fyp === true) {
    await db.query(`insert into internal.item_found_by (item_id, lane, found_at) values ($1, 'all', $2)`, [id, iso(o.at + MIN)]);
    await db.query(
      `insert into public.observation (item_id, kind, captured_at, value, fidelity_kind, observed_at, censored) values ($1, 'reach', $2, 60000, 'exact', $2, 'no_prior')`,
      [id, iso(NOW - 2 * MIN)],
    );
  }
}

async function coin(db: Db, address: string, symbol: string, launchedMs: number): Promise<void> {
  await db.query(
    `insert into public.asset (chain, address, asset_key, venue_id, minted_at, minted_at_source, minted_at_conf, minted_at_bound_s, symbol, name, declared_social, first_seen_at, origin)
     values ('solana', $1, $2, 'solana:pumpfun', $3, 'vendor_field', 'bounded', 300, $4, $4, '{}'::jsonb, $3, 'live_stream')`,
    [address, `solana:${address}`, iso(launchedMs), symbol],
  );
}

/** A reading: a cap in a pool, or (cap null) no market at all. */
async function reading(db: Db, address: string, atMs: number, cap: number | null, liquidity: number | null = null): Promise<void> {
  await db.query(
    `insert into public.market_reading (chain, address, asset_key, venue_id, taken_at, price_absent, market_cap_usd, market_cap_absent, market_cap_basis, liquidity_usd, liquidity_absent, price_change_24h_absent, last_hour_absent, tradable, source_vendor, source_endpoint)
     values ('solana', $1, $2, 'solana:pumpswap', $3, 'no_market', $4::float8, case when $4::float8 is null then 'no_market' end, case when $4::float8 is null then null else 'circulating' end,
             $5::float8, case when $5::float8 is null then 'no_market' end, 'no_market', 'no_market', false, 'test', 'test')`,
    [address, `solana:${address}`, iso(atMs), cap, liquidity],
  );
}

async function pairAnswer(db: Db, u: string, v: string, answer: 'yes' | 'no' | 'unsure', prompt = 'same-character@v1'): Promise<void> {
  await db.query(
    `insert into internal.image_pair_check (uri_a, uri_b, prompt_id, answer, judge_id, checked_at, cost_usd)
     values (least($1::text, $2::text), greatest($1::text, $2::text), $3, $4, 'judge:test', now(), 0)`,
    [u, v, prompt, answer],
  );
}

async function narrative(db: Db, id: string, members: readonly string[], pick: string): Promise<void> {
  await db.query(`insert into internal.narrative (narrative_id, state, anchor_item, member_count, title) values ($1, 'open', $2, $3, $1)`, [id, members[0], members.length]);
  for (const m of members) await db.query(`insert into internal.narrative_member (narrative_id, item_id) values ($1, $2)`, [id, m]);
  await db.query(`insert into internal.narrative_coin_pick (narrative_id, address, outcome, decided_at, evidence, updated_at) values ($1, $2, 'picked', now(), '{}'::jsonb, now())`, [id, pick]);
}

describe('the same character\'s older coin', () => {
  let db: Db;
  const CGI = 'x:9101';
  const NO_MARKET = 'x:9102';
  const P = (n: string) => `https://pictures.example/${n}.png`;

  before(async () => {
    db = await migratedDb();
    await author(db);
    /* The character's narrative: two posts two weeks ago, and its coin launched with them, trading now. */
    await post(db, 'x:9001', { at: NOW - 15 * DAY, body: 'こんにちわ', picture: P('cgi-1') });
    await post(db, 'x:9002', { at: NOW - 14 * DAY, body: 'こんにちわ again', picture: P('cgi-2') });
    await narrative(db, 'n-x:9001', ['x:9001', 'x:9002'], HELLO);
    await coin(db, HELLO, 'hello', NOW - 15 * DAY);
    await reading(db, HELLO, NOW - 3 * MIN, 300_000, 60_000);
    /* Another character's narrative, whose coin has no market left. */
    await post(db, 'x:9003', { at: NOW - 20 * DAY, body: 'old frog', picture: P('frog-1') });
    await narrative(db, 'n-x:9003', ['x:9003'], GONE);
    await coin(db, GONE, 'GONE', NOW - 20 * DAY);
    await reading(db, GONE, NOW - 3 * MIN, null);
    /* The new posts, half an hour old, on For You with no coin of their own. */
    await post(db, CGI, { at: NOW - 30 * MIN, body: '4ねにちわ', picture: P('cgi-new'), name: '4NE', fyp: true });
    await post(db, NO_MARKET, { at: NOW - 30 * MIN, body: 'frog is back', picture: P('frog-new'), name: 'FROG', fyp: true });
    /* The nightly lesson's answer for the CGI post (never the live join's), and a live one for the frog. */
    await pairAnswer(db, P('cgi-new'), P('cgi-2'), 'yes', 'teach:same-character@v3');
    await pairAnswer(db, P('frog-new'), P('frog-1'), 'yes');
  });

  test('★ the card shows the character\'s coin, launched before the post, as "same character" — never picked, never the story\'s', async () => {
    const off = { ...policy, oneCoin: { ...policy.oneCoin, olderOnCard: { ...policy.oneCoin.olderOnCard, character: false } } };
    const before = await cardOf(db, CGI, off);
    assert.ok(before !== undefined, 'on For You');
    assert.notEqual(before.coins.kind, 'matched', 'switched off: the card said no coin, as it did on 30 Nov');
    const card = await cardOf(db, CGI);
    assert.equal(shownCoin(card), HELLO);
    assert.ok(card?.coins.kind === 'matched');
    const e = card.coins.evidence;
    assert.equal(e.sameCharacter, true);
    assert.equal(e.picked, undefined, 'not the post\'s pick: nothing that pushes a pick reads it');
    assert.equal(e.storyCoin, undefined, 'not the owner\'s story coin: no "story post" alert');
    assert.equal(e.linksPost, null);
    assert.ok(e.launchedAfterMs !== null && e.launchedAfterMs < 0, 'the card says it launched before the post');
    assert.equal(card.storyId, null);
  });

  test('★ a coin with no market is not shown, though the same character was said', async () => {
    const card = await cardOf(db, NO_MARKET);
    assert.ok(card !== undefined, 'on For You');
    assert.notEqual(card.coins.kind, 'matched');
  });

  test('★ no push of any kind: the launch push, the For You coin push and the story alert all pass it by', async () => {
    const shown = await frame(db);
    await writeRising(db, 'fyp', shown);
    const notify = db as unknown as NotifyDb;
    await chartLive(db, NOW + MIN);
    const launches = () => checkLaunches(notify, { policy: DEFAULT_POLICY.notify, now: () => NOW, onPick: true, revivals: true });
    assert.equal(await launches(), 0, 'the first look');
    assert.equal(await launches(), 0, 'and every look after: the card\'s coin is not picked');
    const rows = await risingRows(notify);
    const { events } = fypCoinEvents(rows, new Map(), { coin: new Set(), proven: new Set(), story: new Set() });
    const mine = events.filter((x) => x.itemId === CGI);
    assert.deepEqual(mine.map((x) => x.kind), ['fyp_coin'], 'never proven, never a story post');
    const gate = await coinGateFacts(notify, mine);
    const g = gate.get(`${CGI}|${HELLO}`);
    assert.ok(g !== undefined);
    assert.equal(coinGate(g), 'launched_before_the_post');
    assert.equal(fypCoinPasses(mine[0]!, gate), false);
  });

  test('★ a "no" to another of the narrative\'s pictures: we cannot tell, and the card does not guess', async () => {
    await pairAnswer(db, P('cgi-new'), P('cgi-1'), 'no');
    const card = await cardOf(db, CGI);
    assert.ok(card !== undefined, 'on For You');
    assert.notEqual(card.coins.kind, 'matched');
  });
});

describe('the owner\'s story coin, dead now', () => {
  let db: Db;
  const FIRST = 'x:9201';
  const SECOND = 'x:9202';
  const vec = `[${Array.from({ length: 1024 }, (_, i) => (i === 7 ? 1 : 0)).join(',')}]`;

  before(async () => {
    db = await migratedDb();
    await author(db);
    await post(db, FIRST, { at: NOW - 32 * DAY, body: 'Starlink saves lives', name: 'STARLINK', by: 'x:elon' });
    await post(db, SECOND, { at: NOW - 30 * MIN, body: 'Starlink saves lives', name: 'STARLINK', fyp: true, by: 'x:elon' });
    /* The owner's "right" on the first post a month ago: $JAMES. The two posts' vectors are the same. */
    await coin(db, JAMES, 'JAMES', NOW - 31 * DAY);
    await db.query(
      `insert into internal.owner_feedback (owner_ref, user_id, subject_kind, item_id, verdict, coin_address, created_at) values ('x:owner', 'did:owner', 'coin_match', $1, 'right', $2, $3)`,
      [FIRST, JAMES, iso(NOW - 31 * DAY)],
    );
    await db.query(`insert into internal.label_embedding (item_id, space, label, label_kind, text, embedding) values ($1, $2, 'meme', 'tap', 'Starlink saves lives', $3::vector)`, [FIRST, POSTS, vec]);
    await db.query(`insert into internal.post_embedding (item_id, space, embedding) values ($1, $2, $3::vector)`, [SECOND, POSTS, vec]);
    await reading(db, JAMES, NOW - 5 * MIN, null);
    /* The runner's pick for the new post: $LIFE, made after it. */
    await coin(db, LIFE, 'LIFE', NOW - 20 * MIN);
    await reading(db, LIFE, NOW - 2 * MIN, 40_000, 20_000);
    await db.query(`insert into internal.post_coin_pick (item_id, address, outcome, decided_at, evidence, updated_at) values ($1, $2, 'picked', $3, '{}'::jsonb, $3)`, [SECOND, LIFE, iso(NOW - 10 * MIN)]);
  });

  test('★ switched off, the dead $JAMES stood on the card as the story\'s coin (30 Nov)', async () => {
    const off = { ...policy, oneCoin: { ...policy.oneCoin, olderOnCard: { ...policy.oneCoin.olderOnCard, on: false } } };
    const card = await cardOf(db, SECOND, off);
    assert.equal(shownCoin(card), JAMES);
    assert.ok(card?.coins.kind === 'matched' && card.coins.evidence.storyCoin === true);
  });

  test('★ with the rule: $JAMES has no market, so it is off the card and the runner\'s pick $LIFE is shown', async () => {
    const card = await cardOf(db, SECOND);
    assert.equal(shownCoin(card), LIFE);
    assert.ok(card?.coins.kind === 'matched' && card.coins.evidence.picked === true && card.coins.evidence.storyCoin === undefined);
  });

  test('alive again, the owner\'s story coin stands as before', async () => {
    await reading(db, JAMES, NOW - MIN, 80_000, 25_000);
    const card = await cardOf(db, SECOND);
    assert.equal(shownCoin(card), JAMES);
    assert.ok(card?.coins.kind === 'matched' && card.coins.evidence.storyCoin === true);
  });
});
