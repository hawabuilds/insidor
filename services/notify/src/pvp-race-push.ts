/**
 * THE PVP RACE'S TWO ALERTS (Policy.runnerLink.pvpRace.push, policy.v309; the owner, 2026-12-10: "we can get notified
 * before it surpasses it and then be notified again when it surpasses it"). Each moment the runner wrote for a post
 * we pushed (internal.pvp_race, 0223; services/runner work/pvp-race.ts) is told once to the people the post's first
 * push reached — they hold the first coin, and to them a rival is the news; to anyone else it is one more coin:
 *
 *   heads-up  "PvP on @X's post: $NEW is catching up with $OLD" / "$NEW $30K, $OLD $45K. Tap to see both."
 *   passed    "PvP on @X's post: $NEW just passed $OLD" / "$NEW $51K, $OLD $12K. Tap to see both." — the words of
 *             the switch alert launch.ts already sends (`pvpSwitch`), so a pass reads the same however it was found
 *
 * Both open the chart of the coin catching up or passing (the owner, 2026-12-13: a $Punch heads-up opened the post, whose
 * coin is the first $Punch, so the $765K rival the push was about never showed). The post is that chart's Source. Its own pass beside launch.ts's switch alert, which waits for the pick to
 * move by the hand-over's three times and is told once a post: here the moment comes from our minute candles, and
 * each rival is told once for each of the two moments. launch.ts leaves a pick this race moved (`pvp_passed`) to
 * this pass, so a pass is never told twice.
 *
 * What it shares with every coin push: the launchpad gate (coin-gate.ts), the chainwatch-down hold and the three
 * screens (push-screens.ts) on the rival coin — a rival the screens refuse is never announced — and the deliverer's
 * daily cap for `coin_launched`. A rival that already reached a phone by another coin push in the last day is
 * listed there, not pushed again (deliver.ts SAME_COIN_KINDS).
 *
 * ★ ONLY A FRESH MOMENT. A row is told only while its moment is at most `pvpRace.pushWithinMs` old: rows written
 * while notify was down, or the race's first pass after a deploy writing two days of moments, are spent untold
 * rather than told late. Its key (`r:<item>|<coin>|<kind>` in the launch stream) is remembered whatever happens to
 * it, except while it is held for chainwatch.
 *
 * What breaks if changed carelessly: the subject. It carries the post, the kind and the coin
 * (`<item>|#pvp|<coin>`, `<item>|#pvpup|<coin>`), so the deliverer's claim lets the next rival of the same post
 * through as its own alert; keyed by the post alone, as launch.ts's switch alert is, a post's second pass would
 * never be told.
 */

import { DEFAULT_POLICY, type NotifyPolicy, type Policy } from '@insidor/contracts/policy.ts';

import { notAdult } from './adult-posts.ts';
import { coinFacts, type Quotes } from './coin-facts.ts';
import { coinGateFacts } from './coin-gate.ts';
import type { Db } from './deliver.ts';
import { LAUNCH_STREAM, onLaunchpad } from './launch.ts';
import { tokenHref } from './pipeline.ts';
import { chainDown, newestCandleMs, NO_FACTS, screenFacts, screenPush, type ScreenFacts } from './push-screens.ts';
import { seenKeys } from './seen.ts';

/**
 * ★ THE CAPS THE PUSH SAYS, FROM OUR OWN TRADES NOW (the owner, 2026-12-12). The race's moment is the minute it saw,
 * and the push goes out minutes later: on 11 Dec "$CHILLBORN just passed $CHILLBORN" said $24.3K at 14:28 while its
 * trades were at $13.1K. Each side's cap is its fresh trade cap, else its last candle's (a coin that stopped trading),
 * else the moment's. A pass whose rival is no longer ahead on those caps is not news and is dropped (null); a
 * heads-up only needs its caps.
 */
