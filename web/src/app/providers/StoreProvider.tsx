import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { live, refresh, watchWallet } from '@/data/live'
import { pic } from '@/data/live/read'
import { bannerPicture, squarePhoto } from '@/session/images'
import { session, useSession } from '@/session/session'
import { useWatch } from '@/session/watch'
import { markAllNoticesRead, useNotices } from '@/features/notifications/notices'
import { toggleWatched } from '@/features/watchlist/toggle'
import { COULD_NOT_ASK, saveProfile, syncMe, takeUsername, uploadBanner, uploadPicture } from '@/session/social'
import { compact, shortAddress, sol, usd } from '@/lib/format'
import { playSound } from '@/lib/sound'
import { coinService } from '@/services/coinService'
import { narrativeService } from '@/services/narrativeService'
import { onLiveTrades } from '@/data/live/live-trades'
import { postService, TICK_MS } from '@/services/postService'
import { orderFromButton, sendSolFromDialog } from '@/features/trading/orders'
import { askAutoBuy, autoBuyWords } from '@/session/autobuy'
import { preloadTrades } from '@/session/tradeHistory'
import { fetchCatches } from '@/session/people'
import { preload } from '@/features/profile/PeopleParts'
import type {
  AuthPromptKind,
  AutoBuyConfiguration,
  AutoBuyScope,
  Notification,
  PortfolioPosition,
  Post,
  Token,
  Transaction,
  UserPreferences,
  UserProfile,
  WalletState,
  WatchlistKind,
} from '@/types/domain'

/** How soon after a live trade the screens redraw: trades arrive in bursts, one redraw per burst. */
const LIVE_REDRAW_MS = 250

/*
 * TRADING PREFERENCES ARE ONLY WHAT A TRADE ACTUALLY USES (the owner, 2026-12-08): the buy amount
 * and the slippage. The design's Safe / Fast / Degen presets, its priority fee and its MEV switch
 * are gone: the trade service has no priority-fee or MEV option, so those settings changed nothing
 * while looking as if they did. Slippage is offered only up to the service's own limit, 15%
 * (contracts policy `trade.maxSlippageBps`); a higher number would be cut to 15% at the trade anyway.
 */
export const SLIPPAGE_CHOICES = [1, 3, 5, 10, 15] as const
const MAX_SLIPPAGE = 15

/* Signed out, the profile is a blank guest, not a sample person. Signed in, it is the member's own (see `profile` below). */
const INITIAL_PROFILE: UserProfile = {
  name: 'Guest',
  handle: 'guest',
  bio: '',
  website: '',
  /* No stock face or photo stands in for a member's own (the owner, 2026-12-09: it read as a sample
     profile): an empty circle and a plain dark banner until the member's own are read. */
  avatar: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'%3E%3Crect width='1' height='1' fill='%231b1b1f'/%3E%3C/svg%3E",
  banner: 'linear-gradient(135deg, #1a1626 0%, #0d0b16 100%)',
  joinedLabel: '',
  following: 0,
  followers: 0,
}

const USERNAME_STORAGE_KEY = 'insidor:username-state'
const PROFILE_STORAGE_KEY = 'insidor:profile-state'
const PREFS_STORAGE_KEY = 'insidor:prefs-state'

const DEFAULT_PREFS: UserPreferences = {
  quickBuy: 0.5,
  quickBuyPresets: [0.1, 0.25, 0.5, 1],
  /* 3%: the trade service's own default (contracts policy `trade.defaultSlippageBps`, 300). */
  slippage: 3,
  notifyMatches: true,
  notifyAutobuy: true,
  notifyViews: false,
  instantBuy: false,
  soundEffects: true,
  defaultAutoBuyAmount: 0.5,
  defaultAutoBuyMaxMcap: 100_000,
  defaultAutoBuyTolerance: 3,
  dailyAutoBuyCap: 10,
  defaultFeedSource: 'all',
}

/*
 * Saved preferences from before the presets were removed still load: their `preset`,
 * `priorityFee` and `mevProtection` (and the old `customPreset` beside them) are dropped, and a
 * slippage above the service's 15% is brought down to it rather than shown as a choice that does
 * not exist.
 */
