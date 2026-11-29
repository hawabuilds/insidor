/**
 * A COIN'S HOLDERS FOR THE TOKEN PAGE'S INFO TAB: GET /coin/:id/holders (2026-11-24; the owner: "the main
 * info I care about is Top 10-12 holders ... and how much bundle still left vs organic buyers").
 *
 *   top       the twenty largest holders, largest first, each with its share of the supply and a name
 *             when the chain itself says what it is: a pool or a launch curve (by the program that owns
 *             the holder's account), the coin's creator (Dev), a launch-block buyer (Bundle)
 *   top10     the ten largest holders' share, pools and curves left out (they hold the coin for trades,
 *             not for themselves)
 *   bundle    the launch-block buyers other than the creator (0194): how many, the share they bought in
 *             the launch block, and the share they hold now
 *   snipers   the wallets that bought in the rest of the first second, after the block: how many, bought,
 *             held now
 *   dev       the creator's share now; `devInfo` adds what it bought in its first minute, the share of
 *             that it has sold, and its SOL
 *   first     the first twenty wallets to buy, the creator included: each one's share bought and held now
 *             and its SOL, and the twenty's totals
 *   label     on a holder's or a first buyer's row: the name somebody published for the wallet (an
 *             exchange's own reserve wallet, a known fund or trader), from known-wallets.ts; null for most
 *   holderCount  every holder from the chain, counted by owner (at most LIST_PAGES thousand: then "at least")
 *   realHolders  that count less dust and equal splits, volume1h the hour less round trips and repeat-size
 *                trades (real-split.ts, chainwatch wash-meter.ts)
 *   pools     the share in pools and curves among the largest holders
 *   organic   of the tokens outside pools and curves, the share no bundle wallet, sniper or the creator
 *             holds (the owner, 2026-11-24: "13% is the pool so you should ignore"): a coin whose launch
 *             wallets sold out reads 100%
 *
 * The first minute's buys come from early-buys.ts (chainwatch's book, then the launch archive since 8 Nov);
 * every holding and SOL balance is read from the chain at the time of asking.
 *
 * ★ FACTS ONLY. Every name here is something the chain shows (whose program owns the account, who made
 * the coin, who bought in its first block); never a judgement of ours about a wallet, such as our smart
 * wallet list, which stays off the screen.
 *
 * ★ AN ABSENCE SAYS WHY. A launch whose block we did not watch (before 0194, or the stream missed it) has
 * no bundle: `{ v: null, why: 'not_recorded' }`, never a bundle of 0. A chain that does not answer makes
 * the whole read unavailable, never a list of nobody.
 *
 * Its own file and route because it costs chain calls (adapters/venue/solana-pumpfun holders-rpc.ts,
 * three a read) that no other part of the page needs: the tab asks for it when it opens, and one answer
 * per coin is kept `KEEP_MS`, so a coin many people look at costs three calls a minute at most.
 *
 * What breaks if changed carelessly: the pool programs. A program missing here shows a pool's vault as a
 * person holding most of the supply; a person's wallet named a pool would hide a real whale.
 */

import type { CoinHoldersRead, HolderListRead } from '@insidor/venue-solana-pumpfun';

import { earlyFacts, type EarlyBuys } from './early-buys.ts';
import { knownWallet } from './known-wallets.ts';
import { splitHolders, splitVolume } from './real-split.ts';

import type { Db } from './queries.ts';
import type { Logger } from './log.ts';

/** Holders listed: every one the chain's largest-accounts read returns. Twelve until 2026-11-24, when the tab moved its list into a sheet. */
export const SHOWN = 20;
/** Holders in the top-ten share. */
const TOP_SHARE_OF = 10;
/** One chain read per coin per this long. */
const KEEP_MS = 60_000;
/** Coins whose answer is kept at once. */
const KEEP_COINS = 500;

/**
 * Programs that own a pool's or a launch curve's account, and what to call them. A token account
 * owned by an account of one of these is the pool's vault or the curve's reserve. Checked on the live
 * chain the day it was written: PumpSwap and Meteora pools answer with these owners.
 */
