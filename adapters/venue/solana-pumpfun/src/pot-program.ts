/**
 * THE POT'S ON-CHAIN RULEBOOK, FROM THE SERVER'S SIDE: builds the instructions of the insidor_pot
 * program (onchain/programs/insidor-pot) and reads its accounts, for the trade service.
 *
 *   openOrUpdate   the person's main wallet opens their Pot on chain with its rules, or updates them.
 *                  Unsigned: the person signs it on the phone, as every trade of theirs.
 *   recordBuy      after a Pot buy lands, the Pot wallet (the program's executor) records it. The
 *                  program refuses a second record of the same coin, a buy over the size, past the
 *                  daily limit, or for more tokens than the Pot wallet holds.
 *   recordSell     after a take-profit sell lands, the Pot wallet records its rung; the program
 *                  refuses it below the rung's target or for a rung already sold.
 *   potByExecutor  finds the Pot account a Pot wallet trades for, by the executor field (offset 40).
 *
 * The wire format is Anchor's: sha256("global:<name>")[0..8] then Borsh arguments; accounts open with
 * sha256("account:<Name>")[0..8]. It mirrors onchain/client/pot.ts, which the program's own tests run
 * against a validator; a field out of order here still sends and means something else, so change the
 * program, that client and this file together.
 *
 * Why separate from the trade: an aggregator route's accounts change with every swap, so the record
 * is its own small transaction sent after the swap lands. A record that fails never undoes or blocks
 * the trade; it is logged.
 */

import { createHash } from 'node:crypto';

import { ComputeBudgetProgram, Connection, PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';

export const POT_PROGRAM_ID = new PublicKey('F8kWaCnPq1R7Nr3PsHZDqRUAD8efkxtYZMKSHFFUHfAr');
const MAX_RUNGS = 4;
/** A record is a few thousand compute units; a small priority so it lands beside the trade it follows. */
const RECORD_CU = 60_000;
const RECORD_PRICE_MICRO_LAMPORTS = 50_000;

export interface ChainRung {
  /** Multiple of the entry cap in basis points: 15_000 is 1.5x, 16_000 is +60%. */
  readonly targetBps: number;
  readonly sellPct: number;
}

export interface ChainRules {
  readonly buyLamports: bigint;
  readonly perDay: number;
  readonly rungs: readonly ChainRung[];
}

/** The app's rungs ({ kind: 'x', at: 1.5 } or { kind: 'pct', at: 60 }) in the program's one unit. */
export function chainRung(r: { readonly kind: 'x' | 'pct'; readonly at: number; readonly sellPct: number }): ChainRung {
  return { targetBps: r.kind === 'x' ? Math.round(r.at * 10_000) : 10_000 + Math.round(r.at * 100), sellPct: Math.round(r.sellPct) };
}

const disc = (kind: 'global' | 'account', name: string) => createHash('sha256').update(`${kind}:${name}`).digest().subarray(0, 8);
const u8 = (n: number) => Buffer.from([n]);
const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};
const u64 = (n: bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(n);
  return b;
};

function encodeRules(r: ChainRules): Buffer {
  const rungs = [...r.rungs];
  while (rungs.length < MAX_RUNGS) rungs.push({ targetBps: 0, sellPct: 0 });
  return Buffer.concat([u64(r.buyLamports), u8(r.perDay), u8(r.rungs.length), ...rungs.map((x) => Buffer.concat([u32(x.targetBps), u8(x.sellPct)]))]);
}

export const potAddress = (owner: PublicKey) => PublicKey.findProgramAddressSync([Buffer.from('pot'), owner.toBuffer()], POT_PROGRAM_ID)[0];
const positionAddress = (pot: PublicKey, mint: PublicKey) => PublicKey.findProgramAddressSync([Buffer.from('position'), pot.toBuffer(), mint.toBuffer()], POT_PROGRAM_ID)[0];
const ix = (name: string, keys: TransactionInstruction['keys'], args: Buffer[]) => new TransactionInstruction({ programId: POT_PROGRAM_ID, keys, data: Buffer.concat([disc('global', name), ...args]) });

export interface PotOnChain {
  readonly address: string;
  readonly owner: string;
  readonly executor: string;
  readonly rules: ChainRules;
  readonly isOn: boolean;
  readonly buys: number;
  readonly sells: number;
}

function decodePot(address: PublicKey, b: Buffer): PotOnChain | null {
  if (b.length < 8 + 32 + 32 + 30 + 1 + 8 + 1 + 4 + 4 || !b.subarray(0, 8).equals(disc('account', 'Pot'))) return null;
  let o = 8;
  const key = () => new PublicKey(b.subarray(o, (o += 32))).toBase58();
  const owner = key();
  const executor = key();
  const buyLamports = b.readBigUInt64LE(o);
  o += 8;
  const perDay = b[o++]!;
  const n = b[o++]!;
  const slots: ChainRung[] = [];
  for (let i = 0; i < MAX_RUNGS; i++) {
    slots.push({ targetBps: b.readUInt32LE(o), sellPct: b[o + 4]! });
    o += 5;
  }
  const isOn = b[o++] === 1;
  o += 8 + 1; // day, bought_today
  const buys = b.readUInt32LE(o);
  const sells = b.readUInt32LE(o + 4);
  return { address: address.toBase58(), owner, executor, rules: { buyLamports, perDay, rungs: slots.slice(0, n) }, isOn, buys, sells };
}

