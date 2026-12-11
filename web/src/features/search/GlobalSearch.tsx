import { useEffect, useRef, useState } from 'react'
import { Clock3, Search, X } from 'lucide-react'
import { useNav } from '@/app/router'
import { AssetIcon } from '@/components/ui/Icon'
import { usePresence } from '@/components/ui/Overlay'
import { Pills } from '@/components/ui/Pills'
import { postService } from '@/services/postService'
import { searchService, type SearchScope } from '@/services/searchService'
import { Face, nameOf, profilePath } from '@/features/profile/PeopleParts'
import { countWords } from '@/features/profile/profileMetrics'
import { searchMembers } from '@/session/people'
import { RunningNow } from './RunningNow'
import { flattenSearchResults, SearchResultsList, type SearchItem } from './SearchResults'

const SCOPES: { value: SearchScope; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'coins', label: 'Coins' },
  { value: 'posts', label: 'Posts' },
  { value: 'narratives', label: 'Narratives' },
  { value: 'people', label: 'People' },
]

export function useSearchSelect(after: () => void, query?: () => string) {
  const nav = useNav()
  return (item: SearchItem) => {
    /* What was typed is remembered once a result is opened (searchService recent searches). */
    if (query) searchService.addRecent(query())
    after()
    if (item.kind === 'coin') nav.openToken(item.id)
    else if (item.kind === 'post') nav.openPost(item.id)
    else if (item.kind === 'narrative') nav.openNarrative(item.id)
    else if (item.kind === 'member' && item.id === OWN_PROFILE) nav.go('profile')
    else if (item.kind === 'member') {
      /* The router reads a profile's address (router.tsx `person`): the profile opens inside the app. */
      window.history.pushState(null, '', item.id)
      window.dispatchEvent(new PopStateEvent('popstate'))
    } else {
      const topPost = postService.getTopPostByAccount(item.id)
      if (topPost) nav.openPost(topPost.id)
    }
  }
}

/** A member row that is the one searching: it opens their own profile page, not the visitor's view of it. */
const OWN_PROFILE = 'me'

