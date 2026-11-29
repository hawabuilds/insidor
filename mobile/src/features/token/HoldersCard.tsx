/**
 * THE INFO TAB'S HOLDERS (the owner, 2026-11-24: "the main info I care about is Top 10-12 holders ...
 * how much bundle still left vs organic buyers"). Two parts, both from the one holders read:
 *
 *   HoldersSummary   two numbers (real holders, the top ten's share) and ONE BAR that answers the owner's
 *                    question at a glance: of the tokens outside pools, how much is organic and how much
 *                    the dev, the launch bundle and the snipers still hold. The four add up to 100%.
 *   HoldersList      five rows on the page, switched between the largest holders and the first twenty
 *                    buyers; "View all" opens the rest in the app's sheet, so the page never grows.
 *
 * ★ BUILT TO SIT BESIDE THE TRADING APPS (the owner: the tab "looks cheap and tacky ... we dont want users
 * scrolling too much ... look at the difference between us and our competitors"). Against their token
 * pages ours was a boxed grid in the number face with small capitals, then a striped list of twenty rows
 * with amber pills. So: the words' own face for every figure, plain grey labels, no boxes or stripes,
 * grey tags, and five rows where there were twenty.
 *
 * ★ ONE BASE FOR THE FOUR PARTS. Organic was already a share of the tokens outside pools; dev, bundle and
 * snipers were shares of the whole supply, so the four could not be read against each other. All four are
 * now on Organic's base (holders-format.ts `outsidePools`). A holder's own row stays a share of supply,
 * the number every explorer shows for a wallet.
 *
 * ★ A POOL IS NOT A HOLDER. Pools and curves are left out of the ranks and said once, in the tab's last
 * line and at the top of the sheet; before, the pool was row 1 and dwarfed every wallet under it.
 *
 * ★ NO PICTURE FOR A WALLET NOBODY HAS NAMED. A wallet has no picture of its own, and a made-up one is a
 * decoration pretending to be a fact. A wallet is its address, linked to the explorer; one somebody has
 * named (services/read known-wallets.ts: an exchange's own wallet, a known fund or trader) leads with
 * that name and keeps its address beside it.
 *
 * ★ GREY, NOT GREEN OR RED. A part that holds nothing is grey so the eye lands on what is still held;
 * green and red stay price's alone (tokens.css rule 1). The bar's parts are told apart by lightness and
 * each carries its name and number beside it, so colour never stands alone (rule 2).
 *
 * Read when the tab opens, not with the page: it costs the read service chain calls no other part of
 * the page needs (services/read coin-holders.ts keeps each coin's answer a minute).
 *
 * ★ AN UNKNOWN IS SAID. A launch whose block was not watched shows a dash for its bundle and snipers and
 * a line saying the launch was not recorded, never a bundle of 0%; a read that failed says it failed.
 *
 * What breaks if changed carelessly: shares are fractions (0 to 1), and the bar draws only parts of 0.3%
 * or more. Drawing every part puts a hair-thin sliver at the bar's end that reads as a glitch.
 */

import { useState } from 'react';

import { fetchCoinHolders, type BundleRead, type CoinHolders, type FirstBuyer, type Holder, type HolderKind, type WalletLabel } from '../../shared/api/index.ts';
import { useLoad, type Load } from '../../shared/hooks.ts';
import { known, pending, type Measured } from '../../shared/format/measure.ts';
import { formatUsd } from '../../shared/format/number.ts';
import type { Rendered } from '../../shared/format/rendered.ts';
import { ChevronIcon } from '../../shared/ui/icons.tsx';
import { Sheet, SheetBody, SheetHead } from '../../shared/ui/Sheet.tsx';
import { Value } from '../../shared/ui/Value.tsx';
import { outsidePools, shareHundredth, shareTenth } from './holders-format.ts';
import styles from './info.module.css';

type Read = Extract<CoinHolders, { kind: 'read' }>;

/** Rows on the page; the rest are in the sheet. */
export const ROWS_ON_PAGE = 5;
/** The smallest part the bar draws (see the header). */
const DRAWN_FROM = 0.003;

/** The coin's holders read, one per coin and visit (the summary and the list share it). */
export function useCoinHolders(coinId: string): Load<CoinHolders> {
  return useLoad(`holders:${coinId}`, (signal) => fetchCoinHolders(coinId, signal), 'memory')[0];
}

/** The read when it came back read; null while it loads, when it failed or when the chain was silent. */
export const holdersRead = (load: Load<CoinHolders>): Read | null =>
  load.state === 'ready' && load.value.kind === 'read' ? load.value : null;

