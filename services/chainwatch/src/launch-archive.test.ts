/**
 * The launch archive's follow book (launch-archive.ts): what a launch's files say, when each file is
 * due, horizon snapshots, the crash and selling facts, quiet coins dropped after 24 hours, and a
 * restart turning into `complete: false`. No bucket, no network: the book on its own.
 */

import test from 'node:test';
import { gunzipSync, gzipSync } from 'node:zlib';
import assert from 'node:assert/strict';

import { decodeLaunches, decodeOutcomes } from '@insidor/storage-supabase/launch-archive.ts';

import { createLaunchArchive, keepStoredFiles, LaunchBook, statePartPath, type ArchivePort } from './launch-archive.ts';

const H = 3_600_000;
const M = 60_000;
const T0 = Date.UTC(2026, 10, 8, 14, 10);
const COIN = 'Coin1111111111111111111111111111111111111pump';

type Side = 'buy' | 'sell';
const tr = (book: LaunchBook, side: Side, maker: string, atMs: number, capUsd: number | null, tokens = 1_000_000, sol: number | null = 0.5, pool = 'pump') =>
  book.trade({ coin: COIN, side, maker, sol, usd: sol === null ? null : sol * 150, capUsd, tokens, pool, atMs });

function launched(): LaunchBook {
  const b = new LaunchBook();
  b.meta(COIN, { name: 'Corgi', symbol: 'CORGI', creator: 'dev', metadataUri: 'https://ipfs.io/x' }, T0);
  b.launched(COIN, T0, 'dev');
  tr(b, 'buy', 'dev', T0, 5_000, 50_000_000, 2);
  tr(b, 'buy', 'b1', T0 + 200, 6_000, 30_000_000, 1);
  tr(b, 'buy', 'b2', T0 + 300, 7_000, 30_000_000, 1);
  tr(b, 'buy', 'late', T0 + 30_000, 9_000);
  return b;
}

test('the launch file carries creator, name, first-minute buys, first-second buyers and the dev buy', () => {
  const b = launched();
  assert.equal(b.due(T0 + 30 * M).length, 0);
  const files = b.due(Date.UTC(2026, 10, 8, 15, 4) + 30_000);
  const f = files.find((x) => x.path === 'launches/2026-11-08/14.jsonl.gz');
  assert.ok(f, files.map((x) => x.path).join(','));
  const [r] = decodeLaunches(f.body);
  assert.equal(r?.creator, 'dev');
  assert.equal(r?.symbol, 'CORGI');
  assert.deepEqual(r?.firstBuyers, ['b1', 'b2']);
  assert.equal(r?.minuteBuys?.length, 4);
  /* Each buy's tokens too (2026-11-24): the Info tab's bundle, snipers and first buyers need no replay. */
  assert.deepEqual(r?.minuteBuys?.slice(0, 3).map((x) => x.tok), [50_000_000, 30_000_000, 30_000_000]);
  assert.equal(r?.devBuySol, 2);
  f.done();
  assert.equal(b.due(Date.UTC(2026, 10, 8, 15, 10)).filter((x) => x.path.startsWith('launches/')).length, 0);
});

test('a horizon reports what the coin had done by then, not what came after', () => {
  const b = launched();
  tr(b, 'buy', 'x', T0 + 30 * M, 60_000);
  tr(b, 'sell', 'x', T0 + 2 * H, 9_000);
  tr(b, 'buy', 'y', T0 + 3 * H, 200_000);
  const one = b.outcomeRecord(b.coins.get(COIN)!, '1h');
  assert.equal(one.peakCapUsd, 60_000);
  assert.equal(one.crashAt, null);
  const day = b.outcomeRecord(b.coins.get(COIN)!, '24h');
  assert.equal(day.peakCapUsd, 200_000);
  assert.equal(day.crashAt, T0 + 2 * H);
});

