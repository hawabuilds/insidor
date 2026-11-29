/**
 * The pot's words and numbers (PotScreen.tsx): a take-profit rung as "2x" or "+60%", whether a set
 * of rungs can be saved, the one-line summary of them, a position's multiple and the SOL it has
 * given back, and each buy's and sell's state in plain words. Apart from the screen so `node --test`
 * holds them, and so no number is compared inside a component.
 *
 * ★ FACTS, NEVER FILLERS. A multiple needs both caps; a profit needs the position to be closed
 * (every coin bought has been sold), because the SOL an unsold coin would bring is not known until
 * it is sold. Either missing is null here and a dash on screen, never 0.
 *
 * What breaks if changed carelessly: a percent rung is a GAIN ("+60%" is 1.6x), not a price, and
 * the rungs are compared by the multiple they stand for, so "2x" and "+100%" are the same rung.
 * Lamports are whole numbers throughout; SOL is shown from them, never rounded up.
 */

import { compactMoney } from '../../shared/format/number.ts';
import type { BuyOutcome, PotChoices, PotPosition, PotSell, Rung, RungKind } from '../../shared/pot.ts';
import { solOf } from '../autobuy/format.ts';

export { solOf };

const LAMPORTS = 1_000_000_000;
const WHOLE = 100;

/**
 * What a withdrawal leaves in the pot for the network's fee: about 0.000005 SOL a signature, and
 * a wallet emptied below its rent floor is refused by the network, so a little is kept back.
 */
export const KEEP_FOR_FEES_LAMPORTS = 1_000_000;

/** The multiple a rung stands for: 2x is 2, +60% is 1.6. */
export function levelOf(r: Pick<Rung, 'kind' | 'at'>): number {
  return r.kind === 'x' ? r.at : 1 + r.at / WHOLE;
}

/** "2x", "2.5x", "+60%". */
export function rungLabel(r: Pick<Rung, 'kind' | 'at'>): string {
  return r.kind === 'x' ? `${trim(r.at)}x` : `+${trim(r.at)}%`;
}

const trim = (n: number): string => String(Math.round(n * 100) / 100);

/** The rungs lowest first, as the server sells them. */
export function orderedRungs(rungs: readonly Rung[]): Rung[] {
  return [...rungs].sort((a, b) => levelOf(a) - levelOf(b));
}

/** How much of what was bought the rungs sell, in percent. */
export function soldShare(rungs: readonly Rung[]): number {
  return rungs.reduce((t, r) => t + r.sellPct, 0);
}

/** Why these rungs cannot be saved, in words the person can act on; null when they can. */
export function rungProblem(rungs: readonly Rung[], c: Pick<PotChoices, 'maxRungs' | 'rungX' | 'rungPct'>): string | null {
  if (rungs.length > c.maxRungs) return `At most ${c.maxRungs} take-profit steps.`;
  for (const r of rungs) {
    const b = r.kind === 'x' ? c.rungX : c.rungPct;
    if (!Number.isFinite(r.at) || r.at < b.min || r.at > b.max) return r.kind === 'x' ? `A multiple must be between ${trim(b.min)}x and ${trim(b.max)}x.` : `A gain must be between +${trim(b.min)}% and +${trim(b.max)}%.`;
    if (!Number.isInteger(r.sellPct) || r.sellPct < 1 || r.sellPct > WHOLE) return 'Each step sells between 1% and 100%.';
  }
  const levels = rungs.map(levelOf).sort((a, b) => a - b);
  if (levels.some((l, i) => i > 0 && Math.abs(l - (levels[i - 1] ?? 0)) < 1e-9)) return 'Two steps sell at the same price.';
  if (soldShare(rungs) > WHOLE) return `The steps sell ${soldShare(rungs)}% in all. Make it 100% or less.`;
  return null;
}

/** "Sell 50% at 2x, rest at 5x"; "Sell 25% at 2x, keep 75%"; with no rungs, held until you sell. */
export function rungsSummary(rungs: readonly Rung[]): string {
  if (rungs.length === 0) return 'No take-profit: coins are kept until you sell them.';
  const sorted = orderedRungs(rungs);
  const total = soldShare(sorted);
  const parts = sorted.map((r, i) => (i === sorted.length - 1 && i > 0 && total === WHOLE ? `rest at ${rungLabel(r)}` : `${r.sellPct}% at ${rungLabel(r)}`));
  const kept = WHOLE - total;
  return `Sell ${parts.join(', ')}${kept > 0 ? `, keep ${kept}%` : ''}`;
}

