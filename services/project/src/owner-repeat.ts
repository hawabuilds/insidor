/**
 * THE OWNER'S REPEAT "NOT A MEME" HOLD, ON THE DATABASE: the half-hourly rebuild of the list (store 0183)
 * and the projector's read of it (Policy.judge.ownerRepeat; the owner, 2026-11-22: "make sure you never
 * pick up those type of posts again").
 *
 * Which names and accounts qualify is core owner-repeat.ts. What lives here is what needs the database:
 *
 *   ★ THE COIN CHECKS, so the hold can never cost a runner. A name is spared while any coin with that
 *   ticker on our hourly candles peaked at `runnerPeakUsd` or more (SpongeBob, Zelda, ChatGPT, Grok …),
 *   or while more than `maxCoinsPerName` coins carry that ticker (too common to call one subject). An
 *   account is spared while its runner posts — posts with a linked coin (internal.coin_post_link) that
 *   peaked at `runnerPeakUsd` on our hourly candles — and kept posts are more than one per
 *   `accountRejectsPerSave` "Not a meme" taps (policy.v253). Before v253 (the field null) any linked coin
 *   spared it, so the news accounts every post of which is coined by bots (MarioNawfal: 1,530 coins, four
 *   over the bar, all from one post) were never held, whatever the owner tapped. Only tickers are read for
 *   names, not coin names: the ticker is indexed, and a coin's free-text name is not.
 *
 *   ★ THE REBUILD RUNS ON ITS OWN SCHEDULE (tools/railway-start.mjs, every `rebuildEveryMs`), never inside
 *   a frame: its candle reads take seconds, and For You is rebuilt every minute. The frame only reads the
 *   finished list, one small table.
 *
 *   ★ THE FRAME FILES A MATCH AS A KIND (`withOwnerRepeat`). A post no other kind holds, whose account or
 *   judge-given name is on the list, gets the kind label OWNER_REPEAT. From there every existing rule
 *   applies unchanged: `heldKinds` holds it, the rejection reads `kind:OWNER_REPEAT`, the owner's "Is a
 *   meme" outranks it, and the viral exception may lift it (`viral.liftsKinds`). The runner's viral queue
 *   reads the same rows (store viral-moment.ts), so a held post that goes huge and fast is still asked.
 *
 * What breaks if changed carelessly: the failure direction. Before 0183, or with the switch off, the list
 * is empty and nothing is held, as before. A rebuild that fails leaves the last list in place (it is
 * replaced in one transaction), never an empty one and never a half-written one.
 */

import { accountHeld, accountTallies, heldKind, OWNER_REPEAT, repeatCandidates, repeatMatch, withoutSpared, type RepeatHold, type RepeatLabel } from '@insidor/core';
import type { Policy } from '@insidor/contracts/policy.ts';
import type { Db } from '@insidor/store';
import { missingTable } from '@insidor/store';

/** Coins whose candles are read in one statement: small enough to stay well under the statement timeout. */
const PEAK_CHUNK = 300;

/** Every labelled post: the owner's newest call on it, and the posts listed or coined as memes. */
async function loadLabels(db: Db): Promise<RepeatLabel[]> {
  const rows = await db.query<{ author_key: string | null; name: string | null; label: 'not' | 'meme' }>(
    `with cur as (select distinct on (item_id) item_id, verdict
                    from internal.owner_feedback
                   where subject_kind = 'post'
                   order by item_id, created_at desc, id desc),
          lab as (select item_id, verdict as label from cur where verdict in ('not', 'meme')
                  union all
                  select distinct le.item_id, 'meme' from internal.label_embedding le
                   where le.label = 'meme' and not exists (select 1 from cur where cur.item_id = le.item_id))
     select i.author_key, lab.label,
            (select pj.proposed_name from internal.post_judgement pj
              where pj.item_id = lab.item_id and pj.prompt_id not like 'post-kind%' and pj.proposed_name is not null
              order by pj.judged_at desc, pj.id desc limit 1) as name
       from lab left join public.item i on i.item_id = lab.item_id`,
  );
  return rows.map((r) => ({ authorKey: r.author_key, name: r.name, label: r.label }));
}

/** The candidate accounts any coin was ever linked to a post of. */
async function coinedAccounts(db: Db, accounts: readonly string[]): Promise<Set<string>> {
  if (accounts.length === 0) return new Set();
  const rows = await db.query<{ author_key: string }>(
    `select distinct i.author_key from public.item i
      where i.author_key = any($1::text[])
        and exists (select 1 from internal.coin_post_link l where l.source = i.source and l.source_item_id = i.source_item_id)`,
    [[...accounts]],
  );
  return new Set(rows.map((r) => r.author_key));
}

/** Each candidate account's posts with a linked coin whose hourly candles peaked at `runnerPeakUsd` (v253). */
async function runnerPosts(db: Db, accounts: readonly string[], p: Policy): Promise<Map<string, number>> {
  const r = p.judge.ownerRepeat;
  const out = new Map<string, number>();
  if (accounts.length === 0) return out;
  const links = await db.query<{ author_key: string; item_id: string; id: number }>(
    `select distinct i.author_key, i.item_id, ch.id
       from public.item i
       join internal.coin_post_link l on l.source = i.source and l.source_item_id = i.source_item_id
       join internal.chart_coin ch on ch.address = l.address
      where i.author_key = any($1::text[])`,
    [[...accounts]],
  );
  const ran = new Set<number>();
  const ids = [...new Set(links.map((l) => l.id))];
  for (let i = 0; i < ids.length; i += PEAK_CHUNK) {
    const peaks = await db.query<{ id: number; peak: number | null }>(
      `select ids.id, (select max(cc.h) from internal.coin_candle_1h cc where cc.coin_id = ids.id) as peak
         from unnest($1::int[]) as ids(id)`,
      [ids.slice(i, i + PEAK_CHUNK)],
    );
    for (const x of peaks) if (x.peak !== null && x.peak * r.supplyTokens >= r.runnerPeakUsd) ran.add(x.id);
  }
  const posts = new Map<string, Set<string>>();
  for (const l of links) if (ran.has(l.id)) posts.set(l.author_key, (posts.get(l.author_key) ?? new Set()).add(l.item_id));
  for (const [k, s] of posts) out.set(k, s.size);
  return out;
}

