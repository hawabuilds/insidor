/**
 * The public callout sender end to end on stand-ins: the deliverer's hook never waits, never throws and never
 * reads the database; a coin is claimed once; the day's cap holds; dry run posts nothing and logs the text;
 * live buys before it posts and never posts twice after an unsure answer; confirmation fires off our closes.
 */

import { strict as assert } from 'node:assert';
import { generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';

import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';
import type { PumpCalloutPolicy } from '@insidor/contracts/policy.ts';
import type { PushSender } from '@insidor/contracts/ports/people.ts';
import { calloutKey, toBase58, type CalloutBoard, type Eligibility } from '@insidor/venue-solana-pumpfun/callout.ts';

import { deliverQueued, type Db } from './deliver.ts';
import { createSender, type SenderDeps } from './pump-callout.ts';

const T = Date.parse('2026-12-14T15:00:00Z');
const M = 60_000;
const COINS = ['AAAA1111pump', 'BBBB2222pump', 'CCCC3333pump', 'DDDD4444pump'].map((c) => c.padEnd(40, 'x'));

const base: PumpCalloutPolicy = { ...DEFAULT_POLICY.notify.pumpCallout, trigger: 'at_push', maxPerDay: 3, minGapMinutes: 0, jitterSeconds: { min: 0, max: 0 } };

interface Row { address: string; status: string; item_id: string | null; text: string | null; claimed_at: Date; trigger: string; reason: string | null; error: string | null }

/** An in-memory stand-in for the sender's reads and writes. */
function fakeDb(opts: { reading?: { v: number; cap: number }; closes?: Map<string, { bucket: Date; c: number }[]>; seen?: { coin: boolean; post: boolean; model: boolean } } = {}) {
  const rows = new Map<string, Row>();
  const claims: unknown[][] = [];
  let stopped = false;
  const db: Db = {
    query: async <R>(sql: string, p: readonly unknown[] = []): Promise<R[]> => {
      const out = (x: unknown[]) => x as R[];
      if (sql.includes('from people.pump_callout where address')) return out(rows.has(String(p[0])) ? [{ status: rows.get(String(p[0]))!.status }] : []);
      if (sql.includes(') as coin,')) return out([opts.seen ?? { coin: false, post: false, model: false }]);
      if (sql.includes("'claimed', $6")) {
        claims.push([...p]);
        const r = rows.get(String(p[0]));
        if (r !== undefined && r.status !== 'skipped') return out([]);
        rows.set(String(p[0]), { address: String(p[0]), status: 'claimed', item_id: (p[2] as string | null) ?? null, text: null, claimed_at: new Date(T), trigger: String(p[4]), reason: null, error: null });
        return out([1]);
      }
      if (sql.includes("'skipped', $6")) {
        if (!rows.has(String(p[0]))) rows.set(String(p[0]), { address: String(p[0]), status: 'skipped', item_id: null, text: null, claimed_at: new Date(T), trigger: String(p[4]), reason: String(p[5]), error: null });
        return out([]);
      }
      if (sql.startsWith('update people.pump_callout set status = $2')) {
        const r = rows.get(String(p[0]))!;
        r.status = String(p[1]);
        r.reason = (p[2] as string | null) ?? r.reason;
        r.text = (p[3] as string | null) ?? r.text;
        r.error = (p[7] as string | null) ?? r.error;
        return out([]);
      }
      if (sql.includes("set status = 'failed'")) {
        const r = rows.get(String(p[0]));
        if (r?.status === 'claimed') r.status = 'failed';
        return out([]);
      }
      if (sql.includes('where claimed_at >=')) return out([...rows.values()].filter((r) => (p[1] as string[]).includes(r.status)).map((r) => ({ item_id: r.item_id, claimed_at: r.claimed_at })));
      if (sql.includes('select text from people.pump_callout')) return out([...rows.values()].filter((r) => r.text !== null).map((r) => ({ text: r.text })));
      if (sql.includes('public.market_reading')) return out(opts.reading === undefined ? [] : [{ v: opts.reading.v, cap: opts.reading.cap, at: new Date(T - 2 * M) }]);
      if (sql.includes('select 1 from people.pipeline_seen')) return out(stopped ? [1] : []);
      if (sql.includes('insert into people.pipeline_seen')) {
        stopped = true;
        return out([]);
      }
      if (sql.includes('from public.item')) return out([{ source: 'x', id: '2132256755824366017', posted: new Date(T - 42 * M), body: 'kitty hanging from a branch', reach: 311_402, handle: 'Rainmaker1973' }]);
      if (sql.includes('from public.asset')) return out([{ minted: new Date(T - 6 * M) }]);
      if (sql.includes('push_candle_minutes')) return out((p[0] as string[]).flatMap((a) => (opts.closes?.get(a) ?? []).map((c) => ({ address: a, ...c }))));
      if (sql.includes("facts->>'address' as address")) return out([{ address: COINS[0] }]);
      return out([]);
    },
  };
  return { db, rows, claims, isStopped: () => stopped };
}

const facts = (coin: string, item: string) => ({ symbol: 'KITTY', address: coin, item, author: '@Rainmaker1973', excerpt: 'kitty hanging from a branch', mcUsd: 20_000 });

function deps(db: Db, over: Partial<SenderDeps> = {}): SenderDeps & { logs: { msg: string; f: Record<string, unknown> }[] } {
  const logs: { msg: string; f: Record<string, unknown> }[] = [];
  let now = T;
  return {
    db,
    policy: base,
    now: () => now,
    random: () => 0,
    sleep: async (ms) => {
      now += ms;
    },
    log: (_l, msg, f = {}) => logs.push({ msg, f }),
    live: null,
    forceDry: false,
    rewrite: null,
    alarm: async () => undefined,
    logs,
    ...over,
  };
}

test('the hook only appends: no database, no wait, nothing thrown, only public coin pushes', () => {
  const touched: string[] = [];
  const db: Db = { query: async () => { touched.push('db'); throw new Error('no'); } };
  const s = createSender(deps(db));
  s.onDelivered('coin_launched', 's1', facts(COINS[0]!, 'x:1'));
  s.onDelivered('coin_launched', 's1', facts(COINS[0]!, 'x:1'));
  s.onDelivered('coin_launched', 's2', { ...facts(COINS[1]!, 'x:2'), pvpSwitch: true });
  s.onDelivered('outage', 's3', facts(COINS[2]!, 'x:3'));
  s.onDelivered('coin_launched', 's4', null as unknown as Record<string, unknown>);
  assert.equal(s.queued(), 1);
  assert.deepEqual(touched, []);
});

test('dry run: the first 3 qualifying pushes of the day are written with their text, the 4th is skipped, nothing is bought', async () => {
  const f = fakeDb({ reading: { v: 150_000, cap: 60_000 } });
  const d = deps(f.db);
  const s = createSender(d);
  COINS.forEach((c, i) => s.onDelivered('coin_launched', `s${i}`, facts(c, `x:${i}`)));
  await s.tick();
  const statuses = COINS.map((c) => f.rows.get(c)?.status);
  assert.deepEqual(statuses, ['dry_run', 'dry_run', 'dry_run', 'skipped']);
  assert.match(f.rows.get(COINS[3]!)?.reason ?? '', /day cap/);
  const said = d.logs.filter((l) => l.msg.includes('dry run'));
  assert.equal(said.length, 3);
  assert.match(String(said[0]?.f['text']), /\nx\.com\/i\/status\/2132256755824366017$/);
  /* The same coin pushed again is never worked twice. */
  s.onDelivered('coin_launched', 's9', facts(COINS[0]!, 'x:0'));
  await s.tick();
  assert.equal(d.logs.filter((l) => l.msg.includes('dry run')).length, 3);
});

test('a push under the bar is skipped at the push moment', async () => {
  const f = fakeDb({ reading: { v: 40_000, cap: 60_000 } });
  const s = createSender(deps(f.db));
  s.onDelivered('coin_launched', 's0', facts(COINS[0]!, 'x:0'));
  await s.tick();
  assert.equal(f.rows.get(COINS[0]!)?.status, 'skipped');
});

test('confirmation: called out when our closes hold 2x the push, not before', async () => {
  const closes = new Map([[COINS[0]!, [{ bucket: new Date(T - M), c: 1 }]]]);
  const f = fakeDb({ closes });
  const d = deps(f.db, { policy: { ...base, trigger: 'confirmation', confirmation: { capMultiple: 2, holdMinutes: 2, withinMinutes: 60, minCapUsd: 30_000 } } });
  const s = createSender(d);
  s.onDelivered('coin_launched', 's0', facts(COINS[0]!, 'x:0'));
  await s.tick();
  assert.equal(f.rows.get(COINS[0]!), undefined, 'watched, not yet claimed');
  closes.set(COINS[0]!, [{ bucket: new Date(T - M), c: 1 }, { bucket: new Date(T + 5 * M), c: 2.2 }, { bucket: new Date(T + 6 * M), c: 2.5 }]);
  await d.sleep(7 * M);
  await s.tick();
  assert.equal(f.rows.get(COINS[0]!)?.status, 'dry_run');
  assert.equal(f.rows.get(COINS[0]!)?.trigger, 'confirmation');
  assert.match(f.rows.get(COINS[0]!)?.text ?? '', /was \$20K/);
});

function keyPair() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const seed = privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32);
  const pub = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  return { key: calloutKey(toBase58(Uint8Array.from(Buffer.concat([seed, pub])))), pub: Uint8Array.from(pub) };
}

