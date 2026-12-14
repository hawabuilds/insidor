/**
 * THE REAL REACH OF THE POST BEHIND A PUSHED COIN, READ WHEN THE CALLOUT SENDER TAKES THE PUSH (policy.v328,
 * Policy.notify.pumpCallout.attention; the owner, 2026-12-14; store 0235).
 *
 * A pushed post often quotes, answers, reposts or links the post that actually went viral. $TWO on 9 Dec: the pushed
 * post had 6.5K views and quoted @imadvay's original, which had millions; we had read the original once, on 5 Dec, at
 * 158K, and never again — so anything judged on "the post's views" judged the promotion, not the story. Here:
 *
 *   1. the originals, from 0235's public.push_originals: what the post quotes or answers (up to 6 steps), what those
 *      repost, the posts their links name, a one-subject story's first post — plus x.com status links in the words;
 *   2. ONE lookup of the pushed post and up to `maxPosts - 1` originals, inside `lookupTimeoutMs`;
 *   3. every answered post that we hold is stored as a normal reading (the runner's own write path: core's
 *      `observationsFrom` into public.observation, the newest count into public.post_views), so the app and every
 *      later replay see it;
 *   4. `attentionViews` = the largest count, with the post it came from.
 *
 * ★ AN OUTAGE IS NOT A CLAIM. A lookup that fails, times out, or leaves a post out falls back to that post's newest
 * STORED reading, and the answer says `stale`. A post never read at all has no count: it is left out of the max, never
 * counted as 0. No count for any post is `null` — "we cannot tell" — and no door passes on it.
 *
 * ★ NEVER ON THE PUSH'S PATH. Called from the sender's own loop on its own one-connection pool; the deliverer only
 * appends to memory (pump-callout.ts). The lookup's budget is the whole wait, write-back included in the loop's turn.
 *
 * What breaks if changed carelessly: the max over stale readings. A stored count is a floor (views only grow), so a
 * stale original can still win, and must say so; taking only fresh counts would drop $TWO's 158K for the 6.5K we
 * happened to read today, and calling a stale count fresh would let a week-old number pose as today's.
 */

import type { CounterSet, Millis, Observation } from '@insidor/contracts';
import type { KineticsPolicy, PumpCalloutPolicy } from '@insidor/contracts/policy.ts';
import { latestCounters, observationsFrom } from '@insidor/core';
import type { XClient } from '@insidor/platform-x/client.ts';
import { toCounters } from '@insidor/platform-x/to-item.ts';

import type { Db } from './deliver.ts';

/** One post's count, as we have it after the lookup. */
export interface PostCount {
  readonly itemId: string;
  readonly handle: string | null;
  readonly postedMs: number | null;
  /** null: never read — unknown, never 0. */
  readonly views: number | null;
  readonly readAtMs: number | null;
  /** True when this is the stored reading, not one taken just now. */
  readonly stale: boolean;
}

/** The reach a push is judged and written on: the largest count of the pushed post and its originals. */
export interface Attention {
  readonly views: number;
  /** The post the count belongs to: the pushed post's own id, or an original's. */
  readonly itemId: string;
  readonly handle: string | null;
  readonly postedMs: number | null;
  readonly readAtMs: number | null;
  readonly stale: boolean;
  /** Whether the count is an original's rather than the pushed post's own. */
  readonly original: boolean;
}

/** The largest known count of the pushed post and its originals; null when none has one. */
export function pickAttention(pushedItemId: string, counts: readonly PostCount[]): Attention | null {
  let best: PostCount | null = null;
  for (const c of counts) {
    if (c.views === null || !Number.isFinite(c.views) || c.views < 0) continue;
    /* Ties go to the fresh reading, then the pushed post itself. */
    if (best === null || c.views > best.views! || (c.views === best.views && ((best.stale && !c.stale) || (best.stale === c.stale && c.itemId === pushedItemId)))) best = c;
  }
  if (best === null) return null;
  return { views: best.views!, itemId: best.itemId, handle: best.handle, postedMs: best.postedMs, readAtMs: best.readAtMs, stale: best.stale, original: best.itemId !== pushedItemId };
}

const STATUS_LINK = /\b(?:x|twitter)\.com\/(?:[A-Za-z0-9_]{1,15}|i(?:\/web)?)\/status(?:es)?\/(\d{5,25})/gi;

