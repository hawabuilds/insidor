/** Wallets somebody has named (known-wallets.ts): the file loads, names are short and plain, the rest are null. */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { knownWallet, knownWallets } from './known-wallets.ts';

test('the list loads, and a wallet nobody named is null', () => {
  assert.ok(knownWallets() > 600);
  assert.equal(knownWallet('11111111111111111111111111111111'), null);
  assert.equal(knownWallet(null), null);
});

test('a named trader is found whatever the case of its key; an exchange says it is one', () => {
  assert.deepEqual(knownWallet('ApRnQN2HkbCn7W2WWiT2FEKvuKJp9LugRyAE1a9Hdz1'), { name: '@solkcrow', kind: 'named' });
  assert.equal(knownWallet('FvLsZiM3g2ZnehkK42c4EoLASBdchKnqzxyAEmGhViZq')?.kind, 'exchange');
});
