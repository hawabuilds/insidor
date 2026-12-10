/**
 * The two PULL surfaces this venue reads: its own REST list, and a generic chain
 * RPC. The push surface is stream.ts and is a separate file for a separate
 * reason; this header used to argue that no such file should exist, and the
 * argument has been narrowed rather than deleted, because most of it still holds.
 *
 * WHAT IT ARGUED, AND WHAT SURVIVES. Streaming was rejected on three grounds:
 *
 *   - the winnable window is post-mint with a six-day median to peak, so 30–60
 *     seconds of polling latency buys nothing.  ★ STILL TRUE, and it is why the
 *     stream is not a latency argument. What it buys is completeness — a poll
 *     over an offset cursor cannot prove it saw the rows that appeared and
 *     scrolled past between two pages, and an unprovable window is a censored
 *     label rather than a slow one.
 *   - a creation stream decodes one program's create instruction, which makes it
 *     venue-specific rather than chain-specific.  ★ STILL TRUE, and it is why
 *     stream.ts is in this package, beside the venue it decodes, rather than in
 *     a service. Nothing above the adapter knows a create instruction exists.
 *   - it costs an always-on deployment, a paid RPC tier, reconnect logic, a
 *     durable cursor and gap backfill, permanently.  ★ THIS IS THE PART THAT
 *     CHANGED. The always-on process, the durable cursor and the coverage log
 *     were built anyway — services/chainwatch is that process, and it needs them
 *     whether it polls or listens. The paid RPC tier is not needed because the
 *     stream reads a free relay rather than decoding instructions ourselves. So
 *     the marginal cost is the reconnect logic in stream.ts and nothing else.
 *
 * The conclusion this file most protects is untouched and is enforced elsewhere:
 * a feed may never claim an exact mint time. A relayed event is second-hand, it
 * bounds the mint by its own arrival and no more, and mint-time.ts is where that
 * is decided for every path including this one.
 */

import { arr, num, rec, str, NotImplemented, VendorShapeError, VendorUnavailable } from '@insidor/vendor-kit';

import { readCurveAccount, type CurveAccount } from './curve-account.ts';
import { httpsUri } from './hostile.ts';

const VENDOR_RPC = 'solana-rpc';
const OLDEST_LABEL = 'POST rpc getTransactionsForAddress';
const CURVE_LABEL = 'POST rpc getAccountInfo';
const ASSET_LABEL = 'POST rpc getAsset';
const ASSET_BATCH_LABEL = 'POST rpc getAssetBatch';
const SIMULATE_LABEL = 'POST rpc simulateTransaction';
const SEND_LABEL = 'POST rpc sendTransaction';
const BALANCE_LABEL = 'POST rpc getTokenAccountsByOwner';
/** A picture link longer than this is not one an honest issuer wrote. */
const IMAGE_URI_MAX = 512;

/**
 * What a landed transaction moved, per owner, in base units as signed decimal strings: `lamports`
 * is each wallet's SOL change and `tokens` each owner's change in each coin. What the person's
 * balance did, never a quote.
 *
 * ★ A WALLET'S SOL IS ITS OWN ACCOUNT PLUS EVERY COIN ACCOUNT IT OWNS. Two things follow, both
 * measured on the owner's $TWO trade (10 Dec 2026): a pool trade pays and is paid in wrapped SOL,
 * which sits in a coin account; and a first buy opens the wallet's coin account, moving 0.0015 SOL
 * of rent into it that the sell did not take back. That rent is still the person's (closing the
 * account returns it), so counted from the wallet's account alone it read as 0.5% more spent on the
 * coin than was. The network fee does leave the wallet and is counted.
 */
export interface LandedChanges {
  readonly lamports: Readonly<Record<string, string>>;
  readonly tokens: readonly { readonly owner: string; readonly mint: string; readonly change: string }[];
}

export interface Landed {
  readonly ok: boolean;
  readonly payer: string | null;
  readonly accounts: readonly string[];
  /** Null when the reply carried no balances to read. */
  readonly changes: LandedChanges | null;
}