function loadInitialPrefs(): UserPreferences {
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY)
    if (!raw) return DEFAULT_PREFS
    const parsed = JSON.parse(raw) as { prefs?: Partial<UserPreferences> & Record<string, unknown> }
    const { preset: _preset, priorityFee: _fee, mevProtection: _mev, ...kept } = parsed.prefs ?? {}
    const merged: UserPreferences = { ...DEFAULT_PREFS, ...(kept as Partial<UserPreferences>) }
    const slip = Number(merged.slippage)
    merged.slippage = Number.isFinite(slip) && slip > 0 ? Math.min(slip, MAX_SLIPPAGE) : DEFAULT_PREFS.slippage
    return merged
  } catch {
    return DEFAULT_PREFS
  }
}

function savePrefsState(prefs: UserPreferences) {
  try {
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ prefs }))
  } catch {
    /* Storage refused: the choice lasts for this visit. */
  }
}

function loadInitialProfile(): UserProfile {
  try {
    const rawProfile = window.localStorage.getItem(PROFILE_STORAGE_KEY)
    if (rawProfile) {
      const parsed = JSON.parse(rawProfile) as Partial<UserProfile>
      return {
        ...INITIAL_PROFILE,
        ...(typeof parsed.name === 'string' && parsed.name.trim() ? { name: parsed.name.trim() } : {}),
        ...(typeof parsed.handle === 'string' && parsed.handle.trim() ? { handle: parsed.handle.trim() } : {}),
        ...(typeof parsed.bio === 'string' ? { bio: parsed.bio } : {}),
        ...(typeof parsed.website === 'string' ? { website: parsed.website } : {}),
        ...(typeof parsed.avatar === 'string' && parsed.avatar ? { avatar: parsed.avatar } : {}),
        ...(typeof parsed.banner === 'string' && parsed.banner ? { banner: parsed.banner } : {}),
        ...(typeof parsed.handleChangedAt === 'number' && Number.isFinite(parsed.handleChangedAt)
          ? { handleChangedAt: parsed.handleChangedAt }
          : {}),
      }
    }
    const raw = window.localStorage.getItem(USERNAME_STORAGE_KEY)
    if (!raw) return INITIAL_PROFILE
    const parsed = JSON.parse(raw) as { handle?: string; handleChangedAt?: number }
    return {
      ...INITIAL_PROFILE,
      ...(typeof parsed.handle === 'string' && parsed.handle.trim() ? { handle: parsed.handle.trim() } : {}),
      ...(typeof parsed.handleChangedAt === 'number' && Number.isFinite(parsed.handleChangedAt)
        ? { handleChangedAt: parsed.handleChangedAt }
        : {}),
    }
  } catch {
    return INITIAL_PROFILE
  }
}

function saveProfileState(next: UserProfile) {
  try {
    window.localStorage.setItem(
      PROFILE_STORAGE_KEY,
      JSON.stringify({
        name: next.name,
        handle: next.handle,
        bio: next.bio,
        website: next.website,
        avatar: next.avatar,
        banner: next.banner,
        handleChangedAt: next.handleChangedAt,
      }),
    )
    window.localStorage.setItem(
      USERNAME_STORAGE_KEY,
      JSON.stringify({ handle: next.handle, handleChangedAt: next.handleChangedAt }),
    )
  } catch {
  }
}

export type ProfileUpdateResult = { ok: true } | { ok: false; error: string }

