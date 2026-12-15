/*
 * ACTIVITY: the member's real alerts (session/alerts.ts), in the bell's panel and on its own page.
 *
 * ★ FOUR STATES THAT READ DIFFERENTLY: still reading, could not read (with a retry), read and
 * empty, and a list. "No notifications yet" is only ever said after the alert service answered
 * with none; a failed read never looks like a quiet inbox. A list that could not be refreshed
 * stays, with a line saying it is from earlier.
 *
 * ★ NO PER-ROW READ/UNREAD. The service keeps one line between read and unread, so the dot shows
 * which rows are new and "Mark all read" moves the line. The design's per-row toggle is gone: it
 * could only have changed this page's memory.
 *
 * ★ A ROW OPENS WHAT ITS OWN LINK NAMES (a post, a coin, a narrative, a person), read first if
 * this page has not loaded it; if that read fails the member is told, not shown an empty sheet.
 * A row about a person or a post shows that face beside it.
 *
 * What breaks if changed carelessly: opening a coin that is not loaded crashes the coin page,
 * which is why every open goes through `ensure…` first.
 */
import { useEffect, useState } from 'react'
import {
  CheckmarkBadge02Icon,
  CoinsSwapIcon,
  EyeIcon,
  Fire02Icon,
  Notification03Icon,
  Rocket01Icon,
  Target02Icon,
  TickDouble02Icon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon, type IconSvgElement } from '@hugeicons/react'
import { toast } from 'sonner'
import { useStore } from '@/app/providers/StoreProvider'
import { useNav } from '@/app/router'
import { GeckoCredit } from '@/components/shared/GeckoCredit'
import { Button } from '@/components/ui/Button'
import { Pills } from '@/components/ui/Pills'
import { EmptyState } from '@/components/ui/Primitives'
import { ensureCoin, ensureNarrative, ensurePost, geckoDrewAny, postById, tokenById, wantCaps } from '@/data/live'
import { pic } from '@/data/live/read'
import { ago } from '@/lib/format'
import { alerts, useInbox, type Alert } from '@/session/alerts'
import { COULD_NOT_ASK } from '@/session/social'
import type { NotificationKind } from '@/types/domain'
import { liveCapText } from './liveCap'
import { markAllNoticesRead, noticeKind } from './notices'

const icons: Record<NotificationKind, IconSvgElement> = {
  match: CheckmarkBadge02Icon,
  discovery: Fire02Icon,
  tracked: EyeIcon,
  trade: CoinsSwapIcon,
  autobuy: Target02Icon,
  alert: Rocket01Icon,
}

/** The row's face: our stored copy of the picture, then the picture's own link, then the kind's icon. */
function Face({ alert, size }: { alert: Alert; size: number }) {
  const sources = [alert.pictureFile ? pic('author-pics', alert.pictureFile) : null, alert.picture].filter((s): s is string => s !== null)
  const [tries, setTries] = useState(0)
  const src = sources[tries]
  if (src) {
    return <img src={src} alt="" width={size} height={size} draggable={false} onError={() => setTries((t) => t + 1)} className="size-full rounded-full object-cover" />
  }
  return <HugeiconsIcon icon={icons[noticeKind(alert.kind)]} size={16} strokeWidth={1.65} />
}

const bell = <HugeiconsIcon icon={Notification03Icon} size={20} strokeWidth={1.6} />

