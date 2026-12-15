/*
 * THE WALLET PAGE: the designer's layout over the member's real wallet. What is held and what it
 * is worth come from the read service (data/live/store.ts `walletRead`); selling, withdrawing,
 * the chart, deposits, the key export, auto-buy and history each go to the module that owns
 * them (features/trading/orders.ts, WalletExtras.tsx, session/autobuy.ts).
 *
 * ★ THIS FILE MOVES NO MONEY ITSELF. A quick sell is `useStore().trade`; a withdrawal is
 * `sendSolFromDialog`. Both end in session/trade.ts, where the rules are.
 * ★ A GAIN IS A NUMBER ONLY WHERE THE COIN WAS BOUGHT IN INSIDOR (see below); everything else
 * that was not read is a dash with its reason.
 * ★ THE AUTO-BUY TAB LISTS NO LOCAL RULES. It says what the service answered: this site does not
 * arm one, so it never draws one as armed.
 */
import { useEffect, useMemo, useState } from 'react'
import { Cancel01Icon, Copy01Icon, Download01Icon, Settings02Icon, Tick01Icon, Upload01Icon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { ChevronRight } from 'lucide-react'
import { toast } from 'sonner'
import { shareHolding } from '@/features/flex/sellShare'
import { useStore } from '@/app/providers/StoreProvider'
import { useNav } from '@/app/router'
import { Change, CoinImage } from '@/components/shared/Avatar'
import { GeckoCredit } from '@/components/shared/GeckoCredit'
import { Sparkline } from '@/components/shared/LineChart'
import { PnlFlexDialog, type FlexCardData } from '@/components/shared/PnlFlexDialog'
import { Button } from '@/components/ui/Button'
import { AssetIcon } from '@/components/ui/Icon'
import { Dialog, Sheet } from '@/components/ui/Overlay'
import { Pills } from '@/components/ui/Pills'
import { EmptyState, LiveNum } from '@/components/ui/Primitives'
import { Spinner } from '@/components/ui/Spinner'
import { Squircle } from '@/components/ui/Squircle'
import { geckoDrewAny, inUsd, live, wantCaps } from '@/data/live'
import { outcomeLine, sendSolFromDialog } from '@/features/trading/orders'
import { SolGlyph } from '@/features/trading/TradePanel'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { cap, compact, multiple, pct, shortAddress, sol, usd } from '@/lib/format'
import { coinService } from '@/services/coinService'
import { tradingService } from '@/services/tradingService'
import { useAutoBuy } from '@/session/autobuy'
import { ADDRESS, SOL_DECIMALS, toBaseUnits } from '@/session/trade'
import { useTradeHistory } from '@/session/tradeHistory'
import { AddressQr, AutoBuyPanel, DEPOSIT_CHAINS, ExportKeyButton, OtherChainDeposit, TradeHistoryList, TradeHistoryTable } from './WalletExtras'
import { AUTO_BUY_OPEN } from '@/lib/features'
import { prefetchKey } from '@/lib/prefetch'

/*
 * A gain is a number only where the coin was bought in Insidor: that is the only cost the read
 * service knows. For anything else the cost is unknown, and the row says nothing about it — the
 * owner (2026-12-11): no "cost not known", no "not bought here". Never 0, never a guess: the
 * cost and gain lines are simply left out, and the amount and value still stand.
 */
const gainWords = (pnl: number | null, pnlPct: number | null, digits = 0) =>
  pnl === null || pnlPct === null ? null : `${pnl >= 0 ? '+' : '-'}${sol(Math.abs(pnl), 2)} SOL (${pct(pnlPct, digits)})`
const gainTone = (pnl: number | null) => (pnl === null ? 'text-fg-3' : pnl >= 0 ? 'text-up' : 'text-down')
/** " · 1.20 in" after the amount when the cost is known; nothing otherwise. */
/**
 * The wallet's own SOL, shown under its coins in the same tile as a coin's logo (CoinImage: same corner
 * radius per size, same inset ring) so the row reads as one more holding. The mark is a local file
 * (public/icons/solana.svg): no logo is fetched at run time for the one asset every wallet holds.
 */
function SolMark({ size }: { size: number }) {
  const r = size <= 20 ? 4 : size <= 40 ? 6 : 8
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-coin bg-black ring-1 ring-inset ring-line"
      style={{ width: size, height: size, borderRadius: r }}
    >
      <img src="/icons/solana.svg" alt="" width={Math.round(size * 0.56)} height={Math.round(size * 0.44)} decoding="async" />
    </span>
  )
}

const paidSuffix = (cost: number | null) => (cost === null ? '' : ` · ${sol(cost, 2)} in`)
/*
 * ★ A HOLDING WITH NO PRICE IS A DASH WITH ITS REASON, NEVER 0 SOL (the owner, 2026-12-13: "you're telling
 * me my xQc bag is worth zero dollars, zero sol"). Its value is null (tradingService), so it has no gain,
 * and the totals it would be part of are dashed too rather than added up without it.
 */
const UNPRICED = 'Price not read yet'
const solText = (v: number | null) => (v === null ? '—' : `${sol(v, 2)} SOL`)
/** Largest first; an unpriced holding last. */
const byValue = (a: number | null, b: number | null) => (a === b ? 0 : a === null ? 1 : b === null ? -1 : b - a)
const noGainToShare = () => toast.info('No gain to share', { id: 'flex', description: "This coin wasn't bought in Insidor, so its cost isn't known.", duration: 2800 })