type Store = {
  tick: number
  signedIn: boolean
  profile: UserProfile
  wallet: WalletState
  balance: number
  /** False until the wallet's SOL balance has been read: the screens then show a dash, not 0. */
  balanceRead: boolean
  positions: PortfolioPosition[]
  history: Transaction[]
  watch: Record<WatchlistKind, string[]>
  autoBuys: AutoBuyConfiguration[]
  notices: Notification[]
  prefs: UserPreferences
  authPrompt: AuthPromptKind
  setAuthPrompt: (p: AuthPromptKind) => void
  signOut: () => void
  updateProfile: (patch: Partial<UserProfile>) => ProfileUpdateResult
  connectWallet: (name: string) => void
  disconnectWallet: () => void
  /** Send SOL to an address. True only when the network took it; what happened is said in a toast. */
  withdrawSol: (amount: number, recipient: string) => Promise<boolean>
  ensureWallet: () => boolean
  ensureSignedIn: () => boolean
  setPrefs: (p: Partial<UserPreferences>) => void
  isWatched: (k: WatchlistKind, id: string) => boolean
  toggleWatch: (k: WatchlistKind, id: string) => void
  trade: (tokenId: string, side: 'buy' | 'sell', amount: number, slippage?: number) => Promise<boolean>
  saveAutoBuy: (rule: Omit<AutoBuyConfiguration, 'id' | 'createdAt' | 'paused'>) => void
  removeAutoBuy: (scope: AutoBuyScope, targetId: string) => void
  togglePauseAutoBuy: (id: string) => void
  ruleFor: (scope: AutoBuyScope, targetId: string) => AutoBuyConfiguration | undefined
  markAllRead: () => void
}

const StoreContext = createContext<Store | null>(null)


const uid = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2)

const EMPTY_POSITIONS: PortfolioPosition[] = []

