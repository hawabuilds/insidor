/**
 * THE POT'S TRADES: a buy or a sell from a person's pot wallet, built, simulated, signed by the
 * wallet provider under the limits the person granted, sent, and waited on until it lands (the
 * owner, 2026-11-28: "put some funds into a pot … instantly buy those tokens … auto-sell at certain
 * X's or percentages in profit").
 *
 *   POST /pot/trade { walletId, wallet, mint, side, amount, slippageBps }
 *        → { signature, landed, tokens? }      a buy also says how many of the coin the pot now holds
 *
 * ★ ONLY THE ALERT SERVICE MAY CALL THIS. It is the one trade path no person signs, so it answers
 * only a request carrying the shared `POT_SECRET` (compared in constant time). The alert service
 * decides who buys what and when (services/notify pot.ts); this file only executes, and checks every
 * number again: a buy over `Policy.notify.pot.maxBuySol` is refused here whatever the caller sent.
 *
 * ★ THE SAME PATH AS A PERSON'S TRADE. The venue rule, the quote, the build and the simulation are the
 * routes' own (routes.ts), so a pot never trades a coin the Buy sheet could not, and a failed
 * simulation is never signed. The only difference is who signs: the wallet provider, for the pot wallet
 * only, under a policy that lets it reach the launchpad, the aggregator and a withdrawal to the
 * person's own wallet — never anything else.
 *
 * ★ A LANDED TRANSACTION IS THE ANSWER, NOT A SENT ONE. The reply waits for the chain (up to
 * `LAND_WAIT_MS`); `landed: null` means it was sent and not seen yet, and the caller must not buy
 * again on that — its claim row already stops that.
 *
 * What breaks if changed carelessly: dropping the secret check opens a path that spends a person's pot
 * with no signature from them; skipping the simulation lets the provider sign a transaction that
 * fails and burns its fee.
 */

import { timingSafeEqual } from 'node:crypto';

import { NATIVE } from '@insidor/venue-jupiter';

import { isAllowed, tradingOpen } from './config.ts';
import { type TradeDeps, type Reply, venueOf } from './routes.ts';

/** Signs one transaction for one pot wallet; the provider keeps the key. Absent: the pot cannot trade. */
export interface PotSigner {
  sign(walletId: string, transactionBase64: string): Promise<string>;
}

/**
 * The Pot's on-chain rulebook (onchain/programs/insidor-pot, adapters/venue/solana-pumpfun pot-program.ts).
 * Absent: nothing is recorded on chain and the two /pot/onchain routes answer "not set up".
 */
export interface PotProgram {
  readonly programId: string;
  status(owner: string): Promise<unknown>;
  open(owner: string, executor: string, rules: { buyLamports: bigint; perDay: number; rungs: { targetBps: number; sellPct: number }[] }): Promise<{ transactionBase64: string; action: 'open' | 'update'; pot: string }>;
  recordBuy(executor: string, mint: string, lamportsIn: bigint, tokensIn: bigint, entryCapUsd: bigint): Promise<{ transactionBase64: string } | null>;
  recordSell(executor: string, mint: string, rung: number, tokensOut: bigint, lamportsOut: bigint, capUsd: bigint): Promise<{ transactionBase64: string } | null>;
}

export interface PotDeps {
  readonly secret: string | null;
  readonly program?: PotProgram | null;
  readonly signer: PotSigner | null;
  /** The most one pot buy may spend, in lamports (Policy.notify.pot.maxBuySol). */
  readonly maxBuyLamports: bigint;
  readonly maxSlippageBps: number;
  readonly sleep: (ms: number) => Promise<void>;
  /** Whether a sent transaction landed, and succeeded; null: not seen yet. */
  readonly landed: (signature: string) => Promise<{ readonly ok: boolean } | null>;
}

const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const WALLET_ID = /^[A-Za-z0-9_-]{8,80}$/;
/** How long the reply waits for the chain, and how often it looks: a buy that has not landed in this long is reported unseen. */
const LAND_WAIT_MS = 30_000;
const LAND_CHECK_MS = 1_500;

