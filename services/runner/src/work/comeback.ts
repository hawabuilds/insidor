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
 * ★ THE KEY WAKE (Policy.runnerLink.comeback.keyWake, policy.v322; the owner, 2026-12-12, $GROKIA). The same busy
 * coins, beside every post of the key people and Elon (KEY_WAKE_PEOPLE) since a few minutes ago: a coin that wakes
 * within `keyWake.withinMs` after one of them is told to the OWNER ONLY, once per coin and wake minute, with every
 * key post that went up before it. Never tied, never pushed: no rule can say which of the posts moved it — $GROKIA
 * woke a minute after Elon reposted a song with Grok sung by a woman in it, which the coin-and-post question calls
 * "no", and two of Jesse Pollak's posts went up the same minute. The owner looks and decides.
 *
 * What breaks if changed carelessly: the window. A new post is looked at for `withinMs` after we stored it and
 * the coin's minutes from `baselineMs` before it; a pass that read only the newest minutes would see the wake
 * but not the close at the post, and call every busy minute of a busy coin a comeback.
 */

import type { Policy } from '@insidor/contracts/policy.ts';
import { comebackPostFits, comebackWake } from '@insidor/core';
import type { ComebackCandle, ComebackPair, ComebackRecord, KeyWakePair } from '@insidor/store';

import { errorText, type Logger } from '../log.ts';
import type { OwnerQueue } from '../supplier-warnings.ts';

export interface ComebackDeps {
  readonly busy: (sinceMs: number, minBuys: number, minCapUsd: number, olderThanMs: number) => Promise<readonly string[]>;
  readonly pairs: (addresses: readonly string[], postsSinceMs: number, earlierThanMs: number, authorPostsMs: number) => Promise<readonly ComebackPair[]>;
  readonly minutes: (addresses: readonly string[], sinceMs: number) => Promise<ReadonlyMap<string, readonly ComebackCandle[]>>;
  readonly recorded: (itemIds: readonly string[]) => Promise<ReadonlySet<string>>;
  readonly record: (r: ComebackRecord) => Promise<boolean>;
  /** The key wake's reads and its one reader (the owner); `keyPeople` empty or `owner` null: no key wake. */
  readonly keyPairs?: (addresses: readonly string[], postsSinceMs: number, earlierThanMs: number, handles: readonly string[]) => Promise<readonly KeyWakePair[]>;
  readonly keyPeople?: readonly string[];
  readonly owner?: OwnerQueue | null;
  readonly ownerWallets?: readonly string[];
  /** The key wakes already told, by subject: a wake is seen on every pass for minutes and told once. */
  readonly told?: Set<string>;
  readonly policy: Policy;
  readonly log: Logger;
  readonly now: () => number;
}

/** What one pass wrote. */
export interface ComebackFound {
  readonly busy: number;
  readonly pairs: number;
  readonly woke: readonly ComebackRecord[];
  /** Key wakes told to the owner this pass. */
  readonly keyWoke: readonly KeyWake[];
}

/** One coin's wake after key posts: the minute, and every key post before it that it woke after. */
export interface KeyWake {
  readonly address: string;
  readonly symbol: string | null;
  readonly wokeAtMs: number;
  readonly capUsd: number;
  readonly baselineUsd: number;
  readonly buys: number;
  readonly posts: readonly KeyWakePair[];
}

const NONE: ComebackFound = { busy: 0, pairs: 0, woke: [], keyWoke: [] };

/** The key wakes in these pairs: per coin and wake minute, the posts it woke after (core comebackWake, `withinMs` the key wake's). Pure. */
export function keyWakes(pairs: readonly KeyWakePair[], minutes: ReadonlyMap<string, readonly ComebackCandle[]>, bars: Parameters<typeof comebackWake>[2]): readonly KeyWake[] {
  const out = new Map<string, { -readonly [K in keyof KeyWake]: KeyWake[K] } & { posts: KeyWakePair[] }>();
  for (const p of [...pairs].sort((a, b) => a.postedMs - b.postedMs)) {
    const w = comebackWake(minutes.get(p.address) ?? [], p.postedMs, bars);
    if (w === null) continue;
    const key = `${p.address}|${w.bucketMs}`;
    const held = out.get(key);
    if (held !== undefined) {
      if (!held.posts.some((x) => x.itemId === p.itemId)) held.posts.push(p);
      continue;
    }
    out.set(key, { address: p.address, symbol: p.symbol, wokeAtMs: w.bucketMs, capUsd: w.capUsd, baselineUsd: w.baselineUsd, buys: w.buys, posts: [p] });
  }
  return [...out.values()];
}

