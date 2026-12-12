/**
 * THE STORY SURGE AND ITS PVP, IN THE RUNNER (Policy.runnerLink.surge, core match/story-surge.ts): every
 * `everyMs`, the minutes of our own candles with a burst of buying, each burst on an older coin of a
 * story looked at by the core rule, and the owner told — at once, in plain facts — "$FIONA is surging:
 * $44K, 409 buys this minute", with the story's other coins being bought beside it. Then, for a few
 * hours, which coin of that story is worth most, and a second alert each time the lead changes hands:
 * "PvP on FIONA: $FIONA passed $Fiona".
 *
 * Why its own step: nothing else looks at an older coin between its tie and its pick. The one-coin
 * rule weighs a post's coins on readings the market reader takes every few hours for a coin like this,
 * the trade feed's watch ended an hour after the coin's last tie, and the missed-runner net waits for
 * $500K. On 19 Nov "Fiona the Hippo" went from $7K to $44K in the minute 20:53 and to $184K by 20:59;
 * the pick moved to it at 21:28 and nothing was ever said of the PvP. This reads the candles the chart
 * already writes every five seconds for every coin with a burst of trades, so the surge is the reading.
 *
 *   find    the minutes since `recentMs` with `minBuys` buys at `minCapUsd` or more (store bursts)
 *   story   the posts tied to each of those coins in `postsWithinMs`, and the name most of them were
 *           given (core `storyOf`); the coin's hourly closes for its baseline (core `baselineOf`)
 *   surge   core `surges`; the rivals are the coins tied to the same posts that closed a minute in the
 *           last `freshMs` (core `rivalsOf`)
 *   pvp     each surged story is followed for `pvpWithinMs`: its posts' coins' newest closes, and the
 *           coin worth most (core `leaderOf`). A new leader is the PvP alert once it has led for
 *           `pvpHoldMs` in a row (policy.v318: PATRICK changed hands four times in 25 minutes on 11 Dec);
 *           the first look only remembers who leads, so the surge alert and the first PvP never say the
 *           same thing.
 *   tell    the owner only (kind 'outage', as the early pick and the missed-runner net), opening the
 *           coin's chart. Once a coin a UTC day for the surge, once a coin a story a UTC day for the
 *           PvP: the subject carries the day, and the deliverer's claim drops a repeat (0044), so a
 *           restart says nothing twice.
 *
 * What breaks if changed carelessly: remembering the told subjects only after the queue succeeds.
 * A failed queue then retries next pass, as it should; remembering first would lose the alert, and
 * not remembering at all would queue the same row every twenty seconds for the day.
 */

import type { Policy } from '@insidor/contracts/policy.ts';
import { baselineOf, leaderOf, rivalsOf, storyKey, storyOf, surges, type StoryCap, type SurgeCoin } from '@insidor/core';
import type { BurstMinute, CoinClose, StoryTie } from '@insidor/store';

import { errorText, type Logger } from '../log.ts';
import type { OwnerQueue } from '../supplier-warnings.ts';

export interface StorySurgeDeps {
  readonly bursts: (sinceMs: number, minBuys: number, minCapUsd: number) => Promise<readonly BurstMinute[]>;
  readonly ties: (addresses: readonly string[], sinceMs: number) => Promise<readonly StoryTie[]>;
  readonly coinsOfPosts: (itemIds: readonly string[], sinceMs: number) => Promise<readonly StoryTie[]>;
  readonly hours: (addresses: readonly string[], sinceMs: number) => Promise<ReadonlyMap<string, readonly { bucketMs: number; capUsd: number }[]>>;
  readonly closes: (addresses: readonly string[], sinceMs: number) => Promise<readonly CoinClose[]>;
  readonly ownerWallets: readonly string[];
  readonly owner: OwnerQueue | null;
  readonly policy: Policy;
  readonly log: Logger;
  readonly now: () => number;
}

/** A story being followed after its surge: its posts, until when, and who led at the last look. */
interface Followed {
  readonly story: string;
  /** The name as the judge wrote it most often, for the alert's words. */
  readonly label: string;
  readonly itemIds: ReadonlySet<string>;
  untilMs: number;
  leader: string | null;
  /** The coin that has led since `sinceMs` without being told yet (`surge.pvpHoldMs`); null when the leader still leads. */
  challenger: { readonly address: string; readonly sinceMs: number } | null;
}

export interface StorySurgeState {
  readonly told: Set<string>;
  readonly followed: Map<string, Followed>;
}

export const newStorySurgeState = (): StorySurgeState => ({ told: new Set(), followed: new Map() });

