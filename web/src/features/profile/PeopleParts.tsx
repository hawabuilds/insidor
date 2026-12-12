/*
 * THE SMALL PIECES EVERY PEOPLE SCREEN SHARES: a member's face, their rank tag, a row for a list
 * of members, where a member's profile lives, and the one way a screen here reads something and
 * says whether it has it yet.
 *
 * Its own file so the profile, the follow lists, the invites and comments all
 * draw a member the same way. The rule they share is the owner's: every @handle on screen has
 * that member's picture beside it, so a name is never drawn here without `Face`.
 *
 * ★ A READ IS LOADING, READY OR FAILED, AND THE THREE ARE NEVER MIXED. `useLoad` hands back which
 * one it is; a failed read is `failed` for the screen to say so and offer a retry, never an
 * empty list. A value already on screen is kept while it is read again (after a follow, a new
 * comment), so the page does not blink back to "Loading".
 *
 * What breaks if changed carelessly: `openProfile` moves the address and then tells the app, which
 * decides its top screen from the address (app/App.tsx listens for popstate). Changing the
 * address without that event leaves the old screen up under a new address.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { pic } from '@/data/live/read'
import { keepValue, keptValue } from '@/data/live/kept'
import { CAP_STALE_MS } from '@/data/live/store'
import { Dialog, Sheet } from '@/components/ui/Overlay'
import { Squircle } from '@/components/ui/Squircle'
import { Skeleton } from '@/components/ui/Primitives'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import type { Person, RankId } from '@/session/people'
import { RANK_NAME } from './profileMetrics'
import { session } from '@/session/session'

/* ── reading ──────────────────────────────────────────────────────── */

export type Loaded<T> = { state: 'loading' } | { state: 'ready'; value: T } | { state: 'failed'; error: unknown }

/** Reads when `key` changes or `reload` is called; a null key reads nothing and stays `loading`. */
/*
 * ★ WHAT WAS READ IS SHOWN AT ONCE NEXT TIME (the owner, 2026-12-09: "profile ... rendering each time
 * i go to profile, this should be solid"). The last answer for each key is kept for this visit and
 * drawn straight away when the screen comes back; it is then asked again quietly and replaced when
 * the new answer lands. A failed re-ask keeps the kept answer on screen rather than an error.
 */
const keptAnswers = new Map<string, unknown>()
const KEPT_MAX = 200
/* Some answers are one member's own (my invites, my comments view, owner lists): a different account forgets them all. */
let keptFor: string | null = session.get().address
session.subscribe(() => {
  const now = session.get().address
  if (now !== keptFor) {
    keptFor = now
    keptAnswers.clear()
  }
})

/*
 * ★ AND THE NEXT OPEN TOO (the owner, 2026-12-11: "loading information instantly as if it was already
 * there"). The answers about a wallet or a public profile (keyed by the wallet's address or the
 * handle, so never drawn for anyone else) are also kept in this browser (data/live/kept.ts) and
 * drawn on the next open until the fresh answer lands. A wallet's holdings carry their value in
 * dollars now, so they are drawn only while younger than the market freshness bar; the rest
 * (catches, sold coins, the push posts behind them with their sheets, a profile card) are drawn up to a day old.
 */
const KEPT_ACROSS_OPENS = /^(catches|wallet|sold|catchposts|profile):/
const stored = (k: string): { value: unknown } | null => {
  if (!KEPT_ACROSS_OPENS.test(k)) return null
  const e = keptValue(`load:${k}`)
  if (e === undefined || (k.startsWith('wallet:') && Date.now() - e.at > CAP_STALE_MS)) return null
  return { value: revive(e.body) }
}
/*
 * JSON keeps no Set or Map: a Set (a catches read's `early`) is written as a tagged list and a Map (the
 * catches' source posts) as tagged pairs, at any depth, and read back as what they were. ★ A Map written
 * as plain JSON comes back as `{}` and its `.get` throws: that blanked the whole profile screen on every
 * open after the first (the owner, 2026-12-12: "the screen goes black").
 */
const flat = (v: unknown): unknown =>
  v instanceof Set
    ? { keptSet: [...v].map(flat) }
    : v instanceof Map
      ? { keptMap: [...v].map(([k, x]) => [k, flat(x)]) }
      : Array.isArray(v)
        ? v.map(flat)
        : v !== null && typeof v === 'object'
          ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, flat(x)]))
          : v
const revive = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(revive)
  if (v === null || typeof v !== 'object') return v
  const o = v as { keptSet?: unknown; keptMap?: unknown }
  if (Array.isArray(o.keptSet)) return new Set(o.keptSet.map(revive))
  if (Array.isArray(o.keptMap)) return new Map((o.keptMap as [unknown, unknown][]).map(([k, x]) => [k, revive(x)]))
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, revive(x)]))
}

