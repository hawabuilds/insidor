/**
 * THE INFO TAB — what a trader reads before sizing, past what the page's head already shows (the owner,
 * 2026-11-24: "condense the info ... the main info I care about is Top 10-12 holders ... how much bundle
 * still left vs organic buyers"). In order:
 *
 *   the launch history card   what happened to past launches that opened like this one (LaunchOdds.tsx)
 *   the summary               real holders, the top ten's share, and one bar: of the tokens outside
 *                             pools, how much is organic and how much the dev, the bundle and the
 *                             snipers still hold (HoldersCard.tsx `HoldersSummary`)
 *   the list                  five rows, the largest holders or the first twenty buyers, the rest in a
 *                             sheet (HoldersCard.tsx `HoldersList`)
 *   the last line             what the pools hold, the creator's wallet and when it launched
 *   On Insidor                the narrative, the coin's origin and the feed posts that name it, less
 *                             the one the head already shows as its card
 *
 * ★ ABOUT ONE SCREEN, AND NO BOXES (the owner, 2026-11-24: the tab "looks cheap and tacky ... we dont want
 * users scrolling too much"). Three tries the same day: twelve tiles with small print ("too complicated"),
 * six plain tiles over a twenty-row list (cheap beside the trading apps), then this. HoldersCard.tsx says
 * what changed and why.
 *
 * ★ NOTHING THE HEAD SAYS IS SAID AGAIN. Market cap, price, the day's move, liquidity, the pair and
 * launchpad chips and the contract address with its copy button are all at the top of the page, so the
 * tab dropped them (the owner chose these, 2026-11-24); before then it repeated each.
 *
 * ★ EVERY UNKNOWN SAYS SO. A number the source did not give is a dash with its reason (`Value`),
 * never "$0"; a launch whose first block was not watched says it was not recorded, never 0%.
 *
 * What breaks if changed carelessly: `latestPrice` is the trade bar's price too (TokenView.tsx), so it
 * stays here though the tab no longer prints a price.
 */

import type { ReactNode } from 'react';

import type { CoinAbout, CoinMarket, CoinOdds } from '../../shared/api/index.ts';
import { evidenceFacts } from '../../shared/coin-status.ts';
import { formatAge } from '../../shared/format/duration.ts';
import type { Measured } from '../../shared/format/measure.ts';
import { compact, formatCount } from '../../shared/format/number.ts';
import { pendingRendered, value, type Rendered } from '../../shared/format/rendered.ts';
import { hrefFor } from '../../shared/route.ts';
import { ChevronIcon } from '../../shared/ui/icons.tsx';
import { Thumb } from '../../shared/ui/Thumb.tsx';
import { Value } from '../../shared/ui/Value.tsx';
import { HoldersList, HoldersSummary, holdersRead, useCoinHolders } from './HoldersCard.tsx';
import { shareTenth } from './holders-format.ts';
import { LaunchOdds } from './LaunchOdds.tsx';
import type { TokenFacts } from './token-facts.ts';
import styles from './info.module.css';

/** The latest price the market read gives: the newest trade's, else the last candle's close. */
export function latestPrice(market: CoinMarket | null): Measured | null {
  if (market?.kind !== 'read') return null;
  const trade = market.trades?.find((t) => t.priceUsd.known);
  if (trade !== undefined && trade.priceUsd.known) return trade.priceUsd;
  const last = market.candles?.[market.candles.length - 1];
  return last === undefined ? null : { known: true, amount: last.c };
}

/** "On curve 43%", "Bonded", or not listed; the curve's percentage only when it was read. */
export function standing(market: CoinMarket | null, venue: 'curve' | 'pool' | null): string {
  const read = market?.kind === 'read' ? market : null;
  const v = read?.venue ?? venue;
  if (v === 'pool') return 'Bonded';
  if (v === 'curve') {
    const p = read?.curveProgress;
    return p?.known === true ? `On curve ${Math.min(100, p.amount * 100).toFixed(p.amount < 0.1 ? 1 : 0)}%` : 'On curve';
  }
  return 'Not listed yet';
}

