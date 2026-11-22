/**
 * THE ONE RULE EVERY COIN LIST IN THIS SERVICE OBEYS: A SCAM COIN IS SHOWN NOWHERE (the owner,
 * 2026-11-18: "we dont want scam coins displayed anywhere on the app").
 *
 * The marks live in one table (store 0178 internal.scam_coin), written by the runner's bundle and
 * volume-bot screens and by the owner's word; this role reads them through public.scam_coin. This
 * file is the only place the read service spells that read, in the two forms its lists need:
 *
 *   notScam(expr)   a SQL condition for a statement that lists coins itself (Calls, the launches rail,
 *                   the pairs, the narratives' coin counts): the row is kept only when `expr`, an
 *                   address, is not marked. One primary-key probe per row on a table of a few dozen.
 *   scamAmong(db, addresses)   for a list put together in code from several places (Search's market
 *                   sources, the post and narrative sheets, Create's ticker lists): which of these
 *                   addresses are marked, in one statement, so the caller drops them.
 *
 * Its own file so a new surface has one thing to import, and so the rule cannot be spelled two ways.
 *
 * ★ A MARK IS READ FRESH, NEVER REMEMBERED HERE. A coin marked a minute ago leaves every list on its
 * next read; nothing in this process holds a copy that could go stale. A list's own cache (Search's
 * minute, the sheets' minute) is the longest a newly marked coin can still show.
 *
 * What breaks if changed carelessly: the failure direction. If the view cannot be read the statement
 * fails and the list fails with it (a 500, a dash on the phone); it never falls back to "nothing is
 * marked", which would put every scam coin back on screen during an outage.
 */

/* queries.ts's Db, spelled here: queries.ts imports `notScam`, so importing back from it would be a cycle. */
interface Db {
  query(sql: string, params: readonly unknown[]): Promise<readonly Record<string, unknown>[]>;
}

/** A SQL condition: true when the address `expr` evaluates to is not a marked scam coin. */
export function notScam(expr: string): string {
  return `not exists (select 1 from public.scam_coin sc where sc.address = ${expr})`;
}

/** Of `$1`, the addresses marked as scam coins. */
export const SCAM_AMONG_SQL = `select address from public.scam_coin where address = any($1::text[])`;

/** Which of these addresses are marked scam coins. No addresses: no read. */
export async function scamAmong(db: Db, addresses: readonly string[]): Promise<ReadonlySet<string>> {
  const wanted = [...new Set(addresses)];
  if (wanted.length === 0) return new Set();
  const rows = await db.query(SCAM_AMONG_SQL, [wanted]);
  return new Set(rows.flatMap((r) => (typeof r['address'] === 'string' ? [r['address']] : [])));
}
