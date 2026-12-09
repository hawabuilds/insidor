/*
 * WHERE A POST LIVES ON ITS OWN SITE, so the X (or TikTok) button opens that exact post, not the
 * author's page or nothing. The owner, 2026-12-09: tapping X on the phone or "open on X" on desktop
 * must land on that particular post.
 *
 * The read's permalink is the truth when it came with the post. Without it the post's own id still
 * carries the site's number ('x:1999…', 'tiktok:7412…'), and x.com/i/status/<n> opens any post
 * whoever wrote it; a TikTok needs the handle in its path. Null when neither is known, so the caller
 * hides the link rather than sending someone to a page that is not the post.
 */
import type { Post } from "@/types/domain";

export function postLink(
  post: Post,
  handle: string | null | undefined,
): string | null {
  if (post.permalink && /^https:\/\//.test(post.permalink))
    return post.permalink;
  const m = /^(x|tiktok):(\d+)$/.exec(post.id);
  if (!m) return null;
  if (m[1] === "x") return `https://x.com/i/status/${m[2]}`;
  return handle ? `https://www.tiktok.com/@${handle}/video/${m[2]}` : null;
}
