/*
 * THE COIN PAGE'S LEFT LISTS (the owner, 2026-12-13: an Insidor-own left panel on the desktop coin page,
 * picked by her from the design rounds in reports and the expert's ordering). One column beside the chart,
 * with four headings:
 *
 *   Live     Notified · Matched · Woke up · Running   coins, as search's Running now rows
 *   Posts    Latest · No coin · Just matched · Most viewed   the For You cards, exactly as home draws them
 *   Related  Same post · Same narrative   the other coins of this coin's post; its narrative's posts
 *   ★        Watchlist · Holding   the member's own coins
 *
 * Every list is one the app already reads (data/live/store.ts): CALLS for Notified, the desktop columns for
 * Matched and the post lists (always read on desktop, features/posts/PostsView.tsx `PostsDesktop`), the
 * running strip for Running, the watchlist and the wallet read. Nothing here asks the read service for
 * anything new except the caps of the coins on screen (`wantCaps`), as the watchlist does.
 *
 * ★ WOKE UP IS A FACT, NOT A GUESS: a coin we notified more than WOKE_AFTER_MS ago that is on the running
 *   strip now — trading hard again today. No list of comeback pushes is read for it (that view is read by
 *   address only: 0228's planner note), and nothing is inferred beyond "we told you, and it is moving now".
 *
 * ★ NO MULTIPLES. An alert is news about a coin, not a call (the owner, 2026-12-10); a row shows the cap now
 *   and the coin's age, or on Running the day's move as search shows it. A cap not read is a dash.
 *
 * ★ NOTHING JUMPS. A list that gets a new coin while the member is scrolled down holds it behind the home
 *   feed's own "↑ 1 new coin" chip; at the top it slides in with the feed's purple row flash. A list not
 *   open counts its new coins on its pill until it is opened.
 *
 * ★ DRAWN WHOLE. The open list's pictures are loaded before the coin page draws (`preparePanel`, waited for
 *   by TokenDetail.tsx), and every other list's are warmed behind it, so a heading opens in one go.
 *
 * Desktop only. The phone's coin page is untouched (the owner: "never change mobile").
 *
 * What breaks if changed carelessly: the module-level state below is what keeps the open heading, the sort
 * and what each list has already shown across coins — the page is remounted for every coin, so moving it
 * into component state resets the panel on every click and turns every row "new".
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowUp, ChevronDown, ChevronsLeft, ChevronsRight, Star } from 'lucide-react'
import { useStore } from '@/app/providers/StoreProvider'
import { useNav } from '@/app/router'
import { Change, CoinImage, NarrativeThumb } from '@/components/shared/Avatar'
import { GeckoCredit } from '@/components/shared/GeckoCredit'
import { KeyholeMark } from '@/components/shared/KeyholeMark'
import { hasOpenLayer } from '@/components/ui/Overlay'
import { Pills } from '@/components/ui/Pills'
import { LiveDot } from '@/components/ui/Primitives'
import { CALLS, POSTS, TOKENS, ensureNarrative, ensurePost, geckoDrewAny, live, narrativeById, postById, postPictures, wantCapsNow } from '@/data/live'
import { cap, ago, compact, usd } from '@/lib/format'
import { preloadAll, preloadCoinLogo } from '@/lib/pictures'
import { prefetchKey } from '@/lib/prefetch'
import { coinService } from '@/services/coinService'
import { PostCard } from '@/features/posts/PostCard'
import { StreamList } from '@/features/posts/PostsView'
import { useWatch } from '@/session/watch'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import type { Call, StreamKind, Token } from '@/types/domain'

type Area = 'live' | 'posts' | 'related' | 'saved'
type CoinListKey = 'notified' | 'matched' | 'woke' | 'running' | 'samePost' | 'watchlist' | 'holding'
type Sub = CoinListKey | StreamKind | 'sameNarrative'
type SortBy = 'cap' | 'age' | 'views'
type When = 'pre' | 'at' | 'after'

const SUBS: Record<Area, { value: Sub; label: string }[]> = {
  live: [
    { value: 'notified', label: 'Notified' },
    { value: 'matched', label: 'Matched' },
    { value: 'woke', label: 'Woke up' },
    { value: 'running', label: 'Running' },
  ],
  posts: [
    { value: 'new', label: 'Latest' },
    { value: 'unmatched', label: 'No coin' },
    { value: 'matched', label: 'Just matched' },
    { value: 'mostViewed', label: 'Most viewed' },
  ],
  related: [
    { value: 'samePost', label: 'Same post' },
    { value: 'sameNarrative', label: 'Same narrative' },
  ],
  saved: [
    { value: 'watchlist', label: 'Watchlist' },
    { value: 'holding', label: 'Holding' },
  ],
}
const WHEN: Record<When, string> = { pre: 'Before launch', at: 'At launch', after: 'After launch' }

/** A notified coin "woke up" when it is running again at least this long after we first told people about it. */
const WOKE_AFTER_MS = 24 * 60 * 60_000
/** "At launch": the post was found within this long after the coin was minted. */
const AT_LAUNCH_MS = 5 * 60_000
/** How many of a list's logos are loaded before the page draws; the rest load as they scroll in. */
const FIRST_LOGOS = 24
const PICTURES_MS = 1_200
/** The open list's coins whose caps are kept read (one /coins/caps ask holds 60). */
const CAPS_MAX = 60
const CAPS_SCREEN = 'coin page list'
/** The longest a heading or pill waits for its list before opening anyway. */
const SWITCH_MS = 800