export function ActivityList({
  filter = 'all',
  variant = 'page',
  onNavigate,
}: {
  filter?: 'all' | 'unread'
  variant?: 'popover' | 'page'
  onNavigate?: () => void
}) {
  const inbox = useInbox()
  const { setAuthPrompt } = useStore()
  const nav = useNav()
  const list = inbox.alerts.filter((n) => filter === 'all' || n.unread)
  const isPopover = variant === 'popover'
  const now = Date.now()
  /* The listed rows' coins, their caps read live while the list is open (liveCap.ts, store.ts `wantCaps`). */
  const rowCoins = [...new Set(list.map((n) => n.coin).filter((c): c is string => c !== null))].slice(0, 60).join(',')
  useEffect(() => {
    const screen = `alerts:${variant}`
    wantCaps(screen, rowCoins === '' ? [] : rowCoins.split(','))
    return () => wantCaps(screen, [])
  }, [rowCoins, variant])
  const capNow = (n: Alert): number | null => (n.coin === null ? null : (tokenById.get(n.coin)?.mcap ?? null))

  if (inbox.state === 'off') {
    return (
      <EmptyState
        icon={bell}
        title="Log in to see your notifications"
        action={
          <Button variant="inverse" size="md" onClick={() => setAuthPrompt('signin')}>
            Log in
          </Button>
        }
      />
    )
  }
  if (inbox.state === 'loading') return <EmptyState icon={bell} title="Reading your notifications" />
  if (inbox.state === 'failed') {
    return (
      <EmptyState
        icon={bell}
        title="Your notifications couldn’t be read"
        body={COULD_NOT_ASK}
        action={
          <Button variant="secondary" size="md" onClick={() => alerts.reload()}>
            Try again
          </Button>
        }
      />
    )
  }

  const stale = inbox.refreshFailed && (
    <div className={`flex items-center justify-between gap-3 border-b border-line text-12 leading-4 text-fg-3 ${isPopover ? 'px-4 py-2.5' : 'px-4 py-3 sm:px-5'}`}>
      <span>Couldn’t refresh just now. This is from earlier.</span>
      <button type="button" onClick={() => alerts.reload()} className="shrink-0 rounded-pill px-2 py-1 text-fg-2 transition-colors hover:bg-raised hover:text-fg">
        Try again
      </button>
    </div>
  )

  if (!list.length) {
    return (
      <>
        {stale}
        <EmptyState icon={bell} title={filter === 'unread' ? 'You’re all caught up' : 'No notifications yet'} />
      </>
    )
  }

  const open = (n: Alert) => {
    const t = n.target
    if (t === null) return
    onNavigate?.()
    const couldNot = () => toast.error('That couldn’t be opened just now', { id: `notice-${n.id}`, description: COULD_NOT_ASK, duration: 3200 })
    if (t.kind === 'post') {
      if (postById.has(t.id)) return nav.openPost(t.id)
      void ensurePost(t.id).then(() => (postById.has(t.id) ? nav.openPost(t.id) : couldNot()), couldNot)
    } else if (t.kind === 'coin') {
      if (tokenById.has(t.id)) return nav.openToken(t.id)
      void ensureCoin(t.id).then(() => (tokenById.has(t.id) ? nav.openToken(t.id) : couldNot()), couldNot)
    } else if (t.kind === 'narrative') {
      void ensureNarrative(t.id)
      nav.openNarrative(t.id)
    } else {
      window.location.assign(`/@${encodeURIComponent(t.handle)}`)
    }
  }

  return (
    <>
    {stale}
    <ul className={isPopover ? 'flex flex-col gap-0.5 p-1.5' : ''}>
      {list.map((n) => {
        return (
          <li
            key={n.id}
            onClick={() => open(n)}
            className={`group flex items-start gap-3 transition-colors duration-150 ${n.target === null ? '' : 'cursor-pointer'} ${
              isPopover
                ? 'rounded-card px-2.5 py-2.5 hover:bg-raised active:bg-raised'
                : 'border-b border-line px-4 py-3.5 last:border-b-0 hover:bg-surface-hover active:bg-surface sm:px-5'
            }`}
          >
            <span
              aria-hidden
              className={`mt-0.5 flex shrink-0 items-center justify-center overflow-hidden rounded-full transition-colors ${
                isPopover ? 'size-8' : 'size-9'
              } ${
                n.unread
                  ? isPopover
                    ? 'bg-raised text-fg group-hover:bg-raised-hover'
                    : 'bg-raised text-fg'
                  : isPopover
                    ? 'bg-canvas text-fg-3 group-hover:bg-surface'
                    : 'bg-surface text-fg-3'
              }`}
            >
              <Face alert={n} size={isPopover ? 32 : 36} />
            </span>

            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`truncate ${
                    isPopover
                      ? `text-12 leading-4 ${n.unread ? 'font-normal text-fg lg:font-medium' : 'text-fg-2'}`
                      : `ios-subhead lg:text-12 lg:leading-4 lg:tracking-normal ${n.unread ? 'font-normal text-fg lg:font-medium' : 'text-fg-2'}`
                  }`}
                >
                  {liveCapText(n.title, capNow(n))}
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  <span className={isPopover ? 'text-12 leading-4 whitespace-nowrap text-fg-3' : 'ios-caption-1 whitespace-nowrap text-fg-3 lg:text-12 lg:leading-4'}>
                    {ago(Math.max(0, (now - n.at) / 60_000))}
                  </span>
                  {n.unread && <span role="img" aria-label="Unread" className="size-1.5 shrink-0 rounded-full bg-accent" />}
                </div>
              </div>
              <p className={isPopover ? 'clamp-2 mt-1 text-12 leading-[1.35] text-fg-3' : 'ios-footnote clamp-2 mt-0.5 text-fg-3 lg:mt-1 lg:text-12 lg:leading-[1.35] lg:tracking-normal'}>
                {liveCapText(n.body, capNow(n))}
              </p>
            </div>
          </li>
        )
      })}
    </ul>
    {/* The rows' caps now that CoinGecko drew (data/live/store.ts `geckoDrew`), credited under the list. */}
    {geckoDrewAny(list.flatMap((n) => (n.coin === null ? [] : [n.coin]))) && <GeckoCredit className={isPopover ? 'px-3 pb-2' : 'px-4 py-3'} />}
    {!isPopover && filter === 'all' && inbox.more !== 'none' && (
      <div className="flex flex-col items-center gap-2 px-4 py-4">
        {inbox.more === 'failed' && <span className="text-12 leading-4 text-fg-3">Older notifications couldn’t be read. {COULD_NOT_ASK}</span>}
        <Button variant="secondary" size="sm" onClick={() => void alerts.older()}>
          {inbox.more === 'loading' ? 'Reading' : inbox.more === 'failed' ? 'Try again' : 'Show older'}
        </Button>
      </div>
    )}
    </>
  )
}

