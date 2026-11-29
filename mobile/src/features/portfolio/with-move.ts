/**
 * A wallet read with SOL this phone just moved in or out added to it (shared/money-moves.ts): the SOL balance, the total
 * in SOL and the total in dollars, at the read's own rate (its dollars over its SOL), so the Wallet's value and cash move
 * the moment the network takes a pot deposit or withdrawal. Pure, so it is tested.
 *
 * ★ NOTHING IS INVENTED. A read with no dollars or no SOL total keeps those unknown; a balance that would go below zero
 * stays at zero, never negative; with nothing pending the read is returned as it is.
 */

import type { Portfolio } from '../../shared/api/index.ts';

const LAMPORTS = 1_000_000_000;

export function withMove(p: Portfolio | null, deltaLamports: number): Portfolio | null {
  if (p === null || p.kind !== 'read' || deltaLamports === 0) return p;
  const sol = deltaLamports / LAMPORTS;
  const rate = p.totalUsd.known && p.totalSol.known && p.totalSol.amount > 0 ? p.totalUsd.amount / p.totalSol.amount : null;
  return {
    ...p,
    solBalance: p.solBalance.known ? { known: true, amount: Math.max(0, p.solBalance.amount + sol) } : p.solBalance,
    totalSol: p.totalSol.known ? { known: true, amount: Math.max(0, p.totalSol.amount + sol) } : p.totalSol,
    totalUsd: p.totalUsd.known && rate !== null ? { known: true, amount: Math.max(0, p.totalUsd.amount + sol * rate) } : p.totalUsd,
  };
}
