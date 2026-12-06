/**
 * A VIDEO'S OWN FILE LINK ON THIS SOURCE: whether a string is one worth keeping, and when it stops
 * loading, read from the link itself — no request.
 *
 * The gateway hands every video's file as a link the source has signed (gate.ts carries it onto
 * the stored post as `MediaRef.fileUri`). Measured 2026-12-06 on 87 links from search pages, a
 * creator's page and by-id reads, across six hosts: the path begins `/<32 hex>/<8 hex>/video/…`,
 * the eight hex digits are the Unix second the link stops loading (24 hours after a search or
 * creator-page read, 6 after a by-id read), and the 32 are the signature over it — a link with its
 * time changed answered 403. A plain GET with no cookie, referrer or agent returned the file.
 *
 * Separate from to-item.ts because the copier (services/project post-videos.ts) asks this of a
 * stored link, long after the payload it came in is gone, and must not pull the whole adapter in
 * to do it.
 *
 * What breaks if changed carelessly: a time read from a link that does not carry one. The copier
 * skips a link it believes dead without fetching it, so a wrong time read as past would leave
 * every video with no copy and nothing failing. A link of any other shape therefore has NO time
 * (null), and is tried.
 */

const SIGNED_PATH = /^\/[0-9a-f]{32}\/([0-9a-f]{8})\//;

/** The link as stored: a plain https one, or null. Anything else is not kept at all. */
export function fileLink(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const link = raw.trim();
  if (!link.startsWith('https://')) return null;
  try {
    return new URL(link).protocol === 'https:' ? link : null;
  } catch {
    return null;
  }
}

/** When a signed file link stops loading, in milliseconds; null for a link that does not say. */
export function fileLinkExpiresAtMs(link: string): number | null {
  let path: string;
  try {
    path = new URL(link).pathname;
  } catch {
    return null;
  }
  const m = SIGNED_PATH.exec(path);
  return m?.[1] === undefined ? null : Number.parseInt(m[1], 16) * 1_000;
}
