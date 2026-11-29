/**
 * THE INSIDOR POT PROGRAM'S CLIENT: builds its instructions and reads its accounts with nothing but
 * @solana/web3.js, so the services that trade for the Pot can record into it without an extra SDK.
 *
 * Instructions are Anchor's wire format: an 8-byte discriminator, sha256("global:<name>")[0..8],
 * then the arguments in Borsh order. Accounts are the same: sha256("account:<Name>")[0..8], then
 * the fields in declaration order. Both follow programs/insidor-pot/src/lib.rs exactly.
 *
 * What breaks if changed carelessly: an argument or field out of order here still sends and decodes,
 * and silently means something else. Change lib.rs and this file together, and run the tests.
 */

import { createHash } from 'node:crypto';

import { PublicKey, SystemProgram, TransactionInstruction, type Connection } from '@solana/web3.js';

export const MAX_RUNGS = 4;

export interface Rung {
  /** The multiple of the entry cap that triggers it, in basis points: 15_000 is 1.5x, 16_000 is +60%. */
  readonly targetBps: number;
  /** Percent of what was bought this rung sells. */
  readonly sellPct: number;
}

export interface Rules {
  readonly buyLamports: bigint;
  readonly perDay: number;
  readonly rungs: readonly Rung[];
}

const disc = (kind: 'global' | 'account', name: string): Buffer => createHash('sha256').update(`${kind}:${name}`).digest().subarray(0, 8);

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

export function encodeRules(r: Rules): Buffer {
  const rungs = [...r.rungs];
  while (rungs.length < MAX_RUNGS) rungs.push({ targetBps: 0, sellPct: 0 });
  return Buffer.concat([u64(r.buyLamports), u8(r.perDay), u8(r.rungs.length), ...rungs.map((x) => Buffer.concat([u32(x.targetBps), u8(x.sellPct)]))]);
}

export const potAddress = (programId: PublicKey, owner: PublicKey) => PublicKey.findProgramAddressSync([Buffer.from('pot'), owner.toBuffer()], programId)[0];
export const positionAddress = (programId: PublicKey, pot: PublicKey, mint: PublicKey) =>
  PublicKey.findProgramAddressSync([Buffer.from('position'), pot.toBuffer(), mint.toBuffer()], programId)[0];

const ix = (programId: PublicKey, name: string, keys: TransactionInstruction['keys'], args: Buffer[] = []) =>
  new TransactionInstruction({ programId, keys, data: Buffer.concat([disc('global', name), ...args]) });

