/**
 * THE WEBSITE'S DESKTOP HOME COLUMNS THAT ARE NOT For You's OWN ORDER (the owner, 2026-12-09):
 *
 *   GET /rising/fyp/arrivals[?before=<cursor>]  No coin: For You's members with no coin on their card,
 *                                               NEWEST TO JOIN FIRST — "whichever post enters the feed
 *                                               appears at the top".
 *   GET /rising/fyp/matches[?before=<cursor>]   Just matched: every post a coin was matched to, by the
 *                                               MOMENT IT WAS MATCHED, newest first — "as soon as we
 *                                               receive a notification about it or as soon as a coin is
 *                                               matched".
 *
 * Kept apart from feed-page.ts because For You's frame and scroll are ordered by when a post went up on
 * its source (the owner, 2026-10-17), and that order is right for the phone's one list. A desktop shows
 * these two columns beside each other, and there the question is what just happened: measured on
 * 2026-12-09, posts join For You a median of 5 hours after they were posted, so in posted order the post
 * that had joined 4 minutes earlier sat 73rd. Nothing on the phone reads either route.
 *
 * ★ THE MATCH MOMENT, per post: the earliest of
 *     - the first "coin launched" notification about the post (public.coin_alert_recent, 0219), and
 *     - for a card naming a coin, the later of that coin's first moment in public.coin_notified (0145:
 *       its first alert, first card or first moment on the Tape — what the token chart and the calls
 *       board measure from) and when the post joined For You. A new coin's first moment IS this card;
 *       an old coin (GTA memes, first called 13 October) is matched to a new post only once that post
 *       is on For You — without the later of the two, three posts matched that afternoon sat under
 *       every match since October.
 *   (When a post's coin was picked is internal.post_coin_pick's, which the read role is not granted,
 *   and reading its week is 1.2 s: the join stands in, measured within 3 minutes of the pick on
 *   2026-12-09 for the two posts that had both.)
 *   A post we pushed is listed even when its card no longer names that coin: the notification is the
 *   match the person was told about (0172's rule for the calls board). It carries the pushed coin's
 *   address, and its card when it is a For You member; a post that never joined For You comes without
 *   a card and the website reads its sheet. When the card names a coin, the card's coin is the one listed.
 *   A scam coin is never listed (scam-coins.ts), and a card the owner withdrew is never listed.
 *
 * Both lists reach back `rising.scrollKeepMs` (seven days, For You's scroll) and come twenty at a time.
 * The cursor is feed-page.ts's (`<ms>~<id>`), and every time is cut to the millisecond on both sides of
 * the comparison: a frame writes many members at one instant, and a microsecond left on would drop the
 * rest of that instant from the next page.
 *
 * What breaks if changed carelessly: the arrivals' coin filter must be the card's own kinds (`one`,
 * `matched`), or a post would sit in both columns at once; and the matches must keep starting from the
 * small sources (the week's matched cards, 0219's view), never people.alert or internal.post_coin_pick
 * read whole: 1.2 s and 5.5 s cold, measured, on a route every open desktop asks every 20 seconds.
 */

import { DEFAULT_POLICY } from '@insidor/contracts';

import { FEED_PAGE_SIZE, cursorText, withCurrentMarket, type Cursor } from './feed-page.ts';
import type { Row } from './queries.ts';
import { notScam } from './scam-coins.ts';

/** The card as the scroll sends it, with the author's picture. `f` is public.feed_post, `a` public.author. */
const CARD = `(f.payload - 'sheet') || jsonb_build_object('authorPictureUrl', to_jsonb(a) ->> 'picture_url', 'authorPictureFile', to_jsonb(a) ->> 'picture_copy')`;
const JOINED_AT = `date_trunc('milliseconds', f.first_shown_at)`;

/**
 * No coin: $1 the cursor's time, $2 its id, $3 the page size, $4 the oldest join kept. The index range
 * (feed_post_scroll_idx) bounds the read to the week; the cut-to-the-millisecond key orders it.
 */
export const ARRIVALS_SQL = `
with page as (
  select f.item_id, ${JOINED_AT} as joined_at
    from public.feed_post f
   where f.feed_id = 'fyp'
     and f.withdrawn_at is null
     and f.payload is not null
     and not f.crowded
     and coalesce(f.payload #>> '{coins,kind}', '') not in ('one', 'matched')
     and f.first_shown_at >= $4::timestamptz
     and f.first_shown_at < $1::timestamptz + interval '1 millisecond'
     and (${JOINED_AT}, f.item_id) < ($1::timestamptz, $2::text)
   order by joined_at desc, f.item_id desc
   limit $3
)
select ${CARD} as payload, p.item_id, p.joined_at as cursor_at, f.payload_at
  from page p
  join public.feed_post f on f.feed_id = 'fyp' and f.item_id = p.item_id
  left join public.item i on i.item_id = p.item_id
  left join public.author a on a.author_key = i.author_key
 order by p.joined_at desc, p.item_id desc`;

