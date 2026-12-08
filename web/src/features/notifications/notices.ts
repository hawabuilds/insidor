/*
 * THE MEMBER'S ALERTS IN THE SHAPE THE DESIGN'S STORE CARRIES (`Notification` in
 * types/domain.ts), for anything that still reads `useStore().notices`. The alerts themselves,
 * their states and the reads are session/alerts.ts; the Activity screens read that directly,
 * because this shape has no room for "could not read" or a row's picture.
 *
 * The design's six kinds are icons, not facts, so the service's kinds are grouped onto them
 * here and nowhere else. A kind the service adds later draws the plain alert icon rather than
 * breaking the list.
 *
 * What breaks if changed carelessly: `postId` / `tokenId` are only set from the link the service
 * wrote, never guessed from the text.
 */
import { useMemo } from 'react'
import { toast } from 'sonner'
import { alerts, useInbox, type Alert } from '@/session/alerts'
import type { Notification, NotificationKind } from '@/types/domain'

const KINDS: Record<string, NotificationKind> = {
  coin_matched: 'match',
  post_coin: 'match',
  watch_coin: 'match',
  watched_first_coin: 'match',
  starred_first_coin: 'match',
  narrative_coin: 'match',
  fyp_coin: 'match',
  fyp_proven: 'match',
  story_post: 'match',
  coin_launched: 'match',
  coin_picked: 'match',
  rising_post: 'discovery',
  blowing_up: 'discovery',
  narrative_promoted: 'discovery',
  starred_speed: 'tracked',
  starred_big_account: 'tracked',
  watchlist_multiple: 'tracked',
  holding_multiple: 'trade',
  holding_down: 'trade',
  graduating_soon: 'trade',
  graduated: 'trade',
  creator_buyers: 'trade',
}

export const noticeKind = (kind: string): NotificationKind => KINDS[kind] ?? 'alert'

const noticeOf = (a: Alert, now: number): Notification => ({
  id: a.id,
  kind: noticeKind(a.kind),
  title: a.title,
  body: a.body,
  minAgo: Math.max(0, (now - a.at) / 60_000),
  ...(a.target?.kind === 'post' ? { postId: a.target.id } : {}),
  ...(a.target?.kind === 'coin' ? { tokenId: a.target.id } : {}),
  unread: a.unread,
})

/** The alert list as the store's `notices`; empty when signed out or not yet read. */
export function useNotices(): Notification[] {
  const inbox = useInbox()
  return useMemo(() => {
    const now = Date.now()
    return inbox.alerts.map((a) => noticeOf(a, now))
  }, [inbox.alerts])
}

/** Mark everything read on the alert service, and say so only if it held. No undo: the service cannot un-read. */
export function markAllNoticesRead() {
  void alerts.markAllRead().then((why) => {
    if (why === null) toast.info('All notifications marked read', { id: 'notices-read', duration: 2200 })
    else toast.error("That wasn't marked read", { id: 'notices-read', description: why, duration: 3200 })
  })
}