/** A new rung for the editor: one step above the highest so far, selling what is left (at least 1%). */
export function nextRung(rungs: readonly Rung[], c: Pick<PotChoices, 'rungX'>): Rung {
  const top = rungs.length === 0 ? 1 : Math.max(...rungs.map(levelOf));
  const at = Math.min(c.rungX.max, Math.max(c.rungX.min, Math.ceil(top) + 1));
  return { kind: 'x', at, sellPct: Math.max(1, WHOLE - soldShare(rungs)) };
}

/** The same rung written the other way: 2x is +100%, +60% is 1.6x. */
export function flipRung(r: Rung): Rung {
  return r.kind === 'x' ? { kind: 'pct', at: Math.round((r.at - 1) * WHOLE), sellPct: r.sellPct } : { kind: 'x', at: Math.round(levelOf(r) * 100) / 100, sellPct: r.sellPct };
}

/** What a typed rung value reads as, or null when it is not a number. */
export function rungValue(text: string, kind: RungKind): number | null {
  const n = Number(text.replace(/[x%+\s]/gi, ''));
  return text.trim() === '' || !Number.isFinite(n) ? null : kind === 'pct' ? Math.round(n) : n;
}

/** SOL typed by the person, as whole lamports; null when it is not an amount. Never rounded up. */
export function lamportsOf(text: string): number | null {
  const t = text.trim();
  if (!/^\d*\.?\d*$/.test(t) || t === '' || t === '.') return null;
  const [whole = '', frac = ''] = t.split('.');
  const lamports = Number(whole === '' ? 0 : whole) * LAMPORTS + Number((frac + '000000000').slice(0, 9));
  return Number.isSafeInteger(lamports) ? lamports : null;
}

/** Why an amount per buy cannot be used; null when it can. */
export function amountProblem(lamports: number | null, c: Pick<PotChoices, 'minLamports' | 'maxLamports'>): string | null {
  if (lamports === null) return 'Type an amount in SOL.';
  if (lamports < c.minLamports) return `At least ${solOf(c.minLamports)} SOL a buy.`;
  if (lamports > c.maxLamports) return `At most ${solOf(c.maxLamports)} SOL a buy.`;
  return null;
}

/** The plain SOL a pot keeps for network fees and new coin accounts; every other lamport is wrapped, which is what it trades with. */
export const FEE_RESERVE_LAMPORTS = 50_000_000;

/**
 * How much of a deposit arrives wrapped: all of it but what tops the pot's plain SOL up to FEE_RESERVE_LAMPORTS. Plain SOL not
 * read is taken as none, so the reserve is topped up rather than starved.
 */
export function depositWrapLamports(amount: number, potNative: number | null): number {
  const topUp = Math.max(0, FEE_RESERVE_LAMPORTS - (potNative ?? 0));
  return Math.max(0, amount - topUp);
}

/** The most "Withdraw all" can take: the balance less what is kept for the fee; null when that is nothing. */
export function withdrawAllLamports(balance: number): number | null {
  const left = balance - KEEP_FOR_FEES_LAMPORTS;
  return left > 0 ? left : null;
}

/** "$48K", "$1.24M". */
export function capText(usd: number): string {
  return `$${compactMoney(usd)}`;
}

/** How many times the entry cap the coin is at now; null when either is unknown. */
export function multipleOf(p: Pick<PotPosition, 'entryCapUsd' | 'capUsd'>): number | null {
  return p.entryCapUsd === null || p.capUsd === null || p.entryCapUsd <= 0 ? null : p.capUsd / p.entryCapUsd;
}

/**
 * What one buy has made, as a multiple of the SOL put in: the SOL its sells brought back, plus the part
 * still held at the coin's cap now against its cap when bought. A buy that made 3x and was sold out shows
 * 3.3x, never the coin's own fall since (the owner, 2026-11-28: a sold $KITT read "0.04x" in red). Null
 * when a part is still held and the coin has no recent price, or nothing is known of the amount put in.
 */