function remember(key: string, value: unknown) {
  if (keptAnswers.size >= KEPT_MAX) keptAnswers.delete(keptAnswers.keys().next().value as string)
  keptAnswers.set(key, value)
  if (KEPT_ACROSS_OPENS.test(key)) keepValue(`load:${key}`, flat(value))
}

/**
 * Read now and keep the answer where `useLoad` looks first, so a screen opened after this resolves draws its
 * part already loaded (hooks/usePrepared.ts waits on it so a whole page draws at once). Kept or not, it asks.
 */
export async function loadNow<T>(key: string, ask: () => Promise<T>): Promise<T> {
  const value = await ask()
  remember(key, value)
  return value
}

/** The answer this visit already holds for a key, if any. */
export const keptAnswer = <T,>(key: string): T | undefined => (keptAnswers.has(key) ? (keptAnswers.get(key) as T) : (stored(key)?.value as T | undefined))

/** Ask ahead for a screen not open yet, so it opens on a fresh answer (app/providers/StoreProvider.tsx). Nothing when this visit already has one. */
export function preload<T>(key: string, ask: () => Promise<T>) {
  if (keptAnswers.has(key)) return
  ask().then(
    (value) => remember(key, value),
    () => {},
  )
}

export function useLoad<T>(key: string | null, ask: () => Promise<T>): [Loaded<T>, () => void] {
  const kept = (k: string | null): Loaded<T> => {
    if (k === null) return { state: 'loading' }
    if (keptAnswers.has(k)) return { state: 'ready', value: keptAnswers.get(k) as T }
    const s = stored(k)
    return s === null ? { state: 'loading' } : { state: 'ready', value: s.value as T }
  }
  const [held, setHeld] = useState<{ key: string | null; loaded: Loaded<T> }>(() => ({ key, loaded: kept(key) }))
  const [turn, setTurn] = useState(0)
  const asker = useRef(ask)
  asker.current = ask
  useEffect(() => {
    if (key === null) return
    let live = true
    /* A different thing is being asked for: what was on screen is not its answer (its own kept one is). */
    setHeld((h) => (h.key === key ? h : { key, loaded: kept(key) }))
    asker.current().then(
      (value) => {
        remember(key, value)
        if (live) setHeld({ key, loaded: { state: 'ready', value } })
      },
      (error: unknown) => live && setHeld((h) => (h.key === key && h.loaded.state === 'ready' ? h : { key, loaded: { state: 'failed', error } })),
    )
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `kept` reads the module's map, not render state
  }, [key, turn])
  const reload = useCallback(() => setTurn((t) => t + 1), [])
  return [held.key === key ? held.loaded : kept(key), reload]
}

/* ── where a profile lives ────────────────────────────────────────── */

/** By handle when they have one, else by member id. */
export const profileKey = (p: { handle: string | null; userId: string }): string => p.handle ?? p.userId
export const profilePath = (p: { handle: string | null; userId: string }): string =>
  p.handle !== null ? `/@${encodeURIComponent(p.handle)}` : `/u/${encodeURIComponent(p.userId)}`

export function openProfile(p: { handle: string | null; userId: string }) {
  const path = profilePath(p)
  if (window.location.pathname !== path) window.history.pushState(null, '', path)
  window.dispatchEvent(new PopStateEvent('popstate'))
}

/** What to call a member in a line of text. */
export const nameOf = (p: { handle: string | null; name: string | null }): string => p.name ?? (p.handle !== null ? `@${p.handle}` : 'A member')

/* ── a face ───────────────────────────────────────────────────────── */

/** Their uploaded picture first, then their sign-in's, then their initial: never a made-up face. */
export function Face({ person, size = 32 }: { person: Pick<Person, 'name' | 'handle' | 'pictureUrl' | 'pictureFile'>; size?: number }) {
  const sources = [person.pictureFile !== null ? pic('author-pics', person.pictureFile) : null, person.pictureUrl].filter((s): s is string => s !== null)
  const [failed, setFailed] = useState(0)
  const first = sources[0] ?? ''
  useEffect(() => setFailed(0), [first])
  const src = sources[failed]
  if (src !== undefined) {
    return (
      <img
        src={src}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        draggable={false}
        onError={() => setFailed((n) => n + 1)}
        className="shrink-0 rounded-full bg-surface object-cover ring-1 ring-inset ring-line"
        style={{ width: size, height: size }}
      />
    )
  }
  const letter = (person.name ?? person.handle ?? '').trim().charAt(0).toUpperCase()
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-raised text-fg-2 ring-1 ring-inset ring-line select-none"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.4) }}
    >
      {letter}
    </span>
  )
}

/* ── a rank ───────────────────────────────────────────────────────── */

