/*
 * RUNNING NOW: the coins moving right now, as a list at the top of Search (the owner,
 * 2026-12-09: the new app has no Tape; this is its replacement). The same list the phone app's Tape
 * draws, read from the read service's running coins (data/live/store.ts `loadRunning`), in its order.
 *
 * On Search because that is where a trader goes to find coins, and it gives the empty search screen
 * something true to show. Each row is a coin's picture, ticker and name, market cap and day's move, drawn as the Board's rows; a tap opens it.
 *
 * What breaks if changed carelessly: a coin with no market reading shows a dash, never $0 or 0%.
 */
import { useStore } from '@/app/providers/StoreProvider'
import { useNav } from '@/app/router'
import { Change, CoinImage } from '@/components/shared/Avatar'
import { live } from '@/data/live'
import { usd } from '@/lib/format'
import { coinService } from '@/services/coinService'
import { prefetchKey } from '@/lib/prefetch'

export function RunningNow() {
  useStore()
  const nav = useNav()
  const coins = live.running.map((id) => coinService.getById(id)).filter((t): t is NonNullable<typeof t> => Boolean(t)).slice(0, 12)
  if (coins.length === 0) return null
  /* Drawn as the Board's rows (BoardView.tsx): the coin's picture, $TICKER over its name, market cap
     over the day's move on the right. A list, not cards, so it reads as the same app. */
  return (
    <section className="pb-2">
      <div className="flex items-center gap-2 px-4 pt-1 pb-1.5 lg:px-3">
        <span className="size-1.5 rounded-full bg-up" aria-hidden />
        <h2 className="text-12 leading-4 text-fg-3">Running now</h2>
      </div>
      <ul className="flex flex-col gap-1 px-2">
        {coins.map((t) => (
          <li key={t.id}>
            <button
              type="button"
              data-prefetch={prefetchKey('coin', t.id)} onClick={() => nav.openToken(t.id)}
              className="flex w-full items-center justify-between gap-3 rounded-card px-2 py-2.5 text-left transition-colors duration-100 hover:bg-surface active:bg-surface"
            >
              <span className="flex min-w-0 items-center gap-3">
                <CoinImage token={t} size={36} />
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="truncate text-14 leading-4 text-fg lg:font-medium">${t.ticker}</span>
                  <span className="truncate text-12 leading-4 text-fg-3">{t.name}</span>
                </span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1">
                <span className="text-14 leading-4 text-fg tabular-nums">{t.mcap === null ? '—' : usd(t.mcap)}</span>
                <Change value={t.change24h} className="text-12 leading-4" />
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
