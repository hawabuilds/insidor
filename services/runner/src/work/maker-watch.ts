/**
 * THE MAKERS, WATCHED BY NAME EVERY MINUTE (Policy.feed.makerCoin.watch; the owner, 2026-12-10, after
 * $TWO: "it shouldnt take 30 mins for us to find the post after he posted"). @imadvay posted $TWO's
 * address at 12:09; the open search found that post at 12:39 and the maker step pushed it 26 seconds
 * later, at a $47.8K cap — at 12:10 it was $18.0K. The maker step (work/maker-coin.ts) is only as fast
 * as something finds the maker's post, and the open search finds a small account's post late or never.
 *
 * Each pass, in the key people's loop just before the maker step:
 *
 *   1. list   the authors of a post read at `minReach` views or more that `minCoins` coins or more
 *             linked in the last `withinMs` (internal.coin_post_link), most coins first, at most `max`,
 *             read again every `listEveryMs`; the key people are left out (their own ask has them)
 *   2. ask    them in groups of `accountsPerAsk`, every group at once, each from the last minute its
 *             accounts were answered (`maxWindowMs` back at most), charged to lane 'maker_watch'
 *   3. store  what comes back — and nothing else. The maker step that runs next reads every post first
 *             seen in its window, whoever found it, so an address post stored here is pushed this minute
 *
 * ★ STORED, NEVER CREDITED TO A LANE, SO NEVER JUDGED HERE. These accounts post all day (the list's
 * top is news and big names whose post was coined), and judging every post would cost more than the
 * asks. The maker step needs no judge: the address is in the maker's own words. A post of theirs that
 * goes viral still reaches For You the usual way, through the search that would have found it anyway.
 *
 * ★ PACED LIKE THE ACCOUNT WATCH: the day's cap is released evenly from 00:00 UTC (with the search day's
 * `aheadMs` early), so a busy morning cannot spend the evening's watch.
 *
 * ★ MOST OF THE LIST IS NOT A MAKER, AND THAT IS FINE. The push still needs the maker step's every rule —
 * at most `maxAddressesPerAuthor` addresses in 30 days, the coin about the maker's post, the coin alive —
 * so a news account that posts a shill is not pushed. The list only decides whose posts we have in time.
 *
 * What breaks if changed carelessly: crediting these posts to a lane sends thousands of posts a day to
 * the judge; one `since` for all accounts lets one failing group hold back (and re-bill) every other.
 */

import type { Author, Item, Millis } from '@insidor/contracts';
import type { DiscoveryQuery, PlatformAdapter } from '@insidor/contracts/ports/platform.ts';
import type { Policy } from '@insidor/contracts/policy.ts';

import { errorText } from '../log.ts';
import { turnedGroups } from './account-watch.ts';
import type { FoundLane } from './arrivals.ts';
import type { CappedLane } from './lane-ledger.ts';
import { laneSearch, type LaneSearchDeps } from './lane-search.ts';

/** The day the asks are charged to (internal.lane_spend). */
export const MAKER_WATCH_LANE: CappedLane = 'maker_watch';

/** What the text source takes as an account name; anything else would break the whole group's ask. */
const HANDLE = /^[a-z0-9_]{1,15}$/;
const DAY_MS = 86_400_000;

export interface MakerWatchDeps extends LaneSearchDeps {
  readonly sources: () => readonly PlatformAdapter[];
  /** Watched by their own ask already (the key people), lower case, no @. */
  readonly exclude: readonly string[];
  /** The hot makers' handles, most coins first (store PgMakerCoinRepo `hotMakers`). */
  readonly makers: (sinceMs: number, minReach: number, minCoins: number, max: number) => Promise<readonly string[]>;
  readonly policy: Policy;
}

export interface MakerWatchState {
  list: readonly string[];
  listedAt: number | null;
  /** Per account, where its last answered ask began: the list changes, an account's minutes do not. */
  readonly since: Map<string, number>;
}

export const makerWatchState = (): MakerWatchState => ({ list: [], listedAt: null, since: new Map() });

export interface MakerWatchResult {
  readonly watched: number;
  readonly asks: number;
  readonly returned: number;
  readonly usd: number;
}

const NONE: MakerWatchResult = { watched: 0, asks: 0, returned: 0, usd: 0 };

