/**
 * GET /coin/:assetKey/about — what the token page's Info tab and its link buttons show beyond
 * the market: the coin's own links, the day's volume, liquidity and market cap, how many wallets
 * hold it, who created it and when, and the feed posts it is weighed against, with the evidence.
 *
 * WHERE EACH FACT COMES FROM, every one true whether or not Insidor exists:
 *   links          the market source's (its `info` block) first; then, for any kind it lacks,
 *                  the coin's launch metadata (public.coin_link, 0059). One per kind, never the
 *                  same link twice, only https. Each carries the real domain or handle as `label`,
 *                  which the page shows on a long press.
 *   volume, liquidity, market cap   the market source's deepest pool.
 *   holders        the market data source's token info; null with a reason when it does not say.
 *   creator, launchedAt   public.asset, as chainwatch recorded them.
 *   posts          feed posts that name this coin: a post whose own coin it is (its card's
 *                  `matched` link, with the card's evidence) and unsure posts whose "See N coins"
 *                  list holds it (public.same_name_coin, 0058), each with its narrative when it is
 *                  on one, and its views as its card last read them (the token page's viral
 *                  post is the most-viewed). Facts only: links this post, same picture,
 *                  launched this long after. A post whose PvP this coin is in (its card's
 *                  `racingCoins`) is listed too, carrying that race, for the page's "PvP" line.
 *   alerts         every push we sent about the coin that reached a phone (0228), with its post; each such post
 *                  is in `posts` too, marked `alerted`. When we told people is a fact about the world once told.
 *   storyId        the narrative on the board whose coin this is (its settled coin first, else its
 *                  top coin, which the page then calls not checked), for the token page's narrative
 *                  card; null when no narrative on the board names it. Read from public.story_view,
 *                  the pages the board serves, so the card never opens a narrative that is gone.
 *
 * ★ ONLY FOR A COIN WE HOLD OR A SEARCH JUST RETURNED, as GET /coin/:id/market (market.ts), so
 * this route cannot be used to make us fetch an arbitrary address.
 * ★ AN OUTAGE IS NOT A NUMBER. A source that failed leaves its fields null with `why`, and the
 * page shows a dash with that reason; the links simply come from whichever source answered.
 *
 * What breaks if changed carelessly: the link filter. The app's censor throws on certain vendor
 * names inside ANY value (mobile/src/shared/api/wire/fields.ts), so one creator link naming one
 * would fail the whole reply; such a link is dropped here, never sent.
 */

import { notAdult } from './adult-posts.ts';
import type { CoinProfile, ProfileLink } from '@insidor/market-dexscreener';

import type { Logger } from './log.ts';
import { ASSET_SQL } from './market.ts';
import { DEFAULT_POLICY } from '@insidor/contracts';
import { comebackPostFits, isShillText } from '@insidor/core';
import type { Db, Row } from './queries.ts';
import { copyJoin, copyRead, mediaWithCopy, readWithCopy } from './post-video.ts';
import { sheetMedia } from './sheet-media.ts';
import { SUBJECT_POSTS_SQL, subjectAccountOf, subjectPostRow } from './subject-source.ts';

/** Feed posts listed per coin. A coin named by more posts than this is rare; past it, the newest are not promised. */
export const POSTS_SHOWN = 10;

/** The coin's row: who made it, when, and its launch links. Searched coins may have none. */
export const ABOUT_SQL = `
select a.creator, a.minted_at, l.social_link, l.website, l.chat_link
  from public.asset a
  left join public.coin_link l on l.asset_key = a.asset_key
 where a.asset_key = $1`;

/**
 * Feed posts naming this coin, one row per post: its own coin (`own`), or on its same-name list.
 * `$1` the address. A post on both feeds appears once.
 */
export const POSTS_SQL = `
with named as (
  select distinct on (r.item_id) r.item_id, r.payload, true as own,
         (r.payload #>> '{coins,evidence,linksPost}')::boolean as links_post,
         (r.payload #>> '{coins,evidence,samePicture}')::boolean as same_picture,
         (r.payload #>> '{coins,evidence,launchedAfterMs}')::bigint as launched_after_ms
    from public.rising_row r
   where r.payload #>> '{coins,kind}' = 'matched' and r.payload #>> '{coins,coin,address}' = $1
  union all
  select distinct on (r.item_id) r.item_id, r.payload, false,
         c.links_post, c.same_picture, c.launched_after_ms
    from public.same_name_coin c
    join public.rising_row r on r.item_id = c.subject_id
   where c.subject_kind = 'post' and c.address = $1
  union all
  select distinct on (r.item_id) r.item_id, r.payload, false, null::boolean, null::boolean, null::bigint
    from public.rising_row r
   where r.payload #> '{coins,evidence,racingCoins}' @> jsonb_build_array(jsonb_build_object('address', $1::text))
)
select distinct on (n.item_id) n.item_id, n.payload, n.own, n.links_post, n.same_picture, n.launched_after_ms,
       s.payload ->> 'title' as story_title,
       (extract(epoch from i.first_seen_at) * 1000)::float8 as found_ms,
       to_jsonb(a) ->> 'picture_url' as picture_url, to_jsonb(a) ->> 'picture_copy' as picture_copy
  from named n
  left join public.item i on i.item_id = n.item_id
  left join public.author a on a.author_key = i.author_key
  left join public.story_view s on s.story_id = n.payload ->> 'storyId'
 where ${notAdult('n.item_id')}
 order by n.item_id, n.own desc
 limit ${POSTS_SHOWN}`;