test('live: buys, waits for the board to see it, posts once; an unsure post is never retried', async () => {
  const f = fakeDb({ reading: { v: 150_000, cap: 60_000 } });
  const { key, pub } = keyPair();
  const unsigned = Buffer.from(Uint8Array.from([1, ...new Array(64).fill(0), 1, 0, 0, 1, ...pub, ...new Array(32).fill(3), 0])).toString('base64');
  const said: string[] = [];
  const answers: Eligibility[] = [{ kind: 'not_holding' }, { kind: 'not_holding' }, { kind: 'not_holding' }, { kind: 'eligible' }];
  const board: CalloutBoard = {
    eligibility: async () => { said.push('eligibility'); return answers.shift() ?? { kind: 'eligible' }; },
    create: async () => { said.push('create'); return { kind: 'unsure', code: 'timeout' }; },
  };
  const live = {
    key,
    board,
    trader: { build: async () => { said.push('build'); return unsigned; }, send: async () => { said.push('send'); return 'sig1'; } },
    chain: { landed: async () => ({ ok: true }), solBalance: async () => 0.5 },
  };
  const s = createSender(deps(f.db, { live }));
  s.onDelivered('coin_launched', 's0', facts(COINS[0]!, 'x:0'));
  await s.tick();
  assert.deepEqual(said, ['eligibility', 'eligibility', 'build', 'send', 'eligibility', 'eligibility', 'create']);
  assert.equal(f.rows.get(COINS[0]!)?.status, 'unsure');
  s.onDelivered('coin_launched', 's1', facts(COINS[0]!, 'x:0'));
  await s.tick();
  assert.equal(said.filter((x) => x === 'create').length, 1);
});

