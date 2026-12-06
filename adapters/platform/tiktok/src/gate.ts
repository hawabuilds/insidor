/**
 * THE SHORT-VIDEO SOURCE READ THROUGH THE SOCIAL API GATEWAY (from 2026-12-06): search by word,
 * a creator's page, one video by id, and the platform's rising search words — each one call at a
 * flat price, mapped into the same Items the scraper path makes.
 *
 * WHY A SECOND ADAPTER AND NOT A THIRD ROUTE IN index.ts. The scraper path is a per-run vendor with
 * a per-call backup and a route between them; this vendor is the only one, per call, with no
 * backup. Wedging it into that file would keep the scraper and the old second vendor reachable
 * (their keys are still set on the services), and the owner's rule for this source is one supplier
 * under one hard line. So this adapter knows nothing of either: built when the gateway key is set
 * (the registry prefers it), it is the source.
 *
 * WHAT THE VENDOR GIVES, measured 2026-12-06 on 243 search pages:
 *   - search is ranked by relevance and engagement; an order or a date filter is stripped, not
 *     applied. A page is up to 30 videos at one price whatever is asked, so every page asks for 30.
 *     Page 1 of a word held a video under 48 hours at 5,000+ views an hour on 49 of 136 asks, and
 *     the page 2 of those asks held more (41 such videos on 84 second pages) — so a second page
 *     is read only after a first that had one (`PAGE_TWO_*`): the owner's "page 2 only when page 1
 *     had young fast videos", which keeps a word that turned up nothing fresh to one call.
 *   - a video read by id comes back under a different id spelling ("v12044gd…"), so a re-read is
 *     keyed by the id ASKED, never the one answered — keyed by the answer, every reading would land
 *     on a post we do not hold.
 *   - no language, no hashtag list (the tags are read from the caption), and a sound id.
 *   - every video's file, as a link the source signed (`play_url`; `music.play_url` is the sound
 *     alone and is not read). It stops loading within a day (file-link.ts), so it is carried onto
 *     the post only as the link our own copy is made from, never as a file a page plays.
 *
 * What breaks if changed carelessly: keying a re-read by the answered id (above); booking a call at
 * anything but the vendor's stated cost; or reading page 2 unconditionally, which doubles the
 * searches' price for pages that mostly hold old videos.
 */

import type { Author, CounterSet, Item, Millis } from '@insidor/contracts';
import type { Budget, CostEstimate, Meter, Metered, Spend } from '@insidor/contracts/ports/meter.ts';
import type { Capabilities, DiscoveryQuery, Discovered, PlannedCall, PlatformAdapter, TrendAsk, TrendWord } from '@insidor/contracts/ports/platform.ts';
import { GATE_ENDPOINTS, GATE_PRICES, GATE_VENDOR, type GateClient } from '@insidor/gate-kit';
import { estimateFor, mergeSpend, metered } from '@insidor/meter';
import type { PriceBook } from '@insidor/meter';
import { arr, discovered, num, rec, str } from '@insidor/vendor-kit';

import { CAPABILITIES, SOURCE } from './capabilities.ts';
import { isPathSegment, postUrl } from './client.ts';
import { fileLink } from './file-link.ts';
import { parseLink as parseLinkOf, postTimeFromId as postTimeOf } from './post-time.ts';
import { toAuthor, toCounters, toItem } from './to-item.ts';

const PATHS = {
  search: '/v1/tiktok/search/videos',
  video: '/v1/tiktok/video/detail',
  user: '/v1/tiktok/user/posts',
  searchWords: '/v1/tiktok/trending/searchwords',
} as const;

/** A page's size: the most the vendor gives, at the one price. */
export const PAGE_SIZE = 30;
/** Page 2 of a word is read only when page 1 had at least this many young fast videos… */
export const PAGE_TWO_MIN_FAST = 1;
/** …a video under this age… */
export const PAGE_TWO_YOUNG_MS = 48 * 3_600_000;
/** …gaining at least this many views an hour on average since it was posted. */
export const PAGE_TWO_VIEWS_PER_HOUR = 5_000;
/** The vendor's rising-words list is one global list of at most 50. */
const SEARCH_WORDS_MAX = 50;
const TAG = /#([\p{L}\p{N}_]+)/gu;
const NUMERIC_ID = /^\d{1,25}$/;

