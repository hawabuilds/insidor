import { CornerDownLeft } from 'lucide-react'
import { Avatar, Change, CoinImage, NarrativeThumb } from '@/components/shared/Avatar'
import { CoinStatus } from '@/components/shared/CoinBadges'
import { cap, compact, shortAddress, usd } from '@/lib/format'
import { coinService } from '@/services/coinService'
import { narrativeService } from '@/services/narrativeService'
import { postService } from '@/services/postService'
import type { SearchResults } from '@/services/searchService'
import { prefetchKey } from '@/lib/prefetch'

/** `member`: an Insidor member, by the address of their profile (/@handle or /u/id). `person`: an X account. */
export type SearchItem = { kind: 'coin' | 'post' | 'narrative' | 'person' | 'member'; id: string }

export function flattenSearchResults(r: SearchResults): SearchItem[] {
  return [
    ...r.coins.map((t) => ({ kind: 'coin' as const, id: t.id })),
    ...r.posts.map((p) => ({ kind: 'post' as const, id: p.id })),
    ...r.narratives.map((n) => ({ kind: 'narrative' as const, id: n.id })),
    ...r.people.map((a) => ({ kind: 'person' as const, id: a.id })),
  ]
}

export function SearchResultsList({
  results,
  active,
  onSelect,
  onHover,
}: {
  results: SearchResults
  active?: number
  onSelect: (i: SearchItem) => void
  onHover?: (i: number) => void
}) {
  let idx = -1
  const row = (sel: boolean) =>
    `group flex w-full items-center gap-3 rounded-full px-3.5 py-2.5 text-left transition-colors duration-150 ${
      sel ? 'bg-raised' : 'hover:bg-raised'
    }`
  const enter = (i: number) => active === i && <CornerDownLeft className="size-3.5 shrink-0 text-fg-4" strokeWidth={1.6} />

  return (
    <div className="flex flex-col gap-3 pb-3">
      {results.coins.length > 0 && (
        <Group title={results.exactCa ? 'Contract address' : 'Coins'}>
          {results.coins.map((t) => {
            const i = ++idx
            return (
              <button
                key={t.id}
                type="button"
                className={row(active === i)}
                onMouseMove={() => onHover?.(i)}
                data-prefetch={prefetchKey('coin', t.id)} onClick={() => onSelect({ kind: 'coin', id: t.id })}
              >
                <CoinImage token={t} size={32} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-14 leading-4 font-normal text-fg lg:font-medium">${t.ticker}</span>
                    <CoinStatus kind={coinService.getStatus(t)} minimal />
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 text-12 leading-4 text-fg-3">
                    <span className="truncate">{t.name}</span>
                    <span className="text-fg-5" aria-hidden>
                      ·
                    </span>
                    <span className="shrink-0">{shortAddress(t.ca)}</span>
                  </div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1 whitespace-nowrap">
                  <span className="text-12 leading-4 font-normal text-fg lg:font-medium">
                    {cap(t.mcap)} <span className="font-normal text-fg-3">MC</span>
                  </span>
                  <Change value={t.change24h} />
                </div>
                {enter(i)}
              </button>
            )
          })}
        </Group>
      )}

      {results.posts.length > 0 && (
        <Group title="Posts">
          {results.posts.map((p) => {
            const i = ++idx
            const author = postService.getAccountById(p.accountId)
            return (
              <button
                key={p.id}
                type="button"
                className={row(active === i)}
                onMouseMove={() => onHover?.(i)}
                data-prefetch={prefetchKey('post', p.id)} onClick={() => onSelect({ kind: 'post', id: p.id })}
              >
                <Avatar account={author} size={32} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-14 leading-4 font-normal text-fg lg:font-medium">{p.text}</div>
                  <div className="mt-1 flex items-center gap-1.5 text-12 leading-4 text-fg-3">
                    <span className="truncate">@{author.handle}</span>
                    <span className="text-fg-5" aria-hidden>
                      ·
                    </span>
                    <span className="shrink-0 font-normal text-fg-2 lg:font-medium">{compact(p.views)} views</span>
                  </div>
                </div>
                {enter(i)}
              </button>
            )
          })}
        </Group>
      )}

      {results.narratives.length > 0 && (
        <Group title="Narratives">
          {results.narratives.map((n) => {
            const i = ++idx
            const sel = active === i
            const stats = narrativeService.getStats(n.id, 0)
            return (
              <button
                key={n.id}
                type="button"
                className={row(sel)}
                onMouseMove={() => onHover?.(i)}
                data-prefetch={prefetchKey('story', n.id)} onClick={() => onSelect({ kind: 'narrative', id: n.id })}
              >
                <NarrativeThumb media={stats.cover?.media} size={32} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-14 leading-4 font-normal text-fg lg:font-medium">{n.title}</div>
                  <div className="mt-1 text-12 leading-4 text-fg-3">
                    {compact(stats.views)} views · {n.postIds.length} posts
                  </div>
                </div>
                {enter(i)}
              </button>
            )
          })}
        </Group>
      )}

      {results.people.length > 0 && (
        <Group title="People">
          {results.people.map((a) => {
            const i = ++idx
            return (
              <button
                key={a.id}
                type="button"
                className={row(active === i)}
                onMouseMove={() => onHover?.(i)}
                onClick={() => onSelect({ kind: 'person', id: a.id })}
              >
                <Avatar account={a} size={32} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-14 leading-4 font-normal text-fg lg:font-medium">{a.name}</div>
                  <div className="mt-1 flex items-center gap-1.5 text-12 leading-4 text-fg-3">
                    <span className="truncate">@{a.handle}</span>
                    <span className="text-fg-5" aria-hidden>
                      ·
                    </span>
                    <span className="shrink-0">{compact(a.followers)} followers</span>
                  </div>
                </div>
                {enter(i)}
              </button>
            )
          })}
        </Group>
      )}
    </div>
  )
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="px-4 pt-2 pb-1.5 text-12 leading-4 text-fg-3">{title}</div>
      <div className="flex flex-col gap-0.5 px-1.5">{children}</div>
    </div>
  )
}
