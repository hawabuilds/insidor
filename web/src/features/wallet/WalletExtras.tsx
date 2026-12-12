/*
 * THE WALLET PAGE'S PARTS THAT COME FROM THE PHONE APP: deposits from other chains and their QR
 * codes, the private-key export, the auto-buy answer and the record of what this browser sent.
 * Each is the phone's own read or call (mobile/src/features/portfolio/*, shared/api/client.ts),
 * drawn in the designer's parts. They sit apart from WalletView.tsx so that file stays the
 * designer's layout and these stay readable against the phone.
 *
 * ★ EVERY PART SAYS WHEN IT WAS NOT READ. A
 * deposit address appears only when the service gave one (a wrong address here loses money);
 * auto-buy says what the service answered, or that it could not be asked.
 * ★ THE PRIVATE KEY NEVER PASSES THROUGH THIS CODE. Export is one call to the wallet port's
 * `showKeyExport`, which opens the sign-in provider's own window on the provider's own page and
 * answers only whether that window was shown.
 * ★ THE HISTORY IS THE WALLET'S TRADES MADE THROUGH INSIDOR, from the read service's trade record
 * (session/tradeHistory.ts), in the designer's list and table. "Bought" and "Sold" are said only of
 * a trade seen landed; one not yet seen is "Pending", never "Failed".
 *
 * Not here, on purpose: the phone's QR code for an address (its encoder lives in the phone app),
 * and making a coin, which the phone has and this site does not.
 */
import { qrMatrix } from '@insidor/qr'
import { useEffect, useMemo, useState } from 'react'
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { AssetIcon } from '@/components/ui/Icon'
import { Pills } from '@/components/ui/Pills'
import { EmptyState } from '@/components/ui/Primitives'
import { Squircle } from '@/components/ui/Squircle'
import { CoinImage } from '@/components/shared/Avatar'
import { live } from '@/data/live'
import { pic, read } from '@/data/live/read'
import { explorerUrl } from '@/features/trading/orders'
import { tradeHistory, useTradeHistory, type TradeRow } from '@/session/tradeHistory'
import { compact, formatTime, shortAddress, sol, usd } from '@/lib/format'
import { coinService } from '@/services/coinService'
import { postService } from '@/services/postService'
import { autoBuyWords, type AutoBuyState } from '@/session/autobuy'
import { COIN_DECIMALS, SOL_DECIMALS, fromBaseUnits } from '@/session/trade'
import { wallet } from '@/session/wallet'
import { prefetchKey } from '@/lib/prefetch'

/* ── export the private key: the wallet port's showKeyExport, nothing else ── */

export function ExportKeyButton({ className, children }: { className?: string; children: React.ReactNode }) {
  const [busy, setBusy] = useState(false)
  const show = async () => {
    if (busy) return
    setBusy(true)
    const outcome = await wallet.showKeyExport()
    setBusy(false)
    if (outcome === 'unavailable') toast.info("The key can't be shown just now", { id: 'export-key', description: 'Your wallet is still loading. Try again in a moment.', duration: 3200 })
    else if (outcome === 'failed') toast.error("The key window didn't open", { id: 'export-key', description: 'Nothing was shown. Try again.', duration: 3200 })
  }
  return (
    <button type="button" onClick={() => void show()} disabled={busy} title="Opens your sign-in provider's own secure window. Insidor never sees the key." className={className}>
      {children}
    </button>
  )
}

/* ── deposits from other chains: GET /deposit/:wallet/address?chain= and /arrivals?address= ── */

type ChainId = 'sol' | 'evm' | 'btc' | 'tron' | 'ton' | 'sui' | 'near' | 'xrp' | 'doge' | 'ltc'
export const DEPOSIT_CHAINS: readonly { id: ChainId; name: string; on: string }[] = [
  { id: 'sol', name: 'Solana', on: 'Solana' },
  { id: 'evm', name: 'Ethereum & EVM', on: 'Ethereum, Base, Arbitrum, BNB Chain, Polygon, Optimism or Avalanche' },
  { id: 'btc', name: 'Bitcoin', on: 'Bitcoin' },
  { id: 'tron', name: 'Tron', on: 'Tron' },
  { id: 'ton', name: 'TON', on: 'TON' },
  { id: 'sui', name: 'Sui', on: 'Sui' },
  { id: 'near', name: 'NEAR', on: 'NEAR' },
  { id: 'xrp', name: 'XRP', on: 'the XRP Ledger' },
  { id: 'doge', name: 'Dogecoin', on: 'Dogecoin' },
  { id: 'ltc', name: 'Litecoin', on: 'Litecoin' },
]

