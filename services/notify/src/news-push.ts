/**
 * THE OLDER COIN'S NEWS PUSH (Policy.notify.launch.newsPush, policy.v324; the owner, 2026-12-14, after $BROK: "yes and
 * do both"). A fresh post the judge called coinable, with real reach, that the runner picked an older coin for and the
 * coin-and-post question answered "yes" for, is pushed to everyone once: "@X posted about $BROK" / '"JUST IN: …". $49K
 * cap.' The post is the news; the coin is what it is about.
 *
 * The case: $BROK launched on 12 Dec for @tetsuoai's post and died to ~$4K. On 13 Dec at 17:41 a 47K-view news post
 * about it went up; the runner picked $BROK for it at 19:51 and the question said yes at 19:54, at ~$49K. Nothing was
 * pushed — the coin was 35 hours old and every coin push says no to a coin a day old by design — and it ran to ~$920K.
 *
 * Its own pass beside the launch push (launch.ts), as the comeback push is (comeback-push.ts): that push is about a
 * coin launched for a post we had. What it shares is everything that keeps a push from being a bad one, read through
 * the same helpers: the launchpad gate's venue and scam half (coin-gate.ts — its "launched after the post" half is the
 * very thing this push is not), the chainwatch-down hold, the screens and the cap floor (push-screens.ts,
 * `launch.minPushCapUsd`), and the deliverer's daily cap and once-a-day-per-coin rule (deliver.ts SAME_COIN_KINDS).
 *
 * ★ THE OWNER'S SUBJECT COINS ARE NEVER PUSHED HERE. A coin any candidate row carries as the owner's (evidence `owner`:
 * services/runner work/owner-name-coin.ts — GTA, Punch) is the coin of every post of its subject: GTA posts were 11 of
 * the 23 replayed pushes, all flat. Punch has its own push (subject-news.ts).
 *
 * ★ "YES" ONLY. The coin-and-post answer must be "yes" — with pictures, or words only for a post with none (runner
 * work/coin-post-check.ts). No answer yet keeps the pick waiting, unspent, inside `withinMs`; "no", "unsure" and
 * "nothing learned" never push.
 *
 * ★ THE VIEWS ARE THE NEWER READING. The stored count (public.item.counters) is rewritten only when a post is fetched
 * whole; TRACK re-reads For You posts into public.observation (0232's grant). The views are the larger of the two —
 * a post found in its first minute reads 0 in the stored count forever otherwise ($Poppy, 10 Dec). The runner reads
 * the waiting posts again every ten minutes (`feed.linkedReread.news`).
 *
 * What breaks if changed carelessly: the key. `n:<item>|<coin>` is spent once the pair is pushed, refused or too old;
 * held only while waiting for its answer, its views, chainwatch or the cap floor. Spent on first sight, a pick whose
 * answer came three minutes later would never push — $BROK's own timing.
 */

import type { NotifyPolicy } from '@insidor/contracts/policy.ts';

import { notAdult } from './adult-posts.ts';
import { coinFacts, type Quotes } from './coin-facts.ts';
import { coinGate, coinGateFacts } from './coin-gate.ts';
import type { Db } from './deliver.ts';
import { LAUNCH_STREAM } from './launch.ts';
import { tokenHref } from './pipeline.ts';
import { chainDown, newestCandleMs, NO_FACTS, screenFacts, screenPush } from './push-screens.ts';
import { seenKeys } from './seen.ts';

type NewsPolicy = NotifyPolicy['launch']['newsPush'];

export const newsPushKey = (itemId: string, address: string): string => `n:${itemId}|${address}`;
export const newsPushSubject = (itemId: string, address: string): string => `${itemId}|#news|${address}`;