/** What one pass found: the surges and the lead changes, told or not. */
export interface StorySurgeFound {
  readonly surges: readonly { readonly address: string; readonly story: string; readonly capUsd: number; readonly buys: number; readonly rivals: number }[];
  readonly passes: readonly { readonly story: string; readonly address: string; readonly passed: string; readonly capUsd: number }[];
}

const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
export const surgeSubject = (address: string, atMs: number): string => `story-surge|${address}|${day(atMs)}`;
export const pvpSubject = (story: string, address: string, atMs: number): string => `story-pvp|${story}|${address}|${day(atMs)}`;

/** The name the judge wrote most often for the story's key, as it wrote it. */
function labelOf(story: string, ties: readonly StoryTie[]): string {
  const counts = new Map<string, number>();
  for (const t of ties) if (t.name !== null && storyKey(t.name) === story) counts.set(t.name, (counts.get(t.name) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? story;
}

const coinFacts = (c: { address: string; symbol: string | null; name: string | null; capUsd: number }) => ({ address: c.address, ticker: c.symbol, name: c.name, capUsd: Math.round(c.capUsd) });

export async function storySurgePass(deps: StorySurgeDeps, state: StorySurgeState): Promise<StorySurgeFound> {
  const P = deps.policy.runnerLink.surge;
  const now = deps.now();
  const bars = { minBuys: P.minBuys, minCapUsd: P.minCapUsd, riseRatio: P.riseRatio, olderThanMs: P.olderThanMs, minPosts: P.minPosts, baselineMs: P.baselineMs };
  const found: { surges: StorySurgeFound['surges'][number][]; passes: StorySurgeFound['passes'][number][] } = { surges: [], passes: [] };

  /* ── find: the older coins' bursts ───────────────────────────────── */
  const bursts = (await deps.bursts(now - P.recentMs, P.minBuys, P.minCapUsd)).filter((b) => b.launchedAtMs !== null && b.bucketMs - b.launchedAtMs >= P.olderThanMs);
  const fresh = bursts.filter((b) => !state.told.has(surgeSubject(b.address, b.bucketMs)));
  if (fresh.length > 0) {
    const addresses = [...new Set(fresh.map((b) => b.address))];
    const ties = await deps.ties(addresses, now - P.postsWithinMs);
    const tiesOf = new Map<string, StoryTie[]>();
    for (const t of ties) tiesOf.set(t.address, [...(tiesOf.get(t.address) ?? []), t]);
    const storied = addresses.filter((a) => new Set((tiesOf.get(a) ?? []).map((t) => t.itemId)).size >= P.minPosts);
    const hours = await deps.hours(storied, now - P.baselineMs - P.recentMs);
    /* The earliest burst minute of each coin first: that is the surge's own minute. */
    for (const b of [...fresh].sort((x, y) => x.bucketMs - y.bucketMs)) {
      const own = tiesOf.get(b.address) ?? [];
      /* ★ A coin whose posts carry no judge's name (a link alone, policy.v308) is its own story, under its ticker. */
      const named = storyOf(own.map((t) => t.name));
      const coin: SurgeCoin = { address: b.address, launchedAtMs: b.launchedAtMs, posts: new Set(own.map((t) => t.itemId)).size, story: named ?? (b.symbol === null || storyKey(b.symbol) === '' ? null : storyKey(b.symbol)) };
      const subject = surgeSubject(b.address, b.bucketMs);
      if (state.told.has(subject) || coin.story === null) continue;
      const baseline = baselineOf(hours.get(b.address) ?? [], b.bucketMs, P.baselineMs);
      if (!surges(coin, { bucketMs: b.bucketMs, buys: b.buys, capUsd: b.capUsd }, baseline, bars)) continue;
      const story = coin.story;
      const itemIds = new Set(own.map((t) => t.itemId));
      const caps = await storyCaps(deps, story, itemIds, now - P.postsWithinMs, now - P.freshMs);
      const rivals = rivalsOf(b.address, story, caps.caps, now - P.freshMs, P.minCapUsd);
      const label = labelOf(story, own);
      const facts = {
        what: 'story-surge',
        story: label,
        ...coinFacts({ address: b.address, symbol: b.symbol, name: b.name, capUsd: b.capUsd }),
        baselineUsd: baseline === null ? null : Math.round(baseline),
        buys: b.buys,
        minuteAt: new Date(b.bucketMs).toISOString(),
        launchedAt: b.launchedAtMs === null ? null : new Date(b.launchedAtMs).toISOString(),
        posts: coin.posts,
        rivals: rivals.slice(0, 3).map((r) => coinFacts({ ...r, symbol: caps.facts.get(r.address)?.symbol ?? null, name: caps.facts.get(r.address)?.name ?? null })),
      };
      if (await tell(deps, subject, facts, b.address)) state.told.add(subject);
      found.surges.push({ address: b.address, story, capUsd: b.capUsd, buys: b.buys, rivals: rivals.length });
      deps.log.info('story surge', { address: b.address, story, capUsd: Math.round(b.capUsd), buys: b.buys, baselineUsd: baseline === null ? null : Math.round(baseline), rivals: rivals.length });
      /* Follow the story for the PvP; its first look remembers the leader and says nothing. */
      const followed = state.followed.get(story);
      const lead = leaderOf(story, caps.caps, now - P.freshMs, P.minCapUsd);
      if (followed === undefined) state.followed.set(story, { story, label, itemIds, untilMs: now + P.pvpWithinMs, leader: lead?.address ?? null, challenger: null });
      else followed.untilMs = now + P.pvpWithinMs;
    }
  }

  /* ── pvp: the followed stories' lead ─────────────────────────────── */
  for (const [story, f] of state.followed) {
    if (now > f.untilMs) {
      state.followed.delete(story);
      continue;
    }
    const caps = await storyCaps(deps, story, f.itemIds, now - P.postsWithinMs, now - P.freshMs);
    const lead = leaderOf(story, caps.caps, now - P.freshMs, P.minCapUsd);
    if (lead === null) continue;
    if (lead.address === f.leader) {
      /* The leader took it back inside the hold: the flip was never news. */
      f.challenger = null;
      continue;
    }
    const before = f.leader === null ? undefined : caps.caps.find((c) => c.address === f.leader);
    /* ★ THE HOLD (policy.v318): a new leader must lead `pvpHoldMs` in a row before it is told. */
    if (f.leader !== null && before !== undefined && P.pvpHoldMs > 0) {
      if (f.challenger?.address !== lead.address) {
        f.challenger = { address: lead.address, sinceMs: now };
        continue;
      }
      if (now - f.challenger.sinceMs < P.pvpHoldMs) continue;
    }
    f.challenger = null;
    const subject = pvpSubject(story, lead.address, now);
    if (f.leader !== null && before !== undefined && !state.told.has(subject)) {
      const facts = {
        what: 'story-pvp',
        story: f.label,
        ...coinFacts({ ...lead, symbol: caps.facts.get(lead.address)?.symbol ?? null, name: caps.facts.get(lead.address)?.name ?? null }),
        passed: coinFacts({ ...before, symbol: caps.facts.get(before.address)?.symbol ?? null, name: caps.facts.get(before.address)?.name ?? null }),
      };
      if (await tell(deps, subject, facts, lead.address)) state.told.add(subject);
      found.passes.push({ story, address: lead.address, passed: before.address, capUsd: lead.capUsd });
      deps.log.info('story pvp', { story, address: lead.address, capUsd: Math.round(lead.capUsd), passed: before.address, passedCapUsd: Math.round(before.capUsd) });
    }
    /* A leader that went quiet is not "passed": only a fresh rival over a fresh leader is news. */
    if (before !== undefined || f.leader === null) f.leader = lead.address;
  }
  return found;
}

/** The coins tied to a story's posts, with their newest close since `freshFromMs`, and their names. */
async function storyCaps(deps: StorySurgeDeps, story: string, itemIds: ReadonlySet<string>, tiedSinceMs: number, freshFromMs: number): Promise<{ readonly caps: readonly StoryCap[]; readonly facts: ReadonlyMap<string, CoinClose> }> {
  const coins = [...new Set((await deps.coinsOfPosts([...itemIds], tiedSinceMs)).map((t) => t.address))];
  const closes = await deps.closes(coins, freshFromMs);
  return { caps: closes.map((c) => ({ address: c.address, story, capUsd: c.capUsd, atMs: c.atMs })), facts: new Map(closes.map((c) => [c.address, c] as const)) };
}

/** Queue the owner's alert; true when it was queued (or there is nobody to tell, so it is spent). */
async function tell(deps: StorySurgeDeps, subject: string, facts: Readonly<Record<string, unknown>>, address: string): Promise<boolean> {
  if (deps.owner === null || deps.ownerWallets.length === 0) return true;
  try {
    for (const userId of await deps.owner.ownerIds(deps.ownerWallets)) await deps.owner.queue(userId, { kind: 'outage', subject, rung: 0, facts, href: `/#/token/solana:${address}` });
    return true;
  } catch (e) {
    deps.log.error('story surge: the owner alert could not be queued', { subject, err: errorText(e) });
    return false;
  }
}
