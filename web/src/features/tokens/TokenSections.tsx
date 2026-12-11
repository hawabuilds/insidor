import { useEffect, useState } from 'react'
import { AlertTriangle, ChartCandlestick, ChartSpline, Check, ChevronRight, Copy, Globe, Star } from 'lucide-react'
import { toast } from 'sonner'
import { useLiveMcap, useLiveViews, useStore } from '@/app/providers/StoreProvider'
import { useNav } from '@/app/router'
import { Avatar, Change, CoinImage } from '@/components/shared/Avatar'
import { CatchTag, CoinStatus } from '@/components/shared/CoinBadges'
import { CoinChart } from '@/components/shared/CoinChart'
import { PostViewsBadge } from '@/components/shared/PostViews'
import { IconButton } from '@/components/ui/Button'
import { AssetIcon } from '@/components/ui/Icon'
import { Pills } from '@/components/ui/Pills'
import { LiveNum, Stat } from '@/components/ui/Primitives'
import { Squircle } from '@/components/ui/Squircle'
import { CHART_VIEWS, ensureCoin, getCoinDetail, mintedAtOf, viewLabel, type ChartView } from '@/data/live'
import { followCoin } from '@/data/live/live-trades'
import { PostHeader, PostMedia } from '@/features/posts/PostCard'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { ago, compact, price, shortAddress, sol, usd } from '@/lib/format'
import { coinService } from '@/services/coinService'
import { narrativeService } from '@/services/narrativeService'
import { postService } from '@/services/postService'
import type { Post, Token } from '@/types/domain'

export function TokenIdentity({ token, size = 40, hideWatch }: { token: Token; size?: number; hideWatch?: boolean }) {
  const { isWatched, toggleWatch } = useStore()
  const [copied, setCopied] = useState(false)
  const watched = isWatched('coins', token.id)

  const copyCa = () => {
    navigator.clipboard?.writeText(token.ca).catch(() => {})
    setCopied(true)
    toast.info('Contract address copied', { id: 'copy-ca', description: shortAddress(token.ca), duration: 2000 })
    window.setTimeout(() => setCopied(false), 1500)
  }

  return (
    <div className="flex min-w-0 items-center gap-3">
      <CoinImage token={token} size={size} transitionName={`token-icon-${token.id}`} />
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="ios-title-2 truncate font-normal text-fg lg:text-18 lg:leading-6 lg:font-medium lg:tracking-normal">{token.name}</h1>
          <CoinStatus kind={coinService.getStatus(token)} />
        </div>
        <div className="ios-footnote mt-0.5 flex items-center gap-3 text-fg-4 lg:mt-1 lg:text-12 lg:leading-4 lg:text-fg-5 lg:tracking-normal">
          <span className="text-fg-3">${token.ticker}</span>
          <button className="inline-flex items-center gap-1 transition-colors hover:text-fg" onClick={copyCa}>
            {shortAddress(token.ca)}
            {copied ? <Check className="size-3 text-up" strokeWidth={2} /> : <Copy className="size-3" strokeWidth={1.5} />}
          </button>
          <span>{ago(token.ageMin)}</span>
          <CoinLinks token={token} />
        </div>
      </div>
      {!hideWatch && (
        <IconButton label={watched ? 'Remove from Watchlist' : 'Save to Watchlist'} className="ml-auto" onClick={() => toggleWatch('coins', token.id)}>
          <Star className={`size-4 ${watched ? 'fill-accent text-accent' : ''}`} strokeWidth={1.5} />
        </IconButton>
      )}
    </div>
  )
}

/*
 * ★ THE COIN'S OWN LINKS, AFTER ITS AGE (the owner, 2026-12-11, coin page option A): its X, Telegram,
 * website and TikTok as small grey marks, the ones the read already sends (services/read coin-about.ts,
 * one per kind). A coin with none shows nothing: no greyed-out mark for a link that does not exist.
 * Each opens in a new tab; the label names where it goes, for a screen reader and on hover.
 */
const LINK_MARK: Record<string, string> = { x: '/assets/94563.svg', telegram: '/assets/landing/icon-telegram-plane.svg', tiktok: '/assets/fcb03.svg' }
function CoinLinks({ token }: { token: Token }) {
  useStore()
  const links = getCoinDetail(token.id)?.links ?? []
  if (links.length === 0) return null
  return (
    <span className="flex items-center gap-2.5">
      {links.map((l) => (
        <a
          key={l.kind}
          href={l.url}
          target="_blank"
          rel="noopener noreferrer"
          title={l.label}
          aria-label={l.label}
          className="inline-flex size-4 items-center justify-center opacity-60 transition-opacity hover:opacity-100"
        >
          {LINK_MARK[l.kind] ? (
            <img src={LINK_MARK[l.kind]} alt="" className={`brightness-0 invert ${l.kind === 'x' ? 'size-3' : 'size-3.5'}`} draggable={false} />
          ) : (
            <Globe className="size-3.5 text-fg" strokeWidth={1.75} />
          )}
        </a>
      ))}
    </span>
  )
}