test('live: a restricted account stops every callout until the owner resumes it', async () => {
  const f = fakeDb({ reading: { v: 150_000, cap: 60_000 } });
  const alarms: string[] = [];
  const board: CalloutBoard = { eligibility: async () => ({ kind: 'not_holding' }), create: async () => ({ kind: 'restricted', code: 'RESTRICTED' }) };
  let n = 0;
  board.eligibility = async () => (n++ < 1 ? { kind: 'not_holding' } : { kind: 'restricted', code: 'RESTRICTED' });
  const { key } = keyPair();
  const live = { key, board, trader: { build: async () => { throw new Error('should not buy'); }, send: async () => '' }, chain: { landed: async () => null, solBalance: async () => 0.5 } };
  const s = createSender(deps(f.db, { live, alarm: async (_w, facts) => { alarms.push(String(facts['reason'])); } }));
  s.onDelivered('coin_launched', 's0', facts(COINS[0]!, 'x:0'));
  await s.tick();
  assert.ok(f.isStopped());
  assert.equal(alarms.length, 1);
});

test('the deliverer: a hook that throws changes no push and costs it nothing', async () => {
  const P = DEFAULT_POLICY.notify;
  const inserted: unknown[][] = [];
  const db: Db = {
    query: async <R>(sql: string, p: readonly unknown[] = []): Promise<R[]> => {
      if (sql.startsWith('delete from people.alert_queue')) return [{ queueId: 1, userId: 'u1', kind: 'coin_launched', subject: COINS[0], rung: 0, facts: facts(COINS[0]!, 'x:0'), href: '/' }] as R[];
      if (sql.includes('insert into people.alert_claim')) return [1] as R[];
      if (sql.includes('from people.push_subscription')) return [{ endpoint: 'https://push.example/1', p256dh: 'p', auth: 'a' }] as R[];
      if (sql.includes('count(*)')) return [{ n: 0, ago: null }] as R[];
      if (sql.startsWith('insert into people.alert ')) inserted.push([...p]);
      return [] as R[];
    },
  };
  const push = { configured: true, send: async () => 'sent' } as unknown as PushSender;
  let called = 0;
  const out = await deliverQueued({ db, push, pushOn: true, policy: P, now: () => T, onDelivered: () => { called += 1; throw new Error('boom'); } });
  assert.deepEqual(out, [{ queueId: 1, outcome: 'push' }]);
  assert.equal(called, 1);
  assert.equal(inserted.length, 1);
});

