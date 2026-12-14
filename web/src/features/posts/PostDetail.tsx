import { useEffect, useState } from 'react'
import { ArrowUpRight, Check, ChevronRight, Copy, Share, Star } from 'lucide-react'
import type { HoverPoint } from 'liveline'
import { toast } from 'sonner'
import { useLiveMcap, useLiveViews, useStore } from '@/app/providers/StoreProvider'
import { useNav } from '@/app/router'
import { Avatar, Change, CoinImage, CoinSlot, NarrativeThumb } from '@/components/shared/Avatar'
import { CatchTag, CoinStatus } from '@/components/shared/CoinBadges'
import { ViewsChart } from '@/components/shared/LineChart'
import { PostViewsBadge } from '@/components/shared/PostViews'
import { Button } from '@/components/ui/Button'
import { AssetIcon, PlatformIcon } from '@/components/ui/Icon'
import { Pills } from '@/components/ui/Pills'
import { Skeleton, Stat } from '@/components/ui/Primitives'
import { Reveal } from '@/components/shared/Reveal'
import { usePrepared } from '@/hooks/usePrepared'
import { prefetchKey } from '@/lib/prefetch'
import { Squircle } from '@/components/ui/Squircle'
import { ensurePost, formatUnixClock, preparePost, type ViewsRange } from '@/data/live'
import { cap, ago, compact, formatTime, shortAddress, sol, usd } from '@/lib/format'
import { coinService } from '@/services/coinService'
import { narrativeService } from '@/services/narrativeService'
import { postService } from '@/services/postService'
import type { Post, Token } from '@/types/domain'
import { noCoinWords, PostMedia, SimilarCoinRow } from './PostCard'
import { PostText } from './PostText'
import { postLink } from './postLink'
import { AUTO_BUY_OPEN } from '@/lib/features'

/**
 * ★ THE DRAWER DRAWS ONCE, WHOLE (the owner, 2026-12-12: "everything loading together like bang"). The post's own
 * page read and its coin land before the drawer's contents are shown; its shape meanwhile, for at most 2.5 s.
 */
export function PostDetail({ post }: { post: Post }) {
  const ready = usePrepared(prefetchKey('post', post.id), () => preparePost(post.id))
  return (
    <Reveal ready={ready} placeholder={<PostDetailPlaceholder />}>
      <PostDetailBody post={post} />
    </Reveal>
  )
}

function PostDetailPlaceholder() {
  return (
    <div className="flex flex-col gap-4 px-5 pt-5" aria-busy>
      <div className="flex items-center gap-3">
        <Skeleton className="size-9 shrink-0 rounded-full" />
        <div className="flex flex-1 flex-col gap-2">
          <Skeleton className="h-3.5 w-32" />
          <Skeleton className="h-3 w-44" />
        </div>
      </div>
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-3/4" />
      <Skeleton className="h-64 w-full" />
      <Skeleton className="h-24 w-full" />
    </div>
  )
}