const json = (status: number, value: unknown): Reply => ({ status, body: JSON.stringify(value) });

export function secretOk(given: string | undefined, secret: string | null): boolean {
  if (secret === null || secret.length < 24 || given === undefined) return false;
  const a = Buffer.from(given.replace(/^Bearer\s+/i, ''));
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function waitLanded(pot: PotDeps, signature: string): Promise<boolean | null> {
  for (let waited = 0; waited < LAND_WAIT_MS; waited += LAND_CHECK_MS) {
    await pot.sleep(LAND_CHECK_MS);
    try {
      const tx = await pot.landed(signature);
      if (tx !== null) return tx.ok;
    } catch {
      /* A read that failed is not an answer; look again. */
    }
  }
  return null;
}

/**
 * ★ AFTER A POT TRADE LANDS, ITS RECORD ON CHAIN: the Pot wallet signs a record_buy or record_sell of the
 * insidor_pot program, which refuses any record that breaks the person's rules (pot-program.ts). Sent
 * after the trade and never awaited by it: a record that fails is logged and the trade stands.
 */
async function recordOnChain(deps: TradeDeps, pot: PotDeps, walletId: string, wallet: string, what: string, build: () => Promise<{ transactionBase64: string } | null>): Promise<void> {
  try {
    const built = await build();
    if (built === null) return deps.log.info('pot: no on-chain pot for this wallet; not recorded', { what });
    const sim = await deps.chain.simulate(built.transactionBase64);
    if (!sim.ok) return deps.log.info('pot: on-chain record refused in simulation', { what, logs: sim.logs.slice(-8) });
    const signed = await pot.signer!.sign(walletId, built.transactionBase64);
    if (deps.payerOf(signed) !== wallet) return deps.log.error('pot: on-chain record signed by the wrong wallet', { what });
    const signature = await deps.chain.send(signed);
    deps.log.info('pot: recorded on chain', { what, signature });
  } catch (e) {
    deps.log.info('pot: on-chain record failed', { what, err: e instanceof Error ? e.message.slice(0, 160) : 'error' });
  }
}

const RUNG_KIND = new Set(['x', 'pct']);

/** The two public routes of the on-chain rulebook: what is on chain for a wallet, and the unsigned transaction that puts its rules there. */
async function potChainRoute(method: string, path: string, body: string | null, deps: TradeDeps, pot: PotDeps): Promise<Reply> {
  if (method !== 'POST') return json(405, { error: 'method' });
  const program = pot.program ?? null;
  if (program === null) return json(503, { error: 'not set up' });
  let b: Record<string, unknown>;
  try {
    b = JSON.parse(body ?? '') as Record<string, unknown>;
  } catch {
    return json(400, { error: 'bad request' });
  }
  const owner = typeof b['owner'] === 'string' ? b['owner'] : '';
  if (!ADDRESS.test(owner)) return json(400, { error: 'bad request' });
  if (path === '/pot/onchain/status') {
    try {
      return json(200, { programId: program.programId, pot: await program.status(owner) });
    } catch {
      return json(502, { error: 'The chain could not be read just now.' });
    }
  }
  if (path !== '/pot/onchain/open') return json(404, { error: 'not found' });
  if (!isAllowed(deps.cfg.allowlist, owner)) return json(403, { error: 'not allowed' });
  const executor = typeof b['executor'] === 'string' ? b['executor'] : '';
  const buy = typeof b['buyLamports'] === 'string' && /^\d{1,12}$/.test(b['buyLamports']) ? BigInt(b['buyLamports']) : 0n;
  const perDay = typeof b['perDay'] === 'number' && Number.isInteger(b['perDay']) ? b['perDay'] : 0;
  const raw = Array.isArray(b['rungs']) ? (b['rungs'] as unknown[]) : [];
  const rungs = raw.flatMap((r) => {
    const o = r as { kind?: unknown; at?: unknown; sellPct?: unknown };
    return typeof o.kind === 'string' && RUNG_KIND.has(o.kind) && typeof o.at === 'number' && typeof o.sellPct === 'number' && Number.isFinite(o.at) && Number.isFinite(o.sellPct)
      ? [{ targetBps: o.kind === 'x' ? Math.round(o.at * 10_000) : 10_000 + Math.round(o.at * 100), sellPct: Math.round(o.sellPct) }]
      : [];
  });
  if (!ADDRESS.test(executor) || executor === owner || buy <= 0n || perDay < 1 || rungs.length < 1 || rungs.length !== raw.length || rungs.length > 4) return json(400, { error: 'bad request' });
  try {
    const built = await program.open(owner, executor, { buyLamports: buy, perDay, rungs });
    const sim = await deps.chain.simulate(built.transactionBase64);
    if (!sim.ok) {
      deps.log.info('pot: on-chain open refused in simulation', { logs: sim.logs.slice(-8) });
      return json(422, { error: /insufficient|lamports|0x1\b/i.test(sim.message) ? 'Not enough SOL in your wallet for this.' : 'These rules could not be put on chain.' });
    }
    return json(200, { transaction: built.transactionBase64, action: built.action, pot: built.pot, programId: program.programId });
  } catch {
    return json(502, { error: 'This could not be prepared just now.' });
  }
}

export async function potRoute(method: string, path: string, body: string | null, auth: string | undefined, deps: TradeDeps, pot: PotDeps): Promise<Reply | null> {
  if (path.startsWith('/pot/onchain/')) return potChainRoute(method, path, body, deps, pot);
  if (path !== '/pot/trade') return null;
  if (method !== 'POST') return json(405, { error: 'method' });
  if (!secretOk(auth, pot.secret)) return json(401, { error: 'not allowed' });
  /* Trading off is off for the pot too: the same three switches as every trade (config.ts). */
  if (!tradingOpen(deps.cfg)) return json(403, { error: 'trading is off', refusal: 'trading_off' });
  if (pot.signer === null) return json(503, { error: 'pot signing is not set up', refusal: 'no_signer' });
  let b: Record<string, unknown>;
  try {
    b = JSON.parse(body ?? '') as Record<string, unknown>;
  } catch {
    return json(400, { error: 'bad request' });
  }
  const walletId = typeof b['walletId'] === 'string' ? b['walletId'] : '';
  const wallet = typeof b['wallet'] === 'string' ? b['wallet'] : '';
  const mint = typeof b['mint'] === 'string' ? b['mint'] : '';
  const side = b['side'];
  const amount = typeof b['amount'] === 'string' && /^\d{1,20}$/.test(b['amount']) ? BigInt(b['amount']) : 0n;
  const slippageBps = typeof b['slippageBps'] === 'number' && Number.isInteger(b['slippageBps']) ? b['slippageBps'] : -1;
  if (!WALLET_ID.test(walletId) || !ADDRESS.test(wallet) || !ADDRESS.test(mint) || (side !== 'buy' && side !== 'sell') || amount <= 0n) return json(400, { error: 'bad request' });
  if (!isAllowed(deps.cfg.allowlist, wallet)) return json(403, { error: 'not allowed', refusal: 'not_allowed' });
  if (slippageBps < 1 || slippageBps > pot.maxSlippageBps) return json(403, { error: 'slippage', refusal: 'bad_slippage' });
  /* ★ The hard cap, again here: the caller is trusted to decide, never to size past it. */
  if (side === 'buy' && amount > pot.maxBuyLamports) return json(403, { error: 'over the pot cap', refusal: 'over_cap' });

  /* ★ EVERY POT TRADE GOES THROUGH THE AGGREGATOR, PAID WITH AND PAID IN THE POT'S WRAPPED SOL (the owner, 2026-11-28:
     "surely everything should be in chips"). The aggregator routes a coin still on the launchpad's curve as well as one on
     a pool, so one kind of money buys any push. It never wraps or unwraps here: wrapping needs SyncNative, which the
     provider's policy cannot allow alone; the deposit wraps instead, under the person's own signature (transfer.ts). */
  const { route } = await venueOf(mint, deps);
  if (route !== 'curve' && route !== 'pool') {
    return json(409, { error: route === 'none' ? 'not tradable' : 'prices unreadable', refusal: route === 'none' ? 'not_tradable' : 'unavailable' });
  }
  let built: { transactionBase64: string };
  let expectedOut: string;
  try {
    const q = await deps.pool.quote(side === 'buy' ? { inputMint: NATIVE, outputMint: mint, amount, slippageBps } : { inputMint: mint, outputMint: NATIVE, amount, slippageBps });
    built = await deps.pool.build(q, wallet, { keepWrapped: true });
    expectedOut = q.outAmount;
  } catch (e) {
    deps.log.info('pot: aggregator could not route', { side, mint, route, err: e instanceof Error ? e.message.slice(0, 160) : 'error' });
    return json(409, { error: 'no route yet', refusal: 'no_route' });
  }
  const sim = await deps.chain.simulate(built.transactionBase64);
  if (!sim.ok) {
    deps.log.info('pot: simulation refused', { side, mint, route, logs: sim.logs.slice(-20) });
    return json(422, { error: sim.message, refusal: 'simulation' });
  }
  let signed: string;
  try {
    signed = await pot.signer.sign(walletId, built.transactionBase64);
  } catch (e) {
    /* ★ The provider's policy said no (it allows the launchpad's curve and pool, the aggregator, compute budget, the
       pot's own token accounts and unwrapping SOL, never a transfer). A buy through the aggregator wraps SOL with a
       transfer, so a coin already off its curve is refused here: said as such, never as an outage. */
    const refused = /policy/i.test(e instanceof Error ? e.message : '');
    deps.log.info('pot: signer refused', { side, mint, route, err: e instanceof Error ? e.message.slice(0, 120) : 'error' });
    return json(refused ? 403 : 502, refused ? { error: 'policy', refusal: 'signer_refused' } : { error: 'signer unavailable', refusal: 'signer_down' });
  }
  /* The provider signed for this wallet only: a transaction paid by anyone else is never sent. */
  if (deps.payerOf(signed) !== wallet) return json(500, { error: 'signed by the wrong wallet' });
  const signature = await deps.chain.send(signed);
  deps.log.info('pot: sent', { side, mint, route, amount: amount.toString(), signature });
  const landed = await waitLanded(pot, signature);
  let tokens: string | null = null;
  if (side === 'buy' && landed === true) {
    try {
      tokens = (await deps.chain.tokenBalance(wallet, mint)).amount;
    } catch {
      tokens = null;
    }
  }
  /* The record on chain, when the caller sent what it needs and the trade landed. */
  const rec = typeof b['record'] === 'object' && b['record'] !== null ? (b['record'] as Record<string, unknown>) : null;
  const whole = (v: unknown): bigint | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? BigInt(Math.round(v)) : null);
  if (pot.program && rec !== null && landed === true) {
    const program = pot.program;
    if (side === 'buy' && tokens !== null && whole(rec['entryCapUsd']) !== null && whole(rec['entryCapUsd'])! > 0n) {
      void recordOnChain(deps, pot, walletId, wallet, `buy ${mint}`, () => program.recordBuy(wallet, mint, amount, BigInt(tokens!), whole(rec['entryCapUsd'])!));
    } else if (side === 'sell' && typeof rec['rung'] === 'number' && Number.isInteger(rec['rung']) && whole(rec['capUsd']) !== null && /^\d+$/.test(expectedOut)) {
      void recordOnChain(deps, pot, walletId, wallet, `sell ${mint} rung ${rec['rung']}`, () => program.recordSell(wallet, mint, rec['rung'] as number, amount, BigInt(expectedOut), whole(rec['capUsd'])!));
    }
  }
  return json(200, { signature, landed, expectedOut, tokens, route });
}