/**
 * ★ THE POST THE COIN ITSELF LINKS (the owner, 2026-11-04: $Donkey's launch linked @WatcherGuru's "Over
 * $900,000,000,000 added to the US stock market…", and the page showed an unrelated Shrek post instead):
 * the X status its launch links (public.coin_link, the creator's own claim), when we hold the post. Read
 * whether or not the post ever made a feed — that one was held as politics — so the coin's own post is
 * never missing from its page. `$1` the asset key.
 * ★ A LINKED QUOTE OR REPOST SHOWS THE POST IT CARRIES (the owner, 2026-11-05: $AI's launch linked
 * @lana_goat's "democrats wanna pause AI", a quote of @RepYassAnsari's post the coin is about — "show
 * the post it is quoting not the promotion post"): when we hold the quoted or reposted post, that is
 * the card; otherwise the linked post itself, as before.
 * ★ WITH NO LINKED POST, THE MAKER'S ADDRESS POST (the owner, 2026-12-09: $TWO's launch linked only
 * @imadvay's profile, and his "This Is The Coin Address Which i am claiming fees from" post, which we
 * pushed, was missing from the page): the post the maker push sent for this coin (public.maker_coin_post,
 * 0218). Second to the launch's own link, never over it.
 */
export const LINKED_POST_SQL = `
with l as (
  select sid, 0 as pref from (
    select substring(coalesce(social_link, '') || ' ' || coalesce(website, '') from '/status(?:es)?/([0-9]{15,20})') as sid
      from public.coin_link where asset_key = $1) c
  union all
  select substring(m.item_id from 3), 1 from public.maker_coin_post m where m.asset_key = $1 and m.item_id like 'x:%'
)
select i.item_id, i.body, i.media, i.posted_at, i.first_seen_at,
       /* The newer of the stored post's count and the readings loop's (0208), never an older one. */
       case when pv.read_at is not null and extract(epoch from pv.read_at) * 1000 > coalesce((i.counters #>> '{reach,observedAt}')::float8, 0)
            then pv.views else (i.counters #>> '{reach,value}')::float8 end as reach,
       case when pv.read_at is not null and extract(epoch from pv.read_at) * 1000 > coalesce((i.counters #>> '{reach,observedAt}')::float8, 0)
            then (extract(epoch from pv.read_at) * 1000)::float8 else (i.counters #>> '{reach,observedAt}')::float8 end as reach_at,
       a.handle,
       to_jsonb(a) ->> 'picture_url' as picture_url, to_jsonb(a) ->> 'picture_copy' as picture_copy
  from l
  join public.item q on q.item_id = 'x:' || l.sid
  join public.item i on i.item_id = coalesce((select o.item_id from public.item o where o.item_id = coalesce(q.reproduction_of, q.rebroadcast_of)), q.item_id)
  left join public.author a on a.author_key = i.author_key
  left join public.post_views pv on pv.item_id = i.item_id
 where l.sid is not null and ${notAdult('i.item_id')} and ${notAdult('q.item_id')}
 order by l.pref
 limit 1`;

/** A linked post's words on its card: the post's own, without trailing short links, at most this long. */
const LINKED_EXCERPT_CHARS = 140;

/** The coin's linked post (LINKED_POST_SQL) in the shape of the page's posts, marked as linked; null when none is held. */
export function linkedPostOf(r: Row | undefined): Record<string, unknown> | null {
  const id = text(r?.['item_id']);
  if (r === undefined || id === null) return null;
  const at = (v: unknown): number | null => (v instanceof Date ? v.getTime() : typeof v === 'string' ? Date.parse(v) : null);
  const posted = at(r['posted_at']);
  const found = at(r['first_seen_at']);
  const media = Array.isArray(r['media']) ? (r['media'] as Record<string, unknown>[]) : [];
  const handle = text(r['handle']);
  const body = (text(r['body']) ?? '').replace(/(\s*https?:\/\/t\.co\/\S+)+\s*$/u, '').trim();
  const reach = typeof r['reach'] === 'number' && Number.isFinite(r['reach']) && r['reach'] >= 0 ? r['reach'] : null;
  const sid = id.slice('x:'.length);
  return {
    postId: id,
    own: true,
    sourceLabel: 'X',
    authorLabel: handle === null ? '' : `@${handle}`,
    ...faceOf(r),
    permalink: handle === null ? `https://x.com/i/status/${sid}` : `https://x.com/${handle}/status/${sid}`,
    excerpt: body.length > LINKED_EXCERPT_CHARS ? `${body.slice(0, LINKED_EXCERPT_CHARS - 1).trimEnd()}…` : body,
    thumbUrl: text(media[0]?.['uri']),
    postedAt: posted !== null && Number.isFinite(posted) ? { at: posted } : { at: null, why: 'not_reported' },
    foundAt: found !== null && Number.isFinite(found) ? { at: found } : null,
    views: reach === null ? { v: null, why: 'not_reported' } : { v: reach },
    viewsReadAt: reach === null ? null : readAtOf(r['reach_at']),
    story: null,
    evidence: { linksPost: true, samePicture: null, launchedAfterMs: null },
  };
}

/** The page's posts with the coin's linked post first: a feed card of it keeps its card and is marked linked. */
export function withLinkedPost(posts: readonly Record<string, unknown>[], linked: Record<string, unknown> | null): readonly Record<string, unknown>[] {
  if (linked === null) return posts;
  const card = posts.find((p) => p['postId'] === linked['postId']);
  const subjectPost = (linked['evidence'] as { subjectPost?: unknown } | undefined)?.subjectPost === true ? { subjectPost: true } : {};
  const first = card === undefined ? linked : { ...card, evidence: { ...(card['evidence'] as Record<string, unknown>), linksPost: true, ...subjectPost } };
  return [first, ...posts.filter((p) => p['postId'] !== linked['postId'])];
}

/**
 * The board narrative this coin belongs to: one whose settled coin it is, else one whose top coin it
 * is. Eighty-odd pages, read whole; `$1` the address.
 */
export const COIN_STORY_SQL = `
select story_id
  from public.story_view
 where (payload #>> '{coins,kind}' = 'one' and payload #>> '{coins,coin,address}' = $1)
    or payload #>> '{topCoin,address}' = $1
 order by (payload #>> '{coins,kind}' = 'one' and payload #>> '{coins,coin,address}' = $1) desc, story_id
 limit 1`;

/**
 * ★ THE NARRATIVE ITS POSTS ARE IN (the owner, 2026-10-27: "if a narrative has formed show the narrative
 * below the chart"): when no narrative names this coin as its own, the board narrative that holds any of
 * the coin's posts, the most viewed. `$1` the posts' ids. None: the page shows the post.
 */