const WRAPPED_SOL = 'So11111111111111111111111111111111111111112';

/** A getTransaction reply → landed or not, its payer, the accounts it named, what it moved. Null when not found yet. */
export function readLanded(raw: unknown): Landed | null {
  const result = rec(raw).result;
  if (result === null || result === undefined) return null;
  const r = rec(result);
  const keys = arr(rec(rec(r.transaction).message).accountKeys).flatMap((k) => {
    const v = typeof k === 'string' ? k : str(rec(k).pubkey);
    return v === null ? [] : [v];
  });
  const meta = rec(r.meta);
  const err = meta.err;
  return { ok: err === null || err === undefined, payer: keys[0] ?? null, accounts: keys, changes: readChanges(meta, keys) };
}

const whole = (v: unknown): bigint | null => {
  if (typeof v === 'number' && Number.isSafeInteger(v)) return BigInt(v);
  return typeof v === 'string' && /^\d+$/.test(v) ? BigInt(v) : null;
};

function readChanges(meta: Record<string, unknown>, keys: readonly string[]): LandedChanges | null {
  const pre = arr(meta.preBalances);
  const post = arr(meta.postBalances);
  if (pre.length !== keys.length || post.length !== keys.length) return null;
  const lamports = new Map<string, bigint>();
  const add = (owner: string, by: bigint) => lamports.set(owner, (lamports.get(owner) ?? 0n) + by);
  keys.forEach((key, i) => {
    const a = whole(pre[i]);
    const b = whole(post[i]);
    if (a !== null && b !== null && a !== b) add(key, b - a);
  });
  /* Each coin account's SOL belongs to its owner: wrapped SOL, and rent. An account is listed on
     either side or both, so it is counted once, by its index. */
  const held = new Map<number, string>();
  for (const entry of [...arr(meta.preTokenBalances), ...arr(meta.postTokenBalances)]) {
    const index = num(rec(entry).accountIndex);
    const owner = str(rec(entry).owner);
    if (index !== null && owner !== null) held.set(index, owner);
  }
  for (const [index, owner] of held) {
    const key = keys[index];
    const a = whole(pre[index]);
    const b = whole(post[index]);
    if (key === undefined || a === null || b === null || a === b) continue;
    add(key, a - b);
    add(owner, b - a);
  }
  /* A coin account is keyed by owner and coin, so an account opened or closed by this transaction
     (present on one side only) counts from or to zero. */
  const coins = new Map<string, bigint>();
  const tally = (side: unknown, sign: bigint) => {
    for (const entry of arr(side)) {
      const e = rec(entry);
      const owner = str(e.owner);
      const mint = str(e.mint);
      const amount = whole(rec(e.uiTokenAmount).amount);
      if (owner === null || mint === null || amount === null) continue;
      const k = `${owner} ${mint}`;
      coins.set(k, (coins.get(k) ?? 0n) + sign * amount);
    }
  };
  tally(meta.preTokenBalances, -1n);
  tally(meta.postTokenBalances, 1n);
  const tokens: { owner: string; mint: string; change: string }[] = [];
  for (const [k, change] of coins) {
    if (change === 0n) continue;
    const [owner = '', mint = ''] = k.split(' ');
    /* Wrapped SOL is already in its owner's SOL, as that account's lamports. */
    if (mint !== WRAPPED_SOL) tokens.push({ owner, mint, change: change.toString() });
  }
  return { lamports: Object.fromEntries([...lamports].filter(([, v]) => v !== 0n).map(([o, v]) => [o, v.toString()])), tokens };
}

/**
 * A wallet's token accounts for one coin → its balance. Several accounts are summed; none is a
 * balance of zero — an ANSWER that the wallet holds none, which an outage (a throw) never is.
 * With no account there is no account to read the coin's decimals from, so they are null, never
 * 0: a buy sheet that divided a quote by 10^0 showed a first buy a million times too large.
 */
