import { useEffect, useState } from 'react'
import { ArrowLeft, Star } from 'lucide-react'
import { useLiveMcap, useStore } from '@/app/providers/StoreProvider'
import { useNav } from '@/app/router'
import { Change, CoinImage } from '@/components/shared/Avatar'
import { Button, IconButton } from '@/components/ui/Button'
import { AssetIcon } from '@/components/ui/Icon'
import { hasOpenLayer } from '@/components/ui/Overlay'
import { Pills } from '@/components/ui/Pills'
import { Comments } from '@/features/posts/Comments'
import { TradePanel } from '@/features/trading/TradePanel'
import { usePushTransition } from '@/hooks/useEdgeSwipeBack'
import { useCoinTitle } from '@/hooks/useCoinTitle'
import { useElementSize } from '@/hooks/useElementSize'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { cap, compact, price, sol, usd } from '@/lib/format'
import { ensureCoin, prepareCoin } from '@/data/live'
import { Reveal } from '@/components/shared/Reveal'
import { Skeleton } from '@/components/ui/Primitives'
import { usePrepared } from '@/hooks/usePrepared'
import { prefetchKey } from '@/lib/prefetch'
import { coinService } from '@/services/coinService'
import { tradingService } from '@/services/tradingService'
import {
  ChartPanel,
  HoldersTable,
  PriceHeadline,
  SafetyList,
  TokenIdentity,
  TokenSource,
  TokenStats,
  TradesTable,
} from './TokenSections'
import { CoinPageLists, listsFolded, preparePanel } from './CoinPageLists'
import { TopTradersTable } from './TopTraders'

/* The Holders tab's count in the same short form as everywhere else on the page (31.6K, not 31567). */
const holderPill = (n: number | null): string | undefined => (n === null ? undefined : compact(n))

type Tab = 'trades' | 'holders' | 'traders' | 'safety' | 'comments'

function HeadStat({ label, value, className = '', lead }: { label: string; value: React.ReactNode; className?: string; lead?: boolean }) {
  return (
    <div className={`text-right ${className}`}>
      <div className="text-12 text-fg-5">{label}</div>
      <div className={`mt-1 whitespace-nowrap text-fg tabular-nums ${lead ? 'text-18 leading-5 font-medium' : 'text-14 leading-5'}`}>{value}</div>
    </div>
  )
}

