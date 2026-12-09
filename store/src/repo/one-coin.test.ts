/**
 * The one-coin candidate mirror (`PgOneCoinRepo` with `mirrorCandidates`): it answers
 * `openCandidates` and `candidatesOf` exactly as the table's own statements do, and after the first
 * read asks only for rows stamped since the newest it holds (less the overlap).
 *
 * Against a fake `Db` holding the table in memory and answering the mirror's statement by its
 * `updated_at` bound. The mirror was also checked against the live store, read only: the same 7,687
 * open rows, ~68 KB a catch-up read where the table's statement returned ~2.4 MB, and ~32 MB of
 * heap once a day's posts are held.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Db } from '../client.ts';
import { PgOneCoinRepo } from './one-coin.ts';

interface Row { item_id: string; address: string; path: 'launch' | 'existing'; evidence: Record<string, unknown>; launched_at: string | null; found_at: string; updated: number }

function fakeDb(table: Row[], offPad: ReadonlySet<string> = new Set()): { db: Db; bounds: (number | null)[]; asideReads: string[][]; padAsks: string[][] } {
  const bounds: (number | null)[] = [];
  const asideReads: string[][] = [];
  const padAsks: string[][] = [];
  const db: Db = {
    query: async <R>(sql: string, params?: readonly unknown[]): Promise<R[]> => {
      /* The launchpad check: the asked coins that are not launchpad coins. */
      if (sql.includes('from unnest($1::text[]) as x(address)') && sql.includes('public.asset')) {
        const asked = (params?.[0] ?? []) as string[];
        padAsks.push(asked);
        return asked.filter((a) => offPad.has(a)).map((address) => ({ address }) as R);
      }
      if (!sql.includes('from internal.one_coin_candidate')) throw new Error(`unexpected statement: ${sql}`);
      /* The table's own open read (no mirror, or a window wider than it holds): every row, here. */
      if (sql.includes('order by max(found_at) desc')) {
        bounds.push(null);
        return table.map((r) => ({ ...r }) as R);
      }
      if (sql.includes('where item_id = any($1::text[])')) {
        const ids = (params?.[0] ?? []) as string[];
        asideReads.push(ids);
        return table.filter((r) => ids.includes(r.item_id)).map((r) => ({ ...r, u: r.updated }) as R);
      }
      /* The mirror's first read: every row of each post with a row within the window of the newest stamp. */
      if (sql.includes('select max(updated_at)')) {
        bounds.push(null);
        const keep = Number(params?.[0]);
        const newest = Math.max(...table.map((r) => r.updated));
        const recent = new Set(table.filter((r) => r.updated >= newest - keep).map((r) => r.item_id));
        return table.filter((r) => recent.has(r.item_id)).map((r) => ({ ...r, u: r.updated }) as R);
      }
      const bound = (params?.[0] ?? null) as number | null;
      const floor = (params?.[1] ?? null) as number | null;
      bounds.push(bound);
      return table
        .filter((r) => bound === null || r.updated >= bound)
        .map((r) => ({ ...r, u: r.updated, older: floor !== null && table.some((o) => o.item_id === r.item_id && o.updated < floor) }) as R);
    },
  } as Db;
  return { db, bounds, asideReads, padAsks };
}

const at = (ms: number): string => new Date(ms).toISOString();

