/**
 * A COIN'S LARGEST HOLDERS AND WHAT SOME WALLETS HOLD OF IT, FROM THE CHAIN ITSELF (2026-11-24; the
 * owner: the token page's Info tab should show the top 10-12 holders, named where we know them, and
 * how much of the launch bundle is still held). Three calls, whatever the coin:
 *
 *   1. getTokenLargestAccounts   the chain's own twenty largest token accounts and their balances
 *   2. getMultipleAccounts       the mint (supply, decimals, and which token program it is under) and
 *                                each of those accounts' owner wallet
 *   3. getMultipleAccounts       each owner's own account, whose program says whether the owner is a
 *                                pool or a launch curve (a person's wallet is the system program's),
 *                                the asked wallets' token accounts for this mint (what each holds),
 *                                and the wallets asked their SOL of (a hundred accounts a call, so a
 *                                big bundle with the first buyers is two)
 *
 * The asked wallets' accounts are their associated token accounts under the mint's own program (the
 * classic one or Token-2022): a wallet holding the coin elsewhere is read as holding none of it there,
 * which is the rare case, and is said so by the caller. Read-only, nothing signed, nothing of a person
 * sent.
 *
 * What breaks if changed carelessly: the order of the third read's accounts. Owners first, then the
 * asked wallets' token accounts, then the wallets asked their SOL of; reading one as another names a
 * person's wallet a pool or a balance a holding.
 */

import { PublicKey } from '@solana/web3.js';
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import { arr, rec, str } from '@insidor/vendor-kit';

import { call, type CurveRpcConfig } from './curve-rpc.ts';

/** The RPC's own limit of accounts in one getMultipleAccounts; the third read is split at it. */
const MAX_ACCOUNTS = 100;

export interface ChainHolder {
  /** The token account. */
  readonly account: string;
  /** The wallet (or program address) the account belongs to; null when the chain did not say. */
  readonly owner: string | null;
  /** The program that owns that wallet's own account: a pool's or a curve's program for a pool or a curve; null for an address with no account of its own. */
  readonly ownerProgram: string | null;
  /** Whole tokens. */
  readonly tokens: number;
}

export interface CoinHoldersRead {
  /** Whole tokens in existence; null when the mint was not read. */
  readonly supply: number | null;
  /** The mint's decimals; null when the mint was not read. */
  readonly decimals: number | null;
  /** Largest first, empty accounts left out. */
  readonly top: readonly ChainHolder[];
  /** For each asked wallet, the whole tokens in its token account for this coin (0 when it has none); null when it could not be read. */
  readonly held: ReadonlyMap<string, number | null>;
  /** For each wallet asked its SOL of, its SOL now (0 for an address with no account); null when it could not be read. */
  readonly sol: ReadonlyMap<string, number | null>;
}

const amountOf = (v: unknown): number | null => {
  const s = str(rec(v).uiAmountString);
  const n = s === null ? NaN : Number(s);
  return Number.isFinite(n) ? n : null;
};