export function PriceHeadline({ token }: { token: Token }) {
  const mcap = useLiveMcap(token)
  return (
    <div className="tabular-nums">
      <div className="ios-footnote text-fg-3">Market cap</div>
      <div className="mt-0.5 flex items-baseline gap-2.5">
        <LiveNum className="ios-large-title font-normal text-fg lg:font-semibold">{usd(mcap, 2)}</LiveNum>
        <Change value={token.change24h} className="ios-subhead font-normal lg:font-medium" />
        <span className="ios-footnote text-fg-4">24h</span>
      </div>
      <div className="ios-footnote mt-1 text-fg-3">{price(token.price)}</div>
    </div>
  )
}

export function ChartPanel({ token, height }: { token: Token; height: number }) {
  const source = token.postId ? postService.getById(token.postId) : undefined
  const isTabletOrUp = useMediaQuery('(min-width: 768px)')
  /* All first, the coin's whole life (series.ts CHART_VIEWS); `step` sizes All up while its read comes back full. */
  const [view, setViewState] = useState<ChartView>('all')
  const [step, setStep] = useState(0)
  const setView = (v: ChartView) => {
    setViewState(v)
    setStep(0)
  }
  /* Every trade of this coin as it lands, while its chart is on screen (live-trades.ts): the last candle,
     the trades list and the cap move with each fill between the reads. */
  useEffect(() => followCoin(token.id), [token.id])
  const [chartMode, setChartMode] = useState<'candle' | 'line'>('candle')
  const [metric, setMetric] = useState<'mcap' | 'price'>('mcap')
  const effectiveMode: 'candle' | 'line' = isTabletOrUp ? chartMode : 'candle'
  /* The chart is drawn in market cap; the price view scales it by the coin's own price over its cap. */
  const perCap = token.price !== null && token.mcap ? token.price / token.mcap : null
  const fmt = (v: number) => (metric === 'mcap' ? usd(v, 2) : price(perCap === null ? null : v * perCap))
  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-nowrap items-center justify-between gap-2 pb-3">
        <Pills
          contained
          compact={!isTabletOrUp}
          items={CHART_VIEWS.map((v) => ({ value: v, label: viewLabel(v) }))}
          value={view}
          onChange={setView}
        />
        <div className="flex shrink-0 items-center gap-2">
          {isTabletOrUp && (
            <Pills
              contained
              items={[
                { value: 'candle', label: <ChartCandlestick className="size-3.5" strokeWidth={1.6} />, title: 'Candlestick chart' },
                { value: 'line', label: <ChartSpline className="size-3.5" strokeWidth={1.6} />, title: 'Line chart' },
              ]}
              value={chartMode}
              onChange={setChartMode}
            />
          )}
          <Pills
            contained
            compact={!isTabletOrUp}
            items={[
              { value: 'mcap', label: 'MCap' },
              { value: 'price', label: 'Price' },
            ]}
            value={metric}
            onChange={setMetric}
          />
        </div>
      </div>
      <div className="min-h-0 flex-1">
        <CoinChart
          token={token}
          view={view}
          step={step}
          onFullRead={() => setStep((n) => (n < 5 ? n + 1 : n))}
          mode={effectiveMode}
          scale="normal"
          height={height}
          format={fmt}
          createdAt={mintedAtOf(token.id) ?? (token.ageMin === null ? null : Date.now() - token.ageMin * 60_000)}
          postedAt={source ? Date.now() - source.postedMin * 60_000 : null}
        />
      </div>
    </div>
  )
}

/** The coin's figures. `header` drops Liquidity and Age: on desktop Liquidity sits beside the cap in the header and the age beside the name, so neither shows twice. */
export function TokenStats({ token, cols = 3, header }: { token: Token; cols?: 2 | 3; header?: boolean }) {
  return (
    <div className={`grid ${cols === 3 ? 'grid-cols-3' : 'grid-cols-2'} gap-x-4 gap-y-5`}>
      {!header && <Stat label="Liquidity" value={usd(token.liquidity)} />}
      <Stat label="Volume 24h" value={usd(token.vol24h)} />
      <Stat label="Holders" value={compact(token.holders)} />
      <Stat label="Volume 1h" value={usd(token.vol1h)} />
      <Stat label="Trades 1h" value={compact(token.trades1h)} />
      {!header && <Stat label="Age" value={ago(token.ageMin)} />}
    </div>
  )
}

