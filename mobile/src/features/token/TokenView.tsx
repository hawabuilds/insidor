/**
 * THE TOKEN PAGE'S BODY — Trador's `AssetPage.tsx` for a launchpad coin, rebuilt in our CSS
 * modules and purple: the logo, ticker and name with the coin's own links beside them; the pair,
 * launchpad and fact chips; the address chip with copy and explorer; curve progress while on the
 * curve; the price, chart and timeframe rail; then, right under the interval row, the coin's main
 * viral post as a slim card (ViralPost, which opens the post sheet: the post the coin links, else
 * the most-viewed post from before the launch; the owner, 2026-11-04), or nothing: never the
 * narrative card (the owner, 2026-11-04: "no narrative card under chart at all"); then Trades, Comments and Info under tabs that stick to the top
 * once the chart scrolls away, with the trades' small "All" filter menu at the right of that row; and
 * Buy and Sell pinned above the tab bar.
 *
 * ★ TWO WHOLE TRADES ABOVE BUY AND SELL ON A 390 BY 844 PHONE (the owner, 2026-10-17). The top half,
 * down to and including the interval row, is as it was; the card is 68px, the filter sits in the
 * tabs row, a trade is one 33px line, and the Buy and Sell bar is slimmer. Growing any of them
 * pushes the second trade under the bar. (The pair and venue chips now read the chart's pool, at
 * the same height; see below.)
 *
 * ★ ONE BODY FOR BOTH WAYS IN. A coin opened from a narrative (TokenPage) and one opened from
 * Search (SearchedToken) are the same page, as Trador's one AssetPage is for every coin: they
 * differ only in what they already know (the narrative's facts, its labels, its notice) and in
 * the Insidor part of the Info tab. Two copies drifted before; this file is the one.
 *
 * Trador's stock half (sector, issuer, "Company cap", About, the watch star for stocks) has no
 * place here and is not ported. The market is read now and every MARKET_POLL_MS while open, so
 * the tape and the chart's last candle move live, as Trador's poll does.
 *
 * ★ THE MARKET CAP IS THE SHARED ONE (shared/coin-cap.ts): each market read is noted against the
 * coin's address, and the header and Info tab show `useCoinCap` — price × the launchpad's supply
 * while a fresh price is held, else the coin's own read cap — the same figure the post sheet,
 * Choose coin and the For You card show for that coin. Until anything is read, the header holds a
 * small placeholder where the number goes, never "$0" or an empty space.
 *
 * ★ THE PAIR AND THE LIQUIDITY ARE THE CHART'S POOL'S (the owner, 2026-10-21, the one change to the
 * top half since): the pair chip names the token the pool pairs the coin with (MSTRx for Laura,
 * tagged "Stock"), the venue chip the pool's dex when that says something new, and "Liq" the pool's
 * depth. A SOL-paired coin on the launchpad looks as it did. See pair-view.ts.
 *
 * ★ A PVP LINE UNDER THE ODDS LINE (PvpLine.tsx, the owner 2026-10-31): only while another coin made for
 * the same post is ahead of this one; it opens the post.
 *
 * What breaks if changed carelessly: liquidity is the chart's pool's when read, else the coin's own
 * read, else the market profile's; an absent one is a dash with its reason, and only once the
 * profile has answered.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { fetchCoinAbout, fetchCoinMarket, fetchCoinOdds, fetchCoinTheses, type Candle, type CoinAbout, type CoinMarket, type MarketTrade, type CoinOdds, type CoinTheses, type MarketTimeframe, type Story } from '../../shared/api/index.ts';
import { LIVE_POLL_MS, noteMarket } from '../../shared/coin-cap.ts';
import type { Measured } from '../../shared/format/measure.ts';
import { useLoad, useNow } from '../../shared/hooks.ts';
import { useCoinCap } from '../../shared/useCoinCap.ts';
import { useWallet } from '../../shared/wallet.tsx';
import { useToast } from '../../shared/ui/ComingSoon.tsx';
import { launchedPicture } from '../../shared/launched-picture.ts';
import { CoinLogo } from '../../shared/ui/CoinLogo.tsx';
import { BackIcon, CheckIcon, CopyIcon, ExternalIcon } from '../../shared/ui/icons.tsx';
import { useCopied } from '../../shared/useCopied.ts';
import { Comments } from '../comments/Comments.tsx';
import { TradeBar } from '../trade/TradeBar.tsx';
import { allStepAfter, defaultView, fetchTimeframe, type ChartView } from './chart-view.ts';
import { CoinChart } from './CoinChart.tsx';
import { InfoPanel, latestPrice } from './InfoPanel.tsx';
import { OddsLine } from './LaunchOdds.tsx';
import { PvpLine } from './PvpLine.tsx';
import { useIsOwner } from '../owner/hooks.ts';
import { SocialRow } from './SocialRow.tsx';
import { servedCap, type TokenFacts } from './token-facts.ts';
import { TapeFilterMenu, TradesPanel, tapeFilterFor } from './TradesPanel.tsx';
import type { TapeFilter } from './trades-view.ts';
import { ViralPost } from './ViralPost.tsx';
import { viralPost } from './viral-post.ts';
import { pairChip, pairFrom, poolLiquidity, shownName, venueChip, type CoinListing, type PairChip, type PairRead } from './pair-view.ts';

export type { TokenFacts } from './token-facts.ts';
import styles from './token.module.css';
import { useLiveMarket } from './live-market.ts';
import { steady, stillWaiting, type Kept } from './market-keep.ts';
import { directCandles, directTrades } from './market-direct.ts';
import { GIVE_UP_MS } from './chart-report.ts';
import { tickerText } from '../../shared/format/ticker.ts';
import { goBack } from '../../shared/nav.ts';
import { useScreenActive } from '../../shared/screen-active.ts';
import type { Route } from '../../shared/route.ts';

type Panel = 'trades' | 'comments' | 'info';

const PANELS: readonly { readonly key: Panel; readonly label: string }[] = [
  { key: 'trades', label: 'Trades' },
  { key: 'comments', label: 'Comments' },
  { key: 'info', label: 'Info' },
];

/** How often an open token page reads its market again: the shared live cadence, so the cap moves with the price. The server keeps trades 12s. */
export const MARKET_POLL_MS = LIVE_POLL_MS;
/** How soon a read missing its candles or trades is tried again. */
const RETRY_MS = 1_500;

