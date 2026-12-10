/**
 * THE COMEBACK PUSH (Policy.runnerLink.comeback.push, policy.v308; the owner, 2026-12-10, $LAURA: "should we
 * also receive another noti the next day when he posts again?" — yes). An older coin the runner tied to an
 * author's new post because it woke within two hours of it (internal.comeback_coin, 0222; services/runner
 * work/comeback.ts) is pushed to everyone once per post and coin: "@saylor posted again, and $LAURA is moving"
 * / '"Déjà FUD". $16K cap, $6K when they posted.' The author's NEW post is what the push shows — it is the news.
 *
 * Its own pass beside the launch push (launch.ts), not one of its kinds: that push is about a coin launched for
 * a post we had, and every rule it keeps (first pick, launched after For You, three hours old, once a coin)
 * says no to a month-old coin by design. What it shares is everything that keeps a push from being a bad one,
 * read through the same helpers: the launchpad gate (coin-gate.ts), the chainwatch-down hold, the three screens
 * and the cap floor (push-screens.ts, `launch.minPushCapUsd`), and the daily cap the deliverer keeps for
 * `coin_launched`. A coin that reached a phone by any coin push in the last day is listed there, not pushed
 * again (deliver.ts SAME_COIN_KINDS): a second comeback of the same coin the next day is pushed, the same day
 * is listed.
 *
 * ★ ONLY A FRESH WAKE. A row is pushed only while its wake is at most `comeback.pushWithinMs` old: a row
 * written while notify was down is spent unpushed rather than told late. Its key (`b:<item>|<coin>` in the launch stream) is
 * remembered whatever happens to it, except while it is held for chainwatch or the cap floor.
 *
 * What breaks if changed carelessly: the subject. It carries the post and the coin (`<item>|#comeback|<coin>`),
 * so the deliverer's claim lets the next post's wake of the same coin through as a new push; keyed by the coin
 * alone, the owner's second Laura alert would never come.
 */

import { DEFAULT_POLICY, type NotifyPolicy, type Policy } from '@insidor/contracts/policy.ts';

import { notAdult } from './adult-posts.ts';
import { coinFacts, type Quotes } from './coin-facts.ts';
import { coinGateFacts } from './coin-gate.ts';
import type { Db } from './deliver.ts';
import { LAUNCH_STREAM, onLaunchpad } from './launch.ts';
import { tokenHref } from './pipeline.ts';
import { chainDown, newestCandleMs, NO_FACTS, screenFacts, screenPush } from './push-screens.ts';
import { seenKeys } from './seen.ts';

export const comebackKey = (itemId: string, address: string): string => `b:${itemId}|${address}`;
export const comebackSubject = (itemId: string, address: string): string => `${itemId}|#comeback|${address}`;

/** One wake as the pass reads it. */
export interface ComebackRow {
  readonly itemId: string;
  readonly address: string;
  readonly wokeMs: number;
  readonly capUsd: number;
  readonly baselineUsd: number | null;
  readonly symbol: string | null;
  readonly excerpt: string | null;
  readonly author: string | null;
}

/** The rows to look at now: not spent, woken at most `withinMs` ago; the rest of the window is spent unpushed. */
export function comebacksDue(rows: readonly ComebackRow[], seen: ReadonlySet<string>, nowMs: number, withinMs: number): { readonly due: readonly ComebackRow[]; readonly stale: readonly string[] } {
  const due: ComebackRow[] = [];
  const stale: string[] = [];
  for (const r of rows) {
    const k = comebackKey(r.itemId, r.address);
    if (seen.has(k)) continue;
    if (nowMs - r.wokeMs > withinMs) stale.push(k);
    else due.push(r);
  }
  return { due: due.sort((a, b) => b.capUsd - a.capUsd), stale };
}

const ROWS_SQL = `
  select c.item_id as "itemId", c.address, (extract(epoch from c.woke_at) * 1000)::float8 as "wokeMs", c.cap_usd as "capUsd", c.baseline_usd as "baselineUsd",
         a.symbol, left(i.body, 280) as excerpt, case when au.handle is null then null else '@' || au.handle end as author
    from internal.comeback_coin c
    join public.item i on i.item_id = c.item_id
    left join public.author au on au.author_key = i.author_key
    left join public.asset a on a.chain = 'solana' and a.address = c.address
   where c.woke_at > now() - make_interval(secs => $1::float8 / 1000) and ${notAdult('c.item_id')}`;

