import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUp } from 'lucide-react'
import { useStore } from '@/app/providers/StoreProvider'
import { useNav } from '@/app/router'
import { AssetIcon } from '@/components/ui/Icon'
import { Pills } from '@/components/ui/Pills'
import { EmptyState, LiveDot } from '@/components/ui/Primitives'
import { useInfiniteSlice } from '@/hooks/useInfiniteSlice'
import { useInitialLoad } from '@/hooks/useInitialLoad'
import { live, loadMore, moreEnded, moreLoading, wantDesktopColumns, type MoreKind } from '@/data/live'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { DESKTOP_STREAMS, MOBILE_STREAMS, postService, SOURCES } from '@/services/postService'
import type { SourceFilter, StreamKind } from '@/types/domain'
import { PostCard, PostSkeleton } from './PostCard'
import { useIsOwner, useOwnerState, useSavedCalls, withoutHidden } from '@/features/owner/ownerStore'

export function StreamList({
  stream,
  source,
  scrollRef,
  desktop = false,
}: {
  stream: StreamKind
  source: SourceFilter
  scrollRef: React.RefObject<HTMLDivElement | null>
  /** One of the desktop's three columns: its own reads for No coin and Just matched, and views today on Most viewed. */
  desktop?: boolean
}) {
  const { tick } = useStore()
  const nav = useNav()
  const settling = useInitialLoad()
  const [revealed, setRevealed] = useState(() => tick)
  const [scrolled, setScrolled] = useState(false)
  const pending = postService.getPendingArrivals(stream, source, tick, revealed)
  const desktopList = stream === 'unmatched' || stream === 'matched'

  /* Which of the service's lists this one continues from when its bottom is reached (data/live/store.ts `loadMore`). */
  const kind: MoreKind =
    stream === 'trending' ? 'trending' : stream === 'mostViewed' ? 'mostViewed' : stream === 'unmatched' ? 'arrivals' : stream === 'matched' ? 'matches' : 'feed'
  const moreRev = live.moreRev

  /* A post the owner called Not a meme leaves the list at once, before the projector catches up (features/owner). */
  const { hidden } = useOwnerState()
  const owner = useIsOwner()
  const list = useMemo(
    () => withoutHidden(postService.getStream(stream, source, revealed, revealed), hidden, (p) => p.id),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- moreRev: a page arrived, so the same stream now holds more
    [stream, source, revealed, moreRev, hidden],
  )

  /* The placeholder cards only while there is nothing to show: a list already in hand (this visit's, or
     the last open's kept in this browser) is drawn at once, never hidden behind a fake load. */
  const loading = settling && list.length === 0
  const { visibleCount, hasMore, sentinelRef } = useInfiniteSlice(list.length, `${stream}:${source}`, 18, 18)
  const visible = list.slice(0, visibleCount)
  /* The owner's saved coin calls on the cards in view, so each card says what was already said. */
  useSavedCalls('coin_match', visible.map((p) => p.id), owner)

  /*
   * ENDLESS SCROLL. Once everything already loaded is on screen, the mark under the list asks for
   * the next page whenever it is near the bottom of the scroller, and keeps asking while it stays
   * there (a page can bring nothing for this column, e.g. no matched posts), until the service
   * says the list is over. `moreRev` moves after every page, which is what runs this again.
   */
  /* A callback ref, so the mark is watched from the moment it is drawn (hooks/useInfiniteSlice.ts says why). */
  const [moreEl, moreRef] = useState<HTMLDivElement | null>(null)
  const [atBottom, setAtBottom] = useState(false)
  const [, redraw] = useState(0)
  const ended = moreEnded(kind)
  const wantsMore = !loading && !hasMore && !ended
  useEffect(() => {
    const el = moreEl
    if (!wantsMore || !el || typeof IntersectionObserver === 'undefined') return setAtBottom(false)
    const io = new IntersectionObserver((entries) => setAtBottom(entries[0]?.isIntersecting === true), { root: scrollRef.current, rootMargin: '640px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [wantsMore, scrollRef, moreEl])
  useEffect(() => {
    if (!atBottom || !wantsMore || moreLoading(kind)) return
    let mounted = true
    void loadMore(kind).then(() => mounted && redraw((n) => n + 1))
    return () => {
      mounted = false
    }
  }, [atBottom, wantsMore, kind, moreRev])

  return (
    <div className="relative min-h-0 flex-1">
      {pending.length > 0 && (
        <button
          onClick={() => (setRevealed(tick), scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' }))}
          className="absolute top-3 left-1/2 z-20 flex -translate-x-1/2 animate-pop-in items-center gap-2 rounded-pill bg-inverse px-4 py-2 text-12 leading-4 font-normal text-on-inverse transition-colors hover:bg-grey-0 lg:font-medium"
        >
          <ArrowUp className="size-3.5" strokeWidth={1.75} />
          {pending.length} new {stream === 'matched' ? (pending.length === 1 ? 'match' : 'matches') : pending.length === 1 ? 'post' : 'posts'}
        </button>
      )}
      <div
        aria-hidden
        className={`pointer-events-none absolute inset-x-0 top-px z-10 h-5 bg-gradient-to-b from-canvas to-transparent transition-opacity duration-150 ${
          scrolled ? 'opacity-90' : 'opacity-0'
        }`}
      />
      <div
        ref={scrollRef}
        onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 4)}
        className="scrollbar-thin h-full overflow-y-auto overscroll-contain border-t border-line"
      >
        {loading ? (
          [0, 1, 2].map((i) => <PostSkeleton key={i} variant={i} />)
        ) : visible.length ? (
          <>
            {visible.map((p) => (
              <PostCard
                key={p.id}
                post={p}
                isNew={desktopList ? tick - (live.desktop.arrived.get(p.id) ?? -9) < 3 : !!p.arrivesAt && tick - p.arrivesAt < 3}
                active={nav.route.postId === p.id}
                showMatchedTime={stream === 'matched'}
                match={desktop && stream === 'matched' ? postService.getMatch(p.id) : undefined}
                viewsToday={desktop && stream === 'mostViewed' ? postService.getViewsToday(p.id) : undefined}
              />
            ))}
            {hasMore && (
              <div ref={sentinelRef} aria-hidden>
                <PostSkeleton variant={1} />
              </div>
            )}
            {wantsMore && (
              <div ref={moreRef} aria-hidden>
                <PostSkeleton variant={2} />
              </div>
            )}
          </>
        ) : (
          <EmptyState icon={<AssetIcon name="gallery" size={32} />} title="No posts from this source yet" body="Try All to see every source." />
        )}
      </div>
    </div>
  )
}

function StreamColumn({ stream }: { stream: (typeof DESKTOP_STREAMS)[number] }) {
  const { tick, prefs } = useStore()
  const isWideDesktop = useMediaQuery('(min-width: 1280px)')
  const [source, setSource] = useState<SourceFilter>(prefs.defaultFeedSource)
  const activeSource: SourceFilter = isWideDesktop ? source : prefs.defaultFeedSource
  const ref = useRef<HTMLDivElement>(null)
  const isUnmatched = stream.value === 'unmatched'
  const unmatchedCount = isUnmatched ? postService.getStream('unmatched', activeSource, tick).length : null
  return (
    <section className="flex min-h-0 min-w-0 flex-col gap-4 overflow-hidden rounded-panel border border-line bg-canvas">
      <header className="flex items-center justify-between gap-2 px-4 pt-4">
        <div className="flex min-w-0 items-center gap-2" title={stream.hint}>
          <h2 className="truncate text-18 font-medium text-fg">{stream.label}</h2>
          {isUnmatched && <span className="inline-block w-7 shrink-0 text-center text-14 font-medium text-fg-3 tabular-nums">{unmatchedCount}</span>}
          {isUnmatched && <LiveDot />}
        </div>
        {isWideDesktop && <Pills items={SOURCES} value={source} onChange={setSource} />}
      </header>
      <StreamList stream={stream.value} source={activeSource} scrollRef={ref} desktop />
    </section>
  )
}

export function PostsDesktop() {
  /* No coin and Just matched have their own reads, asked only while these columns are on screen (data/live/store.ts). */
  useEffect(() => {
    wantDesktopColumns(true)
    return () => wantDesktopColumns(false)
  }, [])
  return (
    <div className="grid h-full grid-cols-3 gap-4">
      {DESKTOP_STREAMS.map((s) => (
        <StreamColumn key={s.value} stream={s} />
      ))}
    </div>
  )
}

export function PostsMobile() {
  const { prefs } = useStore()
  const [stream, setStream] = useState<StreamKind>('new')
  const source = prefs.defaultFeedSource
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onTop = () => ref.current?.scrollTo({ top: 0, behavior: 'smooth' })
    window.addEventListener('insidor:scroll-top', onTop)
    return () => window.removeEventListener('insidor:scroll-top', onTop)
  }, [])

  return (
    <div className="flex h-full flex-col md:mx-auto md:w-full md:max-w-[680px]">
      {/* Home's bar already carries the wordmark, so the feed starts with its tabs, as X's does. */}
      <header className="flex items-center gap-2 px-4 pt-1 pb-3.5">
        <div className="scrollbar-none flex min-w-0 items-center overflow-x-auto">
          <Pills
            items={MOBILE_STREAMS.map((s) => ({ value: s.value, label: s.label, title: s.hint }))}
            value={stream}
            onChange={setStream}
          />
        </div>
      </header>
      <StreamList key={stream} stream={stream} source={source} scrollRef={ref} />
    </div>
  )
}
