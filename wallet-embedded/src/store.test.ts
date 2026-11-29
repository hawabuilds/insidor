/**
 * The port's rules, driven through the bridge with no SDK: connect resolves with the outcome;
 * closing the sign-in is refused, not failed; signed in without a wallet yet is connecting; a
 * vendor error is `internal` with nothing of the vendor's in it; and nothing hands out a signer.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { embeddedWallet, emailErrorOf, NotOwnWallet, providerWallets, tokenExpiresAt, type Actions, type Broadcast } from './store.ts';

function setup(opts: { broadcast?: Broadcast; sign?: (p: Uint8Array) => Promise<Uint8Array>; exportWindow?: () => Promise<unknown>; email?: { send?: () => Promise<void>; login?: () => Promise<void> }; renew?: () => Promise<string | null>; now?: () => number } = {}) {
  const { wallet, bridge } = embeddedWallet({ ...(opts.broadcast === undefined ? {} : { broadcast: opts.broadcast }), ...(opts.now === undefined ? {} : { now: opts.now }) });
  const calls: string[] = [];
  bridge.actions({
    signIn: (via?: string) => void calls.push(via === undefined ? 'signIn' : `signIn:${via}`),
    signOut: async () => void calls.push('signOut'),
    showExport: opts.exportWindow ?? (async () => void calls.push('export')),
    linkWallet: () => void calls.push('link'),
    sendEmailCode: opts.email?.send ?? (async (email: string) => void calls.push(`code:${email}`)),
    loginWithEmailCode: opts.email?.login ?? (async (code: string) => void calls.push(`login:${code}`)),
    signTransaction: opts.sign ?? (async (p) => {
      calls.push('sign');
      return new Uint8Array([...p, 9]);
    }),
    renewToken: opts.renew ?? (async () => {
      calls.push('renew');
      return null;
    }),
  });
  bridge.snapshot({ ready: true, signedIn: false, address: null });
  return { wallet, bridge, calls };
}

test('with no sign-in configured, the wallet is unavailable and connect asks nothing', async () => {
  const { wallet } = embeddedWallet();
  assert.deepEqual(wallet.state(), { kind: 'unavailable' });
  assert.deepEqual(await wallet.connect(), { kind: 'unavailable' });
});

test('★ connect opens the sign-in and resolves connected once the embedded wallet exists', async () => {
  const { wallet, bridge, calls } = setup();
  const result = wallet.connect();
  assert.deepEqual(calls, ['signIn']);
  assert.equal(wallet.state().kind, 'connecting');
  bridge.snapshot({ ready: true, signedIn: true, address: null });
  assert.equal(wallet.state().kind, 'connecting', 'signed in, wallet still being created');
  bridge.snapshot({ ready: true, signedIn: true, address: 'Addr1111' });
  assert.deepEqual(await result, { kind: 'connected', account: 'Addr1111', network: 'solana:mainnet' });
});

test('★ closing the sign-in is refused, never a failure', async () => {
  const { wallet, bridge } = setup();
  const result = wallet.connect();
  bridge.signInEnded('closed');
  assert.deepEqual(await result, { kind: 'refused' });
});

test('★ a vendor error is failed: internal, and carries nothing of the vendor\'s', async () => {
  const { wallet, bridge } = setup();
  const result = wallet.connect();
  bridge.signInEnded('error');
  assert.deepEqual(await result, { kind: 'failed', code: 'internal' });
});

test('★ nothing hands out a signer in this phase, connected or not', async () => {
  const { wallet, bridge } = setup();
  bridge.snapshot({ ready: true, signedIn: true, address: 'Addr1111' });
  assert.equal(wallet.state().kind, 'connected');
  assert.equal(wallet.signer(), null);
});

test('disconnect signs out, and the state follows the vendor back to disconnected', async () => {
  const { wallet, bridge, calls } = setup();
  bridge.snapshot({ ready: true, signedIn: true, address: 'Addr1111' });
  await wallet.disconnect();
  assert.ok(calls.includes('signOut'));
  bridge.snapshot({ ready: true, signedIn: false, address: null });
  assert.equal(wallet.state().kind, 'disconnected');
});

test('a throwing subscriber does not starve the others', () => {
  const { wallet, bridge } = setup();
  const seen: string[] = [];
  wallet.subscribe(() => {
    throw new Error('boom');
  });
  wallet.subscribe((s) => void seen.push(s.kind));
  bridge.snapshot({ ready: true, signedIn: true, address: 'Addr1111' });
  assert.deepEqual(seen, ['connected']);
});

test('★ sign and send: signed by the wallet, sent by the caller, and the signature comes back', async () => {
  const sent: number[][] = [];
  const { wallet, bridge, calls } = setup({ broadcast: async (signed) => { sent.push([...signed]); return { ok: true, ref: 'SIG' }; } });
  assert.deepEqual(await wallet.signAndSendTransaction(new Uint8Array([1])), { kind: 'unavailable' }, 'not connected: nothing to sign with');
  bridge.snapshot({ ready: true, signedIn: true, address: 'Addr1' });
  assert.deepEqual(await wallet.signAndSendTransaction(new Uint8Array([1, 2])), { kind: 'sent', ref: 'SIG' });
  assert.deepEqual(sent, [[1, 2, 9]]);
  assert.deepEqual(calls, ['sign']);
});

test('★ a person declining is refused, not failed; and nothing is sent', async () => {
  let sends = 0;
  const { wallet, bridge } = setup({
    broadcast: async () => { sends += 1; return { ok: true, ref: 'x' }; },
    sign: async () => { throw new Error('User rejected the request'); },
  });
  bridge.snapshot({ ready: true, signedIn: true, address: 'Addr1' });
  assert.deepEqual(await wallet.signAndSendTransaction(new Uint8Array([1])), { kind: 'refused' });
  assert.equal(sends, 0);
});

test('★ closing the approve window is refused even when the vendor wraps it in a "failed" error', async () => {
  const { wallet, bridge } = setup({
    broadcast: async () => ({ ok: true, ref: 'x' }),
    sign: async () => { throw new Error('Failed to connect to wallet', { cause: new Error('User exited the modal before submitting the transaction') }); },
  });
  bridge.snapshot({ ready: true, signedIn: true, address: 'Addr1' });
  assert.deepEqual(await wallet.signAndSendTransaction(new Uint8Array([1])), { kind: 'refused' });
  const broken = setup({
    broadcast: async () => ({ ok: true, ref: 'x' }),
    sign: async () => { throw new Error('Failed to connect to wallet', { cause: new Error('timeout') }); },
  });
  broken.bridge.snapshot({ ready: true, signedIn: true, address: 'Addr1' });
  assert.deepEqual(await broken.wallet.signAndSendTransaction(new Uint8Array([1])), { kind: 'failed', code: 'internal' });
});

test('signed but not taken by the network says why; with no way to send, there is no signing at all', async () => {
  const declined = setup({ broadcast: async () => ({ ok: false, why: 'Blockhash expired.' }) });
  declined.bridge.snapshot({ ready: true, signedIn: true, address: 'Addr1' });
  assert.deepEqual(await declined.wallet.signAndSendTransaction(new Uint8Array([1])), { kind: 'not-sent', why: 'Blockhash expired.' });
  const nowhere = setup();
  nowhere.bridge.snapshot({ ready: true, signedIn: true, address: 'Addr1' });
  assert.deepEqual(await nowhere.wallet.signAndSendTransaction(new Uint8Array([1])), { kind: 'unavailable' });
  assert.deepEqual(nowhere.calls, [], 'never asked to sign');
});

test('who signed in: the X account\'s name, handle and picture, and nothing once signed out', () => {
  const { wallet, bridge } = setup();
  bridge.snapshot({ ready: true, signedIn: true, address: 'Addr1', identity: { name: 'Mercury', handle: 'mercury', pictureUrl: null } });
  assert.deepEqual(wallet.identity(), { name: 'Mercury', handle: 'mercury', pictureUrl: null });
  bridge.snapshot({ ready: true, signedIn: false, address: null, identity: { name: 'Mercury', handle: 'mercury', pictureUrl: null } });
  assert.equal(wallet.identity(), null);
});

test('sign-in can go straight to the method the person chose', async () => {
  const { wallet, calls } = setup();
  void wallet.connect('google');
  void wallet.connect('x');
  assert.deepEqual(calls.slice(0, 1), ['signIn:google']);
});

test('★ the key export answers with a word, never with anything the provider\'s window handed back', async () => {
  const SECRET = '4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi';
  const { wallet, bridge } = setup({ exportWindow: async () => ({ privateKey: SECRET }) });
  assert.equal(await wallet.showKeyExport(), 'unavailable', 'signed out: nothing to export');
  bridge.snapshot({ ready: true, signedIn: true, address: 'Addr1111' });
  const outcome = await wallet.showKeyExport();
  assert.equal(outcome, 'shown');
  assert.ok(!JSON.stringify({ outcome, state: wallet.state(), id: wallet.identity() }).includes(SECRET), 'nothing the window returned leaves the store');
  const failing = setup({ exportWindow: async () => { throw new Error(`leaked ${SECRET}`); } });
  failing.bridge.snapshot({ ready: true, signedIn: true, address: 'Addr1111' });
  assert.equal(await failing.wallet.showKeyExport(), 'failed', 'a failure is a word too, not the vendor\'s message');
});

test('★ a linked wallet gives us an address to view and a word about how linking went — never a key', async () => {
  const { wallet, bridge, calls } = setup();
  assert.equal(await wallet.linkWallet(), 'unavailable', 'signed out: nothing to link to');
  bridge.snapshot({ ready: true, signedIn: true, address: 'Addr1111', token: 'id-token', linked: [] });
  const pending = wallet.linkWallet();
  assert.deepEqual(calls, ['link'], "the provider's own window opens");
  bridge.linkEnded('linked');
  assert.equal(await pending, 'linked');
  let heard = 0;
  wallet.subscribe(() => (heard += 1));
  bridge.snapshot({ ready: true, signedIn: true, address: 'Addr1111', token: 'id-token', linked: ['Phantom111'] });
  assert.deepEqual(wallet.linkedWallets(), ['Phantom111']);
  assert.equal(heard, 1, 'the screens hear a wallet joined');
  const closed = wallet.linkWallet();
  bridge.linkEnded('closed');
  assert.equal(await closed, 'refused');
  const port = wallet as unknown as Record<string, unknown>;
  for (const name of Object.keys(port)) assert.ok(!/key|secret|seed|mnemonic/i.test(name) || name === 'showKeyExport', `the port has no ${name}`);
});

test('the identity token is offered only while signed in', () => {
  const { wallet, bridge } = setup();
  bridge.snapshot({ ready: true, signedIn: false, address: null, token: 'stale' });
  assert.equal(wallet.sessionToken(), null);
  bridge.snapshot({ ready: true, signedIn: true, address: 'Addr1111', token: 'id-token' });
  assert.equal(wallet.sessionToken(), 'id-token');
});

/** A token-shaped string whose `exp` is `expSec`; nothing here verifies the signature. */
const tokenUntil = (expSec: number, tag = 'a'): string => `h.${btoa(JSON.stringify({ exp: expSec, tag })).replace(/=+$/, '')}.s`;

