/*
 * THE TRADE PANEL: the designer's Buy / Sell ticket, on the trade service's real quote.
 *
 * It draws; it decides nothing about money. What it shows under "You receive", the price impact,
 * the bound and the fee are the service's quote and limits (useTicket.ts), and Confirm hands
 * that same quote to be built, simulated, signed and sent (orders.ts → session/trade.ts). The
 * phone's OrderSheet.tsx is the model for every state and sentence here.
 *
 * ★ THE BUTTON TRADES THE QUOTE ON SCREEN OR NOTHING. With no quote (not asked yet, asking,
 * refused, signed out) there is no confirm, and the reason is said in its place.
 * ★ "NOT READ" IS SAID, NEVER DRAWN AS A NUMBER: a holding that could not be read, a balance not
 * read yet and a price not quoted are each a dash with their reason.
 * ★ SLIPPAGE IS A PERCENT HERE AND BASIS POINTS ON THE WIRE; the percent shown is the one that
 * will be sent, after the service's own maximum is applied.
 * ★ NOTHING SAYS "BOUGHT". After a send the button reads "Sent"; the holding changes when the
 * wallet is read again.
 *
 * Removed from the designer's panel because they were not facts: the locally worked-out estimate,
 * the fixed "0.5%" platform fee (the service reports its own), and the priority-fee row (the
 * service builds the transaction; a preference here does not change it).
 */
import { useEffect, useRef, useState } from 'react'
import { ArrowDown, Check, ChevronDown } from 'lucide-react'
import { useStore } from '@/app/providers/StoreProvider'
import { CoinImage } from '@/components/shared/Avatar'
import { CoinStatus } from '@/components/shared/CoinBadges'
import { Button } from '@/components/ui/Button'
import { AssetIcon } from '@/components/ui/Icon'
import { Pills } from '@/components/ui/Pills'
import { Squircle } from '@/components/ui/Squircle'
import { inUsd, live } from '@/data/live'
import { compact, price, sol, usd } from '@/lib/format'
import { coinService } from '@/services/coinService'
import { COIN_DECIMALS, IMPACT_BLOCK_PCT, SOL_DECIMALS, balanceLamports, fromBaseUnits, impactPercent, largestBuy, solText } from '@/session/trade'
import type { Token } from '@/types/domain'
import { confirmFromPanel, outcomeLine } from './orders'
import { useTicket } from './useTicket'

export function SolGlyph({ size = 18 }: { size?: number }) {
  return (
    <span className="inline-flex shrink-0 items-center justify-center rounded-full bg-surface text-fg" style={{ width: size, height: size }}>
      <svg viewBox="0 0 24 24" width={size * 0.55} height={size * 0.55} fill="currentColor" aria-hidden>
        <path d="M6.2 16.3a.7.7 0 0 1 .5-.2h15c.3 0 .5.4.3.6l-3 3a.7.7 0 0 1-.5.3h-15c-.3 0-.5-.4-.3-.7l3-3Zm0-12.6a.7.7 0 0 1 .5-.2h15c.3 0 .5.4.3.6l-3 3a.7.7 0 0 1-.5.2h-15c-.3 0-.5-.3-.3-.6l3-3Zm12.3 6.2a.7.7 0 0 0-.5-.2H3c-.3 0-.5.4-.3.7l3 3c.1.1.3.2.5.2h15c.3 0 .5-.4.3-.7l-3-3Z" />
      </svg>
    </span>
  )
}

const BUY_PRESETS = [0.1, 0.25, 0.5, 1]
const SELL_PRESETS = [0.25, 0.5, 0.75, 1]
/** Slippage offered, in percent: the phone's 1, 3, 5 and 10, cut at the service's maximum. */
const SLIPPAGE_CHOICES = [1, 3, 5, 10]
const DASH = '—'

