/** A share of the supply as the Info tab prints it (holders-format.ts): a fraction in, a percent out. */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { sharePercent } from './holders-format.ts';

test('shares print as percents of the supply, small ones as under 0.1%, an unknown as its dash', () => {
  assert.equal(sharePercent({ known: true, amount: 0.15 }).text, '15%');
  assert.equal(sharePercent({ known: true, amount: 0.052 }).text, '5.2%');
  assert.equal(sharePercent({ known: true, amount: 0.0004 }).text, '<0.1%');
  assert.equal(sharePercent({ known: true, amount: 0 }).text, '0.0%');
  assert.equal(sharePercent({ known: false, pending: 'not_read_yet' }).kind, 'pending');
});

test('SOL in a wallet prints as an amount', async () => {
  const { solAmount } = await import('./holders-format.ts');
  assert.equal(solAmount({ known: true, amount: 116.1 }).text, '116 SOL');
  assert.equal(solAmount({ known: true, amount: 10.7 }).text, '10.7 SOL');
  assert.equal(solAmount({ known: true, amount: 0 }).text, '0.0 SOL');
  assert.equal(solAmount({ known: true, amount: 0.01 }).text, '<0.1 SOL');
});

test('the summary prints a share to one place and a row to two; a zero is 0%, never 0.0%', async () => {
  const { shareTenth, shareHundredth } = await import('./holders-format.ts');
  assert.equal(shareTenth({ known: true, amount: 0.21694 }).text, '21.7%');
  assert.equal(shareTenth({ known: true, amount: 1 }).text, '100%');
  assert.equal(shareTenth({ known: true, amount: 0 }).text, '0%');
  assert.equal(shareTenth({ known: true, amount: 0.00003 }).text, '<0.1%');
  assert.equal(shareHundredth({ known: true, amount: 0.0294 }).text, '2.94%');
  assert.equal(shareHundredth({ known: true, amount: 0 }).text, '0%');
  assert.equal(shareHundredth({ known: false, pending: 'not_reported' }).kind, 'pending');
});

test('a holding outside the pools: $ANSEM\'s dev holds 85.4% of supply, 92.5% of what no pool holds', async () => {
  const { outsidePools } = await import('./holders-format.ts');
  const dev = outsidePools({ known: true, amount: 0.8543 }, { known: true, amount: 0.0765 });
  assert.ok(dev.known && Math.abs(dev.amount - 0.9251) < 0.0001);
  assert.deepEqual(outsidePools({ known: true, amount: 0 }, { known: true, amount: 0.13 }), { known: true, amount: 0 });
  assert.equal(outsidePools({ known: true, amount: 0.1 }, { known: false, pending: 'unreadable' }).known, false);
  assert.equal(outsidePools({ known: true, amount: 0 }, { known: true, amount: 1 }).known, false, 'the pools hold everything: no share to say');
});