test('tokenExpiresAt reads exp in ms, and null from anything that is not a token', () => {
  assert.equal(tokenExpiresAt(tokenUntil(1_000)), 1_000_000);
  assert.equal(tokenExpiresAt('not-a-token'), null);
  assert.equal(tokenExpiresAt(''), null);
});

test('★ a token with time left is sent as held; one near its end is renewed first, and the renewal is kept', async () => {
  let t = 0;
  let renewals = 0;
  const { wallet, bridge } = setup({ now: () => t, renew: async () => (renewals += 1, tokenUntil(100_000, 'new')) });
  const old = tokenUntil(3_600);
  bridge.snapshot({ ready: true, signedIn: true, address: 'Addr1111', token: old });
  assert.equal(await wallet.freshSessionToken(), old, 'an hour left: no renewal');
  assert.equal(renewals, 0);
  t = 3_570_000; /* thirty seconds left */
  const fresh = await wallet.freshSessionToken();
  assert.equal(fresh, tokenUntil(100_000, 'new'));
  assert.equal(renewals, 1);
  assert.equal(wallet.sessionToken(), fresh, 'the renewed token is the one held now');
});

test('★ a token already run out is renewed, ten calls at once renew once, and force renews a token with time left', async () => {
  let renewals = 0;
  const { wallet, bridge } = setup({ now: () => 10_000_000, renew: async () => (renewals += 1, tokenUntil(99_999, String(renewals))) });
  bridge.snapshot({ ready: true, signedIn: true, address: 'Addr1111', token: tokenUntil(1) });
  const all = await Promise.all(Array.from({ length: 10 }, () => wallet.freshSessionToken()));
  assert.equal(renewals, 1);
  assert.ok(all.every((x) => x === tokenUntil(99_999, '1')));
  assert.equal(await wallet.freshSessionToken(true), tokenUntil(99_999, '2'));
});