export function SearchBody({
  q,
  setQ,
  scope,
  setScope,
  active,
  setActive,
  onSelect,
}: {
  q: string
  setQ: (v: string) => void
  scope: SearchScope
  setScope: (s: SearchScope) => void
  active: number
  setActive: (n: number) => void
  onSelect: (i: SearchItem) => void
}) {
  const [recents, setRecents] = useState<string[]>(() => searchService.getRecents())
  const hasQuery = q.trim().length > 0
  const results = searchService.browse(q, scope)
  const items = flattenSearchResults(results)
  const members = useMembers(q, scope === 'all' || scope === 'people')

  const removeRecent = (term: string) => setRecents(searchService.removeRecent(term))
  const clearRecents = () => setRecents(searchService.clearRecents())

  return (
    <div>
      <div className="scrollbar-none overflow-x-auto px-4 pt-4 pb-3">
        <Pills items={SCOPES} value={scope} onChange={setScope} full="auto" />
      </div>

      {!hasQuery && scope === 'all' ? (
        recents.length > 0 ? (
          <div className="pt-1 pb-3">
            <div className="flex items-center justify-between px-4 pt-2 pb-2">
              <span className="text-12 leading-4 text-fg-3">Recent</span>
              <button
                type="button"
                onClick={clearRecents}
                className="text-12 leading-4 text-fg-4 transition-colors hover:text-fg-2"
              >
                Clear
              </button>
            </div>
            <div className="flex flex-col gap-0.5 px-1.5">
              {recents.map((r) => (
                <div
                  key={r}
                  className="group flex items-center gap-2 rounded-full px-3 py-2 transition-colors duration-150 hover:bg-raised"
                >
                  <button
                    type="button"
                    onClick={() => setQ(r)}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    <span
                      aria-hidden
                      className="flex size-8 shrink-0 items-center justify-center rounded-full bg-canvas text-fg-3 transition-colors group-hover:bg-surface group-hover:text-fg-2"
                    >
                      <Clock3 className="size-3.5" strokeWidth={1.6} />
                    </span>
                    <span className="min-w-0 flex-1 truncate text-14 leading-4 text-fg">{r}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${r} from recent searches`}
                    onClick={() => removeRecent(r)}
                    className="flex size-7 shrink-0 items-center justify-center rounded-full text-fg-4 opacity-0 transition-[opacity,background-color,color] duration-150 group-hover:opacity-100 hover:bg-raised-hover hover:text-fg focus-visible:opacity-100"
                  >
                    <X className="size-3.5" strokeWidth={1.6} />
                  </button>
                </div>
              ))}
            </div>
            <RunningNow />
          </div>
        ) : (
          <div>
          <RunningNow />
          <div className="px-6 py-11 text-center">
            <p className="text-14 leading-4 font-normal text-fg lg:font-medium">No recent searches</p>
            <p className="mt-2 text-12 leading-[1.4] text-fg-3">Search a ticker, handle, narrative, or contract address.</p>
          </div>
          </div>
        )
      ) : items.length === 0 && members.length === 0 ? (
        <div className="px-6 py-12 text-center">
          <div className="mx-auto mb-3.5 flex size-10 items-center justify-center rounded-full bg-canvas text-fg-3">
            <Search className="size-4" strokeWidth={1.6} />
          </div>
          <p className="text-14 leading-4 font-normal text-fg lg:font-medium">No results for “{q}”</p>
          <p className="mt-2 text-12 leading-[1.4] text-fg-3">Try a ticker, handle, narrative, or full contract address.</p>
        </div>
      ) : (
        <div className="pt-1">
          {members.length > 0 && (
            <div className="pb-3">
              <div className="px-4 pt-2 pb-1.5 text-12 leading-4 text-fg-3">People</div>
              <div className="flex flex-col px-1.5">
                {members.map((m) => (
                  <button
                    key={m.userId}
                    type="button"
                    onClick={() => onSelect({ kind: 'member', id: m.isMe ? OWN_PROFILE : profilePath(m) })}
                    className="group flex w-full items-center gap-3 rounded-full px-3.5 py-2.5 text-left transition-colors duration-150 hover:bg-raised"
                  >
                    <Face person={m} size={32} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-14 leading-4 font-normal text-fg lg:font-medium">{nameOf(m)}</div>
                      <div className="mt-1 flex items-center gap-1.5 text-12 leading-4 text-fg-3">
                        {m.handle !== null && <span className="truncate">@{m.handle}</span>}
                        {m.handle !== null && (
                          <span className="text-fg-5" aria-hidden>
                            ·
                          </span>
                        )}
                        <span className="shrink-0">
                          {countWords(m.followers)} {m.followers === 1 ? 'follower' : 'followers'}
                        </span>
                        {m.isMe && <span className="shrink-0 rounded-pill bg-raised px-1.5 text-fg-3">You</span>}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
          <SearchResultsList results={results} active={active} onHover={setActive} onSelect={onSelect} />
        </div>
      )}
    </div>
  )
}

/**
 * Insidor members matching what is typed (the owner, 2026-12-10: "people in search should be our
 * users"), asked of the member service a moment after typing stops. A failed ask shows no members
 * rather than an error: the rest of search still answers, and an empty group says nothing false.
 */
function useMembers(q: string, on: boolean) {
  const [found, setFound] = useState<{ q: string; people: Awaited<ReturnType<typeof searchMembers>> }>({ q: '', people: [] })
  const term = q.trim()
  useEffect(() => {
    if (!on || term.replace(/^@+/, '').length < 2) return
    let live = true
    const t = window.setTimeout(() => {
      searchMembers(term)
        .then((people) => live && setFound({ q: term, people }))
        .catch(() => live && setFound({ q: term, people: [] }))
    }, 200)
    return () => {
      live = false
      window.clearTimeout(t)
    }
  }, [term, on])
  return on && found.q === term ? found.people : []
}

export function GlobalSearch({ compact }: { compact?: boolean }) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [scope, setScope] = useState<SearchScope>('all')
  const [active, setActive] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const { mounted, leaving } = usePresence(open, 130)
  const items = flattenSearchResults(searchService.browse(q, scope))
  const close = () => (setOpen(false), setQ(''), input.current?.blur())
  const select = useSearchSelect(close, () => q)

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const typing = ['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement).tagName)
      if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing)) {
        e.preventDefault()
        setOpen(true)
        window.setTimeout(() => input.current?.focus())
      }
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [])
  useEffect(() => {
    if (!open) return
    const on = (e: PointerEvent) => !wrap.current?.contains(e.target as Node) && setOpen(false)
    window.addEventListener('pointerdown', on)
    return () => window.removeEventListener('pointerdown', on)
  }, [open])
  useEffect(() => setActive(0), [q, scope])

  const field = (
    <label className={`flex h-10 items-center gap-3 rounded-pill px-4 py-2 ${compact ? 'bg-canvas' : 'bg-surface'}`}>
      <AssetIcon name="search" size={16} />
      <input
        ref={input}
        value={q}
        onFocus={() => setOpen(true)}
        onChange={(e) => (setQ(e.target.value), setOpen(true))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') (e.preventDefault(), setActive(Math.min(items.length - 1, active + 1)))
          else if (e.key === 'ArrowUp') (e.preventDefault(), setActive(Math.max(0, active - 1)))
          else if (e.key === 'Enter' && items[active]) select(items[active])
          else if (e.key === 'Escape') (e.stopPropagation(), close())
        }}
        placeholder="Search for a person, narrative, post or coin"
        className="min-w-0 flex-1 bg-transparent text-14 leading-[1.2] font-normal text-fg outline-none placeholder:text-fg-4 focus:outline-none focus-visible:outline-none"
        aria-label="Search"
      />
      {q && (
        <button aria-label="Clear" onClick={() => setQ('')} className="flex size-5 shrink-0 items-center justify-center rounded-pill text-fg-5 transition-colors hover:bg-raised hover:text-fg">
          <X className="size-3.5" strokeWidth={1.5} />
        </button>
      )}
    </label>
  )

  return (
    <div ref={wrap} className={`relative ${compact ? '' : 'w-full max-w-[454px] min-w-0'}`}>
      {compact ? (
        <button
          aria-label="Search"
          data-open={open || undefined}
          onClick={() => (setOpen(true), window.setTimeout(() => input.current?.focus()))}
          className={`flex size-10 items-center justify-center rounded-pill transition-colors ${open ? 'bg-raised-hover' : 'bg-surface hover:bg-raised'}`}
        >
          <AssetIcon name="search" size={16} />
        </button>
      ) : (
        field
      )}
      {mounted && (
        <div
          className={`absolute top-full z-50 mt-2.5 overflow-hidden rounded-[24px] bg-surface shadow-[0_20px_48px_-12px_rgba(0,0,0,0.78),0_6px_18px_-4px_rgba(0,0,0,0.5),0_0_32px_0_rgba(255,255,255,0.02)] ${
            compact ? 'right-0 w-[420px]' : 'right-0 left-0'
          } ${leaving ? '-translate-y-1 scale-[0.985] opacity-0 transition-all duration-120' : 'animate-pop-in'}`}
        >
          {compact && <div className="px-4 pt-4">{field}</div>}
          <div className="scrollbar-thin max-h-[460px] overflow-y-auto">
            <SearchBody q={q} setQ={setQ} scope={scope} setScope={setScope} active={active} setActive={setActive} onSelect={select} />
          </div>
        </div>
      )}
    </div>
  )
}
