/**
 * The callout board's edge: the key, the signing of a trade as its payer, the typed answers, and the rule that
 * a post is never retried after a timeout or a server error (only after a 401, which stores nothing).
 */

import { strict as assert } from 'node:assert';
import { generateKeyPairSync, verify } from 'node:crypto';
import { test } from 'node:test';

import { calloutBoard, calloutKey, fromBase58, readCreate, readEligibility, signAsPayer, toBase58 } from './callout.ts';

function secret(): { secret: string; pub: Uint8Array } {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const seed = privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32);
  const pub = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  return { secret: toBase58(Uint8Array.from(Buffer.concat([seed, pub]))), pub: Uint8Array.from(pub) };
}

test('base58 round-trips, leading zeros included', () => {
  for (const bytes of [Uint8Array.from([0, 0, 1, 2, 255]), Uint8Array.from([9, 8, 7]), new Uint8Array(32).fill(7)]) {
    assert.deepEqual(fromBase58(toBase58(bytes)), bytes);
  }
  assert.equal(toBase58(new Uint8Array(32)), '1'.repeat(32));
});

test('the key reads a 64-byte wallet export and signs verifiably', () => {
  const s = secret();
  const k = calloutKey(s.secret);
  assert.equal(k.address, toBase58(s.pub));
  const msg = new TextEncoder().encode('Sign in to pump.fun: 1');
  const pubKey = { key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(s.pub)]), format: 'der' as const, type: 'spki' as const };
  assert.ok(verify(null, msg, pubKey, k.sign(msg)));
  assert.throws(() => calloutKey('0OIl'), /not base58/);
  /* A mismatched public half is refused, and the message never carries the secret. */
  const other = secret();
  const bad = toBase58(Uint8Array.from([...fromBase58(s.secret).subarray(0, 32), ...fromBase58(other.secret).subarray(32)]));
  assert.throws(() => calloutKey(bad), (e: Error) => !e.message.includes(bad));
});

/** A legacy transaction with one signature slot and the given accounts. */
function tx(accounts: Uint8Array[]): string {
  const message = Uint8Array.from([1, 0, 0, accounts.length, ...accounts.flatMap((a) => [...a]), ...new Array(32).fill(3), 0]);
  return Buffer.from(Uint8Array.from([1, ...new Array(64).fill(0), ...message])).toString('base64');
}

test('a trade is signed only when our wallet pays for it', () => {
  const s = secret();
  const k = calloutKey(s.secret);
  const signed = Buffer.from(signAsPayer(tx([s.pub]), k), 'base64');
  assert.notDeepEqual([...signed.subarray(1, 65)], new Array(64).fill(0));
  assert.throws(() => signAsPayer(tx([secret().pub, s.pub]), k), /another wallet/);
});

test('eligibility answers are typed', () => {
  assert.equal(readEligibility(200, { eligible: true, preflight: { create: { verdict: 'ELIGIBLE' } } }).kind, 'eligible');
  assert.equal(readEligibility(200, { eligible: false, preflight: { create: { verdict: 'INSUFFICIENT_BALANCE' } } }).kind, 'not_holding');
  assert.equal(readEligibility(200, { eligible: false, reason: { type: 'EXISTING_CALLOUT' } }).kind, 'already');
  assert.equal(readEligibility(200, { preflight: { create: { verdict: 'RESTRICTED' } } }).kind, 'restricted');
  assert.equal(readEligibility(200, { preflight: { create: { verdict: 'COOLDOWN' } } }).kind, 'rate_limited');
  assert.equal(readEligibility(429, {}).kind, 'rate_limited');
  assert.equal(readEligibility(403, { message: 'Not allowed by CORS' }).kind, 'other');
});

test('create answers are typed; a server error is unsure, never refused', () => {
  assert.deepEqual(readCreate(201, { callout: { calloutId: 'abc' } }), { kind: 'posted', calloutId: 'abc' });
  assert.equal(readCreate(409, { code: 'DUPLICATE_CALLOUT' }).kind, 'already');
  assert.equal(readCreate(429, {}).kind, 'rate_limited');
  assert.equal(readCreate(502, {}).kind, 'unsure');
  assert.equal(readCreate(422, { code: 'INVALID_CONTENT' }).kind, 'refused');
});

function fakeFetch(answers: { path: RegExp; status: number; body?: unknown; throws?: boolean }[]) {
  const calls: string[] = [];
  const f = (async (url: string | URL | Request) => {
    const u = String(url);
    calls.push(u);
    if (u.endsWith('/auth/login')) return new Response('{}', { status: 201, headers: { 'set-cookie': 'auth_token=aaaa.bbbb.cccc; HttpOnly' } });
    const a = answers.find((x) => x.path.test(u));
    if (a === undefined) return new Response('{}', { status: 404 });
    answers.splice(answers.indexOf(a), 1);
    if (a.throws === true) throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    return new Response(JSON.stringify(a.body ?? {}), { status: a.status });
  }) as typeof globalThis.fetch;
  return { f, calls };
}

test('a post that fails on the server is sent once and is unsure', async () => {
  const { f, calls } = fakeFetch([{ path: /create/, status: 500 }, { path: /create/, status: 201, body: { callout: { calloutId: 'x' } } }]);
  const board = calloutBoard({ key: calloutKey(secret().secret), fetch: f, now: () => 1_000, timeoutMs: 1_000 });
  assert.equal((await board.create('coin', 'text')).kind, 'unsure');
  assert.equal(calls.filter((c) => c.endsWith('/callout/create')).length, 1);
});

test('a post that times out is unsure and not sent again', async () => {
  const { f, calls } = fakeFetch([{ path: /create/, status: 0, throws: true }]);
  const board = calloutBoard({ key: calloutKey(secret().secret), fetch: f, now: () => 1_000, timeoutMs: 1_000 });
  assert.deepEqual(await board.create('coin', 'text'), { kind: 'unsure', code: 'timeout' });
  assert.equal(calls.filter((c) => c.endsWith('/callout/create')).length, 1);
});

test('a 401 signs in again and posts once more', async () => {
  const { f, calls } = fakeFetch([{ path: /create/, status: 401 }, { path: /create/, status: 201, body: { callout: { calloutId: 'y' } } }]);
  const board = calloutBoard({ key: calloutKey(secret().secret), fetch: f, now: () => 1_000, timeoutMs: 1_000 });
  assert.deepEqual(await board.create('coin', 'text'), { kind: 'posted', calloutId: 'y' });
  assert.equal(calls.filter((c) => c.endsWith('/auth/login')).length, 2);
});

test('a real v0 transaction signed here verifies as the chain library reads it', async () => {
  const { Keypair, SystemProgram, TransactionMessage, VersionedTransaction } = await import('@solana/web3.js');
  const kp = Keypair.generate();
  const k = calloutKey(toBase58(kp.secretKey));
  assert.equal(k.address, kp.publicKey.toBase58());
  const message = new TransactionMessage({ payerKey: kp.publicKey, recentBlockhash: '11111111111111111111111111111111', instructions: [SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: Keypair.generate().publicKey, lamports: 1 })] }).compileToV0Message();
  const unsigned = Buffer.from(new VersionedTransaction(message).serialize()).toString('base64');
  const ours = VersionedTransaction.deserialize(Buffer.from(signAsPayer(unsigned, k), 'base64'));
  const theirs = new VersionedTransaction(message);
  theirs.sign([kp]);
  assert.deepEqual([...ours.signatures[0]!], [...theirs.signatures[0]!]);
});