test('a renewal that fails sends what is held, and signed out there is no token to renew', async () => {
  const { wallet, bridge, calls } = setup({ now: () => 10_000_000, renew: async () => Promise.reject(new Error('offline')) });
  assert.equal(await wallet.freshSessionToken(), null);
  const held = tokenUntil(1);
  bridge.snapshot({ ready: true, signedIn: true, address: 'Addr1111', token: held });
  assert.equal(await wallet.freshSessionToken(), held);
  assert.ok(!calls.includes('renew'));
});

test('★ email sign-in: a code sent, the right code signs in and the state follows; nothing throws', async () => {
  const { wallet, bridge, calls } = setup();
  assert.equal(await wallet.sendEmailCode('  hawa@gmail.com '), 'sent');
  assert.equal(await wallet.sendEmailCode('not an address'), 'invalid-email', 'checked before the vendor is asked');
  assert.deepEqual(calls, ['code:hawa@gmail.com']);
  assert.equal(await wallet.signInWithEmailCode('12345'), 'wrong-code', 'six digits or it is not a code');
  assert.equal(await wallet.signInWithEmailCode('482913'), 'signed-in');
  assert.equal(wallet.state().kind, 'connecting', 'signed in, the wallet on its way');
  bridge.snapshot({ ready: true, signedIn: true, address: 'Addr1111' });
  assert.equal(wallet.state().kind, 'connected');
});