/* ── e19 and the post's real reach ── */

const e19: PumpCalloutPolicy = { ...DEFAULT_POLICY.notify.pumpCallout, minGapMinutes: 0, jitterSeconds: { min: 0, max: 0 } };
const ORIGINAL = 'x:2128754941787521466';
const viral = { views: 281_913_921, itemId: ORIGINAL, handle: 'imadvay', postedMs: T - 5 * 1440 * M, readAtMs: T, stale: false, original: true };

test("e19: $TWO's original reach calls it at the push past the run-before screen, logged; the reach is recorded", async () => {
  /* 1.66x the push's cap in the two hours before it: the screen alone would drop it. */
  const closes = new Map([[COINS[0]!, [{ bucket: new Date(T - 60 * M), c: 1.66 }, { bucket: new Date(T - M), c: 1 }]]]);
  const f = fakeDb({ closes });
  const asked: string[] = [];
  const d = deps(f.db, { policy: e19, attention: async (item) => { asked.push(item); return { attention: viral, asked: 2, answered: 2, why: null }; } });
  const s = createSender(d);
  s.onDelivered('coin_launched', 's0', { ...facts(COINS[0]!, 'x:2130635853492084908'), mcUsd: 51_747, makerPost: true, symbol: 'TWO', author: '@imadvay', excerpt: 'made a token for my website twostrangers' });
  await s.tick();
  assert.deepEqual(asked, ['x:2130635853492084908']);
  const row = f.rows.get(COINS[0]!);
  assert.equal(row?.status, 'dry_run');
  assert.equal(row?.trigger, 'social');
  const ex = d.logs.find((l) => l.msg.includes('viral exemption'));
  assert.ok(ex !== undefined);
  assert.deepEqual([ex.f['views'], ex.f['capUsd'], ex.f['from'], ex.f['original']], [281_913_921, 51_747, ORIGINAL, true]);
  /* The claim carries the reach it was judged on: the count, its post, fresh, when read. */
  assert.deepEqual(f.claims[0]!.slice(8, 11), [281_913_921, ORIGINAL, false]);
  assert.match(row?.text ?? '', /281\.9M views on the original/);
});

