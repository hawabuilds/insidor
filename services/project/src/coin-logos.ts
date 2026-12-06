/**
 * THE COIN-LOGO MIRROR: which coins still need their logo copied into our storage, where each
 * one's picture comes from, and what the ledger records about the try — including, for a coin
 * left without one, why.
 *
 * ★ EVERY LAUNCHPAD COIN HAS A PICTURE. The launchpad refuses a launch without one, so a coin the
 * app draws as a letter is a coin whose picture we failed to fetch, never a coin that has none.
 * The mirror therefore tries every place the picture can be, and logs each coin it still could
 * not fill (`coin logo is a letter`) with the reason, countable from the ledger's `why`.
 *
 * ★ WHICH COINS: ONLY THE ONES THE APP SHOWS (the owner, 2026-10-18: "Only store logos for coins
 * shown in the app (linked to a post, a narrative or the watchlist)"). Until then a backfill also
 * copied every other coin we hold, newest first: about 1 GB of storage a day for pictures nobody
 * opened, when 4,546 of the 128,464 coins we hold were on any surface. The set, each part a table
 * the read or alert service draws coins from (SHOWN_PARTS), with no age window, since a page still
 * open shows its coins:
 *   linked to a post   the For You and Popular frame (public.rising_row), the infinite scroll
 *                      (public.feed_post, not withdrawn), a post sheet's or a narrative's "See N
 *                      coins" list (public.same_name_coin, every coin a lookup found, so a coin
 *                      is taken as soon as it is first listed), the coin links of those posts and
 *                      of watched posts (internal.coin_post_link), a card's running older coins;
 *   a narrative        its page and the board (public.story_view, public.board_row), a history
 *                      narrative in Search (public.history_coin), a coin created on Insidor;
 *   the watchlist      a watched coin (people.watch_coin) and every coin an alert names
 *                      (people.alert), which is what the Alerts and Watching lists draw.
 * A token page opened from Search or a link, for a coin outside the set, shows the coin's own
 * picture and then its letter, as it did before the mirror. The people schema is read only when
 * this role may read it; when it may not, the pass says so and mirrors the rest.
 *
 * Where from, in the owner's order, each tried only when the one before gave nothing:
 *   1. `launch` the picture the coin's own metadata names — the one already read
 *      (internal.coin_metadata), else the document at its metadata link read here — through a
 *      chain of IPFS gateways when it is content-addressed (adapter logo-picture.ts);
 *   2. `venue`  the launchpad's own copy (its coin record's picture);
 *   3. `market` the market source's copy.
 *
 * ★ TWO SIZES, NEVER THE ORIGINAL (logo-sizes.ts): each copy is stored as a 256-pixel WebP at the
 * path every reference already loads and a 64-pixel WebP for the lists. A logo stored before that
 * (0102's `sized_at` null) is resized once from our own copy, without asking its host again.
 *
 * Separate from logos-main.ts so the order, the selection and the ledger are tested with
 * stand-ins; the entry only wires real pools, the sources and storage to this.
 *
 * What breaks if changed carelessly: SHOWN_PARTS is also the removal tool's keep list
 * (tools/logo-prune.ts). A surface that starts drawing coins from a new table must be added there,
 * or its logos are copied by nobody and deleted by the tool. And the retry bounds. `none` is asked again only after
 * NONE_RETRY_MS, and `failed` waits FAILED_RETRY_MS doubled per attempt up to MAX_ATTEMPTS, then
 * GAVE_UP_RETRY_MS;
 * without them a coin with a dead picture host would be fetched every pass forever. And the pass
 * budget: this job runs on one schedule with the board's rebuild, so a pass must end in about a
 * minute however slow the picture hosts are.
 */

import type { Db } from '@insidor/store';

/** Coins a person can see, looked at per pass: the 60 shown plus the 120 the old backfill took. */
export const SHOWN_PER_PASS = 180;
/**
 * Coins worked on at once. Each one's tries are in order; coins run side by side. 24 from 2026-10-29:
 * after the move to R2 the whole shown set had to be copied again, and at 8 a pass of slow IPFS hosts
 * (4 s a dead try) stored 0–24 of 180 and skipped the rest — the Tape's coins never had their turn.
 * The tries are network waits on other hosts, so more side by side costs nothing here.
 */
