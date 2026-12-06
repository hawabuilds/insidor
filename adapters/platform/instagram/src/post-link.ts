/**
 * A pasted link on the picture-and-reel source: a post and its shortcode, an account, or null.
 *
 * Its own file, free of any client, because the coin-link step reads it whether or not the source
 * is live: a coin's link to a post here is recorded from this parser alone while the source is
 * off (runner work/coin-links.ts, its switched-off rule), and that record is what says whether
 * the source catches its coined posts early enough to pay for.
 *
 * ★ THE SHORTCODE IS THE ID. Every public link to a post carries it (`/p/`, `/reel/`, `/reels/`,
 * `/tv/`, with or without the account's name in front), the same post is the same shortcode
 * whichever of those forms is pasted, and the post is read back by it. The numeric media id
 * would need a request or a decoding we cannot check from a link alone.
 *
 * What breaks if changed carelessly: taking a path segment that is not a shortcode (`/explore/`,
 * `/stories/`, an account page) as a post would record a coin's link to an account as a post of
 * that name, and every reader of the links takes a row as the coin's post.
 */

export const SOURCE = 'instagram';

const HOST = /^(?:www\.|m\.)?instagram\.com$/i;
const POST_KINDS = new Set(['p', 'reel', 'reels', 'tv']);
const SHORTCODE = /^[A-Za-z0-9_-]{5,64}$/;
/* First path segments that are the site's own pages, never an account. */
const NOT_ACCOUNTS = new Set(['explore', 'stories', 'accounts', 'direct', 'about', 'legal', 'developer', 'p', 'reel', 'reels', 'tv', 's', 'share']);

export function parseLink(url: string): { readonly kind: 'post'; readonly sourceItemId: string; readonly handle?: string } | { readonly kind: 'account' } | null {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return null;
  }
  if (!HOST.test(u.hostname)) return null;
  const parts = u.pathname.split('/').filter((p) => p !== '');
  /* /p/CODE, /reel/CODE … or /handle/p/CODE, /handle/reel/CODE … */
  for (const at of [0, 1]) {
    const kind = parts[at];
    const code = parts[at + 1];
    if (kind !== undefined && POST_KINDS.has(kind.toLowerCase()) && code !== undefined && SHORTCODE.test(code)) {
      const handle = at === 1 ? parts[0] : undefined;
      return handle !== undefined && !NOT_ACCOUNTS.has(handle.toLowerCase()) ? { kind: 'post', sourceItemId: code, handle } : { kind: 'post', sourceItemId: code };
    }
  }
  return parts.length === 1 && parts[0] !== undefined && !NOT_ACCOUNTS.has(parts[0].toLowerCase()) ? { kind: 'account' } : null;
}

/** The link a person opens for one post. */
export function postLink(sourceItemId: string): string {
  return `https://www.instagram.com/p/${sourceItemId}/`;
}
