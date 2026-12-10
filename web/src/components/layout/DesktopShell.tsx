import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { useStore } from '@/app/providers/StoreProvider'
import { NavContext, useRouter } from '@/app/router'
import { CoinImage } from '@/components/shared/Avatar'
import { IconButton } from '@/components/ui/Button'
import { Dialog, Drawer } from '@/components/ui/Overlay'
import { AuthPromptBody, authTitle } from '@/features/auth/AuthPrompt'
import { AutoBuyForm } from '@/features/auto-buy/AutoBuyForm'
import { BoardView } from '@/features/board/BoardView'
import { NarrativesDesktop } from '@/features/narratives/NarrativesView'
import { ActivityView } from '@/features/notifications/ActivityView'
import { ChooseCoin } from '@/features/posts/ChooseCoin'
import { PostDetail } from '@/features/posts/PostDetail'
import { PostsDesktop } from '@/features/posts/PostsView'
import { PersonProfileView } from '@/features/profile/PersonProfileView'
import { ProfileView } from '@/features/profile/ProfileView'
import { SettingsView } from '@/features/settings/SettingsView'
import { TokenDetailDesktop } from '@/features/tokens/TokenDetail'
import { TradePanel } from '@/features/trading/TradePanel'
import { WalletView } from '@/features/wallet/WalletView'
import { WatchlistView } from '@/features/watchlist/WatchlistView'
import { coinService } from '@/services/coinService'
import { postService } from '@/services/postService'
import { Navbar } from './Navbar'
import { HideBar } from '@/features/owner/OwnerPost'
import { PushAsk } from '@/features/notifications/PushAsk'
import { NarrativeHideBar } from '@/features/owner/OwnerNarrative'

export function DesktopShell() {
  const nav = useRouter()
  const store = useStore()
  const r = nav.route
  const [postsReenter, setPostsReenter] = useState(r.page !== 'posts')
  const post = r.postId ? postService.getById(r.postId) : undefined
  const tradeToken = r.trade ? coinService.getById(r.trade.id) : undefined
  const choosePost = r.chooseCoin ? postService.getById(r.chooseCoin) : undefined

  useEffect(() => {
    if (r.page !== 'posts') setPostsReenter(true)
  }, [r.page])

  return (
    <NavContext.Provider value={nav}>
      <div className="flex h-dvh flex-col">
      {/* A ~64px top bar and a thin gutter, as the trading terminals people compare us with have (the
          owner, 2026-12-09). The 1443px cap stays (the owner, same day): on a wide screen the app sits
          centred rather than stretching edge to edge. */}
      <div className="mx-auto flex min-h-0 w-full max-w-[1443px] flex-1 flex-col gap-3 px-4 pt-3 pb-4 xl:px-6">
        <Navbar />
        <main className="relative min-h-0 flex-1">
          <div className={r.page === 'posts' ? `h-full${postsReenter ? ' animate-view-in' : ''}` : 'hidden'}>
            <PostsDesktop />
          </div>
          {r.page === 'narratives' && (
            <div className="h-full animate-view-in">
              <NarrativesDesktop />
            </div>
          )}
          {r.page === 'board' && (
            <div className="h-full animate-view-in">
              <BoardView />
            </div>
          )}
          {r.page === 'watchlist' && (
            <div className="h-full animate-view-in">
              <WatchlistView />
            </div>
          )}
          {r.page === 'wallet' && (
            <div className="h-full animate-view-in">
              <WalletView />
            </div>
          )}
          {r.page === 'activity' && (
            <div className="h-full animate-view-in">
              <ActivityView />
            </div>
          )}
          {r.page === 'profile' && (
            <div className="h-full animate-view-in">
              {r.person !== null ? <PersonProfileView key={r.person} path={r.person} /> : <ProfileView />}
            </div>
          )}
          {r.page === 'settings' && (
            <div className="h-full animate-view-in">
              <SettingsView />
            </div>
          )}
          {r.tokenId && <TokenDetailDesktop key={r.tokenId} tokenId={r.tokenId} />}
          {/* The owner's bars after a hide (features/owner), floating bottom right. Each draws nothing until used. */}
          <div className="pointer-events-none absolute right-0 bottom-0 z-30 flex w-[420px] flex-col [&>*]:pointer-events-auto">
            <HideBar />
            <NarrativeHideBar />
          </div>
          {/* Turn on notifications, once, for a signed-in member (features/notifications/PushAsk.tsx), bottom left. */}
          <div className="absolute bottom-4 left-4 z-30 w-[400px]">
            <PushAsk />
          </div>
        </main>
      </div>
      </div>

      <Drawer open={!!post} onClose={() => nav.close('post')}>
        {post && (
          <>
            <div className="flex h-14 shrink-0 items-center justify-between border-b border-line px-5">
              <span className="text-14 font-medium text-fg">Post</span>
              <IconButton
                label="Close"
                size={32}
                className="bg-raised text-fg-2 hover:bg-raised-hover hover:text-fg"
                onClick={() => nav.close('post')}
              >
                <X className="size-3.5" strokeWidth={1.6} />
              </IconButton>
            </div>
            <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
              <PostDetail post={post} />
            </div>
          </>
        )}
      </Drawer>

      <Dialog
        open={!!tradeToken}
        onClose={() => nav.close('trade')}
        width={420}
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
          <div className="px-6 pb-6">
            <TradePanel token={tradeToken} initialSide={r.trade!.side} onDone={() => nav.close('trade')} />
          </div>
        )}
      </Dialog>

      <Dialog
        open={!!r.autoBuy}
        onClose={() => nav.close('autoBuy')}
        width={460}
        title={r.autoBuy?.scope === 'narrative' ? 'Auto buy narrative' : 'Auto buy'}
      >
        {r.autoBuy && (
          <div className="px-6 pb-6">
            <AutoBuyForm scope={r.autoBuy.scope} targetId={r.autoBuy.id} onDone={() => nav.close('autoBuy')} />
          </div>
        )}
      </Dialog>

      <Dialog open={!!choosePost} onClose={() => nav.close('chooseCoin')} width={480} title="Choose coin">
        {choosePost && <ChooseCoin post={choosePost} onDone={() => nav.close('chooseCoin')} />}
      </Dialog>

      <Dialog open={!!store.authPrompt} onClose={() => store.setAuthPrompt(null)} width={400} title={authTitle(store.authPrompt)}>
        <AuthPromptBody />
      </Dialog>
    </NavContext.Provider>
  )
}
