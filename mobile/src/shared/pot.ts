/**
 * THE POT, the app's side (the owner, 2026-11-28): whether this person may have one, the choices
 * its settings offer, the pot itself and what it bought, read from the alert service (services/notify
 * pot routes) and kept in one place the Portfolio's Pot card and the Pot screen both read.
 *
 * The pot is a second wallet of the person's own, which buys every coin Insidor pushes them with a
 * preset amount and sells by their take-profit rungs. The buying and selling happen on the server;
 * this store only reads what happened and saves the settings.
 *
 * Its own store, like auto-buys.ts, so the card and the screen can never disagree about whether
 * the pot is on.
 *
 * ★ NOT ALLOWED UNTIL THE SERVER SAYS SO. Until `config` has been read, `allowed` is false and
 * nothing pot-related is drawn; a read that fails stays not allowed. While it is owner-only,
 * everyone else is told `allowed: false` and never sees the card.
 *
 * ★ A MISSING NUMBER STAYS MISSING. A coin's cap with no recent trades is null here and a dash on
 * screen, never 0; a buy's lamports the server does not know are null, never 0. Every reader below
 * keeps a value it cannot read as null rather than inventing one.
 *
 * What breaks if changed carelessly: amounts are lamports, whole numbers, never SOL floats; the
 * server checks every number again, so a choice not in the config is refused there. The provider
 * ids for the pot's signer are read as `signerId` and `limitsId`: they go to the wallet and are
 * never shown.
 */

import { useSyncExternalStore } from 'react';

import { notifyCall } from './api/people.ts';

export type RungKind = 'x' | 'pct';

/** One take-profit rung: sell `sellPct`% of what was bought when the coin is at `at` (2 = 2x, or 60 = +60%). */
export interface Rung {
  readonly kind: RungKind;
  readonly at: number;
  readonly sellPct: number;
}

export interface PotSettings {
  readonly isOn: boolean;
  readonly buyLamports: number;
  readonly maxCapUsd: number | null;
  readonly slippageBps: number;
  readonly rungs: readonly Rung[];
}

export interface Pot extends PotSettings {
  readonly address: string;
}

export type BuyOutcome = 'claimed' | 'sent' | 'held' | 'skipped' | 'failed' | 'dry';
export type SellOutcome = 'claimed' | 'sent' | 'sold' | 'failed' | 'dry';

export interface PotSell {
  readonly rung: number;
  readonly outcome: SellOutcome;
  /** The server's plain words for a sell that failed; null when it gave none. */
  readonly why: string | null;
  readonly tokens: string | null;
  readonly lamportsOut: number | null;
  readonly capUsd: number | null;
  readonly tx: string | null;
  readonly at: number;
}

export interface PotPosition {
  readonly mint: string;
  readonly symbol: string | null;
  readonly itemId: string | null;
  readonly outcome: BuyOutcome;
  /** The server's plain words for a buy skipped or failed; null when it gave none. */
  readonly why: string | null;
  readonly lamportsIn: number | null;
  readonly tokensIn: string | null;
  readonly entryCapUsd: number | null;
  /** From our own trades, the last minute it traded in the past day; null: none, a dash with "no recent trades", never 0. */
  readonly capUsd: number | null;
  /** When that price is from; the screen says its age once it is more than a few minutes old. Null: unknown. */
  readonly capAt: number | null;
  readonly tx: string | null;
  readonly boughtAt: number;
  readonly sells: readonly PotSell[];
}

export interface PotChoices {
  readonly amountsLamports: readonly number[];
  readonly maxLamports: number;
  readonly minLamports: number;
  readonly capsUsd: readonly number[];
  readonly slippagesBps: readonly number[];
  readonly maxRungs: number;
  readonly rungX: { readonly min: number; readonly max: number };
  readonly rungPct: { readonly min: number; readonly max: number };
}

export interface PotConfig {
  readonly allowed: boolean;
  readonly mode: 'dry' | 'live';
  /** The provider's ids for our signer and its limits; null when the server has not been set up. */
  readonly signerId: string | null;
  readonly limitsId: string | null;
  readonly choices: PotChoices;
  readonly perDay: number;
}

export interface PotRead {
  readonly pot: Pot | null;
  readonly positions: readonly PotPosition[];
  readonly todayBuys: number;
}

type Listener = () => void;
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : {});
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const nums = (v: unknown): number[] => (Array.isArray(v) ? v.flatMap((x) => (num(x) === null ? [] : [x as number])) : []);
const range = (v: unknown): { min: number; max: number } => ({ min: num(obj(v)['min']) ?? 0, max: num(obj(v)['max']) ?? 0 });
const oneOf = <T extends string>(v: unknown, words: readonly T[]): T | null => (words.includes(v as T) ? (v as T) : null);

const BUYS: readonly BuyOutcome[] = ['claimed', 'sent', 'held', 'skipped', 'failed', 'dry'];
const SELLS: readonly SellOutcome[] = ['claimed', 'sent', 'sold', 'failed', 'dry'];

