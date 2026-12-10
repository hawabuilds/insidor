import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { getAppHomePathname, parseExternalProfileHandle, resolveTopView } from '@/lib/domains'
import { coinService } from '@/services/coinService'
import { narrativeService } from '@/services/narrativeService'
import { postService } from '@/services/postService'
import type { AutoBuyScope, BoardViewKind, PageId, WalletTab } from '@/types/domain'
import { AUTO_BUY_OPEN } from '@/lib/features'

export type RouteState = {
  page: PageId
  boardView: BoardViewKind
  walletTab: WalletTab
  narrativeId: string | null
  tokenId: string | null
  postId: string | null
  returnPostId: string | null
  trade: { id: string; side: 'buy' | 'sell' } | null
  autoBuy: { scope: AutoBuyScope; id: string } | null
  chooseCoin: string | null
  search: boolean
  /**
   * Another member's profile, opened inside the app: the address it lives at (/@handle or /u/id).
   * Null on every other page and on the member's own profile. A member who taps someone in a
   * follow list stays in the app with its bars (the owner, 2026-12-10: the share page "doesn't
   * match the design"); a visitor who is not signed in still gets the share page (App.tsx).
   */
  person: string | null
}

export type Router = {
  route: RouteState
  go: (page: PageId, opts?: { walletTab?: WalletTab; boardView?: BoardViewKind }) => void
  setBoardView: (view: BoardViewKind) => void
  setWalletTab: (tab: WalletTab) => void
  openPost: (postId: string) => void
  openToken: (tokenId: string) => void
  openTrade: (tokenId: string, side?: 'buy' | 'sell') => void
  openAutoBuy: (scope: AutoBuyScope, id: string) => void
  openChooseCoin: (postId: string) => void
  openNarrative: (narrativeId: string) => void
  openSearch: () => void
  close: (layer: 'post' | 'token' | 'trade' | 'autoBuy' | 'chooseCoin' | 'search' | 'narrative') => void
}

const DEFAULT_ROUTE: RouteState = {
  page: 'posts',
  boardView: 'calls',
  walletTab: 'holdings',
  narrativeId: null,
  tokenId: null,
  postId: null,
  returnPostId: null,
  trade: null,
  autoBuy: null,
  chooseCoin: null,
  search: false,
  person: null,
}

function parsePathname(pathname: string): { route: RouteState; known: boolean } {
  const rawSegs = pathname.replace(/\/+$/, '').split('/').filter(Boolean)
  const segs = rawSegs[0] === 'app' ? rawSegs.slice(1) : rawSegs
  if (segs.length === 0 || (segs.length === 1 && segs[0] === 'posts')) {
    return { route: DEFAULT_ROUTE, known: true }
  }
  if (parseExternalProfileHandle(pathname) !== null) {
    return { route: { ...DEFAULT_ROUTE, page: 'profile', person: pathname.replace(/\/+$/, '') }, known: true }
  }
  const [first, second] = segs
  if (first === 'post' && second && postService.getById(second)) {
    return { route: { ...DEFAULT_ROUTE, postId: second }, known: true }
  }
  if (first === 'coin' && second && coinService.getById(second)) {
    return { route: { ...DEFAULT_ROUTE, tokenId: second }, known: true }
  }
  if (first === 'narratives') {
    if (!second) return { route: { ...DEFAULT_ROUTE, page: 'narratives' }, known: true }
    if (narrativeService.getById(second)) {
      return { route: { ...DEFAULT_ROUTE, page: 'narratives', narrativeId: second }, known: true }
    }
    return { route: { ...DEFAULT_ROUTE, page: 'narratives' }, known: false }
  }
  if (first === 'board') {
    if (!second || second === 'calls' || second === 'coins') return { route: { ...DEFAULT_ROUTE, page: 'board', boardView: 'calls' }, known: true }
    return { route: { ...DEFAULT_ROUTE, page: 'board' }, known: false }
  }
  if (first === 'watchlist' && !second) {
    return { route: { ...DEFAULT_ROUTE, page: 'watchlist' }, known: true }
  }
  if (first === 'wallet' || first === 'portfolio') {
    /* Auto-buy is held back (lib/features.ts): its old address opens Holdings. */
    const tabMap: Record<string, WalletTab> = { holdings: 'holdings', history: 'history', 'auto-buy': AUTO_BUY_OPEN ? 'autobuy' : 'holdings' }
    if (!second) return { route: { ...DEFAULT_ROUTE, page: 'wallet', walletTab: 'holdings' }, known: true }
    if (second in tabMap) return { route: { ...DEFAULT_ROUTE, page: 'wallet', walletTab: tabMap[second] }, known: true }
    return { route: { ...DEFAULT_ROUTE, page: 'wallet' }, known: false }
  }
  if (first === 'activity' && !second) {
    return { route: { ...DEFAULT_ROUTE, page: 'activity' }, known: true }
  }
  if (first === 'profile' && !second) {
    return { route: { ...DEFAULT_ROUTE, page: 'profile' }, known: true }
  }
  if (first === 'settings' && !second) {
    return { route: { ...DEFAULT_ROUTE, page: 'settings' }, known: true }
  }
  return { route: DEFAULT_ROUTE, known: false }
}

