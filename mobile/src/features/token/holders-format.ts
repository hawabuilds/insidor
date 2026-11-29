/**
 * A share of a coin's supply as the Info tab prints it (HoldersCard.tsx, InfoPanel.tsx), and the one
 * change of base the tab makes (`outsidePools`). Its own file so `node --test` reads the rules without
 * the component.
 *
 * What breaks if changed carelessly: the wire's shares are fractions of the supply (0 to 1). Printing
 * one as it comes shows "0.15%" for fifteen percent.
 */

import { known, pending, type Measured } from '../../shared/format/measure.ts';
import { pendingRendered, value, type Rendered } from '../../shared/format/rendered.ts';

/** "15%", "5.2%", "<0.1%"; an unknown as its dash with its reason. Pure. */
export function sharePercent(m: Measured): Rendered {
  if (!m.known) return pendingRendered(m.pending);
  const pct = m.amount * 100;
  if (pct > 0 && pct < 0.1) return value('<0.1%');
  return value(`${pct >= 10 ? pct.toFixed(0) : pct.toFixed(1)}%`);
}

/** "21.7%", "100%", "0%", "<0.1%": a share to one place, for the tab's summary. An unknown as its dash. Pure. */
export function shareTenth(m: Measured): Rendered {
  if (!m.known) return pendingRendered(m.pending);
  const pct = m.amount * 100;
  if (pct === 0) return value('0%');
  if (pct < 0.1) return value('<0.1%');
  return value(pct >= 99.95 ? '100%' : `${pct.toFixed(1)}%`);
}

/** "2.94%", "0%", "<0.01%": a share to two places, for a holder's row. An unknown as its dash. Pure. */
export function shareHundredth(m: Measured): Rendered {
  if (!m.known) return pendingRendered(m.pending);
  const pct = m.amount * 100;
  if (pct === 0) return value('0%');
  return value(pct < 0.01 ? '<0.01%' : `${pct.toFixed(2)}%`);
}

/**
 * A holding as a share of the tokens OUTSIDE pools and curves (the owner, 2026-11-24: "13% is the pool so
 * you should ignore"): the same base Organic is on, so organic, dev, bundle and snipers add up to 100%.
 * Unknown when either part is, and when the pools hold everything (nothing is left to take a share of). Pure.
 */
export function outsidePools(holds: Measured, pools: Measured): Measured {
  if (!holds.known) return holds;
  if (!pools.known) return pools;
  const outside = 1 - pools.amount;
  if (!(outside > 0)) return pending('not_reported');
  return known(Math.min(1, holds.amount / outside));
}

/** SOL in a wallet as "116 SOL", "10.7 SOL", "0.3 SOL"; an unknown as its dash. Pure. */
export function solAmount(m: Measured): Rendered {
  if (!m.known) return pendingRendered(m.pending);
  const v = m.amount;
  return value(`${v >= 100 ? v.toFixed(0) : v >= 0.05 || v === 0 ? v.toFixed(1) : '<0.1'} SOL`);
}