export function TradesTable({ token, dense }: { token: Token; dense?: boolean }) {
  useStore()
  const trades = coinService.getRecentTrades(token)
  const cols = dense
    ? 'grid-cols-[52px_52px_minmax(0,1fr)_minmax(0,1fr)]'
    : 'grid-cols-[56px_56px_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_110px]'
  return (
    <div className="ios-footnote tabular-nums lg:text-12 lg:leading-4 lg:tracking-normal">
      <div className={`ios-caption-1 grid ${cols} items-center gap-3 px-4 py-2 text-fg-4 lg:text-12 lg:text-fg-5`}>
        <span>Age</span>
        <span>Type</span>
        <span className="text-right">MC</span>
        <span className="text-right">SOL</span>
        {!dense && <span className="text-right">Amount</span>}
        {!dense && <span className="text-right">Trader</span>}
      </div>
      {trades.length === 0 && <p className="px-4 py-8 text-center text-fg-5">No trades read for this coin yet.</p>}
      <ul className="flex flex-col gap-0.5 px-2">
        {trades.slice(0, dense ? 14 : 24).map((t) => (
          <li
            key={t.id}
            className={`grid ${cols} items-center gap-3 rounded-card px-2 py-2.5 transition-colors duration-150 hover:bg-surface`}
          >
            <span className="whitespace-nowrap text-fg-5">{t.secAgo < 120 ? `${t.secAgo}s` : ago(t.secAgo / 60)}</span>
            <span className={`whitespace-nowrap ${t.side === 'buy' ? 'text-up' : 'text-down'}`}>{t.side === 'buy' ? 'Buy' : 'Sell'}</span>
            <span className="text-right whitespace-nowrap text-fg-2">{usd(t.mcap)}</span>
            <span className={`text-right whitespace-nowrap ${t.side === 'buy' ? 'text-up' : 'text-down'}`}>{sol(t.sol, t.sol !== null && t.sol < 1 ? 4 : 2)}</span>
            {!dense && <span className="text-right whitespace-nowrap text-fg-2">{compact(t.tokens)}</span>}
            {!dense && <span className="text-right whitespace-nowrap text-fg-5">{shortAddress(t.trader)}</span>}
          </li>
        ))}
      </ul>
    </div>
  )
}

const share = (v: number | null | undefined, digits = 1) => (v == null ? '—' : `${v.toFixed(digits)}%`)