/* The panel's state, kept across coins (the page remounts per coin: see the header). */
const kept = {
  area: 'live' as Area,
  sub: { live: 'notified', posts: 'new', related: 'samePost', saved: 'watchlist' } as Record<Area, Sub>,
  sort: null as SortBy | null,
  dir: -1 as 1 | -1,
  when: null as When | null,
  /** Null until the member folds or opens the lists: then it follows the screen (folded below WIDE). */
  folded: null as boolean | null,
}
/* Below this width the chart would be squeezed under 500px beside both side columns, so the lists start folded. */
const WIDE = '(min-width: 1280px)'
const isFolded = () => kept.folded ?? (typeof window !== 'undefined' && !window.matchMedia(WIDE).matches)
/** Per coin list, the coins it has already shown; seeded with what is there when it is first seen, so nothing starts "new". */
const shown = new Map<string, Set<string>>()
/* The app's first reads land over its first seconds (the kept lists, then the live ones, then the desktop columns):
   until then every list is still filling, so what it gains is the list arriving, not a new coin. */
const BOOT = Date.now()
const SETTLE_MS = 15_000
/** The coins a list has already shown; seeds it (and keeps seeding while the app is still filling) so nothing starts "new". */
function seenFor(key: string, ids: string[]): Set<string> | undefined {
  const had = shown.get(key)
  if (ids.length > 0 && (had === undefined || Date.now() - BOOT < SETTLE_MS)) {
    const s = had ?? new Set<string>()
    for (const id of ids) s.add(id)
    shown.set(key, s)
    return s
  }
  return had
}

/* ------------------------------------------------------------------ the lists */

/** The newest call per coin, newest first. */
function latestCalls(): Map<string, Call> {
  const by = new Map<string, Call>()
  for (const c of CALLS) {
    const had = by.get(c.tokenId)
    if (!had || c.discoveredMin < had.discoveredMin) by.set(c.tokenId, c)
  }
  return by
}

/** When the post behind a notified coin was found, against the coin's launch. Null when either moment is unknown. */
function whenOf(call: Call | undefined): When | null {
  if (!call || call.leadMin === undefined) return null
  if (call.catch === 'pre') return 'pre'
  return call.leadMin * 60_000 <= AT_LAUNCH_MS ? 'at' : 'after'
}

function coinIds(key: CoinListKey, token: Token, calls: Map<string, Call>, watched: string[], held: string[]): string[] {
  switch (key) {
    case 'notified':
      return [...calls.values()].sort((a, b) => a.discoveredMin - b.discoveredMin).map((c) => c.tokenId)
    case 'matched':
      return [...new Set(live.desktop.matches.map((m) => m.tokenId))]
    case 'woke':
      return live.running.filter((id) => {
        const c = calls.get(id)
        return c !== undefined && c.discoveredMin * 60_000 >= WOKE_AFTER_MS
      })
    case 'running':
      return live.running
    case 'samePost': {
      if (!token.postId) return []
      const post = postById.get(token.postId)
      const ids = [post?.tokenId, ...(post?.similar ?? []), ...TOKENS.filter((t) => t.postId === token.postId).map((t) => t.id)]
      return [...new Set(ids.filter((id): id is string => typeof id === 'string' && id !== token.id))]
    }
    case 'watchlist':
      return watched
    case 'holding':
      return held
  }
}