test('dev and launch-block wallets selling are timed and sized; a trade in another pool is a graduation', () => {
  const b = launched();
  tr(b, 'sell', 'dev', T0 + 5 * M, 4_000, 25_000_000);
  tr(b, 'sell', 'b1', T0 + 6 * M, 3_000, 30_000_000);
  const g = tr(b, 'buy', 'z', T0 + 40 * M, 80_000, 1_000, 1, 'pump-amm');
  assert.equal(g?.address, COIN);
  const o = b.outcomeRecord(b.coins.get(COIN)!, '1h');
  assert.equal(o.devFirstSellAt, T0 + 5 * M);
  assert.equal(o.devSoldShare, 0.5);
  assert.equal(o.bundleFirstSellAt, T0 + 6 * M);
  assert.equal(o.bundleSoldShare, 0.5);
  assert.equal(o.graduatedAt, T0 + 40 * M);
});

test('a quiet small coin is dropped after its 24-hour file; a live one is followed to 7 days', () => {
  const b = launched();
  tr(b, 'sell', 'late', T0 + M, 3_000);
  const at24 = Date.UTC(2026, 10, 9, 15, 4);
  for (const f of b.due(at24)) f.done();
  assert.equal(b.coins.has(COIN), false);

  const live = launched();
  tr(live, 'buy', 'w', T0 + 23 * H, 90_000);
  for (const f of live.due(at24)) f.done();
  assert.equal(live.coins.has(COIN), true);
  const week = live.due(Date.UTC(2026, 10, 15, 15, 4));
  assert.ok(week.some((f) => f.path === 'outcomes/7d/2026-11-08/14.jsonl.gz'));
});

test('a restart is a gap: outcomes over it are not complete, and the book comes back from its save', () => {
  const b = launched();
  const saved = b.save(T0 + 20 * M);
  const back = new LaunchBook();
  assert.deepEqual(back.restore(saved, T0 + 50 * M), { slot: '', count: 0 });
  assert.equal(back.coins.size, 1);
  const files = back.due(Date.UTC(2026, 10, 8, 16, 4));
  const one = files.find((f) => f.path.startsWith('outcomes/1h/'));
  assert.equal(decodeOutcomes(one!.body)[0]?.complete, false);
});

test('a name that arrives after the launch (the listing, minutes later) still reaches the launch file; the first one seen wins', () => {
  const b = new LaunchBook();
  b.launched(COIN, T0, 'dev');
  b.meta(COIN, { name: 'Corgi', symbol: 'CORGI', creator: null, metadataUri: 'https://x/m.json' }, T0 + 4 * M);
  b.meta(COIN, { name: 'Other', symbol: 'OTHER', creator: 'someone', metadataUri: null }, T0 + 5 * M);
  const r = b.launchRecord(b.coins.get(COIN)!);
  assert.equal(r.name, 'Corgi');
  assert.equal(r.symbol, 'CORGI');
  assert.equal(r.creator, 'dev');
  assert.equal(r.metadataUri, 'https://x/m.json');
});

test('top-10 holder share comes from each wallet’s own trades; a sale lowers it', () => {
  const b = launched();
  const o1 = b.outcomeRecord(b.coins.get(COIN)!, '1h');
  assert.equal(o1.holders, 4);
  assert.equal(o1.top10Share, (50 + 30 + 30 + 1) / 1_000);
  tr(b, 'sell', 'b1', T0 + 2 * M, 6_000, 30_000_000);
  const o2 = b.outcomeRecord(b.coins.get(COIN)!, '1h');
  assert.equal(o2.holders, 3);
});

