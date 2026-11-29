/**
 * The Info tab's holders off the wire (holders.ts): shares kept as fractions, an unwatched launch block
 * read as not recorded, never a bundle of 0, and only the chain's own names passed on.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { decodeCoinHolders } from './holders.ts';

const W = '2XYjLrTe9mPqkVHGvZ3n2u7S3fBcQd6y9W8xZJp4pump';

test('★ a read: shares as fractions, the chain\'s names, the bundle bought against held', () => {
  const h = decodeCoinHolders({
    kind: 'read',
    top: [{ wallet: W, share: { v: 0.052 }, kind: 'pool', name: 'PumpSwap pool' }, { wallet: W, share: { v: 0.03 }, kind: 'bundle', name: 'Bundle' }, { wallet: W, share: { v: 0.02 }, kind: null, name: 'Binance' }],
    top10: { v: 0.25 }, pools: { v: 0.05 }, dev: { v: 0 }, organic: { v: 0.6 },
    bundle: { v: { wallets: 7, bought: { v: 0.3 }, holds: { v: 0.12 } } },
  });
  assert.equal(h.kind, 'read');
  if (h.kind !== 'read') return;
  assert.deepEqual(h.top.map((t) => t.name), ['PumpSwap pool', 'Bundle', null], 'a name not on the list is dropped, never shown as it came');
  assert.deepEqual(h.bundle, { kind: 'recorded', wallets: 7, bought: { known: true, amount: 0.3 }, holds: { known: true, amount: 0.12 } });
  assert.deepEqual(h.dev, { known: true, amount: 0 }, 'a dev who holds none is a fact of 0');
});

test('★ a launch block not watched: not recorded, never 0%', () => {
  const h = decodeCoinHolders({ kind: 'read', top: [], top10: { v: 0 }, pools: { v: 0 }, dev: { v: null, why: 'not_recorded' }, organic: { v: null, why: 'not_recorded' }, bundle: { v: null, why: 'not_recorded' } });
  if (h.kind !== 'read') throw new Error('read');
  assert.deepEqual(h.bundle, { kind: 'not_recorded' });
  assert.equal(h.organic.known, false);
});

test('the chain silent: unavailable; a share outside 0..1 is unreadable', () => {
  assert.deepEqual(decodeCoinHolders({ kind: 'unavailable' }), { kind: 'unavailable' });
  const h = decodeCoinHolders({ kind: 'read', top: [{ wallet: 'not a wallet', share: { v: 3 }, kind: 'x', name: null }], top10: {}, pools: {}, dev: {}, organic: {}, bundle: {} });
  if (h.kind !== 'read') throw new Error('read');
  assert.deepEqual(h.top[0], { wallet: null, label: null, share: { known: false, pending: 'unreadable' }, kind: null, name: null });
});

test('a wallet somebody named carries the name; a long or odd one is dropped, never drawn', () => {
  const row = (label: unknown) => {
    const h = decodeCoinHolders({ kind: 'read', top: [{ wallet: 'ApRnQN2HkbCn7W2WWiT2FEKvuKJp9LugRyAE1a9Hdz1', share: { v: 0.02 }, kind: null, name: null, label }], top10: {}, pools: {}, dev: {}, organic: {}, bundle: {} });
    return h.kind === 'read' ? h.top[0]?.label : undefined;
  };
  assert.deepEqual(row({ name: '@solkcrow', kind: 'named' }), { text: '@solkcrow', kind: 'named' });
  assert.deepEqual(row({ name: 'MEXC', kind: 'exchange' }), { text: 'MEXC', kind: 'exchange' });
  assert.equal(row({ name: '<b>buy now</b>', kind: 'named' }), null);
  assert.equal(row({ name: 'x'.repeat(40), kind: 'named' }), null);
  assert.equal(row(null), null);
});

test('★ snipers, the dev\'s detail and the first buyers decode; an unwatched launch is not recorded', () => {
  const h = decodeCoinHolders({
    kind: 'read', top: [], top10: { v: 0.2 }, pools: { v: 0.1 }, dev: { v: 0 }, organic: { v: 0.5 },
    bundle: { v: { wallets: 5, bought: { v: 0.187 }, holds: { v: 0 } } },
    snipers: { v: null, why: 'not_recorded' },
    devInfo: { v: { wallet: W, bought: { v: 0.104 }, holds: { v: 0 }, sold: { v: 1 }, sol: { v: 116.1 } } },
    first: { v: { bought: { v: 0.5 }, holds: { v: 0.01 }, buyers: [{ wallet: W, kind: 'dev', bought: { v: 0.104 }, holds: { v: 0 }, sol: { v: 116.1 } }] } },
  });
  if (h.kind !== 'read') throw new Error('read');
  assert.deepEqual(h.snipers, { kind: 'not_recorded' });
  assert.deepEqual(h.devInfo, { kind: 'recorded', wallet: W, bought: { known: true, amount: 0.104 }, holds: { known: true, amount: 0 }, sold: { known: true, amount: 1 }, sol: { known: true, amount: 116.1 } });
  assert.equal(h.first.kind, 'recorded');
  if (h.first.kind === 'recorded') assert.deepEqual(h.first.buyers[0]?.sol, { known: true, amount: 116.1 }, 'SOL is an amount, not held to a share\'s 0..1');
});

test('★ the holder count, the real holders and the hour\'s volume decode; each unknown keeps its reason', () => {
  const base = { kind: 'read', top: [], top10: {}, pools: {}, dev: {}, organic: {}, bundle: {}, snipers: {}, devInfo: {}, first: {} };
  const h = decodeCoinHolders({ ...base, holderCount: { v: 4064, atLeast: false }, realHolders: { v: { total: 4064, dust: 907, equalSplit: 0, real: 3157 } }, volume1h: { v: { since: 1, total: 73_100, roundTrip: 9_000, repeat: 4_800, real: 59_300 } } });
  if (h.kind !== 'read') throw new Error('read');
  assert.deepEqual(h.holderCount, { kind: 'read', count: 4064, atLeast: false });
  assert.deepEqual(h.realHolders, { kind: 'read', total: 4064, dust: 907, equalSplit: 0, real: 3157 });
  assert.equal(h.volume1h.kind === 'read' ? h.volume1h.real : null, 59_300);
  const u = decodeCoinHolders({ ...base, holderCount: { v: null, why: 'unreadable' }, realHolders: { v: null, why: 'too_many' }, volume1h: { v: null, why: 'not_watched' } });
  if (u.kind !== 'read') throw new Error('read');
  assert.deepEqual([u.holderCount, u.realHolders, u.volume1h], [{ kind: 'unread' }, { kind: 'unread', why: 'too_many' }, { kind: 'unread' }]);
});