/** The x.com / twitter.com post ids the words link to, in order, once each. */
export function statusIdsIn(text: string): readonly string[] {
  const out: string[] = [];
  for (const m of text.matchAll(STATUS_LINK)) if (m[1] !== undefined && !out.includes(m[1])) out.push(m[1]);
  return out;
}

/** One row of public.push_originals (0235). */
export interface OriginalRow {
  readonly rel: string;
  readonly hop: number;
  readonly orig_id: string;
  readonly source: string;
  readonly source_item_id: string;
  readonly handle: string | null;
  readonly posted_at: unknown;
  readonly body: string | null;
  readonly reach: unknown;
  readonly reach_at: unknown;
}

/** A post to read: held (in public.item, so a reading can be stored) or only linked by id. */
export interface Wanted {
  readonly itemId: string;
  readonly source: string;
  readonly sourceItemId: string;
  readonly held: boolean;
  readonly handle: string | null;
  readonly postedMs: number | null;
  readonly storedViews: number | null;
  readonly storedAtMs: number | null;
}

const RANK: Readonly<Record<string, number>> = { self: 0, chain: 1, repost: 2, link: 3, story: 4 };
const ms = (v: unknown): number | null => (v instanceof Date ? v.getTime() : typeof v === 'string' ? Date.parse(v) : typeof v === 'number' ? v : null);
const num = (v: unknown): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/**
 * The posts to read, the pushed post first, then its originals nearest first (what it quotes or answers, what that
 * reposts, the posts linked, the story's first post), then x.com links in the words we do not hold; at most `max`.
 */
export function wantedPosts(pushedItemId: string, rows: readonly OriginalRow[], max: number): readonly Wanted[] {
  const sorted = [...rows].sort((a, b) => (a.orig_id === pushedItemId ? -1 : b.orig_id === pushedItemId ? 1 : (RANK[a.rel] ?? 9) - (RANK[b.rel] ?? 9) || a.hop - b.hop));
  const out: Wanted[] = [];
  const seen = new Set<string>();
  for (const r of sorted) {
    if (seen.has(r.orig_id)) continue;
    seen.add(r.orig_id);
    out.push({ itemId: r.orig_id, source: r.source, sourceItemId: r.source_item_id, held: true, handle: r.handle, postedMs: ms(r.posted_at), storedViews: num(r.reach), storedAtMs: ms(r.reach_at) });
  }
  for (const r of sorted) {
    for (const id of statusIdsIn(r.body ?? '')) {
      const itemId = `x:${id}`;
      if (seen.has(itemId)) continue;
      seen.add(itemId);
      out.push({ itemId, source: 'x', sourceItemId: id, held: false, handle: null, postedMs: null, storedViews: null, storedAtMs: null });
    }
  }
  return out.slice(0, Math.max(1, max));
}

/** What a lookup answered per source id: the counters, and the post's account and time when it said them. */
export interface Answered {
  readonly counters: CounterSet;
  readonly handle: string | null;
  readonly postedMs: number | null;
}

export interface AttentionDeps {
  readonly db: Db;
  readonly policy: PumpCalloutPolicy;
  readonly kinetics: KineticsPolicy;
  /** One lookup of source ids on the post source; absent: no key, stored readings only. */
  readonly lookup: ((sourceItemIds: readonly string[]) => Promise<ReadonlyMap<string, Answered>>) | null;
  /** The runner's write path for a reading (store observations.ts `append`, readings.ts `noteViews`). */
  readonly store: {
    latestForItems(itemIds: readonly string[]): Promise<ReadonlyMap<string, readonly Observation[]>>;
    append(observations: readonly Observation[]): Promise<number>;
    noteViews(rows: readonly { readonly itemId: string; readonly views: number; readonly readAt: number }[]): Promise<void>;
  } | null;
  readonly now: () => number;
  readonly log: (level: 'info' | 'error', msg: string, f?: Record<string, unknown>) => void;
}

/**
 * The X client's lookup, as this file uses it: each returned post's counters (the runner's one mapping, to-item.ts
 * `toCounters`), its account and its time. A post the source left out is absent from the map, never zeros.
 */