export const POOL_PROGRAMS: Readonly<Record<string, { readonly kind: 'pool' | 'curve'; readonly name: string }>> = {
  '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P': { kind: 'curve', name: 'Pump.fun curve' },
  pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA: { kind: 'pool', name: 'PumpSwap pool' },
  LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo: { kind: 'pool', name: 'Meteora pool' },
  Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB: { kind: 'pool', name: 'Meteora pool' },
  cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG: { kind: 'pool', name: 'Meteora pool' },
  dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN: { kind: 'curve', name: 'Meteora curve' },
  '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8': { kind: 'pool', name: 'Raydium pool' },
  CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C: { kind: 'pool', name: 'Raydium pool' },
  CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK: { kind: 'pool', name: 'Raydium pool' },
  LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj: { kind: 'curve', name: 'LaunchLab curve' },
};

/** Pool authorities with no account of their own (their vaults' owner is this address itself). */
export const POOL_AUTHORITIES: Readonly<Record<string, string>> = {
  '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1': 'Raydium pool',
  GpMZbSM2GgvTKHJirzeGfMFoaZ8UR2X7F4v8vHTvxFbL: 'Raydium pool',
  HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC: 'Meteora pool',
};

export type HolderKind = 'pool' | 'curve' | 'dev' | 'bundle' | 'sniper' | null;

/** A group of early wallets: who, and the tokens they bought (null when not known). */
export interface EarlyGroup {
  readonly wallets: readonly string[];
  readonly tokens: number | null;
}

export interface HolderFacts {
  readonly supply: number | null;
  readonly top: readonly { readonly owner: string | null; readonly ownerProgram: string | null; readonly tokens: number }[];
  /** The creator's wallet; null when not recorded. */
  readonly creator: string | null;
  /** The creator's tokens bought in its launch's first minute; null when not known. */
  readonly devBought: number | null;
  /** The launch-block buyers; null when the block was not watched. */
  readonly bundle: EarlyGroup | null;
  /** The first-second buyers after the block; null when not watched. */
  readonly snipers: EarlyGroup | null;
  /** The first twenty wallets to buy, in order; null when not watched. */
  readonly first: readonly { readonly wallet: string; readonly tokens: number | null }[] | null;
  /** Whole tokens each asked wallet holds now; null: not read. */
  readonly held: ReadonlyMap<string, number | null>;
  /** SOL each asked wallet holds now; null: not read. */
  readonly sol: ReadonlyMap<string, number | null>;
}

type Share = { readonly v: number } | { readonly v: null; readonly why: string };
const share = (tokens: number | null, supply: number | null, why = 'unreadable'): Share =>
  tokens === null || supply === null || !(supply > 0) ? { v: null, why } : { v: Math.min(1, Math.max(0, tokens / supply)) };
const NOT_RECORDED = { v: null, why: 'not_recorded' } as const;

/** What a holder is, from the chain's own facts and its launch. Pure. */
export function holderKind(
  h: { readonly owner: string | null; readonly ownerProgram: string | null },
  creator: string | null,
  bundle: ReadonlySet<string>,
  snipers: ReadonlySet<string> = new Set(),
): { readonly kind: HolderKind; readonly name: string | null } {
  if (h.owner !== null && POOL_AUTHORITIES[h.owner] !== undefined) return { kind: 'pool', name: POOL_AUTHORITIES[h.owner] ?? null };
  const program = h.ownerProgram === null ? undefined : POOL_PROGRAMS[h.ownerProgram];
  if (program !== undefined) return { kind: program.kind, name: program.name };
  if (h.owner !== null && h.owner === creator) return { kind: 'dev', name: 'Dev' };
  if (h.owner !== null && bundle.has(h.owner)) return { kind: 'bundle', name: 'Bundle' };
  if (h.owner !== null && snipers.has(h.owner)) return { kind: 'sniper', name: 'Sniper' };
  return { kind: null, name: null };
}