export function TradePanel({
  token,
  initialSide = 'buy',
  surface = 'surface',
  onDone,
}: {
  token: Token
  initialSide?: 'buy' | 'sell'
  surface?: 'canvas' | 'surface'
  onDone?: () => void
}) {
  const { balance, balanceRead, prefs, wallet, signedIn, setAuthPrompt } = useStore()
  const [side, setSide] = useState<'buy' | 'sell'>(initialSide)
  const [amount, setAmount] = useState(String(prefs.quickBuy))
  const [fraction, setFraction] = useState(0.5)
  const [details, setDetails] = useState(false)
  const [slippage, setSlippage] = useState(prefs.slippage)
  const [state, setState] = useState<'idle' | 'pending' | 'success'>('idle')
  /* What the last confirm came to, when it was not a send: the reason, in words. */
  const [said, setSaid] = useState<{ line: string; bad: boolean } | null>(null)
  const kind = coinService.getKind(token)
  const connected = signedIn && wallet.connected
  const account = connected ? wallet.address : null
  const ticket = useTicket({ mint: token.id, side, solText: amount, fraction, slippagePercent: slippage, account })
  const alive = useRef(true)
  useEffect(() => () => void (alive.current = false), [])

  useEffect(() => {
    if (state !== 'success' || onDone) return
    const t = window.setTimeout(() => setState('idle'), 1500)
    return () => window.clearTimeout(t)
  }, [state, onDone])

  const held = ticket.held !== 'loading' ? ticket.held : null
  /* The coin's decimals: the holding's own when read, else the wallet read's, else the launchpad's six. */
  const decimals = held?.decimals ?? live.walletRead?.positions.find((p) => p.tokenId === token.id)?.decimals ?? COIN_DECIMALS
  const coins = (units: bigint | string) => Number(fromBaseUnits(units.toString(), decimals))
  const quote = ticket.quoted.kind === 'quote' ? ticket.quoted.quote : null
  const impact = quote === null ? null : impactPercent(quote)
  const impactBlocked = impact !== null && Math.abs(impact) >= IMPACT_BLOCK_PCT
  const solHeld = balanceRead ? balanceLamports(balance) : null
  const buying = side === 'buy'
  const insufficient = buying && ticket.amount !== null && solHeld !== null && ticket.amount > solHeld
  const top = buying && ticket.limits !== null && ticket.slippageBps !== null ? largestBuy(ticket.limits, ticket.slippageBps) : null
  const overCap = buying && ticket.amount !== null && top !== null && ticket.amount > top
  const closed = ticket.venue === 'none' ? "Can't be traded right now" : ticket.venue === 'unavailable' ? "Trading isn't available just now" : null
  const slippageShown = ticket.slippageBps === null ? null : ticket.slippageBps / 100
  const choices = ticket.limits === null ? [] : [...new Set([...SLIPPAGE_CHOICES.filter((c) => c * 100 <= ticket.limits!.maxSlippageBps), ...(slippageShown === null ? [] : [slippageShown])])].sort((a, b) => a - b)

  const outNumber = quote === null ? null : buying ? coins(quote.outAmount) : Number(fromBaseUnits(quote.outAmount, SOL_DECIMALS))
  const outUsd = outNumber === null ? null : buying ? (token.price === null ? null : outNumber * token.price) : inUsd(outNumber)

  /* Why there is no confirm right now, most useful first (the phone's order). */
  const why: string | null = !connected
    ? 'Log in to get a price'
    : closed !== null
      ? closed
      : ticket.venue === 'loading'
        ? 'Checking where it trades'
        : ticket.limits === null
          ? "The trade limits couldn't be read"
          : !buying && ticket.held === 'loading'
            ? 'Reading your holding'
            : !buying && ticket.held === null
              ? "Your holding couldn't be read"
              : !buying && held !== null && held.amount === 0n
                ? `No $${token.ticker} to sell`
                : ticket.amount === null
                  ? buying && amount.trim() !== '' ? 'That is not an amount' : 'Enter an amount'
                  : overCap && top !== null
                    ? `At most ${solText(top)} SOL a buy at this slippage`
                    : insufficient
                      ? 'More SOL than your wallet holds'
                      : ticket.quoted.kind === 'asking'
                        ? 'Getting a price'
                        : ticket.quoted.kind === 'refused'
                          ? ticket.quoted.why
                          : impactBlocked && impact !== null
                            ? `Price impact is ${Math.abs(impact).toFixed(1)}%, too high to place`
                            : null

  const switchSide = (next: 'buy' | 'sell') => {
    setSide(next)
    setState('idle')
    setSaid(null)
  }

  const submit = async () => {
    /* Only from rest: not while one is being checked, and not on the "Sent" that follows one. */
    if (quote === null || why !== null || state !== 'idle') return
    setState('pending')
    setSaid(null)
    const outcome = await confirmFromPanel(token.id, quote, decimals)
    if (!alive.current) return
    if (outcome.kind === 'sent') {
      setState('success')
      /* The holding and the price are read again once the send has had time to land. */
      for (const ms of [2_500, 9_000]) window.setTimeout(() => alive.current && ticket.again(), ms)
      if (onDone) window.setTimeout(() => onDone(), 480)
      return
    }
    setState('idle')
    setSaid({ line: outcomeLine(outcome), bad: outcome.kind !== 'refused' && outcome.kind !== 'busy' })
  }

  const box = 'bg-raised p-5'
  const ringBorder = surface === 'canvas' ? 'border-canvas' : 'border-surface'

  return (
    <div className="flex flex-col">
      <div className="flex items-center justify-between gap-3">
        <Pills
          contained
          surface={surface === 'surface' ? 'canvas' : 'surface'}
          items={[
            { value: 'buy', label: 'Buy' },
            { value: 'sell', label: 'Sell' },
          ]}
          value={side}
          onChange={switchSide}
        />
      </div>

      {kind !== 'matched' && (
        <div className="mt-3.5 flex items-center gap-2 text-12 leading-4 text-fg-3">
          <CoinStatus kind={kind === 'story' ? 'story' : 'unverified'} />
          <span className="text-fg-5" aria-hidden>
            ·
          </span>
          <span>{kind === 'story' ? 'Linked to a narrative, not one post' : 'Not linked to any post'}</span>
        </div>
      )}

      <Squircle cornerRadius={24} desktopCornerRadius={12} cornerSmoothing={0.6} wrapperClassName="mt-5" className={box}>
        <div className="ios-footnote flex items-center justify-between text-fg-3 lg:text-12 lg:leading-4 lg:tracking-normal">
          <span>{buying ? 'You pay' : 'You sell'}</span>
          <button
            type="button"
            onClick={() => {
              if (buying) {
                if (balanceRead) setAmount(String(Math.max(0, Math.floor((balance - 0.01) * 100) / 100)))
              } else setFraction(1)
              setSaid(null)
            }}
            className="flex items-center gap-1.5 whitespace-nowrap text-fg-3 tabular-nums transition-colors hover:text-fg"
            title="Use max balance"
          >
            <AssetIcon name="wallet" size={14} className="opacity-65" />
            {buying
              ? balanceRead ? `${sol(balance)} SOL` : `${DASH} SOL not read`
              : !connected
                ? `${DASH} ${token.ticker}`
                : ticket.held === 'loading'
                  ? `reading ${token.ticker}`
                  : held === null
                    ? `${DASH} ${token.ticker} not read`
                    : `${compact(coins(held.amount))} ${token.ticker}`}
          </button>
        </div>
        <div className="mt-3 flex items-center gap-3 lg:mt-3.5">
          {buying ? (
            <input
              inputMode="decimal"
              value={amount}
              onChange={(e) => {
                const cleaned = e.target.value.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1')
                /* Nine places at most: a lamport is the smallest amount there is. */
                const [whole, frac] = cleaned.split('.')
                setAmount(frac === undefined ? cleaned : `${whole}.${frac.slice(0, SOL_DECIMALS)}`)
                setSaid(null)
              }}
              aria-label="Amount in SOL"
              className={`ios-title-1 min-w-0 flex-1 bg-transparent font-normal tabular-nums outline-none focus:outline-none focus-visible:outline-none lg:text-24 lg:leading-none lg:font-medium lg:tracking-normal ${
                insufficient || overCap ? 'text-down' : 'text-fg'
              }`}
            />
          ) : (
            <span className={`ios-title-1 min-w-0 flex-1 truncate font-normal tabular-nums lg:text-24 lg:leading-none lg:font-medium lg:tracking-normal ${ticket.amount !== null ? 'text-fg' : 'text-fg-3'}`}>
              {ticket.amount !== null ? compact(coins(ticket.amount), 2) : DASH}
            </span>
          )}
          <span className="inline-flex shrink-0 items-center gap-2 rounded-pill bg-raised-hover px-3 py-2 text-12 leading-4 font-normal whitespace-nowrap text-fg lg:font-medium">
            {buying ? <SolGlyph size={20} /> : <CoinImage token={token} size={20} round />}
            <span>{buying ? 'SOL' : `$${token.ticker}`}</span>
          </span>
        </div>
        <div className="mt-4 grid grid-cols-4 gap-2">
          {(buying ? BUY_PRESETS : SELL_PRESETS).map((p, idx) => {
            const active = buying ? amount === String(p) : fraction === p
            return (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  if (buying) setAmount(String(p))
                  else setFraction(p)
                  setSaid(null)
                }}
                className={`ios-footnote rounded-pill py-2.5 font-normal tabular-nums transition-[background-color,color,transform] duration-150 active:scale-[0.97] lg:text-12 lg:leading-4 lg:tracking-normal ${
                  active ? 'bg-line-strong text-fg lg:font-medium' : 'bg-surface text-fg-2 hover:bg-raised-hover hover:text-fg'
                }`}
              >
                {buying ? p : p === 1 ? 'Max' : `${p * 100}%`}
              </button>
            )
          })}
        </div>
      </Squircle>

      <div className="relative z-10 -my-3.5 flex justify-center">
        <button
          type="button"
          aria-label="Switch buy and sell"
          onClick={() => switchSide(buying ? 'sell' : 'buy')}
          className={`flex size-9 items-center justify-center rounded-full border-[3px] ${ringBorder} bg-raised text-fg-3 transition-[background-color,color,transform] duration-150 hover:bg-raised-hover hover:text-fg active:scale-[0.94]`}
        >
          <ArrowDown className={`size-3.5 transition-transform duration-200 ${side === 'sell' ? 'rotate-180' : ''}`} strokeWidth={1.6} />
        </button>
      </div>

      <Squircle cornerRadius={24} desktopCornerRadius={12} cornerSmoothing={0.6} className={box}>
        <div className="ios-footnote text-fg-3 lg:text-12 lg:leading-4 lg:tracking-normal">You receive (quoted)</div>
        <div className="mt-3 flex items-center gap-3 lg:mt-3.5">
          <span className={`ios-title-1 min-w-0 flex-1 truncate font-normal tabular-nums lg:text-24 lg:leading-none lg:font-medium lg:tracking-normal ${outNumber === null ? 'text-fg-3' : 'text-fg'}`}>
            {outNumber === null ? DASH : buying ? compact(outNumber, 2) : sol(outNumber, 4)}
          </span>
          <span className="inline-flex shrink-0 items-center gap-2 rounded-pill bg-raised-hover px-3 py-2 text-12 leading-4 font-normal whitespace-nowrap text-fg lg:font-medium">
            {buying ? <CoinImage token={token} size={20} round /> : <SolGlyph size={20} />}
            <span>{buying ? `$${token.ticker}` : 'SOL'}</span>
          </span>
        </div>
        <div className={`ios-footnote mt-2 text-fg-3 tabular-nums lg:mt-2.5 lg:text-12 lg:leading-4 lg:tracking-normal ${ticket.quoted.kind === 'refused' && connected ? 'text-down' : ''}`}>
          {quote !== null ? `≈ ${usd(outUsd, 2)}` : `${DASH} ${why ?? 'no price yet'}`}
        </div>
      </Squircle>

      {!connected && wallet.restoring ? (
        <Button variant="primary" size="lg" className="mt-6" full disabled>
          Loading your wallet…
        </Button>
      ) : !connected ? (
        <Button variant="primary" size="lg" className="mt-6" full onClick={() => setAuthPrompt(signedIn ? 'wallet' : 'signin')}>
          {signedIn ? 'Connect wallet to trade' : 'Log in to trade'}
        </Button>
      ) : (
        <Button
          variant={buying ? 'primary' : 'inverse'}
          size="lg"
          className="mt-6"
          full
          loading={state === 'pending'}
          icon={state === 'success' ? <Check className="size-4" strokeWidth={2} /> : undefined}
          disabled={state !== 'pending' && state !== 'success' && (quote === null || why !== null)}
          onClick={submit}
        >
          {state === 'pending'
            ? 'Checking the trade…'
            : state === 'success'
              ? 'Sent'
              : why !== null
                ? insufficient ? 'Insufficient SOL' : why.length <= 34 ? why : 'No price'
                : buying
                  ? `Buy $${token.ticker}`
                  : `Sell $${token.ticker}`}
        </Button>
      )}

      {said !== null && <p className={`pt-3 text-center text-12 ${said.bad ? 'text-down' : 'text-fg-3'}`}>{said.line}</p>}

      <button
        type="button"
        onClick={() => setDetails((d) => !d)}
        aria-expanded={details}
        className="mt-4 flex items-center justify-between py-1 text-12 leading-4 text-fg-3 transition-colors hover:text-fg"
      >
        <span className="whitespace-nowrap tabular-nums">
          1 ${token.ticker} = {price(token.price)}
        </span>
        <span className="flex items-center gap-1">
          Details
          <ChevronDown className={`size-3.5 transition-transform duration-150 ${details ? 'rotate-180' : ''}`} strokeWidth={1.5} />
        </span>
      </button>

      {details && (
        <dl className="flex animate-fade-in flex-col gap-3 pt-3 text-12 tabular-nums">
          <Row
            label="Price impact"
            value={
              quote === null ? (
                <span className="text-fg-3">{DASH} no quote</span>
              ) : impact === null ? (
                <span className="text-fg-3">{DASH} not given</span>
              ) : (
                <span className={impactBlocked ? 'text-down' : Math.abs(impact) > 5 ? 'text-warn' : 'text-fg'}>{Math.abs(impact).toFixed(2)}%</span>
              )
            }
          />
          <Row
            label="Max slippage"
            value={
              ticket.limits === null ? (
                <span className="text-fg-3">{DASH} limits not read</span>
              ) : (
                <span className="flex gap-1">
                  {choices.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => {
                        setSlippage(s)
                        setSaid(null)
                      }}
                      className={`rounded-pill px-2 py-0.5 transition-colors ${slippageShown === s ? 'bg-raised font-normal text-fg lg:font-medium' : 'text-fg-3 hover:text-fg'}`}
                    >
                      {s}%
                    </button>
                  ))}
                </span>
              )
            }
          />
          {ticket.limits !== null && slippage * 100 > ticket.limits.maxSlippageBps && (
            <p className="text-right text-fg-3">Your setting is {slippage}%; the most allowed is {ticket.limits.maxSlippageBps / 100}%.</p>
          )}
          <Row
            label={quote !== null && buying && quote.venue === 'curve' ? 'Most it can spend' : 'Minimum received'}
            value={
              quote === null
                ? <span className="text-fg-3">{DASH} no quote</span>
                : buying
                  ? quote.venue === 'curve'
                    ? `${solText(BigInt(quote.bound))} SOL`
                    : `${compact(coins(quote.bound), 2)} ${token.ticker}`
                  : `${solText(BigInt(quote.bound))} SOL`
            }
          />
          <Row label="Platform fee" value={ticket.limits === null ? <span className="text-fg-3">{DASH} not read</span> : `${ticket.limits.feeBps / 100}%`} />
        </dl>
      )}
    </div>
  )
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-fg-3">{label}</dt>
      <dd className="whitespace-nowrap text-fg">{value}</dd>
    </div>
  )
}