export const CONCURRENCY = 24;
/** The market source's one batch read waits no longer than this, so it cannot eat the pass budget. */
export const MARKET_READ_MS = 8_000;
/** No new coin is started after this much of a pass; the ones under way finish. */
export const PASS_BUDGET_MS = 40_000;
/** A coin no source had a picture for is asked about again after this long. */
export const NONE_RETRY_MS = 6 * 3_600_000;
/** A failed copy waits this long before its second try, doubling for each try after. */
export const FAILED_RETRY_MS = 20 * 60_000;
/** A coin that failed this many times is a letter, and is asked again only after GAVE_UP_RETRY_MS. */
export const MAX_ATTEMPTS = 6;
/** A coin out of tries is tried afresh after this long: a host that was down for a day may be back. */
export const GAVE_UP_RETRY_MS = 24 * 3_600_000;
/** The launchpad is asked no more this pass after this many failures in a row (down, or refusing the region). */
export const VENUE_TRIP = 3;
/** The largest picture copied. Launch pictures are capped at about this size by the launchpad. */
export const MAX_LOGO_BYTES = 4 * 1024 * 1024;

const ADDRESS = '^[1-9A-HJ-NP-Za-km-z]{32,44}$';

/* `$1` none-retry cutoff, `$2` now, `$3` failed base wait in ms, `$4` max attempts, `$5` the
   gave-up cutoff. A row from
   before migration 0071 has no `why` and is taken as never tried: its sources were fewer. */
const DUE = `(l.address is null
        or (l.outcome <> 'stored' and l.why is null)
        or (l.outcome = 'none' and l.checked_at < $1)
        or (l.outcome = 'failed' and l.attempts < $4
            and l.checked_at < $2::timestamptz - make_interval(secs => $3::double precision / 1000 * power(2, l.attempts - 1)))
        or (l.outcome = 'failed' and l.attempts >= $4 and l.checked_at < $5))`;

/* After 0102: a stored original not yet resized, asked again after NONE_RETRY_MS when it could not be. */
const UNSIZED = `(l.outcome = 'stored' and l.sized_at is null and l.checked_at < $1)`;

/* The wide columns, joined for the pass's own coins only: see `shownSql`. */
const COLUMNS = `a.declared_social ->> 'metadata' as metadata_uri, m.image_uri as metadata_image, d.last_outcome, d.attempts`;
const JOINS = `
  left join public.asset a on a.chain = 'solana' and a.address = d.address
  left join internal.coin_metadata m on m.asset_key = a.asset_key and m.outcome = 'read'`;

/**
 * Every table the app draws a coin from, one address column each. The `people` parts are read only
 * when the role may (PEOPLE_READABLE_SQL); the removal tool refuses to run without them.
 */
export const SHOWN_PARTS: readonly { readonly name: string; readonly people: boolean; readonly sql: string }[] = [
  { name: 'rising_row', people: false, sql: `select jsonb_path_query(payload, 'lax $.**.address') #>> '{}' as address from public.rising_row` },
  { name: 'feed_post', people: false, sql: `select jsonb_path_query(payload, 'lax $.**.address') #>> '{}' from public.feed_post where withdrawn_at is null and payload is not null` },
  { name: 'same_name_coin', people: false, sql: `select address from public.same_name_coin` },
  {
    name: 'coin_post_link',
    people: false,
    /* A scan of the links, kept on purpose (measured 6 Dec): the feeds hold ~19,000 posts, and looking
       each up by the link's (source, source_item_id) index touched 86,000 pages against the scan's 22,000. */
    sql: `select l.address from internal.coin_post_link l
           where l.source || ':' || l.source_item_id in (select item_id from public.rising_row union select item_id from public.feed_post where withdrawn_at is null)`,
  },
  { name: 'older_coin', people: false, sql: `select address from internal.older_coin where running` },
  { name: 'story_view', people: false, sql: `select jsonb_path_query(payload, 'lax $.**.address') #>> '{}' from public.story_view` },
  { name: 'board_row', people: false, sql: `select jsonb_path_query(payload, 'lax $.**.address') #>> '{}' from public.board_row` },
  { name: 'history_coin', people: false, sql: `select address from public.history_coin` },
  { name: 'created_coin', people: false, sql: `select address from public.created_coin` },
  { name: 'watch_coin', people: true, sql: `select mint from people.watch_coin` },
  {
    name: 'watched_post_link',
    people: true,
    /* From the few watched posts into the link's (source, source_item_id) index: same rows as the join
       on `source || ':' || source_item_id`, which scanned all ~760,000 links (6 Dec: 24 ms against 192 ms hot). */
    sql: `select l.address from people.post_watch w
           join internal.coin_post_link l on l.source = split_part(w.item_id, ':', 1) and l.source_item_id = substr(w.item_id, strpos(w.item_id, ':') + 1)`,
  },
  /* Every coin an alert names, kept by `refreshAlertCoins` (0211): see there. */
  { name: 'alert', people: true, sql: `select address from internal.alert_coin` },
];

