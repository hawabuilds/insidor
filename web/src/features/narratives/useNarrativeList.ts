/*
 * ONE OF THE NARRATIVES TAB'S LISTS — New, Trending or Most viewed, in that order, as the post
 * feed (the owner, 2026-12-08) — in the read service's own order, and the mark under it that asks
 * for the next page when it comes near the screen (data/live/store.ts `loadMoreNarratives`).
 *
 * Its own file because the desktop list (NarrativesView.tsx) and the phone's (MobileNarrativeFeed.tsx)
 * are two layouts of the same list and must never order it differently. The order is the
 * service's; nothing here sorts by a number of ours.
 *
 * What breaks if changed carelessly: the mark is a callback ref, watched from the moment it is
 * drawn. Held in a plain ref read once in an effect, a list that first drew nothing would never
 * start watching (the bug hooks/useInfiniteSlice.ts describes).
 */
import { useEffect, useState } from 'react'
import { live, loadMoreNarratives, narrativesEnded, narrativesLoading, type NarrativeList } from '@/data/live'

export const NARRATIVE_LISTS: { value: NarrativeList; label: string }[] = [
  { value: 'new', label: 'New' },
  { value: 'trending', label: 'Trending' },
  { value: 'mostViewed', label: 'Most viewed' },
]

/** `drawnAll`: every row already loaded is on screen, so the next page is what the bottom needs. */
export function useNarrativeList(list: NarrativeList, drawnAll: boolean) {
  const [mark, moreRef] = useState<HTMLDivElement | null>(null)
  const [near, setNear] = useState(false)
  const [, redraw] = useState(0)
  const rev = live.moreRev
  const wantsMore = drawnAll && !narrativesEnded(list)

  useEffect(() => {
    if (!wantsMore || !mark || typeof IntersectionObserver === 'undefined') return setNear(false)
    const io = new IntersectionObserver((entries) => setNear(entries[0]?.isIntersecting === true), { rootMargin: '640px 0px' })
    io.observe(mark)
    return () => io.disconnect()
  }, [wantsMore, mark])

  useEffect(() => {
    if (!near || !wantsMore || narrativesLoading(list)) return
    let mounted = true
    void loadMoreNarratives(list).then(() => mounted && redraw((n) => n + 1))
    return () => {
      mounted = false
    }
  }, [near, wantsMore, list, rev])

  return { ids: live.narratives[list], wantsMore, moreRef }
}
