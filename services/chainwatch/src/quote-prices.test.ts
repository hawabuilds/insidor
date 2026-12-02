/**
 * The quote-token price book: a trade in a token other than SOL or a stablecoin is priced only from a
 * fresh price the pair source gave, never guessed, and the trade path never waits on the network.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createQuotePrices, FRESH_MS } from './quote-prices.ts';

const AMC = 'AMC1qwR9KhiyrQBRPrxnfo4JfMeMZqEBvt5tgTytNNoc';

function book(answer: (mints: readonly string[]) => Map<string, { priceUsd: number | null }> | Error) {
  let now = 1_000_000;
  const asked: string[][] = [];
  const q = createQuotePrices({
    source: { batch: 30, quotes: async (m) => { asked.push([...m]); const a = answer(m); if (a instanceof Error) throw a; return a; } },
    now: () => now,
    note: () => undefined,
  });
  return { q, asked, advance: (ms: number) => (now += ms) };
}

test('★ a token seen in a trade is unpriced at once (never waits), then priced from the next refresh', async () => {
  const { q, asked } = book(() => new Map([[AMC, { priceUsd: 3.23 }]]));
  assert.equal(q.usd(AMC), null);
  await q.refresh();
  assert.deepEqual(asked, [[AMC]]);
  assert.equal(q.usd(AMC), 3.23);
});

test('★ a stale price prices nothing', async () => {
  const { q, advance } = book(() => new Map([[AMC, { priceUsd: 3.23 }]]));
  q.usd(AMC);
  await q.refresh();
  advance(FRESH_MS + 1);
  assert.equal(q.usd(AMC), null);
});

test('a token the source does not price, or a zero price, stays unpriced', async () => {
  const { q } = book(() => new Map([[AMC, { priceUsd: 0 }]]));
  q.usd(AMC);
  q.usd('Other');
  await q.refresh();
  assert.equal(q.usd(AMC), null);
  assert.equal(q.usd('Other'), null);
});

test('an outage keeps the last good price until it goes stale, and throws nowhere', async () => {
  let fail = false;
  const { q, advance } = book(() => (fail ? new Error('down') : new Map([[AMC, { priceUsd: 3 }]])));
  q.usd(AMC);
  await q.refresh();
  fail = true;
  advance(60_000);
  await q.refresh();
  assert.equal(q.usd(AMC), 3);
});

test('held tokens are priced again on every refresh, in batches', async () => {
  const mints = Array.from({ length: 45 }, (_, i) => `M${i}`);
  const { q, asked } = book((m) => new Map(m.map((x) => [x, { priceUsd: 1 }])));
  for (const m of mints) q.usd(m);
  await q.refresh();
  assert.deepEqual(asked.map((a) => a.length), [30, 15]);
  await q.refresh();
  assert.equal(asked.length, 4, 'the held 45 are read again');
});

test('★ a price gone stale is let go: the keep holds only tokens still traded in, and one traded again is asked again', async () => {
  const { q, asked, advance } = book((m) => new Map(m.map((a) => [a, { priceUsd: 3.23 }])));
  q.usd(AMC);
  await q.refresh();
  advance(FRESH_MS + 1);
  await q.refresh();
  assert.deepEqual(asked, [[AMC]], 'no trade in it since: not asked again');
  assert.equal(q.usd(AMC), null);
  await q.refresh();
  assert.equal(q.usd(AMC), 3.23);
});
