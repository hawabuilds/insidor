/**
 * FOR YOU'S SCROLL, BALANCED THE SAME WAY AS ITS LIVE LIST (the owner, 2026-11-22: "gta flooded the fyp
 * i want there to be a balance of events and topics").
 *
 * The live list keeps one topic to three cards in twenty and one account to two in sixty
 * (variety.ts). The scroll under it (public.feed_post, services/read feed-page.ts) showed every member
 * newest first, so the posts the share kept off the live list were the very ones that then filled the
 * scroll: on GTA VI's launch weekend about 30 of its next 80 cards. This pass runs the same two shares
 * over the scroll's whole window (`rising.scrollKeepMs`), in the scroll's own order (posted time, then
 * id in byte order), and marks the overflow `crowded` (store 0182); the scroll's pages skip it.
 *
 * A topic here is the live list's minus the meaning and picture vectors: the same narrative, the same
 * name, or words that say a name other members carry (variety.ts `mentionLinks`). Comparing every
 * member's vector with every other is millions of pairs a pass. The narratives are read in a second
 * statement by member id (`NARRATIVES_SQL`): joined per row it was 15 of 17 seconds and as a set of
 * every promoted story 89; by id 12 seconds cold and 72 ms warm (2026-11-22, 547 of 3,365 members).
 *
 * Its own file because rising.ts decides the live list and feed-members.ts who is a member at all;
 * this decides only how much of the scroll one topic may take. What breaks if changed carelessly: it
 * must never write `withdrawn_at` (a withdrawal is a fact about the post and is not undone by a rule;
 * crowded is recomputed every pass, so a member returns once its topic thins out); and it runs inside
 * the projector's one transaction, so it is in a savepoint and a database without 0182 skips it.
 */

import type { DEFAULT_POLICY } from '@insidor/contracts';
import type { Db } from '@insidor/store';

import { accountKey, mentionLinks, shortVideoGroup, topicsOf, withVariety, type ShareRule, type TopicFacts } from './variety.ts';

interface MemberRow {
  readonly item_id: string;
  readonly at_ms: string | number;
  readonly views: string | number | null;
  readonly source: string;
  readonly source_author_id: string | null;
  readonly body: string | null;
  readonly proposed_name: string | null;
  readonly guess: string | null;
  readonly story_id: string | null;
  /** The card's coin answer (`coins.kind` in its payload); null when it has none. */
  readonly coin_kind?: string | null;
}

/** Every For You member the scroll can serve, with what the shares group it by, newest posted first. */
const MEMBERS_SQL = `
select f.item_id,
       (extract(epoch from date_trunc('milliseconds', coalesce(i.posted_at, i.first_seen_at))) * 1000)::bigint as at_ms,
       f.payload -> 'reach' ->> 'v' as views,
       f.payload -> 'coins' ->> 'kind' as coin_kind,
       i.source, a.source_author_id, i.body,
       (select pj.proposed_name from internal.post_judgement pj
         where pj.item_id = f.item_id and pj.prompt_id not like 'post-kind%'
         order by pj.judged_at desc, pj.id desc limit 1) as proposed_name,
       (select g.name from internal.name_guess g where g.item_id = f.item_id and g.rank = 1 limit 1) as guess,
       null::text as story_id
  from public.feed_post f
  join public.item i on i.item_id = f.item_id
  left join public.author a on a.author_key = i.author_key
 where f.feed_id = 'fyp' and f.withdrawn_at is null and f.payload is not null and f.first_shown_at >= $1::timestamptz
 order by at_ms desc, f.item_id collate "C" asc`;