test('★ a vendor error on email sign-in is one of our words, never its message', async () => {
  const vendor = (privyErrorCode: string) => Object.assign(new Error(`secret detail ${privyErrorCode}`), { privyErrorCode });
  const wrong = setup({ email: { login: async () => Promise.reject(vendor('invalid_credentials')) } });
  assert.equal(await wrong.wallet.signInWithEmailCode('000000'), 'wrong-code');
  assert.equal(wrong.wallet.state().kind, 'disconnected', 'a wrong code leaves the door as it was');
  const often = setup({ email: { send: async () => Promise.reject(vendor('too_many_requests')) } });
  assert.equal(await often.wallet.sendEmailCode('a@b.co'), 'too-many');
  const odd = setup({ email: { send: async () => Promise.reject(new Error('boom')) } });
  assert.equal(await odd.wallet.sendEmailCode('a@b.co'), 'failed');
  assert.equal(emailErrorOf({ privyErrorCode: 'missing_or_invalid_token' }), 'expired');
  assert.equal(emailErrorOf('anything'), 'failed');
});

test('a sign-in finished after the provider\'s page came back is connecting until the wallet is there, and an error is failed', () => {
  const { wallet, bridge } = setup();
  bridge.signInPending();
  assert.equal(wallet.state().kind, 'connecting');
  bridge.signInEnded('error');
  assert.deepEqual(wallet.state(), { kind: 'failed', code: 'internal' });
});

test('with no sign-in configured, the email calls answer unavailable', async () => {
  const { wallet } = embeddedWallet();
  assert.equal(await wallet.sendEmailCode('a@b.co'), 'unavailable');
  assert.equal(await wallet.signInWithEmailCode('123456'), 'unavailable');
});

/* ── the pot ─────────────────────────────────────────────────────────── */

const privy = (address: string, walletIndex: number | null, imported = false) => ({ type: 'wallet', chainType: 'solana', walletClientType: 'privy', address, walletIndex, imported });