test('the mirror answers like the table and catches up by updated_at', async () => {
  const T = 1_800_000_000_000;
  const table: Row[] = [
    { item_id: 'x:old', address: 'A', path: 'launch', evidence: { ties: ['name'] }, launched_at: at(T - 7_200_000), found_at: at(T - 7_200_000), updated: T - 7_200_000 },
    { item_id: 'x:1', address: 'B', path: 'launch', evidence: { ties: ['link'] }, launched_at: at(T - 60_000), found_at: at(T - 60_000), updated: T - 60_000 },
    { item_id: 'x:1', address: 'C', path: 'existing', evidence: { ties: ['existing'] }, launched_at: null, found_at: at(T - 7_000_000), updated: T - 7_000_000 },
    { item_id: 'x:2', address: 'D', path: 'launch', evidence: { ties: ['picture'] }, launched_at: at(T - 30_000), found_at: at(T - 30_000), updated: T - 30_000 },
  ];
  const { db, bounds } = fakeDb(table);
  const repo = new PgOneCoinRepo(db, { mirrorCandidates: true });

  const since = T - 3_600_000;
  const open = await repo.openCandidates(since, 10);
  /* Newest find first; x:1 brings its older coin too; x:old has nothing open. */
  assert.deepEqual(open.map((r) => `${r.itemId}/${r.address}`), ['x:2/D', 'x:1/B', 'x:1/C']);
  assert.deepEqual((await repo.openCandidates(since, 1)).map((r) => r.itemId), ['x:2']);
  assert.equal(bounds[0], null);
  /* After the first read, only rows stamped since the newest held, less two minutes. */
  assert.equal(bounds[1], T - 30_000 - 120_000);

  /* A widened row and a new post arrive; both are seen. */
  const one = table[1];
  if (one !== undefined) {
    one.evidence = { ties: ['link', 'picture'] };
    one.updated = T + 1_000;
  }
  table.push({ item_id: 'x:3', address: 'E', path: 'launch', evidence: {}, launched_at: at(T + 2_000), found_at: at(T + 2_000), updated: T + 2_000 });
  const again = await repo.openCandidates(since, 10);
  assert.deepEqual(again.map((r) => `${r.itemId}/${r.address}`), ['x:3/E', 'x:2/D', 'x:1/B', 'x:1/C']);
  assert.deepEqual(again.find((r) => r.address === 'B')?.evidence, { ties: ['link', 'picture'] });

  assert.deepEqual((await repo.candidatesOf(['x:old', 'x:none'])).map((r) => r.address), ['A']);
});

test('a post unwritten for a day leaves the mirror, is read from the table, and is held whole again when written', async () => {
  const T = 1_800_000_000_000;
  const DAY = 86_400_000;
  const table: Row[] = [
    { item_id: 'x:old', address: 'A', path: 'launch', evidence: { ties: ['name'] }, launched_at: at(T - 2 * DAY), found_at: at(T - 2 * DAY), updated: T - 2 * DAY },
    { item_id: 'x:old', address: 'B', path: 'existing', evidence: {}, launched_at: null, found_at: at(T - 2 * DAY), updated: T - 2 * DAY },
    { item_id: 'x:new', address: 'C', path: 'launch', evidence: {}, launched_at: at(T), found_at: at(T), updated: T },
  ];
  const { db, bounds } = fakeDb(table);
  const repo = new PgOneCoinRepo(db, { mirrorCandidates: true });
  assert.deepEqual((await repo.openCandidates(T - 3_600_000, 10)).map((r) => r.address), ['C']);
  /* x:old is pruned now and read from the table when asked about. */
  const asked = bounds.length;
  assert.deepEqual((await repo.candidatesOf(['x:old', 'x:new'])).map((r) => r.address).sort(), ['A', 'B', 'C']);
  assert.ok(bounds.length > asked);
  /* A wider window than the mirror holds goes to the table. */
  assert.deepEqual((await repo.openCandidates(T - 3 * DAY, 10)).map((r) => r.itemId).sort(), ['x:new', 'x:old', 'x:old']);
  /* A new candidate on x:old: the post is held whole again, its old coins with it. */
  table.push({ item_id: 'x:old', address: 'D', path: 'launch', evidence: {}, launched_at: at(T + 1_000), found_at: at(T + 1_000), updated: T + 1_000 });
  const open = await repo.openCandidates(T - 3_600_000, 10);
  assert.deepEqual(open.map((r) => `${r.itemId}/${r.address}`).sort(), ['x:new/C', 'x:old/A', 'x:old/B', 'x:old/D']);
});

test('a pruned post asked about is read once and held while it is asked about, then pruned again', async () => {
  const T = 1_800_000_000_000;
  const DAY = 86_400_000;
  const table: Row[] = [
    { item_id: 'x:old', address: 'A', path: 'launch', evidence: { ties: ['name'] }, launched_at: at(T - 2 * DAY), found_at: at(T - 2 * DAY), updated: T - 2 * DAY },
    { item_id: 'x:new', address: 'C', path: 'launch', evidence: {}, launched_at: at(T), found_at: at(T), updated: T },
  ];
  const { db, asideReads } = fakeDb(table);
  const repo = new PgOneCoinRepo(db, { mirrorCandidates: true });
  await repo.openCandidates(T - 3_600_000, 10);
  /* Asked every pass: one read of the table, then served from the mirror. */
  for (let i = 0; i < 5; i += 1) assert.deepEqual((await repo.candidatesOf(['x:old', 'x:new'])).map((r) => r.address), ['A', 'C']);
  assert.deepEqual(asideReads, [['x:old']]);
  /* Not asked for over an hour (the table's clock moves with new writes): pruned again at the next prune, then read again once. */
  for (const step of [1, 2, 3]) {
    table.push({ item_id: `x:t${step}`, address: `T${step}`, path: 'launch', evidence: {}, launched_at: at(T + step * 3_600_000), found_at: at(T + step * 3_600_000), updated: T + step * 3_600_000 });
    await repo.openCandidates(T + step * 3_600_000 - 60_000, 10);
  }
  assert.deepEqual((await repo.candidatesOf(['x:old'])).map((r) => r.address), ['A']);
  assert.deepEqual(asideReads, [['x:old'], ['x:old']]);
});

