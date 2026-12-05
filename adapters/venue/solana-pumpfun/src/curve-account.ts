/**
 * A coin's bonding curve, read from the chain: the curve account's reserves, and how far along
 * the curve is — pump.fun's own measure, tokens sold out of those for sale.
 *
 * The account is read by address (for a coin on the curve, the market data source's pool
 * address is this account) and believed only if it IS one: owned by the launchpad's program and
 * carrying the curve account's eight-byte marker. Anything else is not a curve, and says so.
 *
 * ★ PROGRESS IS TOKENS SOLD, NOT SOL RAISED. A curve graduates when its real token reserve
 * reaches zero, and the launchpad shows progress as the share of the 793.1M tokens for sale that
 * have been sold. read.ts's `curveProgress` measures SOL raised against 85 SOL — the same end
 * point, a different path, and a different number on the way (a sixth of the way in tokens can
 * be a twentieth in SOL). This file is the one read straight from the account, so it measures
 * what the launchpad measures.
 *
 * ★ A CURVE NEED NOT OPEN AT THE USUAL PRICE (`curveStandingOf`; the owner, 2026-11-22, $mog 4rtPE…:
 * "we received notification for this token but theres only 4 holders"). The usual curve opens with 30
 * SOL of virtual reserve against 1,073M tokens, a market cap near 28 SOL, and its cap climbs only as
 * people pay in. A curve can be made with any virtual SOL: $mog's held 809 with 0.0115 real SOL in it
 * (81 cents), so it opened at 27 times the usual price and read $53K on every market source from its
 * first second, when it was pushed to everyone. 23 of the 468 coins pushed in the three weeks to 22
 * Nov were such curves (5 to 64 times the usual opening, none with one SOL in it). The account says
 * both things by itself: its constant (virtual SOL times virtual tokens) against the usual one is how
 * high it opened, and its real reserve is how far paid-in money has moved the price from there.
 * Neither needs a price source, so neither can be fooled by one.
 *
 * ★ THE RISE IS WHAT REAL MONEY MADE, NOT THE TOKENS SOLD. Tokens leave these curves without SOL
 * coming in: on 23 Nov $PUMP HVW8R… and $RIBBIT 5VU7g… had a sixth of
 * their tokens for sale gone, a price 30% over their opening by that count, one account left holding
 * either, and 0.000 and 0.016 SOL in the curve. So the rise is rebuilt from the real reserve alone — what the
 * curve would read had only that been paid in — and all fourteen such curves the picks held that day
 * read between 1.00000 and 1.00006.
 *
 * What breaks if changed carelessly: the layout. Eight bytes of marker, then five little-endian
 * u64s — virtual token, virtual SOL, real token, real SOL, total supply — then one byte,
 * `complete`. A field read at the wrong offset is a plausible number, not an error.
 */

/** The launchpad's program. Only an account it owns is its curve. */
export const PROGRAM_ID = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';
/** The first eight bytes of every curve account: the account type's marker. */
const MARKER = '17b7f83760d8ac60';
/** Tokens for sale on a fresh curve, in raw units (793.1M, six decimals). */
export const INITIAL_REAL_TOKEN_UNITS = 793_100_000_000_000n;

export interface CurveAccount {
  readonly virtualTokenUnits: bigint;
  readonly virtualSolLamports: bigint;
  readonly realTokenUnits: bigint;
  readonly realSolLamports: bigint;
  readonly totalSupplyUnits: bigint;
  readonly complete: boolean;
}

/** Decode one account. Null when it is not a curve: wrong owner, wrong marker, too short. */
export function readCurveAccount(data: Uint8Array, owner: string): CurveAccount | null {
  if (owner !== PROGRAM_ID || data.length < 49) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const marker = Array.from(data.subarray(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
  if (marker !== MARKER) return null;
  const u64 = (offset: number) => view.getBigUint64(offset, true);
  return {
    virtualTokenUnits: u64(8),
    virtualSolLamports: u64(16),
    realTokenUnits: u64(24),
    realSolLamports: u64(32),
    totalSupplyUnits: u64(40),
    complete: data[48] === 1,
  };
}

/** The usual curve's virtual reserves at its opening: 30 SOL against 1,073M tokens. */
const USUAL_VIRTUAL_SOL_LAMPORTS = 30_000_000_000;
const USUAL_VIRTUAL_TOKEN_UNITS = 1_073_000_000_000_000;

/** Where a curve's price stands against where it opened: both ratios, no price source in either. */
export interface CurveStanding {
  /** The price the curve opened at, in times the usual opening price (1 on the usual curve). */
  readonly openedAt: number;
  /** The price real money has made, in times the price it opened at (1: nothing was paid in). */
  readonly risen: number;
}

/**
 * How high a curve opened and how far paid-in money has moved its price since (the header). Null
 * when the curve cannot say: complete (its reserves are emptied into the pool, and it trades there),
 * an empty reserve, or more tokens for sale than a curve starts with — never a guess.
 *
 * The opening is rebuilt from what was sold: the virtual token reserve falls by exactly the tokens
 * sold, so reserve plus sold is the token reserve it opened with, and the constant over that is the
 * SOL reserve it opened with. The rise is the square of that reserve plus the real one, over it:
 * the constant-product price after exactly the real reserve was paid in.
 */
export function curveStandingOf(curve: CurveAccount): CurveStanding | null {
  if (curve.complete) return null;
  const sold = Number(INITIAL_REAL_TOKEN_UNITS - curve.realTokenUnits);
  const tokens = Number(curve.virtualTokenUnits);
  const sol = Number(curve.virtualSolLamports);
  if (sold < 0 || tokens <= 0 || sol <= 0) return null;
  const openingTokens = tokens + sold;
  const openingSol = (sol * tokens) / openingTokens;
  const openedAt = (openingSol / openingTokens) / (USUAL_VIRTUAL_SOL_LAMPORTS / USUAL_VIRTUAL_TOKEN_UNITS);
  const risen = ((openingSol + Number(curve.realSolLamports)) / openingSol) ** 2;
  return Number.isFinite(openedAt) && Number.isFinite(risen) ? { openedAt, risen } : null;
}

/**
 * The same standing from the four reserves stated in whole tokens and SOL, as the trade relay's curve
 * frames state them (chainwatch's launch book, GET /holders): the runner's unbought screen asks the
 * book instead of the chain. Null for a reserve that is not a finite, non-negative number.
 */
export function curveStandingOfWhole(r: { readonly virtualTokens: number; readonly virtualSol: number; readonly realTokens: number; readonly realSol: number }): CurveStanding | null {
  const parts = [r.virtualTokens, r.virtualSol, r.realTokens, r.realSol];
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  return curveStandingOf({
    virtualTokenUnits: BigInt(Math.round(r.virtualTokens * 1e6)),
    virtualSolLamports: BigInt(Math.round(r.virtualSol * 1e9)),
    realTokenUnits: BigInt(Math.round(r.realTokens * 1e6)),
    realSolLamports: BigInt(Math.round(r.realSol * 1e9)),
    totalSupplyUnits: 0n,
    complete: false,
  });
}

/** How far along the curve is, as a fraction: tokens sold out of those for sale. */
export function curveProgressOf(curve: CurveAccount): number {
  if (curve.complete) return 1;
  const sold = Number(INITIAL_REAL_TOKEN_UNITS - curve.realTokenUnits) / Number(INITIAL_REAL_TOKEN_UNITS);
  return sold < 0 ? 0 : sold > 1 ? 1 : sold;
}
