/**
 * `PgImagePairRepo` lets the database order a pair, so the stored order always passes
 * `pair_is_ordered` (judged under the database's en_US collation) and a lookup in either order
 * finds it. JavaScript's `<` disagrees with that collation on mixed-case X media ids: on 14 Dec
 * about 100 paid same-character answers an hour were lost to the constraint.
 *
 * Against a fake `Db` that keeps rows in memory, evaluates `least`/`greatest` and the check
 * constraint the way en_US does (case-blind first), and refuses an unordered row as Postgres does.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Millis } from '@insidor/contracts';

import type { Db } from '../client.ts';
import { PgImagePairRepo } from './image-pairs.ts';

/* The two real pictures whose pair failed: JavaScript puts V before u, en_US puts u before V. */
const UM = 'https://pbs.twimg.com/media/HZOum7Aa4AAPl5x.jpg';
const VK = 'https://pbs.twimg.com/media/HZOVKVjWYAA7dxM.jpg';

const enUs = new Intl.Collator('en-US');

function fakeDb(): { db: Db; rows: { a: string; b: string; p: string; answer: string }[] } {
  const rows: { a: string; b: string; p: string; answer: string }[] = [];
  const orderSql = (sql: string, p: readonly unknown[]): [string, string] => {
    assert.match(sql, /least\(\$1::text, \$2::text\)/, 'the pair is ordered by the database');
    assert.match(sql, /greatest\(\$1::text, \$2::text\)/, 'the pair is ordered by the database');
    const [x, y] = [String(p[0]), String(p[1])];
    return enUs.compare(x, y) < 0 ? [x, y] : [y, x];
  };
  const db = {
    query: async (sql: string, p: readonly unknown[] = []) => {
      if (sql.includes('insert into internal.image_pair_check')) {
        const [a, b] = orderSql(sql, p);
        if (!(enUs.compare(a, b) < 0)) throw new Error('new row for relation "image_pair_check" violates check constraint "pair_is_ordered"');
        if (!rows.some((r) => r.a === a && r.b === b && r.p === p[2])) rows.push({ a, b, p: String(p[2]), answer: String(p[3]) });
        return [];
      }
      if (sql.includes('select answer from internal.image_pair_check')) {
        const [a, b] = orderSql(sql, p);
        return rows.filter((r) => r.a === a && r.b === b && r.p === p[2]).map((r) => ({ answer: r.answer }));
      }
      throw new Error(`unexpected statement: ${sql}`);
    },
  } as unknown as Db;
  return { db, rows };
}

test('★ a mixed-case pair JavaScript and en_US order differently is stored, in either order', async () => {
  assert.ok(VK < UM && enUs.compare(UM, VK) < 0, 'the case that broke: the two orders disagree');
  for (const [first, second] of [[UM, VK], [VK, UM]] as const) {
    const f = fakeDb();
    const repo = new PgImagePairRepo(f.db);
    await repo.record(first, second, 'same-character@x', 'yes', 'judge:test', 0 as Millis, 0.0002);
    assert.deepEqual(f.rows.map((r) => [r.a, r.b]), [[UM, VK]]);
    assert.equal(await repo.answer(UM, VK, 'same-character@x'), 'yes');
    assert.equal(await repo.answer(VK, UM, 'same-character@x'), 'yes');
    assert.equal(await repo.answer(UM, VK, 'same-character@other'), null);
  }
});

test('the same pair recorded twice in opposite orders is one row', async () => {
  const f = fakeDb();
  const repo = new PgImagePairRepo(f.db);
  await repo.record(UM, VK, 'p', 'no', 'judge:test', 0 as Millis, 0);
  await repo.record(VK, UM, 'p', 'yes', 'judge:test', 0 as Millis, 0);
  assert.equal(f.rows.length, 1);
  assert.equal(await repo.answer(VK, UM, 'p'), 'no');
});