const dated = (at: number): string =>
  new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function InfoPanel({ facts, about, cap, odds = null, now, insidor = null, shownPostId = null }: {
  facts: TokenFacts;
  /** The coin's market cap as the page's head shows it, for each holder's dollars. */
  cap: Measured;
  /** Null while it loads or when it could not be read: its numbers are then dashes. */
  about: CoinAbout | null;
  /** The launch history; null while it loads or when it could not be read, and the block is then not drawn. */
  odds?: CoinOdds | null;
  now: number;
  /** The page's own Insidor facts: the narrative and the coin's origin, when it has them. */
  insidor?: ReactNode;
  /** The post the page's head already shows as its card (TokenView's viral post): left out here. */
  shownPostId?: string | null;
}) {
  const unread: Measured = { known: false, pending: about === null ? 'not_read_yet' : 'not_reported' };
  /* The holders, read when this tab opens (HoldersCard.tsx): the stats and the card share the one read. */
  const holdersLoad = useCoinHolders(facts.coinId);
  const held = holdersRead(holdersLoad);
  const waiting = pendingRendered(holdersLoad.state === 'loading' ? 'not_read_yet' : 'unreadable');
  const launched = about?.launchedAt.known === true ? about.launchedAt : facts.launchedAt;
  /* ★ THE HEAD'S POST IS NOT SAID AGAIN (the owner, 2026-11-24: "why does it show the post at the bottom of info
     again"): the card over the chart is this same post, so the tab lists only the other posts naming the coin. */
  const posts = (about?.posts ?? []).filter((p) => p.postId !== shownPostId);
  const total = holderCountText(held, about?.holders ?? unread);
  /* The creator as the launch's own record names it, else the market profile's. */
  const dev = (held?.devInfo.kind === 'recorded' ? held.devInfo.wallet : null) ?? about?.creator ?? null;

  return (
    <div className={styles['info']}>
      <LaunchOdds odds={odds} />

      <HoldersSummary
        held={held}
        waiting={waiting}
        holders={held?.realHolders.kind === 'read' ? wholeCount(held.realHolders.real) : total}
      />

      <HoldersList load={holdersLoad} cap={cap} count={total} />

      <p className={styles['foot']}>
        <span>Pool <b><Value r={held === null ? waiting : shareTenth(held.pools)} /></b></span>
        <span>
          Dev{' '}
          {dev !== null ? (
            <a href={`https://solscan.io/account/${dev}`} target="_blank" rel="noopener noreferrer"><b>{dev.slice(0, 4)}…{dev.slice(-4)}</b></a>
          ) : (
            <Value r={pendingRendered(about === null ? 'not_read_yet' : 'not_reported')} />
          )}
          {launched.known ? <>, {dated(launched.at)}</> : null}
        </span>
      </p>

      {insidor !== null || posts.length > 0 ? <h3 className={styles['section']}>On Insidor</h3> : null}
      {insidor}
      {posts.map((p) => {
        const said = evidenceFacts(p.evidence);
        const body = (
          <>
            <span className={styles['postHead']}>
              <span className={styles['kicker']}>{p.own ? "This post's coin" : 'Uses this post’s name'}</span>
              {p.permalink !== null ? <ChevronIcon size={16} /> : null}
            </span>
            <span className={styles['post']}>
              <Thumb url={p.thumbUrl} size={48} />
              <span className={styles['postText']}>
                <span className={styles['by']}>
                  <b>{p.authorLabel}</b>
                  <span>{p.sourceLabel}</span>
                  <Value r={formatAge(p.postedAt, now as never)} />
                </span>
                <span className={styles['excerpt']}>{p.excerpt}</span>
              </span>
            </span>
            {said.length > 0 ? <span className={styles['facts']}>{said.join(', ')}</span> : null}
          </>
        );
        return (
          <div key={p.postId} className={styles['card']}>
            {p.permalink !== null ? <a className={styles['cardLink']} href={p.permalink} target="_blank" rel="noopener noreferrer">{body}</a> : <div>{body}</div>}
            {p.story !== null ? (
              <a className={styles['storyLink']} href={hrefFor({ screen: 'story', storyId: p.story.storyId })}>
                In {p.story.title} <ChevronIcon size={14} />
              </a>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

/**
 * ★ THE HOLDER COUNT, OURS FIRST (2026-11-24; the owner: "some tokens its not showing holder count"): every
 * holder counted from the chain when the tab's holders read has them; past what that read holds, the market
 * source's count, else "10K+"; the market source's alone while the read is on its way.
 */
function holderCountText(held: ReturnType<typeof holdersRead>, market: Measured): Rendered {
  if (held !== null && held.holderCount.kind === 'read') {
    if (!held.holderCount.atLeast) return wholeCount(held.holderCount.count);
    if (market.known && market.amount >= held.holderCount.count) return wholeCount(market.amount);
    return value(`${compact(held.holderCount.count)}+`);
  }
  return market.known ? wholeCount(market.amount) : formatCount(market);
}

/** A count as it was counted: "3,435", every digit, where the short form would round a holder count to "3.4K". */
function wholeCount(n: number): Rendered {
  return value(Math.round(n).toLocaleString('en-US'));
}