export async function potOfOwner(rpcUrl: string, owner: string): Promise<PotOnChain | null> {
  const address = potAddress(new PublicKey(owner));
  const a = await new Connection(rpcUrl, 'confirmed').getAccountInfo(address);
  return a === null ? null : decodePot(address, a.data);
}

/** The Pot a wallet trades for. More than one (several owners naming the same executor) is refused: null. */
export async function potByExecutor(rpcUrl: string, executor: string): Promise<PotOnChain | null> {
  const found = await new Connection(rpcUrl, 'confirmed').getProgramAccounts(POT_PROGRAM_ID, {
    filters: [{ memcmp: { offset: 0, bytes: bs58(disc('account', 'Pot')) } }, { memcmp: { offset: 40, bytes: executor } }],
  });
  if (found.length !== 1) return null;
  return decodePot(found[0]!.pubkey, found[0]!.account.data);
}

async function unsigned(rpcUrl: string, payer: PublicKey, ...ixs: TransactionInstruction[]) {
  const c = new Connection(rpcUrl, 'confirmed');
  const { blockhash, lastValidBlockHeight } = await c.getLatestBlockhash('confirmed');
  const tx = new Transaction({ feePayer: payer, blockhash, lastValidBlockHeight }).add(...ixs);
  return { transactionBase64: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64'), lastValidBlockHeight };
}

/** Opens the owner's Pot on chain with these rules, or, when it is open, sets them. Paid and signed by the owner. */
export async function buildOpenOrUpdate(rpcUrl: string, owner: string, executor: string, rules: ChainRules) {
  const o = new PublicKey(owner);
  const pot = potAddress(o);
  const existing = await new Connection(rpcUrl, 'confirmed').getAccountInfo(pot);
  const ixs: TransactionInstruction[] = [];
  if (existing === null) {
    ixs.push(ix('create_pot', [
      { pubkey: o, isSigner: true, isWritable: true },
      { pubkey: pot, isSigner: false, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ], [new PublicKey(executor).toBuffer(), encodeRules(rules)]));
  } else {
    const ownerOnly = [
      { pubkey: o, isSigner: true, isWritable: false },
      { pubkey: pot, isSigner: false, isWritable: true },
    ];
    ixs.push(ix('set_rules', ownerOnly, [encodeRules(rules)]));
    const now = decodePot(pot, existing.data);
    if (now !== null && now.executor !== executor) ixs.push(ix('set_executor', ownerOnly, [new PublicKey(executor).toBuffer()]));
  }
  return { ...(await unsigned(rpcUrl, o, ...ixs)), action: existing === null ? ('open' as const) : ('update' as const), pot: pot.toBase58() };
}

async function tokenAccount(rpcUrl: string, owner: PublicKey, mint: PublicKey): Promise<PublicKey | null> {
  const r = await new Connection(rpcUrl, 'confirmed').getTokenAccountsByOwner(owner, { mint });
  return r.value[0]?.pubkey ?? null;
}

const priority = () => [ComputeBudgetProgram.setComputeUnitLimit({ units: RECORD_CU }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: RECORD_PRICE_MICRO_LAMPORTS })];

/** The Pot wallet's record of a buy that landed. Null: no Pot on chain for this wallet, or no token account. */
export async function buildRecordBuy(rpcUrl: string, executor: string, mint: string, lamportsIn: bigint, tokensIn: bigint, entryCapUsd: bigint) {
  const pot = await potByExecutor(rpcUrl, executor);
  if (pot === null) return null;
  const e = new PublicKey(executor);
  const m = new PublicKey(mint);
  const tokens = await tokenAccount(rpcUrl, e, m);
  if (tokens === null) return null;
  const potKey = new PublicKey(pot.address);
  return unsigned(rpcUrl, e, ...priority(), ix('record_buy', [
    { pubkey: e, isSigner: true, isWritable: true },
    { pubkey: potKey, isSigner: false, isWritable: true },
    { pubkey: m, isSigner: false, isWritable: false },
    { pubkey: tokens, isSigner: false, isWritable: false },
    { pubkey: positionAddress(potKey, m), isSigner: false, isWritable: true },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
  ], [u64(lamportsIn), u64(tokensIn), u64(entryCapUsd)]));
}

/** The Pot wallet's record of a take-profit rung that sold. Null: no Pot on chain for this wallet. */
export async function buildRecordSell(rpcUrl: string, executor: string, mint: string, rung: number, tokensOut: bigint, lamportsOut: bigint, capUsd: bigint) {
  const pot = await potByExecutor(rpcUrl, executor);
  if (pot === null) return null;
  const e = new PublicKey(executor);
  const potKey = new PublicKey(pot.address);
  return unsigned(rpcUrl, e, ...priority(), ix('record_sell', [
    { pubkey: e, isSigner: true, isWritable: false },
    { pubkey: potKey, isSigner: false, isWritable: true },
    { pubkey: positionAddress(potKey, new PublicKey(mint)), isSigner: false, isWritable: true },
  ], [u8(rung), u64(tokensOut), u64(lamportsOut), u64(capUsd)]));
}

/* Base58 of the 8-byte account discriminator, for the memcmp filter (web3.js takes base58 bytes). */
const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function bs58(bytes: Uint8Array): string {
  let n = BigInt('0x' + (Buffer.from(bytes).toString('hex') || '0'));
  let out = '';
  while (n > 0n) {
    out = ALPHABET[Number(n % 58n)]! + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = '1' + out;
  }
  return out;
}
