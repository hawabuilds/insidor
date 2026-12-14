import { useEffect, useState, type ReactNode } from 'react'
import { AlertTriangle, ChartCandlestick, ChartSpline, Check, ChevronRight, Copy, Globe, Star } from 'lucide-react'
import { toast } from 'sonner'
import { useLiveMcap, useLiveViews, useStore } from '@/app/providers/StoreProvider'
import { useNav } from '@/app/router'
import { Avatar, Change, CoinImage } from '@/components/shared/Avatar'
import { CatchTag, CoinStatus } from '@/components/shared/CoinBadges'
import { CoinChart } from '@/components/shared/CoinChart'
import { GeckoCredit } from '@/components/shared/GeckoCredit'
import { PostViewsBadge } from '@/components/shared/PostViews'
import { IconButton } from '@/components/ui/Button'
import { AssetIcon } from '@/components/ui/Icon'
import { Pills } from '@/components/ui/Pills'
import { LiveNum, Stat, Tooltip } from '@/components/ui/Primitives'
import { Squircle } from '@/components/ui/Squircle'
import { accountById, CHART_VIEWS, ensureCoin, GECKO_CREDIT, GECKO_CREDIT_URL, getCoinDetail, mintedAtOf, viewLabel, type ChartView, type GeckoCheck, type GeckoCreator, type GeckoReply, type GeckoWhy } from '@/data/live'
import { followCoin } from '@/data/live/live-trades'
import { PostHeader, PostMedia } from '@/features/posts/PostCard'
import { PostText } from '@/features/posts/PostText'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { cap, ago, compact, price, shortAddress, sol, usd } from '@/lib/format'
import { coinService } from '@/services/coinService'
import { narrativeService } from '@/services/narrativeService'
import { postService } from '@/services/postService'
import type { Post, Token } from '@/types/domain'
import { prefetchKey } from '@/lib/prefetch'
import { honeypotRow } from '@insidor/contracts/coin-safety.ts'

export function TokenIdentity({ token, size = 40, hideWatch }: { token: Token; size?: number; hideWatch?: boolean }) {
  const { isWatched, toggleWatch } = useStore()
  const [copied, setCopied] = useState(false)
  const watched = isWatched('coins', token.id)

  const copyCa = () => {
    navigator.clipboard?.writeText(token.ca).catch(() => {})
    setCopied(true)
    toast.info('Contract address copied', { id: 'copy-ca', description: shortAddress(token.ca), duration: 2000 })
    window.setTimeout(() => setCopied(false), 1500)
  }

  return (
    <div className="flex min-w-0 items-center gap-3">
      <CoinImage token={token} size={size} transitionName={`token-icon-${token.id}`} />
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="ios-title-2 truncate font-normal text-fg lg:text-18 lg:leading-6 lg:font-medium lg:tracking-normal">{token.name}</h1>
          <CoinStatus kind={coinService.getStatus(token)} />
        </div>
        <div className="ios-footnote mt-0.5 flex items-center gap-3 text-fg-4 lg:mt-1 lg:text-12 lg:leading-4 lg:text-fg-5 lg:tracking-normal">
          <span className="text-fg-3">${token.ticker}</span>
          <button className="inline-flex items-center gap-1 transition-colors hover:text-fg" onClick={copyCa}>
            {shortAddress(token.ca)}
            {copied ? <Check className="size-3 text-up" strokeWidth={2} /> : <Copy className="size-3" strokeWidth={1.5} />}
          </button>
          <CreatedAge token={token} />
          <CoinLinks token={token} />
        </div>
      </div>
      {!hideWatch && (
        <IconButton label={watched ? 'Remove from Watchlist' : 'Save to Watchlist'} className="ml-auto" onClick={() => toggleWatch('coins', token.id)}>
          <Star className={`size-4 ${watched ? 'fill-accent text-accent' : ''}`} strokeWidth={1.5} />
        </IconButton>
      )}
    </div>
  )
}

/*
 * ★ THE COIN'S OWN LINKS, AFTER ITS AGE (the owner, 2026-12-11, coin page option A): its X, Telegram,
 * website and TikTok as small grey marks, the ones the read already sends (services/read coin-about.ts,
 * one per kind). A coin with none shows nothing: no greyed-out mark for a link that does not exist.
 * Each opens in a new tab; the label names where it goes, for a screen reader and on hover.
 */