export const POSTS_STORY_SQL = `
select story_id
  from public.story_view
 where payload -> 'postIds' ?| $1::text[]
 order by (payload #>> '{viewsTotal,v}')::float8 desc nulls last, story_id
 limit 1`;

/** The kinds of link the page has a button for, in the page's order. */
export const LINK_KINDS = ['x', 'telegram', 'website', 'tiktok'] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

export interface AboutLink {
  readonly kind: LinkKind;
  readonly url: string;
  /** The real domain or handle, shown on a long press: "@coin", "t.me/coin", "coin.example". */
  readonly label: string;
  /** The account's picture for an X or TikTok link to an account we hold (LINK_FACES_SQL); absent otherwise. */
  readonly authorPictureUrl?: string | null;
  readonly authorPictureFile?: string | null;
}

/**
 * ★ A LINKED ACCOUNT'S PICTURE (the owner, 2026-12-12: "I don't see the X profile picture when hovering over the X
 * logo"). A coin's X or TikTok link names an account by handle; when public.author holds that account, its picture
 * goes with the link, so the coin page's hover shows the face beside the @handle (every handle shows its face).
 * Served by author_handle_lower_idx (0227): without it this read is a whole-table scan, 5.5 s. `$1` lower-cased
 * handles, `$2` the matching author-key prefixes ('x:', 'tiktok:'), position for position.
 */
export const LINK_FACES_SQL = `
select distinct on (lower(a.handle)) lower(a.handle) as handle, split_part(a.author_key, ':', 1) as platform,
       to_jsonb(a) ->> 'picture_url' as picture_url, to_jsonb(a) ->> 'picture_copy' as picture_copy
  from unnest($1::text[], $2::text[]) as w(handle, prefix)
  join public.author a on lower(a.handle) = w.handle and a.author_key like w.prefix || '%'
 order by lower(a.handle), (to_jsonb(a) ->> 'picture_copy') is null, (to_jsonb(a) ->> 'picture_url') is null`;

/** A handle a link may name: the platforms' own shape, so a path like "i" or "home" is never looked up. */
const HANDLE = /^@([A-Za-z0-9_.]{2,30})$/;

/** The links with their accounts' pictures where we hold them. Never fatal: a failed read leaves the links as they were. */
export async function withLinkFaces(links: readonly AboutLink[], db: Db): Promise<readonly AboutLink[]> {
  const asked = links.flatMap((l) => {
    const m = (l.kind === 'x' || l.kind === 'tiktok') ? HANDLE.exec(l.label) : null;
    return m === null ? [] : [{ handle: m[1]!.toLowerCase(), prefix: `${l.kind}:` }];
  });
  if (asked.length === 0) return links;
  const rows = await db.query(LINK_FACES_SQL, [asked.map((a) => a.handle), asked.map((a) => a.prefix)]).catch(() => []);
  return links.map((l) => {
    const m = (l.kind === 'x' || l.kind === 'tiktok') ? HANDLE.exec(l.label) : null;
    const r = m === null ? undefined : rows.find((x) => x['handle'] === m[1]!.toLowerCase() && x['platform'] === l.kind);
    return r === undefined ? l : { ...l, ...faceOf(r) };
  });
}

/**
 * Words the app's censor refuses inside any value (mobile wire/fields.ts FORBIDDEN_SUBSTRINGS).
 * Kept in step by hand: the read service cannot import the app, and a link carrying one would
 * fail the whole reply on the phone.
 */
const REFUSED_IN_VALUES = ['propensity', 'policyhash', 'memescore', 'anthropic', 'apify', 'twitterapi', 'dexscreener', 'helius', 'rugcheck', 'supabase', 'pumpportal'];

/** What kind of link a URL is, by its host. Null for anything that is not https. */
export function linkKind(url: string): LinkKind | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:') return null;
  const host = u.hostname.toLowerCase().replace(/^www\./, '').replace(/^mobile\./, '');
  if (host === 'x.com' || host === 'twitter.com') return 'x';
  if (host === 't.me' || host === 'telegram.me' || host === 'telegram.org') return 'telegram';
  if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) return 'tiktok';
  return 'website';
}

/** The same link spelled two ways compares equal: case, `www.`, twitter.com for x.com, a trailing slash. */
function sameKey(url: string): string {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase().replace(/^www\./, '').replace(/^twitter\.com$/, 'x.com');
    return `${host}${u.pathname.replace(/\/+$/, '').toLowerCase()}${u.search}`;
  } catch {
    return url;
  }
}

/** The handle or domain a person sees before they open the link. */
export function linkLabel(kind: LinkKind, url: string): string {
  const u = new URL(url);
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const first = u.pathname.split('/').filter((s) => s !== '')[0] ?? '';
  if ((kind === 'x' || kind === 'tiktok') && first !== '' && first !== 'i' && first !== 'intent') return `@${first.replace(/^@/, '')}`;
  if (kind === 'telegram' && first !== '') return `t.me/${first}`;
  return host;
}

/**
 * The market source's links, then the launch links for any kind it lacks; one per kind, in the
 * page's order, never the same link twice, only https, nothing the app's censor would refuse.
 */
export function mergeLinks(market: readonly ProfileLink[], launch: readonly (string | null)[]): readonly AboutLink[] {
  const byKind = new Map<LinkKind, string>();
  const seen = new Set<string>();
  const take = (url: string | null) => {
    if (url === null) return;
    const kind = linkKind(url.trim());
    if (kind === null || byKind.has(kind)) return;
    const clean = new URL(url.trim()).toString();
    const lowered = clean.toLowerCase();
    if (REFUSED_IN_VALUES.some((w) => lowered.includes(w))) return;
    const key = sameKey(clean);
    if (seen.has(key)) return;
    seen.add(key);
    byKind.set(kind, clean);
  };
  for (const l of market) if (l.kind !== 'discord') take(l.url);
  /* Every market link is in before the first launch link: a launch link only fills a gap. */
  for (const l of launch) take(l);
  return LINK_KINDS.flatMap((kind) => {
    const url = byKind.get(kind);
    return url === undefined ? [] : [{ kind, url, label: linkLabel(kind, url) }];
  });
}

