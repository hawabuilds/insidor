import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Play, Timer } from 'lucide-react'
import { toast } from 'sonner'
import { useLiveMcap, useLiveViews, useStore } from '@/app/providers/StoreProvider'
import { useNav } from '@/app/router'
import { Avatar, Change, CoinImage, CoinSlot } from '@/components/shared/Avatar'
import { CoinStatus } from '@/components/shared/CoinBadges'
import { BlurImage } from '@/components/ui/BlurImage'
import { Button } from '@/components/ui/Button'
import { AssetIcon, PlatformIcon } from '@/components/ui/Icon'
import { Pills } from '@/components/ui/Pills'
import { LiveDot, LiveNum, SmoothCollapse } from '@/components/ui/Primitives'
import { Spinner } from '@/components/ui/Spinner'
import { BuyButton } from '@/features/posts/PostCard'
import { useInfiniteSlice } from '@/hooks/useInfiniteSlice'
import { cap, ago, compact, sol, usd } from '@/lib/format'
import { narrativeService, type NarrativeStats } from '@/services/narrativeService'
import { postService } from '@/services/postService'
import type { Post, Token } from '@/types/domain'
import { AUTO_BUY_OPEN } from '@/lib/features'
import type { NarrativeList } from '@/data/live'
import { NARRATIVE_LISTS, useNarrativeList } from './useNarrativeList'
import { useIsOwner } from '@/features/owner/ownerStore'
import { NotANarrativeButton, useHiddenNarratives } from '@/features/owner/OwnerNarrative'
import { VideoMark } from '@/features/posts/VideoMark'
import { prefetchKey } from '@/lib/prefetch'

type NarrativeSort = NarrativeList

const INITIAL_RAIL_POSTS = 6
const MAX_DOTS = 6

function MobilePostSlide({ post, eager }: { post: Post; eager: boolean }) {
  const nav = useNav()
  const views = useLiveViews(post)
  const author = postService.getAccountById(post.accountId)

  return (
    <article
      onClick={() => nav.openPost(post.id)}
      className="group flex w-[82vw] max-w-[316px] shrink-0 cursor-pointer snap-start flex-col overflow-hidden rounded-card bg-surface ring-1 ring-inset ring-line transition-[background-color,transform] duration-150 active:scale-[0.99]"
    >
      {post.media ? (
        <div className="relative aspect-[16/10] w-full overflow-hidden bg-raised">
          <BlurImage
            src={post.media.src}
            loading={eager ? 'eager' : 'lazy'}
            className="absolute inset-0 size-full object-cover"
          />
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/80 via-black/30 to-transparent"
          />
          <span className="ios-caption-1 absolute bottom-2 left-2 inline-flex items-center rounded-pill bg-black/70 px-2 py-0.5 font-medium text-fg backdrop-blur-md tabular-nums">
            <LiveNum>{compact(views)}</LiveNum>
            <span className="ml-1 font-normal text-fg/80">views</span>
          </span>
          <VideoMark video={post.video} isVideo={post.media.kind === 'video'} markClass="right-2 bottom-2 size-6" />
        </div>
      ) : (
        <div className="flex items-center justify-between border-b border-line px-3 py-2">
          <span className="ios-caption-1 font-medium text-fg tabular-nums">
            <LiveNum>{compact(views)}</LiveNum>
            <span className="ml-1 font-normal text-fg-3">views</span>
          </span>
          <PlatformIcon platform={author.platform} size={10} className="text-fg-4" />
        </div>
      )}

      <div className="flex flex-1 flex-col gap-1.5 px-3 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <Avatar account={author} size={18} />
            <span className="ios-caption-1 truncate font-normal text-fg">@{author.handle}</span>
            <PlatformIcon platform={author.platform} size={9} className="shrink-0 text-fg-4" />
            <span className="ios-caption-1 shrink-0 text-fg-4">· {ago(post.postedMin)}</span>
          </div>
        </div>
        <p className="ios-footnote clamp-2 min-h-[36px] text-pretty text-fg-2">
          {post.text}
        </p>
      </div>
    </article>
  )
}

