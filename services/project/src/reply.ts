/**
 * THE POST A REPLY ANSWERS, ON THE REPLY'S CARD: read for For You and Popular, drawn above the reply
 * as the source draws a reply under its parent.
 *
 * The owner, 2026-12-02, tapping "Not a meme" on "@pinfushaku @ngnchiikawa まぁそういうこともあるわな" and
 * "@senshi_real @eggyisonline 961,378 minutes": a reply shown alone is a line under a post the card does
 * not show, and reads as nonsense. 19 of the 747 posts that joined For You in the two days to 2 Dec were
 * replies; the post their thread started with was held for 16 of them, at no read.
 *
 * ★ WHAT IS DRAWN ABOVE, AND WHAT IT IS CALLED (`aboveIs`, typed, never guessed):
 *
 *   parent        the very post the reply answers (0204 internal.post_reply), when we hold it
 *   threadStart   the first post of its thread (0197 internal.post_thread), when we hold that but not the
 *                 post it answers, and the source said the two differ: there are replies in between
 *   unsure        the first post of its thread, when the source never said which post the reply answers
 *                 (a reply stored before 0204): it may be the parent, or a reply may sit between
 *
 * Nothing above when we hold neither; the card then still says "Replying to @…" from the reply's own
 * words, which open with the accounts it answers. A post with neither row is not known to be a reply
 * and gets nothing: a post that merely begins with an @ is not called a reply.
 *
 * ★ HELD MEANS ALREADY STORED. The post above is read the way a quoted post is (quoted.ts: our own post
 * row, else the copy a quote's payload carried), adult posts left out. No post is fetched for this: a
 * thread's first post we never stored is not read from the source to fill the card.
 *
 * ★ EVERY @HANDLE SHOWN HAS ITS FACE (the owner's rule). The post above carries its account's face from
 * the read service (quote-faces.ts), and each "Replying to" account carries the face of the account the
 * source named as the parent's (0204 `reply_to_author`) when its handle is that account's; the app draws
 * the post above's face for a handle that is its author's, and the letter only when neither is held.
 *
 * Separate from rising.ts because the read and the choice are one decision with its own failure
 * direction (a database before 0197 or 0204 reads as "not told", never a failed frame), and from quoted.ts
 * because a quote is part of its post and a parent is not.
 *
 * What breaks if changed carelessly: calling the thread's first post the parent without the source's
 * word. That is the 0204 migration's whole reason: $JaoJiu's @grok reply answered @bruceflips, not the zoo.
 */

import type { Db } from '@insidor/store';

import { loadQuotedPosts, type QuotedRow } from './quoted.ts';
import type { WireInstant } from './wire.ts';

/** What the source told us about a reply: the thread's first post (0197) and the post it answers (0204), each null when never told. */
export interface ReplyLinks {
  readonly threadOf: string | null;
  readonly replyTo: string | null;
  /** The account that posted `replyTo`, as an account key; null when never told. */
  readonly replyToAuthor: string | null;
}

/** An account's handle and face, read by its key. */
export interface AccountFace {
  readonly handle: string | null;
  readonly pictureUrl: string | null;
  readonly pictureFile: string | null;
}

/** One account a reply answers, as X's "Replying to" names it: "@handle", with its face when we hold it. */
export interface WireReplyTo {
  readonly label: string;
  readonly authorPictureUrl: string | null;
  readonly authorPictureFile: string | null;
}

/**
 * A held post as a card draws it: rising.ts `WireQuotedPost`, the same fields, spelled here so this file
 * does not import the frame that imports it (rising.ts passes its `projectQuote` in).
 */
export interface WireHeldPost {
  readonly id: string;
  readonly authorLabel: string;
  readonly authorName: string | null;
  readonly permalink: string | null;
  readonly excerpt: string;
  readonly thumbUrl: string | null;
  readonly thumbIsVideo: boolean;
  readonly postedAt: WireInstant;
}

/** The post drawn above a reply: a quoted post's facts, and its picture's size when the source reported one. */
export interface WireReplyAbove extends WireHeldPost {
  readonly thumbSize?: { readonly width: number; readonly height: number };
}