/** One current pick as the pass reads it; null is "not known". */
export interface NewsRow {
  readonly itemId: string;
  readonly address: string;
  readonly pickedMs: number;
  readonly launchedMs: number | null;
  readonly postedMs: number | null;
  readonly views: number | null;
  /** The coin-and-post answer, or null when none is stored yet (or it learned nothing). */
  readonly answer: 'yes' | 'no' | 'unsure' | null;
  /** Whether a row was stored at all: a stored null is "nothing learned", spent; no row is "not asked yet", held. */
  readonly asked: boolean;
  readonly symbol: string | null;
  readonly excerpt: string | null;
  readonly author: string | null;
}

/**
 * What to do with the picks: `due` to screen and push now, `spent` to remember unpushed. A pick that is not news about
 * an older coin (a young coin, an old post, a launch we cannot place) is spent; one still waiting for its answer or its
 * views is left alone while the pick is under `withinMs` old. Pure, so every edge is tested.
 */
export function newsDue(rows: readonly NewsRow[], seen: ReadonlySet<string>, nowMs: number, P: NewsPolicy): { readonly due: readonly NewsRow[]; readonly spent: readonly string[] } {
  const due: NewsRow[] = [];
  const spent: string[] = [];
  for (const r of rows) {
    const k = newsPushKey(r.itemId, r.address);
    if (seen.has(k)) continue;
    /* An unknown launch is no claim the coin is old; an unknown post time no claim the post is fresh. */
    if (r.launchedMs === null || r.pickedMs - r.launchedMs < P.olderThanMs) {
      spent.push(k);
      continue;
    }
    if (r.postedMs === null || nowMs - r.postedMs > P.postMaxAgeMs || nowMs - r.pickedMs > P.withinMs) {
      spent.push(k);
      continue;
    }
    if (r.asked && r.answer !== 'yes') {
      spent.push(k);
      continue;
    }
    /* Waiting: the answer not asked yet, or the views not there yet. Looked at again next pass. */
    if (!r.asked || r.views === null || r.views < P.minReach) continue;
    due.push(r);
  }
  return { due: due.sort((a, b) => (b.views ?? 0) - (a.views ?? 0)), spent };
}

/*
 * The current picks of the last `withinMs` on a post the judge's newest answer calls coinable, never the owner's subject
 * coins. The answer is the newest stored one for the pair, whichever wording asked it.
 */
const ROWS_SQL = `
  select k.item_id as "itemId", k.address, (extract(epoch from k.decided_at) * 1000)::float8 as "pickedMs",
         (extract(epoch from coalesce(a.minted_at, a.first_seen_at)) * 1000)::float8 as "launchedMs",
         (extract(epoch from i.posted_at) * 1000)::float8 as "postedMs",
         greatest((i.counters->'reach'->>'value')::float8,
                  (select ob.value::float8 from public.observation ob where ob.item_id = k.item_id and ob.kind = 'reach' order by ob.captured_at desc limit 1)) as views,
         ck.answer, ck.item_id is not null as asked,
         a.symbol, left(i.body, 280) as excerpt, case when au.handle is null then null else '@' || au.handle end as author
    from internal.post_coin_pick k
    join public.item i on i.item_id = k.item_id
    left join public.author au on au.author_key = i.author_key
    left join public.asset a on a.chain = 'solana' and a.address = k.address
    left join internal.coin_post_check ck on ck.item_id = k.item_id and ck.address = k.address
   where k.outcome = 'picked' and k.address is not null
     and k.updated_at > now() - make_interval(secs => $1::float8 / 1000)
     and k.decided_at > now() - make_interval(secs => $1::float8 / 1000)
     and (select pj.coinable from internal.post_judgement pj
           where pj.item_id = k.item_id and pj.prompt_id not like 'post-kind%'
           order by pj.judged_at desc, pj.id desc limit 1) is true
     and not exists (select 1 from internal.one_coin_candidate oc where oc.address = k.address and oc.evidence ? 'owner')
     and ${notAdult('k.item_id')}`;

export interface NewsPushPorts {
  readonly policy: NotifyPolicy;
  readonly now: () => number;
  readonly quotes?: Quotes;
  readonly log?: (msg: string, fields: Record<string, unknown>) => void;
}