function MobilePostRail({ posts }: { posts: Post[] }) {
  const railRef = useRef<HTMLDivElement>(null)
  const [activeIdx, setActiveIdx] = useState(0)
  const [expanded, setExpanded] = useState(false)

  const sortedPosts = [...posts].sort((a, b) => b.views - a.views)
  const visiblePosts = expanded ? sortedPosts : sortedPosts.slice(0, INITIAL_RAIL_POSTS)
  const hiddenCount = sortedPosts.length - visiblePosts.length

  const syncActive = useCallback(() => {
    const el = railRef.current
    if (!el || visiblePosts.length <= 1) return
    const firstCard = el.firstElementChild as HTMLElement | null
    if (!firstCard) return
    const stride = firstCard.offsetWidth + 10
    if (stride <= 0) return
    const next = Math.max(0, Math.min(visiblePosts.length - 1, Math.round(el.scrollLeft / stride)))
    setActiveIdx((prev) => (prev === next ? prev : next))
  }, [visiblePosts.length])

  const dotCount = Math.min(MAX_DOTS, visiblePosts.length)
  const activeDot =
    visiblePosts.length <= MAX_DOTS
      ? activeIdx
      : Math.min(dotCount - 1, Math.round((activeIdx / Math.max(1, visiblePosts.length - 1)) * (dotCount - 1)))

  return (
    <div className="flex flex-col gap-2">
      <div
        ref={railRef}
        onScroll={syncActive}
        className="scrollbar-none -mx-4 flex snap-x snap-mandatory scroll-px-4 gap-2.5 overflow-x-auto overscroll-x-contain px-4"
      >
        {visiblePosts.map((post, idx) => (
          <MobilePostSlide key={post.id} post={post} eager={idx < 2} />
        ))}

        {hiddenCount > 0 && (
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="flex w-28 shrink-0 snap-start flex-col items-center justify-center gap-1.5 rounded-card bg-surface px-3 text-center ring-1 ring-inset ring-line transition-colors active:bg-raised"
          >
            <span className="ios-callout font-medium text-fg">+{hiddenCount}</span>
            <span className="ios-caption-1 text-fg-3">more posts</span>
          </button>
        )}
      </div>

      {visiblePosts.length > 1 && (
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <div className="flex items-center gap-1" aria-hidden>
            {Array.from({ length: dotCount }).map((_, idx) => (
              <span
                key={idx}
                className={`h-[3px] rounded-full transition-[width,background-color] duration-200 ${
                  idx === activeDot ? 'w-5 bg-fg' : 'w-2.5 bg-raised-hover'
                }`}
              />
            ))}
          </div>
          <span className="ios-caption-2 text-fg-4 tabular-nums">
            {activeIdx + 1} / {sortedPosts.length}
          </span>
        </div>
      )}
    </div>
  )
}

function InlineCoinRow({ token, kind }: { token: Token; kind: 'matched' | 'story' }) {
  const nav = useNav()
  const mcap = useLiveMcap(token)

  return (
    <div className="flex items-center justify-between gap-3 py-2 first:pt-1 last:pb-0">
      <button
        type="button"
        data-prefetch={prefetchKey('coin', token.id)} onClick={() => nav.openToken(token.id)}
        className="group flex min-w-0 flex-1 items-center gap-2.5 text-left"
      >
        <CoinImage token={token} size={32} />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="flex items-center gap-1.5">
            <span className="ios-subhead truncate font-normal text-fg">${token.ticker}</span>
            <CoinStatus kind={kind} minimal />
          </span>
          <span className="ios-caption-1 flex items-center gap-2 text-fg-3 tabular-nums">
            <LiveNum>{`${cap(mcap)} MC`}</LiveNum>
            <Change value={token.change24h} />
          </span>
        </span>
      </button>
      <BuyButton token={token} />
    </div>
  )
}

function PrimaryCoinMeta({ token }: { token: Token }) {
  const nav = useNav()
  const mcap = useLiveMcap(token)

  return (
    <button
      type="button"
      data-prefetch={prefetchKey('coin', token.id)} onClick={() => nav.openToken(token.id)}
      className="group flex min-w-0 flex-1 items-center gap-2.5 text-left active:opacity-80"
    >
      <CoinImage token={token} size={36} />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="ios-subhead truncate font-medium text-fg">${token.ticker}</span>
        <span className="ios-caption-1 flex items-center gap-1.5 whitespace-nowrap text-fg-3 tabular-nums">
          <LiveNum>{cap(mcap)}</LiveNum>
          <Change value={token.change24h} />
        </span>
      </span>
    </button>
  )
}