const isCoinList = (s: Sub): s is CoinListKey =>
  s === 'notified' || s === 'woke' || s === 'running' || s === 'samePost' || s === 'watchlist' || s === 'holding' || s === 'matched'

/** The key a coin list's "already shown" set is kept under; Live's Matched and Posts' Just matched share the word, not the list. */
const listKey = (area: Area, sub: Sub) => `${area}:${sub}`

/** The highest views of any post we hold for each coin: the Views sort. */
function viewsByCoin(): Map<string, number> {
  const m = new Map<string, number>()
  for (const p of POSTS) if (p.tokenId && p.views > (m.get(p.tokenId) ?? -1)) m.set(p.tokenId, p.views)
  return m
}

/*
 * ★ THE OPEN LIST'S PICTURES BEFORE THE PAGE DRAWS. Waited for by the desktop coin page beside its own reads
 * (TokenDetail.tsx), at most PICTURES_MS: a slow picture host never holds the page.
 */
export function preparePanel(tokenId: string): Promise<void> {
  if (isFolded()) return Promise.resolve()
  const area = kept.area
  const sub = kept.sub[area]
  /* Only Same post needs the coin's own read; every other list is the app's and is already here. */
  const token = coinService.getById(tokenId) ?? (sub === 'samePost' ? undefined : ({ id: tokenId } as Token))
  if (!token) return Promise.resolve()
  const work: Promise<unknown>[] = []
  if (isCoinList(sub)) {
    const ids = coinIds(sub, token, latestCalls(), [], [])
    for (const id of ids.slice(0, FIRST_LOGOS)) work.push(preloadCoinLogo(coinService.getById(id)))
    /* The caps too, so no row opens on a dash that fills a round later. */
    work.push(wantCapsNow(CAPS_SCREEN, ids.slice(0, CAPS_MAX)))
  }
  return preloadAll(work, PICTURES_MS)
}

/** True while the member has the lists folded to the rail: the page's placeholder takes the same shape. */
export const listsFolded = isFolded

/** Every other list's first pictures, loaded behind the page so switching heading draws whole. */
function warmAll(token: Token, watched: string[], held: string[]) {
  const calls = latestCalls()
  for (const key of ['notified', 'matched', 'woke', 'running', 'samePost', 'watchlist', 'holding'] as CoinListKey[])
    for (const id of coinIds(key, token, calls, watched, held).slice(0, FIRST_LOGOS)) void preloadCoinLogo(coinService.getById(id))
  const firstPosts = [...live.newest.slice(0, 4), ...live.desktop.arrivals.slice(0, 4), ...live.desktop.matches.slice(0, 4).map((m) => m.id), ...live.mostViewed.slice(0, 4)]
  for (const id of firstPosts) void Promise.all(postPictures(id))
}

/* ------------------------------------------------------------------ rows */