/** The candidate names a coin speaks for: a ticker that ran, or one too common to be one subject. */
async function coinedNames(db: Db, names: readonly string[], p: Policy): Promise<Set<string>> {
  const r = p.judge.ownerRepeat;
  if (names.length === 0) return new Set();
  const coins = await db.query<{ k: string; id: number }>(
    `select lower(a.symbol) as k, ch.id
       from public.asset a join internal.chart_coin ch on ch.address = a.address
      where a.chain = 'solana' and upper(a.symbol) = any($1::text[])`,
    [names.map((n) => n.toUpperCase())],
  );
  const spared = new Set<string>();
  const byName = new Map<string, number[]>();
  for (const c of coins) byName.set(c.k, [...(byName.get(c.k) ?? []), c.id]);
  const toRead: { readonly k: string; readonly id: number }[] = [];
  for (const [k, ids] of byName) {
    if (ids.length > r.maxCoinsPerName) spared.add(k);
    else for (const id of ids) toRead.push({ k, id });
  }
  for (let i = 0; i < toRead.length; i += PEAK_CHUNK) {
    const chunk = toRead.slice(i, i + PEAK_CHUNK);
    const peaks = await db.query<{ id: number; peak: number | null }>(
      `select ids.id, (select max(cc.h) from internal.coin_candle_1h cc where cc.coin_id = ids.id) as peak
         from unnest($1::int[]) as ids(id)`,
      [chunk.map((c) => c.id)],
    );
    const nameOf = new Map(chunk.map((c) => [c.id, c.k] as const));
    for (const x of peaks) if (x.peak !== null && x.peak * r.supplyTokens >= r.runnerPeakUsd) spared.add(nameOf.get(x.id) ?? '');
  }
  return spared;
}

/** Builds the list from the owner's taps and the coin checks. Reads only. */
export async function buildOwnerRepeat(db: Db, p: Policy): Promise<RepeatHold> {
  const labels = await loadLabels(db);
  const candidates = repeatCandidates(labels, p);
  const keys = [...candidates.accounts.keys()];
  const spareAccounts = async (): Promise<Set<string>> => {
    if (p.judge.ownerRepeat.accountRejectsPerSave === null) return coinedAccounts(db, keys);
    const tallies = accountTallies(labels);
    const ran = await runnerPosts(db, keys, p);
    return new Set(keys.filter((k) => !accountHeld(tallies.get(k) ?? { rejects: 0, kept: 0 }, ran.get(k) ?? 0, p)));
  };
  const [accounts, names] = await Promise.all([spareAccounts(), coinedNames(db, [...candidates.names.keys()], p)]);
  return withoutSpared(candidates, { accounts, names });
}

/** Replaces the stored list with this one, in the caller's transaction. */
export async function writeOwnerRepeat(db: Db, hold: RepeatHold): Promise<void> {
  await db.query(`delete from internal.owner_repeat_hold`);
  const rows = [...[...hold.accounts].map(([v, n]) => ['account', v, n] as const), ...[...hold.names].map(([v, n]) => ['name', v, n] as const)];
  if (rows.length === 0) return;
  await db.query(
    `insert into internal.owner_repeat_hold (kind, value, rejects)
     select * from unnest($1::text[], $2::text[], $3::int[])`,
    [rows.map((r) => r[0]), rows.map((r) => r[1]), rows.map((r) => r[2])],
  );
}

/** The stored list. Empty before 0183, and with the switch off: nothing is held, as before. */
export async function loadOwnerRepeat(db: Db, p: Policy): Promise<RepeatHold> {
  const none: RepeatHold = { accounts: new Map(), names: new Map() };
  if (!p.judge.ownerRepeat.on) return none;
  try {
    const rows = await db.query<{ kind: 'account' | 'name'; value: string; rejects: number }>(`select kind, value, rejects from internal.owner_repeat_hold`);
    return {
      accounts: new Map(rows.filter((r) => r.kind === 'account').map((r) => [r.value, r.rejects])),
      names: new Map(rows.filter((r) => r.kind === 'name').map((r) => [r.value, r.rejects])),
    };
  } catch (e) {
    if (missingTable(e)) return none;
    throw e;
  }
}

/**
 * Pure: these rows with a post the list holds filed as OWNER_REPEAT. A post another kind already holds
 * keeps that kind (it is held either way, and its own reason is the truer one).
 */
export function withOwnerRepeat<R extends { readonly source: string; readonly source_author_id: string; readonly proposed_name: string | null; readonly kind_label?: string | null }>(rows: readonly R[], hold: RepeatHold, p: Policy): R[] {
  if (hold.accounts.size === 0 && hold.names.size === 0) return [...rows];
  return rows.map((r) => {
    if (heldKind(r.kind_label ?? null, p.judge.heldKinds) !== null) return r;
    return repeatMatch({ authorKey: `${r.source}:${r.source_author_id}`, name: r.proposed_name }, hold) === null ? r : { ...r, kind_label: OWNER_REPEAT };
  });
}