export async function coinHolders(config: CurveRpcConfig, mint: string, wallets: readonly string[], solOf: readonly string[] = []): Promise<CoinHoldersRead> {
  const largest = arr(rec(await call(config, 'getTokenLargestAccounts', [mint, { commitment: 'confirmed' }])).value).flatMap((v) => {
    const account = str(rec(v).address);
    const tokens = amountOf(v);
    return account === null || tokens === null || tokens <= 0 ? [] : [{ account, tokens }];
  });

  const second = arr(rec(await call(config, 'getMultipleAccounts', [[mint, ...largest.map((l) => l.account)], { encoding: 'jsonParsed', commitment: 'confirmed' }])).value);
  const mintValue = rec(second[0]);
  const mintInfo = rec(rec(rec(mintValue.data).parsed).info);
  const decimals = typeof mintInfo.decimals === 'number' ? mintInfo.decimals : null;
  const rawSupply = str(mintInfo.supply);
  const supply = decimals === null || rawSupply === null ? null : Number(rawSupply) / 10 ** decimals;
  const tokenProgram = str(mintValue.owner);
  const owners = largest.map((_, i) => str(rec(rec(rec(rec(second[i + 1]).data).parsed).info).owner));

  /* The asked wallets' accounts for this coin, under the mint's own token program. */
  const asked = [...new Set(wallets)];
  const atas = new Map<string, string>();
  if (tokenProgram !== null) {
    for (const w of asked) {
      try {
        atas.set(w, getAssociatedTokenAddressSync(new PublicKey(mint), new PublicKey(w), true, new PublicKey(tokenProgram)).toBase58());
      } catch {
        /* Not an address: read as unknown below. */
      }
    }
  }
  const uniqueOwners = [...new Set(owners.filter((o): o is string => o !== null))];
  const solWallets = [...new Set(solOf)];
  const third = [...uniqueOwners, ...atas.values(), ...solWallets];
  /* A hundred accounts a call, the RPC's own limit: a big bundle with the first buyers can pass it. */
  const answers: unknown[] = [];
  for (let i = 0; i < third.length; i += MAX_ACCOUNTS) {
    answers.push(...arr(rec(await call(config, 'getMultipleAccounts', [third.slice(i, i + MAX_ACCOUNTS), { encoding: 'jsonParsed', commitment: 'confirmed' }])).value));
  }
  const programOf = new Map<string, string | null>(uniqueOwners.map((o, i) => [o, answers[i] === null || answers[i] === undefined ? null : str(rec(answers[i]).owner)] as const));
  const ataHeld = new Map<string, number | null>();
  [...atas.values()].forEach((ata, i) => {
    const at = uniqueOwners.length + i;
    if (at >= third.length) return;
    const v = answers[at];
    ataHeld.set(ata, v === null || v === undefined ? 0 : amountOf(rec(rec(rec(rec(v).data).parsed).info).tokenAmount));
  });

  const solAt = uniqueOwners.length + atas.size;
  const sol = new Map<string, number | null>(solWallets.map((w, i) => {
    if (solAt + i >= answers.length) return [w, null] as const;
    const v = answers[solAt + i];
    const lamports = v === null || v === undefined ? 0 : rec(v).lamports;
    return [w, typeof lamports === 'number' ? lamports / 1e9 : null] as const;
  }));
  return {
    sol,
    decimals,
    supply: supply !== null && Number.isFinite(supply) ? supply : null,
    top: largest.map((l, i) => {
      const owner = owners[i] ?? null;
      return { account: l.account, owner, ownerProgram: owner === null ? null : (programOf.get(owner) ?? null), tokens: l.tokens };
    }),
    held: new Map(asked.map((w) => {
      const ata = atas.get(w);
      return [w, ata === undefined ? null : (ataHeld.get(ata) ?? null)] as const;
    })),
  };
}

/** A holder list read: each owner's whole tokens, and whether the list stopped before its end. */
export interface HolderListRead {
  readonly owners: ReadonlyMap<string, number>;
  /** True when more holders exist than `maxPages` pages held: the count is a floor. */
  readonly truncated: boolean;
}

/** A thousand token accounts a page: the DAS API's own most. */
const DAS_PAGE = 1_000;

/**
 * ★ EVERY HOLDER OF A COIN, FROM THE CHAIN (2026-11-24; the owner: "some tokens its not showing holder
 * count"). The market source's holder count is missing for many coins (it does not know a new coin yet, or
 * its free minute is spent); this reads the coin's token accounts with the RPC's DAS `getTokenAccounts`, a
 * thousand a page, empty ones left out, and sums them by owner. $JIMMY, 24 Nov: 4,065 owners in 6 pages and
 * 0.75 s, against the market source's 4,067. At most `maxPages` pages: a coin with more holders than that
 * reads as at least that many (`truncated`), never as a smaller number that looks whole.
 */
export async function holderList(config: CurveRpcConfig, mint: string, decimals: number, maxPages: number): Promise<HolderListRead> {
  const owners = new Map<string, number>();
  let cursor: string | null = null;
  let pages = 0;
  do {
    const result = rec(await call(config, 'getTokenAccounts', { mint, limit: DAS_PAGE, ...(cursor === null ? {} : { cursor }), options: { showZeroBalance: false } }));
    for (const a of arr(result.token_accounts)) {
      const r = rec(a);
      const owner = str(r.owner);
      const raw = typeof r.amount === 'number' ? r.amount : Number(r.amount);
      if (owner === null || !Number.isFinite(raw) || raw <= 0) continue;
      owners.set(owner, (owners.get(owner) ?? 0) + raw / 10 ** decimals);
    }
    cursor = str(result.cursor);
    pages += 1;
  } while (cursor !== null && pages < maxPages);
  return { owners, truncated: cursor !== null };
}
