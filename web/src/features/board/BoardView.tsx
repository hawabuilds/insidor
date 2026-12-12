import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '@/app/providers/StoreProvider'
import { ArrowDown, X } from 'lucide-react'
import { useNav } from '@/app/router'
import { CoinImage } from '@/components/shared/Avatar'
import { BlurImage } from '@/components/ui/BlurImage'
import { AssetIcon, PlatformIcon } from '@/components/ui/Icon'
import { Pills } from '@/components/ui/Pills'
import { EmptyState, LiveDot } from '@/components/ui/Primitives'
import { Spinner } from '@/components/ui/Spinner'
import { Squircle } from '@/components/ui/Squircle'
import { useInfiniteSlice } from '@/hooks/useInfiniteSlice'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { ago, duration, multiple, usd } from '@/lib/format'
import { coinService } from '@/services/coinService'
import { narrativeService } from '@/services/narrativeService'
import { postService } from '@/services/postService'
import type { Call, Narrative, Post, Token } from '@/types/domain'
import { prefetchKey } from '@/lib/prefetch'

type Timeframe = '1d' | '1w' | '1m'
type CatchFilter = 'all' | 'pre' | 'after'
type SortKey = 'peak' | 'lead' | 'discovered'

type BoardRow = {
  call: Call
  post?: Post
  token: Token
  narrative?: Narrative
  narrativePostCount: number
  thumbSrc?: string
  /** Peak over the cap at the call, as the read service works it out; null when it has no peak yet. */
  peakMultiple: number | null
  leadScore: number
}

/*
 * A DAY, A WEEK, A MONTH (the owner, 2026-12-09). A call needs time to run: on the day this was changed
 * the 6h and 24h tabs held 11 and 12 calls, none at 10x, while the week held 3 at 10x and the month 20.
 * So the short tab is a day, the week stays the tab that opens, and the month is the whole list the
 * app reads (data/live/store.ts `loadCalls`): `1m` filters nothing, the read service's window does.
 * `said` finishes "Every coin Insidor notified …" so the line never claims a week over a month's list.
 */
const TIMEFRAMES: { value: Timeframe; label: string; maxMin: number; said: string }[] = [
  { value: '1d', label: '1D', maxMin: 1440, said: 'in the last day' },
  { value: '1w', label: '1W', maxMin: 7 * 1440, said: 'this week' },
  { value: '1m', label: '1M', maxMin: Infinity, said: 'this month' },
]

function MemeAvatar({ token, src, size = 44 }: { token: Token; src?: string; size?: number }) {
  const [failed, setFailed] = useState(false)
  const imgSrc = token.logo ?? src
  const radius = size >= 40 ? 12 : 8
  if (imgSrc && !failed) {
    return (
      <span
        className="relative inline-flex shrink-0 overflow-hidden rounded-card bg-surface ring-1 ring-inset ring-line"
        style={{ width: size, height: size, borderRadius: radius }}
      >
        <BlurImage
          src={imgSrc}
          onError={() => setFailed(true)}
          className="absolute inset-0 size-full object-cover group-hover:scale-[1.05]"
        />
      </span>
    )
  }
  return <CoinImage token={token} size={size} />
}

