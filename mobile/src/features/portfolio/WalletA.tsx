/**
 * THE WALLET TAB IN DESIGN A, WITH THE POT AS ITS SECOND HALF (the owner, 2026-11-28: "I want the whole profile page to look like A … exactly
 * like that"), the layout the owner picked from four drawn after fomo's, GMGN's and pump.fun's own portfolio
 * screens, the same as the Pot screen beside it (features/pot PotScreen.tsx):
 *
 *   your picture · Wallet | Pot · the bell and the gear
 *   Portfolio value, the cents quiet, its move with a tinted percent pill, the range pills
 *   the balance line, green up and red down
 *   cash in SOL with Deposit and Send
 *   Holdings | Created
 *
 * ★ FROM 2026-12-03 ONLY THE POT HALF IS DRAWN HERE (the owner: "change profiles back to how they used to be
 * prior to dev3pack"): PortfolioScreen.tsx draws your profile (OwnProfile.tsx) for the wallet and this file only
 * while the pot is the half shown. The wallet half below is kept so the two can be swapped back in one line.
 *
 * ★ ONLY THE TAB CHANGES. Your public page (#/u/<you>, ProfileScreen → OwnProfile.tsx) keeps the banner,
 * bio, counts, Share and Edit profile, and your picture here opens it; Edit profile is in the gear's menu as
 * before. Other people's profiles are untouched: this file reuses ProfileParts' lists and adds nothing to them
 * but the pill switch they draw only when asked (`pills`).
 *
 * ★ FACTS ONLY. The move and its percent are the chart's own first and last points for the range
 * (profile-words.ts moveLine); with fewer than two there is no move, said as nothing, never as 0%.
 *
 * What breaks if changed carelessly: the address the Early tags are read for (`catches`) must be the
 * address the holdings were read for, as in OwnProfile; a linked wallet's view passes its own.
 */

import { type ReactNode } from 'react';

import { fetchCatches, type Portfolio } from '../../shared/api/index.ts';
import { useLoad } from '../../shared/hooks.ts';
import { hrefFor } from '../../shared/route.ts';
import { WalletIcon } from '../../shared/ui/icons.tsx';
import { PotCard } from '../pot/PotCard.tsx';
import { PotPanel } from '../pot/PotScreen.tsx';
import { useHalf } from './wallet-or-pot.ts';
import { usePot } from '../../shared/pot.ts';
import { CoinLists } from '../profile/ProfileParts.tsx';
import { moveLine, PROFILE_RANGES, type ProfileRange } from '../profile/profile-words.ts';
import { BalanceChart } from './BalanceChart.tsx';
import type { BalancePoint } from './balance-points.ts';
import { WalletTopBar } from './WalletTopBar.tsx';
import s from './wallet-a.module.css';

/** "$29.07" with its cents quiet, as the trading apps write a balance; anything else as it is. */
function Total({ text }: { text: string }) {
  const m = /^(.*\.)(\d\d)$/.exec(text);
  return m === null ? <>{text}</> : <>{m[1]}<span className={s['cents']}>{m[2]}</span></>;
}

export function WalletA({ name, handle, pictureUrl, pictureFile, profileKey, address, data, total, asOf, rowsAsOf, points, range, onRange, right, canAct, onDeposit, onSend, below, now }: {
  name: string | null;
  handle: string | null;
  pictureUrl: string | null;
  pictureFile: string | null;
  /** Your public page's key (handle or id); null hides the picture's link. */
  profileKey: string | null;
  address: string;
  data: Portfolio | null;
  total: string | null;
  asOf: string | null;
  rowsAsOf: ReadonlyMap<string, number> | null;
  points: readonly BalancePoint[] | null;
  range: ProfileRange;
  onRange: (r: ProfileRange) => void;
  /** The bell and the gear's menu, as the tab already builds them. */
  right: ReactNode;
  canAct: boolean;
  onDeposit: (() => void) | null;
  onSend: (() => void) | null;
  /** The linked-wallet switcher and notice, when there is one. */
  below: ReactNode;
  now: number;
}) {
  const [catches] = useLoad(`catches:${address}`, (signal) => fetchCatches(address, signal), 'memory');
  /* ★ The pot is this tab's second half (wallet-or-pot.ts): the same top bar, only what is under it changes. */
  const half = useHalf();
  const potStore = usePot();
  const potShown = half === 'pot' && canAct && potStore.allowed();
  const move = moveLine(points, range);
  const first = points !== null && points.length >= 2 ? points[0]!.value : null;
  const last = points !== null && points.length >= 2 ? points[points.length - 1]!.value : null;
  const pct = first !== null && last !== null && first > 0 ? Math.round(((last - first) / first) * 100) : null;
  const read = data !== null && data.kind === 'read' ? data : null;
  const sol = read !== null && read.solBalance.known ? read.solBalance.amount : null;

  return (
    <section className={s['page']}>
      <WalletTopBar name={name ?? handle} pictureUrl={pictureUrl} pictureFile={pictureFile} seed={address} profileHref={profileKey !== null ? hrefFor({ screen: 'profile', key: profileKey }) : null} middle={canAct ? <PotCard /> : null} right={right} />
      {potShown ? <PotPanel /> : (
        <>
      {below}
  
        <div className={s['hero']}>
          <span className={s['label']}>Portfolio value</span>
          <div className={s['value']}>{total === null ? '—' : <Total text={total} />}</div>
          <div className={s['row']}>
            {move !== null ? (
              <span className={s['move']}>
                <b className={move.tone === 'down' ? s['down'] : s['up']}>{move.text.split(' ')[0]}</b>
                {pct !== null ? <span className={`${s['pill']} ${move.tone === 'down' ? s['pillDown'] : s['pillUp']}`}>{move.tone === 'down' ? '↓' : '↑'} {Math.abs(pct)}%</span> : null}
              </span>
            ) : <span className={s['quiet']}>{asOf ?? ''}</span>}
            <span className={s['ranges']} role="group" aria-label="Chart range">
              {PROFILE_RANGES.map((r) => <button key={r.key} type="button" aria-pressed={r.key === range} className={r.key === range ? s['rangeOn'] : ''} onClick={() => onRange(r.key)}>{r.label}</button>)}
            </span>
          </div>
          {move !== null && asOf !== null ? <span className={s['quiet']}>{asOf}</span> : null}
        </div>
        {points !== null && points.length >= 2 ? (
          <div className={s['chart']}><BalanceChart points={points} height={112} onScrub={() => undefined} tone="move" /></div>
        ) : (
          <div className={s['chartNote']}>{points === null ? '' : 'The line starts from the first time Insidor reads this wallet.'}</div>
        )}
  
        <div className={s['cash']}>
          <span className={s['tile']}><WalletIcon size={18} /></span>
          <span className={s['cashText']}>
            <span>Cash</span>
            <b>{sol === null ? '—' : `${sol.toLocaleString('en-US', { maximumFractionDigits: 4 })} SOL`}</b>
          </span>
          {onDeposit !== null ? <button type="button" className={s['deposit']} onClick={onDeposit}>Deposit</button> : null}
          {onSend !== null ? <button type="button" className={s['send']} onClick={onSend}>Send</button> : null}
        </div>
  
        <div className={s['lists']}>
          <CoinLists data={data} catches={catches.state === 'ready' ? catches.value : null} self at={handle !== null ? `@${handle}` : 'You'} now={now} asOf={rowsAsOf} pills />
        </div>
        </>
      )}
    </section>
  );
}