test('e19: a coin or post pushed before is never called; the reason is written', async () => {
  const f = fakeDb({ seen: { coin: true, post: false, model: false } });
  const s = createSender(deps(f.db, { policy: e19, attention: async () => ({ attention: viral, asked: 1, answered: 1, why: null }) }));
  s.onDelivered('coin_launched', 's0', { ...facts(COINS[0]!, 'x:1'), mcUsd: 51_747 });
  await s.tick();
  assert.equal(f.rows.get(COINS[0]!)?.status, 'skipped');
  assert.match(f.rows.get(COINS[0]!)?.reason ?? '', /not fresh/);
});

test('e19: no reach for the post is no social call; an early pick is watched and called on the staircase', async () => {
  const closes = new Map([[COINS[0]!, [{ bucket: new Date(T - M), c: 1 }]]]);
  const f = fakeDb({ closes });
  const d = deps(f.db, { policy: e19, attention: async () => ({ attention: null, asked: 1, answered: 0, why: 'lookup: no answer in 3000 ms' }) });
  const s = createSender(d);
  s.onDelivered('coin_launched', 's0', { ...facts(COINS[0]!, 'x:0'), early: true });
  await s.tick();
  assert.equal(f.rows.get(COINS[0]!), undefined, 'watched, not claimed');
  closes.set(COINS[0]!, [{ bucket: new Date(T - M), c: 1 }, { bucket: new Date(T + 10 * M), c: 1.3 }, { bucket: new Date(T + 21 * M), c: 1.6 }]);
  await d.sleep(22 * M);
  await s.tick();
  assert.equal(f.rows.get(COINS[0]!)?.status, 'dry_run');
  assert.equal(f.rows.get(COINS[0]!)?.trigger, 'stair');
});

test('e19: a hot maker coin is called at the push with only the short wait', async () => {
  const f = fakeDb();
  const waits: number[] = [];
  const d = deps(f.db, { policy: { ...e19, atPushJitterSeconds: { min: 0, max: 3 } }, random: () => 0.999, attention: async () => ({ attention: null, asked: 1, answered: 0, why: 'no X key' }) });
  const s = createSender({ ...d, sleep: async (ms) => { waits.push(ms); await d.sleep(ms); } });
  s.onDelivered('coin_launched', 's0', { ...facts(COINS[0]!, 'x:0'), mcUsd: 51_747, makerPost: true, volume1hUsd: 120_000 });
  await s.tick();
  assert.equal(f.rows.get(COINS[0]!)?.trigger, 'maker');
  assert.equal(f.rows.get(COINS[0]!)?.status, 'dry_run');
  assert.ok(waits.every((w) => w <= 3_000), String(waits));
});

test('a PvP switch reaches the shadow rule only, never the real callout', async () => {
  const f = fakeDb();
  const taken: string[] = [];
  const shadow = { take: (x: { lane: string }) => { taken.push(x.lane); }, step: async () => undefined, watching: () => taken.length };
  const s = createSender(deps(f.db, { policy: e19, shadow }));
  s.onDelivered('coin_launched', 's0', { ...facts(COINS[0]!, 'x:0'), pvpSwitch: true });
  s.onDelivered('coin_launched', 's1', { ...facts(COINS[1]!, 'x:1'), early: true });
  await s.tick();
  assert.deepEqual(taken, ['pvp_switch', 'early_pick']);
  assert.equal(f.rows.get(COINS[0]!), undefined);
});