export interface ComebackPorts {
  readonly policy: NotifyPolicy;
  readonly comeback?: Policy['runnerLink']['comeback'];
  readonly now: () => number;
  readonly quotes?: Quotes;
  readonly log?: (msg: string, fields: Record<string, unknown>) => void;
}

/** One pass. Returns how many alerts were queued (one per profile per wake). */
export async function queueComebacks(db: Db, ports: ComebackPorts): Promise<number> {
  const C = ports.comeback ?? DEFAULT_POLICY.runnerLink.comeback;
  if (!C.on || !C.push) return 0;
  const L = ports.policy.launch;
  let rows: ComebackRow[];
  try {
    rows = (await db.query<ComebackRow>(ROWS_SQL, [C.withinMs])).map((r) => ({ ...r, wokeMs: Number(r.wokeMs), capUsd: Number(r.capUsd), baselineUsd: r.baselineUsd === null ? null : Number(r.baselineUsd) }));
  } catch (e) {
    /* Before 0222 (or its grant) there is nothing to push. */
    const code = (e as { code?: unknown }).code;
    if (code !== '42P01' && code !== '42501') throw e;
    return 0;
  }
  if (rows.length === 0) return 0;
  const seen = await seenKeys(db, LAUNCH_STREAM);
  const nowMs = ports.now();
  const { due, stale } = comebacksDue(rows, seen, nowMs, C.pushWithinMs);
  const spend: string[] = [...stale];
  let queued = 0;
  if (due.length > 0) {
    if (chainDown(await newestCandleMs(db, ports.log), nowMs, L.screens.outageHold)) {
      ports.log?.('comeback pushes held: chainwatch is not writing, so the screens cannot judge', { held: due.length });
    } else {
      const gate = await coinGateFacts(db, due);
      const screened = await screenFacts(db, due.map((d) => d.address), nowMs, L.screens, ports.log);
      const facts = await coinFacts(db, ports.quotes, due.map((d) => d.address));
      for (const d of due) {
        const k = comebackKey(d.itemId, d.address);
        if (!onLaunchpad(gate.get(`${d.itemId}|${d.address}`))) {
          spend.push(k);
          continue;
        }
        const screen = screenPush(screened.get(d.address) ?? NO_FACTS, d.capUsd, nowMs, L.screens);
        if (screen.refused !== null) {
          ports.log?.('comeback push screened out', { address: d.address, item: d.itemId, why: screen.refused, capUsd: d.capUsd });
          spend.push(k);
          continue;
        }
        const capUsd = screen.capUsd ?? d.capUsd;
        /* Under the floor: held unspent, looked at again while the wake is fresh. */
        if (capUsd < L.minPushCapUsd) continue;
        const f = facts.get(d.address);
        const payload = {
          comeback: true,
          symbol: d.symbol ?? f?.symbol ?? '',
          address: d.address,
          mcUsd: capUsd,
          baselineUsd: d.baselineUsd,
          excerpt: d.excerpt,
          author: d.author,
          image: null,
          logo: f?.logo ?? null,
          item: d.itemId,
        };
        const q = await db.query<{ n: number }>(
          `with q as (insert into people.alert_queue (user_id, kind, subject, rung, facts, href) select user_id, 'coin_launched', $1, 0, $2, $3 from people.profile returning 1) select count(*)::int as n from q`,
          [comebackSubject(d.itemId, d.address), JSON.stringify(payload), tokenHref(d.address)],
        );
        queued += q[0]?.n ?? 0;
        spend.push(k);
        ports.log?.('comeback pushed', { address: d.address, item: d.itemId, capUsd: Math.round(capUsd), people: q[0]?.n ?? 0 });
      }
    }
  }
  if (spend.length > 0) await db.query('insert into people.pipeline_seen (stream, key) select $1, unnest($2::text[]) on conflict do nothing', [LAUNCH_STREAM, spend]);
  return queued;
}