test('★ the pot is never the primary wallet, whichever order the vendor lists them in', () => {
  assert.deepEqual(providerWallets([privy('Main', 0)]), { primary: 'Main', pots: [] });
  assert.deepEqual(providerWallets([privy('Pot', 1), privy('Main', 0)]), { primary: 'Main', pots: ['Pot'] });
  assert.deepEqual(providerWallets([privy('Main', 0), privy('Pot', 1)]), { primary: 'Main', pots: ['Pot'] });
  /* An index the vendor did not report: the old rule, the first one listed. */
  assert.deepEqual(providerWallets([privy('Old', null)]), { primary: 'Old', pots: [] });
  /* An imported wallet is the person's own, never taken for a pot. */
  assert.deepEqual(providerWallets([privy('Imp', 1, true), privy('Pot', 2)]), { primary: 'Imp', pots: ['Pot'] });
  /* Outside wallets and other chains are neither. */
  assert.deepEqual(providerWallets([{ type: 'wallet', chainType: 'solana', walletClientType: 'phantom', address: 'Ph', walletIndex: null }, { type: 'wallet', chainType: 'ethereum', walletClientType: 'privy', address: '0x', walletIndex: 0 }]), { primary: null, pots: [] });
  /* Only a pot: no primary is invented from it. */
  assert.deepEqual(providerWallets([privy('Pot', 1)]), { primary: null, pots: ['Pot'] });
});

function potSetup(extra: Partial<Actions>, broadcast: Broadcast = async () => ({ ok: true, ref: 'sig' })) {
  const { wallet, bridge } = embeddedWallet({ broadcast });
  bridge.actions({
    signIn: () => undefined, signOut: async () => undefined, showExport: async () => undefined, linkWallet: () => undefined,
    sendEmailCode: async () => undefined, loginWithEmailCode: async () => undefined,
    signTransaction: async (p) => p, renewToken: async () => null,
    ...extra,
  });
  bridge.snapshot({ ready: true, signedIn: true, address: 'Main' });
  return wallet;
}

test('★ creating the pot answers its address, a closed prompt is refused, and the main wallet is never handed back as the pot', async () => {
  const grants: unknown[] = [];
  const made = potSetup({ createPot: async (g) => { grants.push(g); return 'Pot'; } });
  assert.deepEqual(await made.createPot?.({ signerId: 's1', limitsId: 'l1' }), { kind: 'created', account: 'Pot' });
  assert.deepEqual(grants, [{ signerId: 's1', limitsId: 'l1' }]);
  assert.deepEqual(made.state(), { kind: 'connected', account: 'Main', network: 'solana:mainnet' }, 'the connected account is still the first wallet');
  const same = potSetup({ createPot: async () => 'Main' });
  assert.deepEqual(await same.createPot?.({ signerId: 's', limitsId: 'l' }), { kind: 'failed', code: 'internal' });
  const closed = potSetup({ createPot: async () => Promise.reject(new Error('User exited the flow')) });
  assert.deepEqual(await closed.createPot?.({ signerId: 's', limitsId: 'l' }), { kind: 'refused' });
  const none = potSetup({});
  assert.deepEqual(await none.createPot?.({ signerId: 's', limitsId: 'l' }), { kind: 'unavailable' });
});

test('★ a withdrawal is signed by the named wallet and sent; a wallet that is not the person\'s is unavailable, never signed', async () => {
  const signedBy: string[] = [];
  const w = potSetup({
    signTransactionWith: async (from, p) => {
      if (from !== 'Pot') throw new NotOwnWallet();
      signedBy.push(from);
      return p;
    },
  });
  assert.deepEqual(await w.signAndSendTransactionFrom?.('Pot', new Uint8Array([1])), { kind: 'sent', ref: 'sig' });
  assert.deepEqual(await w.signAndSendTransactionFrom?.('Stranger', new Uint8Array([1])), { kind: 'unavailable' });
  assert.deepEqual(signedBy, ['Pot']);
  const declined = potSetup({ signTransactionWith: async () => Promise.reject(new Error('User rejected the request')) });
  assert.deepEqual(await declined.signAndSendTransactionFrom?.('Pot', new Uint8Array([1])), { kind: 'refused' });
});