/**
 * ★ THE ALERTS' COINS ARE KEPT, NOT WALKED EVERY PASS (0211, 2026-12-06). The shown set took every
 * coin any alert names by walking the JSON of every alert ever sent: 1.48M rows, 937 MB, 120,000
 * pages read and 12.5 s, every two minutes — on 6 Dec about 8 MB/s of a database reading at its
 * ~60 MB/s ceiling, the largest single reader. An alert's coins never change once it is written
 * (only its delivery is updated, notify deliver.ts), so they are copied once into
 * internal.alert_coin, and each pass reads only the alerts stamped since the newest kept, less
 * ALERT_OVERLAP, by the alert-time index. The first pass after 0211 reads every alert, once.
 *
 * What breaks if changed carelessly: the overlap. An alert's `at` is its writer's clock; an alert
 * written a moment after a pass can carry an instant just behind the newest kept, and without the
 * hour of overlap its coins would never be taken. And every reader of the shown set (this pass, the
 * removal tool's keep list) must refresh first, or a new alert's coin looks unshown.
 */
const ALERT_OVERLAP = `interval '1 hour'`;
export const REFRESH_ALERT_COINS_SQL = `
insert into internal.alert_coin (address, seen_at)
select x.address, max(x.at)
  from (select jsonb_path_query(a.facts, 'lax $.**.address') #>> '{}' as address, a.at
          from people.alert a
         where a.at >= coalesce((select max(seen_at) from internal.alert_coin) - ${ALERT_OVERLAP}, '-infinity'::timestamptz)) x
 where x.address is not null
 group by x.address
on conflict (address) do update set seen_at = greatest(internal.alert_coin.seen_at, excluded.seen_at)`;

export async function refreshAlertCoins(db: Db): Promise<void> {
  await db.query(REFRESH_ALERT_COINS_SQL, []);
}

/** Whether this role may read the watchlist's tables; false, not an error, where they do not exist. */
export const PEOPLE_READABLE_SQL = `
select coalesce(has_table_privilege(to_regclass('people.watch_coin'), 'select')
            and has_table_privilege(to_regclass('people.post_watch'), 'select')
            and has_table_privilege(to_regclass('people.alert'), 'select'), false) as ok`;

/** The shown set as one `address` column, with or without the people parts. */
export function shownSetSql(withPeople: boolean): string {
  return SHOWN_PARTS.filter((p) => withPeople || !p.people)
    .map((p) => p.sql)
    .join('\n  union\n  ');
}

/**
 * The shown coins whose logo is missing, retryable or never tried, and (`sized`, after 0102) those
 * still stored as the original: never-tried first, the originals last. `$6` limit.
 *
 * ★ THE PASS'S COINS ARE CHOSEN FROM THE LEDGER ALONE, THEN JOINED TO THE COIN. Until 2026-10-30
 * the coin and its metadata were joined to every due shown coin before the sort took 180: on 30
 * Oct about 60,000 shown addresses (31,000 from alerts, 15,000 from "See N coins" lists) against
 * 4,103 ledger rows, so tens of thousands due, two random heap reads each, and the statement took
 * 6–125 s a pass on a disk-bound database. The order reads only the ledger
 * (`internal.coin_logo`), and the coin and metadata joins are on unique keys (asset's
 * chain+address, metadata's asset_key), so they neither add nor drop a row: taking the 180 first
 * is the same 180 (ties between never-tried coins were in no fixed order before either).
 */
