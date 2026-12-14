import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, Check, ChevronLeft, ChevronRight, Copy, Expand, Play, Star, Timer, X } from 'lucide-react'
import type { HoverPoint } from 'liveline'
import { toast } from 'sonner'
import { useLiveMcap, useLiveViews, useStore } from '@/app/providers/StoreProvider'
import { useNav } from '@/app/router'
import { Avatar, Change, CoinImage, NarrativeThumb } from '@/components/shared/Avatar'
import { CoinStatus } from '@/components/shared/CoinBadges'
import { CombinedViewsChart } from '@/components/shared/LineChart'
import { BlurImage } from '@/components/ui/BlurImage'
import { Button, IconButton } from '@/components/ui/Button'
import { AssetIcon, PlatformIcon } from '@/components/ui/Icon'
import { Pills } from '@/components/ui/Pills'
import { EmptyState, LiveDot, LiveNum, Skeleton } from '@/components/ui/Primitives'
import { Reveal } from '@/components/shared/Reveal'
import { usePrepared } from '@/hooks/usePrepared'
import { prefetchKey } from '@/lib/prefetch'
import { Spinner } from '@/components/ui/Spinner'
import { Squircle } from '@/components/ui/Squircle'
import { formatUnixClock, prepareNarrative, type ViewsRange } from '@/data/live'
import { BuyButton, CoinFooter, EngagementRow, PostHeader } from '@/features/posts/PostCard'
import { usePushTransition } from '@/hooks/useEdgeSwipeBack'
import { useInfiniteSlice } from '@/hooks/useInfiniteSlice'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { cap, ago, compact, pct, sol, usd } from '@/lib/format'
import { narrativeService, type NarrativeMediaItem } from '@/services/narrativeService'
import { postService, SOURCES } from '@/services/postService'
import type { Post, SourceFilter, Token } from '@/types/domain'
import { MobileNarrativeFeed } from './MobileNarrativeFeed'
import { PostText } from '@/features/posts/PostText'
import { AUTO_BUY_OPEN } from '@/lib/features'
import type { NarrativeList } from '@/data/live'
import { NARRATIVE_LISTS, useNarrativeList } from './useNarrativeList'
import { useIsOwner } from '@/features/owner/ownerStore'
import { NotANarrativeButton, useHiddenNarratives } from '@/features/owner/OwnerNarrative'
import { VideoMark } from '@/features/posts/VideoMark'

type NarrativeSort = NarrativeList
type PostSort = 'views' | 'newest' | 'matched'