type Arrival = { at: number; sentAmount: number | null; sentCoin: string | null; state: 'swapping' | 'arrived' | 'failed'; gotSol: number | null; txHash: string }
type OtherAddress = { key: string; address: string | null; coins: string[] | null }
const ARRIVALS_EVERY_MS = 8_000
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null)
const number = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** The member's fixed address on another chain, which pays out as SOL into their own wallet, and what has arrived through it. */
/** The blank edge a camera needs around a code, in modules (the QR standard's four). */
const QR_QUIET = 4

/**
 * An address as a QR code another wallet's camera can read: the phone app's own encoder, so it is
 * a real code for exactly this text. The designer's first build drew a pattern that only looked
 * like one and scanned to nothing. Draws nothing when the text cannot be encoded.
 */
export function AddressQr({ text, label }: { text: string; label: string }) {
  const m = useMemo(() => qrMatrix(text), [text])
  if (m === null) return null
  const size = m.length + QR_QUIET * 2
  const path = m.flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x + QR_QUIET} ${y + QR_QUIET}h1v1h-1z`] : []))).join('')
  return (
    <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges" className="size-44 shrink-0 rounded-[16px]">
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  )
}

export function OtherChainDeposit({ walletAddress, chain }: { walletAddress: string; chain: (typeof DEPOSIT_CHAINS)[number] }) {
  const [got, setGot] = useState<OtherAddress | null>(null)
  const [arrivals, setArrivals] = useState<Arrival[] | null>(null)
  const [round, setRound] = useState(0)
  const [copied, setCopied] = useState(false)
  const key = `${walletAddress}:${chain.id}:${round}`

  useEffect(() => {
    let live = true
    read(`/deposit/${encodeURIComponent(walletAddress)}/address?chain=${chain.id}`).then(
      (raw) => {
        if (!live) return
        const address = raw?.kind === 'ready' ? text(raw.address) : null
        const coins = Array.isArray(raw?.coins) ? (raw.coins as unknown[]).flatMap((c) => text(c) ?? []) : null
        setGot({ key, address, coins })
      },
      () => live && setGot({ key, address: null, coins: null }),
    )
    return () => {
      live = false
    }
  }, [walletAddress, chain.id, key])

  const address = got?.key === key ? got.address : undefined
  useEffect(() => {
    setArrivals(null)
    if (!address) return
    let live = true
    const tick = () =>
      read(`/deposit/${encodeURIComponent(walletAddress)}/arrivals?address=${encodeURIComponent(address)}`).then(
        (raw) => {
          if (!live || raw?.kind !== 'read' || !Array.isArray(raw.arrivals)) return
          setArrivals(
            (raw.arrivals as unknown[]).flatMap((a): Arrival[] => {
              const x = (typeof a === 'object' && a !== null ? a : {}) as Record<string, unknown>
              const at = number(x.at)
              const txHash = text(x.txHash)
              const state = x.state
              if (at === null || txHash === null || (state !== 'swapping' && state !== 'arrived' && state !== 'failed')) return []
              return [{ at, txHash, state, sentAmount: number(x.sentAmount), sentCoin: text(x.sentCoin), gotSol: number(x.gotSol) }]
            }),
          )
        },
        () => undefined,
      )
    void tick()
    const id = window.setInterval(() => void tick(), ARRIVALS_EVERY_MS)
    return () => {
      live = false
      window.clearInterval(id)
    }
  }, [walletAddress, address])

  if (address === undefined) return <p className="py-6 text-center text-12 leading-4 text-fg-3">Getting your {chain.name} address</p>
  if (address === null) {
    return (
      <div className="flex flex-col items-center gap-3 py-5 text-center">
        <p className="max-w-[300px] text-12 leading-4 text-fg-3">— no {chain.name} address just now. Deposits from this chain aren't available, or the address couldn't be read. Nothing is shown rather than an address that might be wrong.</p>
        <Button size="sm" variant="secondary" onClick={() => setRound((r) => r + 1)}>
          Try again
        </Button>
      </div>
    )
  }
  const coins = got?.coins && got.coins.length > 0 ? new Intl.ListFormat('en', { type: 'disjunction' }).format(got.coins) : 'a supported coin'
  const copy = () => {
    navigator.clipboard?.writeText(address).catch(() => {})
    setCopied(true)
    toast.info(`${chain.name} address copied`, { id: 'deposit-copy', duration: 2000 })
    window.setTimeout(() => setCopied(false), 1500)
  }
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col items-center gap-4">
        <AddressQr text={address} label={`${chain.name} deposit address`} />
        {/* One line, not a paragraph (the owner, 2026-12-08), but it stays: the wrong coin sent here is lost. */}
        <span className="inline-flex items-center gap-1.5 rounded-pill bg-surface px-3.5 py-1.5 text-12 text-fg-3">
          {coins} on {chain.on} only
        </span>
      </div>
      <Squircle cornerRadius={24} desktopCornerRadius={12} cornerSmoothing={0.6} className="overflow-hidden">
        <button type="button" onClick={copy} className="flex w-full items-center justify-between gap-3 bg-raised px-5 py-4 text-left transition-colors hover:bg-raised-hover">
          <span className="min-w-0 text-12 font-normal break-all text-fg lg:font-medium">{address}</span>
          <span className="shrink-0 text-12 text-fg-2">{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </Squircle>
      {arrivals !== null && arrivals.length > 0 && (
        <ul className="flex flex-col gap-2 text-12 leading-4">
          {arrivals.map((a) => (
            <li key={a.txHash} className="flex items-center justify-between gap-3 text-fg-2">
              <span className="truncate">
                {a.sentAmount !== null ? `${a.sentAmount.toLocaleString('en-US', { maximumSignificantDigits: 4 })} ` : ''}
                {a.sentCoin ?? 'Deposit'} · {formatTime(new Date(a.at), false)}
              </span>
              <span className={`shrink-0 ${a.state === 'failed' ? 'text-down' : a.state === 'arrived' ? 'text-up' : 'text-fg-3'}`}>
                {a.state === 'arrived' ? `In your wallet${a.gotSol !== null ? ` · ${sol(a.gotSol, 4)} SOL` : ''}` : a.state === 'failed' ? "Didn't go through" : 'Swapping to SOL'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/* ── auto-buy: what the service answered ── */

export function AutoBuyPanel({ state }: { state: AutoBuyState }) {
  /* The tab states a standing fact; the toast after pressing Save (autoBuyWords) says what was not done. */
  const said =
    state.access === 'allowed'
      ? {
          title: 'Auto-buy is set in the phone app',
          body: `Auto-buys are set on a watched post in the phone app. This site can't set, change or stop one yet.${state.mode === 'dry' ? ' Auto-buy is in test mode for now: it places no buys.' : ''}`,
        }
      : state.access === 'not-allowed'
        ? { title: "Auto-buy isn't open to your account yet", body: 'Insidor is still testing it on its own account. Nothing will be bought for you.' }
        : state.access === 'could-not-ask'
          ? { title: "Couldn't check Auto-buy", body: "Insidor couldn't be asked whether your account can use it. Nothing is armed from this site either way." }
          : autoBuyWords(state)
  const on = state.access === 'allowed' ? state.on : null
  return (
    <div className="flex flex-col">
      <EmptyState icon={<AssetIcon name="wallet" size={24} />} title={said.title} body={said.body} />
      {state.access === 'allowed' && (
        <div className="px-4 pb-6">
          {on === null ? (
            <p className="text-center text-12 leading-4 text-fg-3">— your auto-buys couldn't be read just now</p>
          ) : on.length === 0 ? (
            <p className="text-center text-12 leading-4 text-fg-3">No auto-buys are on.</p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {on.map((b) => (
                <li key={b.itemId} className="flex items-center justify-between gap-4 rounded-card bg-surface px-4 py-4 text-12 leading-4">
                  <span className="min-w-0 truncate text-14 text-fg">{postService.getById(b.itemId)?.text ?? 'A watched post'}</span>
                  <span className="shrink-0 whitespace-nowrap text-fg-3">
                    {sol(b.lamports / 1e9, 2)} SOL · {b.maxCapUsd === null ? 'no market-cap limit' : `max ${usd(b.maxCapUsd, 0)} MC`} · on until {formatTime(new Date(b.activeUntil), false)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

/* ── history: the wallet's trades made through Insidor (session/tradeHistory.ts) ── */

/* A coin's decimals: the wallet read's, when it holds the coin; launchpad coins have six. */
const decimalsOf = (mint: string | null): number => (mint === null ? SOL_DECIMALS : live.walletRead?.positions.find((p) => p.tokenId === mint)?.decimals ?? COIN_DECIMALS)

/** A row's figures for the screen, each null where the record has none. */
function figures(h: TradeRow) {
  const solUnits = h.kind === 'sell' ? h.outAmount : h.kind === 'transfer' ? (h.outAmount ?? h.inAmount) : h.inAmount
  const coinUnits = h.kind === 'buy' || h.kind === 'launch' ? h.outAmount : h.kind === 'sell' ? h.inAmount : null
  const token = h.mint === null ? undefined : coinService.getById(h.mint)
  const ticker = h.ticker ?? token?.ticker ?? null
  return {
    token,
    label: h.mint === null ? 'SOL' : ticker !== null ? `$${ticker}` : shortAddress(h.mint),
    ticker,
    sol: solUnits === null ? null : Number(fromBaseUnits(solUnits, SOL_DECIMALS)),
    coins: coinUnits === null ? null : Number(fromBaseUnits(coinUnits, decimalsOf(h.mint))),
  }
}

/* What happened, in the designer's words where it is known to have happened. */
function headline(h: TradeRow, label: string): string {
  const done = h.status === 'confirmed'
  switch (h.kind) {
    case 'buy':
      return `${done ? 'Bought' : 'Buy'} ${label}`
    case 'sell':
      return `${done ? 'Sold' : 'Sell'} ${label}`
    case 'transfer':
      return `${done ? 'Sent' : 'Send'} SOL${h.to ? ` to ${shortAddress(h.to)}` : ''}`
    default:
      return `${done ? 'Created' : 'Create'} ${label}`
  }
}

const SIDE: Record<TradeRow['kind'], string> = { buy: 'Buy', sell: 'Sell', transfer: 'Send', launch: 'Create' }
const STATUS_WORD: Record<TradeRow['status'], string> = { confirmed: 'Confirmed', pending: 'Pending', failed: 'Failed' }
const OTHER_APPS = 'Trades made in other wallet apps are not listed here.'

function TradeFace({ h, token, size }: { h: TradeRow; token: ReturnType<typeof figures>['token']; size: number }) {
  if (token) return <CoinImage token={token} size={size} />
  if (h.mint !== null) return <CoinLogo address={h.mint} letter={(h.ticker ?? '?').charAt(0)} size={size} />
  return (
    <span className="flex shrink-0 items-center justify-center rounded-full bg-raised" style={{ width: size, height: size }}>
      <SolGlyph size={Math.round(size * 0.55)} />
    </span>
  )
}

function CoinLogo({ address, letter, size }: { address: string; letter: string; size: number }) {
  const [gone, setGone] = useState(false)
  if (gone) {
    return (
      <span aria-hidden className="flex shrink-0 items-center justify-center rounded-full bg-raised text-12 text-fg-2" style={{ width: size, height: size }}>
        {letter.toUpperCase()}
      </span>
    )
  }
  return <img src={pic('coin-logos', address)} alt="" width={size} height={size} onError={() => setGone(true)} className="shrink-0 rounded-full bg-surface object-cover" style={{ width: size, height: size }} />
}

function SolGlyph({ size }: { size: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden>
      <path d="M5 16.5h12.5l2-2H7zM5 9.5h12.5l2-2H7zM19.5 13l-2-2H5l2 2z" fill="#9945ff" />
    </svg>
  )
}

/** The mark under the list that asks for the next page when it nears the screen (hooks/useInfiniteSlice.ts says why it is a callback ref). */
function MorePages({ state }: { state: ReturnType<typeof useTradeHistory> }) {
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!el || state.state !== 'ready' || state.next === null || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver((e) => e[0]?.isIntersecting && void tradeHistory.more(), { rootMargin: '480px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [el, state])
  if (state.state !== 'ready' || state.next === null) return null
  return (
    <div ref={setEl} className="py-4 text-center text-12 leading-4 text-fg-3">
      {state.more === 'failed' ? (
        <button type="button" onClick={() => void tradeHistory.more()} className="underline underline-offset-2 hover:text-fg">
          Couldn&rsquo;t read more. Retry
        </button>
      ) : (
        'Loading more'
      )}
    </div>
  )
}

export type HistoryFilter = 'all' | 'buy' | 'sell'
const passes = (h: TradeRow, f: HistoryFilter) => f === 'all' || h.kind === f

/** Loading, a failed read, or nothing yet: the same three answers on the phone and the desktop. */
function HistoryNotReady({ state }: { state: ReturnType<typeof useTradeHistory> }) {
  if (state.state === 'loading') return <EmptyState icon={<AssetIcon name="coins" size={24} />} title="Reading your trades" />
  if (state.state === 'failed')
    return (
      <EmptyState
        icon={<AssetIcon name="coins" size={24} />}
        title="Your trades couldn’t be read just now"
        action={
          <Button variant="secondary" size="md" onClick={() => tradeHistory.retry()}>
            Retry
          </Button>
        }
      />
    )
  return <EmptyState icon={<AssetIcon name="coins" size={24} />} title="No trades yet" body={`Buys and sells you make in Insidor appear here. ${OTHER_APPS}`} />
}

/** The phone's History: the designer's count-and-filter row, then one rounded list. */
export function TradeHistoryList({ address, filter, onFilter, onOpenCoin }: { address: string | null; filter: HistoryFilter; onFilter: (f: HistoryFilter) => void; onOpenCoin: (tokenId: string) => void }) {
  const state = useTradeHistory(address)
  if (state.state !== 'ready' || state.rows.length === 0) return <HistoryNotReady state={state} />
  const rows = state.rows.filter((h) => passes(h, filter))
  return (
    <>
      <div className="mb-2.5 flex items-center justify-between px-1">
        <span className="ios-footnote text-fg-3">
          {rows.length}
          {state.next !== null ? '+' : ''} trades
        </span>
        <button type="button" onClick={() => onFilter(filter === 'all' ? 'buy' : filter === 'buy' ? 'sell' : 'all')} className="ios-footnote font-normal text-fg-2 transition-colors active:text-fg">
          Filter: {filter === 'all' ? 'All' : filter === 'buy' ? 'Buys' : 'Sells'}
        </button>
      </div>
      <Squircle cornerRadius={24} cornerSmoothing={0.6} className="overflow-hidden bg-surface">
        <ul className="divide-y divide-line">
          {rows.map((h) => {
            const f = figures(h)
            const up = h.kind === 'buy' || h.kind === 'launch'
            return (
              <li key={h.signature ?? `${h.at}:${h.kind}`}>
                <button
                  type="button"
                  data-prefetch={h.mint !== null ? prefetchKey('coin', h.mint) : undefined} onClick={() => (h.mint !== null ? onOpenCoin(h.mint) : h.signature && window.open(explorerUrl(h.signature), '_blank', 'noopener'))}
                  className="flex w-full items-center justify-between gap-3 px-4 py-4 text-left transition-colors duration-100 active:bg-raised"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className={`flex size-10 shrink-0 items-center justify-center rounded-full ${up ? 'bg-up-soft text-up' : 'bg-down-soft text-down'}`}>
                      {up ? <ArrowDownLeft className="size-4" strokeWidth={1.8} /> : <ArrowUpRight className="size-4" strokeWidth={1.8} />}
                    </span>
                    <div className="min-w-0">
                      <div className="ios-callout truncate font-normal text-fg">{headline(h, f.label)}</div>
                      <div className="ios-footnote mt-0.5 truncate text-fg-3" title={formatTime(new Date(h.at), true)}>
                        {dayAndTime(h.at)}
                        {h.marketCapUsd !== null ? ` · ${usd(h.marketCapUsd)} MC at fill` : ''}
                      </div>
                    </div>
                  </div>
                  <div className="shrink-0 text-right whitespace-nowrap">
                    <div className="ios-callout font-normal text-fg">{f.sol === null ? '—' : `${sol(f.sol, 3)} SOL`}</div>
                    <div className={`ios-footnote mt-0.5 ${h.status === 'failed' ? 'text-down' : 'text-fg-3'}`} title={h.error ?? undefined}>
                      {h.status !== 'confirmed' ? STATUS_WORD[h.status] : f.coins !== null ? `${compact(f.coins)}${f.ticker ? ` ${f.ticker}` : ''}` : ''}
                    </div>
                  </div>
                </button>
              </li>
            )
          })}
        </ul>
      </Squircle>
      <MorePages state={state} />
      <p className="px-1 pt-3 text-12 leading-4 text-fg-4">{OTHER_APPS}</p>
    </>
  )
}

/** The desktop's History: the designer's table (Coin, Side, Amount, SOL, MC at fill, Status, Time), each row linking to Solscan. */
export function TradeHistoryTable({ address, filter, onOpenCoin }: { address: string | null; filter: HistoryFilter; onOpenCoin: (tokenId: string) => void }) {
  const state = useTradeHistory(address)
  if (state.state !== 'ready' || state.rows.length === 0) return <HistoryNotReady state={state} />
  const rows = state.rows.filter((h) => passes(h, filter))
  const grid = 'grid grid-cols-[minmax(170px,1.25fr)_72px_minmax(116px,0.9fr)_minmax(104px,0.8fr)_minmax(96px,0.75fr)_minmax(90px,0.7fr)_96px] items-center gap-6 xl:gap-8'
  return (
    <>
      <div className={`sticky top-0 z-10 ${grid} bg-canvas/95 px-8 pt-3 pb-3 text-12 text-fg-4 backdrop-blur-sm`}>
        <span>Coin</span>
        <span>Side</span>
        <span className="text-right">Amount</span>
        <span className="text-right">SOL</span>
        <span className="text-right">MC at fill</span>
        <span className="text-right">Status</span>
        <span className="text-right">Time</span>
      </div>
      <ul className="flex flex-col gap-1.5 px-4 pb-2">
        {rows.map((h) => {
          const f = figures(h)
          return (
            <li key={h.signature ?? `${h.at}:${h.kind}`} data-prefetch={h.mint !== null ? prefetchKey('coin', h.mint) : undefined} onClick={() => h.mint !== null && onOpenCoin(h.mint)} className={`rounded-card transition-colors duration-150 hover:bg-surface ${h.mint !== null ? 'cursor-pointer' : ''}`}>
              <div className={`${grid} px-4 py-4 text-12`}>
                <div className="flex min-w-0 items-center gap-3">
                  <TradeFace h={h} token={f.token} size={30} />
                  <span className="truncate text-14 font-medium text-fg">{h.kind === 'transfer' ? (h.to ? `To ${shortAddress(h.to)}` : 'SOL') : f.label}</span>
                </div>
                <span className={`font-medium ${h.kind === 'buy' || h.kind === 'launch' ? 'text-up' : 'text-down'}`}>{SIDE[h.kind]}</span>
                <span className="text-right whitespace-nowrap text-fg-2">{f.coins === null ? '—' : `${compact(f.coins)}${f.ticker ? ` ${f.ticker}` : ''}`}</span>
                <span className="text-right font-medium whitespace-nowrap text-fg">{f.sol === null ? '—' : `${sol(f.sol, 3)} SOL`}</span>
                <span className="text-right whitespace-nowrap text-fg-3">{h.marketCapUsd === null ? '—' : usd(h.marketCapUsd)}</span>
                <span className={`text-right whitespace-nowrap ${h.status === 'failed' ? 'text-down' : 'text-fg-3'}`} title={h.error ?? undefined}>
                  {h.signature ? (
                    <a href={explorerUrl(h.signature)} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()} className="underline-offset-2 hover:text-fg hover:underline">
                      {STATUS_WORD[h.status]}
                    </a>
                  ) : (
                    STATUS_WORD[h.status]
                  )}
                </span>
                <span className="text-right whitespace-nowrap text-fg-4" title={formatTime(new Date(h.at), true)}>
                  {dayAndTime(h.at)}
                </span>
              </div>
            </li>
          )
        })}
      </ul>
      <MorePages state={state} />
      <p className="px-8 pb-6 text-12 leading-4 text-fg-4">{OTHER_APPS}</p>
    </>
  )
}

/** Today: the time; earlier: the day and the time. */
function dayAndTime(at: number): string {
  const d = new Date(at)
  const time = formatTime(d, false)
  return new Date().toDateString() === d.toDateString() ? time : `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${time}`
}