export function readConfig(v: unknown): PotConfig {
  const c = obj(v);
  const ch = obj(c['choices']);
  return {
    allowed: c['allowed'] === true,
    mode: c['mode'] === 'live' ? 'live' : 'dry',
    signerId: str(c['signerId']),
    limitsId: str(c['limitsId']),
    choices: {
      amountsLamports: nums(ch['amountsLamports']),
      maxLamports: num(ch['maxLamports']) ?? 0,
      minLamports: num(ch['minLamports']) ?? 0,
      capsUsd: nums(ch['capsUsd']),
      slippagesBps: nums(ch['slippagesBps']),
      maxRungs: num(ch['maxRungs']) ?? 0,
      rungX: range(ch['rungX']),
      rungPct: range(ch['rungPct']),
    },
    perDay: num(c['perDay']) ?? 0,
  };
}

function readRung(v: unknown): Rung | null {
  const r = obj(v);
  const kind = oneOf(r['kind'], ['x', 'pct'] as const);
  const at = num(r['at']);
  const sellPct = num(r['sellPct']);
  return kind === null || at === null || sellPct === null ? null : { kind, at, sellPct };
}

export function readPot(v: unknown): Pot | null {
  const p = obj(v);
  const address = str(p['address']);
  const buyLamports = num(p['buyLamports']);
  if (address === null || buyLamports === null) return null;
  return {
    address,
    isOn: p['isOn'] === true,
    buyLamports,
    maxCapUsd: num(p['maxCapUsd']),
    slippageBps: num(p['slippageBps']) ?? 0,
    rungs: Array.isArray(p['rungs']) ? p['rungs'].flatMap((r) => readRung(r) ?? []) : [],
  };
}

function readSell(v: unknown): PotSell | null {
  const s = obj(v);
  const outcome = oneOf(s['outcome'], SELLS);
  const rung = num(s['rung']);
  if (outcome === null || rung === null) return null;
  return { rung, outcome, why: str(s['why']), tokens: str(s['tokens']), lamportsOut: num(s['lamportsOut']), capUsd: num(s['capUsd']), tx: str(s['tx']), at: num(s['at']) ?? 0 };
}

function readPosition(v: unknown): PotPosition | null {
  const p = obj(v);
  const mint = str(p['mint']);
  const outcome = oneOf(p['outcome'], BUYS);
  if (mint === null || outcome === null) return null;
  return {
    mint,
    symbol: str(p['symbol']),
    itemId: str(p['itemId']),
    outcome,
    why: str(p['why']),
    lamportsIn: num(p['lamportsIn']),
    tokensIn: str(p['tokensIn']),
    entryCapUsd: num(p['entryCapUsd']),
    capUsd: num(p['capUsd']),
    capAt: num(p['capAt']),
    tx: str(p['tx']),
    boughtAt: num(p['boughtAt']) ?? 0,
    sells: Array.isArray(p['sells']) ? p['sells'].flatMap((s) => readSell(s) ?? []) : [],
  };
}

export function readPotRead(v: unknown): PotRead {
  const r = obj(v);
  return {
    pot: readPot(r['pot']),
    positions: Array.isArray(r['positions']) ? r['positions'].flatMap((p) => readPosition(p) ?? []) : [],
    todayBuys: num(obj(r['today'])['buys']) ?? 0,
  };
}

function createPotStore() {
  let config: PotConfig | null = null;
  let configRead: Promise<void> | null = null;
  let read: PotRead | null = null;
  let version = 0;
  const listeners = new Set<Listener>();
  const changed = () => {
    version += 1;
    for (const l of listeners) l();
  };
  const savedPot = (r: unknown): Pot => {
    const pot = readPot(obj(r)['pot']);
    if (pot === null) throw new Error("Couldn't save the pot. Try again.");
    read = { positions: read?.positions ?? [], todayBuys: read?.todayBuys ?? 0, pot };
    changed();
    return pot;
  };
  /** The pot and its positions, read again. Rejects with the server's words; the last read stays shown. */
  const refresh = async (): Promise<PotRead> => {
    const next = readPotRead(await notifyCall('GET', '/pot'));
    read = next;
    changed();
    return next;
  };
  return {
    allowed: () => config?.allowed === true,
    config: () => config,
    read: () => read,
    version: () => version,
    subscribe(l: Listener) {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    /** Read the config once per app start (again with `again`), then, only when allowed, the pot. A failure leaves it not allowed. */
    loadConfig(again = false): Promise<void> {
      if (configRead !== null && !again) return configRead;
      configRead = (async () => {
        try {
          config = readConfig(await notifyCall('GET', '/pot/config'));
        } catch {
          config = null;
          configRead = null;
        }
        changed();
        if (config?.allowed === true) await refresh().catch(() => undefined);
      })();
      return configRead;
    },
    refresh,
    /** Hands the server the pot's address after the wallet made it; it checks the wallet is this person's and carries our signer. */
    async register(address: string): Promise<Pot> {
      return savedPot(await notifyCall('PUT', '/pot/wallet', { address }));
    },
    /** Saves the settings; resolves with the saved pot, rejects with the server's reason in plain words. */
    async save(s: PotSettings): Promise<Pot> {
      return savedPot(await notifyCall('PUT', '/pot', s));
    },
    /** Sells all the pot holds of one coin now; resolves once the server answers, rejects with its reason in plain words. */
    async close(mint: string): Promise<void> {
      await notifyCall('POST', '/pot/close', { mint });
      await refresh().catch(() => undefined);
    },
  };
}

/** The one store the app uses. */
export const pot = createPotStore();

/** Re-renders on any change to the store. */
export function usePot(): typeof pot {
  useSyncExternalStore(pot.subscribe, pot.version, pot.version);
  return pot;
}
