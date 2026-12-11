/**
 * THE SUBJECT'S OWN NEWS PUSH: when the account a famous subject lives on posts about it, its coin — the one the
 * owner named — is pushed to everyone at once.
 *
 * The case (the owner, 2026-12-11): Punch, the Ichikawa zoo's macaque, fell ill on 9 Dec and died on 11 Dec. The zoo
 * (@ichikawa_zoo) told both first — 9 Dec 05:03 UTC (2.2M views) and 11 Dec 08:13 — and we stored both within a
 * minute. Nobody was told: the judge calls a zoo notice news, not coinable, and names nothing, so no rule tied it
 * to $Punch; and every coin push but the key people's and the comeback's says no to a coin ten months old by
 * design. Twenty-seven minutes later a fresh copy (FXcYQK…) was pushed instead. The owner: "we should've seen the
 * posts he was ill yesterday and the post of his passing straight away today with notification of the right ca".
 * She chose (11 Dec): every post of the subject's own account naming it, at most one push per coin per six hours.
 * Replayed on 9-11 Dec: three pushes in three days — the illness, one routine "no change" update, the death.
 *
 * Its own pass, not one of the launch push's kinds: that push is about a coin launched for a post. Here the coin
 * and its subject are the owner's word (services/runner work/owner-name-coin.ts holds the same address for the
 * subject's posts' cards), and the post is the news. No screen judges the coin — the owner named it — but the
 * deliverer's daily cap and quiet hours still stand; only its one-push-a-day-per-coin rule gives way, because
 * the six hours here are the owner's own bar for this push (deliver.ts `alreadyPushedCoin`).
 *
 * ★ ONLY A FRESH POST. A post is looked at while we first stored it at most `WITHIN_MS` ago; one stored while notify
 * was down is spent unpushed rather than told late. Every post looked at is spent (`s:` key), pushed or not, so it
 * is decided once; a pushed one also leaves an `sp:` key, which is what the six hours are counted from.
 *
 * What breaks if changed carelessly: the words. A post of the account that does not name the subject (the zoo's
 * opening hours, another animal) is not about it; the words are matched on the post's own text, never a guess.
 */

import type { NotifyPolicy } from '@insidor/contracts/policy.ts';

import { notAdult } from './adult-posts.ts';
import { coinFacts, type Quotes } from './coin-facts.ts';
import type { Db } from './deliver.ts';
import { LAUNCH_STREAM } from './launch.ts';
import { tokenHref } from './pipeline.ts';
import { seenKeys } from './seen.ts';

/** A subject whose own account's posts push the coin the owner named for it. */
export interface SubjectSource {
  /** The subject as the push names it. */
  readonly subject: string;
  /** The coin, the owner's word (the same address as owner-name-coin.ts). */
  readonly address: string;
  /** The subject's own accounts, lowercase, without "@". */
  readonly handles: readonly string[];
  /** A post names the subject when its text matches. */
  readonly words: RegExp;
}

/* The owner, 2026-12-11: $Punch (パンチ) NV2RY…, told by the zoo he lived at. パンチ力 (punching power) and パンチライン
   are other words; a bare English "punch" from the zoo's own account is him. */
export const SUBJECT_SOURCES: readonly SubjectSource[] = [
  { subject: 'Punch', address: 'NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump', handles: ['ichikawa_zoo'], words: /パンチ(?!力|ライン)|\bpunch\b/i },
];

/** A post is looked at while it was stored at most this long ago. */
export const WITHIN_MS = 15 * 60_000;
/** At most one push per coin in this long (the owner's choice, 11 Dec). */
export const GAP_MS = 6 * 3_600_000;

export const newsKey = (itemId: string, address: string): string => `s:${itemId}|${address}`;
export const newsPushedKey = (itemId: string, address: string): string => `sp:${itemId}|${address}`;
export const newsSubject = (itemId: string, address: string): string => `${itemId}|#subject|${address}`;

/** One post of a subject's account, as the pass reads it. */
export interface NewsRow {
  readonly itemId: string;
  readonly handle: string;
  readonly body: string;
  readonly seenMs: number;
}

/** The source a post is news of, or null: its account is the subject's and its text names the subject. */
export function newsOf(r: NewsRow, sources: readonly SubjectSource[] = SUBJECT_SOURCES): SubjectSource | null {
  const h = r.handle.toLowerCase();
  return sources.find((s) => s.handles.includes(h) && s.words.test(r.body)) ?? null;
}

/**
 * What to do with the fresh posts: `push` the first new one of each coin when that coin was not pushed within
 * `GAP_MS` (`lastPushedMs`), `spend` every post decided. Oldest first, so the first news is the one told.
 */
