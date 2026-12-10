/**
 * THE COMEBACK, IN THE RUNNER (Policy.runnerLink.comeback, policy.v308; core match/comeback.ts; 0222): every
 * `everyMs`, the older coins bought in the last hours whose tied posts' authors posted again, each new post
 * against its coin's minutes, and a row written the minute a coin woke after its author's new post.
 *
 * The case (the owner, 2026-12-10): Michael Saylor posted on 5 Dec, and $LAURA — made for his 6 Nov post —
 * went from $6K to $16K within ten minutes; on 6 Dec it did it again and then ran to $383K. Forty-one new
 * coins linked the new post and none passed $12K; the old coin was never weighed for it, the surge alert
 * wanted two posts in two days, and nobody was told. This step ties such a coin to the new post. What the row
 * then does is the readers' business: the projector shows the coin on the post's card and lets the post into
 * For You (services/project), notify pushes it once (services/notify comeback-push.ts).
 *
 * Its own step, beside the one-coin rule rather than inside it: that rule weighs the coins found for a post in
 * its first hours by who buys them, holds its pick against a rival's lead, and would never take a month-old
 * coin it never found. Here there is nothing to weigh — the author posted, their coin woke — and the answer
 * has to come within the minute, every time it happens again.
 *
 * ★ ONLY A COIN THAT TRADED IS LOOKED AT. The pass starts from the older coins with a busy minute since the
 * window began (store comeback.ts `busy`, on the candle bucket index), then asks which of them are tied to an
 * author who posted since. Starting from the authors instead reads launchers' thousands of tied posts.
 *
 * What breaks if changed carelessly: the window. A new post is looked at for `withinMs` after we stored it and
 * the coin's minutes from `baselineMs` before it; a pass that read only the newest minutes would see the wake
 * but not the close at the post, and call every busy minute of a busy coin a comeback.
 */

import type { Policy } from '@insidor/contracts/policy.ts';
import { comebackWake } from '@insidor/core';
import type { ComebackCandle, ComebackPair, ComebackRecord } from '@insidor/store';

import { errorText, type Logger } from '../log.ts';

export interface ComebackDeps {
  readonly busy: (sinceMs: number, minBuys: number, minCapUsd: number, olderThanMs: number) => Promise<readonly string[]>;
  readonly pairs: (addresses: readonly string[], postsSinceMs: number, earlierThanMs: number) => Promise<readonly ComebackPair[]>;
  readonly minutes: (addresses: readonly string[], sinceMs: number) => Promise<ReadonlyMap<string, readonly ComebackCandle[]>>;
  readonly recorded: (itemIds: readonly string[]) => Promise<ReadonlySet<string>>;
  readonly record: (r: ComebackRecord) => Promise<boolean>;
  readonly policy: Policy;
  readonly log: Logger;
  readonly now: () => number;
}

/** What one pass wrote. */
export interface ComebackFound {
  readonly busy: number;
  readonly pairs: number;
  readonly woke: readonly ComebackRecord[];
}

const NONE: ComebackFound = { busy: 0, pairs: 0, woke: [] };

export async function comebackPass(deps: ComebackDeps): Promise<ComebackFound> {
  const P = deps.policy.runnerLink.comeback;
  if (!P.on) return NONE;
  const now = deps.now();
  const postsSinceMs = now - P.withinMs;
  /* A coin busy since the oldest post we still look at could have woken for it. */
  const busy = await deps.busy(postsSinceMs, P.minBuys, P.minCapUsd, P.earlierThanMs);
  if (busy.length === 0) return NONE;
  const all = await deps.pairs(busy, postsSinceMs, P.earlierThanMs);
  /* Newest posts first, at most `postsPerPass` of them; a pair already written is never weighed again. */
  const newest = [...new Set([...all].sort((a, b) => b.postedMs - a.postedMs).map((p) => p.itemId))].slice(0, P.postsPerPass);
  const keep = new Set(newest);
  const done = await deps.recorded(newest);
  const open = all.filter((p) => keep.has(p.itemId) && !done.has(`${p.itemId}|${p.address}`));
  if (open.length === 0) return { busy: busy.length, pairs: all.length, woke: [] };
  const from = Math.min(...open.map((p) => p.postedMs)) - P.baselineMs;
  const minutes = await deps.minutes([...new Set(open.map((p) => p.address))], from);
  const woke: ComebackRecord[] = [];
  for (const p of open) {
    const w = comebackWake(minutes.get(p.address) ?? [], p.postedMs, P);
    if (w === null) continue;
    const r: ComebackRecord = { itemId: p.itemId, address: p.address, earlierItemId: p.earlierItemId, wokeAtMs: w.bucketMs, capUsd: w.capUsd, baselineUsd: w.baselineUsd, buys: w.buys };
    try {
      if (await deps.record(r)) {
        woke.push(r);
        deps.log.info('comeback: an older coin woke after its author posted again', { item: p.itemId, address: p.address, earlier: p.earlierItemId, capUsd: Math.round(w.capUsd), baselineUsd: Math.round(w.baselineUsd), buys: w.buys, minutesAfterPost: Math.round((w.bucketMs - p.postedMs) / 60_000) });
      }
    } catch (e) {
      deps.log.error('comeback: the wake could not be written', { item: p.itemId, address: p.address, err: errorText(e) });
    }
  }
  return { busy: busy.length, pairs: all.length, woke };
}
