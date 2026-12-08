/*
 * Draws a long list a page at a time: `visibleCount` grows by `step` whenever the mark under the
 * list (`sentinelRef`) comes within 640px of the screen.
 *
 * ★ THE MARK IS WATCHED FROM THE MOMENT IT IS DRAWN. `sentinelRef` is a callback ref, so the
 *   watcher starts when the element appears, not only when the counts change. The first version
 *   held it in a plain ref, read once in an effect: a list that first drew skeletons (no mark yet)
 *   never started watching until the data happened to change, and on a phone the feed stopped at
 *   its first 18 posts.
 *
 * What breaks if changed carelessly: going back to a plain ref brings that bug back silently; the
 * list just ends.
 */
import { useCallback, useEffect, useState } from 'react'

export function useInfiniteSlice(total: number, resetKey: string, initial = 20, step = 20) {
  const [limit, setLimit] = useState(initial)
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  const sentinelRef = useCallback((node: HTMLDivElement | null) => setEl(node), [])

  useEffect(() => {
    setLimit(initial)
  }, [resetKey, initial])

  useEffect(() => {
    if (!el || limit >= total || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setLimit((cur) => Math.min(total, cur + step))
        }
      },
      { rootMargin: '640px 0px' },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [el, limit, total, step])

  return {
    visibleCount: Math.min(limit, total),
    hasMore: limit < total,
    sentinelRef,
  }
}
