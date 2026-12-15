/*
 * THE WATCHLIST SCREEN: the member's starred posts, narratives and coins (session/watch.ts).
 *
 * ★ EACH TAB SAYS WHERE ITS LIST IS KEPT. Saved posts are on the member's account (the alert
 * service) and are the same list their phone shows; narratives and coins are kept in this
 * browser only, because the service has nowhere to read them from. The line under each list
 * says which, so nobody expects a star made here to appear on their phone when it will not.
 *
 * ★ "COULD NOT READ" IS NOT "NONE SAVED". Until the alert service has answered, the Posts tab
 * says it is reading; if it did not answer it says so with a retry. "No saved posts" is only
 * said after the service answered with none.
 *
 * ★ A SAVED THING MAY NOT BE ON TODAY'S LISTS. A star outlives the live feed, so each saved id
 * this page has not loaded is read one at a time (never all at once: a long list would be a
 * burst of requests). One that cannot be read is counted in a line, not dropped silently and
 * not drawn as an empty card.
 *
 * What breaks if changed carelessly: drawing a coin row for an id that is not loaded crashes
 * the screen (the row needs the coin's own fields).
 */
import { useEffect, useRef, useState } from 'react'
import { Star } from 'lucide-react'
import { useStore } from '@/app/providers/StoreProvider'
import { useNav } from '@/app/router'
import { Change, CoinImage, NarrativeThumb } from '@/components/shared/Avatar'
import { CoinStatus } from '@/components/shared/CoinBadges'
import { GeckoCredit } from '@/components/shared/GeckoCredit'
import { Sparkline } from '@/components/shared/LineChart'
import { Button, IconButton } from '@/components/ui/Button'
import { AssetIcon } from '@/components/ui/Icon'
import { Pills } from '@/components/ui/Pills'
import { EmptyState, LiveNum } from '@/components/ui/Primitives'
import { SwipeRevealRow } from '@/components/ui/SwipeRevealRow'
import { PostCard } from '@/features/posts/PostCard'
import { ensureCoin, ensureNarrative, ensurePost, geckoDrewAny, narrativeById, postById, tokenById, wantCaps } from '@/data/live'
import { cap, compact, usd } from '@/lib/format'
import { useWatch, watchlist } from '@/session/watch'
import { COULD_NOT_ASK } from '@/session/social'
import { coinService } from '@/services/coinService'
import { narrativeService } from '@/services/narrativeService'
import { postService } from '@/services/postService'
import type { WatchlistKind } from '@/types/domain'
import { prefetchKey } from '@/lib/prefetch'

const LOADERS = {
  posts: { has: (id: string) => postById.has(id), ensure: ensurePost },
  narratives: { has: (id: string) => Boolean(narrativeById.get(id)?.title), ensure: ensureNarrative },
  coins: { has: (id: string) => Boolean(tokenById.get(id)?.ticker), ensure: ensureCoin },
} as const

/** Reads the saved ids of the open tab that this page has not loaded, one at a time; returns those that could not be read. */
function useSavedLoaded(kind: WatchlistKind, ids: string[]): Set<string> {
  const [failed, setFailed] = useState<Set<string>>(() => new Set())
  const key = ids.join(',')
  useEffect(() => {
    let live = true
    const { has, ensure } = LOADERS[kind]
    void (async () => {
      for (const id of ids) {
        if (!live) return
        if (has(id)) continue
        await ensure(id).catch(() => undefined)
        if (live && !has(id)) setFailed((f) => new Set(f).add(`${kind}:${id}`))
      }
    })()
    return () => {
      live = false
    }
  }, [kind, key])
  return failed
}

const KEPT: Record<WatchlistKind, string> = {
  posts: 'Saved to your account, the same list as on your phone. You’re told when a coin comes to a saved post.',
  narratives: 'Kept in this browser only. Narratives starred on your phone stay on your phone, and alerts for starred narratives follow the phone.',
  coins: 'Kept in this browser only.',
}

/**
 * `embedded`: drawn inside the phone's profile (the owner, 2026-12-08: the watchlist lives in the
 * profile, not the bottom bar) — no frame, no title, and the profile's own scroll instead of one of
 * its own. The page at /watchlist is the same list, full height.
 */