export function HoldersTable({ token }: { token: Token }) {
  useStore()
  const holders = coinService.getHolders(token)
  const why = getCoinDetail(token.id)?.holdersWhy
  return (
    <div className="tabular-nums">
      <div className="flex justify-between px-4 pb-2.5 text-12 text-fg-5">
        <span>{token.holders === null ? 'Holder count not read' : `${compact(token.holders)} holders`}</span>
        <span>{token.safety?.top10 == null ? 'Top 10 share not read' : `Top 10 hold ${share(token.safety.top10)}`}</span>
      </div>
      {holders === null && (
        <p className="px-4 py-8 text-center text-12 text-fg-5">{why ? 'Holders have not been read for this coin.' : 'Reading holders…'}</p>
      )}
      <ol className="flex flex-col gap-0.5 px-2">
        {(holders ?? []).map((h, i) => {
          const isPool = /pool/i.test(h.label ?? '')
          const concentrated = !isPool && h.pct !== null && h.pct >= 10
          return (
            <li key={h.address} className="flex items-center gap-3 rounded-card px-2 py-2.5 text-12 transition-colors duration-150 hover:bg-surface">
              <span className="w-5 text-fg-5">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate text-fg-2">
                {shortAddress(h.address)}
                {h.label && <span className="ml-2 text-fg-5">{h.label}</span>}
              </span>
              <span className="h-1 w-16 overflow-hidden rounded-pill bg-raised">
                <span className={`block h-full ${concentrated ? 'bg-warn' : 'bg-fg-3'}`} style={{ width: `${Math.min(100, (h.pct ?? 0) * 3)}%` }} />
              </span>
              <span className={`w-12 text-right whitespace-nowrap ${concentrated ? 'text-warn' : 'text-fg'}`}>{share(h.pct, 2)}</span>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

export function SafetyList({ token }: { token: Token }) {
  useStore()
  useEffect(() => {
    void ensureCoin(token.id)
  }, [token.id])
  const s = token.safety
  /* Only what the holder read measures. A row with no reading says so and is neither a pass nor a flag:
     "all clear" is claimed only when every row was actually read. */
  const row = (label: string, v: number | null | undefined, limit: number) => ({ label, value: share(v), ok: v == null ? null : v <= limit })
  const rows = [row('Top 10 holders', s?.top10, 30), row('Creator holding', s?.devHolding, 5), row('Held by snipers', s?.snipers, 5)]
  const flags = rows.filter((r) => r.ok === false).length
  const unread = rows.filter((r) => r.ok === null).length
  return (
    <div>
      <div className={`px-4 pb-3 text-12 ${flags ? 'text-warn' : 'text-fg-5'}`}>
        {flags ? `${flags} ${flags === 1 ? 'flag' : 'flags'} found` : unread ? 'Not read yet' : 'These checks are clear'}
      </div>
      <ul>
        {rows.map((r) => (
          <li key={r.label} className="ios-subhead flex items-center gap-3 border-t border-line px-4 py-3.5 lg:py-3 lg:text-12 lg:leading-4 lg:tracking-normal">
            {r.ok === null ? (
              <span className="size-3.5 shrink-0 text-center text-fg-5">·</span>
            ) : r.ok ? (
              <Check className="size-3.5 shrink-0 text-up" strokeWidth={2} />
            ) : (
              <AlertTriangle className="size-3.5 shrink-0 text-warn" strokeWidth={1.75} />
            )}
            <span className="flex-1 text-fg-2">{r.label}</span>
            <span className={`font-normal ${r.ok === false ? 'text-warn' : 'text-fg'}`}>{r.value}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function OriginPostCard({ post }: { post: Post }) {
  const nav = useNav()
  const views = useLiveViews(post)
  return (
    <Squircle cornerRadius={24} desktopCornerRadius={12} cornerSmoothing={0.6} className="overflow-hidden bg-surface">
      <button onClick={() => nav.openPost(post.id)} className="flex w-full gap-3 p-4 text-left transition-colors hover:bg-raised lg:p-3.5">
        <Avatar account={postService.getAccountById(post.accountId)} size={24} />
        <div className="min-w-0 flex-1">
          <PostHeader post={post} />
          <p className="clamp-2 mt-2 text-12 text-fg-2">{post.text}</p>
          {/* The post's picture or video, small (the owner, 2026-12-11: "similar size or little bigger"
              than the card was): the feed's own box held to PostMedia's `small` limits. */}
          {post.media && (
            <div className="mt-2.5">
              <PostMedia post={post} small />
            </div>
          )}
          <div className="mt-3 flex items-center justify-between gap-2">
            <PostViewsBadge views={views} />
            {post.catch && <CatchTag type={post.catch} leadMin={post.leadMin} long />}
          </div>
        </div>
      </button>
    </Squircle>
  )
}

export function TokenSource({ token }: { token: Token }) {
  const nav = useNav()
  const post = token.postId ? postService.getById(token.postId) : undefined
  if (post) return <OriginPostCard post={post} />
  const narrative = token.narrativeId ? narrativeService.getById(token.narrativeId) : undefined
  if (narrative)
    return (
      <Squircle cornerRadius={24} desktopCornerRadius={12} cornerSmoothing={0.6} className="overflow-hidden bg-surface">
        <button onClick={() => nav.openNarrative(narrative.id)} className="flex w-full items-center gap-3 p-4 text-left transition-colors hover:bg-raised lg:p-3.5">
          <AssetIcon name="layers" size={20} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-12 text-fg">
              {narrative.title}
              <CoinStatus kind="story" minimal />
            </div>
            <div className="mt-1 flex items-center gap-2.5 text-12 text-fg-3">
              <span>Story coin for narrative</span>
              <span>{narrative.postCount} posts</span>
            </div>
          </div>
          <ChevronRight className="size-4 text-fg-3" strokeWidth={1.5} />
        </button>
      </Squircle>
    )
  const resembles = postService.findSimilarSourcePost(token.id)
  return (
    <Squircle
      cornerRadius={24}
      desktopCornerRadius={12}
      cornerSmoothing={0.6}
      stroke="var(--color-line)"
      strokePosition="inside"
      className="bg-surface p-4 lg:p-3.5"
    >
      <CoinStatus kind={coinService.getStatus(token)} />
      <p className="mt-2 text-12 text-fg-3">This coin has not been verified for any post or narrative.</p>
      {resembles && (
        <button onClick={() => nav.openPost(resembles.id)} className="mt-2.5 inline-flex items-center text-12 text-accent-text transition-colors hover:text-fg">
          Uses a name similar to @{postService.getAccountById(resembles.accountId).handle}’s post
          <ChevronRight className="size-3.5" strokeWidth={1.5} />
        </button>
      )}
    </Squircle>
  )
}
