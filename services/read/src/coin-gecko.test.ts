/**
 * CoinGecko's coin page read (coin-gecko.ts): Token Info, Top Holders, Top Traders and the creator's
 * Wallet PnL decoded into facts, a coin CoinGecko has not indexed yet read as `not_indexed` (never a
 * zero), the per-minute and per-day budgets, and answers kept per coin. Against a fake fetch; no network.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createCoinGecko, decodeInfo, decodeTraders, decodeWallet, CREDIT, ourCreator } from './coin-gecko.ts';
import { SILENT } from './log.ts';

const MINT = 'NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump';
const CREATOR = '6u9jyRaT1UEWeZR7CLe9CZ5NgX96n1Txmu9Thb9nHmy5';
const T0 = 1_800_000_000_000;

const INFO = { data: { attributes: { gt_score: 91.688, gt_score_details: { pool: 77.143, transaction: 100, creation: 100, info: 100, holders: 100 }, mint_authority: 'no', freeze_authority: 'no', holders: { count: 31567, distribution_percentage: { top_10: '19.0678' } }, is_honeypot: 'unknown', gt_verified: true } } };
const YOUNG = { data: { attributes: { gt_score: null, mint_authority: null, freeze_authority: null, holders: { count: null, distribution_percentage: null }, is_honeypot: 'unknown' } } };
const HOLDERS = { data: { attributes: { holders: [
  { rank: 1, address: 'A6KHMiFzn9AM7VKBtVP4fZNY9bCo2jP63R9dphaW1vrq', label: 'LP', percentage: '8.427' },
  { rank: 2, address: 'HNPsPeDXAPN5keviUiJjzpGfATPNZb5PKpxtg1ex6kLp', label: 'LP', percentage: '1.4934' },
  { rank: 3, address: 'G46RzHEfW97Q5MjAy2117Y1d67wuBKqeknQkcSBNoARd', label: null, percentage: '1.4505' },
  { rank: 12, address: 'G46RzHEfW97Q5MjAy2117Y1d67wuBKqeknQkcSBNoARx', label: 'LP', percentage: '0.5' },
] } } };
const trader = (address: string, bought: string | null, balance: string | null, pnl = '1000') => ({ address, realized_pnl_usd: pnl, unrealized_pnl_usd: null, total_buy_token_amount: bought, token_balance: balance, total_buy_usd: '10', total_sell_usd: '1010' });
const TRADERS = { data: { attributes: { traders: [
  { ...trader('6u9jyRaT1UEWeZR7CLe9CZ5NgX96n1Txmu9Thb9nHmy5', '9170898', null, '553562.99'), total_sell_token_amount: '21701989' },
  trader('7JCe3GHwkEr3feHgtLXnmuJ1yB3A7coSeyynxTBgdG8k', '413782914', '200729670'),
  trader('8JGnmeXSmw2Lu3ZBv3DprUGGM4cxJcpPkEvtDyUkfd94', '1000000', '13542'),
  trader('CxLqd8kfJyCSh8i9WFqiEsVDQn6UiZq3xXtgYWeaLwU1', '0', '0'),
  trader('not an address', '1', '1'),
] } } };
const WALLET = { data: { attributes: { total_realized_pnl_usd: '553841.77', total_unrealized_pnl_usd: '-162496.66', total_tokens: 9, networks: [{ network: 'solana', realized_pnl_usd: '553841.77', unrealized_pnl_usd: '-162496.66', tokens: 9 }] } } };

test('Token Info: facts as CoinGecko gives them, pools taken out of the top ten', () => {
  const c = decodeInfo(INFO, HOLDERS, T0);
  assert.equal(c.kind, 'read');
  if (c.kind !== 'read') return;
  assert.equal(Math.round(c.gtScore ?? 0), 92);
  assert.equal(c.gtParts?.pool, 77.143);
  assert.equal(c.mintAuthority, 'no');
  assert.equal(c.freezeAuthority, 'no');
  assert.equal(c.holderCount, 31567);
  assert.equal(c.top10Pct, 19.0678);
  /* Only the two LP wallets inside the top ten come off; rank 12's does not. */
  assert.equal(Number(c.top10ExPoolsPct?.toFixed(4)), Number((19.0678 - 8.427 - 1.4934).toFixed(4)));
  assert.equal(c.honeypot, 'unknown');
});

