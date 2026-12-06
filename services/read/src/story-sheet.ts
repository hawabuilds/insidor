/**
 * GET /story/:id/sheet — what the phone's narrative page needs beyond the story's own projected
 * page (`GET /story/:id`): each post the page lists, as the feed projected it (so the page draws the
 * same card as For You), with that post's own view readings and when it went up, and the
 * narrative's coins, its own coin first, then the other coins written beside it and the coins
 * proven from its posts, each priced as the post sheet prices them.
 *
 * Its own file beside post-sheet.ts because it answers about a set of posts, not one, and the bound
 * on that set lives here. It shares the post sheet's coin pricing (`coinsFor`, passed in), so one
 * coin reads the same on the post sheet and on the narrative page.
 *
 * ★ READINGS ARE ONLY THE ONES ALREADY PROJECTED. This process runs as the app role, which has no
 * grant on public.observation; a post's readings reach it only inside the feed's projected card
 * (`payload.sheet.views`, on public.rising_row or public.feed_post). A listed post that was never on
 * a feed has none, and its `views` is an empty list with `post: null`; it is never given a zero. The
 * phone's chart (mobile/src/features/narrative/story-views.ts) treats such a post as unknown, which
 * is exactly what it is. Nothing here adds readings up: the total is the phone's, under its rule.
 *
 * ★ BOUNDED: at most MEMBERS_MAX posts, in the page's own order, and `more` says when the page lists
 * more than that; the page asks for the rest by id (`?posts=`, `buildStoryPosts`), a screenful at a
 * time, at most MEMBERS_MAX ids a call. A story never makes one statement unbounded.
 *
 * ★ A POST NO FEED HOLDS STILL SAYS WHAT ITS MEDIA IS (the owner, 2026-11-22: "optimize narratives
 * too"). Such a post has no card (`post: null`) and the page draws it from the narrative's own
 * listing; it carries the facts a card would about its picture (`thumbSize`, `gallery`,
 * `thumbIsVideo`, `video`; card-media.ts `listedMedia`), from its stored media read in the same
 * statement, so the page lays it out whole like every post beside it and plays its video. Before
 * this it was a picture of unknown size that settled into shape only once it had loaded, showed
 * only a post's first picture, and never played.
 *
 * ★ A SCAM COIN IS NOT AMONG ITS COINS (the owner, 2026-11-18; scam-coins.ts), and coins-made.ts
 * leaves it out of the "See N coins" count by the same rule, so the button and the list agree.
 *
 * What breaks if changed carelessly: dropping a post with no readings from `members` would make the
 * phone's total look complete when it is not; it must stay, with its empty readings.
 */

import { notAdult } from './adult-posts.ts';
import type { Db, Row } from './queries.ts';
import { withCardVideos } from './card-video.ts';
import { withPictureFiles } from './post-pics.ts';
import { copyRead, readWithCopy, type CopyRead } from './post-video.ts';
import { listedMedia, withCardMedia } from './card-media.ts';
import { quoteFaces, withQuoteFace } from './quote-faces.ts';
import { scamAmong } from './scam-coins.ts';
import { translationsOf, withTranslations } from './translations.ts';

/** The most posts one narrative's sheet carries. */
export const MEMBERS_MAX = 60;

/**
 * The page's listed posts in its order, each with its feed card when a feed holds it (For You
 * first, the frame before the infinite scroll's copy), and its listed picture's link and stored
 * media for the post that has no card. One statement.
 *
 * ★ THE PAGE IS READ ONCE, NOT ONCE A POST (`page`, kept apart for the statement's length). The
 * page's own facts (how many posts it lists, its coin link, when it was found) used to be worked
 * out beside every listed post, and each time the database unpacked the whole stored page to do
 * it: a page of 1,455 posts was unpacked some 4,400 times, and the biggest narrative took 5 to 12
 * seconds to answer where one of 127 posts took 0.14 (measured 2026-11-23). Read once and handed to
 * each row, the same narrative answers in a fraction of a second, with the same rows.
 *
 * `only`: for chosen posts of the page alone (`$2`, their ids), and the bound moves to `$3`.
 * `scroll`: the infinite scroll's table is there (0075); without it a card comes from the frame only.
 * Each is written with our copy of a post's video laid on its media and without (post-video.ts
 * `copyRead`): a post with no card plays its video from that media, and a database without the
 * copies' table reads the plain one.
 */