test('★ a cold start reads only the last day\'s posts, each whole; any other post is read from the table when asked or written', async () => {
  const T = 1_800_000_000_000;
  const DAY = 86_400_000;
  const table: Row[] = [
    /* x:span has one coin from three days ago and one from an hour ago: held whole, both coins. */
    { item_id: 'x:span', address: 'OLD', path: 'existing', evidence: {}, launched_at: null, found_at: at(T - 3 * DAY), updated: T - 3 * DAY },
    { item_id: 'x:span', address: 'NEW', path: 'launch', evidence: {}, launched_at: at(T - 3_600_000), found_at: at(T - 3_600_000), updated: T - 3_600_000 },
    { item_id: 'x:stale', address: 'S1', path: 'launch', evidence: {}, launched_at: at(T - 2 * DAY), found_at: at(T - 2 * DAY), updated: T - 2 * DAY },
    { item_id: 'x:late', address: 'L1', path: 'launch', evidence: {}, launched_at: at(T - 2 * DAY), found_at: at(T - 2 * DAY), updated: T - 2 * DAY },
    { item_id: 'x:now', address: 'N', path: 'launch', evidence: {}, launched_at: at(T), found_at: at(T), updated: T },
  ];
  const { db, asideReads } = fakeDb(table);
  const repo = new PgOneCoinRepo(db, { mirrorCandidates: true });
  assert.deepEqual((await repo.openCandidates(T - 3_600_000, 10)).map((r) => `${r.itemId}/${r.address}`).sort(), ['x:now/N', 'x:span/NEW', 'x:span/OLD']);
  assert.deepEqual(asideReads, [], 'the first read held x:span whole');
  /* A post the first read did not hold is asked of the table, never answered empty; a post with no candidate is held empty. */
  assert.deepEqual((await repo.candidatesOf(['x:stale', 'x:none'])).map((r) => r.address), ['S1']);
  assert.deepEqual((await repo.candidatesOf(['x:stale', 'x:none'])).map((r) => r.address), ['S1']);
  assert.deepEqual(asideReads, [['x:stale', 'x:none']]);
  /* An unheld post gets a new candidate: the catch-up reads it whole, its old coin with it. */
  table.push({ item_id: 'x:late', address: 'L2', path: 'launch', evidence: {}, launched_at: at(T + 1_000), found_at: at(T + 1_000), updated: T + 1_000 });
  assert.deepEqual((await repo.openCandidates(T - 3_600_000, 10)).filter((r) => r.itemId === 'x:late').map((r) => r.address).sort(), ['L1', 'L2']);
  assert.deepEqual(asideReads[1], ['x:late'], 'read whole once');
  /* A brand-new post is taken from the catch-up as it is, with no read of its own. */
  const before = asideReads.length;
  table.push({ item_id: 'x:fresh', address: 'F', path: 'launch', evidence: {}, launched_at: at(T + 2_000), found_at: at(T + 2_000), updated: T + 2_000 });
  assert.deepEqual((await repo.candidatesOf(['x:fresh'])).map((r) => r.address), ['F']);
  assert.equal(asideReads.length, before, 'x:fresh needed no read');
});

test('★ a candidate whose coin is not a launchpad coin is dropped from every read; each coin is asked about once a hold', async () => {
  const T = 1_800_000_000_000;
  const table: Row[] = [
    { item_id: 'x:1', address: 'PAD', path: 'launch', evidence: {}, launched_at: at(T), found_at: at(T), updated: T },
    { item_id: 'x:1', address: 'POOLONLY', path: 'existing', evidence: {}, launched_at: null, found_at: at(T), updated: T },
  ];
  for (const mirror of [true, false]) {
    const { db, padAsks } = fakeDb(table, new Set(['POOLONLY']));
    const repo = new PgOneCoinRepo(db, { mirrorCandidates: mirror });
    assert.deepEqual((await repo.openCandidates(T - 3_600_000, 10)).map((r) => r.address), ['PAD']);
    assert.deepEqual((await repo.candidatesOf(['x:1'])).map((r) => r.address), ['PAD']);
    assert.deepEqual(padAsks, [['PAD', 'POOLONLY']], 'held: asked once, not every read');
  }
});