test('take-off marks: the first time a coin reached each cap and each multiple of its opening, kept per horizon', () => {
  const b = launched();
  tr(b, 'buy', 'x', T0 + 20 * M, 16_000);
  tr(b, 'buy', 'y', T0 + 3 * H, 120_000);
  const c = b.coins.get(COIN)!;
  const one = b.outcomeRecord(c, '1h');
  assert.equal(one.reachedAt['15k'], T0 + 20 * M);
  assert.equal(one.reachedAt['2x'], T0 + 20 * M);
  assert.equal(one.reachedAt['100k'], undefined);
  assert.equal(b.outcomeRecord(c, '24h').reachedAt['100k'], T0 + 3 * H);
  assert.equal(b.outcomeRecord(c, '24h').reachedAt['10x'], T0 + 3 * H);
});

test('★ holders are counted as they come, never by listing them per trade: the cap at 5,000 holds, also on a state saved before the count', () => {
  const b = launched();
  const c = b.coins.get(COIN)!;
  for (let i = 0; c.heldN! < 5_000; i += 1) tr(b, 'buy', `h${i}`, T0 + 40_000, 9_000, 10);
  assert.equal(Object.keys(c.held).length, 5_000);
  assert.equal(c.heldCapped, false);
  tr(b, 'buy', 'one-too-many', T0 + 41_000, 9_000, 10);
  assert.equal(c.heldCapped, true);
  assert.equal(c.held['one-too-many'], undefined);
  tr(b, 'sell', 'h0', T0 + 42_000, 9_000, 10);
  assert.equal(c.held['h0'], 0, 'a wallet already held still moves');

  /* A state saved before `heldN` existed: counted once, on its next trade. */
  const saved = JSON.parse(JSON.stringify(c)) as typeof c;
  delete saved.heldN;
  saved.heldCapped = false;
  const r = new LaunchBook();
  r.coins.set(COIN, saved);
  tr(r, 'buy', 'another', T0 + 43_000, 9_000, 10);
  assert.equal(saved.heldN, 5_000);
  assert.equal(saved.heldCapped, true);
});

test('a save in the old one-file layout (the one left on 8 Dec) still comes back whole, with no parts to read', () => {
  const b = launched();
  const bytes = b.save(T0 + 20 * M);
  const back = new LaunchBook();
  assert.notEqual(back.restore(bytes, T0 + 50 * M), null);
  assert.deepEqual(back.coins.get(COIN)?.held, b.coins.get(COIN)?.held);
});

/* ★ GET /holders (2026-12-05): the bundle screen's list from the book, so a chain out of credit holds no pick back. */
test('★ holders: trades and token transfers from birth, the pool counted as an account, whole tokens largest first', () => {
  const b = new LaunchBook();
  b.launched(COIN, T0, 'dev');
  b.trade({ coin: COIN, side: 'buy', maker: 'dev', sol: 1, usd: 150, capUsd: 5_000, tokens: 35_000_000.4, pool: 'pump', atMs: T0 });
  b.poolState(COIN, { pool: 'pump', poolTokens: 758_099_999.6, supply: 1_000_000_000, curve: { virtualTokens: 1_038_000_000, virtualSol: 31, realTokens: 758_100_000, realSol: 1 } });
  /* A bundler's equal split is a transfer, not a trade: five wallets of exactly 7,000,000. Float sums round to the unit.
     The curve's account holds the supply no wallet holds: 1B less 35M, not the 758.1M still for sale. */
  for (const w of ['s1', 's2', 's3', 's4', 's5']) b.transfer({ mint: COIN, from: 'dev', to: w, amount: 7_000_000.0000001 });
  /* A transfer of another coin is not this coin's. */
  b.transfer({ mint: 'Other111111111111111111111111111111111111pump', from: 'dev', to: 'x', amount: 1 });
  const h = b.holders(COIN);
  assert.ok(h !== null);
  assert.equal(h.complete, true);
  assert.deepEqual(h.amounts, ['964999999', '7000000', '7000000', '7000000', '7000000', '7000000']);
  assert.deepEqual(h.curve, { virtualTokens: 1_038_000_000, virtualSol: 31, realTokens: 758_100_000, realSol: 1 });
  assert.equal(b.holders('Nope111111111111111111111111111111111111pump'), null);
});