/**
 * RANKS ARE HELD BACK (the owner, 2026-12-08: "hold back ranks for now"). The member service still
 * sends a rank and rep with every person and they are still decoded; nothing draws them while this
 * is false: not the tag beside a name, not the rank card on a profile. One switch, so bringing
 * them back is one word and no screen can show a rank on its own.
 */
export const RANKS_SHOWN: boolean = false

export function RankBadge({ rank, size }: { rank: RankId; size: number }) {
  return <img src={`/ranks/${rank}.svg`} width={size} height={size} alt={RANK_NAME[rank]} draggable={false} className="shrink-0" style={{ width: size, height: size }} />
}

/** Beside a name: the badge small, and the rank's name. Nothing when the service sent no rank. */
export function RankTag({ rank }: { rank: RankId | null }) {
  if (!RANKS_SHOWN || rank === null) return null
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-10 leading-3 text-fg-3">
      <RankBadge rank={rank} size={12} />
      {RANK_NAME[rank]}
    </span>
  )
}

/* ── a member in a list ───────────────────────────────────────────── */

export function PersonRow({ person, right, onOpen }: { person: Person; right?: React.ReactNode; onOpen?: () => void }) {
  return (
    <a
      href={profilePath(person)}
      onClick={(e) => {
        e.preventDefault()
        onOpen?.()
        openProfile(person)
      }}
      className="flex min-h-14 items-center gap-3 px-5 py-3 transition-colors hover:bg-raised-hover"
    >
      <Face person={person} size={36} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-14 leading-4 text-fg">{nameOf(person)}</span>
          <RankTag rank={person.rank} />
        </span>
        {person.handle !== null && <span className="truncate text-12 leading-4 text-fg-3">@{person.handle}</span>}
      </span>
      {right !== undefined && <span className="shrink-0 text-12 leading-4 text-fg-3">{right}</span>}
    </a>
  )
}

/** A line that says a read failed, with the way to ask again. */
export function ReadFailed({ what, onRetry, bare }: { what: string; onRetry: () => void; /** Inside a surface that already pads. */ bare?: boolean }) {
  return (
    <p className={`${bare ? '' : 'px-5 py-8 '}text-center text-12 leading-4 text-fg-3`}>
      {what} couldn&rsquo;t be read just now.{' '}
      <button type="button" onClick={onRetry} className="text-fg underline underline-offset-2 hover:text-accent">
        Retry
      </button>
    </p>
  )
}

/* ── a pop-up, the way the rest of the app draws one ──────────────── */

/**
 * The wallet's Deposit and Withdraw are the pattern (features/wallet/WalletView.tsx): a sheet from
 * the bottom on a phone, a centred dialog on desktop, the same padded body in both. The people
 * pop-ups (followers, following, invites) go through this so they cannot drift from it.
 */
export function Popup({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode }) {
  const desktop = useMediaQuery('(min-width: 1024px)')
  const body = <div className={`flex flex-col gap-5 px-6 ${desktop ? 'pb-6' : 'pb-[max(32px,env(safe-area-inset-bottom))]'}`}>{children}</div>
  return desktop ? (
    <Dialog open={open} onClose={onClose} width={440} title={title}>
      {body}
    </Dialog>
  ) : (
    <Sheet open={open} onClose={onClose} title={title}>
      {body}
    </Sheet>
  )
}

/** The raised, rounded surface a list of members sits on, as the wallet's panels do. */
export function ListSurface({ children }: { children: React.ReactNode }) {
  return (
    <Squircle cornerRadius={24} desktopCornerRadius={16} cornerSmoothing={0.6} className="flex max-h-[52vh] flex-col divide-y divide-line overflow-y-auto bg-raised/60">
      {children}
    </Squircle>
  )
}

/** A quiet line inside a pop-up: loading, empty, a footnote. */
export function PopupNote({ children }: { children: React.ReactNode }) {
  return (
    <Squircle cornerRadius={24} desktopCornerRadius={16} cornerSmoothing={0.6} className="bg-raised/60 px-6 py-7 text-center text-12 leading-4 text-fg-3">
      {children}
    </Squircle>
  )
}

/* ── a profile not drawn yet ──────────────────────────────────────── */

/**
 * What a profile shows while its reads land (components/shared/Reveal.tsx): its shape, never a half-filled page.
 * A page that draws its parts as each read lands reads as broken (the owner, 2026-12-12: "like bang").
 */
export function ProfilePlaceholder() {
  return (
    <div className="flex flex-col gap-5 pt-1" aria-busy>
      <Skeleton className="h-28 w-full sm:h-32 lg:h-36" />
      <div className="flex items-center gap-3">
        <Skeleton className="size-12 shrink-0 rounded-full" />
        <div className="flex flex-1 flex-col gap-2">
          <Skeleton className="h-4 w-36" />
          <Skeleton className="h-3 w-24" />
        </div>
      </div>
      <Skeleton className="h-3 w-56" />
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-40 w-full" />
    </div>
  )
}