test('without the mirror every read goes to the table', async () => {
  const { db, bounds } = fakeDb([]);
  const repo = new PgOneCoinRepo(db);
  await repo.openCandidates(0, 10);
  await repo.openCandidates(0, 10);
  assert.equal(bounds.length, 2);
});

test('the waiting sweep reads a pick\'s evidence only when its digest changed', async () => {
  const picks = [
    { id: 'x:1', decided_at: at(1_800_000_000_000), v: '10', evidence: { ties: ['name'] } },
    { id: 'x:2', decided_at: at(1_800_000_000_000), v: '11', evidence: { ties: ['link'] } },
  ];
  const evidenceRead: string[][] = [];
  const db = {
    query: async <R>(sql: string, params?: readonly unknown[]): Promise<R[]> => {
      if (sql.includes("p.outcome = 'waiting'")) {
        assert.ok(!/p\.evidence(?!::text\))/.test(sql), 'the selection sends the evidence digest, never the evidence');
        return picks.map(({ id, decided_at, v }) => ({ id, decided_at, v })) as R[];
      }
      const ids = (params?.[0] ?? []) as string[];
      evidenceRead.push(ids);
      return picks.filter((p) => ids.includes(p.id)).map(({ id, v, evidence }) => ({ id, v, evidence })) as R[];
    },
  } as Db;
  const repo = new PgOneCoinRepo(db);
  const first = await repo.waitingPostPicks(0, 10, 1);
  assert.deepEqual(first.map((p) => [p.subjectId, p.evidence]), [['x:1', { ties: ['name'] }], ['x:2', { ties: ['link'] }]]);
  assert.deepEqual(await repo.waitingPostPicks(0, 10, 1), first);
  assert.deepEqual(evidenceRead, [['x:1', 'x:2']]);
  /* x:2's evidence changed: only its evidence crosses again. */
  picks[1] = { ...picks[1]!, v: '12', evidence: { ties: ['link', 'picture'] } };
  assert.deepEqual((await repo.waitingPostPicks(0, 10, 1)).map((p) => p.evidence), [{ ties: ['name'] }, { ties: ['link', 'picture'] }]);
  assert.deepEqual(evidenceRead, [['x:1', 'x:2'], ['x:2']]);
});

test('the held picks read their evidence only when the digest changed', async () => {
  const picks = [{ id: 'x:1', address: 'A', decided_at: at(1_800_000_000_000), v: '10', evidence: { ties: ['name'] } }];
  let evidenceReads = 0;
  const db = {
    query: async <R>(sql: string, params?: readonly unknown[]): Promise<R[]> => {
      if (sql.includes("outcome = 'picked'")) {
        assert.ok(!/(?<!md5\()evidence(?!::text\))/.test(sql), 'the selection sends the evidence digest, never the evidence');
        return picks.map(({ id, address, decided_at, v }) => ({ id, address, decided_at, v })) as R[];
      }
      evidenceReads += 1;
      const ids = (params?.[0] ?? []) as string[];
      return picks.filter((p) => ids.includes(p.id)).map(({ id, v, evidence }) => ({ id, v, evidence })) as R[];
    },
  } as Db;
  const repo = new PgOneCoinRepo(db);
  for (let i = 0; i < 3; i += 1) assert.deepEqual((await repo.heldPostPicks(0, 10)).map((p) => [p.subjectId, p.address, p.evidence]), [['x:1', 'A', { ties: ['name'] }]]);
  assert.equal(evidenceReads, 1);
});

test('watched sends back only the coins whose answer is not the one held', async () => {
  const watching = new Set(['A', 'B']);
  const returned: string[][] = [];
  const db = {
    query: async <R>(sql: string, params?: readonly unknown[]): Promise<R[]> => {
      assert.ok(sql.includes('a.held is distinct from'));
      const asked = (params?.[0] ?? []) as string[];
      const held = (params?.[2] ?? []) as (boolean | null)[];
      const rows = asked.flatMap((address, i) => (held[i] === watching.has(address) ? [] : [{ address, ok: watching.has(address) }]));
      returned.push(rows.map((r) => r.address));
      return rows as R[];
    },
  } as Db;
  const repo = new PgOneCoinRepo(db);
  assert.deepEqual([...(await repo.watched(['A', 'B', 'C', 'A'], 1))].sort(), ['A', 'B']);
  assert.deepEqual([...(await repo.watched(['A', 'B', 'C'], 2))].sort(), ['A', 'B']);
  /* B's measurement ended and C's began: only those two cross again. */
  watching.delete('B');
  watching.add('C');
  assert.deepEqual([...(await repo.watched(['A', 'B', 'C'], 3))].sort(), ['A', 'C']);
  assert.deepEqual(returned, [['A', 'B', 'C'], [], ['B', 'C']]);
});