export function readTokenBalance(raw: unknown): { readonly amount: string; readonly decimals: number | null } {
  let total = 0n;
  let decimals: number | null = null;
  for (const entry of arr(rec(rec(raw).result).value)) {
    const amount = rec(rec(rec(rec(rec(rec(entry).account).data).parsed).info).tokenAmount);
    const raw = str(amount.amount);
    if (raw === null || !/^\d+$/.test(raw)) continue;
    total += BigInt(raw);
    decimals = num(amount.decimals) ?? decimals;
  }
  return { amount: total.toString(), decimals };
}

/** A simulation reply → would it land, and if not, why. Pure, so it is tested against a recorded reply. */
export function readSimulation(raw: unknown): Simulation {
  const value = rec(rec(rec(raw).result).value);
  const err = value.err;
  if (err === null || err === undefined) return { ok: true };
  const logs = arr(value.logs).flatMap((l) => (typeof l === 'string' ? [l] : []));
  return { ok: false, message: describeSimulationFailure(err, logs), logs };
}

/** Said when a failure is none of the known ones: plain, and true of every failed simulation. */
export const UNKNOWN_FAILURE = "This trade wouldn't go through right now. Try again in a moment.";

/**
 * Why a simulation failed, in words the order sheet can show. Trador's reading of the same
 * logs, kept: the common failures by name.
 *
 * ★ NEVER THE PROGRAM'S OWN WORDS. An Anchor error, an error number or a program address reaches
 * the person as nothing they can act on (the owner saw "AnchorError caused by account:
 * bonding_curve. Error Code: UnsupportedQuoteMint…" on a Buy, 23 Oct 2026). A failure that is not
 * one of these is said as `UNKNOWN_FAILURE`; the raw lines stay in the trade service's log.
 *
 * Only the program's text lines are read: `Program data:` and `Program return:` lines are base64,
 * and an error number like 6001 turns up inside them by chance.
 */
export function describeSimulationFailure(err: unknown, logs: readonly string[]): string {
  const joined = logs.filter((l) => !/^Program (data|return):/.test(l)).join('\n');
  const errJson = JSON.stringify(err) ?? '';
  if (/UnsupportedQuoteMint|Error Number: 6063|0x17af\b/i.test(joined)) return "This coin can't be bought here yet.";
  if (/6001|0x1771\b|TooMuchSolRequired|TooLittleSolReceived|SlippageToleranceExceeded|slippage/i.test(joined)) return 'The price moved past your slippage. Get a new quote and try again.';
  if (/insufficient lamports|insufficient funds|0x1\b/i.test(joined)) return 'Not enough SOL for this trade, its fees and the account rent.';
  if (/AccountNotFound/i.test(errJson)) return 'This wallet has no SOL yet. Fund it and try again.';
  if (/BondingCurveComplete|0x1775\b/i.test(joined)) return 'This coin has left its curve. Get a new quote to trade it in its pool.';
  return UNKNOWN_FAILURE;
}

/** One batch reply → address → picture link. Pure, so it is tested against a recorded reply. */
export function readImageUris(raw: unknown): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const entry of arr(rec(raw).result)) {
    const asset = rec(entry);
    const id = str(asset.id);
    const image = httpsUri(rec(rec(asset.content).links).image, IMAGE_URI_MAX);
    if (id !== null && image !== null) out.set(id, image);
  }
  return out;
}