function TokenDetailDesktopBody({ tokenId }: { tokenId: string }) {
  const token = coinService.getById(tokenId)!
  const nav = useNav()
  const mcap = useLiveMcap(token)
  useCoinTitle(token.ticker, mcap)
  const { isWatched, toggleWatch } = useStore()
  const [tab, setTab] = useState<Exclude<Tab, 'safety'>>('trades')
  const [chartRef, chartSize] = useElementSize<HTMLDivElement>()
  const watched = isWatched('coins', token.id)

  /* The coin's own page reads (about, holders); asked again while the page stays open. */
  useEffect(() => {
    void ensureCoin(token.id)
    const again = window.setInterval(() => void ensureCoin(token.id), 15_000)
    return () => window.clearInterval(again)
  }, [token.id])

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || hasOpenLayer()) return
      nav.close('token')
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [nav])

  return (
    /* ★ The lists run the page's full height on the left; the coin's own header sits above the chart, its name level
       with the lists' headings (the owner, 2026-12-13, after fomo's coin page). The header is the lists' heading row's
       height plus its border, so the two read as one line. */
    <div className="absolute inset-0 z-20 flex gap-4 bg-canvas">
      {/* The lists on the left (CoinPageLists.tsx; the owner, 2026-12-13), folding to a thin rail with [. */}
      <CoinPageLists token={token} />
      <div className="flex min-w-0 flex-1 flex-col gap-4">
      {/* No back button on desktop (the owner, 2026-12-13): the browser's back, Esc and the top menu leave the page. */}
      <header className="flex h-[54px] shrink-0 items-center gap-3.5">
        <div className="min-w-0 flex-1">
          <TokenIdentity token={token} size={40} hideWatch />
        </div>
        <div className="flex shrink-0 items-center gap-6">
          {/* Option A (the owner, 2026-12-11): Liquidity beside the cap, the cap the bigger of the two. Desktop only; the phone's headline is unchanged. */}
          <HeadStat label="Market cap" value={cap(mcap, 2)} className="min-w-[82px]" lead />
          <HeadStat label="Liquidity" value={usd(token.liquidity)} className="min-w-[64px]" />
          <HeadStat label="Price" value={price(token.price)} className="min-w-[96px]" />
          <HeadStat label="24h" value={<Change value={token.change24h} className="text-14" />} className="min-w-[54px]" />
          <IconButton label={watched ? 'Remove from Watchlist' : 'Save to Watchlist'} size={36} onClick={() => toggleWatch('coins', token.id)}>
            <Star className={`size-4 ${watched ? 'animate-pop-tap fill-accent text-accent' : ''}`} strokeWidth={1.5} />
          </IconButton>
        </div>
      </header>

      <div className="grid min-h-0 min-w-0 flex-1 grid-cols-[minmax(0,1fr)_380px] gap-4">
        <section className="scrollbar-thin min-h-0 overflow-y-auto rounded-panel border border-line bg-canvas">
          <div ref={chartRef} className="h-[min(500px,54vh)] p-4">
            {/* The box's inner height less the 44px interval bar: the chart reaches the bottom, no empty band under it
                (the owner, 2026-12-14). The CoinGecko credit hangs in the box's bottom padding. */}
            <ChartPanel token={token} height={Math.max(200, (chartSize.height || 440) - 46)} />
          </div>
          <div className="sticky top-0 z-10 border-y border-line bg-canvas px-4 py-3">
            <Pills
              items={[
                { value: 'trades', label: 'Trades' },
                { value: 'holders', label: 'Holders', count: holderPill(coinService.getHolderCount(token).count) },
                { value: 'traders', label: 'Top traders' },
                { value: 'comments', label: 'Comments' },
              ]}
              value={tab}
              onChange={setTab}
            />
          </div>
          <div key={tab} className="animate-view-in pt-3 pb-6">
            {tab === 'trades' && <TradesTable token={token} />}
            {tab === 'holders' && <HoldersTable token={token} />}
            {tab === 'traders' && <TopTradersTable token={token} />}
            {tab === 'comments' && (
              /* What members say about this coin (features/posts/Comments.tsx); only its holders can like. */
              <div className="px-4 pt-1">
                <Comments key={token.ca} subject={`coin:${token.ca}`} about={`$${token.ticker}`} />
              </div>
            )}
          </div>
        </section>

        <aside className="scrollbar-thin min-h-0 overflow-y-auto rounded-panel border border-line bg-canvas">
          <section className="p-4">
            <TradePanel token={token} surface="canvas" />
          </section>
          <section className="border-t border-line p-4">
            <h3 className="mb-3 text-14 text-fg">Source</h3>
            <TokenSource token={token} />
          </section>
          <section className="border-t border-line p-4">
            <h3 className="mb-4 text-14 text-fg">Market</h3>
            <TokenStats token={token} cols={2} header />
          </section>
          <section className="border-t border-line pt-4">
            {/* Its heading and GT Score chip are the list's own (TokenSections.tsx SafetyList); "N of 20" opens Top traders. */}
            <SafetyList token={token} onTraders={() => setTab('traders')} />
          </section>
        </aside>
      </div>
      </div>
    </div>
  )
}