export interface AboutDeps {
  readonly db: Db;
  readonly log: Logger;
  /** The market source's profile for one coin; null when it does not list it. Throws on an outage. */
  readonly profile: (
    address: string,
  ) => Promise<(CoinProfile & { readonly marketCapBy?: 'market' | null; readonly marketCapAt?: number; readonly unread?: boolean }) | null>;
  /** How many wallets hold it; null when the source does not say. Throws on an outage. */
  readonly holders: ((address: string) => Promise<number | null>) | null;
  readonly recent?: (address: string) => boolean;
}

const measured = (v: number | null | undefined, why: string) => (v === null || v === undefined || !Number.isFinite(v) ? { v: null, why } : { v });
const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const fact = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);
const views = (v: unknown) => {
  const n = typeof v === 'object' && v !== null ? (v as Record<string, unknown>)['v'] : null;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? { v: n } : { v: null, why: 'not_reported' };
};

/** A reading's time, as `{ at }` in milliseconds; null when it is not a time. */
function readAtOf(v: unknown): { readonly at: number } | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? { at: n } : null;
}

/**
 * The poster's picture beside the @handle on the token page's post card (every handle shows its face,
 * the owner 2026-10-21): the same two fields a feed card carries — our stored copy's name and the
 * source's https link — each null when we hold none, so the app falls back to the handle's letter.
 */
function faceOf(r: Row): { readonly authorPictureUrl: string | null; readonly authorPictureFile: string | null } {
  const url = text(r['picture_url']);
  return { authorPictureUrl: url !== null && url.startsWith('https://') ? url : null, authorPictureFile: text(r['picture_copy']) };
}

/** The card's race (`coins.evidence.racingCoins`), passed on as it is when it is a list of two or more. */
function racingCoinsOf(payload: Record<string, unknown>): { readonly racingCoins?: readonly unknown[] } {
  const coins = payload['coins'];
  const evidence = typeof coins === 'object' && coins !== null ? (coins as Record<string, unknown>)['evidence'] : null;
  const list = typeof evidence === 'object' && evidence !== null ? (evidence as Record<string, unknown>)['racingCoins'] : null;
  return Array.isArray(list) && list.length >= 2 ? { racingCoins: list } : {};
}

/** The post's own facts, read from its feed payload: only the fields the card already shows. */
function postOf(r: Row): Record<string, unknown> | null {
  const p = typeof r['payload'] === 'object' && r['payload'] !== null ? (r['payload'] as Record<string, unknown>) : null;
  const id = text(r['item_id']);
  if (p === null || id === null) return null;
  const after = r['launched_after_ms'] === null || r['launched_after_ms'] === undefined ? null : Number(r['launched_after_ms']);
  const storyId = text(p['storyId']);
  const title = text(r['story_title']);
  return {
    postId: id,
    own: r['own'] === true,
    sourceLabel: text(p['sourceLabel']) ?? '',
    authorLabel: text(p['authorLabel']) ?? '',
    ...faceOf(r),
    permalink: text(p['permalink']),
    excerpt: text(p['excerpt']) ?? '',
    thumbUrl: text(p['thumbUrl']),
    postedAt: p['postedAt'] ?? null,
    /* When we first saved the post (public.item): the token chart's "caught it" mark. */
    foundAt: typeof r['found_ms'] === 'number' && Number.isFinite(r['found_ms']) ? { at: r['found_ms'] } : null,
    /* The post's views as its feed card last read them ({ v } or { v: null, why }): the token
       page leads with the most-viewed post, so a missing count must stay missing, not zero. */
    views: views(p['reach']),
    /* When that count was read (the card's `readAt`): a count read in a post's first minutes and never
       again is not shown as its views (the app's viral-post.ts `viewsShown`). */
    viewsReadAt: readAtOf((p['readAt'] as Record<string, unknown> | null | undefined)?.['at']),
    story: storyId !== null && title !== null ? { storyId, title } : null,
    evidence: {
      linksPost: fact(r['links_post']),
      samePicture: fact(r['same_picture']),
      launchedAfterMs: after !== null && Number.isFinite(after) ? after : null,
      /* ★ The post's PvP, as its card carries it (services/project one-coin-cards.ts): the token page
         says when another coin for the same post is ahead of this one. Market facts only. */
      ...racingCoinsOf(p),
    },
  };
}

/**
 * When the app first showed this coin as a post's matched coin, and the market cap the card showed
 * (0145 public.coin_notified; 0143 read the coin pushes, which not every phone gets): the token
 * chart's bubble. Before 0143 the view is missing and the answer is
 * none, never an error: the page draws its chart without it.
 */
export const NOTIFIED_SQL = `select (extract(epoch from notified_at) * 1000)::float8 as at, mc_usd from public.coin_notified where address = $1`;

/**
 * ★ THE POST OUR PUSH SHOWED FOR THIS COIN (0172 coin_call_alert's post; the owner, 2026-12-11: a catch "showing the
 * promotional post not the post that started that narrative"). Since 0224 the push walks back to where the story began
 * and skips the coin's own promotion (services/notify story-root.ts); a profile's catch shows that same post, so what
 * members were told and what a profile shows never differ. Null when we never pushed the coin. Filtered by address,
 * which the view's own index answers (0212).
 */
export const STORY_POST_SQL = `select item_id from public.coin_call_alert where address = $1`;

/** A post's views, the newer of its stored count and the readings loop's (0208), as LINKED_POST_SQL reads them. */
const reachSql = (i: string, pv: string, as: string) => `
       case when ${pv}.read_at is not null and extract(epoch from ${pv}.read_at) * 1000 > coalesce((${i}.counters #>> '{reach,observedAt}')::float8, 0)
            then ${pv}.views else (${i}.counters #>> '{reach,value}')::float8 end as ${as}reach,
       case when ${pv}.read_at is not null and extract(epoch from ${pv}.read_at) * 1000 > coalesce((${i}.counters #>> '{reach,observedAt}')::float8, 0)
            then (extract(epoch from ${pv}.read_at) * 1000)::float8 else (${i}.counters #>> '{reach,observedAt}')::float8 end as ${as}reach_at`;

