/**
 * GET /search/instant?q= — SEARCH AS YOU TYPE, FROM OUR OWN SEARCH ENGINE (the owner, 2026-12-12:
 * "search takes a long time to load a coin and its info, it should do that instantly like how other
 * platforms work"; she chose our own engine on our own Railway after asking where the others run
 * theirs: each answers from its own servers, out of an index kept ready).
 *
 * The engine is Meilisearch, the `search` service on Railway's private network (SEARCH_URL,
 * SEARCH_KEY; never public). It holds three indexes, all filled from rows the app role may read:
 *  - coins: every pump.fun coin name we have recorded (public.coin_name, 2.2M), each ranked by its
 *    market cap from our own minute candles. Only "…pump" mints are written; a coin another venue
 *    launched with that ending is dropped when shown (search.ts PUMP_FUN_ORIGIN_SQL, by key).
 *  - narratives: every observed narrative's title and coin tickers.
 *  - posts: the words of every post shown on For You or named by a narrative.
 *
 * ★ THE ENGINE FINDS, OUR TABLES SAY. A hit is only an address or an id. Everything shown with it is
 * read from our own rows, by key, at the moment of the search: the scam list drops a coin, the post's
 * card comes from its feed row and a post since withdrawn or marked adult is left out, a narrative is
 * read again from its view. So nothing the index holds can outlive the product rules, and the index
 * never has to be told at once when something changes.
 *
 * ★ A CAP IS SAID ONLY WHILE IT IS NOW. The index's cap ranks coins; it is put on screen only when its
 * minute closed within `CAP_SHOWN_MS`, else left out (the screen keeps what it had and the full search,
 * asked side by side, lands the live one). Never a number from an hour ago shown as the cap.
 *
 * ★ A LOW PRINT IS NOT A CAP. chainwatch's feed sometimes prices a trade at a tenth (own-market.ts):
 * a minute that closed under half the close before it, in the same few minutes, is not taken.
 *
 * ★ THE FULL SEARCH STAYS. This answers in a few milliseconds and the website asks it on every key; the
 * full search (search.ts: the market source's coins, curve progress, past narratives) is still asked
 * once typing pauses and fills in what only it knows. An engine that is down answers 503 and the
 * screen simply waits for the full search, as before.
 *
 * ★ FILLING IS PACED (the database's read ceiling, memory db-io-ceiling): the first fill reads the
 * names table in its own block order, 250 blocks a second, and posts in pages of 500 two seconds
 * apart, each resumed from the engine's own record of where it got to, so a redeploy never starts it
 * again. After that only new rows are read, each by an index. The first try read names by address
 * with a venue check per row and cost 85,000 block reads a page; it was stopped within minutes.
 *
 * What breaks if changed carelessly: the ranking. Exactness before cap, so "$PUNCH" typed finds the
 * coins called PUNCH, the biggest first; cap first would put a big coin whose name only starts with
 * the word above them. And the ids: the engine allows letters, digits, - and _ only, so a post's id
 * ("x:2131…") is written with its colon as "__" and read back from `itemId`.
 */

import type { Db, Row } from './queries.ts';
import type { Logger } from './log.ts';
import type { SearchPolicy } from '@insidor/contracts/policy.ts';
import { scamAmong } from './scam-coins.ts';
import { ASSET_IMAGES_SQL, addressIn, PUMP_FUN_ORIGIN_SQL, LIVE_VIEW, narrativeItem, normaliseTerm, postItem, POSTS_BY_ID_SQL, STORIES_BY_ID_SQL, storyHit } from './search.ts';

/* ------------------------------------------------------------------ the engine */

export interface Engine {
  /** One search over several indexes; each answer is the hits' stored fields, best first. */
  search(queries: readonly { readonly index: string; readonly q: string; readonly limit: number }[]): Promise<readonly (readonly Row[])[]>;
  /** One document by id; null when the index has none. */
  get(index: string, id: string): Promise<Row | null>;
  /** Write or merge documents (fields not sent are kept). */
  put(index: string, docs: readonly Row[]): Promise<void>;
  /** Create the index if it is missing and set its settings (both idempotent). */
  prepare(index: string, settings: Row): Promise<void>;
}