const LINK_MARK: Record<string, string> = { x: '/assets/94563.svg', telegram: '/assets/landing/icon-telegram-plane.svg', tiktok: '/assets/fcb03.svg' }
function CoinLinks({ token }: { token: Token }) {
  useStore()
  const links = getCoinDetail(token.id)?.links ?? []
  if (links.length === 0) return null
  return (
    <span className="flex items-center gap-2.5">
      {links.map((l) => (
        <a
          key={l.kind}
          href={l.url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={l.label}
          className="inline-flex size-4 items-center justify-center opacity-60 transition-opacity hover:opacity-100"
        >
          <Tooltip below card content={<LinkWhere kind={l.kind} label={l.label} />}>
            {LINK_MARK[l.kind] ? (
              <img src={LINK_MARK[l.kind]} alt="" className={`brightness-0 invert ${l.kind === 'x' ? 'size-3' : 'size-3.5'}`} draggable={false} />
            ) : (
              <Globe className="size-3.5 text-fg" strokeWidth={1.75} />
            )}
          </Tooltip>
        </a>
      ))}
    </span>
  )
}

/*
 * ★ HOVER POP-UPS IN THE HEADER (the owner, 2026-12-12, from coin page option A; desktop only, as Tooltip opens for
 * a mouse alone). The age names the minute the coin was made; a link mark says where it goes: an account with its
 * picture (every @handle shown gets its picture), else the link's own label. An age we do not hold gets no pop-up,
 * never a guessed date.
 */
const CREATED = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
function CreatedAge({ token }: { token: Token }) {
  const at = mintedAtOf(token.id)
  if (at === undefined || !Number.isFinite(at)) return <span>{ago(token.ageMin)}</span>
  /* The hovered age sits on a soft pill, as in the mockup; the negative margin keeps the row where it was. */
  const shown = <span className="-mx-1.5 -my-0.5 rounded-md px-1.5 py-0.5 transition-colors hover:bg-raised hover:text-fg">{ago(token.ageMin)}</span>
  return (
    <Tooltip
      below
      card
      content={
        <span className="flex flex-col gap-0.5 px-3 py-2.5 leading-4">
          <span className="text-fg-3">Coin created</span>
          <span className="text-fg tabular-nums">{CREATED.format(at)}</span>
        </span>
      }
    >
      {shown}
    </Tooltip>
  )
}

/* One line per mark, its own pop-up: the site's mark, then the account's picture and @handle, or the link's label. */
function LinkWhere({ kind, label }: { kind: string; label: string }) {
  const mark = LINK_MARK[kind] ? (
    <img src={LINK_MARK[kind]} alt="" className={`shrink-0 brightness-0 invert opacity-50 ${kind === 'x' ? 'size-3' : 'size-3.5'}`} draggable={false} />
  ) : (
    <Globe className="size-3.5 shrink-0 text-fg-3" strokeWidth={1.75} />
  )
  let face = null
  if ((kind === 'x' || kind === 'tiktok') && label.startsWith('@')) {
    const id = `${kind}:${label.slice(1).toLowerCase()}`
    /* An account we have not read yet gets Avatar's initials, as everywhere else; never a made-up picture. */
    face = <Avatar account={accountById.get(id) ?? { id, name: label.slice(1), handle: label.slice(1), platform: kind, followers: null, hue: 270 }} size={18} />
  }
  return (
    <span className="flex items-center gap-2 px-3 py-2 leading-4">
      {mark}
      {face}
      <span className="text-fg">{label}</span>
    </span>
  )
}

export function PriceHeadline({ token }: { token: Token }) {
  const mcap = useLiveMcap(token)
  return (
    <div className="tabular-nums">
      <div className="ios-footnote text-fg-3">Market cap</div>
      <div className="mt-0.5 flex items-baseline gap-2.5">
        <LiveNum className="ios-large-title font-normal text-fg lg:font-semibold">{cap(mcap, 2)}</LiveNum>
        <Change value={token.change24h} className="ios-subhead font-normal lg:font-medium" />
        <span className="ios-footnote text-fg-4">24h</span>
      </div>
      <div className="ios-footnote mt-1 text-fg-3">{price(token.price)}</div>
    </div>
  )
}

export function ChartPanel({ token, height }: { token: Token; height: number }) {
  const source = token.postId ? postService.getById(token.postId) : undefined
  const isTabletOrUp = useMediaQuery('(min-width: 768px)')
  /* All first, the coin's whole life (series.ts CHART_VIEWS); `step` sizes All up while its read comes back full. */
  const [view, setViewState] = useState<ChartView>('all')
  const [step, setStep] = useState(0)
  const setView = (v: ChartView) => {
    setViewState(v)
    setStep(0)
  }
  /* Every trade of this coin as it lands, while its chart is on screen (live-trades.ts): the last candle,
     the trades list and the cap move with each fill between the reads. */
  useEffect(() => followCoin(token.id), [token.id])
  const [chartMode, setChartMode] = useState<'candle' | 'line'>('candle')
  const [metric, setMetric] = useState<'mcap' | 'price'>('mcap')
  const effectiveMode: 'candle' | 'line' = isTabletOrUp ? chartMode : 'candle'
  /* The chart is drawn in market cap; the price view scales it by the coin's own price over its cap. */
  const perCap = token.price !== null && token.mcap ? token.price / token.mcap : null
  const fmt = (v: number) => (metric === 'mcap' ? usd(v, 2) : price(perCap === null ? null : v * perCap))
  return (
    <div className="flex h-full flex-col">
      {/* isolate: each pill button is z-10 to sit above its own sliding indicator. Without a stacking
          context here that z-10 also beats an open alert pop-up (z-[4]) and the pill words show
          through the card when it opens upward over this row. */}
      <div className="isolate flex flex-nowrap items-center justify-between gap-2 pb-3">
        <Pills
          contained
          compact={!isTabletOrUp}
          items={CHART_VIEWS.map((v) => ({ value: v, label: viewLabel(v) }))}
          value={view}
          onChange={setView}
        />
        <div className="flex shrink-0 items-center gap-2">
          {isTabletOrUp && (
            <Pills
              contained
              items={[
                { value: 'candle', label: <ChartCandlestick className="size-3.5" strokeWidth={1.6} />, title: 'Candlestick chart' },
                { value: 'line', label: <ChartSpline className="size-3.5" strokeWidth={1.6} />, title: 'Line chart' },
              ]}
              value={chartMode}
              onChange={setChartMode}
            />
          )}
          <Pills
            contained
            compact={!isTabletOrUp}
            items={[
              { value: 'mcap', label: 'MCap' },
              { value: 'price', label: 'Price' },
            ]}
            value={metric}
            onChange={setMetric}
          />
        </div>
      </div>
      <div className="min-h-0 flex-1">
        <CoinChart
          token={token}
          view={view}
          step={step}
          onFullRead={() => setStep((n) => (n < 5 ? n + 1 : n))}
          mode={effectiveMode}
          scale="normal"
          height={height}
          format={fmt}
          createdAt={mintedAtOf(token.id) ?? (token.ageMin === null ? null : Date.now() - token.ageMin * 60_000)}
          postedAt={source ? Date.now() - source.postedMin * 60_000 : null}
        />
      </div>
    </div>
  )
}

/** The coin's figures. `header` drops Liquidity and Age: on desktop Liquidity sits beside the cap in the header and the age beside the name, so neither shows twice. */
export function TokenStats({ token, cols = 3, header }: { token: Token; cols?: 2 | 3; header?: boolean }) {
  return (
    <div className={`grid ${cols === 3 ? 'grid-cols-3' : 'grid-cols-2'} gap-x-4 gap-y-5`}>
      {!header && <Stat label="Liquidity" value={usd(token.liquidity)} />}
      <Stat label="Volume 24h" value={usd(token.vol24h)} />
      <HolderStat token={token} />
      <Stat label="Volume 1h" value={usd(token.vol1h)} />
      <Stat label="Trades 1h" value={compact(token.trades1h)} />
      {!header && <Stat label="Age" value={ago(token.ageMin)} />}
    </div>
  )
}

/* The coin page's one holder count (coinService.getHolderCount): CoinGecko's, credited under it, else ours. */
function HolderStat({ token }: { token: Token }) {
  useStore()
  const h = coinService.getHolderCount(token)
  /* The credit sits under the number in its own line that may wrap: Stat's `sub` truncates, and on a phone it cut
     the credit to "Data by Coingeck…", which no longer counts as the attribution. */
  return (
    <div className="min-w-0">
      <Stat label="Holders" value={compact(h.count)} />
      {h.byGecko && (
        <a href={GECKO_CREDIT_URL} target="_blank" rel="noopener noreferrer" className="mt-0.5 block text-10 leading-3 text-fg-5 transition-colors hover:text-fg">
          {GECKO_CREDIT}
        </a>
      )}
    </div>
  )
}

export function TradesTable({ token, dense }: { token: Token; dense?: boolean }) {
  useStore()
  const trades = coinService.getRecentTrades(token)
  const cols = dense
    ? 'grid-cols-[52px_52px_minmax(0,1fr)_minmax(0,1fr)]'
    : 'grid-cols-[56px_56px_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_110px]'
  return (
    <div className="ios-footnote tabular-nums lg:text-12 lg:leading-4 lg:tracking-normal">
      <div className={`ios-caption-1 grid ${cols} items-center gap-3 px-4 py-2 text-fg-4 lg:text-12 lg:text-fg-5`}>
        <span>Age</span>
        <span>Type</span>
        <span className="text-right">MC</span>
        <span className="text-right">SOL</span>
        {!dense && <span className="text-right">Amount</span>}
        {!dense && <span className="text-right">Trader</span>}
      </div>
      {trades.length === 0 && <p className="px-4 py-8 text-center text-fg-5">No trades read for this coin yet.</p>}
      <ul className="flex flex-col gap-0.5 px-2">
        {trades.slice(0, dense ? 14 : 24).map((t) => (
          <li
            key={t.id}
            className={`grid ${cols} items-center gap-3 rounded-card px-2 py-2.5 transition-colors duration-150 hover:bg-surface`}
          >
            <span className="whitespace-nowrap text-fg-5">{t.secAgo < 120 ? `${t.secAgo}s` : ago(t.secAgo / 60)}</span>
            <span className={`whitespace-nowrap ${t.side === 'buy' ? 'text-up' : 'text-down'}`}>{t.side === 'buy' ? 'Buy' : 'Sell'}</span>
            <span className="text-right whitespace-nowrap text-fg-2">{cap(t.mcap)}</span>
            <span className={`text-right whitespace-nowrap ${t.side === 'buy' ? 'text-up' : 'text-down'}`}>{sol(t.sol, t.sol !== null && t.sol < 1 ? 4 : 2)}</span>
            {!dense && <span className="text-right whitespace-nowrap text-fg-2">{compact(t.tokens)}</span>}
            {!dense && <span className="text-right whitespace-nowrap text-fg-5">{shortAddress(t.trader)}</span>}
          </li>
        ))}
      </ul>
    </div>
  )
}

const share = (v: number | null | undefined, digits = 1) => (v == null ? '—' : `${v.toFixed(digits)}%`)

export function HoldersTable({ token }: { token: Token }) {
  useStore()
  const holders = coinService.getHolders(token)
  const why = getCoinDetail(token.id)?.holdersWhy
  const count = coinService.getHolderCount(token)
  /* ★ ONE TOP-10 FIGURE PER PAGE: CoinGecko's, pools left out, the same number the Safety list shows; ours (also
     pools left out) until it is read. The rows below are OUR holder read and list the pools too, so their sum is
     higher: the header says what it counts. The credit names only the header's figures, never the rows. */
  const check = coinService.getGecko(token)?.check
  const geckoTop10 = check?.kind === 'read' ? check.top10ExPoolsPct : null
  const top10 = geckoTop10 ?? token.safety?.top10 ?? null
  const credited = [count.byGecko && 'holder count', geckoTop10 !== null && 'top 10'].filter((x): x is string => typeof x === 'string')
  return (
    <div className="tabular-nums">
      <div className="flex justify-between px-4 pb-2.5 text-12 text-fg-5">
        <span>{count.count === null ? 'Holder count not read' : `${compact(count.count)} holders`}</span>
        <span>{top10 === null ? 'Top 10 share not read' : `Top 10 hold ${share(top10)}, pools left out`}</span>
      </div>
      {credited.length > 0 && <GeckoCredit className="-mt-1 px-4 pb-2.5" note={`${credited.join(' and ')} only`} />}
      {holders === null && (
        <p className="px-4 py-8 text-center text-12 text-fg-5">{why ? 'Holders have not been read for this coin.' : 'Reading holders…'}</p>
      )}
      <ol className="flex flex-col gap-0.5 px-2">
        {(holders ?? []).map((h, i) => {
          const isPool = /pool/i.test(h.label ?? '')
          const concentrated = !isPool && h.pct !== null && h.pct >= 10
          return (
            <li key={h.address} className="flex items-center gap-3 rounded-card px-2 py-2.5 text-12 transition-colors duration-150 hover:bg-surface">
              <span className="w-5 text-fg-5">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate text-fg-2">
                {shortAddress(h.address)}
                {h.label && <span className="ml-2 text-fg-5">{h.label}</span>}
              </span>
              <span className="h-1 w-16 overflow-hidden rounded-pill bg-raised">
                <span className={`block h-full ${concentrated ? 'bg-warn' : 'bg-fg-3'}`} style={{ width: `${Math.min(100, (h.pct ?? 0) * 3)}%` }} />
              </span>
              <span className={`w-12 text-right whitespace-nowrap ${concentrated ? 'text-warn' : 'text-fg'}`}>{share(h.pct, 2)}</span>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

/*
 * ★ ONE SAFETY LIST, OURS AND COINGECKO'S MIXED (the owner's pick, 2026-12-14, "Safety where traders look"). A
 * trader asks one question, "is this safe?", so our holder checks and CoinGecko's (data/live/gecko.ts) sit in one
 * list under one line that answers it; the credit under the list says which rows are CoinGecko's.
 *
 * ★ THE SAME EIGHT ROWS IN EVERY STATE: reading, read, a coin CoinGecko has not indexed yet, CoinGecko down. Only
 * the values change, so the list never jumps when CoinGecko's answer lands after the page has drawn.
 *
 * ★ A ROW WITH NO READING IS A DASH WITH ITS REASON, neither a pass nor a flag, and the line on top counts it as not
 * read. Honeypot "unknown" (CoinGecko's usual answer on Solana) is read, but says "CoinGecko can't tell": never a
 * green tick. "No flags" is only ever claimed about what was read.
 */
type SafetyRow = { label: string; value: ReactNode; ok: boolean | null; unread: boolean }

/** What a missing CoinGecko part says in a row, after its dash. */
const GECKO_WHY: Record<GeckoWhy, string> = {
  not_configured: 'CoinGecko not connected',
  not_indexed: 'not indexed yet',
  not_recorded: 'creator not recorded',
  busy: 'CoinGecko busy, read again soon',
  unavailable: "CoinGecko didn't answer",
}
const dashWhy = (why: string) => `— ${why}`
const signedUsd = (v: number) => `${v < 0 ? '−' : '+'}${usd(Math.abs(v))}`

export function SafetyList({ token, onTraders, phone }: { token: Token; onTraders?: () => void; phone?: boolean }) {
  useStore()
  useEffect(() => {
    void ensureCoin(token.id)
  }, [token.id])
  const s = token.safety
  const gecko = coinService.getGecko(token)
  const check = gecko?.check
  const traders = gecko?.traders
  const creator = gecko?.creator
  /* Our rows: only what the holder read measures. */
  const ours = (label: string, v: number | null | undefined, limit: number): SafetyRow =>
    ({ label, value: v == null ? dashWhy('not read') : share(v), ok: v == null ? null : v <= limit, unread: v == null })
  /* A CoinGecko part not in yet, or missing, as the dash its row shows. */
  const geckoDash = (part: { kind: string; why?: GeckoWhy } | undefined, label: string, why?: Partial<Record<GeckoWhy, string>>): SafetyRow => ({
    label,
    value: dashWhy(part === undefined ? 'reading' : (why?.[part.why as GeckoWhy] ?? GECKO_WHY[part.why as GeckoWhy])),
    ok: null,
    unread: true,
  })
  const yesNo = (label: string, v: 'yes' | 'no' | null): SafetyRow =>
    v === null ? { label, value: dashWhy("CoinGecko didn't say"), ok: null, unread: true } : { label, value: v === 'yes' ? 'Yes' : 'No', ok: v === 'no', unread: false }

  const read = check?.kind === 'read' ? check : null
  const rows: SafetyRow[] = [
    read ? yesNo('Can mint more coins', read.mintAuthority) : geckoDash(check, 'Can mint more coins'),
    read ? yesNo('Can freeze wallets', read.freezeAuthority) : geckoDash(check, 'Can freeze wallets'),
    /* CoinGecko's top ten without the pool wallets when it has it; ours, with pools in, until then. */
    read && read.top10ExPoolsPct !== null
      ? { label: 'Top 10 holders, pools left out', value: share(read.top10ExPoolsPct), ok: read.top10ExPoolsPct <= 30, unread: false }
      : ours('Top 10 holders', s?.top10, 30),
    /* Ours (seen at launch) first; else what CoinGecko says the creator wallet still holds. */
    s?.devHolding == null && read && read.developerHoldingPct !== null
      ? { label: 'Creator holding', value: share(read.developerHoldingPct), ok: read.developerHoldingPct <= 5, unread: false }
      : ours('Creator holding', s?.devHolding, 5),
    /* Snipers are only known from watching the launch itself; an older coin we did not watch says so. */
    s?.snipers == null && token.ageMin != null && token.ageMin > 1_440
      ? { label: 'Held by snipers', value: dashWhy('launch not watched'), ok: null, unread: true }
      : ours('Held by snipers', s?.snipers, 5),
    read
      ? /* ★ One rule for the page and `pnpm risk` (contracts coin-safety.ts `honeypotRow`): CoinGecko's own yes/no,
           else "No" on a launchpad coin (by CoinGecko's details or our launch record, never its address) with its
           freeze power renounced and no transfer fee or hook (selling into the curve is always possible; the owner,
           2026-12-14). The page shows a plain "No" (her call); `pnpm risk` adds that it is our reading. That "No" is OUR reading, not CoinGecko's claim (it said "unknown"), so the credit
           note below leaves honeypot out. Anything else stays "can't tell". */
        ((h) =>
          h.value === 'unknown'
            ? { label: 'Honeypot', value: dashWhy("CoinGecko can't tell"), ok: null, unread: false }
            : { label: 'Honeypot', value: h.value === 'yes' ? 'Yes' : 'No', ok: h.value === 'no', unread: false })(
          honeypotRow({ honeypot: read.honeypot, freezeAuthority: read.freezeAuthority, launchpadCoin: read.launchpadCoin, transferRules: read.transferRules }),
        )
      : geckoDash(check, 'Honeypot'),
    traders?.kind === 'read'
      ? {
          label: 'Top traders still holding',
          value: onTraders ? (
            <button type="button" onClick={onTraders} className="text-accent-text transition-colors hover:text-fg">
              {traders.stillHold} of {traders.list.length}
            </button>
          ) : (
            `${traders.stillHold} of ${traders.list.length}`
          ),
          ok: null,
          unread: false,
        }
      : geckoDash(traders, 'Top traders still holding', { not_indexed: 'none indexed yet' }),
    creator?.kind === 'read'
      ? creator.realizedUsd === null && creator.coins === null
        ? { label: "Creator's record on Solana", value: dashWhy("CoinGecko didn't say"), ok: null, unread: true }
        : { label: "Creator's record on Solana", value: <CreatorRecord creator={creator} />, ok: null, unread: false }
      : geckoDash(creator, "Creator's record on Solana"),
  ]
  const flags = rows.filter((r) => r.ok === false).length
  const unread = rows.filter((r) => r.unread).length
  const young = check?.kind === 'missing' && check.why === 'not_indexed'
  const verdict = flags
    ? `${flags} ${flags === 1 ? 'flag' : 'flags'} found`
    : young
      ? token.ageMin != null && token.ageMin < 60
        ? `Coin is ${Math.max(1, Math.floor(token.ageMin))} min old · CoinGecko hasn't indexed it yet`
        : "CoinGecko hasn't indexed this coin yet"
      : unread === rows.length
        ? 'Not read yet'
        : unread
          ? `No flags in what was read · ${unread} ${unread === 1 ? 'row' : 'rows'} not read`
          : 'No flags in what was read'
  /* The credit names only what CoinGecko itself supplied on this read. Honeypot is named only when CoinGecko said
     yes or no: the launchpad "No" above is our reading of its freeze fact, never CoinGecko's own claim. */
  const supplied = [
    read && read.gt !== null && 'GT Score',
    read && read.mintAuthority !== null && 'mint',
    read && read.freezeAuthority !== null && 'freeze',
    read && read.top10ExPoolsPct !== null && 'top 10',
    s?.devHolding == null && read && read.developerHoldingPct !== null && 'creator holding',
    read && read.honeypot !== 'unknown' && 'honeypot',
    traders?.kind === 'read' && 'traders',
    creator?.kind === 'read' && 'creator',
  ].filter((x): x is string => typeof x === 'string')
  /* Credited while CoinGecko is part of the list: not when it is not connected at all. */
  const credited = gecko !== undefined && ![check, traders, creator].every((p) => p?.kind === 'missing' && p.why === 'not_configured')
  return (
    <div>
      <div className="flex items-center justify-between gap-3 px-4 pb-3">
        <h3 className={phone ? 'ios-headline text-fg' : 'text-14 text-fg'}>Safety</h3>
        <GtChip check={check} />
      </div>
      <div className={`px-4 pb-3 text-12 ${flags ? 'text-warn' : 'text-fg-5'}`}>{verdict}</div>
      <ul>
        {rows.map((r) => (
          <li key={r.label} className="ios-subhead flex items-center gap-3 border-t border-line px-4 py-3.5 lg:py-3 lg:text-12 lg:leading-4 lg:tracking-normal">
            {r.ok === null ? (
              <span className="size-3.5 shrink-0 text-center text-fg-5">·</span>
            ) : r.ok ? (
              <Check className="size-3.5 shrink-0 text-up" strokeWidth={2} />
            ) : (
              <AlertTriangle className="size-3.5 shrink-0 text-warn" strokeWidth={1.75} />
            )}
            <span className="flex-1 text-fg-2">{r.label}</span>
            <span className={`text-right font-normal tabular-nums ${r.ok === false ? 'text-warn' : typeof r.value === 'string' && r.value.startsWith('—') ? 'text-fg-4' : 'text-fg'}`}>{r.value}</span>
          </li>
        ))}
      </ul>
      {credited && (
        <GeckoCredit
          className="px-4 pt-3 pb-4"
          note={young ? 'checked again every minute' : phone || supplied.length === 0 ? undefined : supplied.join(', ')}
        />
      )}
    </div>
  )
}

/* The creator wallet's record across Solana as CoinGecko counts it: what it made, over how many coins. The wallet
   opens on Solscan; a hover shows the open (unrealised) part beside the made one. */
/* Past this many coins traded, the row adds the plain fact "Trades many coins". CoinGecko's count is every coin the
   wallet TRADED on Solana, not coins it launched: creators we checked on 2026-12-14 traded 2 to 72, while $Punch's
   creator traded 28,490, far past what anyone trades by hand. A fact about the wallet, never a label for it. */
const TRADES_MANY_COINS = 1_000

function CreatorRecord({ creator }: { creator: GeckoCreator }) {
  const made = creator.realizedUsd
  /* "Made $X · traded N coins": "+$1.3M over 28.5K coins" read as if the wallet had made 28.5K coins. A made figure
     CoinGecko did not give is left out, never "Made $0". */
  const traded = creator.coins === null ? null : `traded ${creator.coins.toLocaleString('en-US')} ${creator.coins === 1 ? 'coin' : 'coins'}`
  const madeWords = made === null ? null : `${made < 0 ? 'Lost' : 'Made'} ${usd(Math.abs(made))}`
  const words = madeWords === null ? (traded === null ? dashWhy('not reported') : traded.replace(/^t/, 'T')) : traded === null ? madeWords : `${madeWords} · ${traded}`
  const many = creator.coins !== null && creator.coins > TRADES_MANY_COINS
  return (
    <a href={creator.url} target="_blank" rel="noopener noreferrer" className="transition-colors hover:text-accent-text">
      <Tooltip
        float
        end
        card
        content={
          <span className="flex flex-col gap-1 px-3 py-2.5 leading-4 tabular-nums">
            <span className="flex justify-between gap-6"><span className="text-fg-3">Made, sold</span><span>{creator.realizedUsd === null ? '—' : signedUsd(creator.realizedUsd)}</span></span>
            <span className="flex justify-between gap-6"><span className="text-fg-3">Still open</span><span>{creator.unrealizedUsd === null ? '—' : signedUsd(creator.unrealizedUsd)}</span></span>
            <span className="flex justify-between gap-6"><span className="text-fg-3">Wallet</span><span>{shortAddress(creator.address)}</span></span>
          </span>
        }
      >
        <span className="flex flex-col items-end">
          <span>{words}</span>
          {many && <span className="text-fg-5">Trades many coins</span>}
        </span>
      </Tooltip>
    </a>
  )
}

/* The parts CoinGecko builds its GT Score from, in its own order and words. */
const GT_PARTS: { key: keyof NonNullable<GeckoCheck['gtParts']>; label: string }[] = [
  { key: 'pool', label: 'Pool' },
  { key: 'transaction', label: 'Trading' },
  { key: 'creation', label: 'Creation' },
  { key: 'info', label: 'Token info' },
  { key: 'holders', label: 'Holders' },
]

/*
 * ★ THE SCORE STAYS SMALL (the owner's pick, 2026-12-14). GT Score is CoinGecko's opinion of the coin, not a fact
 * about it, so it is a chip beside the heading with its five parts on hover, never a big ring that would outrank
 * the facts in the list. Not read, it is a dim chip with a dash, never 0.
 */
function GtChip({ check }: { check: GeckoReply['check'] | undefined }) {
  const v = check?.kind === 'read' ? check.gt : null
  if (v === null || check?.kind !== 'read') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-pill bg-raised px-2.5 py-1 text-12 leading-4 text-fg-3 tabular-nums">
        <span className="size-1.5 rounded-full bg-fg-5" />
        GT Score —
      </span>
    )
  }
  const shown = Math.round(v)
  const chip = (
    <span className="inline-flex items-center gap-1.5 rounded-pill bg-raised px-2.5 py-1 text-12 leading-4 text-fg tabular-nums">
      <span className={`size-1.5 rounded-full ${shown >= 70 ? 'bg-up' : shown < 40 ? 'bg-warn' : 'bg-fg-3'}`} />
      GT Score {shown}
    </span>
  )
  const parts = check.gtParts
  return (
    <Tooltip
      float
      below
      end
      card
      content={
        <span className="block w-[250px] px-3.5 py-3 leading-4">
          <span className="block font-medium">GT Score {shown} / 100</span>
          {parts !== null &&
            GT_PARTS.map((p) => {
              const x = parts[p.key]
              return (
                <span key={p.key} className="mt-1.5 grid grid-cols-[76px_1fr_28px] items-center gap-2 text-fg-2">
                  <span>{p.label}</span>
                  <span className="h-1 overflow-hidden rounded-pill bg-raised">
                    {x !== null && <span className="block h-full bg-up" style={{ width: `${Math.max(0, Math.min(100, x))}%` }} />}
                  </span>
                  <span className="text-right text-fg tabular-nums">{x === null ? '—' : Math.round(x)}</span>
                </span>
              )
            })}
          <span className="mt-2.5 block text-fg-5">CoinGecko's score from the pool, trading, creation, token info and holders.</span>
        </span>
      }
    >
      {chip}
    </Tooltip>
  )
}

/* X's own short links (t.co) carry nothing a reader can use on a two-line card: the zoo's death notice opened
   with one. Taken off the shown words only; the post itself is unchanged. */
const SHORT_LINK = /\s*https?:\/\/t\.co\/\S+\s*/g
const withoutShortLinks = (s: string) => s.replace(SHORT_LINK, ' ').trim()
/* "Caught at launch" is only true near the launch: a post found 310 days after its coin (the zoo's, on $Punch) was
   not caught at launch. Past this, the Source card says nothing rather than the feed's "after" tag. */
const AT_LAUNCH_MIN = 60

function OriginPostCard({ post: raw }: { post: Post }) {
  const nav = useNav()
  const views = useLiveViews(raw)
  const post = { ...raw, text: withoutShortLinks(raw.text), original: raw.original === undefined ? undefined : withoutShortLinks(raw.original) }
  const caught = post.catch === 'pre' || (post.catch === 'after' && post.leadMin !== undefined && post.leadMin <= AT_LAUNCH_MIN) ? post.catch : undefined
  return (
    <Squircle cornerRadius={24} desktopCornerRadius={12} cornerSmoothing={0.6} className="overflow-hidden bg-surface">
      {/* A div acting as the button, not a <button>: "Show original" and the video's speaker are buttons inside it,
          and a button inside a button is invalid HTML (browsers may hoist the inner one out of the card). */}
      <div
        role="button"
        tabIndex={0}
        data-prefetch={prefetchKey('post', post.id)} onClick={() => nav.openPost(post.id)}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
          e.preventDefault()
          nav.openPost(post.id)
        }}
        className="flex w-full cursor-pointer gap-3 p-4 text-left transition-colors hover:bg-raised lg:p-3.5"
      >
        <Avatar account={postService.getAccountById(post.accountId)} size={24} />
        <div className="min-w-0 flex-1">
          <PostHeader post={post} cards />
          {/* In English with the feed's "Translated from … · Show original" line (the owner, 2026-12-12). */}
          <div className="mt-2">
            <PostText post={post} className="clamp-2 text-12 text-fg-2" />
          </div>
          {/* The post's picture or video, small (the owner, 2026-12-11: "similar size or little bigger"
              than the card was): the feed's own box held to PostMedia's `small` limits. */}
          {post.media && (
            <div className="mt-2.5">
              <PostMedia post={post} small />
            </div>
          )}
          <div className="mt-3 flex items-center justify-between gap-2">
            <PostViewsBadge views={views} />
            {caught && <CatchTag type={caught} leadMin={post.leadMin} long />}
          </div>
        </div>
      </div>
    </Squircle>
  )
}

export function TokenSource({ token }: { token: Token }) {
  const nav = useNav()
  const post = token.postId ? postService.getById(token.postId) : undefined
  if (post) return <OriginPostCard post={post} />
  const narrative = token.narrativeId ? narrativeService.getById(token.narrativeId) : undefined
  if (narrative)
    return (
      <Squircle cornerRadius={24} desktopCornerRadius={12} cornerSmoothing={0.6} className="overflow-hidden bg-surface">
        <button data-prefetch={prefetchKey('story', narrative.id)} onClick={() => nav.openNarrative(narrative.id)} className="flex w-full items-center gap-3 p-4 text-left transition-colors hover:bg-raised lg:p-3.5">
          <AssetIcon name="layers" size={20} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-12 text-fg">
              {narrative.title}
              <CoinStatus kind="story" minimal />
            </div>
            <div className="mt-1 flex items-center gap-2.5 text-12 text-fg-3">
              <span>Story coin for narrative</span>
              <span>{narrative.postCount} posts</span>
            </div>
          </div>
          <ChevronRight className="size-4 text-fg-3" strokeWidth={1.5} />
        </button>
      </Squircle>
    )
  const resembles = postService.findSimilarSourcePost(token.id)
  return (
    <Squircle
      cornerRadius={24}
      desktopCornerRadius={12}
      cornerSmoothing={0.6}
      stroke="var(--color-line)"
      strokePosition="inside"
      className="bg-surface p-4 lg:p-3.5"
    >
      <CoinStatus kind={coinService.getStatus(token)} />
      <p className="mt-2 text-12 text-fg-3">This coin has not been verified for any post or narrative.</p>
      {resembles && (
        <button data-prefetch={prefetchKey('post', resembles.id)} onClick={() => nav.openPost(resembles.id)} className="mt-2.5 inline-flex items-center text-12 text-accent-text transition-colors hover:text-fg">
          Uses a name similar to @{postService.getAccountById(resembles.accountId).handle}’s post
          <ChevronRight className="size-3.5" strokeWidth={1.5} />
        </button>
      )}
    </Squircle>
  )
}
