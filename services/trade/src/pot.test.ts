/**
 * The pot's trade route: only the alert service's secret opens it; the trading switch, the allowlist
 * and the pot's hard cap hold here whatever the caller sent; a failed simulation is never signed; a
 * transaction signed for any other wallet is never sent; a buy reports what landed.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_POLICY } from '@insidor/contracts';

import { potRoute, secretOk, type PotDeps } from './pot.ts';
import type { TradeDeps } from './routes.ts';

const POT = 'Pot1111111111111111111111111111111111111111';
const COIN = 'szicVgykSZSQHvtuxxjQ9FsSorr2YPwcVVxYj5dMNAP';
const SECRET = 's'.repeat(32);

function setup(over: { trading?: boolean; simulationOk?: boolean; signedBy?: string; landed?: { ok: boolean } | null; signer?: boolean } = {}) {
  const calls: string[] = [];
  const deps = {
    cfg: { trading: over.trading ?? true, allowlist: 'everyone', rpcUrl: 'https://rpc.example' },
    policy: DEFAULT_POLICY.trade,
    curve: {
      state: async () => 'open',
      quote: async (r: { mint: string; side: 'buy' | 'sell'; amount: bigint; slippageBps: number }) => {
        calls.push(`quote:${r.side}:${r.amount}`);
        return { venue: 'curve', side: r.side, mint: r.mint, inAmount: r.amount.toString(), outAmount: '777', bound: '1', slippageBps: r.slippageBps };
      },
      build: async (_q: unknown, user: string) => {
        calls.push(`build:${user}`);
        return { transactionBase64: 'TX', lastValidBlockHeight: 1 };
      },
    },
    /* Every pot trade goes through the aggregator (pot.ts): the stand-in records what it was asked, as the curve's did. */
    pool: {
      quote: async (r: { inputMint: string; outputMint: string; amount: bigint; slippageBps: number }) => {
        const side = r.outputMint === COIN ? 'buy' : 'sell';
        calls.push(`quote:${side}:${r.amount}`);
        return { venue: 'pool', inputMint: r.inputMint, outputMint: r.outputMint, inAmount: r.amount.toString(), outAmount: '777', bound: '1', slippageBps: r.slippageBps, raw: {} };
      },
      build: async (_q: unknown, user: string, o?: { keepWrapped?: boolean }) => {
        calls.push(`build:${user}${o?.keepWrapped === true ? ':wrapped' : ''}`);
        return { transactionBase64: 'TX', lastValidBlockHeight: 1 };
      },
    },
    chain: {
      simulate: async () => {
        calls.push('simulate');
        return over.simulationOk === false ? { ok: false, message: 'insufficient lamports', logs: [] } : { ok: true };
      },
      send: async () => {
        calls.push('send');
        return 'SIG';
      },
      tokenBalance: async () => ({ amount: '123456', decimals: 6 }),
    },
    transfer: { build: async () => ({ transactionBase64: 'X', lastValidBlockHeight: 1 }) },
    launch: null,
    payerOf: () => over.signedBy ?? POT,
    log: { info: () => undefined, error: () => undefined },
  } as unknown as TradeDeps;
  const pot: PotDeps = {
    secret: SECRET,
    signer: over.signer === false ? null : { sign: async (id) => { calls.push(`sign:${id}`); return 'SIGNED'; } },
    maxBuyLamports: 50_000_000n,
    maxSlippageBps: 1_500,
    sleep: async () => undefined,
    landed: async () => (over.landed === undefined ? { ok: true } : over.landed),
  };
  return { deps, pot, calls };
}

const req = (b: Record<string, unknown> = {}) => JSON.stringify({ walletId: 'wallet-ref-1', wallet: POT, mint: COIN, side: 'buy', amount: '25000000', slippageBps: 1_000, ...b });
const call = (s: ReturnType<typeof setup>, body: string, auth: string | undefined = `Bearer ${SECRET}`) => potRoute('POST', '/pot/trade', body, auth, s.deps, s.pot);

test('★ only the shared secret opens it, compared exactly; a short or missing secret opens nothing', async () => {
  assert.equal(secretOk(`Bearer ${SECRET}`, SECRET), true);
  assert.equal(secretOk(SECRET.slice(1), SECRET), false);
  assert.equal(secretOk(undefined, SECRET), false);
  assert.equal(secretOk('short', 'short'), false, 'a secret under 24 characters is never accepted');
  assert.equal(secretOk(`Bearer ${SECRET}`, null), false);
  const s = setup();
  assert.equal((await call(s, req(), 'Bearer wrong'))!.status, 401);
  assert.deepEqual(s.calls, [], 'nothing read before the secret');
  assert.equal(await potRoute('POST', '/quote', req(), undefined, s.deps, s.pot), null, 'any other path is the ordinary routes\'');
});