const num = (v: unknown): number | null => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));

/** One pass. Returns how many alerts were queued (one per profile per push). */
export async function queueNewsPushes(db: Db, ports: NewsPushPorts): Promise<number> {
  const L = ports.policy.launch;
  const P = L.newsPush;
  if (!P.on) return 0;
  let rows: NewsRow[];
  try {
    rows = (await db.query<NewsRow>(ROWS_SQL, [P.withinMs])).map((r) => ({
      ...r,
      pickedMs: Number(r.pickedMs),
      launchedMs: num(r.launchedMs),
      postedMs: num(r.postedMs),
      views: num(r.views),
    }));
  } catch (e) {
    /* Before 0231's grant on the answers there is nothing to push. */
    const code = (e as { code?: unknown }).code;
    if (code !== '42P01' && code !== '42501') throw e;
    return 0;
  }
  if (rows.length === 0) return 0;
  const seen = await seenKeys(db, LAUNCH_STREAM);
  const nowMs = ports.now();
  const { due, spent } = newsDue(rows, seen, nowMs, P);
  const spend: string[] = [...spent];
  let queued = 0;
  if (due.length > 0) {
    if (chainDown(await newestCandleMs(db, ports.log), nowMs, L.screens.outageHold)) {
      ports.log?.('news pushes held: chainwatch is not writing, so the screens cannot judge', { held: due.length });
    } else {
      const gate = await coinGateFacts(db, due);
      const screened = await screenFacts(db, due.map((d) => d.address), nowMs, L.screens, ports.log);
      const facts = await coinFacts(db, ports.quotes, due.map((d) => d.address));
      for (const d of due) {
        const k = newsPushKey(d.itemId, d.address);
        const g = gate.get(`${d.itemId}|${d.address}`);
        /* The gate's venue and scam half only: its "launched after the post" half is what this push is not. */
        const refusedBy = g === undefined ? 'not_launchpad' : coinGate(g);
        if (refusedBy === 'scam' || refusedBy === 'not_launchpad') {
          ports.log?.('news push refused by the coin gate', { address: d.address, item: d.itemId, why: refusedBy });
          spend.push(k);
          continue;
        }
        const f = facts.get(d.address);
        const screen = screenPush(screened.get(d.address) ?? NO_FACTS, f?.mcUsd ?? null, nowMs, L.screens);
        if (screen.refused !== null) {
          ports.log?.('news push screened out', { address: d.address, item: d.itemId, why: screen.refused });
          spend.push(k);
          continue;
        }
        const capUsd = screen.capUsd ?? f?.mcUsd ?? null;
        /* No cap or under the floor: held unspent, looked at again while the pick is fresh. */
        if (capUsd === null || capUsd < L.minPushCapUsd) continue;
        const payload = {
          newsPost: true,
          symbol: d.symbol ?? f?.symbol ?? '',
          address: d.address,
          mcUsd: capUsd,
          views: d.views,
          excerpt: d.excerpt,
          author: d.author,
          image: null,
          logo: f?.logo ?? null,
          item: d.itemId,
        };
        const q = await db.query<{ n: number }>(
          `with q as (insert into people.alert_queue (user_id, kind, subject, rung, facts, href) select user_id, 'coin_launched', $1, 0, $2, $3 from people.profile returning 1) select count(*)::int as n from q`,
          [newsPushSubject(d.itemId, d.address), JSON.stringify(payload), tokenHref(d.address)],
        );
        queued += q[0]?.n ?? 0;
        spend.push(k);
        ports.log?.('news pushed', { address: d.address, item: d.itemId, capUsd: Math.round(capUsd), views: d.views, people: q[0]?.n ?? 0 });
      }
    }
  }
  if (spend.length > 0) await db.query('insert into people.pipeline_seen (stream, key) select $1, unnest($2::text[]) on conflict do nothing', [LAUNCH_STREAM, spend]);
  return queued;
}
