/**
 * A coin created here is a plain SOL-priced pump.fun coin: the create instruction, built offline
 * by the launchpad's own SDK, carries no quote mint, no quote vault and no quote-control account.
 */

import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';

import { Keypair, PublicKey } from '@solana/web3.js';

import { readLanded } from './client.ts';
import { createInstruction } from './launch.ts';

const PUMP_PROGRAM = new PublicKey('6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P');
const QUOTE_CONTROL = PublicKey.findProgramAddressSync([Buffer.from('quote-control')], PUMP_PROGRAM)[0];
/* Stocks pump.fun has accepted as quote mints (Trador's registry): none may appear. */
const STOCK_LIKE = ['Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh', 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB'];

test('★ no stock quote mint in a created coin: the create is the SDK own one, with nothing appended', async () => {
  const mint = Keypair.generate().publicKey;
  const creator = Keypair.generate().publicKey;
  const ix = await createInstruction({ mint, creator, name: 'Jimothy', symbol: 'JIM', uri: 'https://store/abc.json' });
  assert.ok(ix.programId.equals(PUMP_PROGRAM));
  const keys = ix.keys.map((k) => k.pubkey.toBase58());
  assert.equal(keys.includes(QUOTE_CONTROL.toBase58()), false, 'no quote-control account');
  for (const stock of STOCK_LIKE) assert.equal(keys.includes(stock), false);
  assert.ok(keys.includes(mint.toBase58()));
  /* The same call twice gives the same accounts: nothing is added after the SDK's list. */
  const again = await createInstruction({ mint, creator, name: 'Jimothy', symbol: 'JIM', uri: 'https://store/abc.json' });
  assert.equal(again.keys.length, ix.keys.length);
});

test('a landed transaction: whether it succeeded, who paid, which accounts it named; not found is null', () => {
  const reply = { jsonrpc: '2.0', id: 1, result: { meta: { err: null }, transaction: { message: { accountKeys: [{ pubkey: 'Payer' }, { pubkey: 'Mint' }] } } } };
  assert.deepEqual(readLanded(reply), { ok: true, payer: 'Payer', accounts: ['Payer', 'Mint'], changes: null });
  assert.equal(readLanded({ jsonrpc: '2.0', id: 1, result: null }), null);
  assert.equal(readLanded({ ...reply, result: { ...reply.result, meta: { err: { InstructionError: [0, 'x'] } } } })?.ok, false);
});

/* Two real trades read from the chain on 10 Dec 2026 (__fixtures__/landed-*.json, trimmed to the fields
   read): a buy whose quote said 282.39M coins and 276.24M landed, and the sell of all of them that the
   record had at 10.4525 SOL and the wallet received 10.3399. The buy took 0.27652 SOL from the wallet's
   own account, 0.00151 of it rent for the coin account it opened, still the wallet's: 0.27501 spent. */
test('a landed trade: the wallet\'s own SOL and coin change, not the quote', () => {
  const wallet = 'CSYt9sY1nDqH5ag83U9YhmnT3XUvdu9rpNnFo9B9btKe';
  const mint = '7jHGjfwer6d7eMjvPuHJdxpRxsQk7TDZ7BxVyHEFpump';
  const read = (name: string) => readLanded(JSON.parse(readFileSync(new URL(`./__fixtures__/landed-${name}.json`, import.meta.url), 'utf8')));
  const buy = read('buy')?.changes;
  assert.equal(buy?.lamports[wallet], '-275005220');
  assert.deepEqual(buy?.tokens.filter((t) => t.owner === wallet), [{ owner: wallet, mint, change: '276242604220' }]);
  const sell = read('sell')?.changes;
  assert.equal(sell?.lamports[wallet], '10339876427');
  assert.deepEqual(sell?.tokens.filter((t) => t.owner === wallet), [{ owner: wallet, mint, change: '-276242604220' }]);
});

test('wrapped SOL and rent in the wallet\'s coin accounts are the wallet\'s SOL; an account opened by the trade counts from zero', () => {
  /* W pays 5,000,000: 2,000,000 wrapped into its wrapped-SOL account, 1,000,000 of rent into the coin
     account it opens, 2,000,000 to the pool. Only the pool's 2,000,000 left the wallet. */
  const reply = {
    result: {
      meta: {
        err: null,
        preBalances: [1_000_000_000, 5, 0, 0],
        postBalances: [995_000_000, 2_000_005, 1_000_000, 2_000_000],
        preTokenBalances: [{ accountIndex: 1, owner: 'W', mint: 'So11111111111111111111111111111111111111112', uiTokenAmount: { amount: '0' } }],
        postTokenBalances: [
          { accountIndex: 1, owner: 'W', mint: 'So11111111111111111111111111111111111111112', uiTokenAmount: { amount: '2000000' } },
          { accountIndex: 2, owner: 'W', mint: 'Coin', uiTokenAmount: { amount: '42' } },
        ],
      },
      transaction: { message: { accountKeys: [{ pubkey: 'W' }, { pubkey: 'WrappedAccount' }, { pubkey: 'CoinAccount' }, { pubkey: 'Pool' }] } },
    },
  };
  assert.deepEqual(readLanded(reply)?.changes, { lamports: { W: '-2000000', Pool: '2000000' }, tokens: [{ owner: 'W', mint: 'Coin', change: '42' }] });
  /* Balances that do not line up with the accounts are not read at all, never half-read. */
  assert.equal(readLanded({ result: { ...reply.result, meta: { ...reply.result.meta, postBalances: [1] } } })?.changes, null);
});