/** One JSON-RPC call. An RPC error is unavailable, never an empty answer. */
async function rpc(config: SolanaVenueClientConfig, method: string, params: unknown, label: string): Promise<unknown> {
  let response: Response;
  try {
    response = await config.fetch(config.rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  } catch (error) {
    throw new VendorUnavailable(VENDOR_RPC, label, `request failed: ${error instanceof Error ? error.message : 'unknown'}`);
  }
  if (!response.ok) throw new VendorUnavailable(VENDOR_RPC, label, `responded ${response.status}`, response.status);
  const body = await response.json();
  const error = rec(body).error;
  if (error !== undefined && error !== null) throw new VendorUnavailable(VENDOR_RPC, label, `rpc error: ${JSON.stringify(error).slice(0, 200)}`);
  return body;
}

/**
 * The block time, in seconds, of an address's oldest transaction, from one oldest-first
 * reply. Null when the address has no transactions; an RPC error is unavailable, never null.
 */
export function readOldestBlockTime(raw: unknown): number | null {
  const r = rec(raw);
  if (r.error !== undefined && r.error !== null) {
    throw new VendorUnavailable(VENDOR_RPC, OLDEST_LABEL, `rpc error: ${JSON.stringify(r.error).slice(0, 200)}`);
  }
  const first = arr(rec(r.result).data)[0];
  if (first === undefined) return null;
  const blockTime = num(rec(first).blockTime);
  if (blockTime === null) throw new VendorShapeError(VENDOR_RPC, 'result.data[0].blockTime', 'is missing');
  return blockTime;
}

export interface LaunchpadClient {
  /** Newest coins first. Carries the venue's own creation timestamp. */
  listNewCoins(input: { readonly limit: number; readonly offset: number }): Promise<readonly unknown[]>;
  /** One coin, including its current virtual reserves. */
  getCoin(address: string): Promise<unknown>;
}

export interface ChainClient {
  /**
   * Oldest signature for a mint, used to confirm the launchpad's timestamp.
   * Generic: it decodes no program and works for any address on the chain.
   */
  oldestSignatureBlockTime(address: string): Promise<number | null>;
  /** Token program flags: mint and freeze authority, transfer hooks and fees. */
  tokenAccountState(address: string): Promise<unknown>;
  /** A coin's curve account by its address; null when the address holds no curve. */
  curveAccount(address: string): Promise<CurveAccount | null>;
  /** The link to a coin's metadata document, as its on-chain metadata names it; null when none. */
  metadataUri(mint: string): Promise<string | null>;
  /**
   * Each coin's picture link from its metadata, in one call for many coins. A coin the chain does
   * not know, or whose link is not plain https, is missing from the map — never given a guess.
   */
  imageUris(mints: readonly string[]): Promise<ReadonlyMap<string, string>>;
  /**
   * Run an unsigned transaction against the chain as it is now, without sending it. The answer
   * is either "it would land" or why it would not, in words a person can act on.
   */
  simulate(transactionBase64: string): Promise<Simulation>;
  /** Send a transaction the person already signed. Returns its signature. */
  send(signedBase64: string): Promise<string>;
  /** A landed transaction: whether it succeeded, who paid for it, and the accounts it named. Null: not found. */
  landed(signature: string): Promise<Landed | null>;
  /** How much of a coin a wallet holds, in base units, with the coin's decimals (null: no account to read them from). None held is zero. */
  tokenBalance(owner: string, mint: string): Promise<{ readonly amount: string; readonly decimals: number | null }>;
}

export type Simulation =
  | { readonly ok: true }
  | { readonly ok: false; readonly message: string; readonly logs: readonly string[] };

export interface SolanaVenueClientConfig {
  readonly launchpadBaseUrl: string;
  readonly rpcUrl: string;
  readonly fetch: typeof globalThis.fetch;
}

export function launchpadClient(_config: SolanaVenueClientConfig): LaunchpadClient {
  return {
    listNewCoins: async (_input) => {
      // GET {launchpadBaseUrl}/coins?sort=created_timestamp&order=DESC&limit=&offset=
      //   `created_timestamp` was present on 130 of 130 coins sampled.
      throw new NotImplemented('GET /coins?sort=created_timestamp');
    },
    getCoin: async (_address) => {
      // GET {launchpadBaseUrl}/coins/{address}
      //   Carries virtual_sol_reserves / virtual_token_reserves — the quote inputs.
      throw new NotImplemented('GET /coins/{address}');
    },
  };
}

export function chainClient(config: SolanaVenueClientConfig): ChainClient {
  return {
    /* ★ OLDEST FIRST, ONE ROW. `getSignaturesForAddress` returns newest first, so the
       oldest entry of a graduated coin is behind every trade it ever had — hundreds of
       thousands of rows, page by page. `getTransactionsForAddress` with `sortOrder: 'asc'`
       answers in one call, and is an extension only some RPC providers serve: on one that
       does not, this fails as unavailable rather than falling back to the unbounded walk.
       The oldest entry's blockTime matched the launchpad timestamp to the second on fresh
       mints; disagreement is what makes mint time unknown. */
    oldestSignatureBlockTime: async (address) => {
      let response: Response;
      try {
        response = await config.fetch(config.rpcUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'getTransactionsForAddress',
            params: [address, { sortOrder: 'asc', limit: 1, transactionDetails: 'signatures' }],
          }),
        });
      } catch (error) {
        throw new VendorUnavailable(VENDOR_RPC, OLDEST_LABEL, `request failed: ${error instanceof Error ? error.message : 'unknown'}`);
      }
      if (!response.ok) throw new VendorUnavailable(VENDOR_RPC, OLDEST_LABEL, `responded ${response.status}`, response.status);
      return readOldestBlockTime(await response.json());
    },
    curveAccount: async (address) => {
      const raw = await rpc(config, 'getAccountInfo', [address, { encoding: 'base64' }], CURVE_LABEL);
      const value = rec(rec(raw).result).value;
      if (value === null || value === undefined) return null;
      const v = rec(value);
      const data = arr(v.data)[0];
      const owner = str(v.owner);
      if (typeof data !== 'string' || owner === null) throw new VendorShapeError(VENDOR_RPC, 'result.value', 'has no data or owner');
      return readCurveAccount(Buffer.from(data, 'base64'), owner);
    },
    /* An indexing RPC's asset read: one call that returns the metadata account's `uri`, which a
       generic RPC would need an address derivation and a layout decode to reach. */
    metadataUri: async (mint) => {
      const raw = await rpc(config, 'getAsset', { id: mint }, ASSET_LABEL);
      return str(rec(rec(rec(raw).result).content).json_uri);
    },
    imageUris: async (mints) => (mints.length === 0 ? new Map() : readImageUris(await rpc(config, 'getAssetBatch', { ids: mints }, ASSET_BATCH_LABEL))),
    /* The signature is not checked and the blockhash is replaced: this asks "would the program
       accept this now", which is the question before a person is asked to sign. */
    simulate: async (transactionBase64) =>
      readSimulation(await rpc(config, 'simulateTransaction', [transactionBase64, { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' }], SIMULATE_LABEL)),
    landed: async (signature) => readLanded(await rpc(config, 'getTransaction', [signature, { encoding: 'jsonParsed', commitment: 'confirmed', maxSupportedTransactionVersion: 0 }], 'POST rpc getTransaction')),
    tokenBalance: async (owner, mint) =>
      readTokenBalance(await rpc(config, 'getTokenAccountsByOwner', [owner, { mint }, { encoding: 'jsonParsed', commitment: 'confirmed' }], BALANCE_LABEL)),
    send: async (signedBase64) => {
      const raw = await rpc(config, 'sendTransaction', [signedBase64, { encoding: 'base64', preflightCommitment: 'confirmed', maxRetries: 3 }], SEND_LABEL);
      const signature = str(rec(raw).result);
      if (signature === null) throw new VendorShapeError(VENDOR_RPC, SEND_LABEL, 'no signature in the reply');
      return signature;
    },
    /* The mint account, parsed: its mint and freeze authorities and, on Token-2022, its transfer fee and
       hook extensions. Returned as the RPC's `result` ({ context, value }), the shape assess.ts
       `toTransferRules` decodes; an account that does not exist comes back with `value: null`. */
    tokenAccountState: async (address) =>
      rec(await rpc(config, 'getAccountInfo', [address, { encoding: 'jsonParsed', commitment: 'confirmed' }], CURVE_LABEL)).result,
  };
}