/**
 * ★ EVERY PUSH WE SENT ABOUT THIS COIN, WITH ITS POST (0228 public.coin_alert_push; the owner, 2026-12-12, after
 * $Grokia's comeback push: the post that set the alert off was not on the page and the chart marked only the first
 * time). Each push that reached a phone — the first, a comeback, an every-pick push — with when, the cap it carried,
 * and the post it was about with its poster. The first notification the app listed (0172, STORY_POST_SQL's row) rides
 * along unpushed, so the post our first push showed is tagged even when no phone got it. Filtered by address: one
 * lookup on 0212's index and one on 0228's. Before 0228 the view is missing and the answer is none, never an error.
 * ★ A REPOST OR A QUOTE CARRIES THE POST IT CARRIES (the owner, 2026-12-12: the pin is the reposter's face, the
 * pop-up shows the original): the item's own pointer (`rebroadcast_of` a repost, `reproduction_of` a quote, as
 * LINKED_POST_SQL follows them), read as `o_` columns with its poster. Both posts' media carry our copy of a video
 * where we hold one (post-video.ts), so the pop-up plays the file every other surface plays.
 * ★ A COMEBACK THE RULE NO LONGER MAKES IS LEFT OFF (0229; the owner, 2026-12-12: "why is it still showing the Roblox
 * post on the Grokia chart"). A comeback row carries its author's post count over `authorPostsMs` ($2) and the coin's
 * symbol, so alertsOf can ask core comebackPostFits the same question the runner asks today. A push the owner
 * corrected (0230 internal.alert_post_fix, `fixed`) carries her post and is not asked: her word outranks the rule.
 */
export const ALERTS = copyRead('i', 'vc', (media, join) => {
  const innerMedia = join === '' ? 'o.media' : mediaWithCopy('o', 'oc');
  const innerJoin = join === '' ? '' : copyJoin('o', 'oc');
  return `
with p as (
  select alerted_at as at, mc_usd, item_id, true as pushed, comeback, fixed from public.coin_alert_push where address = $1
  union all
  select notified_at, mc_usd, item_id, false, false, false from public.coin_call_alert where address = $1
)
select (extract(epoch from p.at) * 1000)::float8 as at_ms, p.mc_usd, p.item_id, p.pushed, p.comeback, p.fixed,
       case when p.comeback then (select count(*) from public.item k
                                   where k.author_key = i.author_key and k.first_seen_at <= i.first_seen_at
                                     and k.first_seen_at > i.first_seen_at - make_interval(secs => $2::float8 / 1000))::int end as author_posts,
       case when p.comeback then (select s.symbol from public.asset s where s.chain = 'solana' and s.address = $1 limit 1) end as symbol,
       i.body, ${media} as media, i.posted_at, i.first_seen_at, a.handle, a.display_name,${reachSql('i', 'pv', '')},
       to_jsonb(a) ->> 'picture_url' as picture_url, to_jsonb(a) ->> 'picture_copy' as picture_copy,
       case when i.rebroadcast_of is not null then 'repost' when i.reproduction_of is not null then 'quote' end as carries,
       coalesce(i.rebroadcast_of, i.reproduction_of) as o_pointer,
       o.item_id as o_item_id, o.body as o_body, ${innerMedia} as o_media, o.posted_at as o_posted_at, o.first_seen_at as o_first_seen_at,
       oa.handle as o_handle, oa.display_name as o_display_name,${reachSql('o', 'opv', 'o_')},
       to_jsonb(oa) ->> 'picture_url' as o_picture_url, to_jsonb(oa) ->> 'picture_copy' as o_picture_copy,
       (p.item_id is null or ${notAdult('p.item_id')}) and (o.item_id is null or ${notAdult('o.item_id')}) as shown
  from p
  left join public.item i on i.item_id = p.item_id
  ${join}
  left join public.author a on a.author_key = i.author_key
  left join public.post_views pv on pv.item_id = i.item_id
  left join public.item o on o.item_id = coalesce(i.rebroadcast_of, i.reproduction_of)
  ${innerJoin}
  left join public.author oa on oa.author_key = o.author_key
  left join public.post_views opv on opv.item_id = o.item_id
 order by p.at`;
});
export const ALERTS_SQL = ALERTS.sql;

/**
 * Two pushes of one post this close together are one alert told twice (an every-pick push and the coin push a minute
 * apart, 9CyTbp… on 10 Dec): one pin, not two touching. The same post pushed again days later is a comeback, its own.
 */
export const SAME_ALERT_MS = 3_600_000;

/** A post's words without the short links X appends to the end, as the post card shows them. */
const wordsOf = (body: unknown): string => (text(body) ?? '').replace(/(\s*https?:\/\/t\.co\/\S+)+\s*$/u, '').trim();

/** X's repost text: "RT @handle: the words". What a repost whose original we do not hold still says. */
const RT = /^RT @([A-Za-z0-9_]{1,30}):\s*/u;

/**
 * ★ THE APP'S CENSOR READS POSTS TOO. Its value check (REFUSED_IN_VALUES) fails the WHOLE about reply on the phone,
 * and a pushed post's raw words are not the feed's censored card: a "dexscreener.com/solana/…" link in one would
 * blank the token page. Such a word goes with the run of text it sits in (in practice the link); anything else
 * still naming one drops the post from the reply, never the reply.
 */
export function withoutRefusedWords(words: string): string {
  const kept: string[] = [];
  for (const part of words.split(/(\s+)/u)) {
    if (!REFUSED_IN_VALUES.some((r) => part.toLowerCase().includes(r))) kept.push(part);
    /* The space before a dropped run goes with it; a line break stays a line break. */
    else if (kept.length > 0 && /^[ \t]+$/u.test(kept[kept.length - 1]!)) kept.pop();
  }
  return kept.join('').replace(/[ \t]+\n/gu, '\n').trim();
}