/** A total of known amounts; one unknown is the whole unknown. */
const sumKnown = (xs: readonly (number | null)[]): number | null => xs.reduce<number | null>((s, x) => (s === null || x === null ? null : s + x), 0);

/** What a group holds now: every wallet's balance; one unread is the whole unknown. */
const heldBy = (wallets: readonly string[], held: ReadonlyMap<string, number | null>): number | null =>
  wallets.reduce<number | null>((s, w) => (s === null ? null : ((v) => (v === null || v === undefined ? null : s + v))(held.get(w))), 0);

/** The Info tab's holder facts as the wire carries them. Pure. */
export function holdersWire(f: HolderFacts) {
  const bundleSet = new Set(f.bundle?.wallets ?? []);
  const sniperSet = new Set(f.snipers?.wallets ?? []);
  const rows = f.top.map((h) => ({ ...h, ...holderKind(h, f.creator, bundleSet, sniperSet) }));
  const pooled = rows.filter((r) => r.kind === 'pool' || r.kind === 'curve').reduce((s, r) => s + r.tokens, 0);
  const people = rows.filter((r) => r.kind !== 'pool' && r.kind !== 'curve');
  const top10 = people.slice(0, TOP_SHARE_OF).reduce((s, r) => s + r.tokens, 0);
  const bundleHeld = f.bundle === null ? null : heldBy(f.bundle.wallets, f.held);
  const sniperHeld = f.snipers === null ? null : heldBy(f.snipers.wallets, f.held);
  const devHeld = f.creator === null ? null : (f.held.get(f.creator) ?? null);
  /* Everyone else: what no pool, curve, bundle wallet, sniper or the creator holds. */
  const organic = f.supply === null || bundleHeld === null || devHeld === null ? null : Math.max(0, f.supply - pooled - bundleHeld - (sniperHeld ?? 0) - devHeld);
  /* The creator's sold share of what it bought: what it bought less what it holds, never below none. */
  const devSold = f.devBought === null || devHeld === null || !(f.devBought > 0) ? null : Math.min(1, Math.max(0, (f.devBought - devHeld) / f.devBought));
  const group = (g: EarlyGroup | null, held: number | null) => (g === null ? NOT_RECORDED : { v: { wallets: g.wallets.length, bought: share(g.tokens, f.supply), holds: share(held, f.supply) } });
  const firstHeld = f.first === null ? null : heldBy(f.first.map((b) => b.wallet), f.held);
  return {
    supply: f.supply === null ? { v: null, why: 'unreadable' } : { v: f.supply },
    top: rows.slice(0, SHOWN).map((r) => ({ wallet: r.owner, share: share(r.tokens, f.supply), kind: r.kind, name: r.name, label: knownWallet(r.owner) })),
    top10: share(top10, f.supply),
    pools: share(pooled, f.supply),
    bundle: group(f.bundle, bundleHeld),
    snipers: group(f.snipers, sniperHeld),
    dev: f.creator === null ? NOT_RECORDED : share(devHeld, f.supply),
    devInfo:
      f.creator === null
        ? NOT_RECORDED
        : {
            v: {
              wallet: f.creator,
              bought: f.devBought === null ? NOT_RECORDED : share(f.devBought, f.supply),
              holds: share(devHeld, f.supply),
              sold: devSold === null ? { v: null, why: f.devBought === null ? 'not_recorded' : 'unreadable' } : { v: devSold },
              sol: ((v) => (v === null || v === undefined ? { v: null, why: 'unreadable' } : { v }))(f.sol.get(f.creator)),
            },
          },
    first:
      f.first === null
        ? NOT_RECORDED
        : {
            v: {
              bought: share(sumKnown(f.first.map((b) => b.tokens)), f.supply),
              holds: share(firstHeld, f.supply),
              buyers: f.first.map((b) => ({
                wallet: b.wallet,
                label: knownWallet(b.wallet),
                kind: b.wallet === f.creator ? 'dev' : bundleSet.has(b.wallet) ? 'bundle' : sniperSet.has(b.wallet) ? 'sniper' : null,
                bought: share(b.tokens, f.supply),
                holds: share(f.held.get(b.wallet) ?? null, f.supply),
                sol: ((v) => (v === null || v === undefined ? { v: null, why: 'unreadable' } : { v }))(f.sol.get(b.wallet)),
              })),
            },
          },
    organic: f.bundle === null ? NOT_RECORDED : share(organic, f.supply === null ? null : f.supply - pooled),
  };
}