/** The holders that are wallets: pools and curves left out. */
export const walletsOf = (h: Read): readonly Holder[] => h.top.filter((t) => t.kind !== 'pool' && t.kind !== 'curve');

/** The four parts of what no pool holds, each on the one base; a launch not watched has no bundle or snipers to say. */
export function splitOf(h: Read): { readonly organic: Measured; readonly dev: Measured; readonly bundle: Measured; readonly snipers: Measured } {
  const group = (g: BundleRead): Measured => (g.kind === 'recorded' ? outsidePools(g.holds, h.pools) : pending('not_reported'));
  return {
    organic: h.organic,
    dev: outsidePools(h.devInfo.kind === 'recorded' ? h.devInfo.holds : h.dev, h.pools),
    bundle: group(h.bundle),
    snipers: group(h.snipers),
  };
}

const zero = (m: Measured): string => (m.known && m.amount === 0 ? (styles['zero'] ?? '') : '');

export function HoldersSummary({ held, waiting, holders }: {
  held: Read | null;
  /** What a number reads while the holders are on their way or could not be read. */
  waiting: Rendered;
  /** The holder count as the tab says it (real holders when split, else every holder). */
  holders: Rendered;
}) {
  const split = held === null ? null : splitOf(held);
  const parts = split === null ? [] : ([['organic', split.organic], ['dev', split.dev], ['bundle', split.bundle], ['snipers', split.snipers]] as const);
  const drawn = parts.filter(([, m]) => m.known && m.amount >= DRAWN_FROM);
  const said = (m: Measured | undefined): Rendered => (m === undefined ? waiting : shareTenth(m));
  return (
    <>
      <dl className={styles['pair']}>
        <div><dd><Value r={holders} /></dd><dt>Holders</dt></div>
        <div><dd><Value r={held === null ? waiting : shareTenth(held.top10)} /></dd><dt>Top 10 hold</dt></div>
      </dl>
      {drawn.length > 0 ? (
        <div className={styles['bar']} role="img" aria-label={parts.map(([name, m]) => `${name} ${shareTenth(m).text}`).join(', ')}>
          {drawn.map(([name, m]) => <i key={name} className={styles[`part-${name}`]} style={{ flexGrow: m.known ? m.amount : 0 }} />)}
        </div>
      ) : null}
      <dl className={styles['legend']}>
        <div><dt><i className={styles['part-organic']} />Organic</dt><dd><Value r={said(split?.organic)} /></dd></div>
        <div><dt><i className={styles['part-dev']} />Dev</dt><dd className={split === null ? '' : zero(split.dev)}><Value r={said(split?.dev)} /></dd></div>
        <div><dt><i className={styles['part-bundle']} />Bundle</dt><dd className={split === null ? '' : zero(split.bundle)}><Value r={said(split?.bundle)} /></dd></div>
        <div><dt><i className={styles['part-snipers']} />Snipers</dt><dd className={split === null ? '' : zero(split.snipers)}><Value r={said(split?.snipers)} /></dd></div>
      </dl>
      {held !== null && held.bundle.kind === 'not_recorded' ? <p className={styles['note']}>This launch's first buys were not recorded.</p> : null}
    </>
  );
}

type View = 'top' | 'first';

export function HoldersList({ load, cap, count }: {
  load: Load<CoinHolders>;
  /** The coin's market cap, for a holder's dollars; a holder's row says its share alone when unknown. */
  cap: Measured;
  /** Every holder, as the tab says it. */
  count: Rendered;
}) {
  const [view, setView] = useState<View>('top');
  const [open, setOpen] = useState(false);
  if (load.state === 'loading') return <p className={styles['faint']}>Reading holders.</p>;
  if (load.state === 'failed' || load.value.kind === 'unavailable') return <p className={styles['faint']}>Holders could not be read just now.</p>;
  const h = load.value;
  const wallets = walletsOf(h);
  const buyers = h.first.kind === 'recorded' ? h.first.buyers : [];
  const showing: View = buyers.length > 0 ? view : 'top';
  const switcher = buyers.length > 0 ? (
    <div className={styles['seg']} role="tablist">
      <button type="button" role="tab" aria-selected={showing === 'top'} className={showing === 'top' ? styles['segOn'] : ''} onClick={() => setView('top')}>Top</button>
      <button type="button" role="tab" aria-selected={showing === 'first'} className={showing === 'first' ? styles['segOn'] : ''} onClick={() => setView('first')}>First {buyers.length}</button>
    </div>
  ) : null;
  const rows = (limit: number) =>
    showing === 'first' ? (
      <ol className={styles['hrows']}>{buyers.slice(0, limit).map((b, i) => <BuyerRow key={`${b.wallet ?? 'unknown'}-${i}`} rank={i + 1} b={b} />)}</ol>
    ) : (
      <ol className={styles['hrows']}>{wallets.slice(0, limit).map((t, i) => <HolderRow key={`${t.wallet ?? 'unknown'}-${i}`} rank={i + 1} t={t} cap={cap} />)}</ol>
    );
  const more = (showing === 'first' ? buyers.length : wallets.length) > ROWS_ON_PAGE;
  const pools = h.top.filter((t) => t.kind === 'pool' || t.kind === 'curve');
  return (
    <>
      <div className={styles['listHead']}>
        <h3>Holders<span><Value r={count} /></span></h3>
        {switcher}
      </div>
      {rows(ROWS_ON_PAGE)}
      {more ? (
        <button type="button" className={styles['all']} onClick={() => setOpen(true)}>
          {showing === 'first' ? `View all ${buyers.length} first buyers` : 'View the largest holders'} <ChevronIcon size={14} />
        </button>
      ) : null}
      {open ? (
        <Sheet label="Holders" onClose={() => setOpen(false)}>
          <SheetHead>
            <h2 className={styles['sheetTitle']}>Holders<span><Value r={count} /></span></h2>
          </SheetHead>
          <SheetBody last>
            <div className={styles['sheetIn']}>
              {switcher}
              {showing === 'top' && pools.length > 0 ? (
                <div className={styles['poolLine']}>
                  <span>{pools.length === 1 && pools[0]?.name != null ? `${pools[0].name}, not a holder` : 'Pools, not holders'}</span>
                  <b><Value r={shareTenth(h.pools)} /></b>
                </div>
              ) : null}
              {rows(Number.POSITIVE_INFINITY)}
            </div>
          </SheetBody>
        </Sheet>
      ) : null}
    </>
  );
}

const KIND_NAMES: Readonly<Record<HolderKind, string>> = { pool: 'Pool', curve: 'Curve', dev: 'Dev', bundle: 'Bundle', sniper: 'Sniper' };

/**
 * A wallet as its address, linked to the explorer, with what the chain says it is beside it. One somebody
 * has named (an exchange's own wallet, a known fund or trader) leads with that name, the address after it.
 */
function Who({ wallet, kind, label }: { wallet: string | null; kind: HolderKind | null; label: WalletLabel | null }) {
  const address = wallet === null ? '—' : `${wallet.slice(0, 4)}…${wallet.slice(-4)}`;
  const shown = label !== null ? <><span className={styles['nm']}>{label.text}</span><span className={styles['ad']}>{address}</span></> : <span className={styles['nm']}>{address}</span>;
  return (
    <span className={styles['who']}>
      {wallet === null ? shown : <a className={styles['whoLink']} href={`https://solscan.io/account/${wallet}`} target="_blank" rel="noopener noreferrer">{shown}</a>}
      {label?.kind === 'exchange' ? <span className={styles['tag']}>Exchange</span> : null}
      {kind !== null ? <span className={styles['tag']}>{KIND_NAMES[kind]}</span> : null}
    </span>
  );
}

/** A holder: its rank, its wallet, its dollars at the coin's cap when both are known, and its share of supply. */
function HolderRow({ rank, t, cap }: { rank: number; t: Holder; cap: Measured }) {
  return (
    <li className={styles['hrow']}>
      <span className={styles['rk']}>{rank}</span>
      <Who wallet={t.wallet} kind={t.kind} label={t.label} />
      {cap.known && t.share.known ? <span className={styles['usd']}><Value r={formatUsd(known(t.share.amount * cap.amount))} /></span> : null}
      <span className={styles['pc']}><Value r={shareHundredth(t.share)} /></span>
    </li>
  );
}

/** A first buyer: what it bought of the supply, and what it holds of it now. */
function BuyerRow({ rank, b }: { rank: number; b: FirstBuyer }) {
  return (
    <li className={styles['hrow']}>
      <span className={styles['rk']}>{rank}</span>
      <Who wallet={b.wallet} kind={b.kind} label={b.label} />
      <span className={styles['flow']}>
        <Value r={shareHundredth(b.bought)} /><i aria-hidden="true">→</i><span className={zero(b.holds)}><Value r={shareHundredth(b.holds)} /></span>
      </span>
    </li>
  );
}