function CoinRow({
  token,
  open,
  focused,
  flash,
  running,
  ours,
  saved,
  onSave,
}: {
  token: Token
  open: boolean
  focused: boolean
  flash: boolean
  running: boolean
  ours: boolean
  saved: boolean
  onSave: () => void
}) {
  const nav = useNav()
  /* Search's Running now row (features/search/RunningNow.tsx), as drawn: picture, $TICKER over name, cap over age. */
  return (
    <li>
      <div
        role="button"
        tabIndex={-1}
        data-prefetch={prefetchKey('coin', token.id)}
        data-coin-row={token.id}
        onClick={() => !open && nav.openToken(token.id)}
        className={`group relative flex w-full cursor-pointer items-center justify-between gap-3 rounded-card px-2 py-2.5 text-left transition-colors duration-100 ${
          open ? 'bg-raised' : 'hover:bg-surface active:bg-surface'
        } ${focused ? 'ring-1 ring-raised-hover ring-inset' : ''} ${flash ? 'animate-row-in' : ''}`}
      >
        {open && <span aria-hidden className="absolute inset-y-2.5 left-0 w-0.5 rounded-full bg-accent" />}
        <span className="flex min-w-0 items-center gap-3">
          <CoinImage token={token} size={36} />
          <span className="flex min-w-0 flex-col gap-1">
            <span className="flex min-w-0 items-center gap-1.5 text-14 leading-4 font-medium text-fg">
              <span className="truncate">${token.ticker}</span>
              {ours && (
                <span title="Notified by Insidor" className="shrink-0">
                  <KeyholeMark size={12} />
                </span>
              )}
            </span>
            <span className="truncate text-12 leading-4 text-fg-3">{token.name}</span>
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1 group-hover:invisible">
          <span className="text-14 leading-4 text-fg tabular-nums" title={token.mcap === null ? 'Market cap not read yet' : 'Market cap now'}>
            {cap(token.mcap)}
          </span>
          {running ? (
            <Change value={token.change24h} className="text-12 leading-4" />
          ) : (
            <span className="text-12 leading-4 text-fg-3 tabular-nums" title={token.ageMin == null ? 'Age not known' : 'Coin created'}>
              {ago(token.ageMin)}
            </span>
          )}
        </span>
        <button
          type="button"
          aria-label={saved ? 'Remove from Watchlist' : 'Save to Watchlist'}
          title={saved ? 'Remove from Watchlist  S' : 'Save to Watchlist  S'}
          onClick={(e) => {
            e.stopPropagation()
            onSave()
          }}
          className="absolute top-1/2 right-2.5 grid size-7 -translate-y-1/2 place-items-center rounded-full bg-raised text-fg-3 opacity-0 transition-opacity group-hover:opacity-100 hover:text-fg"
        >
          <Star className={`size-3.5 ${saved ? 'fill-accent text-accent' : ''}`} strokeWidth={1.75} />
        </button>
      </div>
    </li>
  )
}

function Empty({ title, body }: { title: string; body: string }) {
  return (
    <div className="flex flex-col items-center gap-1.5 px-6 py-12 text-center">
      <span className="text-14 text-fg">{title}</span>
      <span className="text-12 leading-4 text-fg-3">{body}</span>
    </div>
  )
}

/** The home feed's own "N new" chip (features/posts/PostsView.tsx). */
function NewChip({ n, onClick }: { n: number; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="absolute top-3 left-1/2 z-20 flex -translate-x-1/2 animate-pop-in items-center gap-2 rounded-pill bg-inverse px-4 py-2 text-12 leading-4 font-medium text-on-inverse transition-colors hover:bg-grey-0"
    >
      <ArrowUp className="size-3.5" strokeWidth={1.75} />
      {n} new {n === 1 ? 'coin' : 'coins'}
    </button>
  )
}

/* ------------------------------------------------------------------ the coin lists */

