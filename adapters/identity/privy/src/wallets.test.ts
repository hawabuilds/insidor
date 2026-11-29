/**
 * The wallet API's request signature: the canonical form sorts keys at every depth with no spaces
 * (RFC 8785), the signature verifies with the key's public half over exactly that form, and the
 * authorization key never appears in a request's headers or body.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';

import { authorizationSignature, canonical, readKey, walletApi } from './wallets.ts';

const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const KEY = `wallet-auth:${pair.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')}`;

test('★ canonical JSON: keys sorted at every depth, no whitespace, undefined dropped', () => {
  assert.equal(canonical({ b: 1, a: { d: [1, 'x', null], c: true }, z: undefined }), '{"a":{"c":true,"d":[1,"x",null]},"b":1}');
});

test('★ the signature verifies over the canonical payload of method, url, body and the app-id header', () => {
  const body = { params: { transaction: 'AAA', encoding: 'base64' }, method: 'signTransaction' };
  const sig = authorizationSignature(readKey(KEY), 'app-1', 'https://api.privy.io/v1/wallets/w1/rpc', body);
  const payload = canonical({ version: 1, method: 'POST', url: 'https://api.privy.io/v1/wallets/w1/rpc', body, headers: { 'privy-app-id': 'app-1' } });
  assert.ok(verify('sha256', Buffer.from(payload), pair.publicKey, Buffer.from(sig, 'base64')));
  assert.ok(!verify('sha256', Buffer.from(JSON.stringify({ x: 1 })), pair.publicKey, Buffer.from(sig, 'base64')));
});

test('★ the key is never sent; a sign call names the wallet and returns the provider\'s signed transaction', async () => {
  const sent: { url: string; init: RequestInit }[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    sent.push({ url, init });
    return new Response(JSON.stringify({ data: { signed_transaction: 'SIGNED', encoding: 'base64' } }), { status: 200 });
  }) as unknown as typeof globalThis.fetch;
  const api = walletApi({ appId: 'app-1', appSecret: 'secret-1', authorizationKey: KEY, fetch });
  assert.equal(await api.signTransaction('w1', 'AAA'), 'SIGNED');
  const raw = JSON.stringify(sent);
  assert.ok(!raw.includes(KEY.replace('wallet-auth:', '')), 'the key is in no header or body');
  assert.equal(sent[0]?.url, 'https://api.privy.io/v1/wallets/w1/rpc');
  assert.ok(typeof (sent[0]?.init.headers as Record<string, string>)['privy-authorization-signature'] === 'string');
});

test('a person\'s wallets come back with the signers on each; an error carries a status and code only', async () => {
  const fetch = (async () => new Response(JSON.stringify({ data: [{ id: 'w1', address: 'Addr', additional_signers: [{ signer_id: 'q1', override_policy_ids: ['p1'] }] }, { id: 'w0', address: 'Main' }] }), { status: 200 })) as unknown as typeof globalThis.fetch;
  const api = walletApi({ appId: 'a', appSecret: 's', fetch });
  assert.deepEqual(await api.userWallets('did:privy:x'), [{ id: 'w1', address: 'Addr', signers: ['q1'] }, { id: 'w0', address: 'Main', signers: [] }]);
  const bad = walletApi({ appId: 'a', appSecret: 's', fetch: (async () => new Response('{"error":"Invalid auth"}', { status: 401 })) as unknown as typeof globalThis.fetch });
  await assert.rejects(bad.userWallets('x'), /wallet provider 401/);
  await assert.rejects(api.signTransaction('w1', 'AAA'), /no_authorization_key/, 'no key configured: no signing');
});