/** The owner alert's facts (services/notify text.ts `keyWakeText`). */
export function keyWakeFacts(w: KeyWake): Record<string, unknown> {
  return {
    what: 'key-wake',
    ticker: w.symbol ?? '',
    address: w.address,
    capUsd: w.capUsd,
    baselineUsd: w.baselineUsd,
    buys: w.buys,
    minuteAt: new Date(w.wokeAtMs).toISOString(),
    posts: w.posts.map((p) => ({ by: `@${p.handle}`, kind: p.kind, text: p.text.slice(0, 160), item: p.itemId, minutesBefore: Math.round(((w.wokeAtMs - p.postedMs) / 60_000) * 10) / 10 })),
  };
}

export async function comebackPass(deps: ComebackDeps): Promise<ComebackFound> {
  const P = deps.policy.runnerLink.comeback;
  if (!P.on) return NONE;
  const now = deps.now();
  const postsSinceMs = now - P.withinMs;
  /* A coin busy since the oldest post we still look at could have woken for it. */
  const busy = await deps.busy(postsSinceMs, P.minBuys, P.minCapUsd, P.earlierThanMs);
  if (busy.length === 0) return NONE;
  const keyWoke = await keyWakePass(deps, now);
  const read = await deps.pairs(busy, postsSinceMs, P.earlierThanMs, P.authorPostsMs);
  /* ★ Only a post that could have moved the coin (core comebackPostFits, policy.v320): not an account posting all
     day, not a post selling another coin. */
  const all = read.filter((p) => comebackPostFits(p, P.maxAuthorPosts, deps.policy.attention) === null);
  /* Newest posts first, at most `postsPerPass` of them; a pair already written is never weighed again. */
  const newest = [...new Set([...all].sort((a, b) => b.postedMs - a.postedMs).map((p) => p.itemId))].slice(0, P.postsPerPass);
  const keep = new Set(newest);
  const done = await deps.recorded(newest);
  const open = all.filter((p) => keep.has(p.itemId) && !done.has(`${p.itemId}|${p.address}`));
  if (open.length === 0) return { busy: busy.length, pairs: all.length, woke: [], keyWoke };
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
  return { busy: busy.length, pairs: all.length, woke, keyWoke };
}

/** The key wake (the header's ★): never throws; a failed read or queue is logged and tried again next pass. */
async function keyWakePass(deps: ComebackDeps, now: number): Promise<readonly KeyWake[]> {
  const P = deps.policy.runnerLink.comeback;
  const K = P.keyWake;
  const people = deps.keyPeople ?? [];
  if (!K.on || people.length === 0 || deps.keyPairs === undefined || deps.owner === undefined || deps.owner === null) return [];
  const told = deps.told ?? new Set<string>();
  try {
    /* A wake is told while it is at most `pushWithinMs` old: only coins busy since then are read (a few, not the two
       hours' hundred — each read coin costs six hours of its minutes), beside the posts that could precede it. */
    const since = now - P.pushWithinMs - K.withinMs;
    const busy = await deps.busy(now - P.pushWithinMs, P.minBuys, P.minCapUsd, P.earlierThanMs);
    if (busy.length === 0) return [];
    const pairs = await deps.keyPairs(busy, since, P.earlierThanMs, people);
    if (pairs.length === 0) return [];
    const minutes = await deps.minutes([...new Set(pairs.map((p) => p.address))], Math.min(...pairs.map((p) => p.postedMs)) - P.baselineMs);
    const fresh = keyWakes(pairs, minutes, { ...P, withinMs: K.withinMs }).filter((w) => now - w.wokeAtMs <= P.pushWithinMs);
    const out: KeyWake[] = [];
    for (const w of fresh) {
      const subject = `key-wake:${w.address}:${w.wokeAtMs}`;
      if (told.has(subject)) continue;
      const wallets = deps.ownerWallets ?? [];
      if (wallets.length > 0) for (const userId of await deps.owner.ownerIds(wallets)) await deps.owner.queue(userId, { kind: 'outage', subject, rung: 0, facts: keyWakeFacts(w), href: `/#/token/solana:${w.address}` });
      told.add(subject);
      out.push(w);
      deps.log.info('comeback: an older coin woke right after a key person posted; the owner is told', { address: w.address, symbol: w.symbol, capUsd: Math.round(w.capUsd), baselineUsd: Math.round(w.baselineUsd), buys: w.buys, posts: w.posts.map((p) => `${p.handle}:${p.kind}:${p.itemId}`) });
    }
    return out;
  } catch (e) {
    deps.log.error('comeback: the key wake failed; tried again next pass', { err: errorText(e) });
    return [];
  }
}
