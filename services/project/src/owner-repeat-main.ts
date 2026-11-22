/**
 * THE OWNER'S REPEAT "NOT A MEME" LIST, REBUILT ONCE: read the owner's taps and the coin checks, replace
 * internal.owner_repeat_hold (0183) in one transaction, say what changed, exit.
 *
 * Its own entrypoint because it runs on its own clock (tools/railway-start.mjs, every
 * Policy.judge.ownerRepeat.rebuildEveryMs) and must never slow the board: its candle reads take
 * seconds, and the frame only needs the finished list (owner-repeat.ts says why).
 *
 * What breaks if changed carelessly: the transaction. A rebuild that fails part-way must leave the last
 * list standing; written outside one, a failed rebuild would leave the list empty and hold nothing.
 */

import { DEFAULT_POLICY } from '@insidor/contracts';
import { createPool, DB_ROLE, withTransaction } from '@insidor/store';

import { buildOwnerRepeat, loadOwnerRepeat, writeOwnerRepeat } from './owner-repeat.ts';

async function main(): Promise<void> {
  const url = process.env['DATABASE_URL'];
  if (url === undefined || url === '') throw new Error('DATABASE_URL is not set; refusing to start.');
  const pool = createPool(DB_ROLE.service, { applicationName: 'insidor-project-owner-repeat', env: { DATABASE_URL_SERVICE: url } });
  try {
    /* Off: the list is emptied, so the runner's viral queue (which reads the table, not the policy) stops
       treating these posts as held too. */
    if (!DEFAULT_POLICY.judge.ownerRepeat.on) {
      await withTransaction(pool, (db) => writeOwnerRepeat(db, { accounts: new Map(), names: new Map() }));
      console.log(JSON.stringify({ level: 'info', msg: 'owner repeat hold: off; list emptied' }));
      return;
    }
    const started = Date.now();
    const result = await withTransaction(pool, async (db) => {
      const before = await loadOwnerRepeat(db, DEFAULT_POLICY);
      const hold = await buildOwnerRepeat(db, DEFAULT_POLICY);
      await writeOwnerRepeat(db, hold);
      const added = [...hold.names.keys()].filter((k) => !before.names.has(k));
      const dropped = [...before.names.keys()].filter((k) => !hold.names.has(k));
      return { accounts: hold.accounts.size, names: hold.names.size, namesAdded: added, namesDropped: dropped };
    });
    console.log(JSON.stringify({ level: 'info', msg: 'owner repeat hold rebuilt', ...result, ms: Date.now() - started }));
  } finally {
    await pool.end();
  }
}

main().catch((e: unknown) => {
  console.log(JSON.stringify({ level: 'error', msg: 'owner repeat hold: rebuild failed; the last list stays', err: e instanceof Error ? e.message : String(e) }));
  process.exitCode = 1;
});