export function resultOf(p: Pick<PotPosition, 'entryCapUsd' | 'capUsd' | 'lamportsIn' | 'sells'>, rungs: readonly Pick<Rung, 'sellPct'>[]): number | null {
  if (p.lamportsIn === null || p.lamportsIn <= 0) return null;
  const sold = landed(p.sells);
  const back = sold.reduce((sum, x) => sum + (x.lamportsOut ?? 0), 0);
  const soldPct = soldPctOf(p, rungs);
  const held = 1 - soldPct / 100;
  if (held <= 0) return back / p.lamportsIn;
  const m = multipleOf(p);
  return m === null ? null : back / p.lamportsIn + held * m;
}

/**
 * What every buy together has made, in lamports: each buy's result (`resultOf`) less what went in. A buy
 * with no known result (a part held with no recent price) is counted in `unknown` and left out, never
 * scored as nothing.
 */
export function totalMade(positions: readonly PotPosition[], rungs: readonly Pick<Rung, 'sellPct'>[]): { lamports: number; buys: number; unknown: number } {
  let lamports = 0;
  let buys = 0;
  let unknown = 0;
  for (const p of positions) {
    if (!isBought(p.outcome) || p.lamportsIn === null) continue;
    const r = resultOf(p, rungs);
    if (r === null) unknown += 1;
    else {
      buys += 1;
      lamports += Math.round((r - 1) * p.lamportsIn);
    }
  }
  return { lamports, buys, unknown };
}

/** The share of a buy its landed sells have sold, in percent of what was bought (0-100). */
/** The sell step a position closed by its owner is recorded at (services/notify pot.ts CLOSE_RUNG): everything sold at once. */
export const CLOSE_RUNG = 9;

/** Closed by its owner: a landed close sold everything that was left. */
export const closedByYou = (p: Pick<PotPosition, 'sells'>): boolean => landed(p.sells).some((x) => x.rung === CLOSE_RUNG);

export function soldPctOf(p: Pick<PotPosition, 'sells'>, rungs: readonly Pick<Rung, 'sellPct'>[]): number {
  if (closedByYou(p)) return 100;
  return Math.min(100, landed(p.sells).reduce((sum, x) => sum + (rungs[x.rung]?.sellPct ?? 0), 0));
}

/** Still held: bought and not yet sold out. A buy not made, or one sold out, is closed. */
export function isOpen(p: Pick<PotPosition, 'outcome' | 'sells'>, rungs: readonly Pick<Rung, 'sellPct'>[]): boolean {
  return isBought(p.outcome) && soldPctOf(p, rungs) < 100;
}

/** A coin row's status in words: what was sold, or the next target it waits for. */
export function statusWords(p: Pick<PotPosition, 'outcome' | 'sells' | 'why'>, rungs: readonly Rung[]): string {
  if (!isBought(p.outcome)) return p.why ?? buyWords(p.outcome);
  if (closedByYou(p)) return 'Closed by you';
  const sold = new Set(landed(p.sells).map((x) => x.rung));
  const done = rungs.filter((_, i) => sold.has(i));
  const next = rungs.find((_, i) => !sold.has(i));
  if (done.length === 0) return next === undefined ? 'Held' : `Waiting for ${rungLabel(next)}`;
  if (next === undefined) return `Sold at ${done.map(rungLabel).join(' and ')}`;
  return `Sold ${done.reduce((a, r) => a + r.sellPct, 0)}% at ${done.map(rungLabel).join(', ')}`;
}

/**
 * What the pot has made over time, as points [ms, lamports]: SOL out at each buy, SOL back at each
 * landed sell, and at `now` the whole result (what is still held at its price now). From the pot's own
 * buys and sells only, so the line is a record, never an estimate between them.
 */