function MobileNarrativeCard({ stats }: { stats: NarrativeStats }) {
  const { isWatched, toggleWatch, ruleFor, ensureWallet } = useStore()
  const owner = useIsOwner()
  const nav = useNav()
  const [coinsOpen, setCoinsOpen] = useState(false)
  const [shared, setShared] = useState(false)

  const { narrative, posts, postCount, views, matched, story, topCoin, onX, onTiktok } = stats
  const watched = isWatched('narratives', narrative.id)
  const rule = ruleFor('narrative', narrative.id)

  const extraCoinEntries: { token: Token; kind: 'story' | 'matched' }[] = [
    ...story.map((token) => ({ token, kind: 'story' as const })),
    ...matched.map((token) => ({ token, kind: 'matched' as const })),
  ].filter((entry) => entry.token.id !== topCoin?.id)

  const handleShare = () => {
    /* This site's own address, whichever host serves it. */
    navigator.clipboard?.writeText(`${window.location.origin}/narratives/${narrative.id}`).catch(() => {})
    setShared(true)
    toast.info('Narrative link copied', { id: `copy-narrative-${narrative.id}`, duration: 1800 })
    window.setTimeout(() => setShared(false), 1400)
  }

  return (
    <section className="flex flex-col gap-3.5 border-b border-line px-4 py-4 last:border-b-0">
      <div className="flex min-w-0 flex-col gap-1">
        <h3 className="ios-headline clamp-2 font-medium text-fg">{narrative.title}</h3>
        <div className="ios-footnote flex flex-wrap items-center gap-1.5 text-fg-3">
          <span>
            {compact(postCount)} {postCount === 1 ? 'post' : 'posts'}
          </span>
          <span aria-hidden className="text-fg-5">·</span>
          <span className="tabular-nums">
            <LiveNum>{compact(views)}</LiveNum> views
          </span>
          {(onX || onTiktok) && (
            <>
              <span aria-hidden className="text-fg-5">·</span>
              <span className="inline-flex items-center gap-1 text-fg-4">
                {onX && <PlatformIcon platform="x" size={9} className="text-current" />}
                {onTiktok && <PlatformIcon platform="tiktok" size={9} className="text-current" />}
              </span>
            </>
          )}
          <span aria-hidden className="text-fg-5">·</span>
          <span>{ago(narrative.firstSeenMin)}</span>
          {rule && topCoin && (
            <span
              className={`ios-caption-2 inline-flex h-[18px] items-center gap-1 rounded-pill px-2 ${
                rule.paused ? 'bg-raised text-fg-3' : 'bg-inverse text-on-inverse'
              }`}
            >
              <Timer className="size-2.5 shrink-0" strokeWidth={1.7} />
              <span className="cap-trim">{rule.paused ? 'Paused' : 'Auto buy'}</span>
            </span>
          )}
        </div>
      </div>

      <MobilePostRail posts={posts} />

      <div className="flex flex-col">
        <div className="flex items-center justify-between gap-2 pt-0.5">
          {topCoin ? (
            <PrimaryCoinMeta token={topCoin} />
          ) : (
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <CoinSlot />
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="ios-subhead truncate font-normal text-fg">No coin yet</span>
                <span className="ios-caption-1 truncate text-fg-4">
                  {rule ? (rule.paused ? 'Auto buy paused' : 'Auto buy armed') : 'No coin launched'}
                </span>
              </div>
            </div>
          )}

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              aria-label="Share narrative"
              onClick={handleShare}
              className="flex size-10 items-center justify-center rounded-full text-fg-2 transition-[background-color,transform] duration-150 active:scale-[0.9] active:bg-raised"
            >
              {shared ? (
                <Check className="size-4 text-up" strokeWidth={2} />
              ) : (
                <AssetIcon name="postShare" size={16} />
              )}
            </button>
            <button
              type="button"
              aria-label={watched ? 'Remove from Watchlist' : 'Save to Watchlist'}
              aria-pressed={watched}
              onClick={() => toggleWatch('narratives', narrative.id)}
              className="flex size-10 items-center justify-center rounded-full transition-[background-color,transform] duration-150 active:scale-[0.9] active:bg-raised"
            >
              {watched ? (
                <svg width="16" height="16" viewBox="0 0 14 14" fill="none" className="size-4 animate-pop-tap text-accent" aria-hidden>
                  <g transform="translate(0.7283 0.7287)">
                    <path
                      d="M7.27948 1.27994L8.30603 3.35001C8.44602 3.63817 8.81931 3.91458 9.13428 3.9675L10.9949 4.27919C12.1848 4.47914 12.4647 5.34951 11.6073 6.20812L10.1608 7.66658C9.91586 7.91358 9.7817 8.38993 9.85753 8.73102L10.2716 10.5365C10.5983 11.9655 9.84586 12.5183 8.59184 11.7714L6.84786 10.7305C6.5329 10.5423 6.01379 10.5423 5.69299 10.7305L3.94902 11.7714C2.70082 12.5183 1.94257 11.9596 2.2692 10.5365L2.68332 8.73102C2.75915 8.38993 2.62499 7.91358 2.38002 7.66658L0.933515 6.20812C0.0819423 5.34951 0.356079 4.47914 1.54595 4.27919L3.40658 3.9675C3.71571 3.91458 4.089 3.63817 4.22898 3.35001L5.25554 1.27994C5.81548 0.156688 6.72538 0.156688 7.27948 1.27994Z"
                      fill="currentColor"
                      stroke="currentColor"
                      strokeWidth="0.875"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </g>
                </svg>
              ) : (
                <AssetIcon name="star" size={16} />
              )}
            </button>
            <div className="pl-1">
              {topCoin ? (
                <BuyButton token={topCoin} />
              ) : !AUTO_BUY_OPEN ? null : rule ? (
                <Button
                  variant="secondary"
                  size="compact"
                  onClick={() => ensureWallet() && nav.openAutoBuy('narrative', narrative.id)}
                >
                  <span className={`size-1.5 rounded-full ${rule.paused ? 'bg-fg-3' : 'bg-accent'}`} />
                  <span>{sol(rule.amount)} SOL</span>
                </Button>
              ) : (
                <Button
                  variant="inverse"
                  size="compact"
                  icon={<AssetIcon name="timer" size={14} />}
                  onClick={() => ensureWallet() && nav.openAutoBuy('narrative', narrative.id)}
                >
                  Auto buy
                </Button>
              )}
            </div>
          </div>
        </div>

        {/* The owner's "Not a narrative" (features/owner/OwnerNarrative.tsx), only once the service said this is the owner. */}
        {owner && (
          <div className="flex pt-2">
            <NotANarrativeButton storyId={narrative.id} />
          </div>
        )}

        {extraCoinEntries.length > 0 && (
          <div className="mt-2.5 flex flex-col">
            <button
              type="button"
              aria-expanded={coinsOpen}
              onClick={() => setCoinsOpen((v) => !v)}
              className="flex items-center justify-between py-1.5 text-left transition-opacity active:opacity-75"
            >
              <span className="flex items-center gap-2">
                <span className="flex items-center -space-x-1.5">
                  {extraCoinEntries.slice(0, 3).map(({ token }) => (
                    <span key={token.id} className="rounded-full ring-1 ring-canvas">
                      <CoinImage token={token} size={18} round />
                    </span>
                  ))}
                </span>
                <span className="ios-caption-1 text-fg-2">
                  {coinsOpen
                    ? 'Hide other coins'
                    : `${extraCoinEntries.length} more ${extraCoinEntries.length === 1 ? 'coin' : 'coins'}`}
                </span>
              </span>
              <AssetIcon
                name="caret"
                size={14}
                className={`shrink-0 opacity-75 transition-transform duration-150 ${coinsOpen ? 'rotate-180' : ''}`}
              />
            </button>

            <SmoothCollapse open={coinsOpen}>
              <div className="mt-2 flex flex-col divide-y divide-line border-t border-line pt-1">
                {extraCoinEntries.map(({ token, kind }) => (
                  <InlineCoinRow key={token.id} token={token} kind={kind} />
                ))}
              </div>
            </SmoothCollapse>
          </div>
        )}
      </div>
    </section>
  )
}

