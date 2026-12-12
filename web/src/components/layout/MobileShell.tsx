import { useEffect, useRef, useState } from 'react'
import { Fire03Icon, Search01Icon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { ArrowLeft, Settings, X } from 'lucide-react'
import { createPortal } from 'react-dom'
import { useStore } from '@/app/providers/StoreProvider'
import { NavContext, useRouter } from '@/app/router'
import { CoinImage } from '@/components/shared/Avatar'
import { Button, IconButton } from '@/components/ui/Button'
import { AssetIcon } from '@/components/ui/Icon'
import { Wordmark } from '@/components/ui/Wordmark'
import { KeyholeMark } from '@/components/shared/KeyholeMark'
import { Sheet } from '@/components/ui/Overlay'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { Navbar } from './Navbar'
import { AuthPromptBody, authTitle } from '@/features/auth/AuthPrompt'
import { AutoBuyForm } from '@/features/auto-buy/AutoBuyForm'
import { BoardView } from '@/features/board/BoardView'
import { NarrativesMobile } from '@/features/narratives/NarrativesView'
import { ActivityView } from '@/features/notifications/ActivityView'
import { ChooseCoin } from '@/features/posts/ChooseCoin'
import { PostDetail } from '@/features/posts/PostDetail'
import { PostsMobile } from '@/features/posts/PostsView'
import { PersonProfileView } from '@/features/profile/PersonProfileView'
import { ProfileView } from '@/features/profile/ProfileView'
import { SearchBody, useSearchSelect, useSearchView } from '@/features/search/GlobalSearch'
import { flattenSearchResults } from '@/features/search/SearchResults'
import { SettingsView } from '@/features/settings/SettingsView'
import { TokenDetailMobile } from '@/features/tokens/TokenDetail'
import { TradePanel } from '@/features/trading/TradePanel'
import { WalletView } from '@/features/wallet/WalletView'
import { WatchlistView } from '@/features/watchlist/WatchlistView'
import { sol } from '@/lib/format'
import { coinService } from '@/services/coinService'
import { postService } from '@/services/postService'
import { type SearchScope } from '@/services/searchService'
import { useInbox } from '@/session/alerts'
import { InstallPrompt } from './InstallPrompt'
import { PushAsk } from '@/features/notifications/PushAsk'
import { PAGE_LABELS, PRIMARY_NAV_ITEMS } from './navItems'
import { HideBar } from '@/features/owner/OwnerPost'
import { NarrativeHideBar } from '@/features/owner/OwnerNarrative'
import { KeptPage } from './KeptPage'

export function MobileShell() {
  const nav = useRouter()
  const store = useStore()
  const isTablet = useMediaQuery('(min-width: 768px)')
  const r = nav.route
  const post = r.postId ? postService.getById(r.postId) : undefined
  const tradeToken = r.trade ? coinService.getById(r.trade.id) : undefined
  const choosePost = r.chooseCoin ? postService.getById(r.chooseCoin) : undefined
  /* Every unread notification as the alert service counts them; not yet said (null) shows no dot. */
  const unread = useInbox().unread ?? 0
  /* Someone else's profile is a page you go into, as Wallet is: Back, not the Profile tab. */
  const person = !r.search && r.page === 'profile' && r.person !== null
  const ownProfile = !r.search && r.page === 'profile' && r.person === null
  const secondary = !r.search && (r.page === 'wallet' || r.page === 'activity' || r.page === 'settings' || r.page === 'watchlist' || person)
  /*
   * ONE SLIM TOP BAR ON EVERY MAIN PAGE (the owner, 2026-12-08): the wallet, the bell and settings
   * top right wherever you are, as trading apps keep money and alerts one tap away. On the left the
   * page's name, or the wordmark on Home only ("we don't need the logo on top left for every
   * page"); the pages themselves no longer repeat their name under it. Wallet, alerts, settings and
   * Saved are pages you go into, so they get a Back bar instead; Saved goes back to the profile it
   * is opened from (the owner: the watchlist lives in the profile, not the bottom bar).
   */
  const home = !r.search && r.page === 'posts'
  /* While the app is up the page itself never scrolls (globals.css `app-shell`): the iPhone home-screen fix. */
  useEffect(() => {
    document.documentElement.classList.add('app-shell')
    return () => document.documentElement.classList.remove('app-shell')
  }, [])
  /*
   * A title only where it says something the screen does not (the owner, 2026-12-08): Search and
   * Profile have none, their box and their name under the banner say what the page is.
   */
  const pageName = PAGE_LABELS[r.page]

  return (
    <NavContext.Provider value={nav}>
      {/* Pinned to the screen's four edges, not sized by 100dvh: an iPhone home-screen app reports a
          dynamic viewport shorter than the screen, which left the tab bar floating above an empty band
          at the bottom (the owner, 2026-12-09). The bar's own padding keeps it clear of the home indicator. */}
      <div className="fixed inset-0 flex flex-col bg-canvas">
        {isTablet ? (
          <div className="w-full shrink-0 px-6 pt-5 pb-3">
            <Navbar />
          </div>
        ) : (
          <header className="relative z-30 flex min-h-[54px] shrink-0 items-center justify-between gap-2 px-4 pt-[max(10px,env(safe-area-inset-top))] pb-2 sm:px-6 sm:pt-4 sm:pb-3">
            {secondary ? (
              <IconButton label="Back" size={44} className="-ml-2.5 shrink-0 text-fg" onClick={() => (person && window.history.length > 1 ? window.history.back() : nav.go(r.page === 'watchlist' ? 'profile' : 'posts'))}>
                <ArrowLeft className="size-5" strokeWidth={1.75} />
              </IconButton>
            ) : home ? (
              <button
                type="button"
                aria-label="Insidor home"
                onClick={() => nav.go('posts')}
                className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-pill"
              >
                <Wordmark />
              </button>
            ) : r.search || r.page === 'profile' ? (
              /* No title on Search or Profile (the owner, 2026-12-08): the box, or the name under the banner, says what the page is. */
              <span aria-hidden />
            ) : (
              <h1 className="min-w-0 truncate text-20 leading-6 font-semibold text-fg">{pageName}</h1>
            )}

            {!secondary && (
              <div className="flex shrink-0 items-center gap-1 min-[380px]:gap-2 sm:gap-3">
                {!store.signedIn ? (
                  <Button variant="inverse" size="sm" className="sm:text-14 sm:leading-5" onClick={() => store.setAuthPrompt('signin')}>
                    Log in
                  </Button>
                ) : store.wallet.connected || store.wallet.restoring ? (
                  <button
                    type="button"
                    aria-label={store.wallet.restoring && !store.balanceRead ? 'Wallet, loading' : `Wallet, ${sol(store.balance, 1)} SOL`}
                    onClick={() => nav.go('wallet')}
                    className="flex size-11 items-center justify-center text-fg transition-transform active:scale-[0.92]"
                  >
                    <AssetIcon name="wallet" size={21} />
                  </button>
                ) : (
                  <Button
                    variant="primary"
                    size="sm"
                    className="px-3 min-[380px]:px-4 sm:text-14 sm:leading-5"
                    icon={<AssetIcon name="wallet" size={18} />}
                    onClick={() => store.setAuthPrompt('wallet')}
                  >
                    <span>
                      Connect<span className="hidden min-[380px]:inline"> wallet</span>
                    </span>
                  </Button>
                )}
                {store.signedIn && (
                  <>
                    <button
                      aria-label={`Activity${unread ? `, ${unread} unread` : ''}`}
                      onClick={() => nav.go('activity')}
                      className="relative flex size-11 items-center justify-center text-fg transition-transform active:scale-[0.92]"
                    >
                      <AssetIcon name="bell" size={21} />
                      {unread > 0 && <span className="absolute top-2.5 right-2.5 size-2.5 rounded-full bg-accent ring-2 ring-canvas" />}
                    </button>
                    <button
                      aria-label="Settings"
                      onClick={() => nav.go('settings')}
                      className="flex size-11 items-center justify-center text-fg transition-transform active:scale-[0.92]"
                    >
                      <Settings className="size-[21px]" strokeWidth={1.7} />
                    </button>
                  </>
                )}
              </div>
            )}
          </header>
        )}

        <main className="relative min-h-0 flex-1 overflow-hidden">
          <div className={!r.search && r.page === 'posts' ? 'h-full' : 'hidden'}>
            <PostsMobile />
          </div>
          <KeptPage show={!r.search && r.page === 'narratives'}>
            <NarrativesMobile />
          </KeptPage>
          <KeptPage show={!r.search && r.page === 'board'}>
            <BoardView />
          </KeptPage>
          <KeptPage show={!r.search && r.page === 'watchlist'}>
            <WatchlistView />
          </KeptPage>
          <KeptPage show={!r.search && r.page === 'wallet'}>
            <WalletView />
          </KeptPage>
          <KeptPage show={!r.search && r.page === 'activity'}>
            <ActivityView />
          </KeptPage>
          <KeptPage show={!r.search && r.page === 'profile' && r.person === null}>
            <ProfileView />
          </KeptPage>
          {/* Another member's profile is their page, read fresh each time it is opened; only the member's own pages are kept. */}
          {!r.search && r.page === 'profile' && r.person !== null && (
            <div className="h-full animate-view-in">
              <PersonProfileView key={r.person} path={r.person} />
            </div>
          )}
          <KeptPage show={!r.search && r.page === 'settings'}>
            <SettingsView />
          </KeptPage>
          {r.search && <MobileSearch onClose={() => nav.close('search')} slot={null} />}
        </main>

        {/* Offer Add to Home Screen on Home only, above the tab bar (InstallPrompt.tsx). */}
        {!isTablet && home && <InstallPrompt />}
        {/* Turn on notifications, once, for a signed-in member (features/notifications/PushAsk.tsx). */}
        {!isTablet && home && <PushAsk className="relative z-20 mx-3 mb-2" />}
        {/* The owner's bars after a hide (features/owner): above the tab bar, on every page. Each draws nothing until used. */}
        {!isTablet && <HideBar />}
        {!isTablet && <NarrativeHideBar />}
        {!isTablet && (
          <nav
            className="glass-bar relative z-20 flex shrink-0 items-center justify-around border-t border-white/[0.08] px-2 pt-1 pb-[max(8px,env(safe-area-inset-bottom))]"
            aria-label="Primary"
          >
            {PRIMARY_NAV_ITEMS.slice(0, 1).map((t) => {
              const active = !r.search && r.page === t.id
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    if (active) window.dispatchEvent(new CustomEvent('insidor:scroll-top'))
                    else nav.go(t.id)
                  }}
                  aria-label={t.label}
                  aria-current={active ? 'page' : undefined}
                  className="flex h-12 flex-1 items-center justify-center transition-transform duration-100 active:scale-[0.90]"
                >
                  <AssetIcon name={t.icon} size={22} className={`transition-opacity duration-150 ${active ? 'opacity-100' : 'opacity-40'}`} />
                </button>
              )
            })}
            <button
              type="button"
              onClick={() => {
                if (r.search) window.dispatchEvent(new CustomEvent('insidor:search-focus'))
                else nav.openSearch()
              }}
              aria-label="Search"
              aria-current={r.search ? 'page' : undefined}
              className="flex h-12 flex-1 items-center justify-center text-fg transition-transform duration-100 active:scale-[0.90]"
            >
              <HugeiconsIcon
                icon={Search01Icon}
                size={21}
                strokeWidth={1.6}
                className={`transition-opacity duration-150 ${r.search ? 'opacity-100' : 'opacity-40'}`}
              />
            </button>
            {PRIMARY_NAV_ITEMS.slice(1).filter((t) => t.id !== 'watchlist').map((t) => {
              const active = !r.search && r.page === t.id
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    if (active) window.dispatchEvent(new CustomEvent('insidor:scroll-top'))
                    else nav.go(t.id)
                  }}
                  aria-label={t.label}
                  aria-current={active ? 'page' : undefined}
                  className="flex h-12 flex-1 items-center justify-center transition-transform duration-100 active:scale-[0.90]"
                >
                  {/* Narratives is the flame (what is hot); Board is the Insidor mark, the record of its own calls (the owner, 2026-12-08).
                      The mark is dimmed less than the line icons: violet at 40% goes muddy on black. */}
                  {t.id === 'narratives' ? (
                    <HugeiconsIcon icon={Fire03Icon} size={22} strokeWidth={1.5} className={`text-fg transition-opacity duration-150 ${active ? 'opacity-100' : 'opacity-40'}`} />
                  ) : t.id === 'board' ? (
                    <KeyholeMark size={24} className={`transition-opacity duration-150 ${active ? 'opacity-100' : 'opacity-70'}`} />
                  ) : (
                    <AssetIcon name={t.icon} size={22} className={`transition-opacity duration-150 ${active ? 'opacity-100' : 'opacity-40'}`} />
                  )}
                </button>
              )
            })}
            <button
              type="button"
              onClick={() => {
                if (ownProfile) window.dispatchEvent(new CustomEvent('insidor:scroll-top'))
                else nav.go('profile')
              }}
              aria-label="Profile"
              aria-current={ownProfile ? 'page' : undefined}
              className="flex h-12 flex-1 items-center justify-center transition-transform duration-100 active:scale-[0.90]"
            >
              <img
                src={store.profile.avatar}
                alt=""
                className={`size-6 rounded-full bg-surface object-cover transition-opacity duration-150 ${
                  ownProfile ? 'opacity-100' : 'opacity-55'
                }`}
                draggable={false}
              />
            </button>
          </nav>
        )}
      </div>

      {r.tokenId && <TokenDetailMobile key={r.tokenId} tokenId={r.tokenId} />}

      <Sheet open={!!post} onClose={() => nav.close('post')} full>
        {post && <PostDetail post={post} />}
      </Sheet>
      <Sheet open={!!choosePost} onClose={() => nav.close('chooseCoin')} title="Choose coin">
        {choosePost && <ChooseCoin post={choosePost} onDone={() => nav.close('chooseCoin')} />}
      </Sheet>
      <Sheet open={!!r.autoBuy} onClose={() => nav.close('autoBuy')} title={r.autoBuy?.scope === 'narrative' ? 'Auto buy narrative' : 'Auto buy'}>
        {r.autoBuy && (
          <div className="px-6 pb-[max(32px,env(safe-area-inset-bottom))]">
            <AutoBuyForm scope={r.autoBuy.scope} targetId={r.autoBuy.id} onDone={() => nav.close('autoBuy')} />
          </div>
        )}
      </Sheet>
      <Sheet
        open={!!tradeToken}
        onClose={() => nav.close('trade')}
        title={
          tradeToken && (
            <span className="flex items-center gap-2.5">
              <CoinImage token={tradeToken} size={24} round />
              <span>${tradeToken.ticker}</span>
            </span>
          )
        }
      >
        {tradeToken && (
          <div className="px-6 pb-[max(32px,env(safe-area-inset-bottom))]">
            <TradePanel token={tradeToken} initialSide={r.trade!.side} onDone={() => nav.close('trade')} />
          </div>
        )}
      </Sheet>
      <Sheet open={!!store.authPrompt} onClose={() => store.setAuthPrompt(null)} title={authTitle(store.authPrompt)}>
        <div className="pb-[max(20px,env(safe-area-inset-bottom))]">
          <AuthPromptBody />
        </div>
      </Sheet>
    </NavContext.Provider>
  )
}