export function madeLine(positions: readonly PotPosition[], rungs: readonly Pick<Rung, 'sellPct'>[], now: number): readonly (readonly [number, number])[] {
  const events: [number, number][] = [];
  for (const p of positions) {
    if (!isBought(p.outcome) || p.lamportsIn === null) continue;
    events.push([p.boughtAt, -p.lamportsIn]);
    for (const x of landed(p.sells)) events.push([x.at, x.lamportsOut ?? 0]);
  }
  if (events.length === 0) return [];
  events.sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [[events[0]![0], 0]];
  let cash = 0;
  for (const [t, d] of events) {
    cash += d;
    out.push([t, cash]);
  }
  const total = totalMade(positions, rungs);
  out.push([Math.max(now, out[out.length - 1]![0]), total.lamports]);
  return out;
}

/** "2.4x", "0.62x". */
export function multipleText(m: number): string {
  return `${m >= 10 ? Math.round(m) : m.toFixed(2).replace(/0$/, '')}x`;
}

/** The sells that landed. */
const landed = (sells: readonly PotSell[]): PotSell[] => sells.filter((s) => s.outcome === 'sold');

/** SOL back from sells that landed, in lamports; null when nothing has been sold, or a landed sell did not say. */
export function lamportsBack(p: Pick<PotPosition, 'sells'>): number | null {
  const sold = landed(p.sells);
  if (sold.length === 0 || sold.some((s) => s.lamportsOut === null)) return null;
  return sold.reduce((t, s) => t + (s.lamportsOut ?? 0), 0);
}

const big = (s: string | null): bigint | null => {
  try {
    return s === null ? null : BigInt(s);
  } catch {
    return null;
  }
};

/** Whether every coin bought has been sold; null when the counts are not known. */
export function closed(p: Pick<PotPosition, 'tokensIn' | 'sells'>): boolean | null {
  const bought = big(p.tokensIn);
  if (bought === null) return null;
  let sold = 0n;
  for (const s of landed(p.sells)) {
    const t = big(s.tokens);
    if (t === null) return null;
    sold += t;
  }
  return sold >= bought;
}

/** Profit or loss in lamports, once the position is closed; null while any of it is unsold or unknown. */
export function profitLamports(p: Pick<PotPosition, 'lamportsIn' | 'tokensIn' | 'sells'>): number | null {
  const back = lamportsBack(p);
  if (p.lamportsIn === null || back === null || closed(p) !== true) return null;
  return back - p.lamportsIn;
}

/** "+0.012 SOL", "-0.004 SOL". */
export function signedSol(lamports: number): string {
  return `${lamports >= 0 ? '+' : '-'}${solOf(Math.abs(lamports))} SOL`;
}

/** Bought, being bought, a test buy, or not bought: the line's state in words. */
export function buyWords(outcome: BuyOutcome): string {
  switch (outcome) {
    case 'held':
      return 'Bought';
    case 'claimed':
      return 'Buying';
    case 'sent':
      return 'Sent, waiting to land';
    case 'dry':
      return 'Test buy, nothing sent';
    case 'skipped':
      return 'Not bought';
    default:
      return 'Buy failed';
  }
}

/** Whether a line is a buy that happened (or is happening), rather than one that did not. */
export function isBought(outcome: BuyOutcome): boolean {
  return outcome === 'held' || outcome === 'claimed' || outcome === 'sent' || outcome === 'dry';
}

/** One rung's state on a position: waiting for its price, selling, sold with the SOL it brought, or failed. */
export function sellWords(rung: Rung, sell: PotSell | null): { readonly text: string; readonly tone: 'wait' | 'done' | 'bad' } {
  const at = rungLabel(rung);
  if (sell === null) return { text: `${rung.sellPct}% at ${at}, waiting`, tone: 'wait' };
  switch (sell.outcome) {
    case 'sold':
      return { text: `Sold ${rung.sellPct}% at ${at}${sell.lamportsOut === null ? '' : ` for ${solOf(sell.lamportsOut)} SOL`}`, tone: 'done' };
    case 'dry':
      return { text: `${rung.sellPct}% at ${at}, test sell, nothing sent`, tone: 'done' };
    case 'failed':
      return { text: `${rung.sellPct}% at ${at} failed${sell.why === null ? '' : `: ${sell.why}`}`, tone: 'bad' };
    default:
      return { text: `Selling ${rung.sellPct}% at ${at}`, tone: 'wait' };
  }
}