export function liveCaps(
  d: Pick<RaceRow, 'kind' | 'capUsd' | 'againstCapUsd'>,
  rivalCapUsd: number | null,
  against: Pick<ScreenFacts, 'tradeCapUsd' | 'lastTradeCapUsd'>,
): { readonly capUsd: number; readonly againstCapUsd: number } | null {
  const capUsd = rivalCapUsd ?? d.capUsd;
  const againstCapUsd = against.tradeCapUsd ?? against.lastTradeCapUsd ?? d.againstCapUsd;
  if (d.kind === 'passed' && capUsd <= againstCapUsd) return null;
  return { capUsd, againstCapUsd };
}

export type RaceKind = 'heads_up' | 'passed';

export const raceKey = (itemId: string, address: string, kind: RaceKind): string => `r:${itemId}|${address}|${kind}`;
export const raceSubject = (itemId: string, address: string, kind: RaceKind): string => `${itemId}|${kind === 'passed' ? '#pvp' : '#pvpup'}|${address}`;

/** One moment as the pass reads it. */
export interface RaceRow {
  readonly itemId: string;
  readonly address: string;
  readonly kind: RaceKind;
  readonly against: string;
  readonly atMs: number;
  readonly capUsd: number;
  readonly againstCapUsd: number;
  readonly symbol: string | null;
  readonly againstSymbol: string | null;
  readonly excerpt: string | null;
  readonly author: string | null;
}

/** The rows to tell now: not spent, at most `withinMs` old, oldest first (a heads-up before its pass); the rest spent untold. */
export function racesDue(rows: readonly RaceRow[], seen: ReadonlySet<string>, nowMs: number, withinMs: number): { readonly due: readonly RaceRow[]; readonly stale: readonly string[] } {
  const due: RaceRow[] = [];
  const stale: string[] = [];
  for (const r of rows) {
    const k = raceKey(r.itemId, r.address, r.kind);
    if (seen.has(k)) continue;
    if (nowMs - r.atMs > withinMs) stale.push(k);
    else due.push(r);
  }
  return { due: due.sort((a, b) => a.atMs - b.atMs), stale };
}

const ROWS_SQL = `
  select r.item_id as "itemId", r.address, r.kind, r.against, (extract(epoch from r.at) * 1000)::float8 as "atMs", r.cap_usd as "capUsd", r.against_cap_usd as "againstCapUsd",
         a.symbol, b.symbol as "againstSymbol", left(i.body, 280) as excerpt, case when au.handle is null then null else '@' || au.handle end as author
    from internal.pvp_race r
    join public.item i on i.item_id = r.item_id
    left join public.author au on au.author_key = i.author_key
    left join public.asset a on a.chain = 'solana' and a.address = r.address
    left join public.asset b on b.chain = 'solana' and b.address = r.against
   where r.at > now() - make_interval(secs => $1::float8 / 1000) and ${notAdult('r.item_id')}`;

export interface RacePorts {
  readonly policy: NotifyPolicy;
  readonly race?: Policy['runnerLink']['pvpRace'];
  readonly now: () => number;
  readonly quotes?: Quotes;
  readonly log?: (msg: string, fields: Record<string, unknown>) => void;
}