/** "7xKXtg…sAsU": enough of each end to compare by eye, never presented as a label (Trador's shortAddress). */
export function shortAddress(a: string, lead = 6): string {
  return a.length <= lead + 6 ? a : `${a.slice(0, lead)}…${a.slice(-4)}`;
}

export function tradesNote(state: 'loading' | 'ready' | 'failed', market: CoinMarket | null): string {
  if (state === 'loading') return 'Loading trades';
  if (state === 'failed' || market?.kind === 'unavailable' || (market?.kind === 'read' && market.trades === null)) return 'Trades could not be read just now.';
  return 'No trades yet.';
}

export function TokenView({ facts, chips = [], notice = null, insidor = null, offBar, back = { screen: 'search' } }: {
  facts: TokenFacts;
  /** Fact chips after the pair and launchpad: "Created on Insidor" and the like. */
  chips?: readonly string[];
  /** A sample or unobserved narrative's notice, above everything: a fiction is labelled. */
  notice?: ReactNode;
  /** Insidor's part of the Info tab that only this page knows: the narrative and the coin's origin. */
  insidor?: ReactNode;
  /** What stands in for Buy and Sell while trading is off. */
  offBar: ReactNode;
  /** Where Back goes when nothing of ours is under this page (opened from a link or a notification). */
  back?: Route;
  /** The narrative the page was opened from, when it was; otherwise the coin's own is read. */
  /** Kept for the callers that pass it; the page no longer shows the narrative card. */
  story?: Story | null;
}) {
  const now = useNow();
  const toast = useToast();
  const { state: walletState } = useWallet();
  const account = walletState.kind === 'connected' ? walletState.account : null;
  /* ★ THE VIEW, NOT ONLY A TIMEFRAME (chart-view.ts): All, the coin's whole life, is a young coin's first view. */
  const launchedAt = facts.launchedAt.known ? facts.launchedAt.at : null;
  const [view, setView] = useState<ChartView>(() => defaultView({ onCurve: facts.venue === 'curve', launchedAt, now: Date.now() }));
  const ageMs = launchedAt === null ? null : Date.now() - launchedAt;
  const [allStep, setAllStep] = useState(0);
  const tf: MarketTimeframe = fetchTimeframe(view, ageMs, allStep);
  const [panel, setPanel] = useState<Panel>('trades');
  const [pickedTape, setTape] = useState<TapeFilter>('all');
  const tape = tapeFilterFor(pickedTape, account);
  const tabs = useRef<HTMLDivElement>(null);
  const [loaded, reload] = useLoad(`market:${facts.coinId}:${tf}`, (signal) => fetchCoinMarket(facts.coinId, tf, signal), 'memory');
  /* Kept behind another page for Back (App.tsx), the page polls nothing; back on screen it reads at once. */
  const active = useScreenActive();
  /* ★ NEVER BLANK BETWEEN VIEWS (the owner, 2026-10-27: "took a long time for the intervals to
     load"): while a new view loads, the last one read stays drawn, and the Trades list with it. */
  const lastRead = useRef<CoinMarket | null>(null);
  if (loaded.state === 'ready') lastRead.current = loaded.value;
  /* ★ A SHORT READ NEVER TAKES DOWN WHAT IS SHOWN (market-keep.ts): a read of this view missing its
     candles or trades takes them from the last whole read of the same view. A read still of the view
     before (useLoad shows it until the new one lands) is shown, never kept for this one. */
  const kept = useRef<Kept | null>(null);
  const missing = useRef<{ tf: MarketTimeframe; candles: number | null; trades: number | null }>({ tf, candles: null, trades: null });
  const readMarket: CoinMarket | null = useMemo(() => {
    const next = loaded.state === 'ready' ? loaded.value : loaded.state === 'failed' ? null : undefined;
    if (next === undefined || (next !== null && next.timeframe !== tf)) return kept.current?.tf === tf ? kept.current.last : lastRead.current;
    const r = steady(kept.current, next, tf);
    kept.current = r.kept;
    return r.shown;
  }, [loaded, tf]);
  /* ★ WHAT THE READ SERVICE COULD NOT READ, THE PHONE ASKS FOR ITSELF (market-direct.ts): the market
     source limits each network address, and ours share one. Only the missing part, of the read's own
     pool, in the same units; the read service's answer wins the moment it has one. */
  const readOfView = readMarket?.kind === 'read' && readMarket.timeframe === tf ? readMarket : null;
  const directKey = `${facts.address}:${tf}`;
  const [direct, setDirect] = useState<{ readonly key: string; readonly candles: readonly Candle[] | null; readonly trades: readonly MarketTrade[] | null }>({ key: '', candles: null, trades: null });
  const pool = readOfView?.poolAddress ?? null;
  const needCandles = readOfView !== null && readOfView.candles === null;
  const needTrades = readOfView !== null && readOfView.trades === null;
  useEffect(() => {
    if (pool === null || !active || (!needCandles && !needTrades)) return undefined;
    let current = true;
    const put = (part: { candles?: readonly Candle[]; trades?: readonly MarketTrade[] }) => {
      if (current) setDirect((d) => ({ ...(d.key === directKey ? d : { key: directKey, candles: null, trades: null }), ...part }));
    };
    /* An empty answer is the source not knowing this pool (one quoted in a token it does not price), never "none": it fills nothing. */
    if (needCandles) directCandles(pool, facts.address, tf).then((candles) => { if (candles.length > 0) put({ candles }); }, () => undefined);
    if (needTrades) directTrades(pool, facts.address).then((trades) => { if (trades.length > 0) put({ trades }); }, () => undefined);
    return () => {
      current = false;
    };
  }, [pool, needCandles, needTrades, directKey, active, loaded]);
  /* Built once per change, never per render: every new market object goes to the shared price store,
     whose update re-renders this page (a fresh object each render looped until React gave up, 2026-11-14). */
  const filled: CoinMarket | null = useMemo(
    () => (readOfView !== null && direct.key === directKey && (needCandles || needTrades)
      ? { ...readOfView, candles: readOfView.candles ?? direct.candles, trades: readOfView.trades ?? direct.trades }
      : readMarket),
    [readMarket, readOfView, direct, directKey, needCandles, needTrades],
  );
  /* All read full: older history exists, so All steps one candle size coarser (chart-view.ts). */
  const readCandles = filled?.kind === 'read' && filled.timeframe === tf && loaded.state !== 'loading' ? (filled.candles?.length ?? null) : null;
  useEffect(() => {
    const next = allStepAfter(allStep, view, ageMs, readCandles);
    if (next !== allStep) setAllStep(next);
  }, [readCandles, view]);
  /* When this view's candles and trades first went missing: under GIVE_UP_MS that is "loading", not "could not be read". */
  if (missing.current.tf !== tf) missing.current = { tf, candles: null, trades: null };
  const shownRead = filled?.kind === 'read' && filled.timeframe === tf ? filled : null;
  const at = Date.now();
  missing.current = {
    tf,
    candles: shownRead?.candles != null ? null : (missing.current.candles ?? at),
    trades: shownRead?.trades != null ? null : (missing.current.trades ?? at),
  };
  const chartWaiting = stillWaiting(missing.current.candles, at, GIVE_UP_MS);
  const tradesWaiting = stillWaiting(missing.current.trades, at, GIVE_UP_MS);
  const chartState: 'loading' | 'ready' | 'failed' = shownRead?.candles != null ? 'ready' : chartWaiting || loaded.state === 'loading' ? 'loading' : loaded.state;
  const tradesState: 'loading' | 'ready' | 'failed' = shownRead?.trades != null ? 'ready' : tradesWaiting || loaded.state === 'loading' ? 'loading' : loaded.state;
  /* Read again every few seconds; sooner while the read service's answer is still short, so a refused read is retried at once. */
  const short = readOfView === null || readOfView.candles === null || readOfView.trades === null;
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(reload, short ? RETRY_MS : MARKET_POLL_MS);
    return () => clearInterval(timer);
  }, [reload, active, short]);
  /* Every read's price goes to the shared store, so every screen showing this coin agrees. */
  useEffect(() => {
    if (filled !== null) noteMarket(facts.address, filled, Date.now());
  }, [filled, facts.address]);
  /* ★ Every trade as it lands, laid over the last read (live-market.ts): the chart's last candle and the Trades list move with each fill. */
  const market = useLiveMarket(facts.address, filled, tf, active);

  /* The links, day numbers, holders, creator and posts: read once when the page opens. */
  const [aboutLoad] = useLoad(`about:${facts.coinId}`, (signal) => fetchCoinAbout(facts.coinId, signal), 'phone');
  const about: CoinAbout | null = aboutLoad.state === 'ready' ? aboutLoad.value : null;
  /* The $1,000 holding floor is the read service's, the same for every coin whatever its age (theses.ts). */
  const [thesesLoad] = useLoad(`theses:${facts.coinId}`, (signal) => fetchCoinTheses(facts.coinId, signal), 'memory');
  const theses: CoinTheses | null = thesesLoad.state === 'ready' ? thesesLoad.value : null;
  /* What happened to launches that opened like this one (LaunchOdds.tsx): read once when the page opens, like the about read.
     ★ Owner only (the owner 2026-10-31): the odds line and the Info card are still being proven, so
     everyone else never reads them and sees the page as it was before. */
  const owner = useIsOwner();
  const [oddsLoad] = useLoad(`odds:${owner ? facts.coinId : ''}`, (signal) => (owner ? fetchCoinOdds(facts.coinId, signal) : Promise.resolve(null)), 'memory');
  const odds: CoinOdds | null = owner && oddsLoad.state === 'ready' ? oddsLoad.value : null;
  /* ★ THE COIN'S MAIN VIRAL POST FIRST (the owner, 2026-11-04: "meme token chart page should show the
     main viral post rather than narrative story pop up"): the post the coin links, else the
     most-viewed post from before the launch (viral-post.ts); with neither, nothing. */
  const viral = about === null ? null : viralPost(about.posts, { launchedAt });
  const read = market?.kind === 'read' ? market : null;
  const venue = read?.venue ?? facts.venue;
  const progress = read?.curveProgress?.known ? Math.min(100, Math.max(0, read.curveProgress.amount * 100)) : null;
  const cap = useCoinCap(facts.address, servedCap(facts, about), false, facts.price);
  /* Nothing read yet, from either source: a placeholder where the number goes. */
  const capWaiting = !cap.known && (loaded.state === 'loading' || aboutLoad.state === 'loading');
  /* The chart's pool (pair-view.ts): kept from the last read, so switching timeframe does not unknow it. */
  const [pair, setPair] = useState<PairRead>('unread');
  useEffect(() => setPair((kept) => pairFrom(market, kept)), [market]);
  const pairShown = pairChip(pair);
  const venueShown = venueChip(pair, facts.venueLabel, facts.address);
  const served: Measured | 'loading' = facts.liquidityUsd?.known === true ? facts.liquidityUsd : about !== null ? (about.liquidityUsd.known ? about.liquidityUsd : (facts.liquidityUsd ?? about.liquidityUsd)) : aboutLoad.state === 'loading' ? 'loading' : (facts.liquidityUsd ?? { known: false, pending: 'unreadable' });
  const liquidity = poolLiquidity(pair, served);
  /* The coin's name as its market lists it, over our name index's (pair-view.ts `shownName`). */
  const [listed, setListed] = useState<CoinListing | null>(null);
  useEffect(() => {
    if (market?.kind === 'read' && market.coin !== null) setListed(market.coin);
  }, [market]);
  const named = shownName(listed, facts.ticker, facts.name);
  const ticker = named.ticker ?? '—';

  const { copied, copy: copyText } = useCopied();
  const copy = async () => {
    if (!(await copyText(facts.address))) toast('Could not copy', 'Select the address under Info instead.');
  };

  return (
    <>
      <button type="button" className={styles['back']} aria-label="Back" onClick={() => goBack(back)}>
        <BackIcon size={20} />
      </button>
      {notice}

      <div className={styles['head']}>
        <CoinLogo address={facts.address} ticker={named.ticker ?? named.name} imageUrl={facts.imageUrl ?? launchedPicture(facts.address)} size={44} />
        <div className={styles['headText']}>
          <h1>{ticker}</h1>
          <div className={styles['name']}>{named.name ?? ''}</div>
        </div>
        {/* The coin's own links, aligned to the logo as Trador aligns them; none, no row. */}
        {about !== null ? <SocialRow links={about.links} /> : null}
      </div>

      <div className={styles['chips']}>
        <PairTag chip={pairShown} />
        <a className={styles['chip']} href={venueShown.url} target="_blank" rel="noopener noreferrer" title={`Open ${ticker} on ${venueShown.label}`}>
          {venueShown.label}
        </a>
        {chips.map((c) => (
          <span key={c} className={`${styles['chip']} ${styles['chipBrand']}`}>{c}</span>
        ))}
      </div>

      <div className={styles['mintRow']}>
        <span className={`${styles['mint']} ${copied ? styles['copied'] : ''}`}>
          <span className={styles['mono']}>{shortAddress(facts.address, 5)}</span>
          <button type="button" onClick={() => void copy()} aria-label={copied ? 'Address copied' : 'Copy mint address'}>{copied ? <CheckIcon size={12} /> : <CopyIcon size={12} />}</button>
          <a href={`https://solscan.io/token/${facts.address}`} target="_blank" rel="noopener noreferrer" aria-label="View mint on the explorer"><ExternalIcon size={12} /></a>
        </span>
      </div>

      {/* What similar launches did, one line (LaunchOdds.tsx); it opens Info. */}
      <OddsLine odds={odds} onOpen={() => { setPanel('info'); tabs.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }} />
      {/* ★ Another coin for the same post ahead of this one (PvpLine.tsx): only while true; it opens the post. */}
      {about !== null ? <PvpLine posts={about.posts} address={facts.address} cap={cap} /> : null}

      {venue === 'curve' && progress !== null ? <CurveProgress pct={progress} /> : null}

      <CoinChart market={market} state={chartState} view={view} onView={setView} ageMs={ageMs} allStep={allStep} notified={about?.notified ?? null} price={facts.price} change24h={facts.change24h} cap={capWaiting ? 'loading' : cap} liquidity={liquidity} theses={theses} />

      {viral !== null && about !== null ? <ViralPost posts={about.posts} launchedAt={launchedAt} /> : null}

      {/* Stuck under the top once the chart scrolls away; a second tap on the open tab returns to it. */}
      <div ref={tabs} className={styles['panelTabs']} role="tablist" aria-label="Coin">
        {PANELS.map((p) => (
          <button
            key={p.key}
            type="button"
            role="tab"
            aria-selected={p.key === panel}
            className={p.key === panel ? styles['panelTabOn'] : ''}
            onClick={() => (p.key === panel ? tabs.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }) : setPanel(p.key))}
          >
            {p.label}
          </button>
        ))}
        {panel === 'trades' ? <TapeFilterMenu filter={tape} account={account} onPick={setTape} /> : null}
      </div>

      <div className={styles['panel']}>
        {panel === 'trades' ? <TradesPanel ticker={ticker} trades={read?.trades != null && read.trades.length > 0 ? read.trades : null} note={tradesNote(tradesState, market)} account={account} now={now} filter={tape} coinAddress={facts.address} theses={theses} /> : null}
        {panel === 'comments' ? <Comments subject={`coin:${facts.coinId}`} holdersOf={named.ticker !== null ? tickerText(named.ticker) : 'this coin'} about={ticker} /> : null}
        {panel === 'info' ? <InfoPanel facts={facts} market={market} about={about} odds={odds} tradable={facts.tradable} now={now} insidor={insidor} pair={pair} /> : null}
      </div>

      <TradeBar mint={facts.address} ticker={ticker} priceUsd={latestPrice(market) ?? facts.price} subline={pairShown.kind === 'token' && pairShown.stock ? `paired with ${pairShown.ticker}` : named.name} off={offBar} />
    </>
  );
}