/** The same counters and fidelity as the scraper path; per call, no catch-all, no sound search. */
export const GATE_CAPABILITIES: Capabilities = {
  ...CAPABILITIES,
  discovery: ['keyword', 'hashtag', 'account'],
  billing: 'per-call',
};

/**
 * One gateway video in the shape `toItem` reads (the scraper's), so both paths make the same Item.
 * `askedId`: the id a re-read asked for, which the Item is keyed by (see the header); a search
 * result's own id otherwise, and only a numeric one — a post we could not address again is not kept.
 */
export function fromGate(raw: unknown, askedId: string | null = null): Record<string, unknown> | null {
  const r = rec(raw);
  const own = str(r.id);
  const id = askedId ?? (own !== null && NUMERIC_ID.test(own) ? own : null);
  if (id === null) return null;
  const author = rec(r.author);
  const metrics = rec(r.metrics);
  const created = str(r.created_at);
  const createdMs = created === null ? Number.NaN : Date.parse(created);
  const text = str(r.title) ?? '';
  return {
    id,
    text,
    createTime: Number.isFinite(createdMs) ? Math.floor(createdMs / 1000) : null,
    textLanguage: null,
    authorMeta: { id: str(author.id), name: str(author.handle), nickName: str(author.nickname), avatar: str(author.avatar_url) },
    playCount: num(metrics.views),
    diggCount: num(metrics.likes),
    commentCount: num(metrics.comments),
    shareCount: num(metrics.shares),
    collectCount: num(metrics.saves),
    videoMeta: { coverUrl: str(r.cover_url) ?? str(r.origin_cover_url), duration: num(r.duration_sec), fileUrl: fileLink(r.play_url) },
    musicMeta: { musicId: str(rec(r.music).id) },
    textExtra: [...new Set([...text.matchAll(TAG)].map((m) => m[1] ?? '').filter((t) => t !== ''))].map((hashtagName) => ({ hashtagName })),
  };
}

/** Every numeric-id video of a list, mapped; the rest dropped. */
const mappedAll = (list: unknown): Record<string, unknown>[] =>
  arr(list).flatMap((v) => {
    const m = fromGate(v);
    return m === null ? [] : [m];
  });

/** Whether a mapped video is young and gaining fast enough to be worth a second page. */
export function youngAndFast(mapped: Record<string, unknown>, at: Millis): boolean {
  const created = num(mapped.createTime);
  const views = num(mapped.playCount);
  if (created === null || views === null) return false;
  const ageMs = at - created * 1000;
  if (ageMs < 0 || ageMs > PAGE_TWO_YOUNG_MS) return false;
  return views / Math.max(1, ageMs / 3_600_000) >= PAGE_TWO_VIEWS_PER_HOUR;
}

export interface TikTokGateDeps {
  readonly gate: GateClient;
  readonly meter: Meter;
  /** Injected so a recorded run replays to the same Items. Never `Date.now`. */
  readonly now: () => Millis;
  readonly prices?: PriceBook;
}

interface Read {
  readonly items: Item[];
  readonly authors: Author[];
  readonly counters: Map<string, CounterSet>;
}

