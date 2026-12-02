/**
 * THE WORDS OF A REPLY'S CARD, AS X WRITES A REPLY: the accounts it answers come off the head of its
 * text and into one "Replying to" line, each with its face, and the post above it is drawn in place of
 * the accounts it names (shared/ui/ReplyAbove.tsx).
 *
 * X sends a reply's text with the accounts it answers at its head ("@ngnchiikawa まぁそういうこともあるわな")
 * and never shows them there: it draws "Replying to @ngnchiikawa" above the words, and in a conversation
 * the post answered sits above with a line down to the reply. Shown raw, the head of every reply on For
 * You was a run of handles, and the owner's "Not a meme" taps of 2 Dec 2026 were on exactly those.
 *
 * ★ ONLY THE HEAD, AND ONLY THE ACCOUNTS THE SERVER NAMED (`reply.to`). A mention inside the words is
 * talk and stays; a card with no `reply` keeps its words exactly as sent. A reply that is nothing but
 * its handles ("@ukhomeoffice") has no words left, and the card then draws no words, never an empty line.
 *
 * ★ WHO IS NAMED ON THE LINE. Above a reply whose post above is the very post it answers (`parent`), the
 * line leaves out that post's account: the post is right there, joined to the reply, as X draws it. When
 * the post above is its thread's first post (`threadStart`, `unsure`), every account is named: the post
 * above is not said to be the one it answers.
 *
 * Its own file, without React, so the rule is tested where it is decided (reply-words.test.ts).
 * What breaks if changed carelessly: stripping a handle the server did not name, which would cut a
 * post's own words; or dropping the line under a thread's first post, which would make it the parent.
 */

import type { PostReply, ReplyTo } from './api/wire/rising.ts';

/** X shows two accounts by name and counts the rest. */
const NAMED_MAX = 2;
/** One account at the head of the words: what X allows in a name. */
const HEAD_HANDLE = /^@(\w{1,15})(?!\w)/;

const same = (a: string, b: string): boolean => a.replace(/^@/, '').toLowerCase() === b.replace(/^@/, '').toLowerCase();

/** The words with the accounts the reply answers taken off their head; the words as they are when no `reply` names any. */
export function replyWords(text: string, reply: PostReply | undefined): string {
  if (reply === undefined || reply.to.length === 0) return text;
  let rest = text.trimStart();
  for (;;) {
    const m = HEAD_HANDLE.exec(rest);
    const handle = m?.[1];
    if (m === null || handle === undefined || !reply.to.some((t) => same(t.label, handle))) return rest;
    rest = rest.slice(m[0].length).trimStart();
  }
}

/** The face an account on the line carries: its own, else the post above's when that post is its. */
export function replyFace(t: ReplyTo, reply: PostReply): { readonly file: string | null; readonly url: string | null } {
  if (t.authorPictureUrl !== null || t.authorPictureFile !== null) return { file: t.authorPictureFile, url: t.authorPictureUrl };
  const above = reply.above;
  if (above !== undefined && same(above.authorLabel, t.label)) return { file: above.authorPictureFile, url: above.authorPictureUrl };
  return { file: null, url: null };
}

/**
 * The "Replying to" line: the accounts to name (at most two, X's way) and how many more; null when
 * there is no one to name (the post above is the parent and its account is the only one answered).
 */
export function replyingTo(reply: PostReply | undefined): { readonly named: readonly ReplyTo[]; readonly others: number } | null {
  if (reply === undefined) return null;
  const parent = reply.aboveIs === 'parent' ? reply.above : undefined;
  const shown = parent === undefined ? reply.to : reply.to.filter((t) => !same(t.label, parent.authorLabel));
  if (shown.length === 0) return null;
  return { named: shown.slice(0, NAMED_MAX), others: Math.max(0, shown.length - NAMED_MAX) };
}