test('★ holders: a coin not followed whole says so — born before transfers were followed, or with a restart in its life — and a graduated coin has no curve', () => {
  const b = new LaunchBook();
  b.launched(COIN, T0, 'dev');
  tr(b, 'buy', 'dev', T0, 5_000);
  assert.equal(b.holders(COIN)?.complete, true);
  /* A save from before this book followed transfers: its coins carry no `tf`. */
  const old = new LaunchBook();
  const saved = JSON.parse(gunzipSync(b.save(T0 + M)).toString('utf8')) as { coins: { tf?: true }[] };
  for (const c of saved.coins) delete c.tf;
  assert.notEqual(old.restore(gzipSync(Buffer.from(JSON.stringify(saved))), T0 + 2 * M), null);
  assert.equal(old.holders(COIN)?.complete, false);
  /* The same save with `tf`: the restart's gap still leaves it incomplete; a coin born after the gap is whole. */
  const back = new LaunchBook();
  assert.notEqual(back.restore(b.save(T0 + M), T0 + 2 * M), null);
  assert.equal(back.holders(COIN)?.complete, false);
  const LATER = 'Late111111111111111111111111111111111111pump';
  back.launched(LATER, T0 + 3 * M, 'dev2');
  assert.equal(back.holders(LATER)?.complete, true);
  /* Graduated: the curve's reserves are no longer its price, and the pool's own balance is what it holds. */
  b.trade({ coin: COIN, side: 'buy', maker: 'b9', sol: 1, usd: 150, capUsd: 60_000, tokens: 1, pool: 'pump-amm', atMs: T0 + 5 * M });
  b.poolState(COIN, { pool: 'pump-amm', poolTokens: 200_000_000, supply: 1_000_000_000, curve: null });
  assert.equal(b.holders(COIN)?.curve, null);
  assert.equal(b.holders(COIN)?.amounts[0], '200000000');
});