test('★ the switch, the hard cap and the slippage bound hold here whatever the caller sent', async () => {
  assert.equal((await call(setup({ trading: false }), req()))!.status, 403);
  const s = setup();
  assert.equal((await call(s, req({ amount: '50000001' })))!.status, 403, 'over the pot cap');
  assert.equal((await call(s, req({ slippageBps: 1_501 })))!.status, 403);
  assert.deepEqual(s.calls, []);
  assert.equal((await call(setup({ signer: false }), req()))!.status, 503, 'no signer configured: not set up');
});

test('★ a failed simulation is never signed or sent', async () => {
  const s = setup({ simulationOk: false });
  const r = await call(s, req());
  assert.equal(r!.status, 422);
  assert.equal(JSON.parse(r!.body).refusal, 'simulation');
  assert.deepEqual(s.calls, ['quote:buy:25000000', `build:${POT}:wrapped`, 'simulate']);
});

test('★ a transaction the provider signed for another wallet is never sent', async () => {
  const s = setup({ signedBy: 'Someone1111111111111111111111111111111111' });
  assert.equal((await call(s, req()))!.status, 500);
  assert.ok(!s.calls.includes('send'));
});

test('a buy is built for the pot, signed by its provider id, sent, and reports what landed and what it holds', async () => {
  const s = setup();
  const r = JSON.parse((await call(s, req()))!.body);
  assert.deepEqual(s.calls, ['quote:buy:25000000', `build:${POT}:wrapped`, 'simulate', 'sign:wallet-ref-1', 'send']);
  assert.deepEqual({ signature: r.signature, landed: r.landed, tokens: r.tokens, expectedOut: r.expectedOut }, { signature: 'SIG', landed: true, tokens: '123456', expectedOut: '777' });
  const unseen = JSON.parse((await call(setup({ landed: null }), req()))!.body);
  assert.equal(unseen.landed, null, 'not seen in time: said as unknown, never as failed');
  assert.equal(unseen.tokens, null);
});

test('★ a buy the provider\'s policy refuses is said as refused, with the off-curve case named, never as an outage', async () => {
  const s = setup();
  const refusing = { ...s.pot, signer: { sign: async () => { throw new Error('wallet provider 400 policy_violation'); } } };
  const r = await potRoute('POST', '/pot/trade', req(), `Bearer ${SECRET}`, s.deps, refusing);
  assert.equal(r!.status, 403);
  assert.equal(JSON.parse(r!.body).refusal, 'signer_refused', 'a curve buy refused: the provider refused it');
  assert.ok(!s.calls.includes('send'));
});

test('★ on a pool too, the pot pays with and is paid in its wrapped SOL: the signer is never asked to wrap', async () => {
  const s = setup();
  const opts: unknown[] = [];
  const deps = {
    ...s.deps,
    curve: { ...s.deps.curve, state: async () => 'complete' as const },
    pool: {
      quote: async (r: { inputMint: string; outputMint: string; amount: bigint; slippageBps: number }) => ({ venue: 'pool', inputMint: r.inputMint, outputMint: r.outputMint, inAmount: r.amount.toString(), outAmount: '9', bound: '1', slippageBps: r.slippageBps, raw: {} }),
      build: async (_q: unknown, _user: string, o?: unknown) => {
        opts.push(o);
        return { transactionBase64: 'TX', lastValidBlockHeight: 1 };
      },
    },
  } as unknown as TradeDeps;
  const r = await potRoute('POST', '/pot/trade', req(), `Bearer ${SECRET}`, deps, s.pot);
  assert.equal(r!.status, 200);
  assert.deepEqual(opts, [{ keepWrapped: true }]);
});

/* ── the on-chain rulebook (insidor_pot) ── */

