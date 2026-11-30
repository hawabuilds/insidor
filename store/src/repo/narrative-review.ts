/**
 * THE NARRATIVE REVIEW'S STORE (0203, Policy.narrative.review): which narratives have posts no review has
 * read, what each review said, every post's in-or-out, the pairs asked whether they are one narrative,
 * and the few facts the junk rules need about a post.
 *
 * Its own repository, apart from narratives.ts, because the review is a second reader of a narrative,
 * not part of the grouping's one write: it runs after a pass is written, on its own money line, and a
 * failure here must never touch what the pass wrote. The grouping reads only two things from here — the
 * posts it may not put back (`outsOf`) — and the projector one, the hidden narratives (`hiddenIds`).
 *
 * ★ BEFORE 0203 NOTHING FAILS: every read answers empty on a missing table, every write is skipped, and
 * narratives are exactly as before v278.
 *
 * What breaks if changed carelessly: `due` decides what money is spent on. It must only ever list a
 * narrative that has a post with no row here, or the same narrative is read again every pass.
 */

import type { Db } from '../client.ts';

const UNDEFINED_TABLE = '42P01';
const notMigrated = (e: unknown): boolean => typeof e === 'object' && e !== null && (e as { code?: unknown }).code === UNDEFINED_TABLE;
const orEmpty = async <T>(read: () => Promise<T>, empty: T): Promise<T> => {
  try {
    return await read();
  } catch (e) {
    if (notMigrated(e)) return empty;
    throw e;
  }
};
const toMs = (v: Date | string | null): number | null => (v === null ? null : v instanceof Date ? v.getTime() : Date.parse(v));
const num = (x: unknown): number | null => (x === null || x === undefined ? null : Number.isFinite(Number(x)) ? Number(x) : null);

/** Why a post left a narrative: the review read it as about something else, or one of For You's junk rules stopped it. */
export type PostOutReason = 'outlier' | 'junk_bar' | 'owner_repeat' | 'promotion';
/** The junk reasons: a post out for one of these is out of every narrative, not only the one it was read in. */
export const JUNK_REASONS: readonly PostOutReason[] = ['junk_bar', 'owner_repeat', 'promotion'];

export interface DueNarrative {
  readonly id: string;
  readonly members: readonly string[];
  readonly title: string | null;
  readonly titleModel: string | null;
  readonly newestPostAtMs: number | null;
}

export interface ReviewRow {
  readonly narrativeId: string;
  readonly character: string | null;
  readonly event: string | null;
  readonly title: string | null;
  readonly kind: 'meme' | 'news' | null;
  readonly hidden: 'news' | 'too_few' | null;
  readonly postsRead: number;
  readonly model: string;
}

export interface ReviewedSubject {
  readonly id: string;
  readonly character: string | null;
  readonly event: string | null;
  readonly title: string | null;
  readonly newestPostAtMs: number | null;
  readonly firstShownAtMs: number | null;
  readonly members: readonly string[];
}

export interface PostVerdict {
  readonly narrativeId: string;
  readonly itemId: string;
  readonly verdict: 'in' | 'out';
  readonly reason: PostOutReason | null;
}

/** A post as the promotion rule reads it (core match/promotion.ts `PromoFacts`), and the posts it points at. */
export interface PromotionFacts {
  readonly posts: readonly { readonly source: string; readonly itemId: string; readonly authorKey: string; readonly reach: number | null; readonly rebroadcastOf: string | null; readonly reproductionOf: string | null; readonly links: readonly string[] }[];
  readonly originals: ReadonlyMap<string, { readonly itemId: string; readonly authorKey: string; readonly reach: number | null; readonly postedAtMs: number | null }>;
}

const PEAK_CHUNK = 300;

export class PgNarrativeReviewRepo {
  readonly #db: Db;

  constructor(db: Db) {
    this.#db = db;
  }

  async migrated(): Promise<boolean> {
    const r = await this.#db.query<{ t: string | null }>(`select to_regclass('internal.narrative_post_review')::text as t`);
    return (r[0]?.t ?? null) !== null;
  }