function NarrativeList({
  selected,
  onSelect,
}: {
  selected?: string
  onSelect: (id: string) => void
}) {
  const { tick, isWatched, ruleFor } = useStore()
  const isWideDesktop = useMediaQuery('(min-width: 1280px)')
  const [sort, setSort] = useState<NarrativeSort>('new')
  const [source, setSource] = useState<SourceFilter>('all')
  const activeSource: SourceFilter = isWideDesktop ? source : 'all'

  /* The service's own order for the chosen list (useNarrativeList.ts); the source filter only leaves rows out. */
  const [drawnAll, setDrawnAll] = useState(false)
  const list = useNarrativeList(sort, drawnAll)
  /* A narrative the owner called Not a narrative leaves the list at once (features/owner/OwnerNarrative.tsx). */
  const { hidden: hiddenNarratives } = useHiddenNarratives()
  const rows = list.ids
    .filter((id) => !hiddenNarratives.has(id))
    .map((id) => narrativeService.getStats(id, tick))
    .filter((s) => (activeSource === 'all' ? true : activeSource === 'x' ? s.onX : s.onTiktok))

  const totalViews = rows.reduce((sum, r) => sum + (r.views ?? 0), 0)
  const { visibleCount, hasMore, sentinelRef } = useInfiniteSlice(rows.length, `${sort}:${activeSource}`, 16, 16)
  const visibleRows = rows.slice(0, visibleCount)
  useEffect(() => setDrawnAll(!hasMore), [hasMore])
  const listScrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onTop = () => listScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
    window.addEventListener('insidor:scroll-top', onTop)
    return () => window.removeEventListener('insidor:scroll-top', onTop)
  }, [])

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col md:mx-auto md:w-full md:max-w-[720px] lg:max-w-none">
      <div className="flex flex-col gap-2 px-4 pt-2.5 pb-3 lg:gap-2.5 lg:pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="ios-title-1 cap-trim font-semibold text-fg lg:text-18 lg:leading-6 lg:font-medium lg:tracking-normal">Narratives</h2>
            <LiveDot />
          </div>
          <Pills
            items={NARRATIVE_LISTS}
            value={sort}
            onChange={setSort}
          />
        </div>
        <div className="hidden items-center justify-between gap-2 md:flex">
          {isWideDesktop && <Pills items={SOURCES} value={source} onChange={setSource} />}
          <span className="ios-footnote truncate whitespace-nowrap text-fg-3 lg:text-12 lg:leading-4 lg:tracking-normal">
            {rows.length} active · {compact(totalViews)} views
          </span>
        </div>
      </div>

      <div ref={listScrollRef} className="scrollbar-thin min-h-0 flex-1 overflow-y-auto overscroll-contain border-t border-line">
        {rows.length === 0 ? (
          <EmptyState
            icon={<AssetIcon name="layers" size={28} />}
            title="No narratives from this source"
            body="Switch back to All to see every active meme narrative."
            action={
              <Button variant="secondary" size="sm" onClick={() => setSource('all')}>
                Show all
              </Button>
            }
          />
        ) : (
          <>
            {visibleRows.map(({ narrative, postCount, views, topCoin, cover, onX, onTiktok }) => {
              const rule = ruleFor('narrative', narrative.id)
              const active = selected === narrative.id
              return (
                <button
                  key={narrative.id}
                  type="button"
                  data-prefetch={prefetchKey('story', narrative.id)} onClick={() => onSelect(narrative.id)}
                  className={`group relative flex w-full items-start gap-3 border-b border-line p-3 text-left transition-colors duration-100 last:border-b-0 min-[360px]:gap-3.5 min-[360px]:p-3.5 sm:p-4 ${
                    active ? 'bg-surface' : 'hover:bg-surface-hover active:bg-surface'
                  }`}
                >
                  {active && <span aria-hidden className="absolute inset-y-0 left-0 w-0.5 bg-accent" />}

                  <NarrativeThumb media={cover?.media} size={72} active={active} />

                  <div className="flex min-h-[72px] min-w-0 flex-1 flex-col justify-between py-0.5">
                    <div className="flex flex-col gap-1 lg:gap-1.5">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="ios-callout truncate font-normal text-fg lg:text-14 lg:leading-4 lg:font-medium lg:tracking-normal">{narrative.title}</span>
                        {isWatched('narratives', narrative.id) && (
                          <Star className="size-3 shrink-0 fill-accent text-accent" strokeWidth={1.5} />
                        )}
                        {rule && (
                          <span
                            title={rule.paused ? 'Auto buy paused' : 'Auto buy armed'}
                            className={`ios-caption-2 inline-flex h-[19px] shrink-0 items-center justify-center gap-1 rounded-pill px-2 font-normal whitespace-nowrap lg:h-[18px] lg:text-10 lg:tracking-normal ${
                              rule.paused ? 'bg-raised text-fg-3' : 'bg-inverse text-on-inverse'
                            }`}
                          >
                            <Timer className="size-2.5 shrink-0" strokeWidth={1.6} />
                            <span className="cap-trim">{rule.paused ? 'Paused' : 'Auto buy'}</span>
                          </span>
                        )}
                      </div>
                      <span className="ios-footnote truncate text-fg-3 lg:text-12 lg:leading-4 lg:tracking-normal">{narrative.summary}</span>
                    </div>

                    <div className="flex items-center justify-between gap-1.5 min-[360px]:gap-2">
                      <div className="ios-footnote flex min-w-0 items-center gap-1.5 whitespace-nowrap text-fg-4 min-[360px]:gap-2 lg:text-12 lg:leading-4 lg:text-fg-5 lg:tracking-normal">
                        <span>
                          {compact(postCount)} {postCount === 1 ? 'post' : 'posts'}
                        </span>
                        <span className="inline-flex items-center gap-1 text-fg-4 min-[360px]:gap-1.5">
                          {onX && <PlatformIcon platform="x" size={9} className="text-current" />}
                          {onTiktok && <PlatformIcon platform="tiktok" size={9} className="text-current" />}
                        </span>
                        {topCoin ? (
                          <span className="ios-caption-2 inline-flex h-[19px] min-w-0 items-center justify-center gap-1 rounded-pill bg-raised px-1.5 font-normal text-fg-2 min-[360px]:px-2 lg:h-[18px] lg:text-10 lg:tracking-normal">
                            <span className="cap-trim truncate">${topCoin.ticker}</span>
                            <span className="cap-trim hidden text-fg-4 sm:inline lg:hidden xl:inline">{cap(topCoin.mcap)}</span>
                          </span>
                        ) : (
                          <span className="ios-caption-2 text-fg-5 lg:text-10 lg:leading-3 lg:tracking-normal">No coin</span>
                        )}
                      </div>

                      <span className="ios-footnote shrink-0 text-right whitespace-nowrap tabular-nums min-[380px]:w-[96px] lg:w-[88px] lg:text-12 lg:leading-4 lg:tracking-normal">
                        <LiveNum align="right" className="font-normal text-fg lg:font-medium">
                          {compact(views)}
                        </LiveNum>{' '}
                        <span className="text-fg-3">Views</span>
                      </span>
                    </div>
                  </div>
                </button>
              )
            })}
            {hasMore && (
              <div ref={sentinelRef} className="flex items-center justify-center py-5 text-fg-4" aria-hidden>
                <Spinner size={16} />
              </div>
            )}
            {!hasMore && list.wantsMore && (
              <div ref={list.moreRef} className="flex items-center justify-center py-5 text-fg-4" aria-hidden>
                <Spinner size={16} />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

function CoinLine({ token, kind }: { token: Token; kind: 'matched' | 'story' }) {
  const nav = useNav()
  const mcap = useLiveMcap(token)
  return (
    <div className="flex items-center justify-between gap-3">
      <button type="button" data-prefetch={prefetchKey('coin', token.id)} onClick={() => nav.openToken(token.id)} className="group flex min-w-0 items-center gap-2.5 text-left">
        <CoinImage token={token} size={32} />
        <span className="flex min-w-0 flex-col gap-0.5 text-12">
          <span className="flex items-center gap-1.5 text-fg">
            <span className="truncate font-normal transition-colors group-hover:text-grey-0 lg:font-medium">${token.ticker}</span>
            <CoinStatus kind={kind} minimal />
          </span>
          <span className="flex items-center gap-2 text-fg-3">
            <LiveNum>{`${cap(mcap)} MC`}</LiveNum>
            <Change value={token.change24h} />
          </span>
        </span>
      </button>
      <BuyButton token={token} />
    </div>
  )
}

function NarrativePostCard({
  post,
  totalViews,
  isLead,
  isFirst,
  active,
  onPreviewMedia,
}: {
  post: Post
  totalViews: number | null
  isLead: boolean
  isFirst: boolean
  active: boolean
  onPreviewMedia: (item: NarrativeMediaItem) => void
}) {
  const nav = useNav()
  const views = useLiveViews(post)
  const account = postService.getAccountById(post.accountId)
  const sharePct = totalViews !== null && totalViews > 0 ? Math.max(1, Math.round((views / totalViews) * 100)) : 0

  return (
    <Squircle
      cornerRadius={24}
      desktopCornerRadius={12}
      cornerSmoothing={0.6}
      stroke="var(--color-line)"
      strokePosition="inside"
      wrapperClassName="h-full"
      className="h-full overflow-hidden"
    >
      <article
        onClick={() => nav.openPost(post.id)}
        className={`group relative flex h-full cursor-pointer flex-col justify-between gap-4 p-4 transition-colors duration-100 ${
          active ? 'bg-surface' : 'bg-canvas hover:bg-surface-hover'
        }`}
      >
      {active && <span aria-hidden className="absolute inset-y-0 left-0 w-0.5 bg-accent" />}
      <div className="flex flex-col gap-3">
        <div className="flex items-start gap-3">
          <Avatar account={account} size={32} />
          <div className="min-w-0 flex-1">
            <PostHeader post={post} />
            <div className="mt-1 flex flex-wrap items-center gap-2 text-10 tabular-nums">
              <span className="text-fg-4">{sharePct}% of views</span>
              {isLead ? (
                <span className="inline-flex h-[18px] items-center justify-center rounded-pill bg-accent/15 px-2 font-normal text-accent-text">
                  <span className="cap-trim">Top post</span>
                </span>
              ) : isFirst ? (
                <span className="inline-flex h-[18px] items-center justify-center rounded-pill bg-raised px-2 font-normal text-fg-2">
                  <span className="cap-trim">First post</span>
                </span>
              ) : null}
            </div>
          </div>
        </div>

        <PostText post={post} className="ios-subhead text-pretty text-fg lg:text-12 lg:leading-[1.45] lg:tracking-normal" />

        {post.media && (
          <div className="relative aspect-[16/10] w-full overflow-hidden rounded-media bg-surface ring-1 ring-inset ring-line">
            <BlurImage
              src={post.media.src}
              className="absolute inset-0 size-full object-cover group-hover:scale-[1.02]"
            />
            <VideoMark video={post.video} isVideo={post.media.kind === 'video'} markClass="right-2 bottom-2 size-6" />
            <button
              type="button"
              aria-label="Inspect meme image"
              onClick={(e) => {
                e.stopPropagation()
                onPreviewMedia({
                  id: post.id,
                  postId: post.id,
                  media: post.media!,
                  views,
                  text: post.text,
                  handle: account.handle,
                  name: account.name,
                  platform: account.platform,
                })
              }}
              className="absolute top-2 right-2 inline-flex size-7 items-center justify-center rounded-full bg-black/70 text-fg-2 opacity-0 ring-1 ring-inset ring-white/10 transition-[opacity,color,background-color] duration-150 group-hover:opacity-100 hover:bg-black/90 hover:text-fg focus-visible:opacity-100"
            >
              <Expand className="size-3.5" strokeWidth={1.6} />
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-3">
        <EngagementRow post={post} />
        <div className="border-t border-line pt-3">
          <CoinFooter post={post} />
        </div>
      </div>
      </article>
    </Squircle>
  )
}

function MemeCarousel({
  items,
  onSelect,
}: {
  items: NarrativeMediaItem[]
  onSelect: (index: number) => void
}) {
  const railRef = useRef<HTMLDivElement>(null)
  const [canLeft, setCanLeft] = useState(false)
  const [canRight, setCanRight] = useState(false)

  const syncScroll = useCallback(() => {
    const el = railRef.current
    if (!el) return
    setCanLeft(el.scrollLeft > 4)
    setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4)
  }, [])

  useEffect(() => {
    syncScroll()
    const el = railRef.current
    if (!el) return
    const ro = new ResizeObserver(syncScroll)
    ro.observe(el)
    return () => ro.disconnect()
  }, [items.length, syncScroll])

  const nudge = (dir: -1 | 1) => {
    const el = railRef.current
    if (!el) return
    el.scrollBy({ left: dir * Math.max(300, Math.round(el.clientWidth * 0.72)), behavior: 'smooth' })
  }

  if (items.length === 0) return null

  return (
    <div className="group/carousel relative mt-4 -mx-4 lg:-mx-5">
      <div
        ref={railRef}
        onScroll={syncScroll}
        className="scrollbar-none flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 lg:scroll-px-5 lg:px-5"
      >
        {items.map((item, idx) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelect(idx)}
            aria-label={`View meme ${idx + 1} by @${item.handle}`}
            className="group/tile relative aspect-[16/10] w-[264px] shrink-0 snap-start overflow-hidden rounded-media bg-surface text-left ring-1 ring-inset ring-line transition-[transform,box-shadow] duration-200 hover:ring-line-strong active:scale-[0.985] sm:w-[296px] lg:w-[312px]"
          >
            <BlurImage
              src={item.media.src}
              loading={idx < 4 ? 'eager' : 'lazy'}
              className="absolute inset-0 size-full object-cover group-hover/tile:scale-[1.04]"
            />
            <VideoMark video={postService.getById(item.postId)?.video} isVideo={item.media.kind === 'video'} markClass="right-2 bottom-2 size-6" />
          </button>
        ))}
      </div>

      {canLeft && (
        <div className="pointer-events-none absolute inset-y-0 left-0 hidden items-center bg-gradient-to-r from-canvas via-canvas/70 to-transparent pr-6 pl-2 md:flex">
          <button
            type="button"
            aria-label="Scroll memes left"
            onClick={() => nudge(-1)}
            className="pointer-events-auto inline-flex size-8 items-center justify-center rounded-full bg-raised/95 text-fg ring-1 ring-inset ring-line-strong transition-[background-color,transform] duration-150 hover:bg-raised-hover active:scale-[0.94]"
          >
            <ChevronLeft className="size-4" strokeWidth={1.75} />
          </button>
        </div>
      )}

      {canRight && (
        <div className="pointer-events-none absolute inset-y-0 right-0 hidden items-center bg-gradient-to-l from-canvas via-canvas/70 to-transparent pr-2 pl-6 md:flex">
          <button
            type="button"
            aria-label="Scroll memes right"
            onClick={() => nudge(1)}
            className="pointer-events-auto inline-flex size-8 items-center justify-center rounded-full bg-raised/95 text-fg ring-1 ring-inset ring-line-strong transition-[background-color,transform] duration-150 hover:bg-raised-hover active:scale-[0.94]"
          >
            <ChevronRight className="size-4" strokeWidth={1.75} />
          </button>
        </div>
      )}
    </div>
  )
}

function MediaLightbox({
  items,
  index,
  onChangeIndex,
  onClose,
}: {
  items: NarrativeMediaItem[]
  index: number | null
  onChangeIndex: (next: number) => void
  onClose: () => void
}) {
  const item = index !== null ? items[index] : null
  const canNav = items.length > 1 && index !== null

  useEffect(() => {
    if (index === null) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      } else if (e.key === 'ArrowRight' && items.length > 1) {
        e.preventDefault()
        onChangeIndex((index + 1) % items.length)
      } else if (e.key === 'ArrowLeft' && items.length > 1) {
        e.preventDefault()
        onChangeIndex((index - 1 + items.length) % items.length)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [index, items.length, onChangeIndex, onClose])

  if (!item || index === null) return null

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Meme preview"
      onClick={onClose}
      className="fixed inset-0 z-50 flex animate-fade-in items-center justify-center bg-black/92 p-4 backdrop-blur-sm sm:p-10"
    >
      <IconButton
        label="Close"
        size={44}
        onClick={(e) => {
          e.stopPropagation()
          onClose()
        }}
        className="fixed top-4 right-4 z-10 text-fg lg:top-5 lg:right-5 lg:!size-10 lg:bg-raised/90 lg:ring-1 lg:ring-inset lg:ring-line-strong lg:hover:bg-raised-hover"
      >
        <X className="size-6 lg:size-4" strokeWidth={1.75} />
      </IconButton>

      {canNav && (
        <button
          type="button"
          aria-label="Previous meme"
          onClick={(e) => {
            e.stopPropagation()
            onChangeIndex((index - 1 + items.length) % items.length)
          }}
          className="fixed left-2 z-10 inline-flex size-11 items-center justify-center rounded-full text-fg transition-[background-color,transform] duration-150 active:scale-[0.94] lg:left-6 lg:size-10 lg:bg-raised/90 lg:ring-1 lg:ring-inset lg:ring-line-strong lg:hover:bg-raised-hover"
        >
          <ChevronLeft className="size-6 lg:size-5" strokeWidth={1.75} />
        </button>
      )}

      <img
        src={item.media.src}
        alt=""
        onClick={(e) => e.stopPropagation()}
        className="max-h-[88dvh] max-w-[92vw] rounded-panel object-contain shadow-[0_24px_80px_rgba(0,0,0,0.85)]"
        draggable={false}
      />

      {canNav && (
        <button
          type="button"
          aria-label="Next meme"
          onClick={(e) => {
            e.stopPropagation()
            onChangeIndex((index + 1) % items.length)
          }}
          className="fixed right-2 z-10 inline-flex size-11 items-center justify-center rounded-full text-fg transition-[background-color,transform] duration-150 active:scale-[0.94] lg:right-6 lg:size-10 lg:bg-raised/90 lg:ring-1 lg:ring-inset lg:ring-line-strong lg:hover:bg-raised-hover"
        >
          <ChevronRight className="size-6 lg:size-5" strokeWidth={1.75} />
        </button>
      )}
    </div>
  )
}

/**
 * ★ A NARRATIVE'S PAGE DRAWS ONCE, WHOLE (the owner, 2026-12-12). Its members, coins and views line land before
 * the page is shown, pictures in view included; its shape meanwhile, for at most 2.5 s.
 */
export function NarrativeDetail({ id, onBack }: { id: string; onBack?: () => void }) {
  const ready = usePrepared(prefetchKey('story', id), () => prepareNarrative(id))
  return (
    <Reveal ready={ready} className="h-full" placeholder={<NarrativePlaceholder onBack={onBack} />}>
      <NarrativeDetailBody id={id} onBack={onBack} />
    </Reveal>
  )
}

function NarrativePlaceholder({ onBack }: { onBack?: () => void }) {
  return (
    <div className={`h-full overflow-hidden ${onBack ? 'bg-canvas' : ''}`} aria-busy>
      {onBack && (
        <div className="glass-bar flex items-center border-b border-white/[0.08] px-4 py-1.5 md:px-5">
          <IconButton label="Back" size={44} className="-ml-2.5 shrink-0 text-fg" onClick={onBack}>
            <ArrowLeft className="size-5" strokeWidth={1.75} />
          </IconButton>
        </div>
      )}
      <div className="flex flex-col gap-4 p-5">
        <div className="flex items-center gap-3">
          <Skeleton className="size-14 shrink-0 rounded-coin" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-3 w-28" />
          </div>
        </div>
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    </div>
  )
}

function NarrativeDetailBody({ id, onBack }: { id: string; onBack?: () => void }) {
  const { tick, isWatched, toggleWatch, ruleFor, ensureWallet } = useStore()
  const owner = useIsOwner()
  const isWideDesktop = useMediaQuery('(min-width: 1280px)')
  const nav = useNav()
  const { narrative, posts, postCount, views, matched, story, allCoins, lead, firstPost, onX, onTiktok, creatorCount } =
    narrativeService.getStats(id, tick)
  /* The narrative's own reads (its members, coins and whole views line) start when its page opens. */
  useEffect(() => {
    narrativeService.open(id)
    const again = window.setInterval(() => narrativeService.open(id), 60_000)
    return () => window.clearInterval(again)
  }, [id])
  const carouselMemes = narrativeService.getCarouselMemes(id, tick, 10)

  const [range, setRange] = useState<ViewsRange>('all')
  const [hover, setHover] = useState<HoverPoint | null>(null)
  const [postSort, setPostSort] = useState<PostSort>('views')
  const [postSource, setPostSource] = useState<SourceFilter>('all')
  const activePostSource: SourceFilter = isWideDesktop ? postSource : 'all'
  const [showAllCoins, setShowAllCoins] = useState(false)
  const [shared, setShared] = useState(false)
  const [detailScrolled, setDetailScrolled] = useState(false)
  const [lightboxState, setLightboxState] = useState<{ items: NarrativeMediaItem[]; index: number } | null>(null)
  const push = usePushTransition(onBack)

  const watched = isWatched('narratives', id)
  const rule = ruleFor('narrative', id)
  /* Views gained in the last 24 hours, as the read service counts them: a count, not a percentage. */
  const viewsGained = narrative.viewsGained24h
  const viewsChangeCls = viewsGained !== null && viewsGained > 0 ? 'bg-up-soft text-up' : 'bg-raised text-fg-3'

  const coinEntries: { token: Token; kind: 'story' | 'matched' }[] = [
    ...story.map((token) => ({ token, kind: 'story' as const })),
    ...matched.map((token) => ({ token, kind: 'matched' as const })),
  ]
  const visibleCoins = showAllCoins ? coinEntries : coinEntries.slice(0, 3)

  const filteredPosts = posts
    .filter((p) => (activePostSource === 'all' ? true : postService.getAccountById(p.accountId).platform === activePostSource))
    .filter((p) => (postSort === 'matched' ? Boolean(p.tokenId) : true))
    .sort((a, b) => (postSort === 'newest' ? a.postedMin - b.postedMin : b.views - a.views))

  const shareNarrative = () => {
    /* This site's own address and its own path for a narrative (app/router.tsx), whichever host serves it. */
    navigator.clipboard?.writeText(`${window.location.origin}/narratives/${narrative.id}`).catch(() => {})
    setShared(true)
    toast.info('Narrative link copied', { id: 'copy-narrative', duration: 1800 })
    window.setTimeout(() => setShared(false), 1400)
  }

  return (
    <>
      {onBack && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 z-10 bg-black/55"
          style={push.scrimStyle}
        />
      )}
      <div
        {...push.handlers}
        style={push.panelStyle}
        onScroll={(e) => setDetailScrolled(e.currentTarget.scrollTop > 64)}
        className={`scrollbar-thin h-full overflow-y-auto overscroll-contain ${
          onBack ? 'relative z-20 bg-canvas shadow-[-16px_0_40px_rgba(0,0,0,0.65)]' : ''
        }`}
      >
        {onBack && (
          <div className="glass-bar sticky top-0 z-20 flex items-center justify-between gap-2 border-b border-white/[0.08] px-4 py-1.5 md:px-5">
            <IconButton label="Back" size={44} className="-ml-2.5 shrink-0 text-fg" onClick={push.dismiss}>
              <ArrowLeft className="size-5" strokeWidth={1.75} />
            </IconButton>
            <span
              className={`min-w-0 flex-1 truncate text-center text-12 font-normal text-fg transition-opacity duration-200 ${
                detailScrolled ? 'opacity-100' : 'pointer-events-none opacity-0'
              }`}
            >
              {narrative.title}
            </span>
            <div className="-mr-2 flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                aria-label="Copy link"
                onClick={shareNarrative}
                className="inline-flex size-11 items-center justify-center text-fg transition-transform duration-150 active:scale-[0.92]"
              >
                {shared ? <Check className="size-5 shrink-0 text-up" strokeWidth={2} /> : <Copy className="size-5 shrink-0" strokeWidth={1.7} />}
              </button>
              <button
                type="button"
                aria-label={watched ? 'Remove from Watchlist' : 'Save to Watchlist'}
                aria-pressed={watched}
                onClick={() => toggleWatch('narratives', id)}
                className="inline-flex size-11 items-center justify-center text-fg transition-transform duration-150 active:scale-[0.92]"
              >
                <Star className={`size-5 shrink-0 ${watched ? 'animate-pop-tap fill-accent text-accent' : ''}`} strokeWidth={1.7} />
              </button>
            </div>
          </div>
        )}

        <div className="md:mx-auto md:w-full md:max-w-[760px] lg:max-w-none">
        <section className="p-4 lg:p-5">

          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 flex-1">
              <h1
                className="ios-title-1 font-semibold text-fg lg:text-24 lg:leading-[1.15] lg:font-medium lg:tracking-normal"
                style={{ viewTransitionName: `narrative-title-${narrative.id}` } as React.CSSProperties}
              >
                {narrative.title}
              </h1>
              <p className="ios-subhead mt-1.5 text-fg-3 lg:text-12 lg:leading-[1.45] lg:tracking-normal">{narrative.summary}</p>
              <div className="ios-footnote mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-fg-3 lg:text-12 lg:leading-4 lg:tracking-normal">
                <span>
                  {postCount.toLocaleString('en-US')} {postCount === 1 ? 'post' : 'posts'}
                </span>
                {creatorCount !== null && (
                  <>
                    <span aria-hidden>·</span>
                    <span>
                      {creatorCount.toLocaleString('en-US')} {creatorCount === 1 ? 'account' : 'accounts'}
                    </span>
                  </>
                )}
                {onX && (
                  <>
                    <span aria-hidden>·</span>
                    <PlatformIcon platform="x" size={10} className="text-current" />
                  </>
                )}
                {onTiktok && (
                  <>
                    <span aria-hidden>·</span>
                    <PlatformIcon platform="tiktok" size={10} className="text-current" />
                  </>
                )}
                <span aria-hidden>·</span>
                <span>First seen {ago(narrative.firstSeenMin)} ago</span>
              </div>
            </div>

            {!onBack && (
              <div className="flex shrink-0 items-center gap-1.5">
                {owner && <NotANarrativeButton storyId={id} />}
                <button
                  type="button"
                  aria-label="Copy link"
                  onClick={shareNarrative}
                  className={`inline-flex items-center gap-2 rounded-pill bg-raised px-4 py-2 text-12 leading-4 font-normal whitespace-nowrap transition-[background-color,color,transform] duration-150 hover:bg-raised-hover active:scale-[0.96] ${
                    shared ? 'text-fg' : 'text-fg-2 hover:text-fg'
                  }`}
                >
                  {shared ? <Check className="size-3.5 shrink-0 text-up" strokeWidth={2} /> : <Copy className="size-3.5 shrink-0" strokeWidth={1.6} />}
                  <span>{shared ? 'Copied' : 'Copy link'}</span>
                </button>
                <button
                  type="button"
                  aria-label={watched ? 'Remove from Watchlist' : 'Save to Watchlist'}
                  aria-pressed={watched}
                  onClick={() => toggleWatch('narratives', id)}
                  className={`inline-flex items-center gap-2 rounded-pill bg-raised px-4 py-2 text-12 leading-4 font-normal whitespace-nowrap transition-[background-color,color,transform] duration-150 hover:bg-raised-hover active:scale-[0.96] ${
                    watched ? 'text-fg' : 'text-fg-2 hover:text-fg'
                  }`}
                >
                  <Star className={`size-3.5 shrink-0 ${watched ? 'fill-accent text-accent' : ''}`} strokeWidth={1.6} />
                  <span>{watched ? 'Saved' : 'Save'}</span>
                </button>
              </div>
            )}
          </div>

          <MemeCarousel
            items={carouselMemes}
            onSelect={(index) => setLightboxState({ items: carouselMemes, index })}
          />
        </section>

        <section className="grid grid-cols-1 border-t border-line xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          <div className="p-4 lg:p-5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-12 text-fg-3">{hover !== null ? formatUnixClock(hover.time, true) : 'Combined views over time'}</div>
                <div className="mt-1.5 flex items-center gap-2 tabular-nums">
                  <span className="text-18 font-normal leading-none text-fg lg:font-medium">
                    {compact(hover !== null ? hover.value : views, 2)}
                  </span>
                  <span className={`inline-flex h-[18px] items-center justify-center rounded-pill px-2 text-10 font-normal whitespace-nowrap ${viewsChangeCls}`}>
                    <span className="cap-trim">{viewsGained === null ? '— 24h' : `+${compact(viewsGained)} 24h`}</span>
                  </span>
                </div>
              </div>
              <Pills
                items={[
                  { value: '1h', label: '1H' },
                  { value: '6h', label: '6H' },
                  { value: 'all', label: 'All' },
                ]}
                value={range}
                onChange={setRange}
              />
            </div>
            <div className="mt-3">
              <CombinedViewsChart
                narrativeId={narrative.id}
                range={range}
                height={132}
                onHover={setHover}
              />
            </div>
          </div>

          <div className="flex flex-col justify-between border-t border-line xl:border-t-0 xl:border-l">
            <div className="flex-1 p-4 lg:p-5">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h3 className="text-12 font-normal text-fg-3 lg:font-medium">Coins on this narrative</h3>
                <span className="text-12 text-fg-5">
                  {allCoins.length ? `${allCoins.length} verified` : 'None yet'}
                </span>
              </div>

              {visibleCoins.length > 0 ? (
                <div className="flex flex-col gap-3">
                  {visibleCoins.map(({ token, kind }) => (
                    <CoinLine key={token.id} token={token} kind={kind} />
                  ))}
                  {coinEntries.length > 3 && (
                    <button
                      type="button"
                      onClick={() => setShowAllCoins((v) => !v)}
                      className="self-start text-12 text-fg-3 transition-colors hover:text-fg"
                    >
                      {showAllCoins ? 'Show fewer coins' : `Show all ${coinEntries.length} coins`}
                    </button>
                  )}
                </div>
              ) : (
                <p className="text-12 leading-[1.45] text-fg-4">
                  No verified coin linked to this narrative yet.
                </p>
              )}
            </div>

            {AUTO_BUY_OPEN && <div className="flex items-center justify-between gap-3 border-t border-line bg-surface px-4 py-3 lg:px-5">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-12 font-normal text-fg lg:font-medium">
                  {rule && <span className={`size-1.5 shrink-0 rounded-full ${rule.paused ? 'bg-fg-3' : 'bg-accent'}`} />}
                  <span>Auto buy narrative</span>
                </div>
                <div className="mt-0.5 truncate text-12 text-fg-3">
                  {rule ? `${sol(rule.amount)} SOL · max ${usd(rule.maxMcap, 0)} MC${rule.paused ? ' · Paused' : ''}` : 'Catch the first verified coin on any new post'}
                </div>
              </div>
              <Button
                variant={rule ? 'secondary' : 'inverse'}
                size="compact"
                icon={rule ? <Timer className="size-3.5" strokeWidth={1.5} /> : <AssetIcon name="timer" size={14} />}
                onClick={() => ensureWallet() && nav.openAutoBuy('narrative', id)}
              >
                {rule ? 'Edit' : 'Auto buy'}
              </Button>
            </div>}
          </div>
        </section>

        <section className="border-t border-line">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 lg:px-5">
            <div className="flex items-center gap-2">
              <h3 className="text-14 font-normal text-fg lg:font-medium">Posts in this narrative</h3>
              <span className="rounded-pill bg-raised px-2 py-0.5 text-12 leading-4 text-fg-3">
                {filteredPosts.length < postCount ? `${filteredPosts.length} of ${postCount.toLocaleString('en-US')} shown` : filteredPosts.length}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isWideDesktop && onX && onTiktok && <Pills items={SOURCES} value={postSource} onChange={setPostSource} />}
              <Pills
                items={[
                  { value: 'views', label: 'Most viewed' },
                  { value: 'newest', label: 'Newest' },
                  { value: 'matched', label: 'Matched' },
                ]}
                value={postSort}
                onChange={setPostSort}
              />
            </div>
          </div>

          {filteredPosts.length === 0 ? (
            <div className="border-t border-line">
              <EmptyState
                icon={<AssetIcon name="gallery" size={28} />}
                title="No posts match this filter"
                body="Try switching back to Most viewed or All platforms."
                action={
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setPostSource('all')
                      setPostSort('views')
                    }}
                  >
                    Reset filters
                  </Button>
                }
              />
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 border-t border-line p-4 lg:p-5 xl:grid-cols-2">
              {filteredPosts.map((p) => (
                <NarrativePostCard
                  key={p.id}
                  post={p}
                  totalViews={views}
                  isLead={posts.length > 1 && p.id === lead?.id}
                  isFirst={posts.length > 1 && p.id === firstPost?.id}
                  active={nav.route.postId === p.id}
                  onPreviewMedia={(item) => {
                    const matchIdx = carouselMemes.findIndex((m) => m.media.src === item.media.src)
                    if (matchIdx >= 0) setLightboxState({ items: carouselMemes, index: matchIdx })
                    else setLightboxState({ items: [item], index: 0 })
                  }}
                />
              ))}
            </div>
          )}
        </section>
        </div>
      </div>

      <MediaLightbox
        items={lightboxState?.items ?? []}
        index={lightboxState?.index ?? null}
        onChangeIndex={(index) => setLightboxState((prev) => (prev ? { ...prev, index } : null))}
        onClose={() => setLightboxState(null)}
      />
    </>
  )
}