export function xLookup(client: Pick<XClient, 'lookup'>, now: () => number): (ids: readonly string[]) => Promise<ReadonlyMap<string, Answered>> {
  return async (ids) => {
    const raw = await client.lookup(ids);
    const at = now() as Millis;
    const out = new Map<string, Answered>();
    for (const entry of raw) {
      const e = (entry ?? {}) as Record<string, unknown>;
      const id = typeof e['id'] === 'string' ? e['id'] : typeof e['id_str'] === 'string' ? e['id_str'] : typeof e['id'] === 'number' ? String(e['id']) : null;
      if (id === null) continue;
      const author = (e['author'] ?? {}) as Record<string, unknown>;
      const posted = typeof e['createdAt'] === 'string' ? Date.parse(e['createdAt']) : NaN;
      out.set(id, { counters: toCounters(entry, at), handle: typeof author['userName'] === 'string' ? author['userName'] : null, postedMs: Number.isFinite(posted) ? posted : null });
    }
    return out;
  };
}

/** A view count the source gave: a number it read, never an unread or absent counter. */
function viewsOf(c: CounterSet): { views: number; atMs: number } | null {
  const r = c.reach;
  if (r === undefined || typeof r.value !== 'number' || !Number.isFinite(r.value) || r.value < 0 || r.fidelity.kind === 'absent') return null;
  return { views: r.value, atMs: r.observedAt };
}

function timeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e: unknown) => { clearTimeout(t); reject(e instanceof Error ? e : new Error(String(e))); });
  });
}

/**
 * The real reach of `itemId` now: the originals walked, one lookup, the answers stored as normal readings, the
 * largest count. Never throws for the lookup or the write; a failed walk reads the pushed post alone.
 */
export async function readAttention(deps: AttentionDeps, itemId: string): Promise<{ readonly attention: Attention | null; readonly asked: number; readonly answered: number; readonly why: string | null }> {
  const A = deps.policy.attention;
  const rows = await deps.db.query<OriginalRow>(
    'select rel, hop, orig_id, source, source_item_id, handle, posted_at, body, reach, reach_at from public.push_originals($1::text[])',
    [[itemId]],
  );
  const wanted = wantedPosts(itemId, rows, A.maxPosts);
  const lookable = wanted.filter((w) => w.source === 'x' && /^\d{1,25}$/.test(w.sourceItemId));
  let answers: ReadonlyMap<string, Answered> = new Map();
  let why: string | null = null;
  if (!A.on) why = 'lookup off';
  else if (deps.lookup === null) why = 'no X key';
  else if (lookable.length === 0) why = 'no post on X to read';
  else {
    try {
      answers = await timeout(deps.lookup(lookable.map((w) => w.sourceItemId)), A.lookupTimeoutMs);
    } catch (e) {
      why = `lookup: ${(e instanceof Error ? e.message : String(e)).slice(0, 160)}`;
    }
  }

  /* The answers we hold a post for, stored as the runner stores a reading; never fatal, never on the push. */
  const held = wanted.filter((w) => w.held && w.source === 'x' && answers.has(w.sourceItemId));
  if (deps.store !== null && held.length > 0) {
    try {
      const prev = await deps.store.latestForItems(held.map((w) => w.itemId));
      const obs = held.flatMap((w) => {
        const c = answers.get(w.sourceItemId)!.counters;
        const capturedAt = Math.max(...Object.values(c).map((k) => k?.observedAt ?? 0)) as Millis;
        return observationsFrom(w.itemId as never, c, latestCounters(prev.get(w.itemId) ?? []), capturedAt, deps.kinetics);
      });
      await deps.store.append(obs);
      const views = held.flatMap((w) => {
        const v = viewsOf(answers.get(w.sourceItemId)!.counters);
        return v === null ? [] : [{ itemId: w.itemId, views: v.views, readAt: v.atMs }];
      });
      await deps.store.noteViews(views);
    } catch (e) {
      deps.log('error', 'pump callout: the fresh reading was not stored', { item: itemId, err: (e instanceof Error ? e.message : String(e)).slice(0, 200) });
    }
  }

  const counts: PostCount[] = wanted.map((w) => {
    const a = w.source === 'x' ? answers.get(w.sourceItemId) : undefined;
    const fresh = a === undefined ? null : viewsOf(a.counters);
    if (fresh !== null) return { itemId: w.itemId, handle: w.handle ?? a!.handle, postedMs: w.postedMs ?? a!.postedMs, views: fresh.views, readAtMs: fresh.atMs, stale: false };
    return { itemId: w.itemId, handle: w.handle, postedMs: w.postedMs, views: w.storedViews, readAtMs: w.storedAtMs, stale: true };
  });
  return { attention: pickAttention(itemId, counts), asked: lookable.length, answered: answers.size, why };
}