test('Token Info without Top Holders: the top ten stands, the pool-free share is unread', () => {
  const c = decodeInfo(INFO, null, T0);
  assert.equal(c.kind === 'read' ? c.top10ExPoolsPct : 'x', null);
});

test('a coin CoinGecko has not indexed yet is not_indexed, never a score of 0', () => {
  assert.deepEqual(decodeInfo(YOUNG, null, T0), { kind: 'missing', why: 'not_indexed' });
  assert.deepEqual(decodeTraders({ data: { attributes: { traders: [] } } }, T0), { kind: 'missing', why: 'not_indexed' });
});

test('Top Traders: share still held, dust reads as sold out, a wallet that never bought is neither', () => {
  const t = decodeTraders(TRADERS, T0);
  assert.equal(t.kind, 'read');
  if (t.kind !== 'read') return;
  assert.equal(t.list.length, 4);
  /* $Punch's top trader: balance left out, but it sold more than it bought, so sold out follows from its sells. */
  assert.equal(t.list[0]?.left, 'sold_out');
  assert.equal(t.list[0]?.heldShare, null);
  assert.equal(t.list[3]?.left, 'by_transfer');
  assert.ok(Math.abs((t.list[1]?.heldShare ?? 0) - 0.4851) < 0.001);
  assert.equal(t.list[3]?.heldShare, null);
  assert.equal(t.stillHold, 1);
  assert.equal(t.soldOut, 2);
  assert.equal(t.list[0]?.url, `https://solscan.io/account/${t.list[0]?.address}`);
});

test('Wallet PnL: the Solana figures', () => {
  const w = decodeWallet(WALLET, CREATOR, T0);
  assert.equal(w.kind === 'read' ? w.coins : null, 9);
  assert.equal(w.kind === 'read' ? w.realizedUsd : null, 553841.77);
});