export function NarrativesDesktop() {
  const { route, openNarrative } = useNav()
  const sel = route.narrativeId ?? narrativeService.getAll()[0].id
  /* The list and the open narrative appear together the first time the tab opens, not the list first. */
  const ready = usePrepared(prefetchKey('story', sel), () => prepareNarrative(sel))
  const [opened, setOpened] = useState(false)
  if (ready && !opened) setOpened(true)
  if (!opened)
    return (
      <div className="grid h-full grid-cols-[356px_minmax(0,1fr)] gap-4 xl:grid-cols-[420px_minmax(0,1fr)]" aria-busy>
        <section className="flex min-h-0 flex-col gap-3 overflow-hidden rounded-panel border border-line bg-canvas p-4">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-14 w-full" />
          ))}
        </section>
        <section className="min-h-0 overflow-hidden rounded-panel border border-line bg-canvas">
          <NarrativePlaceholder />
        </section>
      </div>
    )
  return (
    <div className="grid h-full grid-cols-[356px_minmax(0,1fr)] gap-4 xl:grid-cols-[420px_minmax(0,1fr)]">
      <section className="flex min-h-0 flex-col overflow-hidden rounded-panel border border-line bg-canvas">
        <NarrativeList selected={sel} onSelect={openNarrative} />
      </section>
      <section className="min-h-0 overflow-hidden rounded-panel border border-line bg-canvas">
        <NarrativeDetail key={sel} id={sel} />
      </section>
    </div>
  )
}

export function NarrativesMobile() {
  const { route, openNarrative, close } = useNav()
  const isTablet = useMediaQuery('(min-width: 768px)')

  return (
    <div className="relative h-full overflow-hidden">
      {isTablet ? <NarrativeList onSelect={openNarrative} /> : <MobileNarrativeFeed />}
      {route.narrativeId && (
        <div className="absolute inset-0 z-20 overflow-hidden">
          <NarrativeDetail key={route.narrativeId} id={route.narrativeId} onBack={() => close('narrative')} />
        </div>
      )}
    </div>
  )
}