/** What `above` is to the reply (the header says how each is decided). */
export type ReplyAboveIs = 'parent' | 'threadStart' | 'unsure';

/**
 * A reply's context on its card. Absent from a post not known to be a reply, and from a reply with
 * nothing to say (no account in its words and nothing held above it).
 */
export interface WireReply {
  /** The accounts the reply answers, in the order its words name them; empty when its words name none. */
  readonly to: readonly WireReplyTo[];
  /** The post drawn above the reply; absent when we hold neither the post it answers nor its thread's first post. */
  readonly above?: WireReplyAbove;
  /** Present exactly when `above` is. */
  readonly aboveIs?: ReplyAboveIs;
}

/** What the card needs for its replies, by post id. */
export interface ReplyContext {
  readonly links: ReadonlyMap<string, ReplyLinks>;
  readonly posts: ReadonlyMap<string, QuotedRow>;
  /** Faces of the accounts the source named as each parent's, by account key. */
  readonly faces: ReadonlyMap<string, AccountFace>;
}

export const NO_REPLY_CONTEXT: ReplyContext = { links: new Map(), posts: new Map(), faces: new Map() };

/** A table's presence, looked up: a missing one is "never told", and no failed statement aborts the frame's reads. */
async function present(db: Db, table: 'internal.post_thread' | 'internal.post_reply'): Promise<boolean> {
  const [row] = await db.query<{ t: string | null }>(`select to_regclass('${table}')::text as t`);
  return (row?.t ?? null) !== null;
}

/** The reply links, the posts above and the parents' accounts for these posts; empty for posts that are not replies. */
export async function loadReplyContext(db: Db, itemIds: readonly string[]): Promise<ReplyContext> {
  const wanted = [...new Set(itemIds)];
  if (wanted.length === 0) return NO_REPLY_CONTEXT;
  const threads = (await present(db, 'internal.post_thread'))
    ? await db.query<{ item_id: string; thread_of: string }>(`select item_id, thread_of from internal.post_thread where item_id = any($1::text[])`, [wanted])
    : [];
  const replies = (await present(db, 'internal.post_reply'))
    ? await db.query<{ item_id: string; reply_to: string; reply_to_author: string | null }>(
        `select item_id, reply_to, reply_to_author from internal.post_reply where item_id = any($1::text[])`,
        [wanted],
      )
    : [];
  if (threads.length === 0 && replies.length === 0) return NO_REPLY_CONTEXT;
  const links = new Map<string, ReplyLinks>();
  const blank: ReplyLinks = { threadOf: null, replyTo: null, replyToAuthor: null };
  for (const t of threads) links.set(t.item_id, { ...(links.get(t.item_id) ?? blank), threadOf: t.thread_of });
  for (const r of replies) links.set(r.item_id, { ...(links.get(r.item_id) ?? blank), replyTo: r.reply_to, replyToAuthor: r.reply_to_author });
  const posts = await loadQuotedPosts(db, [...links.values()].flatMap((l) => [l.replyTo, l.threadOf]));
  const keys = [...new Set([...links.values()].flatMap((l) => (l.replyToAuthor === null ? [] : [l.replyToAuthor])))];
  const faces = new Map<string, AccountFace>();
  if (keys.length > 0) {
    /* Through `to_jsonb(a)`, as every face read is, so a database before 0067 and 0079 reads the same. */
    const rows = await db.query<{ author_key: string; handle: string | null; picture_url: string | null; picture_copy: string | null }>(
      `select a.author_key, a.handle, to_jsonb(a) ->> 'picture_url' as picture_url, to_jsonb(a) ->> 'picture_copy' as picture_copy
         from public.author a where a.author_key = any($1::text[])`,
      [keys],
    );
    for (const r of rows) faces.set(r.author_key, { handle: r.handle, pictureUrl: r.picture_url, pictureFile: r.picture_copy });
  }
  return { links, posts, faces };
}

/** One source handle: what X allows in a name, which is all its leading mentions can be. */
const HANDLE = /^@([A-Za-z0-9_]{1,15})(?![A-Za-z0-9_])/;
/** The most accounts a card lists: X's own line names two and counts the rest, and this only bounds the payload. */
const TO_MAX = 10;