/**
 * What the coin is priced in: "SOL" as Trador's PairTicker, or the token its pool pairs it with,
 * with that token's picture and, for a tokenised stock, a "Stock" tag. Before the first read, a
 * quiet bar holds the place: the page does not yet know, so it does not say.
 */
function PairTag({ chip }: { chip: PairChip }) {
  if (chip.kind === 'unread') return <span className={styles['pair']} aria-label="reading"><span className={styles['pairWait']} /></span>;
  if (chip.kind === 'sol') return <span className={styles['pair']} title="Priced in SOL">SOL</span>;
  return (
    <>
      <span className={`${styles['pair']} ${styles['pairToken']}`} title={`Priced in ${chip.ticker}`}>
        <CoinLogo address={chip.address} ticker={chip.ticker} imageUrl={chip.imageUrl} size={14} small />
        {chip.ticker}
      </span>
      {chip.stock ? <span className={`${styles['pair']} ${styles['pairStock']}`}>Stock</span> : null}
    </>
  );
}

/**
 * Trador's CurveProgress:how far along the launchpad's curve, the bar and its percentage side by
 * side (length alone is a comparison, the question is absolute). Green from halfway, as Trador's.
 */
export function CurveProgress({ pct }: { pct: number }) {
  const close = pct >= 50;
  return (
    <div className={styles['curve']}>
      <div className={styles['curveTrack']} role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label="Progress to bonding">
        <div className={close ? styles['curveFillUp'] : styles['curveFill']} style={{ width: `${pct}%` }} />
      </div>
      <span className={close ? styles['up'] : styles['curvePct']}>{pct.toFixed(pct < 10 ? 1 : 0)}%</span>
    </div>
  );
}
