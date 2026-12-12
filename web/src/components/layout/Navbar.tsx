import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronRight, X } from 'lucide-react'
import { useStore } from '@/app/providers/StoreProvider'
import { useNav } from '@/app/router'
import { Button } from '@/components/ui/Button'
import { AssetIcon } from '@/components/ui/Icon'
import { Wordmark } from '@/components/ui/Wordmark'
import { RollText, StagePopover } from '@/components/ui/Motion'
import { hasOpenLayer } from '@/components/ui/Overlay'
import { ActivityList } from '@/features/notifications/ActivityView'
import { SearchBody, useSearchSelect, useSearchView } from '@/features/search/GlobalSearch'
import { flattenSearchResults } from '@/features/search/SearchResults'
import { sol } from '@/lib/format'
import { useInbox } from '@/session/alerts'
import { type SearchScope } from '@/services/searchService'
import { PRIMARY_NAV_ITEMS } from './navItems'

type OpenPanel = 'search' | 'bell' | null

export function Navbar() {
  const nav = useNav()
  const { signedIn, profile, wallet, balance, balanceRead, setAuthPrompt, markAllRead } = useStore()
  const [panel, setPanel] = useState<OpenPanel>(null)
  const searchRef = useRef<HTMLDivElement>(null)
  const bellRef = useRef<HTMLDivElement>(null)
  /* Every unread notification as the alert service counts them; not yet said (null) shows no dot. */
  const unread = useInbox().unread ?? 0

  const isWalletActive = !nav.route.tokenId && nav.route.page === 'wallet'
  const isProfileActive = !nav.route.tokenId && nav.route.page === 'profile' && nav.route.person === null

  const closeAll = useCallback(() => setPanel(null), [])
  const togglePanel = useCallback((next: Exclude<OpenPanel, null>) => {
    setPanel((cur) => (cur === next ? null : next))
  }, [])

  useEffect(() => {
    if (!panel) return
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Node
      if (panel === 'search' && !searchRef.current?.contains(target)) {
        setPanel(null)
      } else if (panel === 'bell' && !bellRef.current?.contains(target)) {
        setPanel(null)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !hasOpenLayer()) {
        e.preventDefault()
        setPanel(null)
      }
    }
    window.addEventListener('pointerdown', onPointer)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onPointer)
      window.removeEventListener('keydown', onKey)
    }
  }, [panel])

  useEffect(() => {
    if (!signedIn) setPanel((cur) => (cur === 'search' ? cur : null))
  }, [signedIn])

  return (
    <header className="relative z-30 flex w-full shrink-0 items-center justify-between gap-4">
      {/* 28px here plus the first tab's 12px padding = ~40px from the wordmark to "Posts". The
          terminals we compared with sit tabs ~22px from a small icon logo; our logo is a 32px word,
          and at that distance the two ran together (the owner, 2026-12-09). */}
      <div className="flex shrink-0 items-center gap-7">
        <button
          type="button"
          aria-label="Insidor home"
          onClick={() => (closeAll(), nav.go('posts'))}
          className="block shrink-0 transition-[opacity,transform] duration-150 hover:opacity-90 active:scale-[0.97]"
        >
          <Wordmark />
        </button>
        <PrimaryNav onNavigate={closeAll} />
      </div>

      <div className="flex shrink-0 items-center gap-3.5 min-[900px]:gap-5 lg:gap-6 xl:gap-8">
        <div ref={searchRef} className="relative">
          <NavbarSearch
            open={panel === 'search'}
            onOpen={() => setPanel('search')}
            onClose={() => setPanel((cur) => (cur === 'search' ? null : cur))}
          />
        </div>

        {!signedIn ? (
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="md" onClick={() => setAuthPrompt('signin')}>
              Log in
            </Button>
            <Button variant="inverse" size="md" onClick={() => setAuthPrompt('signin')}>
              Sign up
            </Button>
          </div>
        ) : (
          <>
            {/* The balance as soon as it is read, the remembered member's included while their session comes back. */}
            {wallet.connected || (wallet.readable && balanceRead) ? (
              <button
                type="button"
                onClick={() => (closeAll(), nav.go('wallet'))}
                aria-current={isWalletActive ? 'page' : undefined}
                className={`flex h-10 shrink-0 items-center gap-2 rounded-[60px] px-4 py-2 text-14 leading-4 font-normal whitespace-nowrap text-fg select-none transition-[background-color,box-shadow,transform] duration-150 active:scale-[0.98] ${
                  isWalletActive
                    ? 'bg-raised-hover ring-1 ring-inset ring-line-strong'
                    : 'bg-raised hover:bg-raised-hover'
                }`}
              >
                <AssetIcon name="wallet" size={20} />
                <span className="inline-flex items-baseline gap-1 tabular-nums">
                  <span className="inline-grid justify-items-start align-baseline">
                    <span aria-hidden className="pointer-events-none invisible col-start-1 row-start-1 select-none">
                      {sol(balance, 1).replace(/\d/g, '0')}
                    </span>
                    <RollText className="col-start-1 row-start-1">{sol(balance, 1)}</RollText>
                  </span>
                  <span className="text-fg-3">SOL</span>
                </span>
              </button>
            ) : wallet.restoring ? (
              /* The wallet is coming back with the session: its pill, quiet, never "Connect wallet". */
              <div aria-busy="true" aria-label="Loading wallet" className="flex h-10 shrink-0 items-center gap-2 rounded-[60px] bg-raised px-4 text-fg-4">
                <AssetIcon name="wallet" size={20} />
                <span aria-hidden className="h-3 w-12 animate-pulse rounded-full bg-raised-hover" />
              </div>
            ) : (
              <Button
                variant="primary"
                size="md"
                icon={<AssetIcon name="wallet" size={20} />}
                onClick={() => setAuthPrompt('wallet')}
              >
                Connect wallet
              </Button>
            )}

            <div ref={bellRef} className="relative">
              <button
                type="button"
                onClick={() => togglePanel('bell')}
                data-open={panel === 'bell' || undefined}
                aria-expanded={panel === 'bell'}
                aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}
                className="group relative grid size-6 place-items-center transition-transform duration-100 active:scale-[0.93]"
              >
                <span
                  aria-hidden
                  className={`pointer-events-none absolute -inset-2 rounded-pill bg-raised transition-[opacity,transform] duration-150 ${
                    panel === 'bell'
                      ? 'scale-100 opacity-100'
                      : 'scale-90 opacity-0 group-hover:scale-100 group-hover:opacity-100'
                  }`}
                />
                <span className="relative flex size-6 items-center justify-center">
                  <AssetIcon name="bell" size={24} />
                  <span
                    aria-hidden
                    className={`pointer-events-none absolute -top-1 left-3 size-3 rounded-full bg-accent transition-[transform,opacity] duration-200 ease-[var(--ease-out-quint)] ${
                      unread > 0 ? 'scale-100 opacity-100' : 'scale-0 opacity-0'
                    }`}
                  />
                </span>
              </button>
              <StagePopover
                open={panel === 'bell'}
                origin="top right"
                className="top-full -right-2 mt-[18px]"
                style={{ width: 'min(396px, calc(100vw - 32px))' }}
              >
                <div className="flex items-center justify-between px-4 py-3.5">
                  <div className="flex items-center gap-2">
                    <span className="text-14 font-medium leading-4 text-fg">Activity</span>
                    {unread > 0 && <span className="text-12 leading-4 text-fg-3">{unread}</span>}
                  </div>
                  {unread > 0 && (
                    <button
                      type="button"
                      onClick={markAllRead}
                      className="rounded-pill px-2 py-1 text-12 leading-4 text-fg-3 transition-colors hover:bg-raised hover:text-fg"
                    >
                      Mark all read
                    </button>
                  )}
                </div>
                <div className="scrollbar-thin max-h-[416px] overflow-y-auto border-t border-line">
                  <ActivityList variant="popover" onNavigate={closeAll} />
                </div>
                <div className="border-t border-line p-1.5">
                  <button
                    type="button"
                    onClick={() => (closeAll(), nav.go('activity'))}
                    className="flex w-full items-center justify-center gap-1 rounded-full px-3 py-2 text-12 font-medium text-fg-2 transition-colors hover:bg-raised hover:text-fg"
                  >
                    <span>View all activity</span>
                    <ChevronRight className="size-3.5 text-fg-3" strokeWidth={1.6} />
                  </button>
                </div>
              </StagePopover>
            </div>

            <button
              type="button"
              onClick={() => (closeAll(), nav.go('profile'))}
              aria-label="Profile"
              aria-current={isProfileActive ? 'page' : undefined}
              className={`block size-10 shrink-0 overflow-hidden rounded-full bg-surface transition-[box-shadow,transform] duration-150 active:scale-[0.96] ${
                isProfileActive
                  ? 'ring-2 ring-accent ring-offset-2 ring-offset-canvas'
                  : 'ring-1 ring-inset ring-line hover:ring-line-strong'
              }`}
            >
              <img src={profile.avatar} alt={profile.name} className="size-full object-cover" draggable={false} />
            </button>
          </>
        )}
      </div>
    </header>
  )
}

