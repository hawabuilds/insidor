/**
 * THE POST-VIDEO COPIER: which shown short videos still need their file copied into our storage,
 * the file name each copy gets, and what public.post_video (0214) records about every try.
 *
 * ★ WHY COPY AT ALL. A short video's file comes only as a link its source signed, which stops
 * loading within a day (`MediaRef.fileUri`: 24 hours from a search, 6 from a by-id read) and does
 * not end in `.mp4`, so no page can be handed it. Our copy in the public bucket does not expire
 * and is named `.mp4`; the read service lays its address onto the post's media when the post is
 * read, and the app plays it in its own player like any other video.
 *
 * Which videos: the posts a card shows — For You and Popular now (public.rising_row), the scroll
 * (public.feed_post) and every narrative's posts (public.story_view), as post-pics.ts finds
 * pictures — whose stored first media entry carries a file link and a length. Only the post's OWN
 * video: a quoted post's picture rides on the quoting card, but its file is never played there.
 * And only a post with a length, because the app treats a file with none as a silent looping clip.
 * Shown only, never everything found: a search page is about 30 files (214 MB on the page measured
 * 2026-12-06) for the 16 posts a day that reach a card.
 *
 * ★ ONE ROW PER POST, AND EVERY TRY IS RECORDED WITH ITS REASON. The link is different on every
 * read, so the post's id is the key and the name (post-pics.ts keys a picture by its link's path).
 * A video too long, or whose link is already dead, is recorded as such and never fetched.
 *
 * ★ A POST THAT GOT NO COPY IS FETCHED AGAIN ONLY WITH A NEW LINK, AND ONLY AFTER THE WAIT. Both,
 * where the pictures ask either: a search can find the same post every half hour, each time with a
 * new link, and a picture refetched that often is kilobytes where a video is megabytes. One fetch
 * per post per `retryAfterMs` at most. The wait counts fetches only: a post recorded as expired
 * was never fetched, so the first fresh link it gets is taken up at once — a by-id re-read's link
 * lasts six hours, and waiting six would lose it.
 *
 * ★ EXCEPT A FAILURE THAT SAYS NOTHING ABOUT THE FILE (`passing`): our own store refusing, a try
 * that ran out of time, a host that did not answer or answered 5xx. The link is still good, so the
 * post is taken up again after `retrySoonAfterMs`, with the same link, up to `sameLinkTries` tries
 * in a row (public.post_video.tries). Without this, ten minutes of trouble at our store left every
 * post tried in them a still for good: an older post almost never gets a second link.
 *
 * ★ THE ORDER IS For You and Popular, then the scroll, then the narratives; within each, the link
 * that dies soonest first.
 *
 * ★ THE PASS FITS THE SHARED LANE. It runs in the logo job after the pictures (logos-main.ts), one
 * of several jobs taking turns (tools/railway-start.mjs). One file's fetch and store together get
 * `tryTimeoutMs`, and after the first round a file is started only while a whole try still fits in
 * `budgetMs` — so the pass ends inside it, and no try is cut short by the pass and written down as
 * the host's failure. The first round always starts, however long the reads before it took.
 *
 * Separate from post-pics.ts because nothing but the list of shown posts is alike: a picture is
 * resized to two sizes and keyed by its link; a video is stored as it came, keyed by its post,
 * with a length cap, a dying link read from its path, and a reason kept for every miss.
 *
 * What breaks if changed carelessly: the name (public.post_video takes only
 * `…/post-videos/<32 hex>.mp4`, and the read service and the app play nothing else); recording a
 * copy for a post whose media has no length; and letting anything here throw — it runs inside the
 * logo job, and a throw would fail the logos, faces and pictures that ran before it.
 */

import { createHash } from 'node:crypto';

import type { PostVideoPolicy } from '@insidor/contracts/policy.ts';
import type { PostVideoStore } from '@insidor/storage-supabase/post-video.ts';
import type { Db } from '@insidor/store';

import { notAdult } from './adult-posts.ts';

