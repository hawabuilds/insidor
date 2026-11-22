/**
 * The live card's coin line: the pick with its facts and "Coin for this post", or Create — with the
 * same-name count kept for the owner only — and a post not judged yet left as its search left it.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { liveCoinLine, loadNarrativePicks, loadPostPicks, pickedEvidence, type CardPick } from './one-coin-cards.ts';
import type { WireCoin, WirePostCoinLink } from './wire.ts';

const coin = { address: 'PICK', ticker: 'PAN' } as unknown as WireCoin;
const unsure: WirePostCoinLink = { kind: 'unsure', claimCount: 4 };
const picked = (o: Partial<CardPick> = {}): CardPick => ({ address: 'PICK', outcome: 'picked', ties: ['link', 'name_judge'], launchedAfterMs: 120_000, ...o });

test('★ a picked coin is the card\'s one coin, with the facts that hold and "picked"', () => {
  const line = liveCoinLine(unsure, picked(), coin, { count: 4, more: false }, new Set());
  assert.deepEqual(line, { kind: 'matched', coin, evidence: { linksPost: true, samePicture: null, launchedAfterMs: 120_000, picked: true } });
});

test('★ no pick is Create: the count only for the owner, none when nothing uses the name', () => {
  assert.deepEqual(liveCoinLine(unsure, picked({ outcome: 'waiting', address: null }), null, { count: 4, more: true }, new Set()), { kind: 'unsure', claimCount: 4, more: true });
  assert.deepEqual(liveCoinLine({ kind: 'none' }, picked({ outcome: 'none', address: null }), null, { count: 0, more: false }, new Set()), { kind: 'none' });
  /* A proven coin by today's evidence that the rule did not pick is not shown: the pick is the coin. */
  const proven: WirePostCoinLink = { kind: 'matched', coin, evidence: { linksPost: true, samePicture: null, launchedAfterMs: 1 } };
  assert.equal(liveCoinLine(proven, picked({ outcome: 'waiting', address: null }), null, { count: 2, more: false }, new Set()).kind, 'unsure');
});

test('a coin the owner called wrong is never the pick shown; a coin we cannot project waits', () => {
  assert.equal(liveCoinLine(unsure, picked(), coin, { count: 4, more: false }, new Set(['PICK'])).kind, 'unsure');
  assert.equal(liveCoinLine(unsure, picked(), null, { count: 4, more: false }, new Set()).kind, 'unsure');
});

test('a post not judged yet keeps "still checking" and "Couldn\'t check"; never a guessed Create', () => {
  assert.deepEqual(liveCoinLine({ kind: 'pending' }, undefined, null, { count: 0, more: false }, new Set()), { kind: 'pending' });
  assert.deepEqual(liveCoinLine({ kind: 'unchecked' }, undefined, null, { count: 0, more: false }, new Set()), { kind: 'unchecked' });
});

test('★ the race reaches the card as a count beside the picked coin, only when that coin is racing', () => {
  assert.equal(pickedEvidence(picked({ racing: ['PICK', 'OTHER'] }), null).racing, 2);
  assert.equal(pickedEvidence(picked({ racing: ['A', 'B'] }), null).racing, undefined);
  assert.equal(pickedEvidence(picked(), null).racing, undefined);
});

test('★ PvP: the race\'s coins ride beside the count, highest cap first, an unread cap last, never one alone', () => {
  const c = (address: string, cap: number | null): WireCoin => ({ coinId: `solana:${address}`, address, ticker: address, imageUrl: null, marketCapUsd: cap === null ? { v: null, why: 'not_read_yet' } : { v: cap }, priceChange24h: { v: 3 } }) as unknown as WireCoin;
  const e = pickedEvidence(picked({ racing: ['PICK', 'KJI', 'NOCAP'] }), null, [c('PICK', 12_000), c('NOCAP', null), c('KJI', 51_000), c('ELSE', 90_000)]);
  assert.deepEqual(e.racingCoins?.map((r) => r.address), ['KJI', 'PICK', 'NOCAP']);
  assert.deepEqual(Object.keys(e.racingCoins?.[0] ?? {}).sort(), ['address', 'coinId', 'imageUrl', 'marketCapUsd', 'priceChange24h', 'ticker']);
  /* One projected racer is no list: the card keeps "See N coins". */
  assert.equal(pickedEvidence(picked({ racing: ['PICK', 'KJI'] }), null, [c('PICK', 1)]).racingCoins, undefined);
  /* A coin the owner called wrong is never listed. */
  const line = liveCoinLine(unsure, picked({ racing: ['PICK', 'KJI'] }), c('PICK', 1), { count: 2, more: false }, new Set(['KJI']), [c('PICK', 1), c('KJI', 2)]);
  assert.equal(line.kind === 'matched' ? line.evidence.racingCoins : 'x', undefined);
});

test('★ a runner pick of a scam coin is no pick: Create, never Buy, and a scam racer is off the race (scam-coins.ts)', async () => {
  const asked: string[] = [];
  const db = {
    query: async (sql: string) => {
      asked.push(sql);
      return [
        { item_id: 'x:scam', address: 'SCAM', outcome: 'picked', ties: ['link'], after: 60_000, racing: [], scam: true },
        { item_id: 'x:ok', address: 'OK', outcome: 'picked', ties: [], after: null, racing: ['OK', 'R2'], scam: false },
      ];
    },
  } as never;
  const picks = await loadPostPicks(db, ['x:scam', 'x:ok']);
  assert.deepEqual(picks.get('x:scam'), { address: null, outcome: 'none', ties: [], launchedAfterMs: null, racing: [] });
  assert.equal(picks.get('x:ok')?.address, 'OK');
  assert.match(asked[0] ?? '', /\(p\.address is not null and not not exists \(select 1 from internal\.scam_coin sc where sc\.address = p\.address\)\) as scam/);
  assert.match(asked[0] ?? '', /where not exists \(select 1 from internal\.scam_coin sc where sc\.address = x\.a\)\) as racing/);
  const line = liveCoinLine({ kind: 'pending' }, picks.get('x:scam'), null, { count: 0, more: false }, new Set());
  assert.deepEqual(line, { kind: 'none' }, 'no coin shown');
});

test('★ a narrative\'s pick of a scam coin reads as no pick (scam-coins.ts)', async () => {
  const asked: string[] = [];
  const db = { query: async (sql: string) => { asked.push(sql); return [{ narrative_id: 'n1', address: null }]; } } as never;
  assert.equal((await loadNarrativePicks(db, ['n1'])).get('n1'), null);
  assert.match(asked[0] ?? '', /case when p\.address is not null and not exists \(select 1 from internal\.scam_coin sc where sc\.address = p\.address\) then p\.address end as address/);
});
