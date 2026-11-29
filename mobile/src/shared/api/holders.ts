/**
 * A COIN'S HOLDERS, AS THE READ SERVICE SENDS THEM (GET /coin/:id/holders, services/read coin-holders.ts):
 * the twenty largest, named where the chain says what they are; the launch bundle, the snipers and the
 * dev, each as bought against held now; and the first twenty buyers with their SOL.
 * For the token page's Info tab (features/token/HoldersCard.tsx).
 *
 * Every share is a fraction of the supply (0 to 1) or an honest unknown. A launch whose first block was
 * not watched has no bundle to show, and says so (`kind: 'not_recorded'`), never a bundle of 0.
 *
 * A wallet somebody has named carries that name as `label` (an exchange, a fund, a known trader); the
 * address stays on the row beside it.
 *
 * What breaks if changed carelessly: a name the wire does not list is dropped (no name), never shown as
 * it came: the names on this list are the chain's facts, and a free string from the wire would not be.
 */

import { known, pending, type Measured, type PendingReason } from '../format/measure.ts';
import { WireShapeError } from './decode.ts';

export type HolderKind = 'pool' | 'curve' | 'dev' | 'bundle' | 'sniper';

/** The name somebody published for a wallet (the read service's known-wallets list): an exchange's own wallet, or a named fund or trader. */
export interface WalletLabel {
  readonly text: string;
  readonly kind: 'exchange' | 'named';
}

export interface Holder {
  /** The wallet; null when the chain did not say whose the account is. */
  readonly wallet: string | null;
  /** Null for the wallets nobody has named, which is nearly all of them. */
  readonly label: WalletLabel | null;
  readonly share: Measured;
  readonly kind: HolderKind | null;
  /** "PumpSwap pool", "Dev", "Bundle"; null for a wallet the chain says nothing about. */
  readonly name: string | null;
}

export type BundleRead =
  | { readonly kind: 'recorded'; readonly wallets: number; readonly bought: Measured; readonly holds: Measured }
  | { readonly kind: 'not_recorded' };

/** The creator: what it bought in its first minute, holds now, the share of its buy it has sold, its SOL. */
export type DevRead =
  | { readonly kind: 'recorded'; readonly wallet: string | null; readonly bought: Measured; readonly holds: Measured; readonly sold: Measured; readonly sol: Measured }
  | { readonly kind: 'not_recorded' };

export interface FirstBuyer {
  readonly wallet: string | null;
  readonly label: WalletLabel | null;
  readonly kind: HolderKind | null;
  readonly bought: Measured;
  readonly holds: Measured;
  /** SOL in the wallet now, as a plain amount (not a share). */
  readonly sol: Measured;
}

export type FirstBuyersRead =
  | { readonly kind: 'recorded'; readonly bought: Measured; readonly holds: Measured; readonly buyers: readonly FirstBuyer[] }
  | { readonly kind: 'not_recorded' };

/** Holders counted from the chain: `atLeast` when more exist than were read. */
export type HolderCount = { readonly kind: 'read'; readonly count: number; readonly atLeast: boolean } | { readonly kind: 'unread' };

/** Every holder less those worth under $1 and those in an equal split; `why` when it could not be split. */
export type RealHolders =
  | { readonly kind: 'read'; readonly total: number; readonly dust: number; readonly equalSplit: number; readonly real: number }
  | { readonly kind: 'unread'; readonly why: 'too_many' | 'no_price' | 'unreadable' };

/** The last hour's dollars less round trips under a minute and repeat-size trades; `since` when watched for less. */
export type VolumeHour =
  | { readonly kind: 'read'; readonly since: number; readonly total: number; readonly roundTrip: number; readonly repeat: number; readonly real: number }
  | { readonly kind: 'unread' };

export type CoinHolders =
  | {
      readonly kind: 'read';
      readonly top: readonly Holder[];
      readonly top10: Measured;
      readonly pools: Measured;
      readonly bundle: BundleRead;
      readonly snipers: BundleRead;
      readonly dev: Measured;
      readonly devInfo: DevRead;
      readonly first: FirstBuyersRead;
      readonly organic: Measured;
      readonly holderCount: HolderCount;
      readonly realHolders: RealHolders;
      readonly volume1h: VolumeHour;
    }
  | { readonly kind: 'unavailable' };

const KINDS: readonly HolderKind[] = ['pool', 'curve', 'dev', 'bundle', 'sniper'];
const NAMES: readonly string[] = ['Pump.fun curve', 'PumpSwap pool', 'Meteora pool', 'Meteora curve', 'Raydium pool', 'LaunchLab curve', 'Dev', 'Bundle', 'Sniper'];
const REASONS: readonly PendingReason[] = ['not_minted', 'no_market', 'not_read_yet', 'not_reported', 'unreadable'];

const rec = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {});