/** Whether migration 0214 has run; before it there is nowhere to record a copy. */
export const POST_VIDEOS_MIGRATED_SQL = `select to_regclass('public.post_video') is not null as ok`;

/**
 * The shown posts of the copied sources (`$1`, source ids) that hold a file link and a length and
 * no copy yet, each with its most urgent surface (0 For You and Popular, 1 the scroll, 2 the
 * narratives) and the record of its last try when there is one.
 *
 * The source is read off the id BEFORE public.item is joined: the surfaces hold ~27,000 posts and
 * a few hundred are short videos, so the join is a few hundred keyed reads and not all of them.
 * A post marked adult is left out (adult-posts.ts): no card may show it, so our bucket does not
 * hold it.
 */
export const SHOWN_VIDEOS_SQL = `
with shown as (
  select r.item_id, 0 as surface from public.rising_row r
   where split_part(r.item_id, ':', 1) = any($1::text[])
  union all
  select f.item_id, 1 from public.feed_post f
   where f.withdrawn_at is null and split_part(f.item_id, ':', 1) = any($1::text[])
  union all
  select e ->> 'evidenceId', 2
    from public.story_view v
   cross join lateral jsonb_array_elements(case when jsonb_typeof(v.payload -> 'evidence') = 'array' then v.payload -> 'evidence' else '[]'::jsonb end) e
   where split_part(e ->> 'evidenceId', ':', 1) = any($1::text[])
), posts as (
  select item_id, min(surface) as surface from shown group by item_id
)
select p.item_id, p.surface,
       i.media -> 0 ->> 'fileUri' as link,
       (i.media -> 0 ->> 'durationMs')::double precision as duration_ms,
       v.tried_link, v.tried_at, v.why, v.tries
  from posts p
  join public.item i on i.item_id = p.item_id
  left join public.post_video v on v.item_id = p.item_id
 where jsonb_typeof(i.media) = 'array'
   and i.media -> 0 ->> 'fileUri' like 'https://%'
   and case when jsonb_typeof(i.media -> 0 -> 'durationMs') = 'number' then (i.media -> 0 ->> 'durationMs')::double precision > 0 else false end
   and v.play_url is null
   and ${notAdult('p.item_id')}`;

/** Copies written so far this UTC day: the per-day cap counts these. */
export const COPIED_TODAY_SQL = `
select count(*)::int as n from public.post_video
 where copied_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc'`;

/**
 * One try. `$1` post, `$2` the copy's address or null, `$3` its size or null, `$4` the link taken
 * up, `$5` why there is no copy. A copy replaces an earlier miss; a miss never removes a copy.
 */
export const RECORD_VIDEO_SQL = `
insert into public.post_video as p (item_id, play_url, bytes, tried_link, tried_at, copied_at, why)
values ($1, $2, $3::int, $4, now(), case when $2::text is null then null else now() end, case when $2::text is null then $5::text end)
on conflict (item_id) do update
   set play_url = coalesce(excluded.play_url, p.play_url),
       bytes = case when excluded.play_url is null then p.bytes else excluded.bytes end,
       tries = case when excluded.tried_link = p.tried_link then p.tries + 1 else 1 end,
       tried_link = excluded.tried_link,
       tried_at = excluded.tried_at,
       copied_at = coalesce(excluded.copied_at, p.copied_at),
       why = case when coalesce(excluded.play_url, p.play_url) is null then excluded.why end`;

/** `$1` posts, `$2` their links, `$3` why each was not fetched (too long, link dead): recorded, never fetched. */
export const RECORD_SKIPPED_SQL = `
insert into public.post_video as p (item_id, tried_link, why)
select item_id, link, why from unnest($1::text[], $2::text[], $3::text[]) as t(item_id, link, why)
on conflict (item_id) do update
   set tried_link = excluded.tried_link, tried_at = now(), why = excluded.why, tries = 1
 where p.play_url is null`;

/** The reasons the plan itself gives for not fetching. Neither is a fetch, so neither starts the retry wait. */
export const SKIP_REASONS = ['too-long', 'expired'] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