export function StoreProvider({ children }: { children: ReactNode }) {
  const [tick, setTick] = useState(0)
  /*
   * ★ WHO IS SIGNED IN, AND THEIR WALLET, ARE REAL. `signedIn` is true only for a member: someone
   * signed in AND let in (session/session.ts). The wallet is the one their sign-in comes with,
   * and its balance and holdings are read from the read service, never kept here.
   * ★ MONEY MOVES ONLY THROUGH session/trade.ts. `trade` and `withdrawSol` below forward to it
   * (features/trading/orders.ts) and keep nothing: no fill, no balance and no history is made up
   * here. Auto-buy is not set from this site; `saveAutoBuy` says what the service says.
   */
  const sess = useSession()
  const signedIn = sess.gate === 'member'
  const [localProfile, setLocalProfile] = useState<UserProfile>(loadInitialProfile)
  /* A change just made on this screen, shown while it is being saved. */
  const [pendingProfile, setPendingProfile] = useState<Partial<UserProfile> | null>(null)
  const profile = useMemo<UserProfile>(() => {
    if (!signedIn) return INITIAL_PROFILE
    const me = sess.me
    const who = sess.identity
    return {
      ...localProfile,
      name: me?.name ?? sess.status?.name ?? who?.name ?? 'Member',
      handle: me?.handle ?? sess.status?.handle ?? who?.handle ?? '',
      bio: me?.bio ?? '',
      avatar: me?.pictureFile ? pic('author-pics', me.pictureFile) : (me?.pictureUrl ?? sess.status?.pictureUrl ?? who?.pictureUrl ?? INITIAL_PROFILE.avatar),
      banner: me?.bannerFile ? pic('author-pics', me.bannerFile) : INITIAL_PROFILE.banner,
      followers: me?.followers ?? 0,
      following: me?.following ?? 0,
      handleChangedAt: undefined,
      ...(pendingProfile ?? {}),
    }
  }, [signedIn, sess.me, sess.status, sess.identity, localProfile, pendingProfile])
  const wallet = useMemo<WalletState>(
    /* A member always has the embedded wallet, so a member without its address is one whose session
       is still coming back (session/session.ts rule 4), not one who needs to connect. */
    () => ({
      connected: signedIn && sess.address !== null,
      restoring: signedIn && sess.address === null,
      readable: signedIn && sess.readAs !== null,
      name: 'Insidor wallet',
      address: sess.address ?? (signedIn ? sess.readAs : null) ?? '',
    }),
    [signedIn, sess.address, sess.readAs],
  )
  /* Read from the moment the address is known, the remembered one included, so a reopened app shows the wallet at once. */
  useEffect(() => watchWallet(signedIn ? sess.readAs : null), [signedIn, sess.readAs])
  /* The member's own history and catches, asked a moment after the app opens rather than when Wallet or
     Profile is first tapped, so those screens open on fresh answers. One read each, once per address. */
  useEffect(() => {
    const address = signedIn ? sess.readAs : null
    if (address === null) return
    const t = window.setTimeout(() => {
      preloadTrades(address)
      preload(`catches:${address}`, () => fetchCatches(address))
    }, 1_500)
    return () => window.clearTimeout(t)
  }, [signedIn, sess.readAs])
  const walletRead = live.walletRead
  const balanceRead = walletRead !== null && walletRead.sol !== null
  const balance = walletRead?.sol ?? 0
  const positions: PortfolioPosition[] = walletRead?.positions ?? EMPTY_POSITIONS
  const [history, setHistory] = useState<Transaction[]>([])
  /* The member's real watchlist (session/watch.ts): saved posts on the alert service, narratives and coins in this browser. */
  const watch = useWatch()
  const [autoBuys, setAutoBuys] = useState<AutoBuyConfiguration[]>([])
  /* The member's real alerts, read from the alert service (session/alerts.ts). */
  const notices = useNotices()
  const [prefs, setPrefsState] = useState<UserPreferences>(loadInitialPrefs)
  const [authPrompt, setAuthPrompt] = useState<AuthPromptKind>(null)

  /* ★ A LIVE TRADE IS ON SCREEN AT ONCE, not at the next tick (live-trades.ts): the open chart's last
     candle, trades and cap redraw within a quarter second of the fill reaching the tab. */
  useEffect(() => {
    let pending: number | null = null
    const off = onLiveTrades(() => {
      if (pending === null) pending = window.setTimeout(() => {
        pending = null
        setTick((t) => t + 1)
      }, LIVE_REDRAW_MS)
    })
    return () => {
      off()
      if (pending !== null) window.clearTimeout(pending)
    }
  }, [])

  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), TICK_MS)
    /* The live lists are read again every 20 s; what lands is on screen at the next tick. */
    const again = window.setInterval(() => void refresh(), 20_000)
    return () => {
      window.clearInterval(id)
      window.clearInterval(again)
    }
  }, [])
  live.tick = tick

  /* Welcome, once per sign-in on this tab, when the member's own handle is known. */
  const welcomed = useMemo(() => ({ done: false }), [])
  useEffect(() => {
    if (!signedIn) {
      welcomed.done = false
      return
    }
    if (welcomed.done || sess.wallet.kind !== 'connected' || !profile.handle) return
    welcomed.done = true
    setAuthPrompt(null)
  }, [signedIn, sess.wallet.kind, profile.handle, welcomed])

  const signOut = useCallback(() => {
    void session.signOut()
    /* Signing out leaves the app for the landing page, as apps return to their welcome screen
       (the owner, 2026-12-09), rather than leaving the sign-in card where the app was. */
    window.history.pushState(null, '', '/')
    window.dispatchEvent(new PopStateEvent('popstate'))
    toast.info('Signed out', { id: 'auth', duration: 2200 })
  }, [])

  /*
   * A profile change is shown at once and saved to the member service behind it; if the service
   * refuses (a taken username, a picture it cannot read) the change is taken back and its reason
   * shown. Each field goes to the route that owns it.
   */
  const updateProfile = useCallback(
    (patch: Partial<UserProfile>): ProfileUpdateResult => {
      if (!signedIn) return { ok: false, error: 'Log in first.' }
      const handle = patch.handle?.trim().replace(/^@+/, '').toLowerCase()
      if (handle !== undefined && handle !== profile.handle && !/^[a-z0-9_]{3,15}$/.test(handle)) {
        const error = 'A username is 3 to 15 letters, numbers or _.'
        toast.error(error, { id: 'profile-save', duration: 2600 })
        return { ok: false, error }
      }
      if (patch.website !== undefined) {
        const next = { ...localProfile, website: patch.website }
        setLocalProfile(next)
        saveProfileState(next)
      }
      setPendingProfile((p) => ({ ...(p ?? {}), ...patch, ...(handle !== undefined ? { handle } : {}) }))
      void (async () => {
        try {
          if (handle !== undefined && handle !== profile.handle) {
            const took = await takeUsername(handle)
            if (!took.ok) throw new Error(took.message)
          }
          if (patch.name !== undefined || patch.bio !== undefined) {
            await saveProfile({ name: (patch.name ?? profile.name).trim(), bio: (patch.bio ?? profile.bio).trim() })
          }
          if (patch.avatar?.startsWith('data:')) await uploadPicture(await squarePhoto(patch.avatar))
          if (patch.banner?.startsWith('data:')) await uploadBanner(await bannerPicture(patch.banner))
          session.setMe(await syncMe(null))
          toast.success('Profile updated', { id: 'profile-save', duration: 2200 })
        } catch (e) {
          toast.error("That wasn't saved", { id: 'profile-save', description: e instanceof Error && !(e instanceof TypeError) ? e.message : COULD_NOT_ASK, duration: 3200 })
        } finally {
          setPendingProfile(null)
        }
      })()
      return { ok: true }
    },
    [signedIn, profile, localProfile],
  )

  /* The wallet comes with the sign-in: there is no separate wallet to connect or drop. */
  const connectWallet = useCallback(
    (_name: string) => {
      if (!signedIn) return setAuthPrompt('signin')
      setAuthPrompt(null)
      toast.info('Your Insidor wallet comes with your account', { id: 'wallet', duration: 2600 })
    },
    [signedIn],
  )

  const disconnectWallet = useCallback(() => {
    toast.info('Your wallet is part of your account', { id: 'wallet', description: 'Sign out to leave it on this browser.', duration: 3200 })
  }, [])

  const withdrawSol = useCallback(async (amount: number, recipient: string) => (await sendSolFromDialog(amount, recipient)).kind === 'sent', [])

  const ensureSignedIn = useCallback(() => {
    if (signedIn) return true
    setAuthPrompt('signin')
    return false
  }, [signedIn])

  const ensureWallet = useCallback(() => {
    if (!signedIn) return setAuthPrompt('signin'), false
    if (!wallet.connected) return toast.info('Your wallet is still loading', { id: 'wallet', duration: 2200 }), false
    return true
  }, [signedIn, wallet.connected])

  const setPrefs = useCallback(
    (p: Partial<UserPreferences>) => {
      const next: UserPreferences = { ...prefs, ...p }
      /* Never above the trade service's limit, whoever sets it. */
      if (next.slippage > MAX_SLIPPAGE) next.slippage = MAX_SLIPPAGE
      setPrefsState(next)
      savePrefsState(next)
    },
    [prefs],
  )

  const isWatched = useCallback((k: WatchlistKind, id: string) => watch[k].includes(id), [watch])

  const toggleWatch = useCallback(
    (k: WatchlistKind, id: string) => {
      if (!signedIn) return setAuthPrompt('signin')
      const label = k === 'coins' ? '$' + (coinService.getById(id)?.ticker ?? '') : k === 'posts' ? 'Post' : narrativeService.getById(id)?.title ?? 'Narrative'
      toggleWatched(k, id, label)
    },
    [signedIn],
  )

  /*
   * ★ A REAL BUY OR SELL. `amount` is SOL for a buy and a 0..1 share of the holding for a sell;
   * `slippage` is a percent. The whole sequence (limits, quote, build, signature, send) and every
   * rule on it is session/trade.ts; this only forwards. True means the network took it, not that
   * it landed: the balance changes when the wallet is read again.
   */
  const trade = useCallback(
    (tokenId: string, side: 'buy' | 'sell', amount: number, slippage = prefs.slippage) => {
      if (!ensureWallet()) return Promise.resolve(false)
      return orderFromButton(tokenId, side, amount, slippage)
    },
    [prefs.slippage, ensureWallet],
  )

  const ruleFor = useCallback((scope: AutoBuyScope, targetId: string) => autoBuys.find((r) => r.scope === scope && r.targetId === targetId), [autoBuys])

  const saveAutoBuy = useCallback(
    (rule: Omit<AutoBuyConfiguration, 'id' | 'createdAt' | 'paused'>) => {
      if (!ensureWallet()) return
      /* Nothing is saved from this site (session/autobuy.ts says why): the service is asked, and its answer said. */
      const id = `autobuy-save-${rule.scope}-${rule.targetId}`
      void askAutoBuy(wallet.address).then((answer) => {
        const words = autoBuyWords(answer)
        toast.info(words.title, { id, description: words.body, duration: 5200 })
      })
    },
    [ensureWallet, wallet.address],
  )

  const removeAutoBuy = useCallback(
    (scope: AutoBuyScope, targetId: string) => {
      const removed = autoBuys.find((r) => r.scope === scope && r.targetId === targetId)
      setAutoBuys((rs) => rs.filter((r) => !(r.scope === scope && r.targetId === targetId)))
      if (!removed) return
      toast.info('Auto-buy removed', {
        id: `autobuy-${removed.id}`,
        description: `${sol(removed.amount)} SOL max ${usd(removed.maxMcap, 0)} MC`,
        duration: 3200,
        action: {
          label: 'Undo',
          onClick: () => {
            setAutoBuys((rs) => [removed, ...rs.filter((r) => !(r.scope === removed.scope && r.targetId === removed.targetId))])
            toast.success('Auto-buy restored', { id: `autobuy-${removed.id}`, duration: 2000 })
          },
        },
      })
    },
    [autoBuys],
  )

  const togglePauseAutoBuy = useCallback(
    (id: string) => {
      const target = autoBuys.find((r) => r.id === id)
      if (!target) return
      const nextPaused = !target.paused
      setAutoBuys((rs) => rs.map((r) => (r.id === id ? { ...r, paused: nextPaused } : r)))
      toast.info(nextPaused ? 'Auto-buy paused' : 'Auto-buy resumed', {
        id: `autobuy-pause-${id}`,
        duration: 3200,
        action: {
          label: nextPaused ? 'Resume' : 'Pause',
          onClick: () => {
            setAutoBuys((rs) => rs.map((r) => (r.id === id ? { ...r, paused: !nextPaused } : r)))
            toast.info(!nextPaused ? 'Auto-buy paused' : 'Auto-buy resumed', { id: `autobuy-pause-${id}`, duration: 1800 })
          },
        },
      })
    },
    [autoBuys],
  )

  /* One line between read and unread on the alert service: all of them, no single row, no undo. */
  const markAllRead = markAllNoticesRead

  const value = useMemo<Store>(
    () => ({
      tick,
      signedIn,
      profile,
      wallet,
      balance,
      balanceRead,
      positions,
      history,
      watch,
      autoBuys,
      notices,
      prefs,
      authPrompt,
      setAuthPrompt,
      signOut,
      updateProfile,
      connectWallet,
      disconnectWallet,
      withdrawSol,
      ensureWallet,
      ensureSignedIn,
      setPrefs,
      isWatched,
      toggleWatch,
      trade,
      saveAutoBuy,
      removeAutoBuy,
      togglePauseAutoBuy,
      ruleFor,
      markAllRead,
    }),
    [
      tick,
      signedIn,
      profile,
      wallet,
      balance,
      balanceRead,
      positions,
      history,
      watch,
      autoBuys,
      notices,
      prefs,
      authPrompt,
      signOut,
      updateProfile,
      connectWallet,
      disconnectWallet,
      withdrawSol,
      ensureWallet,
      ensureSignedIn,
      setPrefs,
      isWatched,
      toggleWatch,
      trade,
      saveAutoBuy,
      removeAutoBuy,
      togglePauseAutoBuy,
      ruleFor,
      markAllRead,
    ],
  )

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>
}

/**
 * The store as it was when a kept page was hidden (components/layout/KeptPage.tsx): a hidden page is
 * not drawn again on every tick of the store, only when it is shown. Callbacks in the held value are
 * never called, since a hidden page takes no input.
 */
export function HeldStore({ held, children }: { held: boolean; children: ReactNode }) {
  const value = useContext(StoreContext)
  const last = useRef(value)
  if (!held) last.current = value
  return <StoreContext.Provider value={last.current}>{children}</StoreContext.Provider>
}

export function useStore(): Store {
  const ctx = useContext(StoreContext)
  if (!ctx) throw new Error('StoreProvider missing')
  return ctx
}

export const useLiveViews = (post: Post) => postService.getLiveViews(post, useStore().tick)
export const useLiveMcap = (token: Token) => coinService.getLiveMcap(token, useStore().tick)