function TokenDetailMobileBody({ tokenId }: { tokenId: string }) {
  const token = coinService.getById(tokenId)!
  const nav = useNav()
  const mcap = useLiveMcap(token)
  useCoinTitle(token.ticker, mcap)
  const isTablet = useMediaQuery('(min-width: 768px)')
  const { ensureWallet, isWatched, toggleWatch } = useStore()
  const [tab, setTab] = useState<Tab>('trades')
  const [scrolled, setScrolled] = useState(false)
  const watched = isWatched('coins', token.id)
  const push = usePushTransition(() => nav.close('token'))

  useEffect(() => {
    void ensureCoin(token.id)
    const again = window.setInterval(() => void ensureCoin(token.id), 15_000)
    return () => window.clearInterval(again)
  }, [token.id])

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !hasOpenLayer()) push.dismiss()
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [push.dismiss])

  return (
    <div className="fixed inset-0 z-30 overflow-hidden">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-black/55"
        style={push.scrimStyle}
      />
      <div
        {...push.handlers}
        style={push.panelStyle}
        className="relative flex h-full w-full flex-col bg-canvas shadow-[-16px_0_40px_rgba(0,0,0,0.65)]"
      >
      <header className="glass-bar flex min-h-[52px] shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] px-3 pt-[max(6px,env(safe-area-inset-top))] pb-1.5 md:px-4">
        <IconButton label="Back" size={44} className="-ml-1.5 shrink-0 text-fg" onClick={push.dismiss}>
          <ArrowLeft className="size-5" strokeWidth={1.75} />
        </IconButton>
        <div
          className={`flex min-w-0 flex-1 items-center justify-center gap-2 transition-opacity duration-200 ${
            scrolled ? 'opacity-100' : 'pointer-events-none opacity-0'
          }`}
        >
          <CoinImage token={token} size={20} round />
          <span className="ios-headline truncate text-fg">${token.ticker}</span>
          <span className="ios-footnote shrink-0 font-normal whitespace-nowrap text-fg-2 tabular-nums">{cap(mcap, 2)}</span>
        </div>
        <IconButton
          label={watched ? 'Remove from Watchlist' : 'Save to Watchlist'}
          size={44}
          className="-mr-1.5 shrink-0 text-fg"
          onClick={() => toggleWatch('coins', token.id)}
        >
          <Star className={`size-5 ${watched ? 'animate-pop-tap fill-accent text-accent' : 'text-fg'}`} strokeWidth={1.75} />
        </IconButton>
      </header>
      <div
        onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 110)}
        className="scrollbar-none min-h-0 flex-1 overflow-y-auto overscroll-contain"
      >
        <div className="md:mx-auto md:w-full md:max-w-[720px]">
          <div className="flex flex-col gap-5 px-4 pt-4 md:px-6">
            <TokenIdentity token={token} hideWatch />
            <PriceHeadline token={token} />
            <ChartPanel token={token} height={isTablet ? 290 : 236} />
          </div>
          <div className="mt-6 border-t border-line p-4 md:px-6">
            <TokenStats token={token} />
          </div>
          <div className="border-t border-line p-4 md:px-6">
            <h3 className="ios-headline mb-3 text-fg">Source</h3>
            <TokenSource token={token} />
          </div>
          <div className="glass-bar scrollbar-none sticky top-0 z-10 overflow-x-auto border-y border-white/[0.08] px-4 py-2.5 md:px-6">
            <Pills
              items={[
                { value: 'trades', label: 'Trades' },
                { value: 'holders', label: 'Holders' },
                { value: 'traders', label: 'Top traders' },
                { value: 'safety', label: 'Safety' },
                { value: 'comments', label: 'Comments' },
              ]}
              value={tab}
              onChange={setTab}
            />
          </div>
          <div className="pt-3 pb-6 md:px-2">
            {tab === 'trades' && <TradesTable token={token} dense={!isTablet} />}
            {tab === 'holders' && <HoldersTable token={token} />}
            {tab === 'traders' && <TopTradersTable token={token} dense={!isTablet} />}
            {tab === 'safety' && <SafetyList token={token} phone onTraders={() => setTab('traders')} />}
            {tab === 'comments' && (
              /* What members say about this coin (features/posts/Comments.tsx); only its holders can like. */
              <div className="px-4 pt-1">
                <Comments key={token.ca} subject={`coin:${token.ca}`} about={`$${token.ticker}`} />
              </div>
            )}
          </div>
        </div>
      </div>
      <div className="glass-bar shrink-0 border-t border-white/[0.08] px-4 pt-3 pb-[max(14px,env(safe-area-inset-bottom))]">
        <div className="md:mx-auto md:w-full md:max-w-[720px]">
          <div className="flex gap-2.5">
            <Button size="lg" variant="secondary" className="flex-1" onClick={() => ensureWallet() && nav.openTrade(token.id, 'sell')}>
              Sell
            </Button>
            <Button
              size="lg"
              variant="primary"
              className="flex-[2]"
              icon={<AssetIcon name="walletBuy" size={16} />}
              onClick={() => ensureWallet() && nav.openTrade(token.id, 'buy')}
            >
              Buy ${token.ticker}
            </Button>
          </div>
        </div>
      </div>
      </div>
    </div>
  )
}

