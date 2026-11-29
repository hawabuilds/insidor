/**
 * THE SIGN-IN PROVIDER'S WALLET API, SERVER SIDE: which wallets a person holds, and a signature on a
 * transaction for the one wallet a person let us sign for — their pot (the owner, 2026-11-28; store
 * 0199, services/trade pot.ts, services/notify pot.ts).
 *
 * Its own file beside the identity check because it is the other half of the same vendor: the same
 * app id, a second credential (the app secret) and a third (our authorization key), and none of the
 * token code. Nothing here is imported by the phone.
 *
 * ★ WE SIGN ONLY WHERE THE PERSON ADDED US. The provider refuses a signature on any wallet that does
 * not carry our key as a signer, and checks every instruction against the policy the person's app
 * attached when it added us (only the launchpad, its pool and the aggregator). So a bug here cannot
 * reach the person's main wallet, and cannot send their SOL anywhere: the provider says no first.
 *
 * ★ THE AUTHORIZATION KEY NEVER LEAVES THIS PROCESS. It signs each request (ECDSA P-256 over the
 * canonical JSON of method, url, body and the app-id header, the provider's documented scheme) and
 * is never logged, never put in an error, never sent. An error carries the provider's status and its
 * short error code only.
 *
 * What breaks if changed carelessly: the canonical form. The provider re-serialises the payload by
 * RFC 8785 (keys sorted, no spaces) and checks our signature over it; signing `JSON.stringify` of an
 * unsorted object fails every request with 401, which looks like a revoked key and is not one.
 */

import { createPrivateKey, sign as ecSign, type KeyObject } from 'node:crypto';

const API = 'https://api.privy.io';

export interface ProviderWallet {
  readonly id: string;
  readonly address: string;
  /** Signer ids the provider lists on this wallet beside its owner. */
  readonly signers: readonly string[];
}

export interface WalletApiConfig {
  readonly appId: string;
  readonly appSecret: string;
  /** `wallet-auth:<base64 PKCS8>`, as the dashboard gives it. Only the signing side needs it. */
  readonly authorizationKey?: string | null;
  readonly fetch: typeof globalThis.fetch;
  readonly timeoutMs?: number;
}

/** RFC 8785 for the JSON this file sends: objects with keys sorted by UTF-16 code unit, no whitespace. */
export function canonical(v: unknown): string {
  if (v === null || typeof v === 'boolean' || typeof v === 'number' || typeof v === 'string') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
  }
  throw new Error('not JSON');
}

export function readKey(authorizationKey: string): KeyObject {
  const b64 = authorizationKey.replace(/^wallet-auth:/, '').trim();
  return createPrivateKey({ key: Buffer.from(b64, 'base64'), format: 'der', type: 'pkcs8' });
}

/** The `privy-authorization-signature` header for one POST. */
export function authorizationSignature(key: KeyObject, appId: string, url: string, body: unknown): string {
  const payload = { version: 1, method: 'POST', url, body, headers: { 'privy-app-id': appId } };
  return ecSign('sha256', Buffer.from(canonical(payload)), key).toString('base64');
}

export class WalletApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string) {
    super(`wallet provider ${status} ${code}`);
    this.status = status;
    this.code = code;
  }
}

const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

export function walletApi(cfg: WalletApiConfig) {
  const basic = `Basic ${Buffer.from(`${cfg.appId}:${cfg.appSecret}`).toString('base64')}`;
  const key = cfg.authorizationKey ? readKey(cfg.authorizationKey) : null;
  const timeout = cfg.timeoutMs ?? 10_000;

  const call = async (method: 'GET' | 'POST', path: string, body?: unknown): Promise<Record<string, unknown>> => {
    const url = `${API}${path}`;
    const headers: Record<string, string> = { authorization: basic, 'privy-app-id': cfg.appId, 'content-type': 'application/json' };
    if (method === 'POST') {
      if (key === null) throw new WalletApiError(0, 'no_authorization_key');
      headers['privy-authorization-signature'] = authorizationSignature(key, cfg.appId, url, body);
    }
    const r = await cfg.fetch(url, { method, headers, ...(method === 'POST' ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(timeout) });
    const text = await r.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      /* A non-JSON reply is read as its status alone. */
    }
    if (!r.ok) throw new WalletApiError(r.status, (str(json['code']) ?? str(json['error']) ?? 'error').slice(0, 60));
    return json;
  };

  return {
    /** A person's Solana wallets as the provider holds them, with the signers on each. */
    async userWallets(userId: string): Promise<readonly ProviderWallet[]> {
      const q = new URLSearchParams({ user_id: userId, chain_type: 'solana', limit: '20' });
      const j = await call('GET', `/v1/wallets?${q.toString()}`);
      const data = Array.isArray(j['data']) ? (j['data'] as Record<string, unknown>[]) : [];
      return data.flatMap((w) => {
        const id = str(w['id']);
        const address = str(w['address']);
        if (id === null || address === null) return [];
        const signers = (Array.isArray(w['additional_signers']) ? (w['additional_signers'] as Record<string, unknown>[]) : []).flatMap((s) => str(s['signer_id']) ?? []);
        return [{ id, address, signers }];
      });
    },
    /** A signing policy, made once by tools/pot-setup.ts; answers its id. */
    async createPolicy(policy: Record<string, unknown>): Promise<string> {
      const j = await call('POST', '/v1/policies', policy);
      const id = str(j['id']);
      if (id === null) throw new WalletApiError(200, 'no_policy_id');
      return id;
    },
    /** Our signature on one transaction for one wallet; the provider checks the wallet's policy first. Base64 in, base64 out. */
    async signTransaction(walletId: string, transactionBase64: string): Promise<string> {
      const j = await call('POST', `/v1/wallets/${encodeURIComponent(walletId)}/rpc`, { method: 'signTransaction', params: { transaction: transactionBase64, encoding: 'base64' } });
      const signed = str((j['data'] as Record<string, unknown> | undefined)?.['signed_transaction']);
      if (signed === null) throw new WalletApiError(200, 'no_signed_transaction');
      return signed;
    },
  };
}

export type WalletApi = ReturnType<typeof walletApi>;