export function tiktokGatePlatform(deps: TikTokGateDeps): PlatformAdapter {
  const book = deps.prices ?? GATE_PRICES;

  /** One call, booked at what the vendor said it cost (its price when it did not say). */
  const call = (endpoint: string, at: Millis, path: string, params: Readonly<Record<string, string | number>>) =>
    metered(deps.meter, book, { vendor: GATE_VENDOR, endpoint, unit: 'per-call', estUnits: 1, at }, async () => {
      const got = await deps.gate.get(endpoint, path, params);
      return { value: got, units: 1, ...(got?.costUsd === null || got?.costUsd === undefined || deps.prices !== undefined ? {} : { usdActual: got.costUsd }) };
    });

  /** Mapped videos into Items, accounts and their counters; a video `toItem` refuses is skipped. */
  const collect = (into: Read, mapped: readonly Record<string, unknown>[], at: Millis): void => {
    for (const raw of mapped) {
      let item: Item;
      try {
        item = toItem(raw, at);
      } catch {
        continue;
      }
      if (into.counters.has(item.sourceItemId)) continue;
      into.items.push(item);
      into.counters.set(item.sourceItemId, toCounters(raw, at));
      const author = toAuthor(raw, at);
      if (author !== null) into.authors.push(author);
    }
  };

  const spendOf = (spends: readonly Spend[], endpoint: string, at: Millis): Spend =>
    mergeSpend(spends, { vendor: GATE_VENDOR, endpoint, unit: 'per-call', estUnits: 1, at }, 'per-call');

  /**
   * Run calls in order, keeping what each returned. A failure before anything came back is thrown
   * (the caller's outage); after, the rest is skipped and what was read is kept — a refusal by the
   * line halfway through an ask must not throw away the pages already paid for.
   */
  async function inTurn(steps: readonly (() => Promise<Spend | null>)[]): Promise<Spend[]> {
    const spends: Spend[] = [];
    for (const step of steps) {
      try {
        const s = await step();
        if (s !== null) spends.push(s);
      } catch (e) {
        if (spends.length === 0) throw e;
        break;
      }
    }
    return spends;
  }

  /** Videos by id, one call each, keyed by the id asked. A deleted or private video is absent. */
  async function byId(ids: readonly string[], at: Millis): Promise<{ read: Read; spend: Spend }> {
    const read: Read = { items: [], authors: [], counters: new Map() };
    const wanted = [...new Set(ids)].filter((id) => NUMERIC_ID.test(id));
    const spends = await inTurn(
      wanted.map((id) => async () => {
        const got = await call(GATE_ENDPOINTS.tiktokVideo, at, PATHS.video, { url: id });
        const mapped = got.value === null ? null : fromGate(got.value.data, id);
        if (mapped !== null) collect(read, [mapped], at);
        return got.spend;
      }),
    );
    return { read, spend: spendOf(spends, GATE_ENDPOINTS.tiktokVideo, at) };
  }

  const wordsOf = (query: DiscoveryQuery): readonly string[] =>
    [...new Set((query.terms ?? [query.term]).map((w) => w.trim().replace(query.mode === 'hashtag' ? /^#/ : /^$/, '')).filter((w) => w !== ''))];

  return {
    id: SOURCE,
    capabilities: GATE_CAPABILITIES,

    async discover(query: DiscoveryQuery, _budget: Budget): Promise<Metered<Discovered>> {
      const at = deps.now();
      const read: Read = { items: [], authors: [], counters: new Map() };

      if (query.mode === 'account') {
        const handle = query.term.trim().replace(/^@/, '');
        const got = await call(GATE_ENDPOINTS.tiktokUser, at, PATHS.user, { unique_id: handle, count: Math.min(PAGE_SIZE, Math.max(1, Math.trunc(query.limit))) });
        collect(read, mappedAll(got.value?.data.items), at);
        return { value: discovered(read.items, read.authors, null, false), spend: got.spend };
      }

      const steps = wordsOf(query).map((word) => async (): Promise<Spend | null> => {
        const first = await call(GATE_ENDPOINTS.tiktokSearch, at, PATHS.search, { keywords: word, count: PAGE_SIZE });
        const page = mappedAll(first.value?.data.items);
        collect(read, page, at);
        if (page.filter((v) => youngAndFast(v, at)).length < PAGE_TWO_MIN_FAST) return first.spend;
        try {
          const second = await call(GATE_ENDPOINTS.tiktokSearch, at, PATHS.search, { keywords: word, count: PAGE_SIZE, cursor: PAGE_SIZE });
          collect(read, mappedAll(second.value?.data.items), at);
          return mergeSpend([first.spend, second.spend], { vendor: GATE_VENDOR, endpoint: GATE_ENDPOINTS.tiktokSearch, unit: 'per-call', estUnits: 2, at }, 'per-call');
        } catch {
          /* The first page is paid for and kept; a second that failed is only a page not read. */
          return first.spend;
        }
      });
      const spends = await inTurn(steps);
      return { value: discovered(read.items, read.authors, null, false), spend: spendOf(spends, GATE_ENDPOINTS.tiktokSearch, at) };
    },

    /**
     * ★ QUOTED AT THE MOST AN ASK CAN COST: every word's second page. Each word reads one or two,
     * so the quote is never below the bill — a line is refused a call it could not afford, not
     * surprised by one.
     */
    estimate(call: PlannedCall): CostEstimate {
      if (call.kind === 'discover') {
        if (call.query.mode === 'account') return estimateFor(book, GATE_VENDOR, GATE_ENDPOINTS.tiktokUser, 1);
        return estimateFor(book, GATE_VENDOR, GATE_ENDPOINTS.tiktokSearch, 2 * Math.max(1, wordsOf(call.query).length));
      }
      return estimateFor(book, GATE_VENDOR, GATE_ENDPOINTS.tiktokVideo, new Set(call.sourceItemIds.filter((id) => NUMERIC_ID.test(id))).size);
    },

    async observe(sourceItemIds: readonly string[], _budget: Budget): Promise<Metered<ReadonlyMap<string, CounterSet>>> {
      const { read, spend } = await byId(sourceItemIds, deps.now());
      return { value: read.counters, spend };
    },

    async lookup(sourceItemIds: readonly string[], _budget: Budget): Promise<Metered<Discovered>> {
      const { read, spend } = await byId(sourceItemIds, deps.now());
      return { value: discovered(read.items, read.authors, null, false), spend };
    },

    /* ★ THE RISING SEARCH WORDS: one global list (no region on this vendor), one call whatever the
       regions asked. Every word is handed back; which are worth a search is policy's to say. */
    estimateTrendWords(_ask: TrendAsk): CostEstimate {
      return estimateFor(book, GATE_VENDOR, GATE_ENDPOINTS.tiktokSearchWords, 1);
    },
    async trendWords(ask: TrendAsk, _budget: Budget): Promise<Metered<readonly TrendWord[]>> {
      const at = deps.now();
      const limit = Math.min(SEARCH_WORDS_MAX, Math.max(1, Math.trunc(ask.perRegion)));
      const got = await call(GATE_ENDPOINTS.tiktokSearchWords, at, PATHS.searchWords, { limit });
      const words: TrendWord[] = arr(got.value?.data.keywords).flatMap((raw): TrendWord[] => {
        const r = rec(raw);
        const value = str(r.keyword)?.trim() ?? '';
        return value === '' ? [] : [{ kind: 'tag', value, region: 'ALL', rank: num(r.rank), rising: true, facts: { type: str(r.type) } }];
      });
      return { value: words, spend: got.spend };
    },

    parseLink: (url: string) => parseLinkOf(url),
    postLink: (sourceItemId: string, handle: string | null) => (handle === null || !isPathSegment(handle) || !isPathSegment(sourceItemId) ? null : postUrl(handle, sourceItemId)),
    postTimeFromId: (id: string) => postTimeOf(id) as Millis | null,

    /** A gateway video as an Item; throws, as the scraper path's does, when it carries no usable id. */
    toItem(raw: unknown, at: Millis): Item {
      const mapped = fromGate(raw);
      if (mapped === null) throw new TypeError('gate: payload has no numeric video id');
      return toItem(mapped, at);
    },

    /** The same cohort as the scraper path's, so both paths' readings compare (index.ts). */
    baselineKey(item: Item, _at: Millis): string {
      const sound = item.formatIds.find((f) => f.startsWith(`${SOURCE}:sound:`)) ?? 'nosound';
      return `${SOURCE}|${item.lang ?? 'und'}|${sound}`;
    },
  };
}
