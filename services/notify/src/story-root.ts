/**
 * THE POST A COIN PUSH SHOWS, AND ONE COIN PUSH PER STORY (Policy.notify.launch.story, policy.v310; the owner,
 * 2026-12-10: "one notification is enough, and then the post sends a notification about should be the post That
 * started that narrative … not the promotional post"; 0224).
 *
 *   `storyRoot`      the post the push shows: of the post the coin belongs to and each post it quotes or answers (up
 *                    to `maxHops` back), the furthest back that is not the coin's own promotion — words carrying the
 *                    coin's address, its $ticker or a launch link are the coin selling itself, not the story. And the
 *                    first post of a one-subject narrative (its coin chosen for all of it) when that is older still —
 *                    never a loose bucket's, whose first post may be another story. $BOB: the coin linked @lilbruhfish quoting
 *                    @sw3pe quoting @gus__souza18; the push shows @gus__souza18.
 *   `storyHeld`      whether a push waits for its story: a narrative that already had a coin pushed pushes no other
 *                    coin OF THE SAME NAME — the copycat. Last week Thesis, Orion and Thanos copycats each pushed a
 *                    second time. A coin of another name in the same narrative still goes: replayed 3-9 Dec, holding
 *                    every different coin of a narrative held $ELON ($33K at push, $160K after) behind $NORESTOCK in
 *                    the loose "Elon Musk on Bitcoin". A copycat that runs past the pushed coin is told by the PvP
 *                    race (services/runner pvp-race.ts), never by a second launch push.
 *
 * Its own file because launch.ts is the push's rules and this is only what the push points at; the maker's coin, key
 * people and the comeback push choose their own post (the poster posting the coin, the new post) and never come here.
 *
 * What breaks if changed carelessly: the promotion test. Too loose (any "$" in the words) and a story whose own post
 * names its ticker is skipped for a later, worse one; dropped, the push goes back to showing whoever shilled the coin.
 */

import type { Db } from './deliver.ts';

/** One step of a post's chain: hop 0 is the post itself, each next the post it quotes or answers. */
export interface ChainStep {
  readonly hop: number;
  readonly itemId: string;
  readonly body: string;
  readonly handle: string | null;
  readonly firstSeenMs: number;
  readonly thumbUrl: string | null;
}

/** What a push shows of a post. */
export interface ShownPost {
  readonly itemId: string;
  readonly excerpt: string | null;
  readonly author: string | null;
  readonly image: string | null;
}

/** Where coins are made and traded: a post linking one is selling a coin. */
const LAUNCH_LINK = /\b(pump\.fun|letsbonk\.fun|bonk\.fun|believe\.app|dexscreener\.com|birdeye\.so|gmgn\.ai|photon-sol\.tinyastro\.io|axiom\.trade|bullx\.io|moonshot\.money|jup\.ag)\b/i;

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whether these words are the coin's own promotion: its address, its $ticker as a word, or a launch link. */
export function promotes(body: string, address: string, ticker: string): boolean {
  if (address !== '' && body.includes(address)) return true;
  if (ticker !== '' && new RegExp(`\\$${escape(ticker)}(?![\\p{L}\\p{N}_])`, 'iu').test(body)) return true;
  return LAUNCH_LINK.test(body);
}

/**
 * The post a push shows: the furthest step back within `maxHops` that is not a promotion of the coin, else the post
 * itself; then the narrative's first post instead, when it is older and not a promotion either. Null: nothing read,
 * the push keeps its own post.
 */
export function storyRoot(chain: readonly ChainStep[], first: ChainStep | null, address: string, ticker: string, maxHops: number): ChainStep | null {
  const steps = [...chain].filter((s) => s.hop <= maxHops).sort((a, b) => a.hop - b.hop);
  if (steps.length === 0) return null;
  const clean = steps.filter((s) => !promotes(s.body, address, ticker));
  const root = clean[clean.length - 1] ?? steps[0]!;
  if (first !== null && first.itemId !== root.itemId && first.firstSeenMs < root.firstSeenMs && !promotes(first.body, address, ticker)) return first;
  return root;
}

/** A push's words from a step: the same 280 characters and @handle the push has always carried. */
export function shownOf(s: ChainStep, fallbackImage: string | null): ShownPost {
  const words = s.body.trim();
  return { itemId: s.itemId, excerpt: words === '' ? null : words.slice(0, 280), author: s.handle === null ? null : `@${s.handle}`, image: s.thumbUrl ?? fallbackImage };
}