export interface HoldersDeps {
  readonly db: Db;
  readonly log: Logger;
  /** The chain read (holders-rpc.ts `coinHolders`); null when no chain is configured. */
  readonly read: ((mint: string, wallets: readonly string[], solOf: readonly string[]) => Promise<CoinHoldersRead>) | null;
  /** A launch's first-minute buys (early-buys.ts); absent: only what the launch rows recorded (0194, 0195). */
  readonly early?: (address: string, launchedAtMs: number | null) => Promise<EarlyBuys | null>;
  /** Every holder from the chain (holders-rpc.ts `holderList`); absent: no count of our own. */
  readonly list?: (mint: string, decimals: number) => Promise<HolderListRead>;
  /** The coin's price in dollars now, for the dust rule; absent or null: no holder split. */
  readonly price?: (mint: string) => Promise<number | null>;
  /** chainwatch's last hour of the coin's volume (GET /volume); absent: no volume split. */
  readonly volume?: (mint: string) => Promise<unknown>;
  readonly now?: () => number;
}

const kept = new Map<string, { readonly at: number; readonly body: string }>();

/** The full holder list, per coin: a few chain calls a page of a thousand, so kept longer than the rest. */
const LIST_KEEP_MS = 5 * 60_000;
/** Pages of a thousand holders read at most: past it the count says "at least". */
export const LIST_PAGES = 10;
const lists = new Map<string, { readonly at: number; readonly list: Promise<HolderListRead> }>();
function keptList(address: string, now: number, read: () => Promise<HolderListRead>): Promise<HolderListRead> {
  const hit = lists.get(address);
  if (hit !== undefined && now - hit.at < LIST_KEEP_MS) return hit.list;
  const list = read();
  list.catch(() => lists.delete(address));
  if (lists.size >= KEEP_COINS) lists.clear();
  lists.set(address, { at: now, list });
  return list;
}

export const BUNDLE_SQL = `select block_buyers, bundle_tokens, dev from public.coin_launch_bundle($1)`;
export const CREATOR_SQL = `select creator, minted_at from public.asset where asset_key = $1`;