export function shownSql(withPeople: boolean, sized: boolean): string {
  return `
with shown(address) as (
  ${shownSetSql(withPeople)}
),
due as (
  select s.address, l.outcome as last_outcome, l.attempts, l.checked_at
    from shown s
    left join internal.coin_logo l on l.address = s.address
   where s.address ~ '${ADDRESS}' and (${DUE}${sized ? ` or ${UNSIZED}` : ''})
   order by l.outcome = 'stored' nulls first, l.checked_at asc nulls first
   limit $6
)
select d.address, ${COLUMNS}
  from due d ${JOINS}
 order by d.last_outcome = 'stored' nulls first, d.checked_at asc nulls first`;
}

export async function peopleReadable(db: Db): Promise<boolean> {
  const [row] = await db.query<{ ok: boolean }>(PEOPLE_READABLE_SQL, []);
  return row?.ok === true;
}

export const RECORD_SQL = `
insert into internal.coin_logo (address, outcome, source, attempts, checked_at, why)
values ($1, $2, $3, 1, now(), $4)
on conflict (address) do update
   set outcome = excluded.outcome,
       source = excluded.source,
       attempts = case when excluded.outcome = 'failed' and internal.coin_logo.outcome = 'failed'
                        then internal.coin_logo.attempts + 1 else 1 end,
       checked_at = excluded.checked_at,
       why = excluded.why`;

/** Whether migration 0071 has run; before it the ledger cannot say why, nor name the launchpad. */
export const MIGRATED_SQL = `
select 1 from information_schema.columns where table_schema = 'internal' and table_name = 'coin_logo' and column_name = 'why'`;

/** Whether migration 0102 has run; before it every new copy is still resized, but none is recorded so. */
export const SIZED_MIGRATED_SQL = `
select 1 from information_schema.columns where table_schema = 'internal' and table_name = 'coin_logo' and column_name = 'sized_at'`;

/** The coin's stored logo is the 256 and 64 pixel pair. */
export const SIZED_SQL = `update internal.coin_logo set sized_at = now(), checked_at = now() where address = $1`;

/** A stored original that could not be resized this pass: still stored, asked again after NONE_RETRY_MS. */
export const UNSIZED_SQL = `update internal.coin_logo set checked_at = now() where address = $1 and outcome = 'stored'`;

export interface DueCoin {
  readonly address: string;
  /** The coin's metadata link as the mint recorded it; null when the coin is not indexed. */
  readonly metadataUri: string | null;
  /** The picture link from the metadata document already read, if one was. */
  readonly metadataImage: string | null;
  readonly lastOutcome: string | null;
  readonly attempts: number;
}

export type LogoSource = 'launch' | 'venue' | 'market';

interface Row {
  address: string;
  metadata_uri: string | null;
  metadata_image: string | null;
  last_outcome: string | null;
  attempts: number | null;
}

const toCoin = (r: Row): DueCoin => ({
  address: r.address,
  metadataUri: r.metadata_uri,
  metadataImage: r.metadata_image,
  lastOutcome: r.last_outcome,
  attempts: r.attempts ?? 0,
});

export async function dueCoins(db: Db, nowMs: number, withPeople: boolean, sized: boolean): Promise<{ readonly shown: readonly DueCoin[] }> {
  const common = [new Date(nowMs - NONE_RETRY_MS), new Date(nowMs), FAILED_RETRY_MS, MAX_ATTEMPTS, new Date(nowMs - GAVE_UP_RETRY_MS)];
  const shown = (await db.query<Row>(shownSql(withPeople, sized), [...common, SHOWN_PER_PASS])).map(toCoin);
  return { shown };
}