/** One pass. Returns how many alerts were queued (one per person per moment). */
export async function queueRaces(db: Db, ports: RacePorts): Promise<number> {
  const R = ports.race ?? DEFAULT_POLICY.runnerLink.pvpRace;
  if (!R.on || !R.push) return 0;
  const L = ports.policy.launch;
  let rows: RaceRow[];
  try {
    /* Read twice the window: rows just past it are spent untold, never left to be read again. */
    rows = (await db.query<RaceRow>(ROWS_SQL, [2 * R.pushWithinMs])).map((r) => ({ ...r, atMs: Number(r.atMs), capUsd: Number(r.capUsd), againstCapUsd: Number(r.againstCapUsd) }));
  } catch (e) {
    /* Before 0223 (or its grant) there is nothing to tell. */
    const code = (e as { code?: unknown }).code;
    if (code !== '42P01' && code !== '42501') throw e;
    return 0;
  }
  if (rows.length === 0) return 0;
  const seen = await seenKeys(db, LAUNCH_STREAM);
  const nowMs = ports.now();
  const { due, stale } = racesDue(rows, seen, nowMs, R.pushWithinMs);
  const spend: string[] = [...stale];
  let queued = 0;
  if (due.length > 0) {
    if (chainDown(await newestCandleMs(db, ports.log), nowMs, L.screens.outageHold)) {
      ports.log?.('pvp race alerts held: chainwatch is not writing, so the screens cannot judge', { held: due.length });
    } else {
      const gate = await coinGateFacts(db, due);
      /* Both sides: the rival is screened, and each side's cap is said from our own trades now (liveCaps). */
      const screened = await screenFacts(db, [...new Set(due.flatMap((d) => [d.address, d.against]))], nowMs, L.screens, ports.log);
      const facts = await coinFacts(db, ports.quotes, [...new Set(due.flatMap((d) => [d.address, d.against]))]);
      for (const d of due) {
        const k = raceKey(d.itemId, d.address, d.kind);
        spend.push(k);
        if (!onLaunchpad(gate.get(`${d.itemId}|${d.address}`))) continue;
        const screen = screenPush(screened.get(d.address) ?? NO_FACTS, d.capUsd, nowMs, L.screens);
        if (screen.refused !== null) {
          ports.log?.('pvp race alert screened out', { address: d.address, item: d.itemId, kind: d.kind, why: screen.refused, capUsd: d.capUsd });
          continue;
        }
        const caps = liveCaps(d, screen.capUsd, screened.get(d.against) ?? NO_FACTS);
        if (caps === null) {
          ports.log?.('pvp race alert dropped: on our own trades now the rival is not ahead', { address: d.address, against: d.against, item: d.itemId, kind: d.kind });
          continue;
        }
        const f = facts.get(d.address);
        const payload = {
          [d.kind === 'passed' ? 'pvpSwitch' : 'pvpHeadsUp']: true,
          symbol: d.symbol ?? f?.symbol ?? '',
          address: d.address,
          /* Both caps from our own trades now (liveCaps): the moment's own were up to minutes old by the push. */
          mcUsd: caps.capUsd,
          firstSymbol: d.againstSymbol ?? facts.get(d.against)?.symbol ?? '',
          firstAddress: d.against,
          firstMcUsd: caps.againstCapUsd,
          excerpt: d.excerpt,
          author: d.author,
          image: null,
          logo: f?.logo ?? null,
          item: d.itemId,
        };
        /* ★ Only the people the post's first push reached (the header): its earliest coin push, delivered to a phone. */
        const q = await db.query<{ n: number }>(
          `with first as (
             select facts ->> 'address' as address from people.alert
              where at > now() - make_interval(secs => $5::float8 / 1000) and kind = 'coin_launched' and delivery = 'push' and facts ->> 'item' = $4
                and coalesce(facts ->> 'pvpSwitch', '') <> 'true' and coalesce(facts ->> 'pvpHeadsUp', '') <> 'true'
              order by at, alert_id limit 1
           ), q as (
             insert into people.alert_queue (user_id, kind, subject, rung, facts, href)
             select distinct a.user_id, 'coin_launched', $1, 0, $2::jsonb, $3 from people.alert a join first f on f.address = a.facts ->> 'address'
              where a.at > now() - make_interval(secs => $5::float8 / 1000) and a.kind = 'coin_launched' and a.delivery = 'push' and a.facts ->> 'item' = $4
             returning 1)
           select count(*)::int as n from q`,
          /* The post's pushes are all within the race's window of the moment (0211's index on `at` reads only those). */
          [raceSubject(d.itemId, d.address, d.kind), JSON.stringify(payload), tokenHref(d.address), d.itemId, R.withinMs + R.pushWithinMs],
        );
        queued += q[0]?.n ?? 0;
        ports.log?.(d.kind === 'passed' ? 'pvp race: pass told' : 'pvp race: heads-up told', { address: d.address, against: d.against, item: d.itemId, capUsd: Math.round(d.capUsd), againstCapUsd: Math.round(d.againstCapUsd), people: q[0]?.n ?? 0 });
      }
    }
  }
  if (spend.length > 0) await db.query('insert into people.pipeline_seen (stream, key) select $1, unnest($2::text[]) on conflict do nothing', [LAUNCH_STREAM, spend]);
  return queued;
}
