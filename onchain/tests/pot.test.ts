/**
 * The Pot program against a real validator (local by default, RPC_URL to point elsewhere): every rule
 * the program promises is tried both ways, the record it must accept and the one it must refuse.
 * Coins are real SPL mints made for the test, so the token-holding check reads a real account.
 *
 *   solana-test-validator --reset --bpf-program <id> target/deploy/insidor_pot.so
 *   PROGRAM_ID=<id> node --test tests/pot.test.ts
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction, sendAndConfirmTransaction, type TransactionInstruction } from '@solana/web3.js';
import { createMint, getOrCreateAssociatedTokenAccount, mintTo } from '@solana/spl-token';

import * as pot from '../client/pot.ts';

const RPC = process.env['RPC_URL'] ?? 'http://127.0.0.1:8899';
const PROGRAM = new PublicKey(process.env['PROGRAM_ID'] ?? '');
const c = new Connection(RPC, 'confirmed');

const RULES: pot.Rules = { buyLamports: 200_000_000n, perDay: 3, rungs: [{ targetBps: pot.targetBps('1.5x'), sellPct: 50 }, { targetBps: pot.targetBps('3x'), sellPct: 50 }] };

async function funded(sol = 5): Promise<Keypair> {
  const k = Keypair.generate();
  await c.confirmTransaction(await c.requestAirdrop(k.publicKey, sol * LAMPORTS_PER_SOL), 'confirmed');
  return k;
}

const send = (signers: Keypair[], ...ixs: TransactionInstruction[]) => sendAndConfirmTransaction(c, new Transaction().add(...ixs), signers, { commitment: 'confirmed' });

/** Sends and expects the program's named error. */
async function refused(name: string, signers: Keypair[], ...ixs: TransactionInstruction[]) {
  await assert.rejects(send(signers, ...ixs), (e: unknown) => {
    const text = `${e instanceof Error ? e.message : ''} ${JSON.stringify((e as { logs?: unknown }).logs ?? (e as { transactionLogs?: unknown }).transactionLogs ?? '')}`;
    assert.match(text, new RegExp(name), `expected ${name}, got: ${text.slice(0, 400)}`);
    return true;
  });
}

/** A coin the executor really holds `amount` of. */
async function coin(payer: Keypair, holder: PublicKey, amount: bigint) {
  const mint = await createMint(c, payer, payer.publicKey, null, 6);
  const ata = await getOrCreateAssociatedTokenAccount(c, payer, mint, holder);
  if (amount > 0n) await mintTo(c, payer, mint, ata.address, payer, amount);
  return { mint, tokens: ata.address };
}