function membersRead(only: boolean, scroll: boolean): CopyRead {
  return copyRead('i', 'vc', (media, join) => `
with page as materialized (
  select coalesce(v.payload -> 'evidence', '[]'::jsonb) as evidence,
         v.payload -> 'coins' as coins,
         v.payload -> 'foundAt' as found_at
    from public.story_view v
   where v.story_id = $1
)
select e.value ->> 'evidenceId' as item_id,
       (e.value -> 'postedAt' ->> 'at')::double precision as posted_at,
       e.value ->> 'thumbUrl' as thumb_url,
       (select ${media} from public.item i ${join} where i.item_id = e.value ->> 'evidenceId') as media,
       coalesce(
         (select r.payload from public.rising_row r where r.item_id = e.value ->> 'evidenceId' order by (r.feed_id = 'fyp') desc limit 1),
         ${scroll ? "(select f.payload from public.feed_post f where f.item_id = e.value ->> 'evidenceId' and f.payload is not null order by (f.feed_id = 'fyp') desc limit 1)" : 'null::jsonb'}
       ) as post,
       (select jsonb_build_object('url', to_jsonb(a) ->> 'picture_url', 'copy', to_jsonb(a) ->> 'picture_copy')
          from public.item i join public.author a on a.author_key = i.author_key
         where i.item_id = e.value ->> 'evidenceId') as face,
       jsonb_array_length(p.evidence) as listed,
       p.coins,
       p.found_at
  from page p
  cross join lateral jsonb_array_elements(p.evidence) with ordinality as e(value, ord)
 where ${only ? "(e.value ->> 'evidenceId') = any($2::text[]) and " : ''}${notAdult("e.value ->> 'evidenceId'")}
 order by e.ord
 limit ${only ? '$3' : '$2'}`);
}

/** The page's first posts; `$2` is the bound. */
export const STORY_MEMBERS = membersRead(false, true);
export const STORY_MEMBERS_SQL = STORY_MEMBERS.sql;

/** The same, on a database from before the infinite scroll's table (0075): the frame only. */
export const STORY_MEMBERS_FRAME = membersRead(false, false);
export const STORY_MEMBERS_FRAME_SQL = STORY_MEMBERS_FRAME.sql;

/**
 * The same, for chosen posts of the page only (`$2`, at most MEMBERS_MAX ids): the next page of a
 * long narrative's posts as the phone scrolls to them. A post the page does not list is not
 * answered, so an id cannot fetch a card from outside the narrative.
 */
export const STORY_MEMBERS_OF = membersRead(true, true);
export const STORY_MEMBERS_OF_SQL = STORY_MEMBERS_OF.sql;

/** Its copy for a database from before the infinite scroll's table. */
export const STORY_MEMBERS_OF_FRAME = membersRead(true, false);
export const STORY_MEMBERS_OF_FRAME_SQL = STORY_MEMBERS_OF_FRAME.sql;

/** Whether the story has a page at all: a story with no listed posts is still a story. */
export const STORY_EXISTS_SQL = `select payload -> 'coins' as coins, payload -> 'foundAt' as found_at from public.story_view where story_id = $1`;

/** The other coins written beside the narrative, in the projector's order. */
export const STORY_COINS_SQL = `select address from public.same_name_coin where subject_kind = 'story' and subject_id = $1 order by position asc`;

/** The most coins the page lists, as for the post sheet. */
export const STORY_COINS_MAX = 30;

/**
 * When we found the narrative, the chart's Found marker: the page's own `foundAt` (the projector's,
 * from 0093). A page from before it has none, and then the moment its story was first grouped
 * (public.story.created_at) stands in. Not the earliest post's time, which is `firstSeenAt`.
 */
export const STORY_FOUND_SQL = `select created_at from public.story where story_id = $1`;

type Reply = { readonly status: number; readonly body: string };
type CoinsFor = (addresses: readonly string[], proven: string | null, linkCoin: Row) => Promise<{ readonly coins: readonly { readonly proven: boolean }[]; readonly marketDown: boolean }>;

const rec = (v: unknown): Row => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Row) : {});
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);
const num = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};
const json = (status: number, value: unknown): Reply => ({ status, body: JSON.stringify(value) });

/** One post's readings from its projected card: time and value, a rounded-away value kept as null. */
export function readingsOf(post: unknown): readonly { readonly atMs: number; readonly value: number | null }[] {
  const views = rec(rec(post)['sheet'])['views'];
  return (Array.isArray(views) ? views : []).flatMap((p) => {
    const atMs = num(rec(p)['atMs']);
    return atMs === null ? [] : [{ atMs, value: num(rec(p)['value']) }];
  });
}