/**
 * One stored post from ALERTS_SQL's row, its columns named with `pre` ('' the alerted post, 'o_' the one it carries),
 * in the shape of the page's posts (postOf, linkedPostOf) with the poster's face and name, the whole words, and the
 * video the app plays (sheet-media.ts: the poster as the thumb, the file as `video.playUrl`). Null when not held.
 */
function storedPostOf(r: Row, pre: '' | 'o_'): Record<string, unknown> | null {
  const id = text(r[`${pre}item_id`]);
  if (id === null || (text(r[`${pre}body`]) === null && !Array.isArray(r[`${pre}media`]))) return null;
  const at = (v: unknown): number | null => (v instanceof Date ? v.getTime() : typeof v === 'string' ? Date.parse(v) : null);
  const posted = at(r[`${pre}posted_at`]);
  const found = at(r[`${pre}first_seen_at`]);
  const m = sheetMedia(r[`${pre}media`]);
  const handle = text(r[`${pre}handle`]);
  const reachV = r[`${pre}reach`];
  const reach = typeof reachV === 'number' && Number.isFinite(reachV) && reachV >= 0 ? reachV : null;
  const sid = id.startsWith('x:') ? id.slice('x:'.length) : null;
  return {
    postId: id,
    own: false,
    sourceLabel: id.startsWith('tiktok:') ? 'TikTok' : 'X',
    authorLabel: handle === null ? '' : `@${handle}`,
    authorName: text(r[`${pre}display_name`]),
    ...faceOf({ picture_url: r[`${pre}picture_url`], picture_copy: r[`${pre}picture_copy`] }),
    permalink: sid === null ? null : handle === null ? `https://x.com/i/status/${sid}` : `https://x.com/${handle}/status/${sid}`,
    excerpt: withoutRefusedWords(wordsOf(r[`${pre}body`])),
    thumbUrl: m?.posterUrl ?? null,
    thumbIsVideo: m?.kind === 'video',
    thumbSize: m !== null && m.width !== null && m.height !== null && m.width > 0 && m.height > 0 ? { width: m.width, height: m.height } : null,
    ...(m !== null && m.playUrl !== null ? { video: { playUrl: m.playUrl, loops: m.loops } } : {}),
    postedAt: posted !== null && Number.isFinite(posted) ? { at: posted } : { at: null, why: 'not_reported' },
    foundAt: found !== null && Number.isFinite(found) ? { at: found } : null,
    views: reach === null ? { v: null, why: 'not_reported' } : { v: reach },
    viewsReadAt: reach === null ? null : readAtOf(r[`${pre}reach_at`]),
    story: null,
    evidence: { linksPost: null, samePicture: null, launchedAfterMs: null },
  };
}

/**
 * A pushed post with its poster's face and name and its whole words — the chart's pop-up shows all of it — and, for a
 * repost or a quote, `carries: { kind, held, post }`, the original post. A repost whose original we do not hold still
 * says whose words it repeats: its "RT @handle:" text becomes that post, with no face (the app shows initials) and
 * `held: false`. Null when we do not hold the alerted post, either post is hidden as adult, or a value would trip the
 * app's censor.
 */
export function alertPostOf(r: Row): Record<string, unknown> | null {
  if (r['shown'] === false) return null;
  const outer = storedPostOf(r, '');
  if (outer === null) return null;
  const rt = RT.exec(text(r['body']) ?? '');
  const kind = r['carries'] === 'repost' || r['carries'] === 'quote' ? r['carries'] : rt !== null ? 'repost' : null;
  let inner = kind === null ? null : storedPostOf(r, 'o_');
  const held = inner !== null;
  if (inner === null && kind === 'repost' && rt !== null) {
    inner = {
      ...outer,
      postId: text(r['o_pointer']),
      authorLabel: `@${rt[1]}`,
      authorName: null,
      authorPictureUrl: null,
      authorPictureFile: null,
      permalink: null,
      excerpt: withoutRefusedWords(wordsOf((text(r['body']) ?? '').slice(rt[0].length))),
      postedAt: { at: null, why: 'not_reported' },
      foundAt: null,
      views: { v: null, why: 'not_reported' },
      viewsReadAt: null,
    };
  }
  const post = inner === null ? outer : { ...outer, carries: { kind, held, post: inner } };
  const all = JSON.stringify(post).toLowerCase();
  return REFUSED_IN_VALUES.some((word) => all.includes(word)) ? null : post;
}

export interface CoinAlert {
  /** When the push first reached a phone (ms). */
  readonly at: number;
  /** The market cap the push carried; null when it carried none. */
  readonly marketCapUsd: number | null;
  /** The post the push was about; null when it named none. */
  readonly postId: string | null;
  /** That post (alertPostOf); null when we cannot show it. */
  readonly post: Record<string, unknown> | null;
}

/**
 * Whether today's comeback rule (policy.v320, core comebackPostFits) would still send this comeback push. The six
 * sent before v320 all came from accounts posting 11–350 times a day about something else; their pins said we had
 * a reason to call the coin again when we did not. The push stays recorded in people.alert; only the pin goes.
 */
function comebackStands(r: Row, address: string): boolean {
  const n = r['author_posts'];
  const post = { authorPosts: typeof n === 'number' ? n : Number(n ?? Number.POSITIVE_INFINITY), text: text(r['body']) ?? '', symbol: text(r['symbol']), address };
  return comebackPostFits(post, DEFAULT_POLICY.runnerLink.comeback.maxAuthorPosts, DEFAULT_POLICY.attention) === null;
}

/**
 * The coin's alerts, oldest first, from ALERTS_SQL's rows: each push once, the first listed notification only when
 * no push was about its post, and the same post pushed twice within SAME_ALERT_MS kept once (the earlier).
 */
