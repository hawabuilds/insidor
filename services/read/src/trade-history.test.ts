import assert from 'node:assert/strict';
import test from 'node:test';

import { beforeOf, TRADES_PAGE, TRADES_SQL, tradeEntries, tradesPage } from './trade-history.ts';

const row = (over: Record<string, unknown> = {}) => ({
  kind: 'buy', mint: 'Mint1111111111111111111111111111111111111', to_address: null,
  in_amount: '1000000', out_amount: '248401937865', status: 'confirmed', signature: 'SIG', error: null,
  at: 1_765_000_000_000, ticker: 'JIM', name: 'Jim', ...over,
});

test('★ only what was signed and sent is listed; built, refused and send_fail never are', () => {
  assert.match(TRADES_SQL, /status = any\('\{sent,confirmed,failed\}'::text\[\]\)/);
  assert.equal(tradeEntries([row({ status: 'built' }), row({ status: 'refused' }), row({ status: 'send_fail' })]).length, 0);
});

test('★ a sent row not seen landed is pending, never failed', () => {
  assert.equal(tradeEntries([row({ status: 'sent' })])[0]?.status, 'pending');
  assert.equal(tradeEntries([row({ status: 'failed', error: 'slippage' })])[0]?.error, 'slippage');
  assert.equal(tradeEntries([row({ status: 'confirmed', error: 'stale' })])[0]?.error, null, 'only a failed trade carries an error');
});

test('★ amounts stay exact text; a zero or garbled amount is null, never 0', () => {
  const [e] = tradeEntries([row({ in_amount: '1000000.000', out_amount: '0' })]);
  assert.equal(e?.inAmount, '1000000');
  assert.equal(e?.outAmount, null);
  assert.equal(tradeEntries([row({ in_amount: '-5' })])[0]?.inAmount, null);
});

test('the market cap is the stamped one, or null; never 0', () => {
  assert.equal(tradeEntries([row({ market_cap_usd: 277033 })])[0]?.marketCapUsd, 277033);
  assert.equal(tradeEntries([row({ market_cap_usd: null })])[0]?.marketCapUsd, null);
  assert.equal(tradeEntries([row({ market_cap_usd: 0 })])[0]?.marketCapUsd, null);
});

test('a row with no known kind or no time is not drawn', () => {
  assert.equal(tradeEntries([row({ kind: 'swap' }), row({ at: null })]).length, 0);
});

test('a SOL send has no coin and names its recipient', () => {
  const [e] = tradeEntries([row({ kind: 'transfer', mint: null, ticker: null, name: null, to_address: 'Dest111111111111111111111111111111111111111', out_amount: '1000000' })]);
  assert.equal(e?.mint, null);
  assert.equal(e?.to, 'Dest111111111111111111111111111111111111111');
});

test('★ the page is cut on the indexed time column, newest first', () => {
  assert.match(TRADES_SQL, /coalesce\(t\.sent_at, t\.built_at\) < \$2/);
  assert.match(TRADES_SQL, /order by coalesce\(t\.sent_at, t\.built_at\) desc/);
});

test('a page knows whether another follows, and where it starts', () => {
  const rows = Array.from({ length: TRADES_PAGE + 1 }, (_, i) => row({ at: 2_000_000 - i }));
  const page = tradesPage(rows);
  assert.equal(page.trades.length, TRADES_PAGE);
  assert.equal(page.next, 2_000_000 - (TRADES_PAGE - 1));
  assert.equal(tradesPage(rows.slice(0, 3)).next, null);
});

test('before: a sane ms cursor, else from now', () => {
  assert.equal(beforeOf('123', 1000), 123);
  assert.equal(beforeOf('abc', 1000), 61_000);
  assert.equal(beforeOf(null, 1000), 61_000);
  assert.equal(beforeOf('99999999999999', 1000), 61_000);
});
