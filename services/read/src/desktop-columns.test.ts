/**
 * The website's desktop No coin and Just matched pages (desktop-columns.ts): the replies built from
 * rows, the next-page cursor, the shared first page, and the route's answers. Against a fake query
 * function; no database.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { SILENT } from './log.ts';
import { ARRIVALS_SQL, FIRST_PAGE_KEEP_MS, MATCHES_SQL, arrivalsPage, createDesktopColumns, matchesPage, pageParams } from './desktop-columns.ts';
import { FIRST_PAGE, parseCursor } from './feed-page.ts';
import type { Row } from './queries.ts';
import { handle, type Deps } from './routes.ts';

const NOW = Date.parse('2026-12-09T18:00:00Z');
const card = (id: string, kind = 'none') => ({ id, excerpt: 'hi', coins: { kind } });

test('No coin: cards in join order, each one\'s join time, and a cursor only on a full page', () => {
  const rows: Row[] = [
    { item_id: 'x:2', cursor_at: new Date(NOW - 60_000), payload: card('x:2'), payload_at: new Date(NOW) },
    { item_id: 'x:1', cursor_at: new Date(NOW - 120_000), payload: card('x:1'), payload_at: new Date(NOW) },
  ];
  const full = arrivalsPage(rows, NOW, 2);
  assert.deepEqual(full.posts.map((p) => (p as { id: string }).id), ['x:2', 'x:1']);
  assert.deepEqual(full.joinedAt, { 'x:2': NOW - 60_000, 'x:1': NOW - 120_000 });
  assert.equal(full.next, `${NOW - 120_000}~x:1`);
  assert.equal(arrivalsPage(rows, NOW, 20).next, null);
});

test('Just matched: every match listed, a card only for a For You member', () => {
  const rows: Row[] = [
    { item_id: 'x:9', address: 'PUSHED', cursor_at: new Date(NOW - 1_000), payload: null, payload_at: null },
    { item_id: 'x:8', address: 'CARD', cursor_at: new Date(NOW - 5_000), payload: card('x:8', 'matched'), payload_at: new Date(NOW) },
    { item_id: 'x:7', address: '', cursor_at: new Date(NOW - 9_000), payload: null, payload_at: null },
  ];
  const page = matchesPage(rows, NOW, 20);
  assert.deepEqual(page.matches, [
    { id: 'x:9', address: 'PUSHED', at: NOW - 1_000 },
    { id: 'x:8', address: 'CARD', at: NOW - 5_000 },
  ]);
  assert.deepEqual(page.posts.map((p) => (p as { id: string }).id), ['x:8']);
});

test('a first page is read once for every desktop within the keep, a later page every time', async () => {
  let now = NOW;
  const asked: string[] = [];
  const column = createDesktopColumns(() => now);
  const query = async (sql: string) => {
    asked.push(sql === ARRIVALS_SQL ? 'arrivals' : sql === MATCHES_SQL ? 'matches' : 'other');
    return [];
  };
  const finish = async (cards: readonly unknown[]) => cards;
  await column(query, 'arrivals', null, parseCursor, finish);
  await column(query, 'arrivals', '', parseCursor, finish);
  await column(query, 'matches', null, parseCursor, finish);
  await column(query, 'arrivals', `${NOW}~x:1`, parseCursor, finish);
  assert.deepEqual(asked, ['arrivals', 'matches', 'arrivals']);
  now += FIRST_PAGE_KEEP_MS;
  await column(query, 'arrivals', null, parseCursor, finish);
  assert.deepEqual(asked, ['arrivals', 'matches', 'arrivals', 'arrivals']);
  assert.equal(await column(query, 'matches', 'junk', parseCursor, finish), null);
});

test('the page reaches back seven days and starts under the cursor', () => {
  const [at, id, size, kept] = pageParams(FIRST_PAGE, NOW);
  assert.equal(at, new Date(FIRST_PAGE.atMs).toISOString());
  assert.equal(id, '');
  assert.equal(size, 20);
  assert.equal(kept, new Date(NOW - 7 * 24 * 3_600_000).toISOString());
});

test('the routes answer a page, and a cursor we cannot read is a 400', async () => {
  const db = {
    query: async (sql: string): Promise<Row[]> => {
      if (sql === MATCHES_SQL) return [{ item_id: 'x:9', address: 'PUSHED', cursor_at: new Date(NOW), payload: null, payload_at: null }];
      if (sql === ARRIVALS_SQL) return [{ item_id: 'x:2', cursor_at: new Date(NOW), payload: card('x:2'), payload_at: new Date(NOW) }];
      return [];
    },
  };
  const deps = { db, log: SILENT } as unknown as Deps;
  const m = await handle('GET', '/rising/fyp/matches', deps);
  assert.equal(m.status, 200);
  assert.deepEqual(JSON.parse(m.body).matches, [{ id: 'x:9', address: 'PUSHED', at: NOW }]);
  const a = await handle('GET', '/rising/fyp/arrivals', deps);
  assert.equal(a.status, 200);
  assert.deepEqual(Object.keys(JSON.parse(a.body).joinedAt), ['x:2']);
  assert.equal((await handle('GET', '/rising/fyp/arrivals?before=junk', deps)).status, 400);
  assert.equal((await handle('GET', '/rising/popular/arrivals', deps)).status, 404);
});