export function MobileNarrativeFeed() {
  const { tick } = useStore()
  const [sort, setSort] = useState<NarrativeSort>('new')
  const scrollRef = useRef<HTMLDivElement>(null)

  /* The service's own order for the chosen list (useNarrativeList.ts). */
  const [drawnAll, setDrawnAll] = useState(false)
  const list = useNarrativeList(sort, drawnAll)
  /* A narrative the owner called Not a narrative leaves the list at once (features/owner/OwnerNarrative.tsx). */
  const { hidden: hiddenNarratives } = useHiddenNarratives()
  const rows = list.ids.filter((id) => !hiddenNarratives.has(id)).map((id) => narrativeService.getStats(id, tick))

  const { visibleCount, hasMore, sentinelRef } = useInfiniteSlice(rows.length, sort, 8, 8)
  const visibleRows = rows.slice(0, visibleCount)
  useEffect(() => setDrawnAll(!hasMore), [hasMore])

  useEffect(() => {
    const onTop = () => scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
    window.addEventListener('insidor:scroll-top', onTop)
    return () => window.removeEventListener('insidor:scroll-top', onTop)
  }, [])

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col bg-canvas">
      {/* The page's name is in the top bar (MobileShell.tsx); the three lists sit under it, as Home's do. */}
      <div className="flex flex-col gap-3 px-4 pt-1 pb-3">
        <div className="scrollbar-none flex min-w-0 items-center overflow-x-auto">
          <Pills items={NARRATIVE_LISTS} value={sort} onChange={setSort} />
        </div>
      </div>

      <div
        ref={scrollRef}
        className="scrollbar-none min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain border-t border-line"
      >
        {visibleRows.map((stats) => (
          <MobileNarrativeCard key={stats.narrative.id} stats={stats} />
        ))}
        {hasMore && (
          <div ref={sentinelRef} className="flex items-center justify-center py-6 text-fg-4" aria-hidden>
            <Spinner size={16} />
          </div>
        )}
        {!hasMore && list.wantsMore && (
          <div ref={list.moreRef} className="flex items-center justify-center py-6 text-fg-4" aria-hidden>
            <Spinner size={16} />
          </div>
        )}
      </div>
    </div>
  )
}