/**
 * Whether a miss says nothing about the file itself: our store's refusal, a try out of time, no
 * answer, a throw, or the host's own passing trouble (5xx, too many requests). Such a post is
 * tried again soon with the same link; any other miss (a refusal of the link, not a video, too
 * big) waits for a new link and the long wait.
 */
export function passing(why: string | null): boolean {
  if (why === null) return false;
  return why.startsWith('store-') || why === 'timeout' || why === 'unreachable' || why === 'empty' || why === 'failed' || why === 'http-429' || /^http-5\d\d$/.test(why);
}

/** A store given less than this of a try's time is not asked: it could only fail, and as its own fault. */
const STORE_MIN_MS = 2_000;

/** The copy's name for this post: 32 hex characters. */
export function postVideoFile(itemId: string): string {
  return createHash('sha256').update(itemId).digest('hex').slice(0, 32);
}

export interface ShownVideoRow {
  readonly item_id: string;
  readonly surface: number;
  readonly link: string;
  readonly duration_ms: number | string | null;
  readonly tried_link: string | null;
  readonly tried_at: Date | string | null;
  readonly why: string | null;
  /** Tries in a row with `tried_link`; absent or null before the first. */
  readonly tries?: number | string | null;
}

export interface DueVideo {
  readonly itemId: string;
  readonly link: string;
  readonly file: string;
  readonly surface: number;
  readonly expiresAtMs: number | null;
}

export interface VideoPlan {
  /** Videos to fetch, in order, before any cap. */
  readonly due: readonly DueVideo[];
  /** Videos not worth a fetch, with why: recorded once against the link, never fetched. */
  readonly skipped: readonly { readonly itemId: string; readonly link: string; readonly why: SkipReason }[];
  /** Posts with no copy whose link was already taken up, or whose retry is not due: left alone. */
  readonly waiting: number;
}

export type VideoPlanPolicy = Pick<PostVideoPolicy, 'maxDurationMs' | 'retryAfterMs' | 'retrySoonAfterMs' | 'sameLinkTries' | 'expiryMarginMs'>;

/**
 * Which videos to copy now. Pure: the rows, the clock, the policy and the source's own reading of
 * when a link dies in; the plan out. A link that does not say when it dies is tried.
 */
export function planVideos(rows: readonly ShownVideoRow[], nowMs: number, policy: VideoPlanPolicy, expiresAtMs: (link: string) => number | null): VideoPlan {
  const later = (e: number | null) => e ?? Number.POSITIVE_INFINITY;
  const due: DueVideo[] = [];
  const skipped: { itemId: string; link: string; why: SkipReason }[] = [];
  const seen = new Set<string>();
  let waiting = 0;
  for (const r of rows) {
    if (seen.has(r.item_id) || typeof r.link !== 'string' || !r.link.startsWith('https://')) continue;
    const durationMs = r.duration_ms === null ? Number.NaN : Number(r.duration_ms);
    /* No length is no copy: the app would treat the file as a silent looping clip. And a length of
       nothing is a post of pictures (all 10 shown with length 0 on 2026-12-06 were), whose "file",
       if the source sends one, is its sound. */
    if (!Number.isFinite(durationMs) || durationMs <= 0) continue;
    seen.add(r.item_id);
    if (r.tried_link !== null) {
      const triedAt = r.tried_at === null ? null : new Date(r.tried_at).getTime();
      const since = triedAt === null ? Number.POSITIVE_INFINITY : nowMs - triedAt;
      const soon = passing(r.why);
      if (r.tried_link === r.link) {
        /* The same link again only after a passing failure, a few times; never after anything the link or the file itself said. */
        const tries = Number(r.tries ?? 1);
        if (!soon || !(tries < policy.sameLinkTries) || since < policy.retrySoonAfterMs) {
          waiting += 1;
          continue;
        }
      } else {
        const fetched = !(SKIP_REASONS as readonly string[]).includes(r.why ?? '');
        if (fetched && since < (soon ? policy.retrySoonAfterMs : policy.retryAfterMs)) {
          waiting += 1;
          continue;
        }
      }
    }
    if (durationMs > policy.maxDurationMs) {
      skipped.push({ itemId: r.item_id, link: r.link, why: 'too-long' });
      continue;
    }
    const expires = expiresAtMs(r.link);
    if (expires !== null && expires <= nowMs + policy.expiryMarginMs) {
      skipped.push({ itemId: r.item_id, link: r.link, why: 'expired' });
      continue;
    }
    due.push({ itemId: r.item_id, link: r.link, file: postVideoFile(r.item_id), surface: r.surface, expiresAtMs: expires });
  }
  due.sort((a, b) => a.surface - b.surface || later(a.expiresAtMs) - later(b.expiresAtMs) || a.itemId.localeCompare(b.itemId));
  return { due, skipped, waiting };
}