export function alertsOf(rows: readonly Row[], address: string): readonly CoinAlert[] {
  /* A refused comeback takes its post's unpushed notice with it: the first listed notification (0172) can be that
     same comeback ($Grokia's is), and left alone it would put the pin straight back. */
  const refused = new Set(rows.flatMap((r) => (r['comeback'] === true && r['fixed'] !== true && !comebackStands(r, address) ? [text(r['item_id'])] : [])));
  rows = rows.filter((r) => !refused.has(text(r['item_id'])));
  /* An unpushed notice within SAME_ALERT_MS of a push is that push's own notice: where the owner corrected the
     push's post (0230), the notice still names the old one and must not stand beside it as a second pin. */
  const pushedAt = rows.flatMap((r) => (r['pushed'] === true && typeof r['at_ms'] === 'number' ? [r['at_ms']] : []));
  rows = rows.filter((r) => r['pushed'] === true || typeof r['at_ms'] !== 'number' || !pushedAt.some((t) => Math.abs(t - (r['at_ms'] as number)) < SAME_ALERT_MS));
  const pushedPosts = new Set(rows.flatMap((r) => (r['pushed'] === true && text(r['item_id']) !== null ? [text(r['item_id'])] : [])));
  const out: CoinAlert[] = [];
  const sorted = rows
    .filter((r) => typeof r['at_ms'] === 'number' && Number.isFinite(r['at_ms']))
    .filter((r) => r['pushed'] === true || (text(r['item_id']) !== null && !pushedPosts.has(text(r['item_id']))))
    .sort((a, b) => (a['at_ms'] as number) - (b['at_ms'] as number));
  for (const r of sorted) {
    const at = Math.round(r['at_ms'] as number);
    const postId = text(r['item_id']);
    if (postId !== null && out.some((x) => x.postId === postId && at - x.at < SAME_ALERT_MS)) continue;
    const cap = typeof r['mc_usd'] === 'number' && Number.isFinite(r['mc_usd']) && r['mc_usd'] > 0 ? r['mc_usd'] : null;
    out.push({ at, marketCapUsd: cap, postId, post: alertPostOf(r) });
  }
  return out;
}

/**
 * The post an alert puts in the coin's posts: a repost's original when we hold it (a repost has no words of its own;
 * its reader wants the post), else the alerted post itself — a quote's own words are the quoter's.
 */
function listedOf(a: CoinAlert): Record<string, unknown> | null {
  const carries = a.post?.['carries'] as { kind?: unknown; held?: unknown; post?: Record<string, unknown> } | undefined;
  return carries?.kind === 'repost' && carries.held === true && carries.post !== undefined ? carries.post : a.post;
}

/**
 * ★ AN ALERTED POST IS ON THE PAGE, MARKED (the owner, 2026-12-12, design C): every post we pushed about this coin is
 * in its posts, even one the promotion rule would drop — we told people about it — carrying `alerted`, its latest
 * alert's time and cap. A post already listed keeps its card and gains the mark; one never on a feed is added. The
 * order is left as it was (the phone's viral post and Info list read it); the web sorts the marked ones itself.
 */
export function withAlertedPosts(posts: readonly Record<string, unknown>[], alerts: readonly CoinAlert[]): readonly Record<string, unknown>[] {
  const latest = new Map<string, { alert: CoinAlert; post: Record<string, unknown> | null }>();
  for (const a of alerts) {
    const post = listedOf(a);
    const id = text(post?.['postId']) ?? a.postId;
    if (id !== null) latest.set(id, { alert: a, post });
  }
  const listed = new Set(posts.map((p) => p['postId']));
  const added = [...latest.entries()].flatMap(([id, x]) => {
    if (x.post === null || listed.has(id)) return [];
    /* The listed card is the post alone: what it carries rides on the alert, not on the posts list. */
    const { carries: _carries, ...card } = x.post;
    return [card];
  });
  return [...posts, ...added].map((p) => {
    const a = latest.get(String(p['postId']))?.alert;
    return a === undefined ? p : { ...p, alerted: { at: a.at, marketCapUsd: a.marketCapUsd } };
  });
}

/**
 * ★ A PAGE OPEN IS WRITTEN DOWN, AT MOST ONCE PER COIN EVERY `OPEN_NOTE_GAP_MS` IN THIS PROCESS
 * (0193 internal.coin_opened, through public.note_coin_opened): the runner re-reads the post a coin
 * links while people look at it (work/linked-reread.ts). The page asks for this read on every open
 * and refresh; the re-read only asks "opened in the last day?", so one write per coin per few minutes
 * says all it needs. Never awaited and never fatal: before 0193, or with the database slow, the page
 * answers as before and the post is just not re-read.
 */
export const OPEN_NOTE_SQL = 'select public.note_coin_opened($1)';
const OPEN_NOTE_GAP_MS = 300_000;
/** Past this many coins the memory is cleared: a burst of searches must not grow it without end. */
const OPEN_NOTE_MAX = 5_000;
const openNoted = new Map<string, number>();

function noteOpened(address: string, deps: Pick<AboutDeps, 'db' | 'log'>, now: number): void {
  const last = openNoted.get(address);
  if (last !== undefined && now - last < OPEN_NOTE_GAP_MS) return;
  if (openNoted.size >= OPEN_NOTE_MAX) openNoted.clear();
  openNoted.set(address, now);
  deps.db.query(OPEN_NOTE_SQL, [address]).catch((e: unknown) => {
    deps.log.info('coin page open not recorded', { address, err: e instanceof Error ? e.message : String(e) });
  });
}