export function WatchlistView({ embedded = false }: { embedded?: boolean } = {}) {
  const { signedIn, setAuthPrompt, tick, toggleWatch } = useStore()
  const watch = useWatch()
  const nav = useNav()
  /* The starred coins' caps read live while the watchlist is open: no feed keeps them fresh (store.ts `wantCaps`). */
  const starredCoins = watch.coins.join(',')
  useEffect(() => {
    wantCaps('watchlist', starredCoins === '' ? [] : starredCoins.split(','))
    return () => wantCaps('watchlist', [])
  }, [starredCoins])
  const [tab, setTab] = useState<WatchlistKind>('posts')
  const failed = useSavedLoaded(tab, watch[tab])
  const scrollRef = useRef<HTMLDivElement>(null)
  const frame = embedded
    ? 'flex flex-col bg-canvas'
    : 'flex h-full min-h-0 flex-col overflow-hidden bg-canvas md:mx-auto md:w-full md:max-w-[700px] lg:max-w-[760px] lg:rounded-panel lg:border lg:border-line'

  useEffect(() => {
    if (embedded) return
    const onTop = () => scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
    window.addEventListener('insidor:scroll-top', onTop)
    return () => window.removeEventListener('insidor:scroll-top', onTop)
  }, [embedded])

  if (!signedIn)
    return (
      <div className={frame}>
        <EmptyState
          icon={<AssetIcon name="starNav" size={20} />}
          title="Save posts, narratives and coins"
          body="Log in to save them. Saved posts follow your account; narratives and coins are kept in this browser."
          action={
            <Button variant="inverse" size="md" onClick={() => setAuthPrompt('signin')}>
              Log in
            </Button>
          }
        />
      </div>
    )

  const empty = {
    posts: 'Tap the star on any post to save it here.',
    narratives: 'Save a narrative from its page to follow new posts.',
    coins: 'Star a coin from its page to track its market cap.',
  }[tab]

  const postsUnread = tab === 'posts' && watch.postsState !== 'ready'
  const loaded = watch[tab].filter((id) => LOADERS[tab].has(id))
  const missing = watch[tab].filter((id) => !LOADERS[tab].has(id))
  const unreadable = missing.filter((id) => failed.has(`${tab}:${id}`)).length
  const reading = missing.length - unreadable

  return (
    <div className={frame}>
      <header className="flex flex-wrap items-center justify-between gap-3 px-4 pt-3 pb-3.5 lg:pt-4 lg:pb-4">
        {!embedded && <h2 className="ios-title-1 cap-trim font-semibold text-fg lg:text-18 lg:leading-6 lg:font-medium lg:tracking-normal">Watchlist</h2>}
        <Pills
          items={[
            { value: 'posts', label: 'Posts', count: watch.postsState === 'ready' ? watch.posts.length : undefined },
            { value: 'narratives', label: 'Narratives', count: watch.narratives.length },
            { value: 'coins', label: 'Coins', count: watch.coins.length },
          ]}
          value={tab}
          onChange={setTab}
        />
      </header>

      <div ref={scrollRef} key={tab} className={embedded ? 'animate-view-in border-t border-line' : 'scrollbar-thin min-h-0 flex-1 animate-view-in overflow-y-auto overscroll-contain border-t border-line'}>
        {postsUnread && watch.postsState === 'failed' && (
          <EmptyState
            icon={<Star className="size-6" strokeWidth={1.5} />}
            title="Your saved posts couldn’t be read"
            body={COULD_NOT_ASK}
            action={
              <Button variant="secondary" size="md" onClick={() => watchlist.reload()}>
                Try again
              </Button>
            }
          />
        )}
        {postsUnread && watch.postsState !== 'failed' && <EmptyState icon={<Star className="size-6" strokeWidth={1.5} />} title="Reading your saved posts" />}
        {!postsUnread && watch[tab].length === 0 && <EmptyState icon={<Star className="size-6" strokeWidth={1.5} />} title={`No saved ${tab}`} body={empty} />}

        {tab === 'posts' &&
          loaded
            .map((id) => postService.getById(id))
            .filter(Boolean)
            .map((p) => (
              <SwipeRevealRow key={p!.id} onRemove={() => toggleWatch('posts', p!.id)}>
                <PostCard post={p!} active={nav.route.postId === p!.id} />
              </SwipeRevealRow>
            ))}

        {tab === 'narratives' &&
          loaded.map((id) => {
            const s = narrativeService.getStats(id, tick)
            return (
              <SwipeRevealRow key={id} onRemove={() => toggleWatch('narratives', id)} className="border-b border-line last:border-b-0">
                <div className="group flex items-center gap-3 p-4 transition-colors hover:bg-surface-hover">
                  <button data-prefetch={prefetchKey('story', id)} onClick={() => nav.openNarrative(id)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                    <NarrativeThumb media={s.cover?.media} size={44} />
                    <div className="min-w-0 flex-1">
                      <div className="ios-callout truncate font-normal text-fg lg:text-14 lg:leading-4 lg:font-medium lg:tracking-normal">{s.narrative.title}</div>
                      <div className="ios-footnote mt-0.5 flex items-center gap-2.5 whitespace-nowrap text-fg-3 tabular-nums lg:mt-1 lg:text-12 lg:leading-4 lg:tracking-normal">
                        <span className="text-fg-2">
                          <LiveNum align="right">{compact(s.views)}</LiveNum> views
                        </span>
                        <span className="text-fg-5">{compact(s.postCount)} posts</span>
                      </div>
                    </div>
                    <Sparkline data={s.spark} liveValue={s.views ?? undefined} width={76} height={24} color="#9945ff" />
                  </button>
                  <IconButton label="Remove from Watchlist" size={44} className="-mr-2 lg:mr-0 lg:!size-8" onClick={() => toggleWatch('narratives', id)}>
                    <Star className="size-5 fill-accent text-accent lg:size-4" strokeWidth={1.7} />
                  </IconButton>
                </div>
              </SwipeRevealRow>
            )
          })}

        {tab === 'coins' && loaded.length > 0 && (
          <div className="flex flex-col gap-1 px-1.5 pt-2 pb-4">
            {loaded.map((id) => {
              const t = coinService.getById(id)!
              return (
                <SwipeRevealRow key={id} onRemove={() => toggleWatch('coins', id)} className="rounded-card">
                  <div className="flex items-center gap-3 rounded-card px-2.5 py-3 transition-colors duration-150 hover:bg-surface">
                    <button data-prefetch={prefetchKey('coin', id)} onClick={() => nav.openToken(id)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                      <CoinImage token={t} />
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5 lg:gap-1">
                        <span className="ios-callout flex items-center gap-1.5 text-fg lg:text-12 lg:leading-4 lg:tracking-normal">
                          <span className="font-normal lg:font-medium">${t.ticker}</span>
                          <CoinStatus kind={coinService.getStatus(t)} minimal />
                        </span>
                        <span className="ios-footnote truncate text-fg-4 lg:text-12 lg:leading-4 lg:text-fg-5 lg:tracking-normal">{t.name}</span>
                      </div>
                      <div className="flex w-20 flex-col items-end gap-0.5 whitespace-nowrap tabular-nums">
                        <span className="ios-footnote font-normal text-fg lg:text-12 lg:leading-4 lg:tracking-normal">{cap(coinService.getLiveMcap(t, tick), 2)}</span>
                        <Change value={t.change24h} className="ios-caption-1 lg:text-12" />
                      </div>
                    </button>
                    <IconButton label="Remove from Watchlist" size={44} className="-mr-2 lg:mr-0 lg:!size-8" onClick={() => toggleWatch('coins', id)}>
                      <Star className="size-5 fill-accent text-accent lg:size-4" strokeWidth={1.7} />
                    </IconButton>
                  </div>
                </SwipeRevealRow>
              )
            })}
          </div>
        )}

        {/* The saved coins' caps CoinGecko drew (data/live/store.ts `geckoDrew`), credited under them. */}
        {tab === 'coins' && geckoDrewAny(watch.coins) && <GeckoCredit className="px-4 pt-3" />}
        {!postsUnread && watch[tab].length > 0 && (
          <div className="flex flex-col gap-1.5 px-4 py-4 text-12 leading-4 text-fg-4">
            {reading > 0 && <p>Reading {reading} more saved {tab}.</p>}
            {unreadable > 0 && (
              <p>
                {unreadable} saved {tab} couldn’t be read just now and {unreadable === 1 ? 'is' : 'are'} not shown. {unreadable === 1 ? 'It is' : 'They are'} still saved.
              </p>
            )}
            <p>{KEPT[tab]}</p>
          </div>
        )}
      </div>
    </div>
  )
}
