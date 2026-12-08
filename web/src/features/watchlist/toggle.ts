/*
 * A TAP ON A STAR, AND WHAT THE MEMBER IS TOLD ABOUT IT. The lists themselves are
 * session/watch.ts; this is only the words, kept apart so the store (StoreProvider) stays a
 * one-line caller and the wording lives beside the Watchlist screen.
 *
 * ★ "SAVED" IS SAID ONLY ONCE IT HOLDS. A post's star goes to the alert service; the star fills
 * at once but the toast waits for the answer, and a refusal is said with the service's own
 * reason (the star has then already been put back). A narrative or coin is kept in this browser
 * and holds at once.
 *
 * What breaks if changed carelessly: saying "saved" before the answer tells a member they will
 * be alerted about a post the service never recorded.
 */
import { toast } from 'sonner'
import { watchlist, type WatchKind } from '@/session/watch'

function put(kind: WatchKind, id: string, on: boolean, label: string) {
  const toastId = `watch-${kind}-${id}`
  void watchlist.set(kind, id, on).then((why) => {
    if (why !== null) {
      toast.error(on ? `${label} wasn't saved` : `${label} wasn't removed`, { id: toastId, description: why, duration: 3200 })
    } else if (on) {
      toast.success(`${label} saved to Watchlist`, { id: toastId, duration: 2200 })
    } else {
      toast.info(`${label} removed from Watchlist`, {
        id: toastId,
        duration: 3800,
        action: { label: 'Undo', onClick: () => put(kind, id, true, label) },
      })
    }
  })
}

/** Flip one star; `label` is what the toast calls the thing ("$TICKER", "Post", a narrative's title). */
export const toggleWatched = (kind: WatchKind, id: string, label: string) => put(kind, id, !watchlist.has(kind, id), label)