/** `slot`: the top bar's place for the box; until it exists the box is drawn at the top of the page. */
function MobileSearch({ onClose, slot }: { onClose: () => void; slot: HTMLElement | null }) {
  const [q, setQ] = useState('')
  const [scope, setScope] = useState<SearchScope>('all')
  const [active, setActive] = useState(-1)
  const ref = useRef<HTMLInputElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const select = useSearchSelect(onClose, () => q)
  const view = useSearchView(q, scope)
  const items = flattenSearchResults(view.results)
  useEffect(() => {
    /* The keyboard opens only when the box itself is tapped (the owner, 2026-12-09), never on opening Search. */
    const onFocus = () => {
      scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('insidor:search-focus', onFocus)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('insidor:search-focus', onFocus)
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])
  return (
    <div role="search" aria-label="Search" className="flex h-full animate-view-in flex-col bg-canvas md:mx-auto md:w-full md:max-w-[680px]">
      {(() => {
        const box = (
        <label className="flex h-10 w-full items-center gap-2.5 rounded-pill bg-surface px-3.5">
          <AssetIcon name="search" size={15} />
          <input
            ref={ref}
            type="search"
            aria-label="Search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && items[0]) select(items[0])
              else if (e.key === 'Escape') (e.stopPropagation(), onClose())
            }}
            placeholder="Search coins, posts, narratives…"
            className="min-w-0 flex-1 bg-transparent text-14 leading-5 text-fg outline-none placeholder:text-fg-4 focus:outline-none focus-visible:outline-none"
          />
          {q && (
            <button type="button" aria-label="Clear" onClick={() => setQ('')} className="-mr-1 flex size-7 items-center justify-center rounded-full text-fg-4 hover:bg-raised hover:text-fg">
              <X className="size-4" strokeWidth={1.6} />
            </button>
          )}
        </label>
        )
        return slot !== null ? createPortal(box, slot) : <div className="flex shrink-0 flex-col gap-3 px-4 pt-1 pb-3">{box}</div>
      })()}
      <div ref={scrollRef} className="scrollbar-none min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <SearchBody view={view} q={q} setQ={setQ} scope={scope} setScope={setScope} active={active} setActive={setActive} onSelect={select} />
      </div>
    </div>
  )
}
