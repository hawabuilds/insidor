/**
 * HOLDERS AND VOLUME SPLIT BY WHAT THEY ARE (2026-11-24; the owner: "go ahead with the real vs fake rules",
 * reports/real-vs-fake-proposal-2026-11-24.md). For the Info tab (coin-holders.ts):
 *
 *   holders   every holder from the chain (holders-rpc.ts `holderList`), less
 *             H1 dust          worth under `DUST_USD` at the coin's price now
 *             H2 equal split   one of `EQUAL_SPLIT_MIN` or more holders, not dust, holding the same whole
 *                              number of tokens: a supply split by transfer, not bought (core match/bundle.ts
 *                              holds the same rule for the scam screen)
 *             the rest is "real"
 *   volume    the last hour as chainwatch's meter split it (services/chainwatch wash-meter.ts): round trips
 *             under a minute and repeat-size trades apart; the rest is "real"
 *
 * Each part is a count or an amount the reader can check, and the tab says which facts were taken out, not
 * a verdict on a wallet. Pure.
 *
 * What breaks if changed carelessly: dust before the split. A dust wallet is counted once, as dust; reading
 * the split first would count a thousand 1-token wallets as an equal split instead of as dust.
 */

/** H1: a holding worth under this many dollars. */
export const DUST_USD = 1;
/** H2: this many holders or more with one whole-token amount. */
export const EQUAL_SPLIT_MIN = 5;

export interface HolderSplit {
  readonly total: number;
  readonly dust: number;
  readonly equalSplit: number;
  readonly real: number;
}

/** The holder list split; null for the dust count when the price is not known. Pure. */
export function splitHolders(owners: ReadonlyMap<string, number>, priceUsd: number | null): HolderSplit | null {
  if (priceUsd === null || !(priceUsd > 0)) return null;
  let dust = 0;
  const groups = new Map<number, number>();
  for (const tokens of owners.values()) {
    if (tokens * priceUsd < DUST_USD) {
      dust += 1;
      continue;
    }
    const whole = Math.floor(tokens);
    if (whole > 0) groups.set(whole, (groups.get(whole) ?? 0) + 1);
  }
  let equalSplit = 0;
  for (const n of groups.values()) if (n >= EQUAL_SPLIT_MIN) equalSplit += n;
  return { total: owners.size, dust, equalSplit, real: owners.size - dust - equalSplit };
}

export interface VolumeSplit {
  readonly since: number;
  readonly total: number;
  readonly roundTrip: number;
  readonly repeat: number;
  readonly real: number;
}

/** chainwatch's /volume answer as the tab's split; null when it holds nothing for the coin. Pure. */
export function splitVolume(raw: unknown): VolumeSplit | null {
  const o = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const n = (k: string) => (typeof o[k] === 'number' && Number.isFinite(o[k]) ? (o[k] as number) : null);
  const since = n('since');
  const total = n('totalUsd');
  const roundTrip = n('roundTripUsd');
  const repeat = n('repeatUsd');
  if (o['held'] !== true || since === null || total === null || roundTrip === null || repeat === null) return null;
  return { since, total, roundTrip, repeat, real: Math.max(0, total - roundTrip - repeat) };
}