export function WalletView() {
  const {
    balance,
    balanceRead,
    positions,
    tick,
    signedIn,
    wallet,
    setAuthPrompt,
    trade,
  } = useStore()
  /* The wallet's trades made through Insidor (session/tradeHistory.ts), and the service's answer on auto-buy. */
  const trades = useTradeHistory(signedIn && wallet.readable ? wallet.address : null)
  const autoBuy = useAutoBuy(signedIn && wallet.connected ? wallet.address : null)
  const nav = useNav()
  const isDesktop = useMediaQuery('(min-width: 1024px)')
  const tab = nav.route.walletTab

  const [copied, setCopied] = useState(false)
  const [holdingSort, setHoldingSort] = useState<'value' | 'pnl'>('value')
  const [historyFilter, setHistoryFilter] = useState<'all' | 'buy' | 'sell'>('all')
  const [depositOpen, setDepositOpen] = useState(false)
  const [withdrawOpen, setWithdrawOpen] = useState(false)
  const [sellingKey, setSellingKey] = useState<string | null>(null)
  const [quickSellId, setQuickSellId] = useState<string | null>(null)
  const [activeHoldingId, setActiveHoldingId] = useState<string | null>(null)
  const [flexData, setFlexData] = useState<FlexCardData | null>(null)

  useEffect(() => {
    setQuickSellId(null)
  }, [tab])

  useEffect(() => {
    if (!quickSellId) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setQuickSellId(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [quickSellId])

  const frame =
    'scrollbar-thin flex h-full min-h-0 w-full flex-col overflow-y-auto overscroll-contain bg-canvas lg:overflow-hidden lg:rounded-panel lg:border lg:border-line'

  /* Each holding's cap read live while this screen is open: no feed keeps a held coin fresh (store.ts `wantCaps`). */
  const heldIds = positions.map((p) => p.tokenId).join(',')
  useEffect(() => {
    wantCaps('wallet', heldIds === '' ? [] : heldIds.split(','))
    return () => wantCaps('wallet', [])
  }, [heldIds])

  /* CoinGecko priced SOL or a holding, or drew a held coin's cap (services/read holding-prices.ts, store.ts `geckoDrew`): credited under the holdings. */
  const geckoPriced = live.walletRead?.byMarket === true || geckoDrewAny(positions.map((p) => p.tokenId))

  const rows = useMemo(() => {
    return positions
      .map((p) => {
        const t = coinService.getById(p.tokenId)!
        const v = tradingService.getPositionValueSol(p, t, tick)
        const paid = p.costSol !== null && p.costSol > 0 ? p.costSol : null
        const pnl = paid !== null && v !== null ? v - paid : null
        const pnlPct = paid !== null && v !== null ? ((v - paid) / paid) * 100 : null
        const gainMultiple = paid !== null && v !== null ? v / paid : null
        /* The gain in dollars as the read service worked it out (today's SOL price); null when it gave none. */
        const gainUsd = live.walletRead?.positions.find((x) => x.tokenId === p.tokenId)?.gainUsd ?? null
        return { p, t, v, pnl, pnlPct, gainMultiple, gainUsd }
      })
      .sort((a, b) => (holdingSort === 'value' ? byValue(a.v, b.v) : (b.pnl ?? Number.NEGATIVE_INFINITY) - (a.pnl ?? Number.NEGATIVE_INFINITY)))
  }, [positions, tick, holdingSort])


  /* Coming back with the session: a moment of loading, not a "Connect a wallet" page. A member this
     browser remembers is drawn at once from their address instead (session/session.ts `readAs`). */
  if (signedIn && wallet.restoring && !wallet.readable) {
    return (
      <div className={frame}>
        <div className="flex flex-1 items-center justify-center py-24" aria-busy="true" aria-label="Loading wallet">
          <Spinner size={20} className="text-fg-3" />
        </div>
      </div>
    )
  }

  if (!signedIn || (!wallet.connected && !wallet.readable)) {
    return (
      <div className={frame}>
        <EmptyState
          icon={<AssetIcon name="wallet" size={24} />}
          title={signedIn ? 'Connect a wallet to open Wallet' : 'Log in to open Wallet'}
          body={
            signedIn
              ? 'Deposit SOL and manage live bags with 1-tap sells.'
              : 'Log in and connect a Solana wallet to trade and manage your bags.'
          }
          action={
            <Button variant={signedIn ? 'primary' : 'inverse'} size="md" onClick={() => setAuthPrompt(signedIn ? 'wallet' : 'signin')}>
              {signedIn ? 'Connect wallet' : 'Log in'}
            </Button>
          }
        />
      </div>
    )
  }

  /* Null while any holding is unpriced: a total without it would read as money gone. */
  const holdings = rows.some((r) => r.v === null) ? null : rows.reduce((s, r) => s + (r.v ?? 0), 0)
  /* Cost and gain cover only the coins bought here; a wallet with none has no gain to state. A coin
     bought here whose price is unread leaves the total gain unknown, not smaller. */
  const boughtHere = rows.filter((r) => r.p.costSol !== null && r.p.costSol > 0)
  const bought = rows.filter((r) => r.pnl !== null)
  const cost = bought.length ? bought.reduce((s, r) => s + (r.p.costSol ?? 0), 0) : null
  const totalSol = balanceRead && holdings !== null ? balance + holdings : null
  const totalPnl = cost !== null && bought.length === boughtHere.length ? bought.reduce((s, r) => s + (r.v ?? 0), 0) - cost : null
  const totalPnlPct = cost !== null && cost > 0 && totalPnl !== null ? (totalPnl / cost) * 100 : null
  /* A count only when the service's own list was read; otherwise the tab carries none. */
  const autoBuyCount = autoBuy.access === 'allowed' && autoBuy.on !== null ? autoBuy.on.length : undefined
  const activeHolding = activeHoldingId ? rows.find((r) => r.t.id === activeHoldingId) ?? null : null

  const copyAddress = () => {
    navigator.clipboard?.writeText(wallet.address).catch(() => {})
    setCopied(true)
    toast.info('Deposit address copied', { id: 'copy-deposit', description: shortAddress(wallet.address), duration: 2200 })
    window.setTimeout(() => setCopied(false), 1400)
  }

  const quickSell = async (tokenId: string, frac: number) => {
    const key = `${tokenId}:${frac}`
    if (sellingKey) return
    setSellingKey(key)
    await trade(tokenId, 'sell', frac)
    setSellingKey(null)
    setQuickSellId(null)
    if (frac === 1) setActiveHoldingId(null)
  }

  /*
   * One coin's Share PnL opens the flex card (the owner, 2026-12-10), as a bag still held: what it
   * cost, what it is worth now, the run since the buy. While the card is gathered a toast says so; if
   * it cannot be made (no landed buy in the record, a read failed) the old PnL card opens instead.
   */
  const shareCoin = (mint: string, costSol: number, valueSol: number, capUsd: number | null, fallback: () => void) => {
    toast.info('Making your card', { id: 'flex', duration: 15_000 })
    shareHolding(mint, costSol, valueSol, capUsd).then(
      (ok) => {
        toast.dismiss('flex')
        if (!ok) fallback()
      },
      () => {
        toast.dismiss('flex')
        fallback()
      },
    )
  }

  const openPortfolioShare = () => {
    if (rows.length === 0) return
    if (totalPnl === null || totalPnlPct === null || cost === null) return noGainToShare()
    setFlexData({
      title: 'Open Positions',
      subtitle: `${rows.length} live bags on Solana`,
      pnlSol: totalPnl,
      pnlPct: totalPnlPct,
      entryLabel: 'Cost basis',
      entryValue: `${sol(cost, 2)} SOL`,
      currentLabel: 'Live value',
      currentValue: solText(holdings),
      badge: 'Live Portfolio',
    })
  }

  if (!isDesktop) {
    return (
      <div className="scrollbar-none flex h-full min-h-0 w-full flex-col overflow-y-auto overscroll-contain bg-canvas">
        <div className="mx-auto flex w-full max-w-[560px] flex-col px-5 pt-4 pb-10">
          <div className="flex justify-center">
            <button
              type="button"
              onClick={copyAddress}
              className="inline-flex items-center gap-2 rounded-pill bg-surface px-3.5 py-1.5 text-12 leading-4 text-fg-2 transition-colors active:bg-raised"
            >
              <span className="size-1.5 rounded-full bg-up" />
              <span>{wallet.name}</span>
              <span className="text-fg-5" aria-hidden>
                ·
              </span>
              <span className="text-fg-3">{shortAddress(wallet.address)}</span>
              {copied ? (
                <HugeiconsIcon icon={Tick01Icon} size={13} strokeWidth={1.7} className="shrink-0 text-up" />
              ) : (
                <HugeiconsIcon icon={Copy01Icon} size={13} strokeWidth={1.6} className="shrink-0 text-fg-4" />
              )}
            </button>
          </div>

          <section className="mt-7 flex flex-col items-center text-center">
            <div className="inline-flex items-baseline gap-1.5">
              <span className="text-[44px] leading-none font-normal tracking-[-0.03em] whitespace-nowrap text-fg">
                {sol(totalSol, 2)}
              </span>
              <span className="text-[20px] leading-none font-normal text-fg-3">SOL</span>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              <span className="ios-subhead text-fg-3">
                <LiveNum>{usd(inUsd(totalSol), 2)}</LiveNum>
              </span>
              {rows.length > 0 && totalPnlPct !== null && (
                <span
                  className={`inline-flex items-center rounded-pill px-2.5 py-0.5 text-12 leading-4 font-normal ${
                    totalPnl === null ? 'bg-raised text-fg-3' : totalPnl >= 0 ? 'bg-up-soft text-up' : 'bg-down-soft text-down'
                  }`}
                >
                  {pct(totalPnlPct, 1)}
                </span>
              )}
            </div>
          </section>

          <section className="mx-auto mt-8 grid w-full max-w-[264px] grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => setDepositOpen(true)}
              className="group flex flex-col items-center gap-1.5 transition-transform duration-100 active:scale-[0.93]"
            >
              <span className="flex size-11 items-center justify-center text-fg">
                <HugeiconsIcon icon={Download01Icon} size={23} strokeWidth={1.8} />
              </span>
              <span className="ios-caption-1 font-normal text-fg">Deposit</span>
            </button>

            <button
              type="button"
              onClick={() => setWithdrawOpen(true)}
              className="group flex flex-col items-center gap-1.5 transition-transform duration-100 active:scale-[0.93]"
            >
              <span className="flex size-11 items-center justify-center text-fg">
                <HugeiconsIcon icon={Upload01Icon} size={23} strokeWidth={1.8} />
              </span>
              <span className="ios-caption-1 font-normal text-fg">Withdraw</span>
            </button>

            <button
              type="button"
              disabled={rows.length === 0}
              onClick={openPortfolioShare}
              className="group flex flex-col items-center gap-1.5 transition-transform duration-100 active:scale-[0.93] disabled:opacity-40"
            >
              <span className="flex size-11 items-center justify-center text-fg">
                <AssetIcon name="sharePnl" size={22} />
              </span>
              <span className="ios-caption-1 font-normal text-fg">Share</span>
            </button>
          </section>

          <div className="mt-5 flex justify-center">
            <ExportKeyButton className="ios-footnote text-fg-3 underline-offset-2 transition-colors active:text-fg disabled:opacity-40">
              Export private key
            </ExportKeyButton>
          </div>

          <section className="mt-7">
            <Pills
              contained
              touch
              full
              items={[
                { value: 'holdings', label: 'Holdings', count: rows.length },
                ...(AUTO_BUY_OPEN ? [{ value: 'autobuy' as const, label: 'Auto buy', count: autoBuyCount }] : []),
                { value: 'history', label: 'History', count: trades.state === 'ready' && trades.next === null ? trades.rows.length : undefined },
              ]}
              value={tab}
              onChange={nav.setWalletTab}
            />

            {tab === 'holdings' && (
              <div key="m-holdings" className="mt-5 animate-view-in">
                {rows.length === 0 ? (
                  <EmptyState
                    icon={<AssetIcon name="wallet" size={24} />}
                    title="No open positions"
                    body="Buy any coin from Posts or Narratives and it appears here."
                  />
                ) : (
                  <Squircle cornerRadius={24} cornerSmoothing={0.6} className="overflow-hidden bg-surface">
                    <ul className="divide-y divide-line">
                      {rows.map(({ p, t, v, pnl, pnlPct }) => (
                        <li key={t.id}>
                          <button
                            type="button"
                            onClick={() => setActiveHoldingId(t.id)}
                            className="flex w-full items-center justify-between gap-3.5 px-4 py-4 text-left transition-colors duration-100 active:bg-raised"
                          >
                            <div className="flex min-w-0 items-center gap-3.5">
                              <CoinImage token={t} size={42} />
                              <div className="min-w-0">
                                <div className="ios-callout truncate font-normal text-fg">${t.ticker}</div>
                                <div className="ios-footnote mt-0.5 truncate text-fg-3">
                                  {compact(p.tokens)}{paidSuffix(p.costSol)}
                                </div>
                              </div>
                            </div>

                            <div className="shrink-0 text-right whitespace-nowrap">
                              <div className="ios-callout font-normal text-fg">{solText(v)}</div>
                              {v === null && <div className="ios-footnote mt-0.5 text-fg-3">{UNPRICED}</div>}
                              {gainWords(pnl, pnlPct) !== null && <div className={`ios-footnote mt-0.5 ${gainTone(pnl)}`}>{gainWords(pnl, pnlPct)}</div>}
                            </div>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </Squircle>
                )}
                {balanceRead && (
                  <Squircle cornerRadius={24} cornerSmoothing={0.6} className="mt-3 overflow-hidden bg-surface">
                    <div className="flex items-center justify-between gap-3.5 px-4 py-4">
                      <div className="flex min-w-0 items-center gap-3.5">
                        <SolMark size={42} />
                        <div className="ios-callout truncate font-normal text-fg">SOL</div>
                      </div>
                      <div className="shrink-0 text-right whitespace-nowrap">
                        <div className="ios-callout font-normal text-fg">{sol(balance, 2)} SOL</div>
                        <div className="ios-footnote mt-0.5 text-fg-3"><LiveNum align="right">{usd(inUsd(balance), 2)}</LiveNum></div>
                      </div>
                    </div>
                  </Squircle>
                )}
                {geckoPriced && <GeckoCredit className="mt-3 px-1" />}
              </div>
            )}

            {AUTO_BUY_OPEN && tab === 'autobuy' && (
              <div key="m-autobuy" className="mt-5 animate-view-in">
                <AutoBuyPanel state={autoBuy} />
              </div>
            )}

            {tab === 'history' && (
              <div key="m-history" className="mt-5 animate-view-in">
                <TradeHistoryList address={wallet.readable ? wallet.address : null} filter={historyFilter} onFilter={setHistoryFilter} onOpenCoin={nav.openToken} />
              </div>
            )}
          </section>
        </div>

        <Sheet
          open={!!activeHolding}
          onClose={() => setActiveHoldingId(null)}
          title={
            activeHolding && (
              <span className="flex items-center gap-2.5">
                <CoinImage token={activeHolding.t} size={26} round />
                <span>${activeHolding.t.ticker}</span>
              </span>
            )
          }
        >
          {activeHolding && (
            <div className="flex flex-col gap-6 px-6 pb-[max(32px,env(safe-area-inset-bottom))]">
              <Squircle cornerRadius={24} cornerSmoothing={0.6} className="flex items-baseline justify-between bg-raised px-5 py-4">
                <div>
                  <div className="ios-caption-1 text-fg-3">Position value</div>
                  <div className="ios-title-2 mt-1 font-normal text-fg">{solText(activeHolding.v)}</div>
                  {activeHolding.v === null && <div className="ios-footnote mt-0.5 text-fg-3">{UNPRICED}</div>}
                </div>
                {gainWords(activeHolding.pnl, activeHolding.pnlPct) !== null && (
                  <div className="text-right">
                    <div className="ios-caption-1 text-fg-3">Unrealized PnL</div>
                    <div className={`ios-callout mt-1 font-normal ${gainTone(activeHolding.pnl)}`}>{gainWords(activeHolding.pnl, activeHolding.pnlPct)}</div>
                  </div>
                )}
              </Squircle>

              <div>
                <div className="ios-caption-1 mb-2.5 text-fg-3">Quick sell</div>
                <div className="grid grid-cols-3 gap-2.5">
                  {([0.25, 0.5, 1] as const).map((frac) => {
                    const busy = sellingKey === `${activeHolding.t.id}:${frac}`
                    return (
                      <button
                        key={frac}
                        type="button"
                        disabled={!!sellingKey}
                        onClick={() => quickSell(activeHolding.t.id, frac)}
                        className="ios-callout flex h-12 items-center justify-center rounded-pill bg-raised font-normal text-fg transition-colors active:scale-[0.97] active:bg-down-soft active:text-down disabled:opacity-40"
                      >
                        {busy ? <Spinner size={14} /> : frac === 1 ? 'Sell 100%' : `Sell ${Math.round(frac * 100)}%`}
                      </button>
                    )
                  })}
                </div>
              </div>

              <Button
                size="lg"
                variant="primary"
                full
                icon={<AssetIcon name="walletBuy" size={16} />}
                onClick={() => {
                  const id = activeHolding.t.id
                  setActiveHoldingId(null)
                  nav.openTrade(id, 'buy')
                }}
              >
                Buy more ${activeHolding.t.ticker}
              </Button>

              <Squircle cornerRadius={24} cornerSmoothing={0.6} className="divide-y divide-white/[0.08] overflow-hidden bg-raised">
                <button
                  type="button"
                  onClick={() => {
                    const id = activeHolding.t.id
                    setActiveHoldingId(null)
                    nav.openToken(id)
                  }}
                  className="flex h-14 w-full items-center justify-between px-5 text-left ios-callout text-fg active:bg-raised-hover"
                >
                  <span>View chart & market</span>
                  <ChevronRight className="size-4 text-fg-4" strokeWidth={1.7} />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const { p, t, v, pnl, pnlPct } = activeHolding
                    setActiveHoldingId(null)
                    if (pnl === null || pnlPct === null || v === null) return noGainToShare()
                    shareCoin(t.ca, p.costSol ?? 0, v, coinService.getLiveMcap(t, tick), () =>
                      setFlexData({
                      title: `$${t.ticker}`,
                      subtitle: t.name,
                      pnlSol: pnl,
                      pnlPct,
                      entryLabel: 'Cost basis',
                      entryValue: `${sol(p.costSol, 2)} SOL`,
                      currentLabel: 'Value',
                      currentValue: solText(v),
                      badge: 'Live Position',
                    }),
                    )
                  }}
                  className="flex h-14 w-full items-center justify-between px-5 text-left ios-callout text-fg active:bg-raised-hover"
                >
                  <span>Share PnL card</span>
                  <AssetIcon name="sharePnl" size={16} />
                </button>
              </Squircle>
            </div>
          )}
        </Sheet>

        <DepositDialog
          open={depositOpen}
          mobile
          address={wallet.address}
          walletName={wallet.name}
          onClose={() => setDepositOpen(false)}
        />

        <WithdrawDialog
          open={withdrawOpen}
          mobile
          balance={balance}
          balanceRead={balanceRead}
          ownAddress={wallet.address}
          onClose={() => setWithdrawOpen(false)}
        />

        <PnlFlexDialog data={flexData} onClose={() => setFlexData(null)} />
      </div>
    )
  }

  return (
    <div className={frame}>
      <div className="shrink-0 px-8 pt-7 pb-5">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-24 font-medium leading-none text-fg">Wallet</h1>
            <button
              type="button"
              onClick={copyAddress}
              className="inline-flex items-center gap-2 rounded-pill bg-surface px-3.5 py-2 text-12 leading-4 text-fg-2 transition-colors hover:bg-raised hover:text-fg active:scale-[0.98]"
            >
              <span className="size-1.5 rounded-full bg-up" />
              <span>{wallet.name}</span>
              <span className="text-fg-5" aria-hidden>
                ·
              </span>
              <span className="text-fg-3">{shortAddress(wallet.address)}</span>
              {copied ? (
                <HugeiconsIcon icon={Tick01Icon} size={14} strokeWidth={1.5} className="shrink-0 text-up" />
              ) : (
                <HugeiconsIcon icon={Copy01Icon} size={14} strokeWidth={1.5} className="shrink-0 text-fg-3" />
              )}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3 sm:gap-4">
            <button
              type="button"
              onClick={() => nav.go('settings')}
              title="Execution settings"
              className="inline-flex items-center gap-2 rounded-pill bg-raised px-4 py-2 text-14 leading-5 font-normal text-fg transition-[background-color,transform] duration-150 hover:bg-raised-hover active:scale-[0.98]"
            >
              <HugeiconsIcon icon={Settings02Icon} size={16} strokeWidth={1.5} className="shrink-0" />
              <span>Execution</span>
            </button>
            <ExportKeyButton className="inline-flex items-center gap-2 rounded-pill bg-raised px-4 py-2 text-14 leading-5 font-normal text-fg transition-[background-color,transform] duration-150 hover:bg-raised-hover active:scale-[0.98] disabled:opacity-40">
              <span>Export key</span>
            </ExportKeyButton>
            <button
              type="button"
              onClick={() => setWithdrawOpen(true)}
              className="inline-flex items-center gap-2 rounded-pill bg-raised px-4 py-2 text-14 leading-5 font-normal text-fg transition-[background-color,transform] duration-150 hover:bg-raised-hover active:scale-[0.98]"
            >
              <HugeiconsIcon icon={Upload01Icon} size={16} strokeWidth={1.5} className="shrink-0" />
              <span>Withdraw</span>
            </button>
            <button
              type="button"
              onClick={() => setDepositOpen(true)}
              className="inline-flex items-center gap-2 rounded-pill bg-raised px-4 py-2 text-14 leading-5 font-normal text-fg transition-[background-color,transform] duration-150 hover:bg-raised-hover active:scale-[0.98]"
            >
              <HugeiconsIcon icon={Download01Icon} size={16} strokeWidth={1.5} className="shrink-0" />
              <span>Deposit</span>
            </button>
          </div>
        </header>

        <div className="mt-6 rounded-panel bg-surface">
          <div className="flex flex-row items-end justify-between gap-4 border-b border-line px-6 py-5">
            <div>
              <div className="text-12 leading-4 text-fg-3">Total balance</div>
              <div className="mt-2 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                <span className="inline-flex items-baseline gap-1.5">
                  <span className="text-[36px] leading-none font-medium whitespace-nowrap text-fg">
                    {sol(totalSol, 2)}
                  </span>
                  <span className="text-18 font-normal text-fg-3">SOL</span>
                </span>
                <span className="text-14 text-fg-3">
                  ≈ <LiveNum>{usd(inUsd(totalSol), 2)}</LiveNum>
                </span>
              </div>
            </div>

            {rows.length > 0 && (
              <button
                type="button"
                onClick={openPortfolioShare}
                className="inline-flex items-center gap-2 rounded-pill bg-raised px-4 py-2 text-14 leading-5 font-normal text-fg transition-[background-color,transform] duration-150 hover:bg-raised-hover active:scale-[0.98]"
              >
                <AssetIcon name="sharePnl" size={16} />
                <span>Share PnL</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-4 divide-x divide-line py-5">
            <div className="min-w-0 px-6">
              <div className="text-20 leading-none font-medium whitespace-nowrap text-fg">{balanceRead ? `${sol(balance, 2)} SOL` : '—'}</div>
              <div className="mt-2 truncate text-12 leading-4 text-fg-3">{balanceRead ? `Available · ≈ ${usd(inUsd(balance), 0)}` : 'Balance not read yet'}</div>
            </div>

            <div className="min-w-0 px-6">
              <div className="text-20 leading-none font-medium whitespace-nowrap text-fg">{solText(holdings)}</div>
              <div className="mt-2 truncate text-12 leading-4 text-fg-3">
                {holdings === null ? `In positions · ${UNPRICED}` : `In positions · ${rows.length} ${rows.length === 1 ? 'bag' : 'bags'}`}
              </div>
            </div>

            <div className="min-w-0 px-6">
              <div className="text-20 leading-none font-medium whitespace-nowrap text-fg">{cost === null ? '—' : `${sol(cost, 2)} SOL`}</div>
              <div className="mt-2 truncate text-12 leading-4 text-fg-3">{cost === null ? 'Cost basis · nothing bought here' : 'Cost basis · bought here'}</div>
            </div>

            <div className="min-w-0 px-6">
              <div className={`text-20 leading-none font-medium whitespace-nowrap ${gainTone(totalPnl)}`}>
                {totalPnl === null ? '—' : `${totalPnl >= 0 ? '+' : '-'}${sol(Math.abs(totalPnl), 2)} SOL`}
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-12 leading-4 text-fg-3">
                <span>Unrealized</span>
                <Change value={totalPnlPct} className="text-12" />
              </div>
            </div>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <Pills
            contained
            items={[
              { value: 'holdings', label: 'Holdings', count: rows.length },
              ...(AUTO_BUY_OPEN ? [{ value: 'autobuy' as const, label: 'Auto buy', count: autoBuyCount }] : []),
              { value: 'history', label: 'History', count: trades.state === 'ready' && trades.next === null ? trades.rows.length : undefined },
            ]}
            value={tab}
            onChange={nav.setWalletTab}
          />

          {tab === 'holdings' && rows.length > 1 && (
            <Pills
              items={[
                { value: 'value', label: 'Largest' },
                { value: 'pnl', label: 'Top PnL' },
              ]}
              value={holdingSort}
              onChange={setHoldingSort}
            />
          )}
          {tab === 'history' && trades.state === 'ready' && trades.rows.length > 0 && (
            <Pills
              items={[
                { value: 'all', label: 'All' },
                { value: 'buy', label: 'Buys' },
                { value: 'sell', label: 'Sells' },
              ]}
              value={historyFilter}
              onChange={setHistoryFilter}
            />
          )}
        </div>
      </div>

      <div key={tab} className="scrollbar-thin min-h-0 flex-1 animate-view-in overflow-y-auto">
        {tab === 'holdings' &&
          (rows.length === 0 ? (
            <EmptyState
              icon={<AssetIcon name="wallet" size={24} />}
              title="No open positions"
              body="Buy any coin from Posts or Narratives and it appears here with 1-tap sells."
            />
          ) : (
            <>
              <div className="sticky top-0 z-10 grid grid-cols-[minmax(170px,1.25fr)_110px_minmax(130px,0.9fr)_minmax(130px,0.9fr)_196px] items-center gap-6 bg-canvas/95 px-8 pt-3 pb-3 text-12 text-fg-4 backdrop-blur-sm xl:gap-8">
                <span>Coin</span>
                <span>Trend</span>
                <span className="text-right">Value</span>
                <span className="text-right">Unrealized PnL</span>
                <span className="text-right" aria-hidden />
              </div>

              <ul className="flex flex-col gap-1.5 px-4 pb-6">
                {rows.map(({ p, t, v, pnl, pnlPct, gainMultiple, gainUsd }) => {
                  const liveMcap = coinService.getLiveMcap(t, tick)
                  const isQuickSelling = quickSellId === t.id
                  const openShare = () =>
                    pnl === null || pnlPct === null || v === null ? noGainToShare() : shareCoin(t.ca, p.costSol ?? 0, v, liveMcap, () => setFlexData({
                      title: `$${t.ticker}`,
                      subtitle: t.name,
                      pnlSol: pnl,
                      pnlPct,
                      entryLabel: 'Cost basis',
                      entryValue: `${sol(p.costSol, 2)} SOL`,
                      currentLabel: 'Value',
                      currentValue: solText(v),
                      badge: 'Live Position',
                    }))
                  return (
                    <li
                      key={t.id}
                      data-prefetch={prefetchKey('coin', t.id)} onClick={() => nav.openToken(t.id)}
                      className="group cursor-pointer rounded-card transition-colors duration-100 hover:bg-surface"
                    >
                      <div className="grid grid-cols-[minmax(170px,1.25fr)_110px_minmax(130px,0.9fr)_minmax(130px,0.9fr)_196px] items-center gap-6 px-4 py-4 xl:gap-8">
                        <div className="flex min-w-0 items-center gap-3.5">
                          <CoinImage token={t} size={40} />
                          <div className="flex min-w-0 flex-col gap-1.5">
                            <span className="truncate text-14 font-medium leading-4 text-fg">${t.ticker}</span>
                            <span className="truncate text-12 leading-4 text-fg-3">
                              {compact(p.tokens)} · {cap(liveMcap)} MC
                            </span>
                          </div>
                        </div>

                        <div>
                        </div>

                        <div className="text-right whitespace-nowrap">
                          <div className="text-14 font-medium leading-4 text-fg">{solText(v)}</div>
                          <div className="mt-1.5 text-12 leading-4 text-fg-4">
                            {v === null ? `${UNPRICED}${paidSuffix(p.costSol)}` : <><LiveNum align="right">{`≈ ${usd(inUsd(v), 0)}`}</LiveNum>{paidSuffix(p.costSol)}</>}
                          </div>
                        </div>

                        <div className={`text-right whitespace-nowrap ${gainTone(pnl)}`}>
                          {pnl !== null && pnlPct !== null && gainMultiple !== null && (
                            <>
                              <div className="text-14 font-medium leading-4">{`${pnl >= 0 ? '+' : '-'}${sol(Math.abs(pnl), 2)} SOL`}</div>
                              <div className="mt-1.5 text-12 leading-4">
                                {gainMultiple >= 2 ? multiple(gainMultiple) : pct(pnlPct, 1)}
                                {gainUsd !== null && ` · ${gainUsd >= 0 ? '+' : '-'}${usd(Math.abs(gainUsd), 2)}`}
                              </div>
                            </>
                          )}
                        </div>

                        <div className="flex h-8 items-center justify-end gap-2" onClick={(e) => e.stopPropagation()}>
                          {isQuickSelling ? (
                            <>
                              <div className="inline-flex animate-fade-in items-center gap-0.5 rounded-pill bg-raised p-0.5">
                                {([0.25, 0.5, 1] as const).map((frac) => {
                                  const busy = sellingKey === `${t.id}:${frac}`
                                  return (
                                    <button
                                      key={frac}
                                      type="button"
                                      disabled={!!sellingKey}
                                      onClick={() => quickSell(t.id, frac)}
                                      className={`inline-flex h-7 min-w-[44px] items-center justify-center rounded-pill px-2.5 text-12 font-medium transition-colors duration-150 hover:bg-down-soft hover:text-down ${
                                        busy ? 'bg-down-soft text-down' : 'text-fg-2 disabled:opacity-40'
                                      }`}
                                    >
                                      {busy ? <Spinner size={12} /> : `${Math.round(frac * 100)}%`}
                                    </button>
                                  )
                                })}
                              </div>
                              <button
                                type="button"
                                aria-label="Cancel quick sell"
                                onClick={() => setQuickSellId(null)}
                                className="flex size-8 shrink-0 items-center justify-center rounded-full text-fg-3 transition-colors hover:bg-raised hover:text-fg"
                              >
                                <HugeiconsIcon icon={Cancel01Icon} size={14} strokeWidth={1.5} />
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                aria-label={`Share ${t.ticker} PnL`}
                                title="Share PnL"
                                onClick={openShare}
                                className="flex size-8 shrink-0 items-center justify-center rounded-full text-fg-4 opacity-0 transition-[opacity,background-color,color] duration-150 group-hover:opacity-100 hover:bg-raised hover:text-fg focus-visible:opacity-100"
                              >
                                <AssetIcon name="sharePnl" size={16} />
                              </button>
                              <button
                                type="button"
                                onClick={() => setQuickSellId(t.id)}
                                className="inline-flex h-8 shrink-0 items-center justify-center rounded-pill bg-raised px-3.5 text-12 font-medium text-fg-2 transition-[background-color,color,transform] duration-150 hover:bg-raised-hover hover:text-fg active:scale-[0.97]"
                              >
                                Sell
                              </button>
                              <Button
                                size="sm"
                                variant="primary"
                                className="h-8 px-3.5 py-0"
                                onClick={() => nav.openTrade(t.id, 'buy')}
                              >
                                Buy
                              </Button>
                            </>
                          )}
                        </div>
                      </div>
                    </li>
                  )
                })}
              </ul>
            </>
          ))}
        {tab === 'holdings' && balanceRead && (
          <div className="px-4 pb-6">
            <div className="grid grid-cols-[minmax(170px,1.25fr)_110px_minmax(130px,0.9fr)_minmax(130px,0.9fr)_196px] items-center gap-6 rounded-card bg-surface px-4 py-4 xl:gap-8">
              <div className="flex min-w-0 items-center gap-3.5">
                <SolMark size={40} />
                <span className="truncate text-14 font-medium leading-4 text-fg">SOL</span>
              </div>
              <div />
              <div className="text-right whitespace-nowrap">
                <div className="text-14 font-medium leading-4 text-fg">{sol(balance, 2)} SOL</div>
                <div className="mt-1.5 text-12 leading-4 text-fg-4"><LiveNum align="right">{`≈ ${usd(inUsd(balance), 2)}`}</LiveNum></div>
              </div>
              <div />
              <div />
            </div>
          </div>
        )}
        {tab === 'holdings' && geckoPriced && <GeckoCredit className="px-8 pb-6" />}

        {AUTO_BUY_OPEN && tab === 'autobuy' && <AutoBuyPanel state={autoBuy} />}

        {tab === 'history' && <TradeHistoryTable address={wallet.readable ? wallet.address : null} filter={historyFilter} onOpenCoin={nav.openToken} />}
      </div>

      <DepositDialog
        open={depositOpen}
        address={wallet.address}
        walletName={wallet.name}
        onClose={() => setDepositOpen(false)}
      />

      <WithdrawDialog
        open={withdrawOpen}
        balance={balance}
        balanceRead={balanceRead}
        ownAddress={wallet.address}
        onClose={() => setWithdrawOpen(false)}
      />

      <PnlFlexDialog data={flexData} onClose={() => setFlexData(null)} />
    </div>
  )
}

function DepositDialog({
  open,
  mobile,
  address,
  walletName,
  onClose,
}: {
  open: boolean
  mobile?: boolean
  address: string
  walletName: string
  onClose: () => void
}) {
  const [copied, setCopied] = useState(false)
  /* Solana is the wallet's own address and asks no one; every other chain is an address the read service gives. */
  const [chainId, setChainId] = useState<(typeof DEPOSIT_CHAINS)[number]['id']>('sol')
  const chain = DEPOSIT_CHAINS.find((c) => c.id === chainId) ?? DEPOSIT_CHAINS[0]

  const copy = () => {
    navigator.clipboard?.writeText(address).catch(() => {})
    setCopied(true)
    toast.info('Solana address copied', { id: 'deposit-copy', duration: 2000 })
    window.setTimeout(() => setCopied(false), 1500)
  }

  const body = (
    <div className={`px-6 ${mobile ? 'pb-[max(32px,env(safe-area-inset-bottom))]' : 'pb-6'}`}>
      <div className="scrollbar-none -mx-1 mb-5 flex gap-1.5 overflow-x-auto px-1">
        {DEPOSIT_CHAINS.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => setChainId(c.id)}
            className={`shrink-0 rounded-pill px-3 py-1.5 text-12 leading-4 whitespace-nowrap transition-colors ${
              c.id === chainId ? 'bg-line-strong text-fg' : 'bg-raised text-fg-3 hover:text-fg'
            }`}
          >
            {c.name}
          </button>
        ))}
      </div>

      {chain.id !== 'sol' ? (
        open && <OtherChainDeposit key={chain.id} walletAddress={address} chain={chain} />
      ) : (
        <>
          <Squircle
            cornerRadius={24}
            desktopCornerRadius={16}
            cornerSmoothing={0.6}
            className="flex flex-col items-center bg-raised/60 px-6 py-7 text-center"
          >
            <AddressQr text={address} label="Solana deposit address" />
            <div className="mt-5 inline-flex items-center gap-1.5 rounded-pill bg-surface px-3.5 py-1.5 text-12 text-fg-3">
              <span className="size-1.5 rounded-full bg-up" />
              <span>Solana Mainnet · {walletName}</span>
            </div>
          </Squircle>

          <Squircle cornerRadius={24} desktopCornerRadius={12} cornerSmoothing={0.6} wrapperClassName="mt-5" className="overflow-hidden">
            <button
              type="button"
              onClick={copy}
              className="flex w-full items-center justify-between gap-3 bg-raised px-5 py-4 text-left transition-colors hover:bg-raised-hover"
            >
              <span className="truncate text-12 font-normal text-fg lg:font-medium">{address}</span>
              <span className="inline-flex shrink-0 items-center gap-1.5 text-12 text-fg-2">
                {copied ? (
                  <HugeiconsIcon icon={Tick01Icon} size={15} strokeWidth={1.5} className="text-up" />
                ) : (
                  <HugeiconsIcon icon={Copy01Icon} size={15} strokeWidth={1.5} />
                )}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </span>
            </button>
          </Squircle>
        </>
      )}
    </div>
  )

  if (mobile) {
    return (
      <Sheet open={open} onClose={onClose} title="Deposit">
        {body}
      </Sheet>
    )
  }

  return (
    <Dialog open={open} onClose={onClose} width={440} title="Deposit">
      {body}
    </Dialog>
  )
}

/* Left in the wallet by "Max" so the network's fee can still be paid: a send of every last lamport cannot land. */
const MAX_KEEPS_SOL = 0.001

/*
 * Withdraw: SOL to a Solana address, through the same build → simulate → sign → send as a trade
 * (features/trading/orders.ts `sendSolFromDialog`, the phone's SendSheet). The amount goes as the
 * text that was typed, so no float is involved. The dialog stays open until the send answers and
 * says what happened; it closes by itself only when the network took it.
 */
function WithdrawDialog({
  open,
  mobile,
  balance,
  balanceRead,
  ownAddress,
  onClose,
}: {
  open: boolean
  mobile?: boolean
  balance: number
  /** False until the SOL balance has been read: then no amount is called too much here; the service's check decides. */
  balanceRead: boolean
  ownAddress: string
  onClose: () => void
}) {
  const [recipient, setRecipient] = useState('')
  const [amount, setAmount] = useState('')
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  const parsed = parseFloat(amount) || 0
  const lamports = toBaseUnits(amount, SOL_DECIMALS)
  const to = recipient.trim()
  /* The trade service's own shape for an address, and never a send to yourself (it refuses both). */
  const addressOk = ADDRESS.test(to) && to !== ownAddress
  const tooMuch = balanceRead && parsed > balance
  const valid = lamports !== null && addressOk && !tooMuch

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!valid || busy) return
    setBusy(true)
    setSaid(null)
    const outcome = await sendSolFromDialog(amount, to)
    setBusy(false)
    if (outcome.kind === 'sent') {
      setAmount('')
      setRecipient('')
      onClose()
      return
    }
    setSaid(outcomeLine(outcome))
  }

  const body = (
    <form onSubmit={handleSubmit} className={`flex flex-col gap-6 px-6 ${mobile ? 'pb-[max(32px,env(safe-area-inset-bottom))]' : 'pb-6'}`}>
      <label className="flex flex-col gap-2.5">
        <span className="text-12 text-fg-3">Recipient Solana address</span>
        <Squircle cornerRadius={24} desktopCornerRadius={12} cornerSmoothing={0.6} className="overflow-hidden bg-raised">
          <input
            value={recipient}
            onChange={(e) => {
              setRecipient(e.target.value)
              setSaid(null)
            }}
            placeholder="Paste SOL address (e.g. 7xKp...9vRm)"
            className="h-12 w-full bg-transparent px-5 text-[16px] text-fg outline-none placeholder:text-fg-4 lg:h-11 lg:px-3.5 lg:text-14"
          />
        </Squircle>
        {to !== '' && !addressOk && (
          <span className="text-12 text-down">{to === ownAddress ? 'That is this wallet\'s own address.' : 'That is not a Solana address.'}</span>
        )}
      </label>

      <div>
        <div className="flex items-center justify-between text-12 text-fg-3">
          <span>Amount</span>
          <span>{balanceRead ? `${sol(balance, 2)} SOL available` : '— balance not read yet'}</span>
        </div>
        <Squircle
          cornerRadius={24}
          desktopCornerRadius={12}
          cornerSmoothing={0.6}
          wrapperClassName="mt-2.5"
          className={`flex items-center gap-3 bg-raised px-5 py-4 ${tooMuch ? 'text-down' : 'text-fg'}`}
        >
          <input
            inputMode="decimal"
            value={amount}
            onChange={(e) => {
              const cleaned = e.target.value.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1')
              const [whole, frac] = cleaned.split('.')
              setAmount(frac === undefined ? cleaned : `${whole}.${frac.slice(0, SOL_DECIMALS)}`)
              setSaid(null)
            }}
            placeholder="0.00"
            className="min-w-0 flex-1 bg-transparent text-20 font-normal outline-none placeholder:text-fg-4 lg:font-medium"
          />
          <span className="inline-flex shrink-0 items-center gap-2 rounded-pill bg-raised-hover px-3 py-2 text-12 leading-4 font-normal whitespace-nowrap text-fg lg:font-medium">
            <SolGlyph size={20} />
            <span>SOL</span>
          </span>
        </Squircle>
        {balanceRead && (
          <div className="mt-3.5 grid grid-cols-4 gap-2">
            {[0.25, 0.5, 0.75, 1].map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => {
                  const share = f === 1 ? Math.max(0, balance - MAX_KEEPS_SOL) : balance * f
                  setAmount(String(Math.floor(share * 10_000) / 10_000))
                  setSaid(null)
                }}
                className="h-10 rounded-pill bg-raised text-12 text-fg-2 transition-colors hover:bg-raised-hover hover:text-fg active:scale-[0.97]"
              >
                {f === 1 ? 'Max' : `${Math.round(f * 100)}%`}
              </button>
            ))}
          </div>
        )}
      </div>

      {said !== null && <p className="text-center text-12 leading-4 text-down">{said}</p>}

      <Button
        type="submit"
        variant="inverse"
        size="lg"
        full
        loading={busy}
        disabled={!valid && !busy}
        className="mt-2 h-12 py-0 font-normal lg:font-medium"
      >
        {busy ? 'Checking the send…' : `Send ${lamports !== null ? `${amount} SOL` : 'SOL'}`}
      </Button>
    </form>
  )

  if (mobile) {
    return (
      <Sheet open={open} onClose={onClose} title="Withdraw SOL">
        {body}
      </Sheet>
    )
  }

  return (
    <Dialog open={open} onClose={onClose} width={440} title="Withdraw SOL">
      {body}
    </Dialog>
  )
}