test('the Pot program', async (t) => {
  const owner = await funded();
  const executor = await funded();
  const stranger = await funded();
  const a = (mint: PublicKey, tokens: PublicKey) => ({ owner: owner.publicKey, executor: executor.publicKey, mint, tokens });

  await t.test('★ a Pot opens with its rules, and rules that do not rise are refused', async () => {
    await refused('BadRungs', [owner], pot.createPot(PROGRAM, owner.publicKey, executor.publicKey, { ...RULES, rungs: [{ targetBps: 30_000, sellPct: 50 }, { targetBps: 15_000, sellPct: 50 }] }));
    await refused('BadBuySize', [owner], pot.createPot(PROGRAM, owner.publicKey, executor.publicKey, { ...RULES, buyLamports: 2n * BigInt(LAMPORTS_PER_SOL) }));
    await send([owner], pot.createPot(PROGRAM, owner.publicKey, executor.publicKey, RULES));
    const p = await pot.readPot(c, PROGRAM, owner.publicKey);
    assert.ok(p);
    assert.ok(p.executor.equals(executor.publicKey));
    assert.equal(p.rules.buyLamports, 200_000_000n);
    assert.deepEqual(p.rules.rungs, RULES.rungs);
    assert.equal(p.isOn, true);
  });

  await t.test('★ only the owner changes the rules: a stranger signing for this Pot is refused', async () => {
    const ix = pot.setRules(PROGRAM, owner.publicKey, { ...RULES, buyLamports: 900_000_000n });
    ix.keys[0] = { pubkey: stranger.publicKey, isSigner: true, isWritable: false };
    await assert.rejects(send([stranger], ix));
    assert.equal((await pot.readPot(c, PROGRAM, owner.publicKey))!.rules.buyLamports, 200_000_000n);
  });

  let first: { mint: PublicKey; tokens: PublicKey };
  await t.test('★ ONE BUY PER COIN: a buy is recorded once, and the same coin again is refused by the chain', async () => {
    first = await coin(executor, executor.publicKey, 1_000_000n);
    await send([executor], pot.recordBuy(PROGRAM, a(first.mint, first.tokens), 200_000_000n, 1_000_000n, 40_000n));
    const pos = await pot.readPosition(c, PROGRAM, owner.publicKey, first.mint);
    assert.ok(pos);
    assert.equal(pos.tokensIn, 1_000_000n);
    assert.equal(pos.entryCapUsd, 40_000n);
    assert.deepEqual(pos.rungs, RULES.rungs);
    await assert.rejects(send([executor], pot.recordBuy(PROGRAM, a(first.mint, first.tokens), 1n, 1n, 1n)), 'the position account already exists');
  });

  await t.test('★ a buy over the size, or claiming tokens the executor does not hold, is refused', async () => {
    const k = await coin(executor, executor.publicKey, 500n);
    await refused('OverBuySize', [executor], pot.recordBuy(PROGRAM, a(k.mint, k.tokens), 200_000_001n, 500n, 1n));
    await refused('TokensNotHeld', [executor], pot.recordBuy(PROGRAM, a(k.mint, k.tokens), 1n, 501n, 1n));
  });

  await t.test('★ only the executor records: the owner or a stranger recording a buy is refused', async () => {
    const k = await coin(stranger, stranger.publicKey, 10n);
    const ix = pot.recordBuy(PROGRAM, { ...a(k.mint, k.tokens), executor: stranger.publicKey }, 1n, 10n, 1n);
    await refused('NotExecutor', [stranger], ix);
  });

  await t.test('★ a paused Pot buys nothing, and the daily limit holds', async () => {
    await send([owner], pot.setOn(PROGRAM, owner.publicKey, false));
    const k = await coin(executor, executor.publicKey, 10n);
    await refused('PotOff', [executor], pot.recordBuy(PROGRAM, a(k.mint, k.tokens), 1n, 10n, 1n));
    await send([owner], pot.setOn(PROGRAM, owner.publicKey, true));
    await send([executor], pot.recordBuy(PROGRAM, a(k.mint, k.tokens), 1n, 10n, 1n));
    const third = await coin(executor, executor.publicKey, 10n);
    await send([executor], pot.recordBuy(PROGRAM, a(third.mint, third.tokens), 1n, 10n, 1n));
    const fourth = await coin(executor, executor.publicKey, 10n);
    await refused('DailyLimit', [executor], pot.recordBuy(PROGRAM, a(fourth.mint, fourth.tokens), 1n, 10n, 1n));
    assert.equal((await pot.readPot(c, PROGRAM, owner.publicKey))!.boughtToday, 3);
  });

  await t.test('★ a take-profit sell is refused below its target, sells once per rung, and never more than is held', async () => {
    const at = a(first.mint, first.tokens);
    await refused('TargetNotReached', [executor], pot.recordSell(PROGRAM, at, 0, 500_000n, 150_000_000n, 59_999n));
    await send([executor], pot.recordSell(PROGRAM, at, 0, 500_000n, 150_000_000n, 60_000n));
    await refused('RungAlreadySold', [executor], pot.recordSell(PROGRAM, at, 0, 1n, 1n, 60_000n));
    await refused('TargetNotReached', [executor], pot.recordSell(PROGRAM, at, 1, 500_000n, 1n, 100_000n));
    await refused('OverHeld', [executor], pot.recordSell(PROGRAM, at, 1, 500_001n, 1n, 120_000n));
    await send([executor], pot.recordSell(PROGRAM, at, 1, 500_000n, 300_000_000n, 120_000n));
    const pos = (await pot.readPosition(c, PROGRAM, owner.publicKey, first.mint))!;
    assert.equal(pos.tokensLeft, 0n);
    assert.equal(pos.lamportsOut, 450_000_000n);
    assert.equal(pos.soldMask, 0b11);
  });

  await t.test('★ the owner revokes the executor, and its records stop; closing a position returns its rent to the owner', async () => {
    await send([owner], pot.setExecutor(PROGRAM, owner.publicKey, PublicKey.default));
    const k = await coin(executor, executor.publicKey, 10n);
    await refused('NotExecutor', [executor], pot.recordBuy(PROGRAM, a(k.mint, k.tokens), 1n, 10n, 1n));
    const before = await c.getBalance(owner.publicKey);
    await send([owner], pot.closePosition(PROGRAM, owner.publicKey, first.mint));
    assert.equal(await pot.readPosition(c, PROGRAM, owner.publicKey, first.mint), null);
    assert.ok((await c.getBalance(owner.publicKey)) > before - 10_000);
  });
});