const num = (v: string | number | null): number | null => {
  if (v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Each member's narrative: its first promoted, unmerged story, as the live list reads it (rising.ts). */
const NARRATIVES_SQL = `
select distinct on (m.item_id) m.item_id, m.story_id
  from public.story_member m
  join public.story st on st.story_id = m.story_id
 where m.item_id = any($1::text[]) and st.state = 'promoted' and st.merged_into is null
 order by m.item_id, m.joined_at asc`;

/** The members over a share, from the window's members in scroll order. Pure, for the tests. */
export function crowdedOf(rows: readonly MemberRow[], policy: typeof DEFAULT_POLICY): ReadonlySet<string> {
  const ids = rows.map((r) => r.item_id);
  const rules: ShareRule[] = [];
  if (policy.rising.varietyOn) {
    const facts = new Map<string, TopicFacts>(rows.map((r) => [r.item_id, { storyId: r.story_id, name: r.proposed_name ?? r.guess, words: `${r.body ?? ''} ${r.guess ?? ''}` }] as const));
    rules.push({ groupOf: topicsOf(ids, facts, [], mentionLinks(ids, facts, policy.rising.varietyMentions)), perWindow: policy.rising.varietyPerWindow, window: policy.rising.varietyWindow });
  }
  if (policy.rising.authorShare.on) {
    const accounts = new Map(rows.flatMap((r) => (r.source_author_id === null ? [] : [[r.item_id, accountKey(r.source, r.source_author_id)] as const])));
    rules.push({ groupOf: accounts, perWindow: policy.rising.authorShare.perWindow, window: policy.rising.authorShare.window });
  }
  if (policy.rising.shortVideoShare.on) {
    const shorts = shortVideoGroup(rows.map((r) => ({ id: r.item_id, source: r.source, coinKind: r.coin_kind ?? null })));
    if (shorts.size > 0) rules.push({ groupOf: shorts, perWindow: policy.rising.shortVideoShare.perWindow, window: policy.rising.shortVideoShare.window });
  }
  if (rules.length === 0) return new Set();
  const kept = new Set(withVariety(rows.map((r) => ({ id: r.item_id, views: num(r.views), at: Number(r.at_ms) })), rules).map((c) => c.id));
  return new Set(ids.filter((id) => !kept.has(id)));
}

/**
 * Marks the scroll's crowded members and clears the mark on the rest; the number of rows changed, or
 * null when skipped (the rule off, or a database without 0182). With the rule off every mark is cleared.
 */
export async function writeScrollVariety(db: Db, nowMs: number, policy: typeof DEFAULT_POLICY): Promise<number | null> {
  let saved = true;
  try {
    await db.query('savepoint scroll_variety');
  } catch {
    saved = false;
  }
  try {
    let changed: number;
    if (!policy.rising.varietyMentions.scroll) {
      const cleared = await db.query<{ item_id: string }>(`update public.feed_post set crowded = false where crowded returning item_id`);
      changed = cleared.length;
    } else {
      const from = new Date(nowMs - policy.rising.scrollKeepMs).toISOString();
      const read = await db.query<MemberRow & Record<string, unknown>>(MEMBERS_SQL, [from]);
      const stories = new Map((await db.query<{ item_id: string; story_id: string }>(NARRATIVES_SQL, [read.map((r) => r.item_id)])).map((r) => [r.item_id, r.story_id] as const));
      const rows = read.map((r) => ({ ...r, story_id: stories.get(r.item_id) ?? null }));
      const crowded = crowdedOf(rows, policy);
      const updated = await db.query<{ item_id: string }>(
        `update public.feed_post f set crowded = (f.item_id = any($2::text[]))
          where f.feed_id = 'fyp' and (f.item_id = any($1::text[]) or f.crowded)
            and f.crowded is distinct from (f.item_id = any($2::text[]))
          returning f.item_id`,
        [rows.map((r) => r.item_id), [...crowded]],
      );
      changed = updated.length;
    }
    if (saved) await db.query('release savepoint scroll_variety');
    return changed;
  } catch (e) {
    if (saved) await db.query('rollback to savepoint scroll_variety');
    console.warn(`scroll variety: failed: ${e instanceof Error ? e.message.slice(0, 200) : 'unknown'}`);
    return null;
  }
}
