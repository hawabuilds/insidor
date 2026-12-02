/**
 * A fresh, fully migrated Postgres in process (PGlite with pgvector, and pg_trgm for 0160's text index), for the e2e tests.
 *
 * Shared so every test here runs the real migrations through the real migrator, and none of
 * them carries its own copy of how a database is opened.
 */

import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite/vector';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';

import { migrate } from '@insidor/store';
import type { Db } from '@insidor/store';

type Pg = Pick<PGlite, 'query' | 'exec'>;

/** The store's Db over PGlite. A statement with no parameters may hold several, as a migration does. */
export function dbOf(pg: Pg): Db {
  return {
    query: async <R>(sql: string, params?: readonly unknown[]): Promise<R[]> => {
      if (params === undefined || params.length === 0) {
        const results = await pg.exec(sql);
        return (results.at(-1)?.rows ?? []) as R[];
      }
      const result = await pg.query<R>(sql, [...params]);
      return result.rows;
    },
  } as Db;
}

export async function migratedDb(): Promise<Db> {
  const pg = await PGlite.create({ extensions: { vector, pg_trgm } });
  /* Supabase keeps extensions in their own schema; 0160 installs pg_trgm there. */
  await pg.exec('create schema if not exists extensions');
  const db = dbOf(pg);
  await migrate(db, (fn) => pg.transaction((tx) => fn(dbOf(tx))));
  return db;
}

/**
 * Chainwatch writing: a candle on our chart at `atMs` (a coin of its own, no screen reads it). Every coin push is held
 * while the chart's newest candle is old (policy.v282 notify.launch.screens.outageHold), so a test of a push that is
 * sent puts the chart live through its clock; a minute after the test's last moment keeps it live throughout.
 */
export async function chartLive(db: Pick<Db, 'query'>, atMs: number): Promise<void> {
  const at = new Date(Math.floor(atMs / 60_000) * 60_000).toISOString();
  await db.query(`insert into internal.chart_coin (address, recorded_from, from_launch, last_trade_at, pool) values ('ChartLive', $1, true, $1, 'pump') on conflict (address) do nothing`, [at]);
  await db.query(
    `insert into internal.coin_candle_1m (coin_id, bucket, o, h, l, c, volume_usd, buys, sells, o_ms, c_ms)
     select id, $1, 1, 1, 1, 1, 1, 1, 0, 0, 0 from internal.chart_coin where address = 'ChartLive' on conflict do nothing`,
    [at],
  );
}