function PostDetailBody({ post }: { post: Post }) {
  const { tick } = useStore()
  const author = postService.getAccountById(post.accountId)
  const narrative = post.narrativeId ? narrativeService.getById(post.narrativeId) : undefined
  /* The post's own page read: its author's name and followers, its longer views line, when it was found. */
  useEffect(() => {
    void ensurePost(post.id)
    const again = window.setInterval(() => void ensurePost(post.id), 30_000)
    return () => window.clearInterval(again)
  }, [post.id])
  const narrativeStats = narrative ? narrativeService.getStats(narrative.id, tick) : undefined
  const nav = useNav()
  const token = post.tokenId ? coinService.getById(post.tokenId) : undefined
  const source = postLink(post, author.handle)
  const similar = post.similar.map((id) => coinService.getById(id)!).sort((x, y) => (y.mcap ?? -1) - (x.mcap ?? -1))

  return (
    <div className="flex flex-col pb-[max(16px,env(safe-area-inset-bottom))] lg:pb-0">
      <section className="px-5 pt-5 pb-4">
        <div className="flex items-center gap-3">
          <Avatar account={author} size={36} />
          <div className="min-w-0 flex-1">
            <div className="ios-callout truncate font-normal text-fg lg:text-14 lg:leading-4 lg:font-medium lg:tracking-normal">{author.name}</div>
            <div className="ios-footnote mt-0.5 flex items-center gap-1.5 truncate text-fg-3 lg:mt-1 lg:text-12 lg:leading-4 lg:tracking-normal">
              <span className="truncate">@{author.handle}</span>
              <span className="shrink-0 text-fg-5" aria-hidden>
                ·
              </span>
              <span className="shrink-0">{compact(author.followers)} followers</span>
            </div>
          </div>
          {/* Opens this exact post on X or TikTok (the owner, 2026-12-09); hidden when we hold no
              address for it, rather than opening something that is not the post. */}
          {source !== null && (
            <a
              href={source}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Open this post on ${author.platform === 'x' ? 'X' : 'TikTok'}`}
              title={`Open on ${author.platform === 'x' ? 'X' : 'TikTok'}`}
              className="group inline-flex shrink-0 items-center justify-center gap-2 rounded-pill bg-raised px-4 py-2 text-fg-2 transition-[background-color,color,transform] duration-150 hover:bg-raised-hover hover:text-fg active:scale-[0.96]"
            >
              <PlatformIcon platform={author.platform} size={12} className="text-current" />
              <ArrowUpRight
                className="size-3.5 text-fg-3 transition-[color,transform] duration-150 group-hover:translate-x-[0.5px] group-hover:-translate-y-[0.5px] group-hover:text-fg"
                strokeWidth={1.6}
              />
            </a>
          )}
        </div>

        <div className="mt-4">
          <PostText post={post} className="ios-body text-pretty text-fg lg:text-14 lg:leading-[1.45] lg:tracking-normal" />
          {post.media && (
            <div className="mt-3.5 lg:mt-3">
              <PostMedia post={post} large />
            </div>
          )}
          <div className="ios-footnote mt-3 flex items-center gap-1.5 text-fg-3 lg:text-12 lg:leading-4 lg:tracking-normal" title={formatTime(post.postedMin, true)}>
            <span>{formatTime(post.postedMin, false)}</span>
            <span className="text-fg-5" aria-hidden>
              ·
            </span>
            <span>{ago(post.postedMin)} ago</span>
          </div>
        </div>

        <DetailEngagementBar post={post} />
      </section>

      <ViewsSection post={post} />

      <section className="border-t border-line px-5 py-5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="text-12 font-normal text-fg-3 lg:font-medium">Coin</h3>
          {token && <CoinStatus kind="matched" />}
        </div>
        {token ? <MatchedBlock post={post} token={token} /> : <NoCoinBlock post={post} />}
      </section>

      {similar.length > 0 && (
        <section className="border-t border-line px-5 py-5">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h3 className="text-14 font-normal text-fg lg:font-medium">{token ? 'Other coins using this name' : 'Coins using this name'}</h3>
              <CoinStatus kind="unverified" minimal />
            </div>
            <button
              type="button"
              onClick={() => nav.openChooseCoin(post.id)}
              className="text-12 text-fg-3 transition-colors hover:text-fg"
            >
              See all {similar.length + (token ? 1 : 0)}
            </button>
          </div>
          <div className="flex flex-col gap-4">
            {similar.slice(0, 3).map((t) => (
              <SimilarCoinRow key={t.id} token={t} />
            ))}
          </div>
        </section>
      )}

      {narrative && narrativeStats && (
        <button
          type="button"
          data-prefetch={prefetchKey('story', narrative.id)} onClick={() => nav.openNarrative(narrative.id)}
          className="group flex items-center gap-3 border-t border-line px-5 py-4 text-left transition-colors hover:bg-surface"
        >
          <NarrativeThumb media={narrativeStats.cover?.media} size={40} />
          <div className="min-w-0 flex-1">
            <div className="text-12 leading-4 text-fg-3">Narrative · {compact(narrativeStats.views)} combined views</div>
            <div className="mt-1 truncate text-14 font-normal leading-4 text-fg lg:font-medium">{narrative.title}</div>
          </div>
          <span className="text-12 whitespace-nowrap text-fg-3">{narrative.postIds.length} posts</span>
          <ChevronRight className="size-4 text-fg-3 transition-transform group-hover:translate-x-0.5 group-hover:text-fg" strokeWidth={1.5} />
        </button>
      )}
    </div>
  )
}

function DetailEngagementBar({ post }: { post: Post }) {
  const views = useLiveViews(post)
  const { isWatched, toggleWatch } = useStore()
  const [shared, setShared] = useState(false)
  const saved = isWatched('posts', post.id)

  const share = () => {
    navigator.clipboard?.writeText(`${window.location.origin}/post/${post.id}`).catch(() => {})
    setShared(true)
    toast.info('Link copied', { id: 'copy-link', duration: 1800 })
    window.setTimeout(() => setShared(false), 1400)
  }

  return (
    <div className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-3.5">
      <PostViewsBadge views={views} size="md" />

      <div className="-mr-2 flex shrink-0 items-center gap-0.5 lg:mr-0 lg:gap-1.5">
        <button
          type="button"
          aria-label={saved ? 'Remove from Watchlist' : 'Save to Watchlist'}
          aria-pressed={saved}
          onClick={() => toggleWatch('posts', post.id)}
          className={`inline-flex size-11 items-center justify-center gap-2 rounded-pill text-fg transition-[background-color,color,transform] duration-150 active:scale-[0.92] lg:h-8 lg:w-auto lg:bg-raised lg:px-4 lg:py-2 lg:text-12 lg:leading-4 lg:font-medium lg:hover:bg-raised-hover ${
            saved ? 'text-fg' : 'lg:text-fg-2 lg:hover:text-fg'
          }`}
        >
          <Star className={`size-5 shrink-0 lg:size-3.5 ${saved ? 'animate-pop-tap fill-accent text-accent' : ''}`} strokeWidth={1.7} />
          <span className="cap-trim hidden lg:inline">{saved ? 'Saved' : 'Save'}</span>
        </button>
        <button
          type="button"
          aria-label="Share post"
          onClick={share}
          className="inline-flex size-11 items-center justify-center rounded-pill text-fg transition-[background-color,color,transform] duration-150 active:scale-[0.92] lg:size-8 lg:bg-raised lg:text-fg-2 lg:hover:bg-raised-hover lg:hover:text-fg"
        >
          {shared ? <Check className="size-5 text-up lg:size-3.5" strokeWidth={2} /> : <Share className="size-5 lg:size-3.5" strokeWidth={1.7} />}
        </button>
      </div>
    </div>
  )
}

function ViewsSection({ post }: { post: Post }) {
  const views = useLiveViews(post)
  const [range, setRange] = useState<ViewsRange>(post.postedMin > 360 ? '6h' : 'all')
  const [hover, setHover] = useState<HoverPoint | null>(null)
  return (
    <section className="border-t border-line px-5 py-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="ios-footnote text-fg-3 lg:text-12 lg:leading-4 lg:tracking-normal">{hover !== null ? formatUnixClock(hover.time, true) : 'Views over time'}</div>
          <div className="ios-title-1 mt-1 font-normal text-fg lg:mt-1.5 lg:text-24 lg:leading-none lg:font-medium lg:tracking-normal">{compact(hover !== null ? hover.value : views, 2)}</div>
        </div>
        <Pills items={[{ value: '1h', label: '1H' }, { value: '6h', label: '6H' }, { value: 'all', label: 'All' }]} value={range} onChange={setRange} />
      </div>
      <div className="mt-4">
        <ViewsChart post={post} range={range} height={156} onHover={setHover} />
      </div>
    </section>
  )
}

function MatchedBlock({ post, token }: { post: Post; token: Token }) {
  const nav = useNav()
  const { ensureWallet } = useStore()
  const mcap = useLiveMcap(token)
  const [copied, setCopied] = useState(false)

  const copyCa = () => {
    navigator.clipboard?.writeText(token.ca).catch(() => {})
    setCopied(true)
    toast.info('Contract address copied', { id: 'copy-ca', description: shortAddress(token.ca), duration: 2000 })
    window.setTimeout(() => setCopied(false), 1500)
  }

  return (
    <Squircle cornerRadius={24} desktopCornerRadius={16} cornerSmoothing={0.6} className="bg-raised/70 p-4 lg:bg-surface">
      <button type="button" data-prefetch={prefetchKey('coin', token.id)} onClick={() => nav.openToken(token.id)} className="group flex w-full items-center gap-3 text-left">
        <CoinImage token={token} size={36} />
        <div className="min-w-0 flex-1">
          <div className="ios-callout truncate font-normal text-fg group-hover:text-grey-0 lg:text-14 lg:leading-4 lg:font-medium lg:tracking-normal">${token.ticker}</div>
          <div className="ios-footnote mt-0.5 truncate text-fg-3 lg:mt-1 lg:text-12 lg:leading-4 lg:tracking-normal">{token.name}</div>
        </div>
        <ChevronRight className="size-4 text-fg-3 transition-transform group-hover:translate-x-0.5 group-hover:text-fg" strokeWidth={1.5} />
      </button>

      <div className="mt-4 grid grid-cols-3 gap-3 border-t border-line pt-3.5">
        <Stat label="Market cap" value={cap(mcap, 2)} sub={<Change value={token.change24h} />} />
        <Stat label="Liquidity" value={usd(token.liquidity)} />
        <Stat label="Holders" value={compact(token.holders)} />
      </div>

      <div className="mt-3.5 flex flex-col gap-2.5 border-t border-line pt-3.5">
        <Row label="Discovery">{post.catch && <CatchTag type={post.catch} leadMin={post.leadMin} long />}</Row>
        {post.matchedMin !== undefined && (
          <Row label="Matched">
            <span>
              {formatTime(post.matchedMin, false)} <span className="text-fg-3">· {ago(post.matchedMin)} ago</span>
            </span>
          </Row>
        )}
        <Row label="Contract">
          <button
            type="button"
            className="inline-flex items-center gap-1.5 text-fg-2 transition-colors hover:text-fg"
            onClick={copyCa}
          >
            <span>{shortAddress(token.ca)}</span>
            {copied ? <Check className="size-3 text-up" strokeWidth={2} /> : <Copy className="size-3 text-fg-3" strokeWidth={1.5} />}
          </button>
        </Row>
      </div>

      <div className="mt-4 flex gap-2">
        <Button variant="secondary" size="md" className="h-11 flex-1 py-0 leading-4" data-prefetch={prefetchKey('coin', token.id)} onClick={() => nav.openToken(token.id)}>
          View coin
        </Button>
        <Button
          variant="primary"
          size="md"
          className="h-11 flex-1 py-0 leading-4"
          icon={<AssetIcon name="walletBuy" size={16} />}
          onClick={() => ensureWallet() && nav.openTrade(token.id)}
        >
          Buy ${token.ticker}
        </Button>
      </div>
    </Squircle>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 text-12 leading-4">
      <span className="text-fg-3">{label}</span>
      <span className="whitespace-nowrap text-fg">{children}</span>
    </div>
  )
}

function NoCoinBlock({ post }: { post: Post }) {
  const nav = useNav()
  const { ruleFor, removeAutoBuy, ensureWallet } = useStore()
  const rule = ruleFor('post', post.id)
  return (
    <Squircle cornerRadius={24} desktopCornerRadius={16} cornerSmoothing={0.6} className="bg-raised/70 p-4 lg:bg-surface">
      <div className="flex items-center gap-3">
        <CoinSlot />
        <div className="min-w-0 flex-1">
          <div className="ios-callout font-normal text-fg lg:text-14 lg:leading-4 lg:font-medium lg:tracking-normal">{noCoinWords(post).title}</div>
          <div className="ios-footnote mt-0.5 text-fg-3 lg:mt-1 lg:text-12 lg:leading-4 lg:tracking-normal">
            {noCoinWords(post).note}
          </div>
        </div>
      </div>

      {AUTO_BUY_OPEN && (<>
      <p className="ios-footnote mt-3 text-fg-3 lg:text-12 lg:leading-[1.45] lg:tracking-normal">
        Auto-buy purchases the first verified coin for this post within your market cap and copycat limits.
      </p>

      <div className="mt-4">
        {rule ? (
          <div className="flex items-center justify-between gap-3 rounded-pill bg-raised py-1.5 pr-1.5 pl-3.5">
            <div className="flex min-w-0 items-center gap-2 text-12 whitespace-nowrap">
              <span className={`size-1.5 shrink-0 rounded-full ${rule.paused ? 'bg-fg-3' : 'bg-accent'}`} />
              <span className="font-normal text-fg lg:font-medium">{sol(rule.amount)} SOL</span>
              <span className="text-fg-3">max {usd(rule.maxMcap, 0)} MC</span>
            </div>
            <div className="flex shrink-0 gap-1">
              <Button size="sm" variant="ghost" className="h-8 px-3 py-0" onClick={() => removeAutoBuy('post', post.id)}>
                Remove
              </Button>
              <Button size="sm" variant="secondary" className="h-8 bg-raised-hover px-3 py-0 hover:bg-line-strong" onClick={() => nav.openAutoBuy('post', post.id)}>
                Edit
              </Button>
            </div>
          </div>
        ) : (
          <Button
            variant="inverse"
            size="md"
            full
            className="h-11 py-0 leading-4"
            icon={<AssetIcon name="timer" size={16} />}
            onClick={() => ensureWallet() && nav.openAutoBuy('post', post.id)}
          >
            Set up Auto buy
          </Button>
        )}
      </div>
      </>)}
    </Squircle>
  )
}