export async function coinAbout(assetKey: string, deps: AboutDeps): Promise<{ readonly status: number; readonly body: string } | null> {
  const held = (await deps.db.query(ASSET_SQL, [assetKey]))[0];
  const searched = assetKey.startsWith('solana:') && deps.recent?.(assetKey.slice('solana:'.length)) === true;
  if ((held === undefined || held['chain'] !== 'solana' || typeof held['address'] !== 'string') && !searched) return null;
  const address = typeof held?.['address'] === 'string' ? held['address'] : assetKey.slice('solana:'.length);
  noteOpened(address, deps, Date.now());

  const subject = subjectAccountOf(address);
  const [rows, posts, story, profile, holders, notified, linked, pushedPost, subjectRows, alertRows] = await Promise.all([
    deps.db.query(ABOUT_SQL, [assetKey]),
    deps.db.query(POSTS_SQL, [address]),
    deps.db.query(COIN_STORY_SQL, [address]),
    deps.profile(address).then(
      (p) => ({ ok: true as const, p }),
      (e: unknown) => {
        deps.log.info('coin profile unavailable', { asset: assetKey, err: e instanceof Error ? e.message : String(e) });
        return { ok: false as const, p: null };
      },
    ),
    deps.holders === null
      ? Promise.resolve({ ok: false as const, n: null })
      : deps.holders(address).then(
          (n) => ({ ok: true as const, n }),
          () => ({ ok: false as const, n: null }),
        ),
    deps.db.query(NOTIFIED_SQL, [address]).catch(() => []),
    deps.db.query(LINKED_POST_SQL, [assetKey]).catch(() => []),
    deps.db.query(STORY_POST_SQL, [address]).catch(() => []),
    subject === undefined ? Promise.resolve([]) : deps.db.query(SUBJECT_POSTS_SQL, [subject.authorKeys, subject.quotesToo === true]).catch(() => []),
    readWithCopy(deps.db, ALERTS, [address, DEFAULT_POLICY.runnerLink.comeback.authorPostsMs]).catch(() => []),
  ]);
  const alerts = alertsOf(alertRows, address);
  const alertedIds = new Set(alerts.flatMap((a) => [a.postId, text(listedOf(a)?.['postId'])].flatMap((id) => (id === null ? [] : [id]))));
  /* ★ A SUBJECT'S OWN ACCOUNT OUTRANKS THE LAUNCH'S LINK (subject-source.ts): the owner named the coin for the subject,
     and the subject's own most-viewed post about itself is the Source. `subjectPost` tells the page to put it over the
     feed card the coin was matched to. */
  const subjectRow = subject === undefined ? undefined : subjectPostRow(subjectRows, subject);
  const subjectLinked = linkedPostOf(subjectRow);
  const linkedPost = subjectLinked === null ? linkedPostOf(linked[0]) : { ...subjectLinked, evidence: { ...(subjectLinked['evidence'] as Record<string, unknown>), subjectPost: true } };
  const storyPostId = text(pushedPost[0]?.['item_id']);
  /* No narrative names the coin: the one its posts are in, if one has formed. */
  const postIds = posts.flatMap((r) => (typeof r['item_id'] === 'string' ? [r['item_id']] : []));
  const postsStory = text(story[0]?.['story_id']) !== null || postIds.length === 0 ? null : text((await deps.db.query(POSTS_STORY_SQL, [postIds]).catch(() => []))[0]?.['story_id']);
  const told = notified[0];
  const toldAt = typeof told?.['at'] === 'number' && Number.isFinite(told['at']) ? told['at'] : null;
  const toldCap = typeof told?.['mc_usd'] === 'number' && Number.isFinite(told['mc_usd']) && told['mc_usd'] > 0 ? told['mc_usd'] : null;
  const row = rows[0];
  const minted = row?.['minted_at'] instanceof Date ? row['minted_at'].getTime() : typeof row?.['minted_at'] === 'string' ? Date.parse(row['minted_at']) : null;
  /* `unread`: the source failed and only CoinGecko's cap came back (main.ts `about`); its other fields stay unreadable. */
  const marketWhy = profile.ok && profile.p?.unread !== true ? 'not_reported' : 'unreadable';
  const links = await withLinkFaces(mergeLinks(profile.p?.links ?? [], [text(row?.['social_link']), text(row?.['chat_link']), text(row?.['website'])]), deps.db);
  return {
    status: 200,
    body: JSON.stringify({
      links,
      volume24hUsd: measured(profile.p?.volume24hUsd, marketWhy),
      liquidityUsd: measured(profile.p?.liquidityUsd, marketWhy),
      marketCapUsd: measured(profile.p?.marketCapUsd, marketWhy),
      /* 'market' when the cap is CoinGecko's (services/read main.ts `about`): the page credits CoinGecko for it. */
      marketCapBy: profile.p?.marketCapUsd != null ? (profile.p.marketCapBy ?? null) : null,
      /* When CoinGecko read that cap (ms), so the page ages it from then, not from when this reply arrived. */
      marketCapAt: profile.p?.marketCapBy === 'market' ? (profile.p.marketCapAt ?? null) : null,
      holders: measured(holders.n, holders.ok ? 'not_reported' : 'unreadable'),
      creator: text(row?.['creator']),
      launchedAt: minted !== null && Number.isFinite(minted) ? { at: minted } : { at: null, why: 'not_reported' },
      posts: withAlertedPosts(
        withLinkedPost(
          posts.flatMap((r) => {
            const p = postOf(r);
            /* ★ NEVER A PROMOTION (the owner, 2026-11-04: "make sure we dont show promotional posts under
               chart"): a post whose own words name a coin (a cashtag, an address, "CA": core's shill
               rule) is someone selling it, not the viral post it was made for. The coin's own linked
               post is kept whatever it says: the coin claims it; and so is a post we pushed (withAlertedPosts). */
            const linksIt = (p?.['evidence'] as { linksPost?: unknown } | undefined)?.linksPost === true;
            const alerted = p !== null && alertedIds.has(String(p['postId']));
            return p === null || (!linksIt && !alerted && isShillText(String(p['excerpt'] ?? ''), DEFAULT_POLICY.attention)) ? [] : [p];
          }),
          linkedPost,
        ),
        alerts,
      ),
      storyId: text(story[0]?.['story_id']) ?? postsStory,
      /* When we first pushed it to phones and at what market cap; null when we never did. */
      notified: toldAt === null ? null : { at: toldAt, marketCapUsd: toldCap },
      /* The post our push showed: where the coin's story started (STORY_POST_SQL); null when never pushed. */
      storyPostId,
      /* Every push about this coin that reached a phone, oldest first, with its post (ALERTS_SQL): the chart's pins
         after the first. Empty, never missing, when there were none. */
      alerts,
    }),
  };
}