/** What one try came to: the copy's public address and size, or why there is none. */
export type CopyOutcome = { readonly ok: true; readonly playUrl: string; readonly bytes: number } | { readonly ok: false; readonly why: string };

/** One try: fetch the link and store the file under the name, all within `timeoutMs`. Never throws. */
export type CopyVideo = (file: string, link: string, timeoutMs: number) => Promise<CopyOutcome>;

/**
 * One try against the real store: the fetch takes what it needs of the try's time and the store
 * gets the rest, so the two together never outlast it. The store's own refusal is a reason that
 * begins `store-`, which the pass reads as "stop asking the store this pass".
 */
export function videoCopier(store: Pick<PostVideoStore, 'download' | 'put'>, maxBytes: number, clockMs: () => number): CopyVideo {
  return async (file, link, timeoutMs) => {
    const started = clockMs();
    const got = await store.download(link, { maxBytes, timeoutMs });
    if (!got.ok) return got;
    const left = timeoutMs - (clockMs() - started);
    if (left < STORE_MIN_MS) return { ok: false, why: 'timeout' };
    try {
      return { ok: true, playUrl: await store.put(file, got.bytes, left), bytes: got.bytes.byteLength };
    } catch (e) {
      const status = (e as { status?: unknown } | null)?.status;
      return { ok: false, why: typeof status === 'number' ? `store-${status}` : 'store-failed' };
    }
  };
}

export interface PostVideoDeps {
  readonly db: Db;
  readonly policy: PostVideoPolicy;
  readonly nowMs: number;
  readonly elapsedMs: () => number;
  /** The sources whose posts carry a signed file link; a post of any other is never looked at. */
  readonly sources: readonly string[];
  /** When one of those sources' links stops loading, read from the link; null when it does not say. */
  readonly expiresAtMs: (link: string) => number | null;
  /** One try (`videoCopier`), or null when there is no store to copy into: then nothing is fetched. */
  readonly copy: CopyVideo | null;
  readonly log: (msg: string, fields: Record<string, unknown>) => void;
}

export interface PostVideoResult {
  /** Files fetched, or begun. */
  readonly tried: number;
  readonly copied: number;
  /** Bytes of the copies written this pass. */
  readonly bytes: number;
  /** Tries that made no copy, by reason. */
  readonly failed: Readonly<Record<string, number>>;
  /** Videos recorded and not fetched, by reason. */
  readonly skipped: Readonly<Record<string, number>>;
  /** Posts left alone: their link was already taken up, or their retry is not due. */
  readonly waiting: number;
  /** Still due after this pass: the per-pass or per-day cap, or the time. */
  readonly left: number;
  /** Copies written this UTC day, this pass's included. */
  readonly today: number;
}

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * One pass. Never throws. Null when the pass did not run — switched off, no store, no table yet —
 * having said which in one line, so the job prints no count of nothing. A read or a write that
 * fails ends the pass with a line saying so, and whatever was copied before it stays copied and
 * recorded.
 */