/** The handles to ask: lower case, no @, a name the source takes, not excluded, each once, at most `max`. Pure. */
export function makerHandles(found: readonly string[], exclude: readonly string[], max: number): readonly string[] {
  const out: string[] = [];
  const skip = new Set(exclude.map((h) => h.replace(/^@/, '').toLowerCase()));
  for (const raw of found) {
    const h = raw.replace(/^@/, '').toLowerCase();
    if (!HANDLE.test(h) || skip.has(h) || out.includes(h)) continue;
    out.push(h);
    if (out.length >= max) break;
  }
  return out;
}

/** Where a group's ask begins: its least-recently answered account's minute, never further back than `maxWindowMs`. Pure. */
export function groupSince(group: readonly string[], since: ReadonlyMap<string, number>, now: number, everyMs: number, maxWindowMs: number): number {
  const at = Math.min(...group.map((h) => since.get(h) ?? now - everyMs));
  return Math.max(now - maxWindowMs, at);
}

export async function makerWatchPass(deps: MakerWatchDeps, state: MakerWatchState): Promise<MakerWatchResult> {
  const m = deps.policy.feed.makerCoin;
  const p = m.watch;
  if (!m.on || !p.on) return NONE;
  /* The text source: the one that asks accounts beside a catch-all search (as the key people's). */
  const source = deps.sources().find((a) => a.capabilities.discovery.includes('account') && a.capabilities.discovery.includes('catchall'));
  if (source === undefined) return NONE;
  const now = deps.now();

  /* 1. The list, read again when due; a failed read keeps the last one. */
  if (state.listedAt === null || now - state.listedAt >= p.listEveryMs) {
    try {
      state.list = makerHandles(await deps.makers(now - p.withinMs, p.minReach, p.minCoins, p.max), deps.exclude, p.max);
      state.listedAt = now;
      for (const h of state.since.keys()) if (!state.list.includes(h)) state.since.delete(h);
    } catch (e) {
      deps.log.warn('maker watch: the makers could not be read; the last list is asked', { err: errorText(e) });
    }
  }
  if (state.list.length === 0) return NONE;

  /* 2 and 3. Every group at once, under one deadline; stored with no lane (see the header). */
  const deadline = (now + p.passDeadlineMs) as Millis;
  const sinceDayMs = ((now % DAY_MS) + DAY_MS) % DAY_MS;
  const paced = p.cap.dailyUsd * Math.min(1, (sinceDayMs + deps.policy.feed.searchDay.aheadMs) / DAY_MS);
  const store = (items: readonly Item[], authors: readonly Author[], _lane?: FoundLane | null): Promise<number> => deps.store(items, authors, null);
  const groups = turnedGroups(state.list, p.accountsPerAsk, deps.policy.feed.keyPeople.everyMs, now);
  const results = await Promise.all(
    groups.map(async (group) => {
      const query: DiscoveryQuery = {
        mode: 'account',
        term: group[0] ?? '',
        terms: group,
        sinceMs: groupSince(group, state.since, now, deps.policy.feed.keyPeople.everyMs, p.maxWindowMs) as Millis,
        untilMs: null,
        limit: deps.policy.feed.pageLimit,
        cursor: null,
      };
      const r = await laneSearch({ ...deps, store }, { adapter: source, query, lane: 'account', ledgerLane: MAKER_WATCH_LANE, cap: { ...p.cap, dailyUsd: paced }, maxPages: p.maxPagesPerAsk, deadline });
      /* Forward from this ask's start only when it answered; a failed or cut ask keeps its minutes. */
      if (r.end === 'done' || r.end === 'pages') for (const h of group) state.since.set(h, now);
      else if (r.end === 'failed') deps.log.warn('maker watch: a group failed; its minutes are asked again next pass', { first: group[0], err: r.error });
      return r;
    }),
  );
  const out: MakerWatchResult = {
    watched: state.list.length,
    asks: results.filter((r) => r.pages > 0).length,
    returned: results.reduce((s, r) => s + r.returned, 0),
    usd: results.reduce((s, r) => s + r.usd, 0),
  };
  if (out.returned > 0) deps.log.info('maker watch pass', { ...out, ends: results.map((r) => r.end).join(','), ms: deps.now() - now });
  return out;
}
