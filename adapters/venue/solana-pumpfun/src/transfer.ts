/**
 * SEND: SOL or a coin from the person's wallet to an address they typed, as an UNSIGNED
 * transaction. Ported from the shape of Trador's send, cut to SOL and launchpad coins.
 *
 * Its own module beside curve-trade.ts, for the same reason: it loads the chain library, which
 * only the trade service needs.
 *
 * ★ THE RECIPIENT'S COIN ACCOUNT IS CREATED IF IT IS MISSING, AND THE SENDER PAYS ITS RENT. That
 * is what a wallet does when sending a coin to someone who never held it, and it is why a coin
 * send costs ~0.002 SOL more than the coin; the simulation shows the person before they sign.
 *
 * Nothing here signs or sends.
 */

import { createAssociatedTokenAccountIdempotentInstruction, createCloseAccountInstruction, createSyncNativeInstruction, createTransferCheckedInstruction, getAssociatedTokenAddressSync, NATIVE_MINT, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { Connection, PublicKey, SystemProgram, TransactionMessage, VersionedTransaction, type TransactionInstruction } from '@solana/web3.js';

export interface TransferRequest {
  readonly from: string;
  readonly to: string;
  /** Null: SOL. Otherwise the coin's address. */
  readonly mint: string | null;
  /** Base units: lamports for SOL, the coin's units otherwise. */
  readonly amount: bigint;
  /**
   * SOL only: this many of `amount`'s lamports arrive WRAPPED, in the receiver's wrapped-SOL account (made if
   * missing, paid by the sender). A pot's deposit (the owner, 2026-11-28): a pool only takes wrapped SOL, and the
   * pot's signer may not wrap (its policy cannot allow SyncNative alone), so the deposit wraps for it, under the
   * sender's own signature. Anyone may sync a wrapped-SOL account, so the receiver signs nothing.
   */
  readonly wrapLamports?: bigint;
  /** SOL only: close the sender's wrapped-SOL account into the sender first, so a pot's withdrawal takes its wrapped SOL too. */
  readonly unwrapFirst?: boolean;
}

/** A wallet's wrapped-SOL account: where a pot keeps the SOL it spends on coins already on a pool. */
export const wrappedSolAccount = (owner: string): string => getAssociatedTokenAddressSync(NATIVE_MINT, new PublicKey(owner), true, TOKEN_PROGRAM_ID).toBase58();

export async function buildTransfer(rpcUrl: string, r: TransferRequest): Promise<{ readonly transactionBase64: string; readonly lastValidBlockHeight: number }> {
  const connection = new Connection(rpcUrl, 'confirmed');
  const from = new PublicKey(r.from);
  const to = new PublicKey(r.to);
  let instructions: TransactionInstruction[];
  if (r.mint === null) {
    const wrap = r.wrapLamports ?? 0n;
    if (wrap < 0n || wrap > r.amount) throw new Error('The wrapped part is more than the amount.');
    instructions = [];
    if (r.unwrapFirst === true) {
      const own = getAssociatedTokenAddressSync(NATIVE_MINT, from, true, TOKEN_PROGRAM_ID);
      if ((await connection.getAccountInfo(own)) !== null) instructions.push(createCloseAccountInstruction(own, from, from, [], TOKEN_PROGRAM_ID));
    }
    if (wrap > 0n) {
      const target = getAssociatedTokenAddressSync(NATIVE_MINT, to, true, TOKEN_PROGRAM_ID);
      instructions.push(
        createAssociatedTokenAccountIdempotentInstruction(from, target, to, NATIVE_MINT, TOKEN_PROGRAM_ID),
        SystemProgram.transfer({ fromPubkey: from, toPubkey: target, lamports: wrap }),
        createSyncNativeInstruction(target, TOKEN_PROGRAM_ID),
      );
    }
    /* A wallet wrapping its own SOL sends nothing to itself beside the wrap. */
    if (r.amount - wrap > 0n && r.from !== r.to) instructions.push(SystemProgram.transfer({ fromPubkey: from, toPubkey: to, lamports: r.amount - wrap }));
  } else {
    const mint = new PublicKey(r.mint);
    const info = await connection.getParsedAccountInfo(mint);
    const owner = info.value?.owner;
    const data = info.value?.data;
    const decimals = data !== undefined && 'parsed' in data ? (data.parsed as { info?: { decimals?: number } }).info?.decimals : undefined;
    if (owner === undefined || decimals === undefined) throw new Error('This coin could not be read from the chain.');
    const source = getAssociatedTokenAddressSync(mint, from, false, owner);
    const target = getAssociatedTokenAddressSync(mint, to, true, owner);
    instructions = [
      createAssociatedTokenAccountIdempotentInstruction(from, target, to, mint, owner),
      createTransferCheckedInstruction(source, mint, target, from, r.amount, decimals, [], owner),
    ];
  }
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('confirmed');
  const message = new TransactionMessage({ payerKey: from, recentBlockhash: blockhash, instructions }).compileToV0Message();
  return { transactionBase64: Buffer.from(new VersionedTransaction(message).serialize()).toString('base64'), lastValidBlockHeight };
}