test('★ writePicks: a pick the same as the one stored only moves updated_at; one that differs is written whole', async () => {
  const sent: { sql: string; params: readonly unknown[] }[] = [];
  const db: Db = { query: async <R>(sql: string, params?: readonly unknown[]): Promise<R[]> => { sent.push({ sql, params: params ?? [] }); return [] as R[]; } } as Db;
  const repo = new PgOneCoinRepo(db);
  const evidence = { mode: 'live', standings: [{ address: 'A', share: 0.5 }], note: undefined, basis: 'trades' };
  const stored = new Map([
    ['n1', { subjectId: 'n1', address: 'A', outcome: 'picked' as const, decidedAtMs: 1_000, evidence: { basis: 'trades', standings: [{ share: 0.5, address: 'A' }], mode: 'live' } }],
    ['n2', { subjectId: 'n2', address: 'A', outcome: 'picked' as const, decidedAtMs: 1_000, evidence: { mode: 'live' } }],
  ]);
  const picks = [
    { subjectId: 'n1', address: 'A', outcome: 'picked' as const, decidedAtMs: 1_000, evidence, basis: 'trades' as const },
    { subjectId: 'n2', address: 'A', outcome: 'picked' as const, decidedAtMs: 1_000, evidence, basis: 'trades' as const },
    { subjectId: 'n3', address: 'B', outcome: 'picked' as const, decidedAtMs: 2_000, evidence, basis: 'trades' as const },
  ];
  const changed = await repo.writePicks('narrative', picks, stored, 'live', 5_000);
  const insert = sent.find((s) => s.sql.includes('insert into internal.narrative_coin_pick'));
  const stamp = sent.find((s) => s.sql.startsWith('update internal.narrative_coin_pick set updated_at'));
  assert.deepEqual(insert?.params[0], ['n2', 'n3'], 'different evidence, and never stored: written whole');
  assert.deepEqual(stamp?.params[0], ['n1'], 'the same in every field, key order aside: only stamped');
  assert.equal(stamp?.params[1], new Date(5_000).toISOString());
  assert.equal(changed, 1, 'the coin changed for n3 only');
});

test('★ picks: whole rows only for subjects whose digest changed; the rest from memory', async () => {
  const rows = [
    { id: 'n1', v: 'a1', address: 'A', outcome: 'picked', decided_at: at(1_800_000_000_000), evidence: { s: 1 } },
    { id: 'n2', v: 'b1', address: null, outcome: 'waiting', decided_at: at(1_800_000_000_000), evidence: { s: 2 } },
  ];
  const wholeReads: string[][] = [];
  const db = {
    query: async <R>(sql: string, params?: readonly unknown[]): Promise<R[]> => {
      const ids = (params?.[0] ?? []) as string[];
      const asked = rows.filter((r) => ids.includes(r.id));
      if (!sql.includes(', evidence from')) return asked.map(({ id, v }) => ({ id, v })) as R[];
      wholeReads.push(ids);
      return asked.map((r) => ({ ...r })) as R[];
    },
  } as Db;
  const repo = new PgOneCoinRepo(db);
  const first = await repo.picks('narrative', ['n1', 'n2', 'gone']);
  assert.deepEqual([...first.keys()], ['n1', 'n2']);
  assert.deepEqual(await repo.picks('narrative', ['n1', 'n2']), first);
  assert.deepEqual(wholeReads, [['n1', 'n2']], 'unchanged: answered from memory');
  rows[1] = { ...rows[1]!, v: 'b2', outcome: 'picked', address: 'B' };
  const third = await repo.picks('narrative', ['n1', 'n2']);
  assert.deepEqual(wholeReads, [['n1', 'n2'], ['n2']], 'only the changed row is read whole');
  assert.equal(third.get('n2')?.address, 'B');
  assert.deepEqual(third.get('n1'), first.get('n1'));
});

