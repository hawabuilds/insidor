/**
 * THE POT ON DEVNET, END TO END: opens a Pot, records a buy of a pushed coin, tries to buy the same
 * coin again (the chain refuses), tries to take profit below the target (refused), takes profit at
 * 1.5x and then at 3x, and writes every transaction to devnet.json with its explorer link.
 *
 *   node scripts/demo-devnet.ts            (wallet: ~/.config/solana/insidor-devnet.json)
 *
 * The coin is a fresh SPL mint the executor really holds, so the program's token check reads a real
 * account. Refusals are simulated, not sent, so they cost nothing and still show the program's error.
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';

import { Connection, Keypair, LAMPORTS_PER_SOL, SystemProgram, Transaction, sendAndConfirmTransaction, type TransactionInstruction } from '@solana/web3.js';
import { createMint, getOrCreateAssociatedTokenAccount, mintTo } from '@solana/spl-token';

import * as pot from '../client/pot.ts';

const RPC = process.env['RPC_URL'] ?? 'https://api.devnet.solana.com';
const c = new Connection(RPC, 'confirmed');
const load = (p: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(p, 'utf8')) as number[]));
const PROGRAM = load(new URL('../target/deploy/insidor_pot-keypair.json', import.meta.url).pathname).publicKey;
const owner = load(process.env['WALLET'] ?? `${homedir()}/.config/solana/insidor-devnet.json`);
const execPath = new URL('../.demo-executor.json', import.meta.url).pathname;
if (!existsSync(execPath)) writeFileSync(execPath, JSON.stringify([...Keypair.generate().secretKey]));
const executor = load(execPath);

const link = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
const steps: { step: string; tx?: string; refused?: string }[] = [];

async function sent(step: string, signers: Keypair[], ...ixs: TransactionInstruction[]) {
  const sig = await sendAndConfirmTransaction(c, new Transaction().add(...ixs), signers, { commitment: 'confirmed' });
  steps.push({ step, tx: link(sig) });
  console.log('✔', step, link(sig));
}

async function refused(step: string, payer: Keypair, ...ixs: TransactionInstruction[]) {
  const tx = new Transaction().add(...ixs);
  tx.feePayer = payer.publicKey;
  tx.recentBlockhash = (await c.getLatestBlockhash()).blockhash;
  tx.sign(payer);
  const r = await c.simulateTransaction(tx);
  if (process.env['DEBUG']) console.log(r.value.logs);
  const logs = r.value.logs ?? [];
  /* A second buy of a coin fails where its position account is created: the system program will not create an
     account at [pot, mint] twice. That refusal is the one-buy-per-coin rule, said in the system program's words. */
  const twice = logs.some((l) => l.includes('Instruction: RecordBuy')) && logs.some((l) => l.startsWith('Program 11111111111111111111111111111111 failed'));
  const why = twice ? 'this coin already has a position: the chain will not create it a second time' : (logs.find((l) => l.includes('Error Code')) ?? JSON.stringify(r.value.err));
  if (r.value.err === null) throw new Error(`${step}: expected a refusal, the chain accepted it`);
  steps.push({ step, refused: why });
  console.log('✖ refused as it should be:', step, '→', why);
}

console.log('program', PROGRAM.toBase58(), '\nowner', owner.publicKey.toBase58(), '\nexecutor', executor.publicKey.toBase58());

if ((await c.getBalance(executor.publicKey)) < 0.05 * LAMPORTS_PER_SOL) {
  await sent('fund the executor (the Pot wallet that trades)', [owner], SystemProgram.transfer({ fromPubkey: owner.publicKey, toPubkey: executor.publicKey, lamports: 0.1 * LAMPORTS_PER_SOL }));
}

const rules: pot.Rules = { buyLamports: 200_000_000n, perDay: 20, rungs: [{ targetBps: pot.targetBps('1.5x'), sellPct: 50 }, { targetBps: pot.targetBps('3x'), sellPct: 50 }] };
if ((await pot.readPot(c, PROGRAM, owner.publicKey)) === null) {
  await sent('open the Pot: 0.2 SOL a buy, 20 a day, half at 1.5x, rest at 3x', [owner], pot.createPot(PROGRAM, owner.publicKey, executor.publicKey, rules));
}

/* The pushed coin: a fresh mint, and the tokens the swap delivered to the Pot wallet. */
const mint = await createMint(c, executor, executor.publicKey, null, 6);
const ata = await getOrCreateAssociatedTokenAccount(c, executor, mint, executor.publicKey);
await mintTo(c, executor, mint, ata.address, executor, 3_154_228_657n);
console.log('coin', mint.toBase58());
const at = { owner: owner.publicKey, executor: executor.publicKey, mint, tokens: ata.address };

await sent('record the buy: 0.2 SOL in, 3,154 tokens, entry cap $40,000', [executor], pot.recordBuy(PROGRAM, at, 200_000_000n, 3_154_228_657n, 40_000n));
await refused('buy the same coin again (one buy per coin)', executor, pot.recordBuy(PROGRAM, at, 200_000_000n, 1n, 40_000n));
await refused('take profit at $59,999 (under the 1.5x target of $60,000)', executor, pot.recordSell(PROGRAM, at, 0, 1_577_114_328n, 1n, 59_999n));
await sent('take profit, rung 1: half at 1.5x ($60,000)', [executor], pot.recordSell(PROGRAM, at, 0, 1_577_114_328n, 150_000_000n, 60_000n));
await refused('sell rung 1 a second time', executor, pot.recordSell(PROGRAM, at, 0, 1n, 1n, 60_000n));
await sent('take profit, rung 2: the rest at 3x ($120,000)', [executor], pot.recordSell(PROGRAM, at, 1, 1_577_114_329n, 300_000_000n, 120_000n));

const p = await pot.readPot(c, PROGRAM, owner.publicKey);
const pos = await pot.readPosition(c, PROGRAM, owner.publicKey, mint);
console.log('pot', { buys: p?.buys, sells: p?.sells }, 'position', { tokensLeft: pos?.tokensLeft, lamportsOut: pos?.lamportsOut, soldMask: pos?.soldMask });

writeFileSync(
  new URL('../devnet.json', import.meta.url).pathname,
  JSON.stringify({ cluster: 'devnet', program: PROGRAM.toBase58(), programLink: `https://explorer.solana.com/address/${PROGRAM.toBase58()}?cluster=devnet`, pot: pot.potAddress(PROGRAM, owner.publicKey).toBase58(), coin: mint.toBase58(), at: new Date().toISOString(), steps }, null, 2) + '\n',
);