export function createPot(programId: PublicKey, owner: PublicKey, executor: PublicKey, rules: Rules) {
  return ix(
    programId,
    'create_pot',
    [
      { pubkey: owner, isSigner: true, isWritable: true },
      { pubkey: potAddress(programId, owner), isSigner: false, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    [executor.toBuffer(), encodeRules(rules)],
  );
}

const ownerOnly = (programId: PublicKey, owner: PublicKey) => [
  { pubkey: owner, isSigner: true, isWritable: false },
  { pubkey: potAddress(programId, owner), isSigner: false, isWritable: true },
];

export const setRules = (programId: PublicKey, owner: PublicKey, rules: Rules) => ix(programId, 'set_rules', ownerOnly(programId, owner), [encodeRules(rules)]);
export const setOn = (programId: PublicKey, owner: PublicKey, on: boolean) => ix(programId, 'set_on', ownerOnly(programId, owner), [u8(on ? 1 : 0)]);
export const setExecutor = (programId: PublicKey, owner: PublicKey, executor: PublicKey) => ix(programId, 'set_executor', ownerOnly(programId, owner), [executor.toBuffer()]);

export function recordBuy(
  programId: PublicKey,
  a: { owner: PublicKey; executor: PublicKey; mint: PublicKey; tokens: PublicKey },
  lamportsIn: bigint,
  tokensIn: bigint,
  entryCapUsd: bigint,
) {
  const pot = potAddress(programId, a.owner);
  return ix(
    programId,
    'record_buy',
    [
      { pubkey: a.executor, isSigner: true, isWritable: true },
      { pubkey: pot, isSigner: false, isWritable: true },
      { pubkey: a.mint, isSigner: false, isWritable: false },
      { pubkey: a.tokens, isSigner: false, isWritable: false },
      { pubkey: positionAddress(programId, pot, a.mint), isSigner: false, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    [u64(lamportsIn), u64(tokensIn), u64(entryCapUsd)],
  );
}

export function recordSell(
  programId: PublicKey,
  a: { owner: PublicKey; executor: PublicKey; mint: PublicKey },
  rung: number,
  tokensOut: bigint,
  lamportsOut: bigint,
  capUsd: bigint,
) {
  const pot = potAddress(programId, a.owner);
  return ix(
    programId,
    'record_sell',
    [
      { pubkey: a.executor, isSigner: true, isWritable: false },
      { pubkey: pot, isSigner: false, isWritable: true },
      { pubkey: positionAddress(programId, pot, a.mint), isSigner: false, isWritable: true },
    ],
    [u8(rung), u64(tokensOut), u64(lamportsOut), u64(capUsd)],
  );
}

export function closePosition(programId: PublicKey, owner: PublicKey, mint: PublicKey) {
  const pot = potAddress(programId, owner);
  return ix(programId, 'close_position', [
    { pubkey: owner, isSigner: true, isWritable: true },
    { pubkey: pot, isSigner: false, isWritable: false },
    { pubkey: positionAddress(programId, pot, mint), isSigner: false, isWritable: true },
  ]);
}

class Reader {
  o = 8;
  readonly b: Buffer;
  constructor(b: Buffer) {
    this.b = b;
  }
  key() {
    const k = new PublicKey(this.b.subarray(this.o, this.o + 32));
    this.o += 32;
    return k;
  }
  u8() {
    return this.b[this.o++]!;
  }
  u32() {
    const v = this.b.readUInt32LE(this.o);
    this.o += 4;
    return v;
  }
  u64() {
    const v = this.b.readBigUInt64LE(this.o);
    this.o += 8;
    return v;
  }
  i64() {
    const v = this.b.readBigInt64LE(this.o);
    this.o += 8;
    return v;
  }
  rules(): Rules & { rungSlots: Rung[] } {
    const buyLamports = this.u64();
    const perDay = this.u8();
    const n = this.u8();
    const rungSlots = Array.from({ length: MAX_RUNGS }, () => ({ targetBps: this.u32(), sellPct: this.u8() }));
    return { buyLamports, perDay, rungs: rungSlots.slice(0, n), rungSlots };
  }
}

function checked(data: Buffer, name: string): Reader {
  if (!data.subarray(0, 8).equals(disc('account', name))) throw new Error(`not a ${name} account`);
  return new Reader(data);
}

export function decodePot(data: Buffer) {
  const r = checked(data, 'Pot');
  return { owner: r.key(), executor: r.key(), rules: r.rules(), isOn: r.u8() === 1, day: r.i64(), boughtToday: r.u8(), buys: r.u32(), sells: r.u32() };
}

export function decodePosition(data: Buffer) {
  const r = checked(data, 'Position');
  const head = { pot: r.key(), mint: r.key(), boughtAt: r.i64(), lamportsIn: r.u64(), tokensIn: r.u64(), tokensLeft: r.u64(), lamportsOut: r.u64(), entryCapUsd: r.u64() };
  const rungs = Array.from({ length: MAX_RUNGS }, () => ({ targetBps: r.u32(), sellPct: r.u8() }));
  const rungCount = r.u8();
  return { ...head, rungs: rungs.slice(0, rungCount), soldMask: r.u8() };
}

export async function readPot(c: Connection, programId: PublicKey, owner: PublicKey) {
  const a = await c.getAccountInfo(potAddress(programId, owner), 'confirmed');
  return a === null ? null : decodePot(a.data);
}

export async function readPosition(c: Connection, programId: PublicKey, owner: PublicKey, mint: PublicKey) {
  const a = await c.getAccountInfo(positionAddress(programId, potAddress(programId, owner), mint), 'confirmed');
  return a === null ? null : decodePosition(a.data);
}

/** "1.5x" → 15_000; "+60%" → 16_000. The app's two ways of saying a target, in the program's unit. */
export function targetBps(t: string): number {
  const x = /^(\d+(?:\.\d+)?)x$/i.exec(t.trim());
  if (x) return Math.round(Number(x[1]) * 10_000);
  const p = /^\+?(\d+(?:\.\d+)?)%$/.exec(t.trim());
  if (p) return 10_000 + Math.round(Number(p[1]) * 100);
  throw new Error(`not a target: ${t}`);
}