/** A share from the wire: a fraction 0..1, else unknown with its reason ('not_recorded' reads as not reported). */
function shareOf(v: unknown): Measured {
  const o = rec(v);
  if (typeof o['v'] === 'number' && Number.isFinite(o['v']) && o['v'] >= 0 && o['v'] <= 1) return known(o['v']);
  return pending(REASONS.find((r) => r === o['why']) ?? (o['why'] === 'not_recorded' ? 'not_reported' : 'unreadable'));
}

/** A name from the wire: short and plain or not at all, since it is drawn on a holder's row as it comes. */
function labelOf(v: unknown): WalletLabel | null {
  const o = rec(v);
  const text = o['name'];
  if (typeof text !== 'string' || !/^[A-Za-z0-9 @.,&'()/+:#_-]{1,32}$/.test(text)) return null;
  return { text, kind: o['kind'] === 'exchange' ? 'exchange' : 'named' };
}

const walletOf = (v: unknown): string | null => (typeof v === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(v) ? v : null);

/** A plain amount (SOL), not a share: any finite non-negative number. */
function amountOf(v: unknown): Measured {
  const o = rec(v);
  if (typeof o['v'] === 'number' && Number.isFinite(o['v']) && o['v'] >= 0) return known(o['v']);
  return pending(REASONS.find((r) => r === o['why']) ?? (o['why'] === 'not_recorded' ? 'not_reported' : 'unreadable'));
}

export function decodeCoinHolders(raw: unknown): CoinHolders {
  const o = rec(raw);
  if (o['kind'] === 'unavailable') return { kind: 'unavailable' };
  if (o['kind'] !== 'read' || !Array.isArray(o['top'])) throw new WireShapeError('$.holders', 'a holders read');
  const top = (o['top'] as unknown[]).map((t): Holder => {
    const h = rec(t);
    const wallet = walletOf(h['wallet']);
    return {
      wallet,
      label: labelOf(h['label']),
      share: shareOf(h['share']),
      kind: KINDS.find((k) => k === h['kind']) ?? null,
      name: NAMES.find((n) => n === h['name']) ?? null,
    };
  });
  const group = (raw: unknown): BundleRead => {
    const g = rec(raw);
    const v = rec(g['v']);
    return g['v'] !== null && typeof v['wallets'] === 'number' ? { kind: 'recorded', wallets: v['wallets'], bought: shareOf(v['bought']), holds: shareOf(v['holds']) } : { kind: 'not_recorded' };
  };
  const d = rec(o['devInfo']);
  const dv = rec(d['v']);
  const devInfo: DevRead =
    d['v'] !== null && d['v'] !== undefined && typeof d['v'] === 'object'
      ? { kind: 'recorded', wallet: walletOf(dv['wallet']), bought: shareOf(dv['bought']), holds: shareOf(dv['holds']), sold: shareOf(dv['sold']), sol: amountOf(dv['sol']) }
      : { kind: 'not_recorded' };
  const fr = rec(o['first']);
  const fv = rec(fr['v']);
  const first: FirstBuyersRead =
    fr['v'] !== null && Array.isArray(fv['buyers'])
      ? {
          kind: 'recorded',
          bought: shareOf(fv['bought']),
          holds: shareOf(fv['holds']),
          buyers: (fv['buyers'] as unknown[]).map((x): FirstBuyer => {
            const b = rec(x);
            return { wallet: walletOf(b['wallet']), label: labelOf(b['label']), kind: KINDS.find((k) => k === b['kind']) ?? null, bought: shareOf(b['bought']), holds: shareOf(b['holds']), sol: amountOf(b['sol']) };
          }),
        }
      : { kind: 'not_recorded' };
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
  const hc = rec(o['holderCount']);
  const count = num(hc['v']);
  const holderCount: HolderCount = count === null ? { kind: 'unread' } : { kind: 'read', count, atLeast: hc['atLeast'] === true };
  const rh = rec(o['realHolders']);
  const rv = rec(rh['v']);
  const rNums = [num(rv['total']), num(rv['dust']), num(rv['equalSplit']), num(rv['real'])];
  const realHolders: RealHolders = rNums.every((x) => x !== null)
    ? { kind: 'read', total: rNums[0] as number, dust: rNums[1] as number, equalSplit: rNums[2] as number, real: rNums[3] as number }
    : { kind: 'unread', why: rh['why'] === 'too_many' || rh['why'] === 'no_price' ? rh['why'] : 'unreadable' };
  const vh = rec(rec(o['volume1h'])['v']);
  const vNums = [num(vh['since']), num(vh['total']), num(vh['roundTrip']), num(vh['repeat']), num(vh['real'])];
  const volume1h: VolumeHour = vNums.every((x) => x !== null)
    ? { kind: 'read', since: vNums[0] as number, total: vNums[1] as number, roundTrip: vNums[2] as number, repeat: vNums[3] as number, real: vNums[4] as number }
    : { kind: 'unread' };
  return { kind: 'read', top, top10: shareOf(o['top10']), pools: shareOf(o['pools']), bundle: group(o['bundle']), snipers: group(o['snipers']), dev: shareOf(o['dev']), devInfo, first, organic: shareOf(o['organic']), holderCount, realHolders, volume1h };
}