test('the opening buy is the launch frame\'s own creator legs, in SOL; another quote or no buy is not recorded', () => {
  const b = new LaunchBook();
  b.launched(COIN, T0, 'dev');
  b.opened(COIN, [{ side: 'buy', trader: 'dev', tokens: 35_000_000, quoteAmount: 1, quoteMint: 'So11111111111111111111111111111111111111112', capQuote: 31.5 }]);
  assert.deepEqual(b.opening(COIN), { creatorBuyTokens: 35_000_000, creatorBuySol: 1, launchMcapSol: 31.5 });
  const C2 = 'Two1111111111111111111111111111111111111pump';
  b.launched(C2, T0, 'dev');
  b.opened(C2, [{ side: 'buy', trader: 'dev', tokens: 1, quoteAmount: 1, quoteMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' }]);
  assert.equal(b.opening(C2), null);
  assert.equal(b.opening('Nope111111111111111111111111111111111111pump'), null);
});

test('★ holders: a launch nobody bought yet still lists its curve, so a curve made to open high is asked about', () => {
  const b = new LaunchBook();
  b.launched(COIN, T0, null);
  b.poolState(COIN, { pool: 'pump', poolTokens: 793_100_000, supply: 1_000_000_000, curve: { virtualTokens: 1_073_000_000, virtualSol: 800, realTokens: 793_100_000, realSol: 0 } });
  const h = b.holders(COIN);
  assert.deepEqual(h?.amounts, ['1000000000']);
  assert.equal(h?.curve?.virtualSol, 800);
  /* A frame of a crumb pool before graduation is not the coin's pool. */
  b.poolState(COIN, { pool: 'raydium', poolTokens: 5, supply: 1_000_000_000, curve: null });
  assert.deepEqual(b.holders(COIN)?.amounts, ['1000000000']);
});

/** A bucket in memory: what was put, what was listed. */
function memoryBucket(): ArchivePort & { readonly files: Map<string, Uint8Array>; puts: string[] } {
  const files = new Map<string, Uint8Array>();
  const b = {
    files, puts: [] as string[],
    put: async (p: string, body: Uint8Array) => { files.set(p, body); b.puts.push(p); },
    get: async (p: string) => files.get(p) ?? null,
    list: async (prefix: string) => [...files.keys()].filter((k) => k.startsWith(prefix)),
  };
  return b;
}

test('★ the follow state saves in parts of a bounded size and comes back whole (8 Dec: one string outgrew V8 and nothing saved for 38 hours)', () => {
  const b = launched();
  for (let i = 0; i < 50; i += 1) b.launched(`Coin${String(i).padStart(40, 'x')}pump`, T0 + i, `dev${i}`);
  const parts = [...b.partJsons(2_000)];
  assert.ok(parts.length > 3);
  for (const p of parts.slice(0, -1)) assert.ok(p.length <= 2_000 + 1_000, `part of ${p.length} chars`);
  const back = new LaunchBook();
  const head = back.restore(gzipSync(Buffer.from(b.headJson(T0 + 20 * M, { slot: 'a', count: parts.length }))), T0 + 50 * M);
  assert.deepEqual(head, { slot: 'a', count: parts.length });
  for (const p of parts) back.restoreCoins(gzipSync(Buffer.from(p)));
  assert.equal(back.coins.size, b.coins.size);
  assert.deepEqual(back.coins.get(COIN), b.coins.get(COIN));
  assert.deepEqual(back.gaps, [{ from: T0 + 20 * M, to: T0 + 50 * M }]);
});

test('★ a restored book never writes over a file already stored: the stale copy would replace a true hour with a frozen one', async () => {
  const b = launched();
  const back = new LaunchBook();
  back.restore(b.save(T0 + 20 * M), T0 + 26 * H);
  const bucket = memoryBucket();
  /* The last process wrote the launch and 1-hour files after its save; the 24-hour one was still to come. */
  bucket.files.set('launches/2026-11-08/14.jsonl.gz', new Uint8Array([1]));
  bucket.files.set('outcomes/1h/2026-11-08/14.jsonl.gz', new Uint8Array([1]));
  const kept = await keepStoredFiles(bucket, back, T0 + 26 * H);
  assert.equal(kept, 2);
  const still = back.due(T0 + 26 * H).map((f) => f.path);
  assert.deepEqual(still, ['outcomes/24h/2026-11-08/14.jsonl.gz']);
});

test('★ the archive saves every hour in two slots, and a boot reads the last save whole', async () => {
  const bucket = memoryBucket();
  let now = T0;
  const ac = new AbortController();
  let passes = 0;
  const notes: string[] = [];
  const a = createLaunchArchive({
    archive: bucket, solUsd: () => 200, now: () => now, note: (_l, msg) => notes.push(msg),
    sleep: async () => { passes += 1; now += M; if (passes >= 125) ac.abort(); },
  });
  a.onTrades(COIN, [{ coin: COIN, signature: 'sig', poolAddress: null, side: 'buy', trader: 'dev', tokens: 1_000, quoteAmount: 1, quoteMint: 'So11111111111111111111111111111111111111112', priceQuote: 0.00000003, atMs: T0, pool: 'pump' }], true, T0);
  await a.run(ac.signal);
  const heads = bucket.puts.filter((p) => p === 'state/chainwatch-tracker.json.gz').length;
  assert.equal(heads, 3, 'at 1 and 2 hours, and on the way out');
  assert.ok(bucket.files.has(statePartPath('a', 0)) && bucket.files.has(statePartPath('b', 0)));
  const back = new LaunchBook();
  const head = back.restore(bucket.files.get('state/chainwatch-tracker.json.gz')!, now);
  for (let i = 0; i < head!.count; i += 1) back.restoreCoins(bucket.files.get(statePartPath(head!.slot, i))!);
  assert.equal(back.coins.has(COIN), true);
});
