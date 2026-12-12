import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { StoreProvider } from '@/app/providers/StoreProvider'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { DesktopShell } from '@/components/layout/DesktopShell'
import { MobileShell } from '@/components/layout/MobileShell'
import { ScreenGuard } from '@/components/layout/ScreenGuard'
import { Toaster } from '@/components/ui/Toaster'
import { SellShareHost } from '@/features/flex/ShareSheet'
import { AuthPage } from '@/features/landing/AuthPage'
import { LandingPage } from '@/features/landing/LandingPage'
import { PublicProfilePage } from '@/features/profile/PublicProfilePage'
import { getPlatformHref, resolveTopView, type TopView } from '@/lib/domains'
import { posthog } from '@/session/posthog'
import { useSession } from '@/session/session'

export function App() {
  const isDesktop = useMediaQuery('(min-width: 1024px)')
  const [topView, setTopView] = useState<TopView>(() =>
    typeof window === 'undefined' ? { kind: 'landing' } : resolveTopView(window.location.pathname, window.location.hostname),
  )

  useEffect(() => {
    const sync = () => setTopView(resolveTopView(window.location.pathname, window.location.hostname))
    window.addEventListener('popstate', sync)
    return () => window.removeEventListener('popstate', sync)
  }, [])

  useLayoutEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
  }, [topView.kind])

  const pushRoute = useCallback((path: string) => {
    if (window.location.pathname !== path) {
      window.history.pushState(null, '', path)
    }
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
    setTopView(resolveTopView(path, window.location.hostname))
  }, [])

  const openPlatform = useCallback(
    (subpath = '') => {
      const target = getPlatformHref(subpath)
      if (target.external) {
        window.location.assign(target.href)
        return
      }
      pushRoute(target.href)
    },
    [pushRoute],
  )

  const openAuth = useCallback(
    (mode: 'login' | 'signup') => {
      pushRoute(mode === 'login' ? '/login' : '/signup')
    },
    [pushRoute],
  )

  const openLanding = useCallback(() => {
    pushRoute('/')
  }, [pushRoute])

  /*
   * ★ THE APP IS FOR MEMBERS (invite only, as on the phone). Anyone who is not a member and
   * opens an app address sees the sign-in screen in its place, with the address kept, so
   * signing in lands where the link pointed. A returning member never sees it flash: the
   * session answers `member` while their sign-in comes back (session/session.ts rule 4).
   * A build with no sign-in configured has nobody to sign in as, so it stays open.
   */
  const { gate, configured, wallet: walletState, identity } = useSession()
  /* Analytics know a signed-in person by their sign-in handle, as the phone app does; reset on
     sign-out and before another person signs in on this browser. */
  const account = walletState.kind === 'connected' ? (identity?.handle?.toLowerCase() ?? null) : null
  const identified = useRef<string | null>(null)
  useEffect(() => {
    if (account === identified.current) return
    if (identified.current !== null) posthog.reset()
    if (account !== null) posthog.identify(account)
    identified.current = account
  }, [account])
  const door = configured && gate !== 'member' && topView.kind === 'app'
  const stay = useCallback(() => undefined, [])

  return (
    <StoreProvider>
      {topView.kind === 'landing' ? (
        <LandingPage onOpenAuth={openAuth} />
      ) : door ? (
        <AuthPage mode="login" onSwitchMode={openAuth} onBack={openLanding} onComplete={stay} />
      ) : topView.kind === 'auth' ? (
        <AuthPage
          mode={topView.mode}
          onSwitchMode={openAuth}
          onBack={openLanding}
          onComplete={() => openPlatform('/app')}
        />
      ) : topView.kind === 'public-profile' && !(configured && gate === 'member') ? (
        /* A visitor gets the share page; a member sees the profile inside the app (router.tsx `person`). */
        <PublicProfilePage handle={topView.handle} onNavigateApp={openPlatform} />
      ) : (
        <ScreenGuard>{isDesktop ? <DesktopShell /> : <MobileShell />}</ScreenGuard>
      )}
      {/* The share card after a landed sell (features/flex). */}
      <SellShareHost />
      <Toaster placement={isDesktop ? 'desktop' : 'mobile'} />
    </StoreProvider>
  )
}

export default App