function NavbarSearch({
  open,
  onOpen,
  onClose,
}: {
  open: boolean
  onOpen: () => void
  onClose: () => void
}) {
  const [q, setQ] = useState('')
  const [scope, setScope] = useState<SearchScope>('all')
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const view = useSearchView(q, scope)
  const items = flattenSearchResults(view.results)

  const dismiss = useCallback(() => {
    onClose()
    setQ('')
    inputRef.current?.blur()
  }, [onClose])

  const openAndFocus = useCallback(() => {
    onOpen()
    window.requestAnimationFrame(() => inputRef.current?.focus())
  }, [onOpen])

  const select = useSearchSelect(dismiss, () => q)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = ['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement).tagName)
      if (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        if (open) dismiss()
        else openAndFocus()
      } else if (e.key === '/' && !typing) {
        e.preventDefault()
        openAndFocus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [dismiss, open, openAndFocus])

  useEffect(() => {
    if (!open) {
      inputRef.current?.blur()
      setQ('')
    }
  }, [open])

  useEffect(() => setActive(0), [q, scope])

  return (
    <>
      <button
        type="button"
        onClick={() => (open ? dismiss() : openAndFocus())}
        data-open={open || undefined}
        aria-expanded={open}
        aria-label="Search (⌘K)"
        title="Search (⌘K)"
        className="group relative grid size-6 place-items-center text-fg transition-transform duration-100 active:scale-[0.93]"
      >
        <span
          aria-hidden
          className={`pointer-events-none absolute -inset-2 rounded-pill bg-raised transition-[opacity,transform] duration-150 ${
            open ? 'scale-100 opacity-100' : 'scale-90 opacity-0 group-hover:scale-100 group-hover:opacity-100'
          }`}
        />
        {/* The plain magnifier the old app's top bar used (the owner, 2026-12-09): round lens, handle
            joined to it on the diagonal. Shape only; size, colour and the hover pill are unchanged. */}
        <svg viewBox="0 0 24 24" width={24} height={24} fill="none" aria-hidden className="relative block size-6">
          <circle cx="11" cy="11" r="8" stroke="currentColor" strokeWidth="1.5" />
          <path d="M21 21L16.65 16.65" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </button>

      <StagePopover
        open={open}
        origin="top right"
        className="top-full right-0 mt-[18px]"
        style={{ width: 'min(420px, calc(100vw - 32px))' }}
      >
        <div className="border-b border-line px-4 py-3">
          <div
            role="search"
            onMouseDown={(e) => {
              if ((e.target as HTMLElement).closest('button, input')) return
              e.preventDefault()
              inputRef.current?.focus()
            }}
            className="flex h-10 items-center gap-3 rounded-pill bg-canvas px-4 py-2 ring-1 ring-inset ring-line transition-colors focus-within:ring-line-strong"
          >
            <AssetIcon name="search" size={16} />
            <input
              ref={inputRef}
              value={q}
              tabIndex={open ? 0 : -1}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') (e.preventDefault(), setActive(Math.min(items.length - 1, active + 1)))
                else if (e.key === 'ArrowUp') (e.preventDefault(), setActive(Math.max(0, active - 1)))
                else if (e.key === 'Enter' && items[active]) select(items[active])
                else if (e.key === 'Escape') (e.stopPropagation(), dismiss())
              }}
              placeholder="Search coins, posts, narratives…"
              className="min-w-0 flex-1 bg-transparent text-14 leading-[1.2] font-normal text-fg outline-none placeholder:text-fg-4 focus:outline-none focus-visible:outline-none"
              aria-label="Search"
            />
            {q ? (
              <button
                type="button"
                aria-label="Clear search"
                tabIndex={open ? 0 : -1}
                onClick={() => (setQ(''), inputRef.current?.focus())}
                className="flex size-5 shrink-0 items-center justify-center rounded-pill text-fg-3 transition-colors hover:bg-raised hover:text-fg"
              >
                <X className="size-3.5" strokeWidth={1.6} />
              </button>
            ) : (
              <button
                type="button"
                aria-label="Close search (⌘K)"
                tabIndex={open ? 0 : -1}
                onClick={dismiss}
                className="inline-flex shrink-0 items-center gap-1 font-sans text-12 leading-4 font-normal text-fg-4 transition-colors duration-150 hover:text-fg-2 select-none"
              >
                <kbd className="font-sans">⌘</kbd>
                <kbd className="font-sans">K</kbd>
              </button>
            )}
          </div>
        </div>
        <div className="scrollbar-thin max-h-[420px] overflow-y-auto">
          <SearchBody
            view={view}
            q={q}
            setQ={setQ}
            scope={scope}
            setScope={setScope}
            active={active}
            setActive={setActive}
            onSelect={select}
          />
        </div>
      </StagePopover>
    </>
  )
}