export async function postVideoPass(deps: PostVideoDeps): Promise<PostVideoResult | null> {
  const { policy, copy } = deps;
  if (!policy.on) {
    deps.log('post videos not copied: switched off', {});
    return null;
  }
  if (copy === null) {
    deps.log('post videos not copied: R2 is not configured, and a video has no other home', {});
    return null;
  }
  if (deps.sources.length === 0) {
    deps.log('post videos not copied: no source named', {});
    return null;
  }
  const count = (into: Record<string, number>, why: string) => void (into[why] = (into[why] ?? 0) + 1);
  const result = { tried: 0, copied: 0, bytes: 0, failed: {} as Record<string, number>, skipped: {} as Record<string, number>, waiting: 0, left: 0, today: 0 };
  try {
    const [ready] = await deps.db.query<{ ok: boolean }>(POST_VIDEOS_MIGRATED_SQL, []);
    if (ready?.ok !== true) {
      deps.log('post videos wait for migration 0214', {});
      return null;
    }
    const [rows, [counted]] = await Promise.all([deps.db.query<ShownVideoRow>(SHOWN_VIDEOS_SQL, [deps.sources]), deps.db.query<{ n: number }>(COPIED_TODAY_SQL, [])]);
    const plan = planVideos(rows, deps.nowMs, policy, deps.expiresAtMs);
    const before = counted?.n ?? 0;
    result.waiting = plan.waiting;
    result.left = plan.due.length;
    result.today = before;
    if (plan.skipped.length > 0) {
      await deps.db.query(RECORD_SKIPPED_SQL, [plan.skipped.map((s) => s.itemId), plan.skipped.map((s) => s.link), plan.skipped.map((s) => s.why)]);
      for (const s of plan.skipped) count(result.skipped, s.why);
    }
    const take = plan.due.slice(0, Math.max(0, Math.min(policy.perPass, policy.perDay - before)));
    const atOnce = Math.max(1, Math.trunc(policy.concurrency));
    /* After the first round, a file is started only while a whole try still fits in the pass. */
    const lastStartMs = policy.budgetMs - policy.tryTimeoutMs;
    let next = 0;
    let storeRefused = false;
    let recordFailed: unknown = null;
    const worker = async (): Promise<void> => {
      for (;;) {
        if (next >= take.length || storeRefused || recordFailed !== null) return;
        if (next >= atOnce && deps.elapsedMs() > lastStartMs) return;
        const video = take[next++];
        if (video === undefined) return;
        result.tried += 1;
        let outcome: CopyOutcome;
        try {
          outcome = await copy(video.file, video.link, policy.tryTimeoutMs);
        } catch (e) {
          outcome = { ok: false, why: 'failed' };
          deps.log('post video try threw', { item: video.itemId, err: errText(e) });
        }
        if (outcome.ok) {
          result.copied += 1;
          result.bytes += outcome.bytes;
        } else {
          count(result.failed, outcome.why);
          /* Our own store refusing is not about this video: the files still queued keep their one try for a pass that can store them. */
          if (outcome.why.startsWith('store-')) storeRefused = true;
          deps.log('post video not copied', { item: video.itemId, why: outcome.why });
        }
        result.left -= 1;
        /* Caught here, not thrown past the other file in flight: that one must finish and be recorded
           before the job closes the database under it. A copy stored and not recorded is fetched again. */
        try {
          await deps.db.query(RECORD_VIDEO_SQL, [video.itemId, outcome.ok ? outcome.playUrl : null, outcome.ok ? outcome.bytes : null, video.link, outcome.ok ? null : outcome.why]);
        } catch (e) {
          recordFailed = e;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(atOnce, take.length) }, () => worker()));
    if (recordFailed !== null) throw recordFailed;
  } catch (e) {
    /* A table that is not there (the check above raced a migration, or a database from before one of
       the tables read): the same as not migrated, said the same way. */
    if ((e as { code?: unknown } | null)?.code === '42P01') {
      deps.log('post videos wait for migration 0214', { err: errText(e) });
      return null;
    }
    deps.log('post video pass failed', { err: errText(e) });
  }
  result.today += result.copied;
  return result;
}
