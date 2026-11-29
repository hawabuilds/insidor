/**
 * A KEY PERSON'S OWN POST NEEDS NO VIEWS (the owner, 2026-11-24, after @rajgokal's Jensen the White
 * post: 8k views, judged a yes, held off For You by the views bar while $JENSEN ran ~7x in twenty
 * minutes). When a person crypto traders watch — the founders in adapters/platform/x key-accounts.ts
 * `KEY_PEOPLE` — posts something the judge calls a meme, the post is the moment, before its views
 * can say so. This is the key-account SHARE route (rising.ts `byKeyShare`) for the account's own post.
 *
 * Only whether the post may skip the views bar is decided here. Everything else stays: the judge's
 * own yes (not the safety net, the viral exception or the late route's near-yes), the owner's
 * "Not a meme", held kinds, the six hours, the junk bar, variety and promotions (rising.ts).
 *
 * ★ A REPLY IS NOT THE MOMENT. A reply's words on X begin with the handles it answers ("@0xWenMoon
 * …"); over those 14 days the key accounts' yes replies were thanks and jokes under other people's
 * posts, at a few hundred views. A post that begins with a mention is taken as a reply and left to
 * the views bar.
 *
 * Its own file so the rule can be tested without the frame's database reads.
 *
 * What breaks if changed carelessly: matching KEY_ACCOUNTS here instead of KEY_PEOPLE puts every
 * brand promotion the judge passes on For You, unread.
 */

import { KEY_PEOPLE } from '@insidor/platform-x/key-accounts.ts';
import type { Policy } from '@insidor/contracts/policy.ts';

/** What the rule reads about one post. */
export interface KeyAuthorFacts {
  /** The author's handle as stored, with or without "@"; null when we hold none. */
  readonly handle: string | null;
  readonly body: string;
  /** The judge's own yes: passes, and not by the net, the viral exception or the late route's near-yes. */
  readonly ownYes: boolean;
}

/** Whether a reply: its words begin with a mention. Pure. */
export const looksLikeReply = (body: string): boolean => /^\s*@\w/.test(body);

/** Whether this post's own author lets it skip For You's views bar. Pure. */
export function keyAuthorLets(f: KeyAuthorFacts, policy: Policy, people: readonly string[] = KEY_PEOPLE): boolean {
  if (!policy.judge.resurface.keyAccountsOn || !f.ownYes || f.handle === null) return false;
  const handle = f.handle.trim().replace(/^@/, '').toLowerCase();
  return people.includes(handle) && !looksLikeReply(f.body);
}