/** The narrative's own coin (`one`), and every address its link names. */
function storyLink(coins: unknown): { readonly proven: string | null; readonly addresses: readonly string[]; readonly coin: Row } {
  const c = rec(coins);
  if (c['kind'] === 'one') {
    const a = str(rec(c['coin'])['address']);
    return { proven: a, addresses: a === null ? [] : [a], coin: rec(c['coin']) };
  }
  if (c['kind'] === 'several') return { proven: null, addresses: (Array.isArray(c['coins']) ? c['coins'] : []).flatMap((x) => str(rec(x)['address']) ?? []), coin: {} };
  return { proven: null, addresses: [], coin: {} };
}

async function members(db: Db, storyId: string, only: readonly string[] | null = null): Promise<readonly Row[]> {
  const [read, frame, params]: [CopyRead, CopyRead, readonly unknown[]] = only === null
    ? [STORY_MEMBERS, STORY_MEMBERS_FRAME, [storyId, MEMBERS_MAX]]
    : [STORY_MEMBERS_OF, STORY_MEMBERS_OF_FRAME, [storyId, [...only], MEMBERS_MAX]];
  /* Two tables may be missing, each with its own fallback: the copies' (inside `readWithCopy`) and
     the scroll's (here). Only a miss the plain statement repeats is the scroll's. */
  try {
    return await readWithCopy(db, read, params);
  } catch (e) {
    if (typeof e === 'object' && e !== null && (e as { code?: unknown }).code === '42P01') return readWithCopy(db, frame, params);
    throw e;
  }
}

/** One listed post as the sheet sends it: its feed card (translated), readings and when it went up. */
async function membersOut(db: Db, rows: readonly Row[]) {
  /* The English of each post written in another language, as the feed shows it (translations.ts),
     and our copy of its picture (post-pics.ts): the two reads sent at once, then put together. */
  const posts = rows.map((r) => r['post'] ?? null).filter((p) => p !== null);
  const ids = rows.flatMap((r) => str(r['item_id']) ?? []);
  /* And the video each card can play in place (card-video.ts), the size of its picture and every
     picture of a post that holds several (card-media.ts), as For You's cards carry them: the
     narrative screen draws these cards, its videos play as For You's do, and its pictures show
     whole as For You's do. */
  const [translated, pictured, faces, english, videos, media] = await Promise.all([withTranslations(db, posts), withPictureFiles(db, posts), quoteFaces(db, posts), translationsOf(db, ids), withCardVideos(db, posts), withCardMedia(db, posts)]);
  const cards = translated.map((p, i) => {
    const file = rec(pictured[i])['thumbFile'];
    const quote = rec(pictured[i])['quote'];
    const reply = rec(pictured[i])['reply'];
    const video = videos[i] === posts[i] ? undefined : rec(videos[i])['video'];
    const thumbSize = media[i] === posts[i] ? undefined : rec(media[i])['thumbSize'];
    const gallery = media[i] === posts[i] ? undefined : rec(media[i])['gallery'];
    /* The quoted post, and the post above a reply, with our copy of its picture (post-pics.ts) and its account's face (quote-faces.ts). */
    const withQuote = quote === undefined && reply === undefined ? p : { ...rec(p), ...(quote === undefined ? {} : { quote }), ...(reply === undefined ? {} : { reply }) };
    const withVideo = video === undefined ? withQuote : { ...rec(withQuote), video };
    const withMedia = thumbSize === undefined && gallery === undefined ? withVideo : { ...rec(withVideo), ...(thumbSize === undefined ? {} : { thumbSize }), ...(gallery === undefined ? {} : { gallery }) };
    return withQuoteFace(typeof file === 'string' ? { ...rec(withMedia), thumbFile: file } : withMedia, faces);
  });
  const byId = new Map(cards.map((p) => [str(rec(p)['id']) ?? '', p] as const));
  return rows.flatMap((r) => {
    const itemId = str(r['item_id']);
    if (itemId === null) return [];
    const post = r['post'] === null || r['post'] === undefined ? null : (byId.get(itemId) ?? r['post']);
    const at = num(r['posted_at']);
    /* The account's picture for every listed post, card or not (the owner, 2026-10-25: X faces on the
       narrative page). A post no feed holds has no card, and without this its handle drew a letter. */
    const face = rec(r['face']);
    const url = str(face['url']);
    const copy = str(face['copy']);
    return [{
      itemId,
      postedAt: at === null ? { at: null, why: 'not_reported' } : { at },
      authorPictureUrl: url !== null && url.startsWith('https://') ? url : null,
      authorPictureFile: copy !== null && /^[0-9a-f]{32}$/.test(copy) ? copy : null,
      /* Its English when it was written in another language, card or not (the owner, 2026-10-25):
         the page lists it in English as For You does. Absent when there is none, as on a card. */
      ...(english.has(itemId) ? { translation: english.get(itemId) } : {}),
      /* With no card, what a card would say of its media (card-media.ts); a card says its own. */
      ...(post === null && str(r['thumb_url']) !== null ? listedMedia(r['media'], r['thumb_url']) : {}),
      post,
      /* Only what a feed projected; a post never on a feed has none, never a zero. */
      views: readingsOf(post),
    }];
  });
}