export interface MirrorDeps {
  readonly db: Db;
  readonly nowMs: number;
  /** Milliseconds since the pass began, for the pass budget. */
  readonly elapsedMs: () => number;
  /** The picture link a metadata document names; null when none; throws when no host answered. */
  readonly metadataPicture: (uri: string) => Promise<string | null>;
  /** The launchpad's copy of the picture; null when it has none; throws on an outage. */
  readonly venuePicture: (address: string) => Promise<string | null>;
  /** The market source's picture per address; throws on an outage. */
  readonly marketImages: (addresses: readonly string[]) => Promise<ReadonlyMap<string, string | null>>;
  /** The URLs to try for one picture link, best first (a gateway chain for a content id). */
  readonly pictureUrls: (link: string) => readonly string[];
  /** Fetch the picture at `url`, and store its 256 and 64 pixel copies at the coin's address. */
  readonly copy: (address: string, url: string) => Promise<void>;
  /** Where our own full copy of a coin's logo is served, to resize an original from. */
  readonly ownCopyUrl: (address: string) => string;
  readonly log: (msg: string, fields: Record<string, unknown>) => void;
}

export interface PassResult {
  readonly stored: number;
  /** Originals stored before the two sizes, resized this pass. */
  readonly resized: number;
  readonly none: number;
  readonly failed: number;
  /** Coins left as a letter for good this pass: no picture anywhere, or out of tries. */
  readonly letters: number;
  readonly bySource: Readonly<Record<LogoSource, number>>;
  readonly skippedForTime: number;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 120);

export type Resolved =
  | { readonly outcome: 'stored'; readonly source: LogoSource; readonly why: null }
  | { readonly outcome: 'none' | 'failed'; readonly source: null; readonly why: string };

/**
 * One coin, through the sources in order. `failed` when any source could not be asked or its
 * picture could not be copied — an outage is never "it has none" — and `none` only when every
 * source answered that it holds no picture.
 */
export async function resolveCoin(
  coin: DueCoin,
  deps: Pick<MirrorDeps, 'metadataPicture' | 'venuePicture' | 'pictureUrls' | 'copy'>,
  market: ReadonlyMap<string, string | null> | null,
  venueOpen: () => boolean,
  venueResult: (ok: boolean) => void,
): Promise<Resolved> {
  const notes: string[] = [];
  let outage = false;

  const tryLink = async (source: LogoSource, link: string | null): Promise<boolean> => {
    if (link === null) return false;
    const urls = deps.pictureUrls(link);
    if (urls.length === 0) {
      notes.push(`${source}: picture link not fetchable`);
      return false;
    }
    let last = '';
    for (const url of urls) {
      try {
        await deps.copy(coin.address, url);
        return true;
      } catch (e) {
        last = errText(e);
      }
    }
    outage = true;
    notes.push(`${source}: ${urls.length} host${urls.length === 1 ? '' : 's'} failed (${last})`);
    return false;
  };

  /* 1. the coin's own metadata */
  let launch = coin.metadataImage;
  if (launch === null) {
    if (coin.metadataUri === null) notes.push('launch: no metadata link (coin not indexed)');
    else {
      try {
        launch = await deps.metadataPicture(coin.metadataUri);
        if (launch === null) notes.push('launch: metadata names no picture');
      } catch (e) {
        outage = true;
        notes.push(`launch: metadata unreachable (${errText(e)})`);
      }
    }
  }
  if (await tryLink('launch', launch)) return { outcome: 'stored', source: 'launch', why: null };

  /* 2. the launchpad's copy */
  if (!venueOpen()) {
    outage = true;
    notes.push('venue: not asked, down this pass');
  } else {
    let venue: string | null = null;
    try {
      venue = await deps.venuePicture(coin.address);
      venueResult(true);
      if (venue === null) notes.push('venue: no picture');
    } catch (e) {
      venueResult(false);
      outage = true;
      notes.push(`venue: unreachable (${errText(e)})`);
    }
    if (await tryLink('venue', venue)) return { outcome: 'stored', source: 'venue', why: null };
  }

  /* 3. the market source's copy */
  if (market === null) {
    outage = true;
    notes.push('market: unreachable');
  } else {
    const m = market.get(coin.address) ?? null;
    if (m === null) notes.push('market: no picture');
    if (await tryLink('market', m)) return { outcome: 'stored', source: 'market', why: null };
  }

  return { outcome: outage ? 'failed' : 'none', source: null, why: notes.join('; ').slice(0, 500) };
}

