/**
 * A MEMBER'S WHOLE RESULT ON ONE COIN, EVERY ROUND (the owner, 2026-12-11: "I already made profit on $TWO, I just
 * re-entered — how do we get the catches section to show your total P/L on that coin").
 *
 * A holding's gain (wallet.ts `profitOf`) is the position held NOW: what it is worth against what it cost. A member who
 * bought, sold at 37x and bought back in sees only the new round, +6%, and the 37x is gone from the profile. The total
 * is every landed trade on the coin in our record: what the sells returned, plus what is held now, minus everything the
 * buys paid. It is shown only where a sell happened; with none it is the holding's gain and adds nothing.
 *
 * Its own file because the holding's gain is a shared rule (adapters/chain/portfolio, the phone, notify) and this is a
 * second, different question about the same trades; folding it in there would change every caller's gain.
 *
 *   realized   per coin, at average cost as the holding's gain counts it: each sell's SOL against the cost of the
 *              coins it sold. A sell of more coins than the record shows bought counts only the covered part, and
 *              the answer is marked partial — the same honesty as the holding's gain.
 *   spent      every buy's SOL: the cost a total percentage is measured against.
 *
 * What breaks if changed carelessly: the order. Trades must be replayed oldest first; a sell read before the buy it
 * sold from has no cost to stand on and would count its whole return as profit.
 */

import type { Profit, Trade } from '@insidor/chain-portfolio';

export interface CoinRounds {
  /** SOL the sells returned, net of the cost of what they sold. */
  readonly realizedSol: number;
  /** SOL every buy paid. */
  readonly spentSol: number;
  /** True when at least one sell landed. */
  readonly sold: boolean;
  /** A sell exceeded what the record shows bought: the realized part is measured on what is covered. */
  readonly partial: boolean;
}

/** Per coin, its realized result and total spend over every trade in `trades` (any order). */
export function roundsOf(trades: readonly Trade[]): ReadonlyMap<string, CoinRounds> {
  const book = new Map<string, { qty: number; cost: number; realized: number; spent: number; sold: boolean; partial: boolean }>();
  for (const t of [...trades].sort((a, b) => a.at - b.at)) {
    const b = book.get(t.mint) ?? { qty: 0, cost: 0, realized: 0, spent: 0, sold: false, partial: false };
    if (t.side === 'buy') {
      b.qty += t.amount;
      b.cost += t.sol;
      b.spent += t.sol;
    } else {
      b.sold = true;
      const covered = Math.min(t.amount, b.qty);
      if (t.amount > covered * (1 + 1e-9)) b.partial = true;
      if (covered > 0) {
        const basis = b.cost * (covered / b.qty);
        b.realized += t.sol * (covered / t.amount) - basis;
        b.cost -= basis;
        b.qty -= covered;
      }
    }
    book.set(t.mint, b);
  }
  return new Map([...book].map(([mint, b]) => [mint, { realizedSol: b.realized, spentSol: b.spent, sold: b.sold, partial: b.partial }]));
}

type Measured = { readonly v: number } | { readonly v: null; readonly why: string };

/**
 * The total on the wire, beside the holding's gain: the realized result plus the held position's gain, as a share of
 * all the SOL spent on the coin. Null — nothing to add — when no sell landed, nothing was spent, or the held part's
 * gain is unknown (a total missing its open half would be a claim).
 */
export function totalWire(rounds: CoinRounds | undefined, held: Profit, solUsd: number | null) {
  if (rounds === undefined || !rounds.sold || !(rounds.spentSol > 0) || held.kind !== 'known') return null;
  const sol = rounds.realizedSol + held.sol;
  const usd: Measured = solUsd === null || !Number.isFinite(sol * solUsd) ? { v: null, why: 'no_market' } : { v: sol * solUsd };
  return { kind: 'known', sol, costSol: rounds.spentSol, pct: (sol / rounds.spentSol) * 100, usd, partial: rounds.partial || held.partial } as const;
}