function toPathname(r: RouteState): string {
  if (r.tokenId) return `/coin/${r.tokenId}`
  if (r.postId) return `/post/${r.postId}`
  switch (r.page) {
    case 'posts':
      return getAppHomePathname()
    case 'narratives':
      return r.narrativeId ? `/narratives/${r.narrativeId}` : '/narratives'
    case 'board':
      return '/board'
    case 'watchlist':
      return '/watchlist'
    case 'wallet':
      return r.walletTab === 'history' ? '/wallet/history' : r.walletTab === 'autobuy' ? '/wallet/auto-buy' : '/wallet'
    case 'activity':
      return '/activity'
    case 'profile':
      return r.person ?? '/profile'
    case 'settings':
      return '/settings'
  }
}

function runViewTransition(fn: () => void) {
  if (typeof document === 'undefined') return fn()
  const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown }
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  const desktop = window.matchMedia?.('(min-width: 1024px)').matches
  if (!doc.startViewTransition || reduced || !desktop) return fn()
  try {
    doc.startViewTransition(fn)
  } catch {
    fn()
  }
}

export function useRouter(): Router {
  const [route, setRoute] = useState<RouteState>(() => {
    if (typeof window === 'undefined') return DEFAULT_ROUTE
    const { route: parsed, known } = parsePathname(window.location.pathname)
    if (!known) window.history.replaceState(null, '', toPathname(parsed))
    return parsed
  })

  useEffect(() => {
    const onPopState = () => {
      const top = resolveTopView(window.location.pathname, window.location.hostname).kind
      if (top !== 'app' && top !== 'public-profile') return
      const { route: parsed, known } = parsePathname(window.location.pathname)
      if (!known) window.history.replaceState(null, '', toPathname(parsed))
      setRoute((prev) => ({
        ...parsed,
        page: parsed.page,
        trade: null,
        autoBuy: null,
        chooseCoin: null,
        search: false,
        boardView: parsed.page === 'board' ? parsed.boardView : prev.boardView,
      }))
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  const update = useCallback((patch: Partial<RouteState> | ((prev: RouteState) => Partial<RouteState>), syncUrl = true) => {
    setRoute((prev) => {
      const resolved = typeof patch === 'function' ? patch(prev) : patch
      const next = { ...prev, ...resolved }
      if (syncUrl && typeof window !== 'undefined') {
        const path = toPathname(next)
        if (window.location.pathname !== path) {
          window.history.pushState(null, '', path)
        }
      }
      return next
    })
  }, [])

  return useMemo<Router>(
    () => ({
      route,
      go: (page, opts) =>
        update((prev) => ({
          page,
          walletTab: opts?.walletTab ?? (page === 'wallet' ? 'holdings' : prev.walletTab),
          boardView: opts?.boardView ?? prev.boardView,
          tokenId: null,
          narrativeId: null,
          postId: null,
          returnPostId: null,
          search: false,
          person: null,
        })),
      setBoardView: (boardView) => update({ boardView }),
      setWalletTab: (walletTab) => update({ walletTab }),
      openPost: (postId) => update({ postId, chooseCoin: null }),
      openToken: (tokenId) =>
        runViewTransition(() =>
          update((prev) => ({
            tokenId,
            postId: null,
            returnPostId: prev.postId ?? prev.chooseCoin ?? null,
            chooseCoin: null,
            search: false,
          })),
        ),
      openTrade: (id, side = 'buy') => update({ trade: { id, side } }, false),
      openAutoBuy: (scope, id) => update({ autoBuy: { scope, id } }, false),
      openChooseCoin: (postId) => update({ chooseCoin: postId }, false),
      openNarrative: (narrativeId) =>
        runViewTransition(() =>
          update({ page: 'narratives', narrativeId, tokenId: null, postId: null, returnPostId: null, search: false }),
        ),
      openSearch: () => update({ search: true }, false),
      close: (layer) => {
        if (layer === 'post') update({ postId: null })
        else if (layer === 'token') runViewTransition(() => update((prev) => ({ tokenId: null, postId: prev.returnPostId, returnPostId: null })))
        else if (layer === 'narrative') runViewTransition(() => update({ narrativeId: null }))
        else if (layer === 'trade') update({ trade: null }, false)
        else if (layer === 'autoBuy') update({ autoBuy: null }, false)
        else if (layer === 'chooseCoin') update({ chooseCoin: null }, false)
        else update({ search: false }, false)
      },
    }),
    [route, update],
  )
}

export const NavContext = createContext<Router | null>(null)

export function useNav(): Router {
  const ctx = useContext(NavContext)
  if (!ctx) throw new Error('NavContext missing')
  return ctx
}