function withProgram(s: ReturnType<typeof setup>) {
  const asked: string[] = [];
  const program = {
    programId: 'F8kWaCnPq1R7Nr3PsHZDqRUAD8efkxtYZMKSHFFUHfAr',
    status: async () => null,
    open: async (owner: string, executor: string, rules: { buyLamports: bigint; perDay: number; rungs: { targetBps: number; sellPct: number }[] }) => {
      asked.push(`open:${owner}:${executor}:${rules.buyLamports}:${rules.perDay}:${rules.rungs.map((r) => `${r.targetBps}/${r.sellPct}`).join(',')}`);
      return { transactionBase64: 'OPEN', action: 'open' as const, pot: 'PotPda' };
    },
    recordBuy: async (executor: string, mint: string, l: bigint, t: bigint, cap: bigint) => {
      asked.push(`recordBuy:${executor}:${mint}:${l}:${t}:${cap}`);
      return { transactionBase64: 'REC' };
    },
    recordSell: async (executor: string, mint: string, rung: number, t: bigint, l: bigint, cap: bigint) => {
      asked.push(`recordSell:${executor}:${mint}:${rung}:${t}:${l}:${cap}`);
      return { transactionBase64: 'REC' };
    },
  };
  return { pot: { ...s.pot, program }, asked };
}
const settled = () => new Promise((r) => setTimeout(r, 10));

test('★ a landed pot buy is recorded on chain after the reply, signed by the same pot wallet; without the caller\'s entry cap nothing is recorded', async () => {
  const s = setup();
  const p = withProgram(s);
  const r = await potRoute('POST', '/pot/trade', req({ record: { entryCapUsd: 40000 } }), `Bearer ${SECRET}`, s.deps, p.pot);
  assert.equal(r!.status, 200);
  await settled();
  assert.deepEqual(p.asked, [`recordBuy:${POT}:${COIN}:25000000:123456:40000`]);
  assert.deepEqual(s.calls.filter((c) => c.startsWith('sign:')), ['sign:wallet-ref-1', 'sign:wallet-ref-1'], 'the trade, then its record');
  const bare = withProgram(setup());
  await potRoute('POST', '/pot/trade', req(), `Bearer ${SECRET}`, s.deps, bare.pot);
  await settled();
  assert.deepEqual(bare.asked, []);
});

test('★ a buy not seen landed is never recorded; a sell records its rung and cap', async () => {
  const s = setup({ landed: null });
  const p = withProgram(s);
  await potRoute('POST', '/pot/trade', req({ record: { entryCapUsd: 40000 } }), `Bearer ${SECRET}`, s.deps, p.pot);
  await settled();
  assert.deepEqual(p.asked, []);
  const t = setup();
  const q = withProgram(t);
  await potRoute('POST', '/pot/trade', req({ side: 'sell', amount: '500', record: { rung: 1, capUsd: 120000 } }), `Bearer ${SECRET}`, t.deps, q.pot);
  await settled();
  assert.deepEqual(q.asked, [`recordSell:${POT}:${COIN}:1:500:777:120000`]);
});

test('★ a record the program would refuse is never signed, and the trade still answers as landed', async () => {
  let sims = 0;
  const s = setup();
  const deps = { ...s.deps, chain: { ...s.deps.chain, simulate: async () => (++sims === 1 ? { ok: true } : { ok: false, message: 'TargetNotReached', logs: [] }) } } as unknown as TradeDeps;
  const p = withProgram(s);
  const r = JSON.parse((await potRoute('POST', '/pot/trade', req({ record: { entryCapUsd: 40000 } }), `Bearer ${SECRET}`, deps, p.pot))!.body);
  await settled();
  assert.equal(r.landed, true);
  assert.equal(s.calls.filter((c) => c.startsWith('sign:')).length, 1, 'only the trade was signed');
});

test('the rules route needs no secret, turns 1.5x and +60% into the program\'s unit, and refuses a pot wallet that is the owner', async () => {
  const s = setup();
  const p = withProgram(s);
  const OWNER = 'CSYt9sY1nDqH5ag83U9YhmnT3XUvdu9rpNnFo9B9btKe';
  const body = { owner: OWNER, executor: POT, buyLamports: '200000000', perDay: 20, rungs: [{ kind: 'x', at: 1.5, sellPct: 50 }, { kind: 'pct', at: 200, sellPct: 50 }] };
  const r = await potRoute('POST', '/pot/onchain/open', JSON.stringify(body), undefined, s.deps, p.pot);
  assert.equal(r!.status, 200);
  assert.equal(JSON.parse(r!.body).transaction, 'OPEN');
  assert.deepEqual(p.asked, [`open:${OWNER}:${POT}:200000000:20:15000/50,30000/50`]);
  assert.equal((await potRoute('POST', '/pot/onchain/open', JSON.stringify({ ...body, executor: OWNER }), undefined, s.deps, p.pot))!.status, 400);
  assert.equal((await potRoute('POST', '/pot/onchain/open', JSON.stringify(body), undefined, s.deps, s.pot))!.status, 503, 'no program configured');
});
