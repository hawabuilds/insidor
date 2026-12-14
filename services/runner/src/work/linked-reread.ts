/**
 * THE POST A COIN LINKS, READ AGAIN WHILE PEOPLE LOOK AT THE COIN (Policy.feed.linkedReread; the
 * owner, 2026-11-24: the token page showed "0 views" on posts that went viral).
 *
 * The token page's post card shows the views of the post a coin's launch links, read from the
 * stored post (public.item.counters). The coin's link step (work/coin-links.ts) fetches that post
 * once, usually seconds after it was posted, and nothing fetched it again: TRACK and the readings
 * loop re-read feed posts into public.observation, which the read service cannot see and which
 * leaves item.counters as it was. So this pass fetches the post again WHOLE, through the same
 * `readMissing` the link step uses, and storing it rewrites the count the page reads (and appends
 * the reading, as any arrival does).
 *
 * Its own step on its own loop and ledger lane ('linked_reread'), so it can never hold up the link
 * step, discovery or the judge, and its money is bounded on its own: `dailyUsd` a UTC day, counted
 * in internal.lane_spend so a restart does not hand it a fresh day.
 *
 * ★ IT FAILS CLOSED. A ledger that cannot be read reads nothing (lane-ledger.ts); a source with no
 * adapter, or no lookup, reads nothing; a dry run prices and reads nothing (readMissing).
 * ★ NO LANE IS CREDITED. A post read here is stored with no finder lane, so it is never queued for
 * the judge or shown because of this read; only its count changes.
 *
 * ★ THE NEWS PUSH'S POSTS TOO (policy.v325, `news`): a post picked for a coin over a day old is read again every
 * `news.minGapMs` while the older coin's news push waits on its views (services/notify news-push.ts) — $Poppy's post
 * was read once at 0, 52 s after it was posted, and never again. First in the pass, on the same day's cap.
 *
 * ★ A POST THE SOURCE DOES NOT RETURN WAITS A DAY (`wantedWithinMs`). A deleted or protected post
 * comes back as nothing, its stored count never moves, so the query names it again every pass; on
 * the first day live, 6 such posts were asked every five minutes, $0.26 a day of the $0.30. The
 * memory is the process's own (`linkedRereadMemory`): a restart asks each once more, no more.
 *
 * What breaks if changed carelessly: the cap check comes BEFORE the read, priced on the whole
 * batch. Checking after would let a pass spend past the day by a batch every five minutes.
 */

import type { Millis, Policy } from '@insidor/contracts';
import type { PlatformAdapter } from '@insidor/contracts/ports/platform.ts';
import type { PlatformRegistry } from '@insidor/platform-registry';
import type { LinkedRereadDue } from '@insidor/store';

import type { Logger } from '../log.ts';
import { readMissing, type CoinLinkDeps } from './coin-links.ts';
import type { LaneLedger } from './lane-ledger.ts';

export interface LinkedRereadDeps extends Pick<CoinLinkDeps, 'items' | 'store' | 'meter' | 'mode'> {
  readonly due: (wantedSince: number, postedAfter: number, readBefore: number, limit: number) => Promise<readonly LinkedRereadDue[]>;
  /** The posts the older coin's news push waits on for views (store linked-reread.ts NEWS_DUE_SQL); absent: none. */
  readonly newsDue?: (pickedSince: number, olderThanMs: number, postedAfter: number, readBefore: number, minReach: number, limit: number) => Promise<readonly LinkedRereadDue[]>;
  readonly platforms: Pick<PlatformRegistry, 'get' | 'has'>;
  readonly ledger: LaneLedger;
  readonly policy: Policy;
  readonly log: Logger;
  readonly now: () => Millis;
}

/** Posts asked for and not returned, by id, with when: skipped until `wantedWithinMs` has passed. */
export type LinkedRereadMemory = Map<string, number>;
export const linkedRereadMemory = (): LinkedRereadMemory => new Map();

export interface LinkedRereadResult {
  /** Posts due this pass. */
  readonly due: number;
  /** Posts read again. */
  readonly read: number;
  readonly usd: number;
  /** Why a due pass read nothing: 'off', 'ledger', 'cap', or null when it read or had nothing due. */
  readonly held: 'off' | 'ledger' | 'cap' | null;
}

const NONE: LinkedRereadResult = { due: 0, read: 0, usd: 0, held: null };

export async function linkedRereadPass(deps: LinkedRereadDeps, unreturned: LinkedRereadMemory = linkedRereadMemory()): Promise<LinkedRereadResult> {
  const r = deps.policy.feed.linkedReread;
  if (!r.on) return { ...NONE, held: 'off' };
  const now = deps.now();
  for (const [id, at] of unreturned) if (now - at >= r.wantedWithinMs) unreturned.delete(id);
  /* Asked for past the ones waiting, so they do not take the pass's room. */
  /* The news push's posts first: few, and a push waits on each (policy.v325). */
  const N = deps.policy.notify.launch.newsPush;
  const news = r.news.on && N.on && deps.newsDue !== undefined
    ? await deps.newsDue(now - N.withinMs, N.olderThanMs, now - N.postMaxAgeMs, now - r.news.minGapMs, N.minReach, r.perPass + unreturned.size)
    : [];
  const linked = await deps.due(now - r.wantedWithinMs, now - r.maxPostAgeMs, now - r.minGapMs, r.perPass + unreturned.size);
  const seenIds = new Set<string>();
  const named = [...news, ...linked].filter((d) => !seenIds.has(d.itemId) && seenIds.add(d.itemId) !== undefined);
  const due = named.filter((d) => !unreturned.has(d.itemId)).slice(0, r.perPass);
  if (due.length === 0) return NONE;

  const wanted = new Map<string, { readonly adapter: PlatformAdapter; readonly sourceItemId: string }>();
  for (const d of due) {
    if (!deps.platforms.has(d.source as never)) continue;
    wanted.set(d.itemId, { adapter: deps.platforms.get(d.source as never), sourceItemId: d.sourceItemId });
  }
  if (wanted.size === 0) return { ...NONE, due: due.length };

  const spent = await deps.ledger.spent('linked_reread', now);
  if (spent === null) return { ...NONE, due: due.length, held: 'ledger' };
  let priced = 0;
  for (const adapter of new Set([...wanted.values()].map((w) => w.adapter))) {
    priced += adapter.estimate({ kind: 'observe', sourceItemIds: [...wanted.values()].filter((w) => w.adapter === adapter).map((w) => w.sourceItemId) }).usd;
  }
  if (spent + priced > r.dailyUsd) {
    deps.log.info('linked posts wait: the day is spent', { due: due.length, spentUsd: spent, capUsd: r.dailyUsd });
    return { ...NONE, due: due.length, held: 'cap' };
  }

  const returned = new Set<string>();
  const store: LinkedRereadDeps['store'] = async (items, authors) => {
    for (const i of items) returned.add(String(i.itemId));
    return deps.store(items, authors);
  };
  const result = await readMissing({ ...deps, store }, wanted, r.perPass, 'linked posts read again', new Set(wanted.keys()));
  if (result.usd > 0) await deps.ledger.add('linked_reread', deps.now(), result.usd);
  /* Only a read that was made: a dry run, a spent line or a failed call returned nothing for a reason that is not the post's. */
  if (result.usd > 0) for (const id of wanted.keys()) if (!returned.has(id)) unreturned.set(id, now);
  deps.log.info('linked posts read again', { due: due.length, read: result.postsRead, usd: result.usd, waiting: unreturned.size });
  return { due: due.length, read: result.postsRead, usd: result.usd, held: null };
}