  /**
   * Shown, open, not hidden narratives with at least one post no review has read, newest post first;
   * `sinceMs` null: every age (the one-off sweep); `pagedOnly`: only those whose page is written (what the
   * tab shows). Their posts come with them.
   */
  async due(sinceMs: number | null, limit: number, skip: readonly string[] = [], pagedOnly = false): Promise<readonly DueNarrative[]> {
    const rows = await orEmpty(() => this.#db.query<{ narrative_id: string; title: string | null; title_model: string | null; newest_post_at: Date | string | null; members: string[] }>(
      `select n.narrative_id, n.title, n.title_model, n.newest_post_at,
              array(select m.item_id from internal.narrative_member m where m.narrative_id = n.narrative_id) as members
         from internal.narrative n
         left join internal.narrative_review r on r.narrative_id = n.narrative_id
        where n.state = 'open' and n.shown and not coalesce(r.hidden, false)
          and ($1::timestamptz is null or n.newest_post_at >= $1::timestamptz)
          and not (n.narrative_id = any($3::text[]))
          and ($4::boolean is not true or exists (select 1 from public.story_view v where v.story_id = n.narrative_id))
          and exists (select 1 from internal.narrative_member m
                       where m.narrative_id = n.narrative_id
                         and not exists (select 1 from internal.narrative_post_review pr where pr.narrative_id = m.narrative_id and pr.item_id = m.item_id))
        order by n.newest_post_at desc nulls last, n.narrative_id
        limit $2`,
      [sinceMs === null ? null : new Date(sinceMs).toISOString(), limit, [...skip], pagedOnly],
    ), []);
    return rows.map((r) => ({ id: r.narrative_id, members: r.members, title: r.title, titleModel: r.title_model, newestPostAtMs: toMs(r.newest_post_at) }));
  }

  /** Every verdict on these narratives' posts. */
  async verdicts(narrativeIds: readonly string[]): Promise<readonly PostVerdict[]> {
    if (narrativeIds.length === 0) return [];
    const rows = await orEmpty(() => this.#db.query<{ narrative_id: string; item_id: string; verdict: 'in' | 'out'; reason: PostOutReason | null }>(
      `select narrative_id, item_id, verdict, reason from internal.narrative_post_review where narrative_id = any($1::text[])`,
      [[...narrativeIds]],
    ), []);
    return rows.map((r) => ({ narrativeId: r.narrative_id, itemId: r.item_id, verdict: r.verdict, reason: r.reason }));
  }

  /** The stored review of each narrative that has one. */
  async reviews(narrativeIds: readonly string[]): Promise<ReadonlyMap<string, ReviewRow>> {
    if (narrativeIds.length === 0) return new Map();
    const rows = await orEmpty(() => this.#db.query<{ narrative_id: string; character: string | null; event: string | null; title: string | null; kind: 'meme' | 'news' | null; hidden_reason: 'news' | 'too_few' | null; posts_read: number; model: string }>(
      `select narrative_id, character, event, title, kind, hidden_reason, posts_read, model from internal.narrative_review where narrative_id = any($1::text[])`,
      [[...narrativeIds]],
    ), []);
    return new Map(rows.map((r) => [r.narrative_id, { narrativeId: r.narrative_id, character: r.character, event: r.event, title: r.title, kind: r.kind, hidden: r.hidden_reason, postsRead: Number(r.posts_read), model: r.model }] as const));
  }

  /**
   * ★ THE POSTS THE GROUPING MAY NOT PUT BACK: for each post, the narratives it was read out of, and `*`
   * when a junk rule put it out (out of every narrative).
   */
  async outsOf(itemIds: readonly string[]): Promise<ReadonlyMap<string, ReadonlySet<string>>> {
    const out = new Map<string, Set<string>>();
    if (itemIds.length === 0) return out;
    const rows = await orEmpty(() => this.#db.query<{ item_id: string; narrative_id: string; reason: PostOutReason }>(
      `select item_id, narrative_id, reason from internal.narrative_post_review where verdict = 'out' and item_id = any($1::text[])`,
      [[...new Set(itemIds)]],
    ), []);
    for (const r of rows) {
      const s = out.get(r.item_id) ?? new Set<string>();
      s.add(JUNK_REASONS.includes(r.reason) ? '*' : r.narrative_id);
      out.set(r.item_id, s);
    }
    return out;
  }

  /** The narratives the tab hides (the projector, every frame). */
  async hiddenIds(): Promise<ReadonlySet<string>> {
    const rows = await orEmpty(() => this.#db.query<{ narrative_id: string }>(`select narrative_id from internal.narrative_review where hidden`), []);
    return new Set(rows.map((r) => r.narrative_id));
  }

  /** The narratives the review read as plain news: their pages say so (policy.v280, the owner: "label them as news instead of hiding"). */
  async newsIds(): Promise<ReadonlySet<string>> {
    const rows = await orEmpty(() => this.#db.query<{ narrative_id: string }>(`select narrative_id from internal.narrative_review where kind = 'news'`), []);
    return new Set(rows.map((r) => r.narrative_id));
  }

  /** Of the hidden narratives, those whose page is still written (public.story_view): the projector drops these pages next frame. */
  async hiddenWithPages(): Promise<readonly string[]> {
    const rows = await orEmpty(() => this.#db.query<{ narrative_id: string }>(
      `select r.narrative_id from internal.narrative_review r where r.hidden and exists (select 1 from public.story_view v where v.story_id = r.narrative_id)`,
    ), []);
    return rows.map((r) => r.narrative_id);
  }

  /** One review written over the last, and its posts' verdicts beside it (never over a verdict already written). */
  async write(review: ReviewRow, verdicts: readonly PostVerdict[]): Promise<void> {
    await this.#db.query(
      `insert into internal.narrative_review (narrative_id, character, event, title, kind, hidden, hidden_reason, posts_read, model, reviewed_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
       on conflict (narrative_id) do update set character = excluded.character, event = excluded.event, title = excluded.title, kind = excluded.kind,
         hidden = excluded.hidden, hidden_reason = excluded.hidden_reason, posts_read = internal.narrative_review.posts_read + excluded.posts_read,
         model = excluded.model, reviewed_at = now()`,
      [review.narrativeId, cut(review.character, 300), cut(review.event, 300), cut(review.title, 120), review.kind, review.hidden !== null, review.hidden, review.postsRead, review.model],
    );
    await this.writeVerdicts(verdicts, review.model);
  }

  async writeVerdicts(verdicts: readonly PostVerdict[], model: string): Promise<void> {
    if (verdicts.length === 0) return;
    await this.#db.query(
      `insert into internal.narrative_post_review (narrative_id, item_id, verdict, reason, model)
       select * from unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[])
       on conflict (narrative_id, item_id) do nothing`,
      [verdicts.map((v) => v.narrativeId), verdicts.map((v) => v.itemId), verdicts.map((v) => v.verdict), verdicts.map((v) => v.reason), verdicts.map(() => model)],
    );
  }

  /** A narrative hidden, or shown again, without a new reading (its posts fell under the rule, or grew back). */
  async setHidden(narrativeId: string, reason: 'news' | 'too_few' | null, model: string): Promise<void> {
    await this.#db.query(
      `insert into internal.narrative_review (narrative_id, hidden, hidden_reason, model) values ($1, $2, $3, $4)
       on conflict (narrative_id) do update set hidden = excluded.hidden, hidden_reason = excluded.hidden_reason, reviewed_at = now()`,
      [narrativeId, reason !== null, reason, model],
    );
  }

  /**
   * The reviewed, open, not hidden narratives with a character, whose newest post went up since `sinceMs`:
   * what the merge compares.
   */
  async subjects(sinceMs: number): Promise<readonly ReviewedSubject[]> {
    const rows = await orEmpty(() => this.#db.query<{ narrative_id: string; character: string | null; event: string | null; title: string | null; newest_post_at: Date | string | null; first_shown_at: Date | string | null; members: string[] }>(
      `select r.narrative_id, r.character, r.event, coalesce(n.title, r.title) as title, n.newest_post_at, n.first_shown_at,
              array(select m.item_id from internal.narrative_member m where m.narrative_id = n.narrative_id) as members
         from internal.narrative_review r
         join internal.narrative n on n.narrative_id = r.narrative_id
        where n.state = 'open' and n.shown and not r.hidden and r.character is not null
          and n.newest_post_at >= $1::timestamptz`,
      [new Date(sinceMs).toISOString()],
    ), []);
    return rows.map((r) => ({ id: r.narrative_id, character: r.character, event: r.event, title: r.title, newestPostAtMs: toMs(r.newest_post_at), firstShownAtMs: toMs(r.first_shown_at), members: r.members }));
  }

  /** The pairs already asked (`a|b`, a < b). */
  async askedPairs(ids: readonly string[]): Promise<ReadonlySet<string>> {
    if (ids.length === 0) return new Set();
    const rows = await orEmpty(() => this.#db.query<{ a: string; b: string }>(
      `select a, b from internal.narrative_merge_check where a = any($1::text[]) or b = any($1::text[])`,
      [[...ids]],
    ), []);
    return new Set(rows.map((r) => `${r.a}|${r.b}`));
  }

  async writeMergeAnswer(a: string, b: string, answer: 'yes' | 'no' | 'unsure', merged: boolean, model: string): Promise<void> {
    const [x, y] = a < b ? [a, b] : [b, a];
    await this.#db.query(
      `insert into internal.narrative_merge_check (a, b, answer, merged, model) values ($1, $2, $3, $4, $5)
       on conflict (a, b) do update set answer = excluded.answer, merged = excluded.merged, model = excluded.model, checked_at = now()`,
      [x, y, answer, merged, model],
    );
  }

  /** A merge moves its verdicts with its posts: the survivor never reads them again. */
  async moveVerdicts(from: string, into: string): Promise<void> {
    await this.#db.query(
      `insert into internal.narrative_post_review (narrative_id, item_id, verdict, reason, model, reviewed_at)
       select $2, item_id, verdict, reason, model, reviewed_at from internal.narrative_post_review where narrative_id = $1
       on conflict (narrative_id, item_id) do nothing`,
      [from, into],
    );
  }

  /** Each post's views as last read (public.item counters), for choosing which posts a review reads first. */
  async reach(itemIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
    if (itemIds.length === 0) return new Map();
    const rows = await this.#db.query<{ item_id: string; reach: unknown }>(
      `select item_id, counters -> 'reach' ->> 'value' as reach from public.item where item_id = any($1::text[])`,
      [[...itemIds]],
    );
    return new Map(rows.flatMap((r) => { const v = num(r.reach); return v === null ? [] : [[r.item_id, v] as const]; }));
  }

  /**
   * The posts among these linked to a coin (internal.coin_post_link) whose hourly candles peaked at `peakUsd`
   * or more: a narrative holding one is never hidden (the owner-repeat hold's runner check).
   */
  async runnerLinked(itemIds: readonly string[], peakUsd: number): Promise<ReadonlySet<string>> {
    if (itemIds.length === 0) return new Set();
    const links = await orEmpty(() => this.#db.query<{ item_id: string; id: number }>(
      `select distinct i.item_id, ch.id
         from public.item i
         join internal.coin_post_link l on l.source = i.source and l.source_item_id = i.source_item_id
         join internal.chart_coin ch on ch.address = l.address
        where i.item_id = any($1::text[])`,
      [[...itemIds]],
    ), []);
    if (links.length === 0) return new Set();
    const ran = new Set<number>();
    const ids = [...new Set(links.map((l) => Number(l.id)))];
    for (let i = 0; i < ids.length; i += PEAK_CHUNK) {
      const peaks = await this.#db.query<{ id: number; peak: unknown }>(
        `select ids.id, (select max(cc.h) from internal.coin_candle_1h cc where cc.coin_id = ids.id) as peak from unnest($1::int[]) as ids(id)`,
        [ids.slice(i, i + PEAK_CHUNK)],
      );
      for (const p of peaks) if ((num(p.peak) ?? 0) >= peakUsd) ran.add(Number(p.id));
    }
    return new Set(links.filter((l) => ran.has(Number(l.id))).map((l) => l.item_id));
  }

  /** The promotion rule's facts for these posts (services/project promotions.ts reads the same columns for For You). */
  async promotionFacts(itemIds: readonly string[]): Promise<PromotionFacts> {
    if (itemIds.length === 0) return { posts: [], originals: new Map() };
    const refs = await this.#db.query<{ t: string | null }>(`select to_regclass('internal.post_reference')::text as t`);
    const kept = (refs[0]?.t ?? null) !== null;
    const rows = await this.#db.query<{ item_id: string; source: string; author_key: string; reach: unknown; rebroadcast_of: string | null; reproduction_of: string | null; refers_to: string[] | null }>(
      `select i.item_id, i.source, i.author_key, i.counters -> 'reach' ->> 'value' as reach, i.rebroadcast_of, i.reproduction_of,
              ${kept ? '(select r.refers_to from internal.post_reference r where r.item_id = i.item_id)' : 'null::text[]'} as refers_to
         from public.item i
        where i.item_id = any($1::text[]) and (i.rebroadcast_of is not null or i.reproduction_of is not null${kept ? ' or exists (select 1 from internal.post_reference r where r.item_id = i.item_id and cardinality(r.refers_to) > 0)' : ''})`,
      [[...new Set(itemIds)]],
    );
    const posts = rows.map((r) => ({ source: r.source, itemId: r.item_id, authorKey: r.author_key, reach: num(r.reach), rebroadcastOf: r.rebroadcast_of, reproductionOf: r.reproduction_of, links: r.refers_to ?? [] }));
    const targets = [...new Set(posts.flatMap((p) => [p.rebroadcastOf, p.reproductionOf, ...p.links].filter((t): t is string => t !== null && t !== p.itemId)))];
    const held = targets.length === 0
      ? []
      : await this.#db.query<{ item_id: string; author_key: string; reach: unknown; at: Date | string | null }>(
          `select item_id, author_key, counters -> 'reach' ->> 'value' as reach, coalesce(posted_at, first_seen_at) as at from public.item where item_id = any($1::text[])`,
          [targets],
        );
    return { posts, originals: new Map(held.map((o) => [o.item_id, { itemId: o.item_id, authorKey: o.author_key, reach: num(o.reach), postedAtMs: toMs(o.at) }] as const)) };
  }

  /** The owner's repeat "Not a meme" list (0183): accounts and judge names. Empty before 0183. */
  async ownerRepeat(): Promise<{ readonly accounts: ReadonlyMap<string, number>; readonly names: ReadonlyMap<string, number> }> {
    const rows = await orEmpty(() => this.#db.query<{ kind: 'account' | 'name'; value: string; rejects: number }>(`select kind, value, rejects from internal.owner_repeat_hold`), []);
    return {
      accounts: new Map(rows.filter((r) => r.kind === 'account').map((r) => [r.value, Number(r.rejects)] as const)),
      names: new Map(rows.filter((r) => r.kind === 'name').map((r) => [r.value, Number(r.rejects)] as const)),
    };
  }

  /** How many calls the spend ledger booked on this endpoint since the UTC day began: the day's cap survives a restart. */
  async callsToday(vendor: string, endpoint: string, nowMs: number): Promise<number> {
    const day = new Date(nowMs);
    day.setUTCHours(0, 0, 0, 0);
    const rows = await orEmpty(() => this.#db.query<{ n: number }>(
      `select count(*)::int as n from internal.spend where vendor = $1 and endpoint = $2 and at >= $3::timestamptz`,
      [vendor, endpoint, day.toISOString()],
    ), []);
    return Number(rows[0]?.n ?? 0);
  }
}

const cut = (t: string | null, n: number): string | null => {
  if (t === null) return null;
  const v = t.replace(/\s+/g, ' ').trim().slice(0, n);
  return v === '' ? null : v;
};