/** How long one engine call may take before the search answers without it. */
const ENGINE_TIMEOUT_MS = 1_500;

export function meiliEngine(url: string, key: string, fetchImpl: typeof fetch = globalThis.fetch): Engine {
  const base = url.replace(/\/+$/, '');
  async function call(method: string, path: string, body?: unknown, timeoutMs = ENGINE_TIMEOUT_MS): Promise<{ status: number; json: unknown }> {
    const res = await fetchImpl(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    return { status: res.status, json: text === '' ? null : JSON.parse(text) };
  }
  const ok = (r: { status: number; json: unknown }, what: string) => {
    if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
    return r.json;
  };
  return {
    async search(queries) {
      const r = ok(await call('POST', '/multi-search', { queries: queries.map((x) => ({ indexUid: x.index, q: x.q, limit: x.limit })) }), 'search') as { results?: { hits?: Row[] }[] };
      return (r.results ?? []).map((x) => x.hits ?? []);
    },
    async get(index, id) {
      const r = await call('GET', `/indexes/${index}/documents/${encodeURIComponent(id)}`);
      if (r.status === 404) return null;
      return ok(r, 'get') as Row;
    },
    async put(index, docs) {
      if (docs.length === 0) return;
      ok(await call('PUT', `/indexes/${index}/documents?primaryKey=id`, docs, 30_000), 'put');
    },
    async prepare(index, settings) {
      const made = await call('POST', '/indexes', { uid: index, primaryKey: 'id' }, 30_000);
      if (made.status >= 300 && made.status !== 409) ok(made, 'create');
      ok(await call('PATCH', `/indexes/${index}/settings`, settings, 30_000), 'settings');
    },
  };
}

/* ------------------------------------------------------------------ what each index holds */

export const COINS = 'coins';
export const NARRATIVES = 'narratives';
export const POSTS = 'posts';
/** The filler's own notes: how far the first fills got. */
const SYNC = 'sync';

const SETTINGS: Readonly<Record<string, Row>> = {
  [COINS]: {
    searchableAttributes: ['ticker', 'name'],
    displayedAttributes: ['id', 'ticker', 'name', 'launchedAt', 'capUsd', 'capAt'],
    rankingRules: ['words', 'typo', 'proximity', 'attribute', 'exactness', 'capUsd:desc', 'launchedAt:desc'],
    sortableAttributes: ['capUsd', 'launchedAt'],
  },
  [NARRATIVES]: {
    searchableAttributes: ['title', 'tickers'],
    displayedAttributes: ['id', 'storyId', 'title'],
    rankingRules: ['words', 'typo', 'proximity', 'attribute', 'exactness', 'live:desc', 'foundAt:desc'],
    sortableAttributes: ['live', 'foundAt'],
  },
  [POSTS]: {
    searchableAttributes: ['text'],
    displayedAttributes: ['id', 'itemId'],
    rankingRules: ['words', 'typo', 'proximity', 'attribute', 'exactness', 'at:desc'],
    sortableAttributes: ['at'],
  },
  [SYNC]: { displayedAttributes: ['*'] },
};

/** A post's or narrative's id as the engine allows it (letters, digits, - and _); the original is kept beside it. */
export const postDocId = (itemId: string): string => itemId.replace(/[^A-Za-z0-9_-]/g, (c) => (c === ':' ? '__' : `-${c.charCodeAt(0)}-`));

/** Every pump.fun mint ends so; a cap is made only for one (a billion tokens, every launch). */
const PUMP = /pump$/;
const SUPPLY = 1_000_000_000;

/**
 * Each coin's cap from minute candles in time order per coin ($c the close in dollars): the newest
 * minute's close, unless it closed under half the minute before it (a misread print, the header), then
 * that earlier close. Only pump.fun mints. Pure.
 */
export function capsFrom(rows: readonly { readonly address: string; readonly t: number; readonly c: number }[]): Map<string, { capUsd: number; capAt: number }> {
  const by = new Map<string, { t: number; c: number }[]>();
  for (const r of rows) {
    if (!PUMP.test(r.address) || !(r.c > 0) || !Number.isFinite(r.c)) continue;
    const list = by.get(r.address) ?? [];
    list.push({ t: r.t, c: r.c });
    by.set(r.address, list);
  }
  const out = new Map<string, { capUsd: number; capAt: number }>();
  for (const [address, list] of by) {
    list.sort((a, b) => a.t - b.t);
    const last = list[list.length - 1]!;
    const before = list[list.length - 2];
    const pick = before !== undefined && last.c < before.c * 0.5 ? before : last;
    out.set(address, { capUsd: Math.round(pick.c * SUPPLY), capAt: pick.t + 60_000 });
  }
  return out;
}

/* ------------------------------------------------------------------ filling */

/*
 * Every coin name, a stretch of the table's own blocks at a time ($1 to $2): each block is read once, in
 * order. ★ Not by address: the names were written in launch order, so address order touched a new
 * block for almost every row, and a venue check per row read the wide asset table too. That first try
 * read 85,000 blocks a page for 30-47 s on a database near its read ceiling (2026-12-12) and was
 * stopped. The venue is checked when a coin is shown instead (`PUMP_FUN_ORIGIN_SQL`, a few by key).
 */
export const COIN_BLOCKS_SQL = `
select address, ticker, name, extract(epoch from launched_at) * 1000 as launched_at
  from public.coin_name
 where ctid >= format('(%s,0)', $1::int)::tid and ctid < format('(%s,0)', $2::int)::tid`;

export const COIN_NAME_BLOCKS_SQL = `select (pg_relation_size('public.coin_name') / current_setting('block_size')::int)::int as blocks`;

/* New launches by the asset index (chain, first_seen_at); coin_name is written from these rows. */
export const NEW_COINS_SQL = `
select a.address, left(a.symbol, 32) as ticker, left(a.name, 64) as name,
       extract(epoch from a.minted_at) * 1000 as launched_at, extract(epoch from a.first_seen_at) * 1000 as seen_at,
       (a.venue_id is not null and a.venue_id <> 'solana:pumpfun') as other
  from public.asset a
 where a.chain = 'solana' and a.first_seen_at > to_timestamp($1::float8 / 1000) and a.origin in ('live_stream', 'backfill')
 order by a.first_seen_at
 limit $2`;

/* The minute candles in a window, by the minute index (bucket). */
export const MINUTES_SQL = `
select address, extract(epoch from bucket) * 1000 as t, c
  from public.coin_candle
 where minutes = 1 and bucket >= to_timestamp($1::float8 / 1000) and bucket < to_timestamp($2::float8 / 1000)`;

export const NARRATIVES_SQL = `
select s.story_id, s.payload ->> 'title' as title, (b.story_id is not null) as live,
       extract(epoch from s.found_at) * 1000 as found_at,
       array_remove(array[s.payload #>> '{coins,coin,ticker}'] ||
         array(select c ->> 'ticker' from jsonb_array_elements(case when jsonb_typeof(s.payload #> '{coins,coins}') = 'array' then s.payload #> '{coins,coins}' else '[]'::jsonb end) c), null) as tickers
  from public.story_view s
  left join public.board_row b on b.story_id = s.story_id and b.view_id = $1
 where s.payload #>> '{provenance,kind}' = 'observed'`;

/* For You's posts, by the feed's primary key (fill) or its scroll index (new ones). */
export const FEED_POSTS_PAGE_SQL = `
select f.item_id, left(coalesce(i.body, ''), 1000) as body, left(coalesce(t.text_en, ''), 1000) as text_en,
       extract(epoch from coalesce(i.posted_at, i.first_seen_at)) * 1000 as at
  from public.feed_post f
  join public.item i on i.item_id = f.item_id
  left join public.post_translation t on t.item_id = f.item_id
 where f.feed_id = 'fyp' and f.item_id > $1
 order by f.item_id
 limit $2`;

export const NEW_FEED_POSTS_SQL = `
select f.item_id, left(coalesce(i.body, ''), 1000) as body, left(coalesce(t.text_en, ''), 1000) as text_en,
       extract(epoch from coalesce(i.posted_at, i.first_seen_at)) * 1000 as at,
       extract(epoch from f.first_shown_at) * 1000 as shown_at
  from public.feed_post f
  join public.item i on i.item_id = f.item_id
  left join public.post_translation t on t.item_id = f.item_id
 where f.feed_id = 'fyp' and f.first_shown_at > to_timestamp($1::float8 / 1000)
 order by f.first_shown_at
 limit $2`;

/* A narrative's posts (its evidence): few, read whole each time narratives are. */
export const STORY_POSTS_SQL = `
select s.item_id, left(coalesce(i.body, ''), 1000) as body, left(coalesce(t.text_en, ''), 1000) as text_en,
       extract(epoch from coalesce(i.posted_at, i.first_seen_at)) * 1000 as at
  from public.story_post s
  join public.item i on i.item_id = s.item_id
  left join public.post_translation t on t.item_id = s.item_id
 where s.item_id > $1
 order by s.item_id
 limit $2`;

const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

/** A coin row as the index holds it; null for another venue's coin or one with no name at all. */
export function coinDoc(r: Row): Row | null {
  const address = str(r['address']);
  if (address === null || r['other'] === true || !/^[1-9A-HJ-NP-Za-km-z]{28,40}pump$/.test(address)) return null;
  const ticker = str(r['ticker']);
  const name = str(r['name']);
  if (ticker === null && name === null) return null;
  return { id: address, ticker, name, launchedAt: num(r['launched_at']) };
}

/** A post row as the index holds it: its words and their English, and when it was posted. */
export function postDoc(r: Row): Row | null {
  const itemId = str(r['item_id']);
  if (itemId === null) return null;
  const body = str(r['body']) ?? '';
  const en = str(r['text_en']) ?? '';
  const text = en !== '' && en !== body ? `${body}\n${en}` : body;
  if (text.trim() === '') return null;
  return { id: postDocId(itemId), itemId, text, at: num(r['at']) };
}

/** The rows that make documents. */
const docsOf = (rows: readonly Row[], f: (r: Row) => Row | null): Row[] => rows.flatMap((r) => { const d = f(r); return d === null ? [] : [d]; });

export interface SyncDeps {
  readonly db: Db;
  readonly engine: Engine;
  readonly log: Logger;
  readonly now: () => number;
}

const NAMES_PAGE = 5_000;
/* 250 blocks: 2 MB and about 20,000 names a page, a second apart (the header). */
const NAME_BLOCKS = 250;
const NAME_GAP_MS = 1_000;
/* Posts are read through the wide item table by key: small pages, well apart. */
const POSTS_PAGE = 500;
const PAGE_GAP_MS = 2_000;
const NEW_COINS_EVERY_MS = 5_000;
const CAPS_EVERY_MS = 60_000;
const NARRATIVES_EVERY_MS = 120_000;
const NEW_POSTS_EVERY_MS = 30_000;
/*
 * The minutes the caps are read from: the two last closed, enough for the low-print check. The view
 * looks up each row's coin by key (about 8 blocks a row), so this stays narrow, and there is no back
 * fill: an hour of minutes cost 40,000 block reads and 21 s. A coin that trades has a cap within a
 * minute of the engine starting; one that has not traded in that time ranks by its words alone.
 */
const CAPS_WINDOW_MS = 2 * 60_000;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Keeps the engine filled (the header). Started once by main.ts; every loop logs and carries on after
 * an error, so an engine or database blip only delays the index.
 */
export function startSearchSync(deps: SyncDeps): { stop: () => void } {
  let stopped = false;
  const { db, engine, log } = deps;
  const note = async (id: string): Promise<Row> => (await engine.get(SYNC, id).catch(() => null)) ?? { id };
  const write = (doc: Row) => engine.put(SYNC, [doc]);

  async function every(name: string, ms: number, step: () => Promise<void>) {
    while (!stopped) {
      try {
        await step();
      } catch (e) {
        log.info('search sync step failed', { step: name, err: e instanceof Error ? e.message : String(e) });
      }
      await sleep(ms);
    }
  }

  async function fillNames() {
    const at = await note('coin-blocks');
    if (at['done'] === true) return;
    let block = num(at['block']) ?? 0;
    let written = num(at['written']) ?? 0;
    const blocks = num((await db.query(COIN_NAME_BLOCKS_SQL, []))[0]?.['blocks']) ?? 0;
    while (!stopped && block <= blocks) {
      const rows = await db.query(COIN_BLOCKS_SQL, [block, block + NAME_BLOCKS]);
      const docs = docsOf(rows, coinDoc);
      for (let i = 0; i < docs.length; i += 10_000) await engine.put(COINS, docs.slice(i, i + 10_000));
      written += docs.length;
      block += NAME_BLOCKS;
      await write({ id: 'coin-blocks', block, written, done: false });
      await sleep(NAME_GAP_MS);
    }
    if (stopped) return;
    await write({ id: 'coin-blocks', block, written, done: true });
    log.info('search sync: every coin name written', { written, blocks });
  }

  async function fillPosts() {
    for (const [id, sql] of [['feed-posts', FEED_POSTS_PAGE_SQL], ['story-posts', STORY_POSTS_SQL]] as const) {
      const at = await note(id);
      if (at['done'] === true) continue;
      let cursor = str(at['cursor']) ?? '';
      while (!stopped) {
        const rows = await db.query(sql, [cursor, POSTS_PAGE]);
        if (rows.length === 0) break;
        await engine.put(POSTS, docsOf(rows, postDoc));
        cursor = str(rows[rows.length - 1]!['item_id']) ?? cursor;
        await write({ id, cursor, done: false });
        await sleep(PAGE_GAP_MS);
      }
      if (stopped) return;
      await write({ id, cursor, done: true });
    }
  }

  async function putCaps(rows: readonly Row[]) {
    const caps = capsFrom(rows.flatMap((r) => {
      const address = str(r['address']);
      const t = num(r['t']);
      const c = num(r['c']);
      return address === null || t === null || c === null ? [] : [{ address, t, c }];
    }));
    const docs = [...caps].map(([id, v]) => ({ id, capUsd: v.capUsd, capAt: v.capAt }));
    for (let i = 0; i < docs.length; i += 10_000) await engine.put(COINS, docs.slice(i, i + 10_000));
  }

  /* New coins and new posts from a little before this boot: anything written while the last process stopped. */
  let coinsSince = deps.now() - 15 * 60_000;
  let postsSince = deps.now() - 60 * 60_000;

  void (async () => {
    try {
      for (const [index, settings] of Object.entries(SETTINGS)) await engine.prepare(index, settings);
    } catch (e) {
      log.info('search sync cannot reach the engine; instant search is off until it can', { err: e instanceof Error ? e.message : String(e) });
      stopped = true;
      return;
    }
    void every('new coins', NEW_COINS_EVERY_MS, async () => {
      for (;;) {
        const rows = await db.query(NEW_COINS_SQL, [coinsSince, NAMES_PAGE]);
        await engine.put(COINS, docsOf(rows, coinDoc));
        const last = num(rows[rows.length - 1]?.['seen_at']);
        if (last !== null) coinsSince = last;
        if (rows.length < NAMES_PAGE) break;
      }
    });
    void every('caps', CAPS_EVERY_MS, async () => {
      const now = deps.now();
      await putCaps(await db.query(MINUTES_SQL, [now - CAPS_WINDOW_MS, now + 60_000]));
    });
    void every('narratives', NARRATIVES_EVERY_MS, async () => {
      const rows = await db.query(NARRATIVES_SQL, [LIVE_VIEW]);
      await engine.put(NARRATIVES, rows.flatMap((r) => {
        const id = str(r['story_id']);
        const title = str(r['title']);
        if (id === null || title === null) return [];
        return [{ id: postDocId(id), storyId: id, title, tickers: Array.isArray(r['tickers']) ? r['tickers'] : [], live: r['live'] === true ? 1 : 0, foundAt: num(r['found_at']) }];
      }));
    });
    void every('new posts', NEW_POSTS_EVERY_MS, async () => {
      const rows = await db.query(NEW_FEED_POSTS_SQL, [postsSince, POSTS_PAGE]);
      await engine.put(POSTS, docsOf(rows, postDoc));
      const last = num(rows[rows.length - 1]?.['shown_at']);
      if (last !== null) postsSince = last;
    });
    /* The first fills, one after another so they never read the database at once. */
    try {
      await fillNames();
      await fillPosts();
    } catch (e) {
      log.info('search sync first fill stopped; it resumes from its note on the next start', { err: e instanceof Error ? e.message : String(e) });
    }
  })();
  return { stop: () => void (stopped = true) };
}

/* ------------------------------------------------------------------ the route */

/** A cap is put on screen only while its minute closed this recently (the header). */
export const CAP_SHOWN_MS = 2 * 60_000;
const COINS_SHOWN = 10;
const NARRATIVES_SHOWN = 4;
const POSTS_SHOWN = 8;
/** One term's answer is kept this long: a person typing back and forth asks nothing twice. */
const KEEP_MS = 15_000;
const KEPT_MAX = 2_000;

export interface InstantDeps {
  readonly db: Db;
  readonly engine: Engine | null;
  readonly log: Logger;
  readonly policy: SearchPolicy;
  readonly now: () => number;
  /** Each coin's market cap now, with when it was read (main.ts `coinCaps`, the coin page's own kept profiles); absent in tests. */
  readonly caps?: (addresses: readonly string[]) => Promise<ReadonlyMap<string, { readonly usd: number; readonly atMs: number }>>;
  /** The market's coins for a term, as the full search's coins half draws them (search.ts `coinsOf`); absent in tests. */
  readonly market?: (term: string) => Promise<readonly Row[]>;
  /** Pictures our own rows lack, from the chain's metadata (main.ts `chain.imageUris`); absent in tests. */
  readonly images?: ((addresses: readonly string[]) => Promise<ReadonlyMap<string, string>>) | null;
}

/*
 * ★ ONE ANSWER, WHOLE (the owner, 2026-12-12: "each component is loading at different times. Like the name
 * appears, then the market cap loads, and then other stuff load"). The search box used to draw these words,
 * then ask the full search for the caps and pictures and draw again. This answer now carries every coin's
 * cap as read now and its picture, so the box draws once. Each extra read has its own short limit: past it
 * the coin is sent without that piece (a dash, as the screen always shows an unread cap), never held up.
 */
const CAPS_BUDGET_MS = 900;
/* The market read finds the coins people trade (the real $Fartcoin at $57M, where our engine alone listed ten
   dead copies of its name); it is waited for this long, and an answer without it is not kept. */
const MARKET_BUDGET_MS = 1_500;
const IMAGES_BUDGET_MS = 600;
const within = <T,>(p: Promise<T>, ms: number, otherwise: T): Promise<T> =>
  Promise.race([p.catch(() => otherwise), new Promise<T>((r) => setTimeout(() => r(otherwise), ms))]);

export type InstantReply = { readonly status: number; readonly body: string };

/*
 * Where a coin was launched does not change, so each answer is remembered: the venue check read the
 * asset table off the disk (about 40 blocks, 240 ms) on every search, and most searches ask about the
 * same few hundred coins. Bounded so it cannot grow without end; the oldest is forgotten first.
 */
const VENUES_REMEMBERED = 200_000;

export function createInstantSearch(deps: InstantDeps) {
  const kept = new Map<string, { at: number; reply: InstantReply }>();
  const launchedOnPumpFun = new Map<string, boolean>();
  /* A coin's picture does not change either: one read from the chain's metadata serves every later search. */
  const chainPictures = new Map<string, string | null>();

  async function picturesOf(addresses: readonly string[], ours: ReadonlyMap<string, string>): Promise<ReadonlyMap<string, string>> {
    const out = new Map(ours);
    const ask = addresses.filter((a) => !out.has(a) && !chainPictures.has(a));
    if (ask.length > 0 && deps.images) {
      const got = await within(deps.images(ask), IMAGES_BUDGET_MS, null);
      /* Only a real answer is remembered; a slow one is asked again next time. */
      if (got !== null) for (const a of ask) {
        if (chainPictures.size >= VENUES_REMEMBERED) chainPictures.delete(chainPictures.keys().next().value!);
        chainPictures.set(a, got.get(a) ?? null);
      }
    }
    for (const a of addresses) {
      const known = chainPictures.get(a);
      if (!out.has(a) && known) out.set(a, known);
    }
    return out;
  }

  async function pumpFunAmong(addresses: readonly string[]): Promise<Set<string>> {
    const unknown = addresses.filter((a) => !launchedOnPumpFun.has(a));
    if (unknown.length > 0) {
      const here = new Set((await deps.db.query(PUMP_FUN_ORIGIN_SQL, [unknown])).flatMap((r) => str(r['address']) ?? []));
      for (const a of unknown) {
        if (launchedOnPumpFun.size >= VENUES_REMEMBERED) launchedOnPumpFun.delete(launchedOnPumpFun.keys().next().value!);
        launchedOnPumpFun.set(a, here.has(a));
      }
    }
    return new Set(addresses.filter((a) => launchedOnPumpFun.get(a) === true));
  }

  /* `whole` is false when a slow market read was left out: that answer is sent, but not kept. */
  async function run(term: string, address: string | null): Promise<InstantReply & { readonly whole: boolean }> {
    const engine = deps.engine!;
    const now = deps.now();
    const started = Date.now();
    const marketRead = address === null && deps.market ? within(deps.market(term).then((rows) => ({ rows, whole: true })), MARKET_BUDGET_MS, { rows: [] as readonly Row[], whole: false }) : Promise.resolve({ rows: [] as readonly Row[], whole: true });
    let coinHits: readonly Row[];
    let storyHits: readonly Row[] = [];
    let postHits: readonly Row[] = [];
    if (address !== null) {
      const doc = await engine.get(COINS, address);
      coinHits = doc === null ? [] : [doc];
    } else {
      [coinHits = [], storyHits = [], postHits = []] = await engine.search([
        { index: COINS, q: term, limit: COINS_SHOWN + 5 },
        { index: NARRATIVES, q: term, limit: NARRATIVES_SHOWN },
        { index: POSTS, q: term, limit: POSTS_SHOWN + 4 },
      ]);
    }
    const addresses = coinHits.flatMap((h) => str(h['id']) ?? []);
    const storyIds = storyHits.flatMap((h) => str(h['storyId']) ?? []);
    const itemIds = postHits.flatMap((h) => str(h['itemId']) ?? []);
    const found = Date.now();
    const ownPictures = (addresses.length === 0 ? Promise.resolve([] as readonly Row[]) : deps.db.query(ASSET_IMAGES_SQL, [addresses])).then(
      (rows) => new Map(rows.flatMap((r) => (str(r['address']) !== null && str(r['image_uri']) !== null ? [[r['address'] as string, r['image_uri'] as string] as const] : []))),
    );
    const [scam, pumpFun, pictures, capsNow, storyRows, postRows] = await Promise.all([
      scamAmong(deps.db, addresses),
      /* Another venue's coin with a "pump" ending is not one: the full search's own stand-in rule, by key. */
      pumpFunAmong(addresses),
      ownPictures.then((ours) => picturesOf(addresses, ours)),
      addresses.length === 0 || !deps.caps ? new Map<string, { readonly usd: number; readonly atMs: number }>() : within(deps.caps(addresses), CAPS_BUDGET_MS, new Map<string, { readonly usd: number; readonly atMs: number }>()),
      storyIds.length === 0 ? [] : deps.db.query(STORIES_BY_ID_SQL, [storyIds, LIVE_VIEW]),
      itemIds.length === 0 ? [] : deps.db.query(POSTS_BY_ID_SQL, [itemIds]),
    ]);
    deps.log.info('instant search timed', { engineMs: found - started, rowsMs: Date.now() - found, coins: addresses.length, posts: itemIds.length });
    const byStory = new Map(storyRows.map((r) => [str(r['story_id']), r] as const));
    const stories = storyIds.flatMap((id) => {
      const row = byStory.get(id);
      const s = row === undefined ? null : storyHit(row);
      return s === null ? [] : [s];
    });
    const narratives = stories.map((s) => narrativeItem(s, null));
    /* A coin a found narrative settled on says so on its row, as the full search's rows do. */
    const matched = new Map(stories.flatMap((s) => s.settled.map((c) => [c.address, { storyId: s.storyId, title: s.title }] as const)));
    const lower = term.toLowerCase();
    const candidates = coinHits.flatMap((h, rank) => {
      const a = str(h['id']);
      if (a === null || scam.has(a) || !pumpFun.has(a) || (str(h['ticker']) === null && str(h['name']) === null)) return [];
      /* The cap read now first; else the engine's own, only while its minute is recent (the header). */
      const live = capsNow.get(a);
      const indexCap = num(h['capUsd']);
      const indexAt = num(h['capAt']);
      const cap = live !== undefined ? live.usd : indexCap !== null && indexAt !== null && now - indexAt <= CAP_SHOWN_MS ? indexCap : null;
      const launched = num(h['launchedAt']);
      const exact = (str(h['ticker']) ?? '').toLowerCase() === lower || (str(h['name']) ?? '').toLowerCase() === lower;
      return [{
        rank,
        exact,
        cap,
        item: {
          coinId: `solana:${a}`,
          address: a,
          name: str(h['name']),
          ticker: str(h['ticker']),
          imageUrl: pictures.get(a) ?? null,
          /* Not sent when unread: the screen shows its dash, or the fresher cap it already holds. */
          ...(cap !== null ? { marketCapUsd: { v: cap } } : {}),
          launchedAt: launched === null ? { at: null, why: 'not_reported' } : { at: launched },
          matched: matched.get(a) ?? null,
        },
      }];
    });
    /* The coins named exactly what was typed first, then the rest; within each the biggest cap now first, the
       engine's own order between coins with no cap read (the order the full search ranks by, so nothing jumps). */
    /* The market's coins join the engine's: theirs carry the cap and picture the market read, and venue. */
    const market = await marketRead;
    const fromMarket = market.rows.flatMap((r, i) => {
      const a = str(r['address']);
      if (a === null || scam.has(a)) return [];
      /* The market's rows carry their cap as the screen reads it, { v }. Read as a bare number it was always
         null, so the real $Punch ($3.27M) sank below nine $5K copies whose cap our engine knew (2026-12-13). */
      const said = r['marketCapUsd'];
      const cap = num(said) ?? (said !== null && typeof said === 'object' ? num((said as Row)['v']) : null);
      const exact = (str(r['ticker']) ?? '').trim().toLowerCase() === lower || (str(r['name']) ?? '').trim().toLowerCase() === lower;
      return [{ rank: i, exact, cap, item: r as Record<string, unknown> }];
    });
    const inMarket = new Set(fromMarket.map((x) => x.item['address']));
    const coins = [...fromMarket, ...candidates.filter((x) => !inMarket.has(x.item.address)).map((x) => ({ ...x, rank: x.rank + 1_000 }))]
      .sort((x, y) => Number(y.exact) - Number(x.exact) || (y.cap ?? -1) - (x.cap ?? -1) || x.rank - y.rank)
      .map((x) => x.item)
      .slice(0, COINS_SHOWN);
    const posts = postRows.flatMap((r) => {
      const payload = r['payload'];
      if (payload === null || typeof payload !== 'object') return [];
      return postItem(payload as Row, r['live'] === true) ?? [];
    }).slice(0, POSTS_SHOWN);
    return { status: 200, whole: market.whole, body: JSON.stringify({ term, coins: { kind: 'read', items: coins }, narratives: { items: narratives }, posts: { items: posts } }) };
  }

  return {
    async search(rawTerm: string | null): Promise<InstantReply> {
      if (deps.engine === null) return { status: 503, body: '{"error":"instant search is off"}' };
      const address = addressIn(rawTerm);
      const term = address ?? normaliseTerm(rawTerm, deps.policy);
      if (term === null) return { status: 400, body: '{"error":"bad request"}' };
      const key = address !== null ? `a:${address}` : term.toLowerCase();
      const now = deps.now();
      const held = kept.get(key);
      if (held !== undefined && now - held.at < KEEP_MS) return held.reply;
      try {
        const { whole, ...reply } = await run(term, address);
        if (kept.size >= KEPT_MAX) kept.clear();
        if (whole) kept.set(key, { at: now, reply });
        return reply;
      } catch (e) {
        deps.log.info('instant search unavailable', { err: e instanceof Error ? e.message : String(e) });
        return { status: 503, body: '{"error":"instant search unavailable"}' };
      }
    },
  };
}

export type InstantSearch = ReturnType<typeof createInstantSearch>;
