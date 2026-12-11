/**
 * THE BROWSER TAB SAYS THE COIN AND ITS CAP NOW, while a coin page is open: "$TWO $1.75M · insidor",
 * so a trader with ten tabs open reads the cap without switching (the owner, 11 Dec 2026). The
 * wording is ours on purpose: the first version, "TWO $1.75M | Insidor", read exactly like pump.fun's
 * tab (the owner, the same day), so the ticker carries its $ as it does everywhere in the app, the
 * parts are joined by a dot, and the name is lower case as the owner writes it in a tab.
 *
 * Its own hook because both coin pages (desktop and phone) set it, and because it must give the tab
 * its old title back when the page closes, or the feed would keep a coin's name in its tab.
 *
 * ★ THE CAP IS THE PAGE'S OWN LIVE VALUE, NEVER A READ OF ITS OWN. It is handed the number the
 * header already shows (`useLiveMcap`: the live trade line and the page's reads), so the title moves
 * with the header and adds no request. That number is already a dash once it is older than
 * `CAP_STALE_MS` (data/live/store.ts, 8 min); a null cap leaves the cap out ("$TWO · insidor") rather
 * than keeping an old figure in the tab as if it were now.
 *
 * What breaks if changed carelessly: restoring on every change instead of on close. The effect for
 * the text runs each time the cap moves; only the mount/unmount effect may touch the saved title,
 * or the "old" title saved would be the coin's own and the feed would inherit it.
 */
import { useEffect } from 'react'
import { usd } from '@/lib/format'

const SITE = 'insidor'

export function coinTitle(ticker: string, mcap: number | null): string {
  const cap = mcap !== null && Number.isFinite(mcap) && mcap > 0 ? ` ${usd(mcap, 2)}` : ''
  return `$${ticker}${cap} · ${SITE}`
}

export function useCoinTitle(ticker: string, mcap: number | null): void {
  useEffect(() => {
    const before = document.title
    return () => {
      document.title = before
    }
  }, [])

  useEffect(() => {
    document.title = coinTitle(ticker, mcap)
  }, [ticker, mcap])
}