/**
 * The accounts a reply's words open with, without the "@", in order, each once: the source puts the
 * accounts a reply answers at the head of its text, and draws them as "Replying to". A mention later
 * in the words is talk, not who it answers.
 */
export function leadingHandles(body: string): string[] {
  const out: string[] = [];
  let rest = body.trimStart();
  for (let m = HANDLE.exec(rest); m !== null; m = HANDLE.exec(rest)) {
    const handle = m[1] as string;
    if (!out.some((h) => h.toLowerCase() === handle.toLowerCase())) out.push(handle);
    rest = rest.slice(m[0].length).trimStart();
  }
  return out.slice(0, TO_MAX);
}

const FILE = /^[0-9a-f]{32}$/;

/** The size the source reported for the picture `uri` is, when it is the picture's own (not a player's numbers on a cover). */
function sizeOfPicture(media: unknown, uri: string | null): { readonly width: number; readonly height: number } | null {
  if (uri === null || !Array.isArray(media)) return null;
  for (const e of media) {
    if (typeof e !== 'object' || e === null) continue;
    const m = e as Record<string, unknown>;
    if (m['uri'] !== uri) continue;
    /* A cover standing in for a video we hold no file of carries the player's size (services/read card-media.ts). */
    if (m['kind'] === 'image' && typeof m['durationMs'] === 'number') return null;
    const width = m['width'];
    const height = m['height'];
    return typeof width === 'number' && typeof height === 'number' && Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 ? { width, height } : null;
  }
  return null;
}

/**
 * A reply's context for its card, or null when the post is not known to be a reply or there is nothing
 * to say. `quote` draws a held post as a quoted post is drawn (rising.ts `projectQuote`), so the post
 * above has the same facts, the same clean words, and the same refusal of a word the wire does not carry.
 */
export function projectReply(
  post: { readonly itemId: string; readonly body: string; readonly handle: string | null },
  ctx: ReplyContext,
  quote: (row: QuotedRow) => WireHeldPost | null,
): WireReply | null {
  const links = ctx.links.get(post.itemId);
  if (links === undefined) return null;
  const own = (post.handle ?? '').replace(/^@/, '').trim().toLowerCase();
  const parentAccount = links.replyToAuthor === null ? undefined : ctx.faces.get(links.replyToAuthor);
  const parentHandle = (parentAccount?.handle ?? '').replace(/^@/, '').trim();
  /* Its words name who it answers; with none, the parent's account when the source named it and it is not the poster's own thread. */
  const named = leadingHandles(post.body);
  const handles = named.length > 0 ? named : parentHandle !== '' && parentHandle.toLowerCase() !== own ? [parentHandle] : [];
  const to: WireReplyTo[] = handles.map((h) => {
    const face = parentAccount !== undefined && parentHandle.toLowerCase() === h.toLowerCase() ? parentAccount : null;
    const url = face?.pictureUrl ?? null;
    const file = face?.pictureFile ?? null;
    return { label: `@${h}`, authorPictureUrl: url !== null && url.startsWith('https://') ? url : null, authorPictureFile: file !== null && FILE.test(file) ? file : null };
  });

  const drawn = (id: string | null): WireReplyAbove | null => {
    const row = id === null || id === post.itemId ? undefined : ctx.posts.get(id);
    const q = row === undefined ? null : quote(row);
    if (row === undefined || q === null) return null;
    const size = sizeOfPicture(row.media, q.thumbUrl);
    return size === null ? q : { ...q, thumbSize: size };
  };
  const parent = drawn(links.replyTo);
  const start = parent === null && links.threadOf !== links.replyTo ? drawn(links.threadOf) : null;
  const above = parent ?? start;
  const aboveIs: ReplyAboveIs | null = parent !== null ? 'parent' : start !== null ? (links.replyTo === null ? 'unsure' : 'threadStart') : null;
  if (above === null || aboveIs === null) return to.length === 0 ? null : { to };
  return { to, above, aboveIs };
}