/** Just matched: the same four parameters. */
export const MATCHES_SQL = `
with card as (
  select f.item_id, f.payload #>> '{coins,coin,address}' as address, f.first_shown_at
    from public.feed_post f
   where f.feed_id = 'fyp'
     and f.withdrawn_at is null
     and f.payload is not null
     and f.first_shown_at >= $4::timestamptz
     and f.payload #>> '{coins,kind}' in ('one', 'matched')
     and coalesce(f.payload #>> '{coins,coin,address}', '') <> ''
), alerted as (
  select r.item_id, r.address, r.alerted_at
    from public.coin_alert_recent r
   where not exists (select 1 from public.feed_post w where w.feed_id = 'fyp' and w.item_id = r.item_id and w.withdrawn_at is not null)
), moments as (
  select c.item_id, c.address,
         least(greatest((select min(n.notified_at) from public.coin_notified n where n.address = c.address), c.first_shown_at),
               (select min(r.alerted_at) from alerted r where r.item_id = c.item_id)) as at
    from card c
  union all
  (select distinct on (r.item_id) r.item_id, r.address, r.alerted_at
     from alerted r
    where not exists (select 1 from card c where c.item_id = r.item_id)
    order by r.item_id, r.alerted_at)
), listed as (
  select m.item_id, m.address, date_trunc('milliseconds', m.at) as at
    from moments m
   where ${notScam('m.address')}
)
select l.item_id, l.address, l.at as cursor_at,
       case when f.item_id is null then null else ${CARD} end as payload, f.payload_at
  from listed l
  left join public.feed_post f on f.feed_id = 'fyp' and f.item_id = l.item_id and f.withdrawn_at is null and f.payload is not null
  left join public.item i on i.item_id = l.item_id
  left join public.author a on a.author_key = i.author_key
 where (l.at, l.item_id) < ($1::timestamptz, $2::text)
 order by l.at desc, l.item_id desc
 limit $3`;

/** The oldest join or match either list reaches back to at `nowMs`. */
export const keptFrom = (nowMs: number, keepMs: number = DEFAULT_POLICY.rising.scrollKeepMs): string => new Date(nowMs - keepMs).toISOString();

/** The four parameters of either query for a page starting under `from`. */
export const pageParams = (from: Cursor, nowMs: number, size: number = FEED_PAGE_SIZE): readonly unknown[] => [new Date(from.atMs).toISOString(), from.id, size, keptFrom(nowMs)];

const msOf = (v: unknown): number | null => {
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'string') {
    const n = Date.parse(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
};

function nextOf(rows: readonly Row[], size: number): string | null {
  const last = rows[rows.length - 1];
  const at = last === undefined ? null : msOf(last['cursor_at']);
  const id = last?.['item_id'];
  return rows.length >= size && at !== null && typeof id === 'string' ? cursorText({ atMs: at, id }) : null;
}

/** No coin's reply: the cards in order, when each joined For You (ms, by post id), and the next page's cursor. */
export function arrivalsPage(rows: readonly Row[], nowMs: number, size: number = FEED_PAGE_SIZE): { readonly posts: readonly unknown[]; readonly joinedAt: Readonly<Record<string, number>>; readonly next: string | null } {
  const posts: unknown[] = [];
  const joinedAt: Record<string, number> = {};
  for (const r of rows) {
    const id = r['item_id'];
    const at = msOf(r['cursor_at']);
    if (typeof id !== 'string' || at === null || r['payload'] === null || r['payload'] === undefined) continue;
    posts.push(withCurrentMarket(r['payload'], msOf(r['payload_at']), nowMs));
    joinedAt[id] = at;
  }
  return { posts, joinedAt, next: nextOf(rows, size) };
}

export interface Match {
  readonly id: string;
  /** The matched coin's address: the card's coin, else the coin the notification was about. */
  readonly address: string;
  /** The match moment, ms. */
  readonly at: number;
}

/** Just matched's reply: the matches in order, the cards of those that are For You members, and the next page's cursor. */
export function matchesPage(rows: readonly Row[], nowMs: number, size: number = FEED_PAGE_SIZE): { readonly matches: readonly Match[]; readonly posts: readonly unknown[]; readonly next: string | null } {
  const matches: Match[] = [];
  const posts: unknown[] = [];
  for (const r of rows) {
    const id = r['item_id'];
    const address = r['address'];
    const at = msOf(r['cursor_at']);
    if (typeof id !== 'string' || typeof address !== 'string' || address === '' || at === null) continue;
    matches.push({ id, address, at });
    if (r['payload'] !== null && r['payload'] !== undefined) posts.push(withCurrentMarket(r['payload'], msOf(r['payload_at']), nowMs));
  }
  return { matches, posts, next: nextOf(rows, size) };
}

/** How long a first page is kept for every desktop that asks: under the website's 20-second refresh. */
export const FIRST_PAGE_KEEP_MS = 15_000;

export type DesktopColumn = 'arrivals' | 'matches';
type Query = (sql: string, params?: readonly unknown[]) => Promise<readonly Row[]>;

/**
 * One column's page as the route sends it; null for a cursor we cannot read (a 400). `finish` lays the
 * routes' card additions (English, pictures, videos) over the cards. The first page is kept
 * FIRST_PAGE_KEEP_MS for every desktop that asks, so open desktops cost the database one read per
 * column per 15 seconds, however many there are.
 */
export function createDesktopColumns(now: () => number = Date.now) {
  const kept = new Map<DesktopColumn, { readonly at: number; readonly body: unknown }>();
  return async function column(query: Query, which: DesktopColumn, before: string | null, parse: (raw: string | null) => Cursor | null, finish: (cards: readonly unknown[]) => Promise<readonly unknown[]>): Promise<unknown | null> {
    const first = before === null || before === '';
    const nowMs = now();
    const hit = first ? kept.get(which) : undefined;
    if (hit !== undefined && nowMs - hit.at < FIRST_PAGE_KEEP_MS) return hit.body;
    const from = parse(before);
    if (from === null) return null;
    const rows = await query(which === 'arrivals' ? ARRIVALS_SQL : MATCHES_SQL, pageParams(from, nowMs));
    const page = which === 'arrivals' ? arrivalsPage(rows, nowMs) : matchesPage(rows, nowMs);
    const body = { ...page, posts: await finish(page.posts) };
    if (first) kept.set(which, { at: nowMs, body });
    return body;
  };
}