/** The route's answer: 200 with the facts, 404 for no coin, 503 when the chain did not answer. */
export async function coinHolders(coinId: string, deps: HoldersDeps): Promise<{ readonly status: number; readonly body: string }> {
  const address = coinId.startsWith('solana:') ? coinId.slice('solana:'.length) : null;
  if (address === null || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) return { status: 404, body: JSON.stringify({ error: 'not found' }) };
  const now = (deps.now ?? Date.now)();
  const hit = kept.get(address);
  if (hit !== undefined && now - hit.at < KEEP_MS) return { status: 200, body: hit.body };
  if (deps.read === null) return { status: 503, body: JSON.stringify({ kind: 'unavailable' }) };

  const [bundleRow, creatorRow] = await Promise.all([
    deps.db.query(BUNDLE_SQL, [address]).then((r) => r[0], () => undefined),
    deps.db.query(CREATOR_SQL, [`solana:${address}`]).then((r) => r[0], () => undefined),
  ]);
  const mintedRaw = creatorRow?.['minted_at'];
  const mintedAt = mintedRaw instanceof Date ? mintedRaw.getTime() : typeof mintedRaw === 'string' ? Date.parse(mintedRaw) : null;
  /* ★ The launch's first minute (early-buys.ts): the dev, bundle, snipers and first buyers, from chainwatch's book
     for the last hour or the launch archive since 8 Nov. Without it, what the launch row recorded (0194, 0195). */
  const early = deps.early === undefined ? null : await deps.early(address, mintedAt !== null && Number.isFinite(mintedAt) ? mintedAt : null).catch(() => null);
  const facts = early === null ? null : earlyFacts(early);
  const wallets = Array.isArray(bundleRow?.['block_buyers']) ? (bundleRow['block_buyers'] as unknown[]).filter((w): w is string => typeof w === 'string') : null;
  const tokens = typeof bundleRow?.['bundle_tokens'] === 'number' ? bundleRow['bundle_tokens'] : null;
  /* The coin's recorded creator, else the launch's opening buyer (0195): the stream's rows carry no creator. */
  const recorded = typeof creatorRow?.['creator'] === 'string' && creatorRow['creator'] !== '' ? creatorRow['creator'] : null;
  const opener = typeof bundleRow?.['dev'] === 'string' && bundleRow['dev'] !== '' ? bundleRow['dev'] : null;
  const creator = recorded ?? facts?.dev?.wallet ?? opener;
  const bundle: EarlyGroup | null = facts !== null ? facts.bundle : wallets === null || tokens === null ? null : { wallets, tokens };
  const snipers = facts?.snipers ?? null;
  const first = facts?.first ?? null;
  const devBought = facts?.dev !== null && facts?.dev !== undefined && facts.dev.wallet === creator ? facts.dev.tokens : null;

  const asked = [...new Set([...(bundle?.wallets ?? []), ...(snipers?.wallets ?? []), ...(first ?? []).map((b) => b.wallet), ...(creator === null ? [] : [creator])])];
  const solOf = [...new Set([...(first ?? []).map((b) => b.wallet), ...(creator === null ? [] : [creator])])];
  let chain: CoinHoldersRead;
  try {
    chain = await deps.read(address, asked, solOf);
  } catch (e) {
    deps.log.info('coin holders unread', { address, err: e instanceof Error ? e.message : String(e) });
    return { status: 503, body: JSON.stringify({ kind: 'unavailable' }) };
  }
  if (chain.supply === null && chain.top.length === 0) return { status: 404, body: JSON.stringify({ error: 'not found' }) };
  /* ★ The holder count and the real-vs-the-rest splits (real-split.ts): the full list kept LIST_KEEP_MS, the price
     and the hour's volume read alongside; any of them missing is said, never a zero. */
  const decimals = chain.decimals;
  const [list, price, volumeRaw] = await Promise.all([
    deps.list === undefined || decimals === null ? Promise.resolve(null) : keptList(address, now, () => (deps.list as NonNullable<HoldersDeps['list']>)(address, decimals)).catch(() => null),
    deps.price === undefined ? Promise.resolve(null) : deps.price(address).catch(() => null),
    deps.volume === undefined ? Promise.resolve(null) : deps.volume(address).catch(() => null),
  ]);
  const split = list === null || list.truncated ? null : splitHolders(list.owners, price);
  const volume = splitVolume(volumeRaw);
  const body = JSON.stringify({
    kind: 'read',
    ...holdersWire({ supply: chain.supply, top: chain.top, creator, devBought, bundle, snipers, first, held: chain.held, sol: chain.sol }),
    holderCount: list === null ? { v: null, why: 'unreadable' } : { v: list.owners.size, atLeast: list.truncated },
    realHolders: split !== null ? { v: split } : { v: null, why: list === null ? 'unreadable' : list.truncated ? 'too_many' : 'no_price' },
    volume1h: volume === null ? { v: null, why: 'not_watched' } : { v: volume },
  });
  if (kept.size >= KEEP_COINS) kept.clear();
  kept.set(address, { at: now, body });
  return { status: 200, body };
}

/** Tests only: a clean start. */
export function forgetKeptHolders(): void {
  kept.clear();
  lists.clear();
}

/** chainwatch's GET /volume for a coin (services/chainwatch wash-meter.ts), its answer as it came. */
export function chainwatchVolume(base: string): (mint: string) => Promise<unknown> {
  return async (mint) => {
    const url = new URL('/volume', base);
    url.searchParams.set('coin', mint);
    const r = await fetch(url, { signal: AbortSignal.timeout(2_000) });
    return r.json();
  };
}