/** A coin's name as the copycat test compares it: its ticker, case and a leading "$" aside. */
export const tickerOf = (ticker: string): string => ticker.trim().replace(/^\$/, '').toUpperCase();

/** The key a narrative's pushed coin is remembered by, in the launch stream: the narrative, the name, the coin. */
export const storyKey = (narrativeId: string, ticker: string, address: string): string => `w:${narrativeId}|${tickerOf(ticker)}|${address}`;

/** The coins each narrative already pushed, by name, from the launch stream's remembered keys. */
export function pushedByStory(seen: Iterable<string>): Map<string, Map<string, Set<string>>> {
  const out = new Map<string, Map<string, Set<string>>>();
  for (const k of seen) {
    if (!k.startsWith('w:')) continue;
    const [id, name, address] = k.slice(2).split('|');
    if (id === undefined || name === undefined || address === undefined || name === '') continue;
    const names = out.get(id) ?? new Map<string, Set<string>>();
    names.set(name, new Set([...(names.get(name) ?? []), address]));
    out.set(id, names);
  }
  return out;
}

/** Whether a push of `address` waits for its story: one of its narratives already pushed another coin of its name. */
export function storyHeld(narratives: readonly string[], ticker: string, address: string, pushed: ReadonlyMap<string, ReadonlyMap<string, ReadonlySet<string>>>): boolean {
  const name = tickerOf(ticker);
  if (name === '') return false;
  return narratives.some((n) => [...(pushed.get(n)?.get(name) ?? [])].some((a) => a !== address));
}

/** Remembers, for this pass's later pushes, that `narratives` pushed this coin. */
export function notePushed(pushed: Map<string, Map<string, Set<string>>>, narratives: readonly string[], ticker: string, address: string): void {
  const name = tickerOf(ticker);
  if (name === '') return;
  for (const n of narratives) {
    const names = pushed.get(n) ?? new Map<string, Set<string>>();
    names.set(name, new Set([...(names.get(name) ?? []), address]));
    pushed.set(n, names);
  }
}

/** Each post's chain (0224). Empty before 0224: every push keeps its own post. */
export async function storyChains(db: Db, itemIds: readonly string[], log?: (msg: string, fields: Record<string, unknown>) => void): Promise<Map<string, ChainStep[]>> {
  const out = new Map<string, ChainStep[]>();
  if (itemIds.length === 0) return out;
  try {
    const rows = await db.query<{ item_id: string; hop: number; member_id: string; body: string | null; handle: string | null; first_seen_at: string | Date; thumb_url: string | null }>(
      'select item_id, hop, member_id, body, handle, first_seen_at, thumb_url from public.push_story_chain($1::text[])',
      [[...new Set(itemIds)]],
    );
    for (const r of rows) {
      const step: ChainStep = { hop: Number(r.hop), itemId: r.member_id, body: r.body ?? '', handle: r.handle, firstSeenMs: new Date(r.first_seen_at).getTime(), thumbUrl: r.thumb_url };
      out.set(r.item_id, [...(out.get(r.item_id) ?? []), step]);
    }
  } catch (e) {
    log?.('launch push: the story chain was not read; each push shows its own post', { err: String(e) });
  }
  return out;
}

/** A post's narrative as the push reads it: whether one coin was chosen for all of it, and its first post. */
export interface StoryNarrative {
  readonly narrativeId: string;
  readonly wide: boolean;
  readonly firstItemId: string;
}

/** Each post's open narratives and their first posts (0224). Empty before 0224: nothing waits. */
export async function storyNarratives(db: Db, itemIds: readonly string[], log?: (msg: string, fields: Record<string, unknown>) => void): Promise<Map<string, StoryNarrative[]>> {
  const out = new Map<string, StoryNarrative[]>();
  if (itemIds.length === 0) return out;
  try {
    const rows = await db.query<{ item_id: string; narrative_id: string; wide: boolean; first_item_id: string }>(
      'select item_id, narrative_id, wide, first_item_id from public.push_story_narratives($1::text[])',
      [[...new Set(itemIds)]],
    );
    for (const r of rows) out.set(r.item_id, [...(out.get(r.item_id) ?? []), { narrativeId: r.narrative_id, wide: r.wide === true, firstItemId: r.first_item_id }]);
  } catch (e) {
    log?.('launch push: the narratives were not read; no push waits for its story', { err: String(e) });
  }
  return out;
}
