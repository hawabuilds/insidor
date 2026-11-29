/**
 * WALLETS SOMEBODY HAS NAMED (2026-11-24; the owner: "find api for wallet names that is free"). A wallet
 * has no name of its own; a name exists only where its owner, or somebody watching it, published one. This
 * is the list of those we may use for free, kept as a file in the repo (known-wallets.json) and read once:
 *
 *   exchange   347 wallets exchanges publish as their own reserves, from the open exchange adapters of a
 *              public analytics project, as gathered in the MIT-licensed `wallet-attribution` data set
 *   named      337 accounts an analytics vendor identified (market makers, treasuries, funds and traders
 *              known by their X name), from the MIT-licensed `crypto-wallet-address-labels` data set
 *
 * ★ WHY A FILE AND NOT A CALL. Every service that names wallets on request was tried the same day: the
 * RPC provider's identity read refused our plan, two explorers' label reads are paid, a launchpad's
 * profiles and a trader leaderboard forbid outside readers, and three more want a key we do not hold.
 * A file costs nothing per open, cannot fail a page, and cannot be changed under us: a name on a
 * holder's row is a claim about a real person or company, so it changes only by a reviewed commit.
 *
 * ★ A NAME IS SOMEBODY ELSE'S WORD, AND THE WIRE SAYS SO. It rides as `label` beside the chain's own
 * `kind` and `name` (a pool by its program, the creator, the launch bundle), never in their place: the
 * row still carries the wallet, and the app shows the address with the name.
 *
 * ★ THE SECOND DATA SET'S KEYS ARE LOWER-CASED, so every key here is, and a wallet is looked up
 * lower-cased. Two different wallets sharing a lower-cased address is not a thing that happens by
 * chance (44 characters), and a name is never a decision.
 *
 * What breaks if changed carelessly: only short, plain names are kept (`NAME`); a free string from a data
 * set is drawn on a holder's row, and a long or odd one is a way to put any words there.
 */

import { readFileSync } from 'node:fs';

export type KnownKind = 'exchange' | 'named';
export interface KnownWallet {
  readonly name: string;
  readonly kind: KnownKind;
}

/** What a name may be: letters, digits and a little punctuation, at most this long. */
const NAME = /^[A-Za-z0-9 @.,&'()/+:#_-]{1,32}$/;

function load(): ReadonlyMap<string, KnownWallet> {
  const raw = JSON.parse(readFileSync(new URL('./known-wallets.json', import.meta.url), 'utf8')) as Record<string, unknown>;
  const out = new Map<string, KnownWallet>();
  for (const [address, v] of Object.entries(raw)) {
    if (!Array.isArray(v)) continue;
    const [name, kind] = v as unknown[];
    if (typeof name !== 'string' || !NAME.test(name)) continue;
    out.set(address.toLowerCase(), { name, kind: kind === 'exchange' ? 'exchange' : 'named' });
  }
  return out;
}

const KNOWN = load();

/** How many wallets are named. */
export const knownWallets = (): number => KNOWN.size;

/** The name somebody published for a wallet; null for the rest, which is nearly all of them. */
export function knownWallet(address: string | null): KnownWallet | null {
  return address === null ? null : (KNOWN.get(address.toLowerCase()) ?? null);
}