function harness(over: Partial<Parameters<typeof createCoinGecko>[0]> = {}) {
  let now = T0;
  const asked: string[] = [];
  const headers: string[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    asked.push(url.replace('https://pro-api.coingecko.com/api/v3/onchain', '').split('?')[0] ?? '');
    headers.push(String(new Headers(init?.headers).get('x-cg-pro-api-key')));
    const body = url.includes('/info') ? INFO : url.includes('/top_holders') ? HOLDERS : url.includes('/top_traders') ? TRADERS : WALLET;
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof globalThis.fetch;
  const read = createCoinGecko({ apiKey: 'CG-test', fetch, now: () => now, log: SILENT, creatorOf: async () => CREATOR, keepMs: 300_000, creatorKeepMs: 3_600_000, youngKeepMs: 60_000, perMinute: 20, perDay: 1_000, ...over });
  return { read, asked, headers, later: (ms: number) => { now += ms; } };
}

test('one read asks four things with the paid header, credits CoinGecko, and is kept', async () => {
  const h = harness();
  const r = await h.read(MINT);
  assert.equal(r.credit, CREDIT);
  assert.equal(r.check.kind, 'read');
  assert.equal(r.traders.kind, 'read');
  assert.equal(r.creator.kind, 'read');
  assert.equal(h.asked.length, 4);
  assert.ok(h.headers.every((v) => v === 'CG-test'));
  await h.read(MINT);
  assert.equal(h.asked.length, 4, 'kept: no second ask inside keepMs');
  h.later(300_001);
  await h.read(MINT);
  assert.equal(h.asked.length, 7, 'check and traders again; creator kept an hour');
});

test('the minute budget: past it a coin never read says busy, and nothing more is asked', async () => {
  const h = harness({ perMinute: 3 });
  await h.read(MINT);
  const r = await h.read('7JCe3GHwkEr3feHgtLXnmuJ1yB3A7coSeyynxTBgdG8kpump');
  assert.equal(r.check.kind, 'missing');
  assert.equal(r.check.kind === 'missing' ? r.check.why : '', 'busy');
  assert.equal(h.asked.length, 3);
});

test('no key: every part not_configured, nothing asked', async () => {
  const h = harness({ apiKey: null });
  const r = await h.read(MINT);
  assert.deepEqual(r.check, { kind: 'missing', why: 'not_configured' });
  assert.equal(h.asked.length, 0);
});

test('a creator we never recorded: not_recorded, no wallet read', async () => {
  const h = harness({ creatorOf: async () => null });
  const r = await h.read(MINT);
  assert.deepEqual(r.creator, { kind: 'missing', why: 'not_recorded' });
  assert.equal(h.asked.filter((p) => p.startsWith('/wallets')).length, 0);
});

test("a creator we never recorded: CoinGecko's own developer wallet is read instead", async () => {
  const DEV = 'A8Z1ejQGk45EJibBPJviWnM3UvwKSuYun53nSCkWKM52';
  const info = { data: { attributes: { ...INFO.data.attributes, developer_address: DEV, developer_holding_percentage: '0.0', launchpad_details: { graduation_percentage: 100, completed: true } } } };
  const asked: string[] = [];
  const fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    asked.push(url);
    const body = url.includes('/info') ? info : url.includes('/top_holders') ? HOLDERS : url.includes('/top_traders') ? TRADERS : WALLET;
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof globalThis.fetch;
  const read = createCoinGecko({ apiKey: 'CG-test', fetch, now: () => T0, log: SILENT, creatorOf: async () => null, keepMs: 300_000, creatorKeepMs: 3_600_000, youngKeepMs: 60_000, perMinute: 20, perDay: 1_000 });
  const r = await read(MINT);
  assert.equal(r.check.kind === 'read' && r.check.developerHoldingPct, 0);
  assert.equal(r.check.kind === 'read' && r.check.launchpadCoin, true);
  assert.equal(r.creator.kind, 'read');
  assert.equal(r.creator.kind === 'read' ? r.creator.address : '', DEV);
  assert.equal(asked.filter((u) => u.includes(`/wallets/${DEV}/pnl`)).length, 1);
});

test('our creator: asset first, else the launch record, never both; a failed read is null', async () => {
  const A = 'A8Z1ejQGk45EJibBPJviWnM3UvwKSuYun53nSCkWKM52';
  const D = 'FyyNdnBVm3J1Dms9sw2t5GoqjbcrC16ys5vu9MgzpYdA';
  const q = (asset: unknown, dev: unknown, fail = false) => {
    const sqls: string[] = [];
    const query = async (sql: string) => {
      sqls.push(sql);
      if (fail) throw new Error('db down');
      return sql.includes('public.asset') ? [{ creator: asset }] : [{ dev }];
    };
    return { query, sqls };
  };
  const both = q(A, D);
  assert.equal(await ourCreator(both.query, MINT), A);
  assert.equal(both.sqls.length, 1, 'the launch record is not read when the asset has a creator');
  assert.equal(await ourCreator(q(null, D).query, MINT), D);
  assert.equal(await ourCreator(q('', null).query, MINT), null);
  assert.equal(await ourCreator(q(A, D, true).query, MINT), null);
});

test("ours and CoinGecko's creator disagree: only ours is read", async () => {
  const OURS = 'FyyNdnBVm3J1Dms9sw2t5GoqjbcrC16ys5vu9MgzpYdA';
  const info = { data: { attributes: { ...INFO.data.attributes, developer_address: 'A8Z1ejQGk45EJibBPJviWnM3UvwKSuYun53nSCkWKM52' } } };
  const asked: string[] = [];
  const fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    asked.push(url);
    const body = url.includes('/info') ? info : url.includes('/top_holders') ? HOLDERS : url.includes('/top_traders') ? TRADERS : WALLET;
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof globalThis.fetch;
  const read = createCoinGecko({ apiKey: 'CG-test', fetch, now: () => T0, log: SILENT, creatorOf: async () => OURS, keepMs: 300_000, creatorKeepMs: 3_600_000, youngKeepMs: 60_000, perMinute: 20, perDay: 1_000 });
  const r = await read(MINT);
  assert.equal(r.creator.kind === 'read' ? r.creator.address : null, OURS);
  assert.deepEqual(asked.filter((u) => u.includes('/wallets/')).map((u) => u.includes(OURS)), [true]);
});

test('★ the day budget survives a restart: a day already spent (day-spend.ts) asks CoinGecko nothing', async () => {
  let added = 0;
  const h = harness({ perDay: 1_000, day: { used: () => 999 + added, add: (n: number) => void (added += n) } });
  const r = await h.read(MINT);
  assert.equal(r.check.kind === 'missing' ? r.check.why : '', 'busy');
  assert.equal(r.traders.kind, 'read', 'one call left: the traders read takes it');
  assert.equal(added, 1);
  const unread = harness({ day: { used: () => Infinity, add: () => undefined } });
  const u = await unread.read(MINT);
  assert.equal(u.check.kind === 'missing' ? u.check.why : '', 'busy', 'the day not read yet: nothing spent');
});

test('no dust rule: a wallet that bought none is by transfer, one that bought a few tokens is read on its share', () => {
  const t = (bought: string) => ({ ...trader('2orGoSWqeMmBGTvHzTRGqbx6Y3ZwYJsV4FfbmBQNbFQr', bought, '0'), total_sell_token_amount: '5000000' });
  const r = decodeTraders({ data: { attributes: { traders: [t('0'), t('700')] } } }, T0);
  assert.equal(r.kind, 'read');
  if (r.kind !== 'read') return;
  assert.deepEqual(r.list.map((w) => w.left), ['by_transfer', 'sold_out']);
  assert.equal(r.soldOut, 1);
  assert.equal(r.stillHold, 0);
});

test('a figure CoinGecko left out is unknown and counted in neither total', () => {
  const noBuys = { ...trader('3YNcXxvFqb5cYgVZ8C4Mmko3vwGc6vSLWCXQ4spGyQ2m', null, '0'), total_sell_token_amount: '5000000' };
  const noBalance = { ...trader('CN1QcPXm2hWRwCJgFwY6F1oQhQpEcjNZb7m2zvZkGNw7', '1000', null), total_sell_token_amount: '500' };
  const r = decodeTraders({ data: { attributes: { traders: [noBuys, noBalance] } } }, T0);
  assert.equal(r.kind, 'read');
  if (r.kind !== 'read') return;
  assert.deepEqual(r.list.map((t) => t.left), ['unknown', 'unknown']);
  assert.equal(r.stillHold, 0);
  assert.equal(r.soldOut, 0);
});

test('launchpad coin from our launch record, transfer rules from the chain; neither from the address', async () => {
  const info = (launchpad: boolean) => ({ data: { attributes: { ...INFO.data.attributes, ...(launchpad ? { launchpad_details: { completed: true } } : {}) } } });
  const run = async (launchpad: boolean, recorded: boolean | undefined, rules: 'none' | 'some' | null | undefined) => {
    const fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      const body = url.includes('/info') ? info(launchpad) : url.includes('/top_holders') ? HOLDERS : url.includes('/top_traders') ? TRADERS : WALLET;
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof globalThis.fetch;
    const read = createCoinGecko({
      apiKey: 'CG-test', fetch, now: () => T0, log: SILENT, creatorOf: async () => null, keepMs: 300_000, creatorKeepMs: 3_600_000, youngKeepMs: 60_000, perMinute: 20, perDay: 1_000,
      ...(recorded === undefined ? {} : { launchRecorded: async () => recorded }),
      ...(rules === undefined ? {} : { transferRules: async () => rules }),
    });
    const c = (await read(MINT)).check;
    return c.kind === 'read' ? { launchpadCoin: c.launchpadCoin, transferRules: c.transferRules } : null;
  };
  /* MINT ends in the launchpad's suffix, yet with no launchpad details and no launch record it is not a launchpad coin. */
  assert.deepEqual(await run(false, undefined, undefined), { launchpadCoin: false, transferRules: null });
  assert.deepEqual(await run(false, false, 'none'), { launchpadCoin: false, transferRules: 'none' });
  assert.deepEqual(await run(false, true, 'none'), { launchpadCoin: true, transferRules: 'none' });
  assert.deepEqual(await run(true, false, 'some'), { launchpadCoin: true, transferRules: 'some' });
});