function PrimaryNav({ onNavigate }: { onNavigate: () => void }) {
  const nav = useNav()
  const activePrimary =
    !nav.route.tokenId && PRIMARY_NAV_ITEMS.some((it) => it.id === nav.route.page) ? nav.route.page : null

  return (
    <nav aria-label="Primary" className="flex items-center gap-1">
      {PRIMARY_NAV_ITEMS.map((it) => {
        const active = activePrimary === it.id
        return (
          <button
            key={it.id}
            type="button"
            onClick={() => (onNavigate(), nav.go(it.id))}
            aria-current={active ? 'page' : undefined}
            data-active={active ? '' : undefined}
            /* The tab names are in Inter, as in the old app's top bar (the owner, 2026-12-09); the rest
               of the app stays Suisse Intl. Set on the button itself because globals.css gives every
               button Suisse, and with no `system-ui` because it forces any inline style naming that
               back to Suisse too. 15px, not the app's 14: Inter at 14 read thinner than the old bar. */
            style={{ fontFamily: "'Inter', sans-serif" }}
            className="group relative inline-flex shrink-0 items-center justify-center rounded-[60px] px-3 py-2.5 text-[15px] leading-4 whitespace-nowrap select-none transition-transform duration-150 active:scale-[0.97] lg:py-3"
          >
            <span className="inline-grid place-items-center">
              <span aria-hidden className="pointer-events-none invisible col-start-1 row-start-1 font-medium select-none">
                {it.label}
              </span>
              <span
                className={`col-start-1 row-start-1 transition-colors duration-150 ${
                  active
                    ? 'font-medium text-fg'
                    : 'font-normal text-fg/80 group-hover:text-fg group-focus-visible:text-fg'
                }`}
              >
                {it.label}
              </span>
            </span>
          </button>
        )
      })}
    </nav>
  )
}