export function decideNews(rows: readonly NewsRow[], seen: ReadonlySet<string>, lastPushedMs: ReadonlyMap<string, number>, nowMs: number, sources: readonly SubjectSource[] = SUBJECT_SOURCES): { readonly push: readonly { readonly row: NewsRow; readonly source: SubjectSource }[]; readonly spend: readonly string[] } {
  const push: { row: NewsRow; source: SubjectSource }[] = [];
  const spend: string[] = [];
  const pushedNow = new Set<string>();
  for (const r of [...rows].sort((a, b) => a.seenMs - b.seenMs)) {
    const s = newsOf(r, sources);
    if (s === null) continue;
    const k = newsKey(r.itemId, s.address);
    if (seen.has(k)) continue;
    spend.push(k);
    if (nowMs - r.seenMs > WITHIN_MS) continue;
    const last = lastPushedMs.get(s.address);
    if (pushedNow.has(s.address) || (last !== undefined && nowMs - last < GAP_MS)) continue;
    pushedNow.add(s.address);
    push.push({ row: r, source: s });
  }
  return { push, spend };
}

export interface SubjectNewsPorts {
  readonly policy: NotifyPolicy;
  readonly now: () => number;
  readonly quotes?: Quotes;
  readonly log?: (msg: string, fields: Record<string, unknown>) => void;
}

/** One pass. Returns how many alerts were queued (one per profile per push). */
export async function queueSubjectNews(db: Db, ports: SubjectNewsPorts, sources: readonly SubjectSource[] = SUBJECT_SOURCES): Promise<number> {
  if (sources.length === 0) return 0;
  const handles = [...new Set(sources.flatMap((s) => s.handles))];
  const rows = (await db.query<NewsRow>(
    `select i.item_id as "itemId", au.handle, i.body, (extract(epoch from i.first_seen_at) * 1000)::float8 as "seenMs"
       from public.item i
       join public.author au on au.author_key = i.author_key
      where i.first_seen_at > now() - make_interval(secs => $2::float8 / 1000)
        and lower(au.handle) = any($1::text[])
        and i.rebroadcast_of is null
        and ${notAdult('i.item_id')}`,
    [handles, WITHIN_MS * 2],
  )).map((r) => ({ ...r, seenMs: Number(r.seenMs) }));
  if (rows.length === 0) return 0;
  const seen = await seenKeys(db, LAUNCH_STREAM);
  const addresses = [...new Set(sources.map((s) => s.address))];
  const last = await db.query<{ address: string; at: number }>(
    `select split_part(key, '|', 2) as address, max(extract(epoch from seen_at) * 1000)::float8 as at
       from people.pipeline_seen
      where stream = $1 and key like 'sp:%' and seen_at > now() - make_interval(secs => $2::float8 / 1000) and split_part(key, '|', 2) = any($3::text[])
      group by 1`,
    [LAUNCH_STREAM, GAP_MS, addresses],
  );
  const nowMs = ports.now();
  const { push, spend } = decideNews(rows, seen, new Map(last.map((r) => [r.address, Number(r.at)])), nowMs, sources);
  const keys = [...spend];
  let queued = 0;
  if (push.length > 0) {
    const facts = await coinFacts(db, ports.quotes, push.map((p) => p.source.address));
    for (const { row, source } of push) {
      const f = facts.get(source.address);
      const payload = {
        subjectNews: true,
        subject: source.subject,
        symbol: f?.symbol ?? '',
        address: source.address,
        mcUsd: f?.mcUsd ?? null,
        excerpt: row.body.slice(0, 280),
        author: `@${row.handle}`,
        image: null,
        logo: f?.logo ?? null,
        item: row.itemId,
      };
      const q = await db.query<{ n: number }>(
        `with q as (insert into people.alert_queue (user_id, kind, subject, rung, facts, href) select user_id, 'coin_launched', $1, 0, $2, $3 from people.profile returning 1) select count(*)::int as n from q`,
        [newsSubject(row.itemId, source.address), JSON.stringify(payload), tokenHref(source.address)],
      );
      queued += q[0]?.n ?? 0;
      keys.push(newsPushedKey(row.itemId, source.address));
      ports.log?.('subject news pushed', { subject: source.subject, address: source.address, item: row.itemId, people: q[0]?.n ?? 0 });
    }
  }
  if (keys.length > 0) await db.query('insert into people.pipeline_seen (stream, key) select $1, unnest($2::text[]) on conflict do nothing', [LAUNCH_STREAM, keys]);
  return queued;
}