/*
 * ★ THE COIN PAGE OPENS WHOLE (the owner, 2026-12-12: "everything should be loaded together, including token
 * chart pages, all information on that page ... like bang"). Before, it drew its header at once and then the
 * pictures, the cap, the chart and the holders one after another over 0.8 s. Now it shows one placeholder in
 * the page's own shape until every read the page draws from has landed (data/live/prepare.ts `prepareCoin`)
 * and its pictures are in (components/shared/Reveal.tsx), then all of it at once. A coin hovered or pressed on
 * the way here (lib/prefetch.ts) has usually landed already and opens with no placeholder at all.
 */
function useCoinReady(tokenId: string, withLists = false): boolean {
  /* The desktop page also waits for its left lists' pictures (CoinPageLists.tsx), under its own key so a hover's
     prepared coin does not let the lists draw a beat late. */
  const ready = usePrepared(withLists ? `lists+${prefetchKey('coin', tokenId)}` : prefetchKey('coin', tokenId), () =>
    withLists ? Promise.all([prepareCoin(tokenId), preparePanel(tokenId)]) : prepareCoin(tokenId),
  )
  return ready && coinService.getById(tokenId) !== undefined
}

function CoinPagePlaceholderDesktop({ onBack }: { onBack: () => void }) {
  return (
    <div className="absolute inset-0 z-20 flex gap-4 bg-canvas" aria-busy>
      {listsFolded() ? (
        <aside className="w-14 shrink-0 rounded-panel border border-line" />
      ) : (
        <aside className="flex w-[340px] shrink-0 flex-col gap-3 rounded-panel border border-line p-4">
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-7 w-64" />
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-11 w-full" />
          ))}
        </aside>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-4">
      <header className="flex h-[54px] shrink-0 items-center gap-3.5">
        <Skeleton className="size-10 shrink-0 rounded-full" />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-3 w-64" />
        </div>
        <div className="flex shrink-0 items-center gap-6">
          <Skeleton className="h-9 w-20" />
          <Skeleton className="h-9 w-16" />
          <Skeleton className="h-9 w-24" />
          <Skeleton className="h-9 w-14" />
        </div>
      </header>
      <div className="grid min-h-0 min-w-0 flex-1 grid-cols-[minmax(0,1fr)_380px] gap-4">
        <section className="flex min-h-0 flex-col gap-4 rounded-panel border border-line p-4">
          <Skeleton className="h-[min(440px,48vh)] w-full" />
          <Skeleton className="h-8 w-60" />
          <Skeleton className="h-40 w-full" />
        </section>
        <aside className="flex min-h-0 flex-col gap-4 rounded-panel border border-line p-4">
          <Skeleton className="h-64 w-full" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-32 w-full" />
        </aside>
      </div>
      </div>
    </div>
  )
}

function CoinPagePlaceholderMobile({ onBack }: { onBack: () => void }) {
  return (
    <div className="fixed inset-0 z-30 flex flex-col bg-canvas" aria-busy>
      <header className="glass-bar flex min-h-[52px] shrink-0 items-center gap-2 border-b border-white/[0.08] px-3 pt-[max(6px,env(safe-area-inset-top))] pb-1.5 md:px-4">
        <IconButton label="Back" size={44} className="-ml-1.5 shrink-0 text-fg" onClick={onBack}>
          <ArrowLeft className="size-5" strokeWidth={1.75} />
        </IconButton>
      </header>
      <div className="flex flex-col gap-5 px-4 pt-4 md:mx-auto md:w-full md:max-w-[720px] md:px-6">
        <div className="flex items-center gap-3">
          <Skeleton className="size-12 shrink-0 rounded-full" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-3 w-48" />
          </div>
        </div>
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-[236px] w-full md:h-[290px]" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-20 w-full" />
      </div>
    </div>
  )
}

export function TokenDetailDesktop({ tokenId }: { tokenId: string }) {
  const nav = useNav()
  return (
    <Reveal ready={useCoinReady(tokenId, true)} className="absolute inset-0 z-20 animate-view-in" placeholder={<CoinPagePlaceholderDesktop onBack={() => nav.close('token')} />}>
      <TokenDetailDesktopBody tokenId={tokenId} />
    </Reveal>
  )
}

export function TokenDetailMobile({ tokenId }: { tokenId: string }) {
  const nav = useNav()
  return (
    <Reveal ready={useCoinReady(tokenId)} placeholder={<CoinPagePlaceholderMobile onBack={() => nav.close('token')} />}>
      <TokenDetailMobileBody tokenId={tokenId} />
    </Reveal>
  )
}