/** One pass: the shown coins due, inside the pass budget. */
export async function mirrorPass(deps: MirrorDeps): Promise<PassResult> {
  const bySource: Record<LogoSource, number> = { launch: 0, venue: 0, market: 0 };
  const empty: PassResult = { stored: 0, resized: 0, none: 0, failed: 0, letters: 0, bySource, skippedForTime: 0 };
  if ((await deps.db.query(MIGRATED_SQL, [])).length === 0) {
    deps.log('coin logos wait for migration 0071', {});
    return empty;
  }
  const sized = (await deps.db.query(SIZED_MIGRATED_SQL, [])).length > 0;
  const withPeople = await peopleReadable(deps.db);
  if (!withPeople) deps.log('coin logos: the watchlist tables are not readable by this role; its coins are not mirrored', {});
  if (withPeople) await refreshAlertCoins(deps.db);
  const { shown: due } = await dueCoins(deps.db, deps.nowMs, withPeople, sized);
  if (due.length === 0) return empty;

  /* One batch read of the market source for the whole pass; an outage there is not "no picture". */
  let market: ReadonlyMap<string, string | null> | null = null;
  try {
    /* Capped: a slow market read once took most of the 40 s budget before a single picture was tried. */
    market = await Promise.race([
      deps.marketImages(due.map((c) => c.address)),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`no answer in ${MARKET_READ_MS} ms`)), MARKET_READ_MS).unref()),
    ]);
  } catch (e) {
    deps.log('market pictures unavailable', { err: errText(e) });
  }

  let venueFailsInRow = 0;
  let venueEverOk = false;
  const venueOpen = () => venueEverOk || venueFailsInRow < VENUE_TRIP;
  const venueResult = (ok: boolean) => {
    if (ok) {
      venueEverOk = true;
      venueFailsInRow = 0;
    } else venueFailsInRow += 1;
  };

  let stored = 0;
  let resized = 0;
  let none = 0;
  let failed = 0;
  let letters = 0;
  let done = 0;
  for (let i = 0; i < due.length; i += CONCURRENCY) {
    if (deps.elapsedMs() > PASS_BUDGET_MS) break;
    await Promise.all(
      due.slice(i, i + CONCURRENCY).map(async (coin) => {
        /* An original stored before the two sizes: resized from our own copy, which is fast and
           costs no host a call; only when that copy cannot be read is the picture fetched again. */
        const original = coin.lastOutcome === 'stored';
        if (original) {
          try {
            await deps.copy(coin.address, deps.ownCopyUrl(coin.address));
            await deps.db.query(SIZED_SQL, [coin.address]);
            resized += 1;
            done += 1;
            return;
          } catch (e) {
            deps.log('stored logo not resized from our copy; fetching the picture again', { address: coin.address, err: errText(e) });
          }
        }
        const r = await resolveCoin(coin, deps, market, venueOpen, venueResult);
        done += 1;
        if (original && r.outcome !== 'stored') {
          /* The original stays where it is and stays stored; tried again after NONE_RETRY_MS. */
          await deps.db.query(UNSIZED_SQL, [coin.address]);
          return;
        }
        await deps.db.query(RECORD_SQL, [coin.address, r.outcome, r.source, r.why]);
        if (r.outcome === 'stored') {
          if (sized) await deps.db.query(SIZED_SQL, [coin.address]);
          stored += 1;
          bySource[r.source] += 1;
          return;
        }
        if (r.outcome === 'none') none += 1;
        else failed += 1;
        const attempts = r.outcome === 'failed' && coin.lastOutcome === 'failed' ? coin.attempts + 1 : 1;
        if (r.outcome === 'none' || attempts >= MAX_ATTEMPTS) {
          letters += 1;
          deps.log('coin logo is a letter', { address: coin.address, outcome: r.outcome, attempts, why: r.why });
        }
      }),
    );
  }
  return { stored, resized, none, failed, letters, bySource, skippedForTime: due.length - done };
}
