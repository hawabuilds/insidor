/**
 * Where a holder read comes from (book-holders.ts): chainwatch's book when it holds the coin whole,
 * the chain only otherwise, and an unread coin — never a clean one — when neither can answer.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { holderReads, readBook, type BookAnswer, type HolderSources } from './book-holders.ts';

const WHOLE: BookAnswer = { complete: true, amounts: ['700000000', '7000000'], curve: { virtualTokens: 980_000_000, virtualSol: 33, realTokens: 700_000_000, realSol: 3 } };

function sources(over: Partial<HolderSources<string>>, calls: string[]): HolderSources<string> {
  return {
    book: async () => WHOLE,
    chainHolders: async (m) => { calls.push(`chain:${m}`); return ['1']; },
    chainCurve: async (m) => { calls.push(`curve:${m}`); return 'chain-standing'; },
    standing: (r) => `book-standing:${r.realSol}`,
    note: () => {},
    now: () => 0,
    ...over,
  };
}

test('★ a coin the book holds whole is answered by the book: no chain call, and the curve read after it asks nobody again', async () => {
  const calls: string[] = [];
  let bookAsked = 0;
  const r = holderReads(sources({ book: async () => { bookAsked += 1; return WHOLE; } }, calls));
  assert.deepEqual(await r.holders?.('C'), ['700000000', '7000000']);
  assert.equal(await r.curve?.('C'), 'book-standing:3');
  assert.deepEqual(calls, []);
  assert.equal(bookAsked, 1);
});

test('★ incomplete, not held, or chainwatch down: the chain is asked; a graduated coin in the book has no curve claim', async () => {
  for (const book of [async () => ({ ...WHOLE, complete: false }), async () => null, async () => { throw new Error('down'); }]) {
    const calls: string[] = [];
    const r = holderReads(sources({ book }, calls));
    assert.deepEqual(await r.holders?.('C'), ['1']);
    assert.equal(await r.curve?.('C'), 'chain-standing');
    assert.deepEqual(calls, ['chain:C', 'curve:C']);
  }
  const r = holderReads(sources({ book: async () => ({ ...WHOLE, curve: null }) }, []));
  assert.equal(await r.curve?.('C'), null);
});

test('★ with no chain key a coin the book cannot answer is unread (throws), never clean; with neither source there are no reads', async () => {
  const r = holderReads(sources({ book: async () => null, chainHolders: null, chainCurve: null }, []));
  await assert.rejects(() => r.holders?.('C') ?? Promise.resolve());
  await assert.rejects(() => r.curve?.('C') ?? Promise.resolve());
  const none = holderReads(sources({ book: null, chainHolders: null, chainCurve: null }, []));
  assert.equal(none.holders, undefined);
  assert.equal(none.curve, undefined);
});

test('the book\'s answer is read off GET /holders; held: false is null', async () => {
  const seen: string[] = [];
  const fetch = (async (url: URL) => {
    seen.push(String(url));
    const coin = url.searchParams.get('coin');
    return new Response(JSON.stringify(coin === 'C' ? { held: true, ...WHOLE } : { held: false }), { status: 200 });
  }) as unknown as typeof globalThis.fetch;
  const deps = { baseUrl: 'http://chainwatch.railway.internal:8080', fetch, timeoutMs: 1_000 };
  assert.deepEqual(await readBook(deps, 'C'), WHOLE);
  assert.equal(await readBook(deps, 'D'), null);
  assert.equal(seen[0], 'http://chainwatch.railway.internal:8080/holders?coin=C');
});