export function BoardView() {
  const nav = useNav()
  const isTabletOrUp = useMediaQuery('(min-width: 768px)')
  const [timeframe, setTimeframe] = useState<Timeframe>('1w')
  const [catchFilter, setCatchFilter] = useState<CatchFilter>('all')
  const activeCatchFilter: CatchFilter = isTabletOrUp ? catchFilter : 'all'
  const [sort, setSort] = useState<SortKey>('peak')
  const [q, setQ] = useState('')
  const activeQuery = isTabletOrUp ? q : ''

  const { maxMin, said } = TIMEFRAMES.find((t) => t.value === timeframe)!

  /* The month's calls as the read service lists them; re-read on the app's refresh, so recomputed each tick. */
  const { tick } = useStore()
  const calls = coinService.getCalls()
  const allRows = useMemo<BoardRow[]>(() => {
    const out: BoardRow[] = []
    for (const call of calls) {
      const token = coinService.getById(call.tokenId)
      if (!token) continue
      const post = call.postId ? postService.getById(call.postId) : token.postId ? postService.getById(token.postId) : undefined
      const narrativeId = post?.narrativeId ?? token.narrativeId
      const narrative = narrativeId ? narrativeService.getById(narrativeId) : undefined
      out.push({
        call,
        post,
        token,
        narrative,
        narrativePostCount: narrative?.postCount ?? 1,
        thumbSrc: post?.media?.src,
        peakMultiple: call.multiple,
        leadScore: call.catch === 'pre' ? (call.leadMin ?? 0) : -1,
      })
    }
    return out
  }, [calls.length, tick]) // eslint-disable-line react-hooks/exhaustive-deps

  const inWindow = useMemo(
    () => allRows.filter((r) => r.call.discoveredMin <= maxMin),
    [allRows, maxMin],
  )

  const preCalls = useMemo(() => inWindow.filter((r) => r.call.catch === 'pre'), [inWindow])
  const avgLeadMin = preCalls.length
    ? Math.round(preCalls.reduce((sum, r) => sum + (r.call.leadMin ?? 0), 0) / preCalls.length)
    : 0
  const hit10x = inWindow.filter((r) => (r.peakMultiple ?? 0) >= 10).length
  const peak = (r: BoardRow) => r.peakMultiple ?? -1
  const bestRow = useMemo(
    () => [...inWindow].filter((r) => r.peakMultiple !== null).sort((a, b) => peak(b) - peak(a))[0],
    [inWindow],
  )

  const rows = useMemo(() => {
    const query = activeQuery.trim().replace(/^[$@]/, '').toLowerCase()
    return inWindow
      .filter((r) => activeCatchFilter === 'all' || r.call.catch === activeCatchFilter)
      .filter((r) => {
        if (!query) return true
        const author = r.post ? postService.getAccountById(r.post.accountId) : undefined
        return (
          r.token.ticker.toLowerCase().includes(query) ||
          r.token.name.toLowerCase().includes(query) ||
          r.token.ca.toLowerCase().startsWith(query) ||
          (author?.handle.toLowerCase().includes(query) ?? false) ||
          (r.post?.text.toLowerCase().includes(query) ?? false) ||
          (r.narrative?.title.toLowerCase().includes(query) ?? false)
        )
      })
      .sort((a, b) => {
        if (sort === 'lead') {
          if (b.leadScore !== a.leadScore) return b.leadScore - a.leadScore
          return peak(b) - peak(a)
        }
        if (sort === 'discovered') return a.call.discoveredMin - b.call.discoveredMin
        return peak(b) - peak(a)
      })
  }, [inWindow, activeCatchFilter, activeQuery, sort])

  const { visibleCount, hasMore, sentinelRef } = useInfiniteSlice(rows.length, `${timeframe}:${activeCatchFilter}:${sort}:${activeQuery}`, 25, 25)
  const visibleRows = rows.slice(0, visibleCount)
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onTop = () => scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
    window.addEventListener('insidor:scroll-top', onTop)
    return () => window.removeEventListener('insidor:scroll-top', onTop)
  }, [])

  return (
    <div
      ref={scrollRef}
      className="scrollbar-thin flex h-full min-h-0 w-full flex-col overflow-y-auto overscroll-contain bg-canvas lg:overflow-hidden lg:rounded-panel lg:border lg:border-line"
    >
      <div className="shrink-0 px-4 pt-1 pb-4 sm:px-6 sm:pt-5 sm:pb-5 lg:px-8 lg:pt-7">
        <header className="hidden flex-wrap items-center gap-3 sm:gap-4 md:flex md:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            {/* On a phone the page's name is in the top bar (MobileShell.tsx). */}
            <div className="hidden shrink-0 items-center gap-2.5 md:flex">
              <h1 className="ios-title-1 cap-trim font-semibold text-fg lg:text-24 lg:leading-none lg:font-medium lg:tracking-normal">Board</h1>
              <LiveDot />
            </div>
            <span className="hidden truncate text-12 leading-4 text-fg-3 md:inline">
              Every coin Insidor notified {said}, when it was spotted and how far it went
            </span>
          </div>
          <Pills
            contained
            items={TIMEFRAMES.map((t) => ({ value: t.value, label: t.label }))}
            value={timeframe}
            onChange={setTimeframe}
          />
        </header>

        {isTabletOrUp && (
          <Squircle
            cornerRadius={24}
            desktopCornerRadius={16}
            cornerSmoothing={0.6}
            wrapperClassName="mt-5 lg:mt-6"
            className="grid grid-cols-4 divide-x divide-line bg-surface py-5"
          >
            <div className="px-6">
              <div className="ios-title-2 font-normal text-fg lg:text-24 lg:leading-none lg:font-medium lg:tracking-normal">{inWindow.length}</div>
              <div className="ios-footnote mt-1 text-fg-3 lg:mt-2 lg:text-12 lg:leading-4 lg:tracking-normal">Calls notified</div>
            </div>

            <div className="px-6">
              <div className="ios-title-2 font-normal text-fg lg:text-24 lg:leading-none lg:font-medium lg:tracking-normal">{avgLeadMin > 0 ? duration(avgLeadMin) : '—'}</div>
              <div className="ios-footnote mt-1 text-fg-3 lg:mt-2 lg:text-12 lg:leading-4 lg:tracking-normal">Avg before launch</div>
            </div>

            <div className="px-6">
              <div className="ios-title-2 font-normal text-fg lg:text-24 lg:leading-none lg:font-medium lg:tracking-normal">{hit10x}</div>
              <div className="ios-footnote mt-1 text-fg-3 lg:mt-2 lg:text-12 lg:leading-4 lg:tracking-normal">10× or more</div>
            </div>

            <div className="px-6">
              {bestRow ? (
                <button
                  type="button"
                  data-prefetch={prefetchKey('coin', bestRow.token.id)} onClick={() => nav.openToken(bestRow.token.id)}
                  className="group block text-left"
                >
                  <div className="ios-title-2 font-normal text-up lg:text-24 lg:leading-none lg:font-medium lg:tracking-normal">{multiple(bestRow.peakMultiple)}</div>
                  <div className="ios-footnote mt-1 text-fg-3 transition-colors group-hover:text-fg-2 lg:mt-2 lg:text-12 lg:leading-4 lg:tracking-normal">
                    Best · ${bestRow.token.ticker}
                  </div>
                </button>
              ) : (
                <>
                  <div className="ios-title-2 font-normal text-fg-3 lg:text-24 lg:leading-none lg:font-medium lg:tracking-normal">—</div>
                  <div className="ios-footnote mt-1 text-fg-3 lg:mt-2 lg:text-12 lg:leading-4 lg:tracking-normal">Best gain</div>
                </>
              )}
            </div>
          </Squircle>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2.5 md:mt-5 md:gap-3">
          {isTabletOrUp && (
            <Pills
              items={[
                { value: 'all', label: 'All' },
                { value: 'pre', label: 'Before launch' },
                { value: 'after', label: 'After launch' },
              ]}
              value={catchFilter}
              onChange={setCatchFilter}
            />
          )}
          <div className="flex w-full flex-nowrap items-center gap-2 md:w-auto md:flex-wrap md:gap-3">
            {isTabletOrUp && (
              <label className="flex h-8 w-56 items-center gap-2 rounded-pill bg-surface px-3.5 transition-colors focus-within:bg-raised lg:w-64">
                <AssetIcon name="search" size={14} />
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Ticker or narrative"
                  className="min-w-0 flex-1 bg-transparent text-12 leading-4 text-fg outline-none placeholder:text-fg-4 focus:outline-none focus-visible:outline-none"
                />
                {q && (
                  <button type="button" aria-label="Clear search" onClick={() => setQ('')} className="text-fg-3 hover:text-fg">
                    <X className="size-3.5" strokeWidth={1.6} />
                  </button>
                )}
              </label>
            )}
            <Pills
              items={[
                { value: 'peak', label: 'Top gain' },
                { value: 'lead', label: 'Earliest' },
                { value: 'discovered', label: 'Newest' },
              ]}
              value={sort}
              onChange={setSort}
            />
            {/* On a phone the time filter shares this row, on the right, instead of a row of its own. */}
            {!isTabletOrUp && (
              <div className="ml-auto">
                <Pills contained items={TIMEFRAMES.map((t) => ({ value: t.value, label: t.label }))} value={timeframe} onChange={setTimeframe} />
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="lg:scrollbar-thin lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
        {rows.length === 0 ? (
          <EmptyState icon={<AssetIcon name="coins" size={28} />} title="No calls in this window" body="Try a wider timeframe." />
        ) : (
          <>
            <div className="sticky top-0 z-10 hidden grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)_180px] items-center gap-8 bg-canvas/95 px-8 pt-2 pb-2.5 text-12 text-fg-4 backdrop-blur-sm md:grid">
              <span>Coin</span>
              <button
                type="button"
                onClick={() => setSort('lead')}
                className={`inline-flex items-center gap-1 justify-self-start transition-colors ${sort === 'lead' ? 'text-fg-2' : 'hover:text-fg-2'}`}
              >
                <span>Spotted</span>
                {sort === 'lead' && <ArrowDown className="size-3" strokeWidth={1.6} />}
              </button>
              <button
                type="button"
                onClick={() => setSort('peak')}
                className={`inline-flex items-center gap-1 justify-self-end transition-colors ${sort === 'peak' ? 'text-fg-2' : 'hover:text-fg-2'}`}
              >
                <span>Peak gain</span>
                {sort === 'peak' && <ArrowDown className="size-3" strokeWidth={1.6} />}
              </button>
            </div>

            <ul key={`${timeframe}:${activeCatchFilter}:${sort}:${activeQuery}`} className="flex flex-col gap-1 px-2 pt-1 pb-5 md:px-4 md:pt-0">
              {visibleRows.map((item) => {
                const { call, post, token, narrative, narrativePostCount, thumbSrc, peakMultiple } = item
                const author = post ? postService.getAccountById(post.accountId) : undefined
                const spotted =
                  call.leadMin === undefined
                    ? 'When we saw it not known'
                    : `${duration(call.leadMin)} ${call.catch === 'pre' ? 'before' : 'after'} launch`
                return (
                  <li
                    key={call.id}
                    data-prefetch={prefetchKey('coin', token.id)} onClick={() => nav.openToken(token.id)}
                    className="group cursor-pointer rounded-card transition-colors duration-100 hover:bg-surface active:bg-surface"
                  >
                    <div className="hidden grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)_180px] items-center gap-8 px-4 py-3.5 md:grid">
                      <div className="flex min-w-0 items-center gap-3.5">
                        <MemeAvatar token={token} src={thumbSrc} size={44} />
                        <div className="flex min-w-0 flex-col gap-1.5">
                          <span className="truncate text-14 font-normal leading-4 text-fg lg:font-medium">${token.ticker}</span>
                          {narrative && narrativePostCount > 1 ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                nav.openNarrative(narrative.id)
                              }}
                              className="truncate text-left text-12 leading-4 text-fg-3 transition-colors hover:text-fg"
                            >
                              {narrative.title} · {narrativePostCount} posts
                            </button>
                          ) : (
                            <span className="truncate text-12 leading-4 text-fg-3">{token.name}</span>
                          )}
                        </div>
                      </div>

                      <div className="flex min-w-0 flex-col gap-1.5">
                        <span
                          className={`text-14 leading-4 whitespace-nowrap ${
                            call.catch === 'pre' ? 'text-accent-text' : 'text-fg-2'
                          }`}
                        >
                          {spotted}
                        </span>
                        {post && author ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              nav.openPost(post.id)
                            }}
                            className="inline-flex min-w-0 items-center gap-1.5 text-left text-12 leading-4 text-fg-4 transition-colors hover:text-fg-2"
                          >
                            <PlatformIcon platform={author.platform} size={10} className="shrink-0 text-current" />
                            <span className="truncate">@{author.handle}</span>
                            <span className="shrink-0 text-fg-5" aria-hidden>
                              ·
                            </span>
                            <span className="shrink-0">{ago(call.discoveredMin)} ago</span>
                          </button>
                        ) : (
                          <span className="text-12 leading-4 text-fg-4">Notified {ago(call.discoveredMin)} ago</span>
                        )}
                      </div>

                      <div className="flex flex-col items-end gap-1.5 text-right whitespace-nowrap tabular-nums">
                        <span className="text-18 font-normal leading-none text-up lg:font-medium">{multiple(peakMultiple)}</span>
                        <span className="text-12 leading-4 text-fg-3">
                          {usd(call.entryMcap)} <span className="text-fg-5">→</span>{' '}
                          <span className="text-fg-2">{usd(call.athMcap)}</span>
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-3.5 px-3 py-3.5 md:hidden">
                      <MemeAvatar token={token} src={thumbSrc} size={42} />
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="ios-callout truncate font-normal text-fg">${token.ticker}</span>
                        <span className={`ios-footnote truncate ${call.catch === 'pre' ? 'text-accent-text' : 'text-fg-3'}`}>
                          {spotted}
                        </span>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-0.5 text-right whitespace-nowrap tabular-nums">
                        <span className="ios-callout font-normal text-up">{multiple(peakMultiple)}</span>
                        <span className="ios-footnote text-fg-3">
                          {usd(call.entryMcap)} → <span className="text-fg-2">{usd(call.athMcap)}</span>
                        </span>
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>
            {hasMore && (
              <div ref={sentinelRef} className="flex items-center justify-center py-5 text-fg-4" aria-hidden>
                <Spinner size={16} />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