export function ActivityView() {
  const inbox = useInbox()
  const [filter, setFilter] = useState<'all' | 'unread'>('all')
  /* Every unread notification as the service counts them; null (not yet said) shows no count. */
  const unread = inbox.unread ?? 0

  /* Opening the page reads the list again, as opening Notifications does on the phone. */
  useEffect(() => alerts.reload(), [])

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-canvas md:mx-auto md:w-full md:max-w-[680px] lg:rounded-panel lg:border lg:border-line">
      <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-3.5 sm:px-5">
        <div className="flex flex-1 items-center justify-between gap-3 md:flex-none md:justify-start md:gap-4">
          <h2 className="ios-title-1 cap-trim font-semibold text-fg md:text-18 md:leading-5 md:tracking-normal lg:font-medium">Activity</h2>
          <Pills
            contained
            items={[
              { value: 'all', label: 'All' },
              { value: 'unread', label: 'Unread', count: unread || undefined },
            ]}
            value={filter}
            onChange={setFilter}
          />
        </div>
        {unread > 0 && (
          <button
            type="button"
            onClick={markAllNoticesRead}
            className="hidden items-center gap-2 rounded-pill bg-raised px-4 py-2 text-12 leading-4 font-normal text-fg-2 transition-[background-color,color,transform] duration-150 hover:bg-raised-hover hover:text-fg active:scale-[0.96] md:inline-flex lg:font-medium"
          >
            <HugeiconsIcon icon={TickDouble02Icon} size={14} strokeWidth={1.7} />
            <span>Mark all read</span>
          </button>
        )}
      </header>
      <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
        <ActivityList filter={filter} variant="page" />
      </div>
    </div>
  )
}