/**
 * GET /story/:id/sheet?posts=a,b,c — the cards of chosen posts only, for the page's next screenful
 * of a long narrative (it lists every post; the plain sheet carries the first MEMBERS_MAX). No coins:
 * the page has them from the plain sheet. More than MEMBERS_MAX ids is a 400, never a long read.
 */
export async function buildStoryPosts(storyId: string, ids: readonly string[], deps: { readonly db: Db }): Promise<Reply> {
  const wanted = [...new Set(ids.filter((x) => x !== '' && x.length <= 200))];
  if (wanted.length === 0 || wanted.length > MEMBERS_MAX) return json(400, { error: 'bad request' });
  const rows = await members(deps.db, storyId, wanted);
  if (rows.length === 0 && (await deps.db.query(STORY_EXISTS_SQL, [storyId]))[0] === undefined) return json(404, { error: 'not found' });
  return json(200, { storyId, members: await membersOut(deps.db, rows) });
}

export async function buildStorySheet(storyId: string, deps: { readonly db: Db; readonly coinsFor: CoinsFor }): Promise<Reply> {
  /* The posts and the coins written beside the narrative are both read by its id alone: sent together. */
  const [rows, listedRows] = await Promise.all([members(deps.db, storyId), deps.db.query(STORY_COINS_SQL, [storyId])]);
  const head = rows[0] ?? (await deps.db.query(STORY_EXISTS_SQL, [storyId]))[0];
  if (head === undefined) return json(404, { error: 'not found' });

  const out = await membersOut(deps.db, rows);

  const link = storyLink(head['coins']);
  const listed = listedRows.flatMap((r) => str(r['address']) ?? []);
  /* A coin proven from one of its posts (the card's `matched` or `one` link) fits the narrative too:
     listed after its own coin, never made its own coin here. */
  const fromPosts = out.flatMap((m) => {
    const c = rec(rec(m.post)['coins']);
    return c['kind'] === 'matched' || c['kind'] === 'one' ? (str(rec(c['coin'])['address']) ?? []) : [];
  });
  /* A scam coin is listed nowhere (scam-coins.ts): dropped before the bound, as coins-made.ts counts. */
  const every = [...new Set([...link.addresses, ...listed, ...fromPosts])];
  const scam = await scamAmong(deps.db, every);
  const addresses = every.filter((a) => !scam.has(a)).slice(0, STORY_COINS_MAX);
  const { coins, marketDown } = await deps.coinsFor(addresses, link.proven, link.coin);
  /* The narrative's own coin first, then the rest by market cap as the post sheet orders them. */
  const ordered = [...coins.filter((c) => c.proven), ...coins.filter((c) => !c.proven)];

  const listedCount = num(head['listed']) ?? out.length;
  const own = num(rec(head['found_at'])['at']);
  const found = own !== null ? own : (await deps.db.query(STORY_FOUND_SQL, [storyId]))[0]?.['created_at'];
  const foundMs = typeof found === 'number' ? found : found instanceof Date ? found.getTime() : typeof found === 'string' ? Date.parse(found) : NaN;
  return json(200, {
    storyId,
    foundAt: Number.isFinite(foundMs) ? { at: foundMs } : { at: null, why: 'not_reported' },
    members: out,
    more: listedCount > out.length,
    coins: ordered,
    sourcesMissing: marketDown ? 1 : 0,
  });
}