function CoinList({
  token,
  area,
  sub,
  ids,
  calls,
  focus,
  setFocus,
  watched,
  toggleSave,
  rowsOut,
}: {
  token: Token
  area: Area
  sub: CoinListKey
  ids: string[]
  calls: Map<string, Call>
  focus: number
  setFocus: (i: number) => void
  watched: Set<string>
  toggleSave: (id: string) => void
  /** The rows as drawn, for the panel's J/K keys. */
  rowsOut: React.MutableRefObject<Token[]>
}) {
  const scroller = useRef<HTMLDivElement>(null)
  const [atTop, setAtTop] = useState(true)
  const [flash, setFlash] = useState<Set<string>>(new Set())
  const key = listKey(area, sub)
  const seen = seenFor(key, ids) ?? new Set<string>()
  const pending = ids.filter((id) => !seen.has(id))

  /* At the top, a new coin slides straight in with the feed's flash; scrolled down, it waits behind the chip. */
  const reveal = (scrollUp: boolean) => {
    if (pending.length === 0) return
    for (const id of pending) seen.add(id)
    setFlash(new Set(pending))
    window.setTimeout(() => setFlash(new Set()), 900)
    if (scrollUp) scroller.current?.scrollTo({ top: 0, behavior: 'smooth' })
  }
  useEffect(() => {
    if (atTop) reveal(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new coin, or the member back at the top
  }, [atTop, pending.join(',')])

  const views = useMemo(() => (kept.sort === 'views' ? viewsByCoin() : null), [ids.length, kept.sort]) // eslint-disable-line react-hooks/exhaustive-deps -- kept is module state
  let rows = ids.filter((id) => seen.has(id)).map((id) => coinService.getById(id)).filter((t): t is Token => t !== undefined)
  if (area === 'live' && kept.when !== null) rows = rows.filter((t) => whenOf(calls.get(t.id)) === kept.when)
  if (kept.sort !== null) {
    const v = (t: Token) => (kept.sort === 'cap' ? (t.mcap ?? -1) : kept.sort === 'views' ? (views?.get(t.id) ?? -1) : -(t.ageMin ?? Number.MAX_SAFE_INTEGER))
    rows = [...rows].sort((a, b) => (v(a) - v(b)) * kept.dir)
  }
  /* The keyboard's J/K move over these. */
  useEffect(() => {
    if (focus < 0) return
    scroller.current?.querySelector(`[data-coin-row="${CSS.escape(rows[focus]?.id ?? '')}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [focus]) // eslint-disable-line react-hooks/exhaustive-deps -- only when the focus moves
  rowsOut.current = rows

  const empty: Record<CoinListKey, [string, string]> = {
    notified: ['No coins here', kept.when ? `Nothing notified ${WHEN[kept.when].toLowerCase()} this month.` : 'Nothing notified this month.'],
    matched: ['No coins here', 'No post has been matched with a coin lately.'],
    woke: ['Nothing woke up', 'No coin we notified more than a day ago is running again right now.'],
    running: ['Nothing running', 'No coin from a post is trading hard right now.'],
    samePost: token.postId ? ['No other coins', `No other coin uses the name of the post behind $${token.ticker}.`] : ['No source post', `$${token.ticker} has no post we found it from.`],
    watchlist: ['Nothing in your Watchlist', 'Star a coin to keep it here.'],
    holding: ['No coins held', 'Coins you buy show here.'],
  }
  const ours = new Set(calls.keys())

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {!atTop && pending.length > 0 && <NewChip n={pending.length} onClick={() => reveal(true)} />}
      {sub === 'samePost' && token.postId && rows.length > 0 && <p className="px-4 pt-1 pb-1 text-12 leading-4 text-fg-3">Other coins that use the name of the post behind ${token.ticker}</p>}
      <div
        ref={scroller}
        onScroll={(e) => setAtTop(e.currentTarget.scrollTop < 4)}
        className="scrollbar-thin min-h-0 flex-1 overflow-y-auto overscroll-contain"
      >
        {rows.length === 0 ? (
          <Empty title={empty[sub][0]} body={area === 'live' && kept.when && sub !== 'notified' ? `Nothing in this list ${WHEN[kept.when].toLowerCase()}.` : empty[sub][1]} />
        ) : (
          <ul className="flex flex-col gap-1 px-2 pt-1 pb-3" onMouseMove={() => focus >= 0 && setFocus(-1)}>
            {rows.map((t, i) => (
              <CoinRow
                key={t.id}
                token={t}
                open={t.id === token.id}
                focused={i === focus}
                flash={flash.has(t.id)}
                running={sub === 'running' || sub === 'woke'}
                /* The keyhole only on Running (the owner, 2026-12-13): it is the one list where it separates rows — elsewhere every row, or none, was ours. */
                ours={sub === 'running' && ours.has(t.id)}
                saved={watched.has(t.id)}
                onSave={() => toggleSave(t.id)}
              />
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ same narrative */

function SameNarrative({ token }: { token: Token }) {
  const nav = useNav()
  const id = token.narrativeId
  const [, landed] = useState(0)
  useEffect(() => {
    let on = true
    if (id) void ensureNarrative(id).then(() => on && landed((n) => n + 1), () => {})
    return () => {
      on = false
    }
  }, [id])
  const n = id ? narrativeById.get(id) : undefined
  if (!id) return <Empty title="No narrative yet" body={`$${token.ticker} is not part of a narrative.`} />
  if (!n) return <Empty title="Reading the narrative" body={`The narrative $${token.ticker} belongs to is on its way.`} />
  const posts = n.postIds.map((p) => postById.get(p)).filter((p): p is NonNullable<typeof p> => p !== undefined)
  return (
    <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <button
        type="button"
        data-prefetch={prefetchKey('story', n.id)}
        onClick={() => nav.openNarrative(n.id)}
        className="flex w-full items-center gap-3 border-b border-line px-4 py-3 text-left transition-colors hover:bg-surface"
      >
        <NarrativeThumb media={posts.find((p) => p.media)?.media} size={40} />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="truncate text-14 leading-4 font-medium text-fg">{n.title}</span>
          <span className="truncate text-12 leading-4 text-fg-3">{n.postCount} posts</span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          <span className="text-14 leading-4 text-fg tabular-nums">{n.viewsGained24h === null ? '—' : `+${compact(n.viewsGained24h)}`}</span>
          <span className="text-12 leading-4 text-fg-3">views 24h</span>
        </span>
      </button>
      {posts.map((p) => (
        <PostCard key={p.id} post={p} />
      ))}
    </div>
  )
}

/* ------------------------------------------------------------------ the panel */

export function CoinPageLists({ token }: { token: Token }) {
  const { tick, toggleWatch, positions } = useStore()
  const nav = useNav()
  const watch = useWatch()
  const [, redraw] = useState(0)
  const set = (f: () => void) => {
    f()
    redraw((n) => n + 1)
  }
  const [focus, setFocus] = useState(-1)
  /* Read so a window resized across WIDE redraws the panel folded or open (`isFolded`). */
  useMediaQuery(WIDE)
  const [menu, setMenu] = useState(false)
  const rowsRef = useRef<Token[]>([])
  const area = kept.area
  const sub = kept.sub[area]
  const held = useMemo(() => positions.map((p) => p.tokenId), [positions])
  const calls = useMemo(() => latestCalls(), [tick]) // eslint-disable-line react-hooks/exhaustive-deps -- CALLS moves with the tick
  const watched = useMemo(() => new Set(watch.coins), [watch.coins])

  /* Each coin list's new coins, for the counts on the pills. */
  const lists = useMemo(() => {
    const out = new Map<string, string[]>()
    for (const a of ['live', 'related', 'saved'] as Area[])
      for (const s of SUBS[a]) if (isCoinList(s.value)) out.set(listKey(a, s.value), coinIds(s.value, token, calls, watch.coins, held))
    return out
  }, [tick, token, calls, watch.coins, held]) // eslint-disable-line react-hooks/exhaustive-deps -- the live lists move with the tick
  const newIn = (a: Area, s: Sub): number | undefined => {
    if (!isCoinList(s) || (a === area && s === sub)) return undefined
    const key = listKey(a, s)
    const ids = lists.get(key) ?? []
    const seen = seenFor(key, ids)
    if (seen === undefined) return undefined
    const n = ids.filter((id) => !seen.has(id)).length
    return n > 0 ? n : undefined
  }

  /* The open list's coins have their caps read live, as the watchlist's are (data/live/store.ts `wantCaps`). */
  const openIds = isCoinList(sub) ? (lists.get(listKey(area, sub)) ?? []) : []
  const capsKey = openIds.slice(0, CAPS_MAX).join(',')
  useEffect(() => {
    void wantCapsNow(CAPS_SCREEN, capsKey === '' ? [] : capsKey.split(',')).then(() => redraw((n) => n + 1))
    return () => void wantCapsNow(CAPS_SCREEN, [])
  }, [capsKey])

  useEffect(() => {
    if (sub === 'samePost' && token.postId) void ensurePost(token.postId)
  }, [sub, token.postId])

  /* Every other heading's first pictures, behind the page. */
  useEffect(() => {
    const t = window.setTimeout(() => warmAll(token, watch.coins, held), 300)
    return () => window.clearTimeout(t)
  }, [token.id]) // eslint-disable-line react-hooks/exhaustive-deps -- once per coin

  const toggleSave = (id: string) => toggleWatch('coins', id)
  /* ★ A heading or pill opens once its coins' caps and pictures are in (at most SWITCH_MS), so it draws whole. */
  const ready = (a: Area, s: Sub): Promise<void> => {
    if (!isCoinList(s)) return Promise.resolve()
    const ids = lists.get(listKey(a, s)) ?? []
    return preloadAll([wantCapsNow(CAPS_SCREEN, ids.slice(0, CAPS_MAX)), ...ids.slice(0, FIRST_LOGOS).map((id) => preloadCoinLogo(coinService.getById(id)))], SWITCH_MS)
  }
  const openArea = (a: Area) => void ready(a, kept.sub[a]).then(() => set(() => ((kept.area = a), setFocus(-1), setMenu(false))))
  const openSub = (s: Sub) =>
    void ready(area, s).then(() => set(() => {
      const key = listKey(area, s)
      const ids = lists.get(key)
      if (ids) {
        const seen = shown.get(key) ?? new Set<string>()
        for (const id of ids) seen.add(id)
        shown.set(key, seen)
      }
      kept.sub[area] = s
      setFocus(-1)
    }))

  /* J/K move, Enter opens, S saves, [ folds. Never while typing or while a sheet is open. */
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || hasOpenLayer()) return
      const el = e.target as HTMLElement | null
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return
      if (e.key === '[') return void set(() => (kept.folded = !isFolded()))
      if (isFolded() || !isCoinList(kept.sub[kept.area])) return
      const rows = rowsRef.current
      if (e.key === 'j' || e.key === 'k') {
        e.preventDefault()
        setFocus((f) => Math.max(0, Math.min(rows.length - 1, f + (e.key === 'j' ? 1 : -1))))
      } else if (e.key === 'Enter' && focus >= 0 && rows[focus]) {
        nav.openToken(rows[focus].id)
      } else if ((e.key === 's' || e.key === 'S') && focus >= 0 && rows[focus]) {
        toggleWatch('coins', rows[focus].id)
      }
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [focus, nav, toggleWatch]) // eslint-disable-line react-hooks/exhaustive-deps -- `set` is stable in effect

  /* An outage greys the live dot: the lists are what was last read. */
  const down = live.failed !== null

  if (isFolded()) {
    const ids = isCoinList(sub) ? openIds : []
    return (
      <aside className="flex min-h-0 w-14 shrink-0 flex-col items-center gap-1 overflow-hidden rounded-panel border border-line bg-canvas py-3">
        <button
          type="button"
          aria-label="Open the lists"
          title="Open  ["
          onClick={() => set(() => (kept.folded = false))}
          className="grid size-6 place-items-center text-fg-3 transition-colors hover:text-fg"
        >
          <ChevronsRight className="size-4" strokeWidth={1.6} />
        </button>
        <ul className="scrollbar-none flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto pt-2">
          {ids.map((id) => coinService.getById(id)).filter((t): t is Token => t !== undefined).map((t) => (
            <li key={t.id}>
              <button
                type="button"
                title={`$${t.ticker}`}
                data-prefetch={prefetchKey('coin', t.id)}
                onClick={() => nav.openToken(t.id)}
                className={`grid place-items-center rounded-card p-1.5 transition-colors ${t.id === token.id ? 'bg-raised' : 'hover:bg-surface'}`}
              >
                <CoinImage token={t} size={32} />
              </button>
            </li>
          ))}
        </ul>
      </aside>
    )
  }

  const heading = (a: Area, label: ReactNode) => (
    <button
      type="button"
      onClick={() => openArea(a)}
      className={`inline-flex items-center gap-1.5 py-1.5 text-[15px] leading-5 font-medium transition-colors ${area === a ? 'text-fg' : 'text-fg-3 hover:text-fg-2'}`}
    >
      {label}
    </button>
  )
  const whenLabel = kept.when ? WHEN[kept.when] : 'Any time'
  const sortBtn = (v: SortBy, label: string) => (
    <button
      type="button"
      onClick={() =>
        set(() => {
          if (kept.sort === v) kept.dir = kept.dir === -1 ? 1 : -1
          else ((kept.sort = v), (kept.dir = -1))
        })
      }
      className={`inline-flex h-[26px] items-center gap-1 rounded-pill px-2.5 text-12 leading-4 transition-colors ${kept.sort === v ? 'bg-raised text-fg' : 'text-fg-3 hover:text-fg'}`}
    >
      {label}
      {kept.sort === v && <span className="text-[8px] text-fg-3">{kept.dir === -1 ? '▼' : '▲'}</span>}
    </button>
  )

  return (
    <aside className="relative flex min-h-0 w-[340px] shrink-0 flex-col overflow-hidden rounded-panel border border-line bg-canvas">
      <div className="flex h-[52px] shrink-0 items-center gap-4 px-4">
        {heading(
          'live',
          <>
            Live
            {down ? (
              <span className="size-2 shrink-0 rounded-full bg-fg-5" title={live.failed ?? undefined} aria-label="Not live" />
            ) : (
              <LiveDot />
            )}
          </>,
        )}
        {heading('posts', 'Posts')}
        {heading('related', 'Related')}
        <span className="flex-1" />
        <button
          type="button"
          aria-label="Watchlist and holding"
          title="Watchlist"
          onClick={() => openArea('saved')}
          className={`grid size-7 place-items-center transition-colors ${area === 'saved' ? 'text-accent' : 'text-fg-3 hover:text-fg'}`}
        >
          <Star className={`size-4 ${area === 'saved' ? 'fill-accent' : ''}`} strokeWidth={1.6} />
        </button>
        <button
          type="button"
          aria-label="Fold the lists"
          title="Fold  ["
          onClick={() => set(() => (kept.folded = true))}
          className="-ml-2 grid size-6 place-items-center text-fg-3 transition-colors hover:text-fg"
        >
          <ChevronsLeft className="size-4" strokeWidth={1.6} />
        </button>
      </div>
      <div className="scrollbar-none overflow-x-auto border-t border-line px-3 pt-2.5">
        <Pills items={SUBS[area].map((s) => ({ value: s.value, label: s.label, count: newIn(area, s.value) }))} value={sub} onChange={openSub} />
      </div>
      {area === 'live' && (
        <div className="relative flex items-center gap-1 px-3 pt-2.5 pb-1.5">
          {sortBtn('cap', 'Cap')}
          {sortBtn('age', 'Age')}
          {sortBtn('views', 'Views')}
          <span className="flex-1" />
          <button
            type="button"
            onClick={() => setMenu((m) => !m)}
            aria-expanded={menu}
            className="inline-flex items-center gap-1.5 rounded-pill bg-raised py-[7px] pr-3 pl-3.5 text-12 leading-4 text-fg transition-colors hover:bg-raised-hover"
          >
            {whenLabel}
            <ChevronDown className="size-3.5" strokeWidth={1.6} />
          </button>
          {menu && (
            <div className="absolute top-full right-3 z-30 w-[200px] animate-pop-in rounded-[14px] bg-surface p-1.5 shadow-[inset_0_0_0_1px_var(--color-line),0_12px_32px_rgba(0,0,0,0.6)]">
              {([null, 'pre', 'at', 'after'] as (When | null)[]).map((w) => (
                <button
                  key={w ?? 'any'}
                  type="button"
                  onClick={() => set(() => ((kept.when = w), setMenu(false)))}
                  className={`flex h-8 w-full items-center justify-between rounded-lg px-2.5 text-12 transition-colors hover:bg-raised hover:text-fg ${kept.when === w ? 'text-fg' : 'text-fg-2'}`}
                >
                  {w ? WHEN[w] : 'Any time'}
                  {kept.when === w && <span className="size-1.5 rounded-full bg-accent" />}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {area !== 'live' && <div className="h-1.5" />}
      {isCoinList(sub) && area !== 'posts' ? (
        <CoinList
          key={`${area}:${sub}`}
          token={token}
          area={area}
          sub={sub}
          ids={openIds}
          calls={calls}
          focus={focus}
          setFocus={setFocus}
          watched={watched}
          toggleSave={toggleSave}
          rowsOut={rowsRef}
        />
      ) : sub === 'sameNarrative' ? (
        <SameNarrative token={token} />
      ) : (
        <PostsList stream={sub as StreamKind} />
      )}
      {/* The caps in the open list that CoinGecko drew (data/live/store.ts `geckoDrew`), credited under it. */}
      {isCoinList(sub) && area !== 'posts' && geckoDrewAny(openIds.slice(0, CAPS_MAX)) && <GeckoCredit className="shrink-0 border-t border-line px-4 py-2" />}
    </aside>
  )
}

/** Posts: For You's own lists and cards, as home's desktop columns draw them (features/posts/PostsView.tsx). */
function PostsList({ stream }: { stream: StreamKind }) {
  const ref = useRef<HTMLDivElement>(null)
  return (
    <div className="flex min-h-0 flex-1 flex-col pt-1">
      <StreamList key={stream} stream={stream} source="all" scrollRef={ref} desktop />
    </div>
  )
}