test('★ named coins: one statement for every ask, each ask\'s rows back to it, promotions read once per kept coin', async () => {
  const sent: { sql: string; params: readonly unknown[] }[] = [];
  const db: Db = {
    query: async <R>(sql: string, params: readonly unknown[] = []): Promise<R[]> => {
      sent.push({ sql, params });
      if (sql.includes('with c as materialized')) {
        return [
          { i: 0, address: 'A', name: 'Cat', ticker: 'CAT', launched_at: '2026-12-01T00:00:00Z', cap: 9, liq: 1, at: '2026-12-09T00:00:00Z', asset_key: 'k:A' },
          { i: 2, address: 'A', name: 'Cat', ticker: 'CAT', launched_at: '2026-12-01T00:00:00Z', cap: 9, liq: 1, at: '2026-12-09T00:00:00Z', asset_key: 'k:A' },
          { i: 2, address: 'B', name: 'Dog', ticker: 'DOG', launched_at: null, cap: null, liq: null, at: null, asset_key: 'k:B' },
        ] as R[];
      }
      if (sql.includes('from unnest($1::text[]) as d(asset_key)')) return [{ asset_key: 'k:A', promo: 'a cat' }, { asset_key: 'k:B', promo: null }] as R[];
      if (sql.includes('pr.promo')) return [{ address: 'A', name: 'Cat', ticker: 'CAT', launched_at: null, cap: 9, liq: 1, at: null, promo: 'a cat' }] as R[];
      throw new Error(`unexpected statement: ${sql}`);
    },
  };
  const repo = new PgOneCoinRepo(db);
  const got = await repo.coinsNamed([[' Cat '], ['  '], ['Cat', 'Big Dog!']], 50);
  assert.equal(sent.length, 2, 'one statement for the coins, one for the kept coins\' promotions');
  /* The union of the asks' keys, and each ask's own keys tagged with its index; the blank ask asks nothing. */
  assert.deepEqual(sent[0]?.params.slice(0, 6), [['cat', 'big dog!'], ['CAT', 'BIGDOG'], [0, 0, 2, 2, 2, 2], ['n', 't', 'n', 'n', 't', 't'], ['cat', 'CAT', 'cat', 'big dog!', 'CAT', 'BIGDOG'], 50]);
  assert.deepEqual(sent[1]?.params, [['k:A', 'k:B']]);
  assert.deepEqual(got.map((rows) => rows.map((r) => [r.address, r.promo])), [[['A', 'a cat']], [], [['A', 'a cat'], ['B', null]]]);
  assert.equal(got[0]?.[0]?.launchedAtMs, Date.parse('2026-12-01T00:00:00Z'));

  /* Windowed asks carry their own windows, and the union of them bounds the coins read. */
  sent.length = 0;
  await repo.coinsLaunchedBetween([{ names: ['Cat'], words: [], fromMs: 1_000, toMs: 2_000 }, { names: [], words: ['dog'], fromMs: 500, toMs: 1_500 }], 500);
  assert.deepEqual(sent[0]?.params.slice(5), [[0, 1], [new Date(1_000).toISOString(), new Date(500).toISOString()], [new Date(2_000).toISOString(), new Date(1_500).toISOString()], new Date(500).toISOString(), new Date(2_000).toISOString(), 500]);
  assert.ok(sent[0]?.sql.includes('n.launched_at >= $9 and n.launched_at < $10') && sent[0]?.sql.includes('x.rn <= $11'));
  /* One ask with anything to ask (the runner's all-time names, a pass's lone new post): the one-ask statement, as before. */
  sent.length = 0;
  assert.deepEqual((await repo.coinsNamed([[''], ['Cat']], 50)).map((rows) => rows.map((r) => r.address)), [[], ['A']]);
  assert.deepEqual(sent.map((x) => x.params), [[['cat'], ['CAT'], 50]]);
  sent.length = 0;
  await repo.coinsLaunchedBetween([{ names: ['Cat'], words: ['dog'], fromMs: 1_000, toMs: 2_000 }], 500);
  assert.deepEqual(sent.map((x) => x.params), [[['cat'], ['CAT', 'DOG'], 500, new Date(1_000).toISOString(), new Date(2_000).toISOString()]]);
  assert.ok(sent[0]?.sql.includes('n.launched_at >= $4 and n.launched_at < $5'));
  sent.length = 0;
  assert.deepEqual(await repo.coinsNamed([[], ['']], 50), [[], []], 'nothing to ask');
  assert.equal(sent.length, 0, 'and no statement');
});
