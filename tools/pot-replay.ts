/**
 * `node --env-file=.env.local --experimental-strip-types tools/pot-replay.ts [--from <iso>] [--entry auto|card] [--sol <n>] [--out <file>]`
 *
 * THE POT, REPLAYED: a wallet that buys every coin Insidor pushes (`coin_launched`, and `coin_picked` for
 * people who switched every pick on) for a fixed amount of SOL at the moment of the push, then sells only by
 * take-profit rungs — "half at 2x, the rest at 5x" — with no stop-loss and no time limit. It answers one
 * question before the pot is built: over every push since `--from`, what would each rule set have made or
 * lost, and which real runners would it have ridden?
 *
 * Why it exists separately: the pot's money is real and its rules cannot be tuned after the fact. This reads
 * only what was actually pushed (people.alert rows delivered 'push', the first push of each coin) and only our
 * own trades (internal.coin_candle_1m / _1h), so the answer is the pot's, not the market's.
 *
 * The decisions, each with its consequence:
 *   entry     the close of our minute candle at the push's minute (or the last one in the 6 h before: no
 *             trade since means that is still the price). The push's own `mcUsd` is the card's cap, a median
 *             107 s old, and is recorded beside it, never used when a minute candle exists. Before the minute
 *             table begins (minutes are kept a week here), the minute price the 25 Nov push-quality report
 *             read is used; failing that, the HIGHER of the card cap and the first hourly close after the
 *             push — the pot pays the worse price, so an hourly-era push can only look worse than it was.
 *             `--entry card` uses the card cap wherever it is sane, as a sensitivity check.
 *   a rung    fills at the first CLOSE at or over its target that has real money behind it ($50 a minute,
 *             $500 an hour) — at that close for a minute, at the target itself for an hour (the bot would
 *             have sold inside the hour, not at a close far above). Never a wick: a high can be one dust
 *             trade. Minute closes for the first 24 h after the push where the minute table holds them,
 *             hourly closes before it begins and after that day.
 *   costs     1% each side (slippage and fees). PnL is in SOL at constant SOL/USD: our candles are dollars.
 *   unsold    valued at the coin's last hourly close, less the sell cost, when it traded in the last 24 h of
 *             data; a coin with no trade in that day is dead and its remainder is worth 0 (nobody to sell to).
 *             The value at the last close regardless is also printed, as the upper bound.
 *   a gap     a push we cannot price — no chart, no candle near the push, or a card cap 20x outside the
 *             range our chart traded in around the push (a pool quoted in a token our chart did not convert
 *             to dollars) — is counted and named, and left out of every total. It is never a 0. A coin on
 *             such a pool that steps 10x between two closes on few trades is cut there ($papercat read "$87M").
 *             A crash is not a gap: a card far ABOVE a price the coin really traded at is a stale card.
 *
 * ★ READ-ONLY AND FREE. One `begin read only` transaction through the store's pool (no session SET — the
 * pooler is transaction-mode); no outside source is asked; the billed minute archive is not read. Minute
 * closes are read from coin_candle_1m_chart_idx alone (index-only), and a minute's dollar volume only for the
 * few minutes that could fill a rung, by primary key: a full minute read with volume is ~2 ms a row on the
 * disk-bound database.
 *
 * What breaks if changed carelessly: the time cut. Every price the pot acts on must be a close AFTER the
 * push (an hour's close counts only when its last trade, `c_ms`, is after the push), and the entry must not
 * look past the push minute. Let either see later and the pot buys before the run it is credited with.
 */

import { readFileSync } from 'node:fs';
import process from 'node:process';

import { createPool, DB_ROLE } from '../store/src/index.ts';

const SUPPLY = 1_000_000_000; // a launchpad coin's supply: a dollar close × this is its cap
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const MINUTE_USD = 50; // a minute under this is dust: its close is not a price anyone could sell at
const HOUR_USD = 500;
const COST = 0.01; // each side
const MINUTE_WINDOW = DAY; // minute closes after the push; hourly after
const ENTRY_LOOKBACK = 6 * HOUR;
const CARD_SANE = 20; // card cap this far outside the range our chart traded in around the push: not the same units
const BATCH = 40;
const JUMP = 10; // one close over this multiple of the one before, on a pool not quoted in SOL or USDC: units changed
const DOLLAR_QUOTES = new Set(['So11111111111111111111111111111111111111112', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v']);

const args = process.argv.slice(2);
const value = (name: string): string | null => {
  const i = args.indexOf(name);
  return i >= 0 ? (args[i + 1] ?? null) : null;
};
const FROM = value('--from') ?? '2026-11-10T00:00:00Z';
const ENTRY_MODE = value('--entry') ?? 'auto';
const SOL = Number(value('--sol') ?? 0.1);
const OUT = value('--out') ?? 'reports/pot-replay-2026-11-28.md';
const REPORT_25 = 'reports/push-quality-2026-11-25.md';

interface Rung { at: number; share: number }
const RULES: ReadonlyArray<{ id: string; name: string; rungs: Rung[] }> = [
  { id: 'A', name: 'all at 2x', rungs: [{ at: 2, share: 1 }] },
  { id: 'B', name: '50% at 2x, 50% at 5x', rungs: [{ at: 2, share: 0.5 }, { at: 5, share: 0.5 }] },
  { id: 'C', name: 'all at +50%', rungs: [{ at: 1.5, share: 1 }] },
  { id: 'D', name: '33% 2x, 33% 5x, 34% 10x', rungs: [{ at: 2, share: 0.33 }, { at: 5, share: 0.33 }, { at: 10, share: 0.34 }] },
  { id: 'E', name: 'hold, never sell', rungs: [] },
];
const LEVELS = [1.5, 2, 5, 10];

const url = process.env.DATABASE_URL_SERVICE ?? process.env.DATABASE_URL;
if (url === undefined) throw new Error('pot-replay: DATABASE_URL_SERVICE or DATABASE_URL is needed');
const pool = createPool(DB_ROLE.service, { applicationName: 'pot-replay', statementTimeoutMs: 120_000, env: { DATABASE_URL_SERVICE: url } } as never);
const db = await pool.connect();
await db.query('begin read only');
const q = async <T>(sql: string, params: unknown[] = []): Promise<T[]> => (await db.query(sql, params)).rows as T[];

const ms = (d: Date | string): number => new Date(d).getTime();
const usd = (n: number | null | undefined): string => (n === null || n === undefined || !Number.isFinite(n) ? '—' : n >= 1e6 ? `$${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(1)}k` : `$${n.toFixed(0)}`);
const at = (t: number): string => new Date(t).toISOString().slice(5, 16).replace('T', ' ');
const sol = (n: number): string => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(2)}`;
const x = (n: number): string => `${n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1) : n.toFixed(2)}x`;
const chunks = <T>(a: readonly T[], n: number): T[][] => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

/** The 25 Nov report's minute read at the push ("Trades said"), by address: our minute candles of that week. */
function report25(): Map<string, { cap: number; t: string }> {
  const out = new Map<string, { cap: number; t: string }>();
  let text = '';
  try {
    text = readFileSync(REPORT_25, 'utf8');
  } catch {
    return out;
  }
  for (const line of text.split('\n')) {
    const cells = line.split('|').map((s) => s.trim());
    const addr = /^`([1-9A-HJ-NP-Za-km-z]{32,44})`$/.exec(cells[13] ?? '')?.[1];
    const m = /^\$([\d.]+)([kM]?)$/.exec(cells[4] ?? '');
    if (addr === undefined || m === null || out.has(addr)) continue;
    out.set(addr, { cap: Number(m[1]) * (m[2] === 'M' ? 1e6 : m[2] === 'k' ? 1e3 : 1), t: cells[1] ?? '' });
  }
  return out;
}

interface Pushed { address: string; kind: string; kinds: string[]; t: number; symbol: string; card: number | null }
interface Point { t: number; c: number; ok: boolean; n: number | null; src: 'm' | 'h' } // ok: real money behind the close; n: trades in it
interface Coin extends Pushed {
  id: number | null;
  entry: number | null; // dollars per token
  entrySrc: string;
  gap: string | null;
  path: Point[];
  last: number | null;
  lastTradeMs: number | null;
  peak: number; // highest money-backed close / entry
  quote: string | null;
  cutAt: number | null; // the path after this was dropped: a step into another token's units
  jumpSeen: boolean; // a 10x step on a SOL/USDC pool: kept, listed for the eye
}

try {
  const [mlo] = await q<{ b: Date }>(`select bucket b from internal.coin_candle_1m order by bucket asc limit 1`);
  const [mhi] = await q<{ b: Date }>(`select bucket b from internal.coin_candle_1m order by bucket desc limit 1`);
  if (mlo === undefined || mhi === undefined) throw new Error('no minute candles');
  const minLo = ms(mlo.b);
  const dataEnd = ms(mhi.b) + MIN;

  /* 1. Every coin pushed to a phone, at its first push. */
  const pushes = (
    await q<{ address: string; kind: string; kinds: string[]; t: Date; symbol: string | null; card: number | null }>(
      `select facts ->> 'address' as address,
              (array_agg(kind order by at))[1] as kind,
              array_agg(distinct kind) as kinds,
              min(at) as t,
              (array_agg(facts ->> 'symbol' order by at))[1] as symbol,
              (array_agg((facts ->> 'mcUsd')::float8 order by at))[1] as card
         from people.alert
        where delivery = 'push' and kind in ('coin_launched', 'coin_picked') and at >= $1
        group by 1`,
      [FROM],
    )
  ).map((r): Pushed => ({ address: r.address, kind: r.kind, kinds: r.kinds, t: ms(r.t), symbol: r.symbol ?? '', card: r.card }));
  pushes.sort((a, b) => a.t - b.t);

  const charts = new Map(
    (await q<{ id: number; address: string; last_trade_at: Date; quote_mint: string | null }>(`select id, address, last_trade_at, quote_mint from internal.chart_coin where address = any($1::text[])`, [pushes.map((p) => p.address)])).map((r) => [r.address, r]),
  );
  const r25 = report25();
  const coins: Coin[] = pushes.map((p) => {
    const ch = charts.get(p.address);
    return { ...p, id: ch?.id ?? null, entry: null, entrySrc: '', gap: ch === undefined ? 'never charted' : null, path: [], last: null, lastTradeMs: ch === undefined ? null : ms(ch.last_trade_at), peak: 0, quote: ch?.quote_mint ?? null, cutAt: null, jumpSeen: false };
  });
  const charted = coins.filter((c) => c.id !== null);
  const byId = new Map(charted.map((c) => [c.id!, c]));

  /* 2. Hourly candles from the push hour to now (kept forever; complete from a coin's first trade). */
  const hours = new Map<number, { b: number; c: number; h: number; l: number; v: number; n: number; cms: number }[]>();
  for (const part of chunks(charted, BATCH)) {
    const rows = await q<{ id: number; b: Date; c: number; h: number; l: number; v: number; n: number; cms: number }>(
      `select u.id, k.bucket b, k.c, k.h, k.l, k.volume_usd v, k.buys + k.sells n, k.c_ms cms
         from unnest($1::int[], $2::timestamptz[]) u(id, t)
         cross join lateral (select bucket, c, h, l, volume_usd, buys, sells, c_ms from internal.coin_candle_1h x
                              where x.coin_id = u.id and x.bucket >= date_trunc('hour', u.t) - interval '6 hours' order by bucket) k`,
      [part.map((c) => c.id), part.map((c) => new Date(c.t))],
    );
    for (const r of rows) {
      const a = hours.get(r.id) ?? [];
      a.push({ b: ms(r.b), c: Number(r.c), h: Number(r.h), l: Number(r.l), v: Number(r.v), n: Number(r.n), cms: Number(r.cms) });
      hours.set(r.id, a);
    }
  }

  /* 3. Minute closes from 6 h before the push to a day after, where the minute table has them (index only). */
  const minutes = new Map<number, { b: number; c: number }[]>();
  const minuteCoins = charted.filter((c) => c.t + MINUTE_WINDOW > minLo);
  for (const part of chunks(minuteCoins, BATCH)) {
    const rows = await q<{ id: number; b: Date; c: number }>(
      `select u.id, k.bucket b, k.c
         from unnest($1::int[], $2::timestamptz[]) u(id, t)
         cross join lateral (select bucket, c from internal.coin_candle_1m x
                              where x.coin_id = u.id and x.bucket >= u.t - interval '6 hours' and x.bucket < u.t + interval '24 hours' order by bucket) k`,
      [part.map((c) => c.id), part.map((c) => new Date(c.t))],
    );
    for (const r of rows) {
      const a = minutes.get(r.id) ?? [];
      a.push({ b: ms(r.b), c: Number(r.c) });
      minutes.set(r.id, a);
    }
  }

  /* 4. Entry per coin. */
  for (const c of charted) {
    const hs = hours.get(c.id!) ?? [];
    const ms_ = minutes.get(c.id!) ?? [];
    c.last = hs.length > 0 ? hs[hs.length - 1]!.c : null;
    const pushMinute = Math.floor(c.t / MIN) * MIN;
    const before = ms_.filter((m) => m.b <= pushMinute && m.b >= c.t - ENTRY_LOOKBACK);
    const firstHourAfter = hs.find((h) => (h.b <= c.t && h.b + HOUR > c.t ? h.cms > c.t - h.b : h.b > c.t));
    const ref = before.length > 0 ? before[before.length - 1]!.c : (firstHourAfter?.c ?? null);
    const cardPrice = c.card !== null && c.card > 0 ? c.card / SUPPLY : null;
    /* Same units? The card against the range our chart traded in from 6 h before the push to the end of the
       push hour — not against one close: a coin that crashed before or just after the push ($dip, $GTA6) is a
       real price far under the card, not a different token's units. */
    const around = hs.filter((h) => h.b <= c.t && h.b >= c.t - ENTRY_LOOKBACK - HOUR);
    const hi = Math.max(...around.map((h) => h.h), ...before.map((m) => m.c), ref ?? 0);
    const lo = Math.min(...around.map((h) => h.l), ...before.map((m) => m.c), ref ?? Infinity);
    const cardSane = cardPrice !== null && ref !== null && ref > 0 && cardPrice <= hi * CARD_SANE && cardPrice >= lo / CARD_SANE;
    if (ref === null) {
      c.gap = 'no trade on our chart near the push';
      continue;
    }
    if (cardPrice !== null && !cardSane) {
      c.gap = `our candle caps ${usd(lo * SUPPLY)}-${usd(hi * SUPPLY)} around the push vs the card's ${usd(c.card)}: not in the same units`;
      continue;
    }
    const pushedMinuteEra = before.length > 0;
    const rep = r25.get(c.address);
    if (ENTRY_MODE === 'card' && cardSane) {
      c.entry = cardPrice;
      c.entrySrc = 'card';
    } else if (pushedMinuteEra) {
      c.entry = ref;
      c.entrySrc = 'minute';
    } else if (rep !== undefined) {
      c.entry = rep.cap / SUPPLY;
      c.entrySrc = 'minute (25 Nov report)';
    } else {
      c.entry = cardSane ? Math.max(cardPrice!, ref) : ref;
      c.entrySrc = 'hour (worse of card and close)';
    }
  }

  /* 5. The path after the push: minute closes for a day (where held), hourly closes otherwise. */
  for (const c of charted) {
    if (c.entry === null) continue;
    const hs = hours.get(c.id!) ?? [];
    const pushMinute = Math.floor(c.t / MIN) * MIN;
    const mins = (minutes.get(c.id!) ?? []).filter((m) => m.b > pushMinute);
    const mStart = mins.length > 0 || c.t + MINUTE_WINDOW > minLo ? Math.max(pushMinute + MIN, minLo) : Infinity;
    const mEnd = Math.min(c.t + MINUTE_WINDOW, dataEnd);
    const path: Point[] = [];
    for (const h of hs) {
      const closeAt = h.b + HOUR;
      if (h.b + h.cms <= c.t) continue; // the hour's last trade was before the push
      const inMinutes = mStart < mEnd && closeAt > mStart && h.b < mEnd;
      if (inMinutes) continue;
      path.push({ t: closeAt, c: h.c, ok: h.v >= HOUR_USD, n: h.n, src: 'h' });
    }
    for (const m of mins) path.push({ t: m.b + MIN, c: m.c, ok: false, n: null, src: 'm' });
    path.sort((a, b) => a.t - b.t);
    c.path = path;
  }

  /* 6. Volume only for the minutes that could fill a rung or set a peak: the first 15 over each level, the top 10. */
  const want = new Map<number, Set<number>>();
  for (const c of charted) {
    if (c.entry === null) continue;
    const ms_ = c.path.filter((p) => p.src === 'm');
    const s = new Set<number>();
    for (const lv of LEVELS) for (const p of ms_.filter((p) => p.c >= lv * c.entry!).slice(0, 15)) s.add(p.t - MIN);
    for (const p of [...ms_].sort((a, b) => b.c - a.c).slice(0, 10)) if (p.c >= c.entry) s.add(p.t - MIN);
    if (s.size > 0) want.set(c.id!, s);
  }
  const flat = [...want].flatMap(([id, s]) => [...s].map((b) => ({ id, b })));
  const vols = new Map<string, { v: number; n: number }>();
  for (const part of chunks(flat, 2000)) {
    const rows = await q<{ id: number; b: Date; v: number; n: number }>(
      `select k.coin_id id, k.bucket b, k.volume_usd v, k.buys + k.sells n from unnest($1::int[], $2::timestamptz[]) u(id, b)
         join internal.coin_candle_1m k on k.coin_id = u.id and k.bucket = u.b`,
      [part.map((p) => p.id), part.map((p) => new Date(p.b))],
    );
    for (const r of rows) vols.set(`${r.id}|${ms(r.b)}`, { v: Number(r.v), n: Number(r.n) });
  }
  for (const c of charted) {
    for (const p of c.path) {
      if (p.src !== 'm') continue;
      const k = vols.get(`${c.id}|${p.t - MIN}`);
      p.ok = (k?.v ?? 0) >= MINUTE_USD;
      p.n = k?.n ?? null;
    }
    /* ★ A pool quoted in another token can write that token's price as dollars ($papercat: $55k at the push,
       then "$87M" on 4 trades once its pool moved). Our chart keeps only the LATEST pool's quote, so a coin on
       such a pool is cut at a 10x step between closes made by few trades (under 100 in an hour, 10 in a
       minute): what follows is not a dollar price. A 10x step on thousands of trades is a run ($SNUT, 88ZW…:
       $3.8k to $150k on 10,532 trades in the hour after its push) and is kept. */
    if (c.entry !== null) {
      let prev = c.entry;
      for (let i = 0; i < c.path.length; i++) {
        const p = c.path[i]!;
        if (p.c > JUMP * prev) {
          const thin = (p.n ?? 0) < (p.src === 'h' ? 100 : 10);
          if (thin && c.quote !== null && !DOLLAR_QUOTES.has(c.quote)) {
            c.cutAt = p.t;
            c.path = c.path.slice(0, i);
            c.last = c.path.length > 0 ? c.path[c.path.length - 1]!.c : c.entry;
            break;
          }
          c.jumpSeen = true;
        }
        prev = p.c;
      }
    }
    if (c.entry !== null) c.peak = Math.max(1, ...c.path.filter((p) => p.ok).map((p) => p.c / c.entry!));
  }

  /* 7. The rule sets. */
  const keep = (1 - COST) / (1 + COST);
  const alive = (c: Coin): boolean => c.cutAt === null && c.lastTradeMs !== null && c.lastTradeMs >= dataEnd - DAY;
  interface Result { out: number; mtm: number; mtmUpper: number; sold: boolean; fills: string[] }
  const run = (c: Coin, rungs: Rung[]): Result => {
    let rem = 1;
    let out = 0;
    const fills: string[] = [];
    for (const r of rungs) {
      const p = c.path.find((p) => p.ok && p.c >= r.at * c.entry!);
      if (p === undefined) continue;
      /* A minute close is what a bot checking each minute would sell at. An hourly close is not: a coin that
         passed 2x at 15:20 and closed the hour at 14x would have been sold near 2x. So an hour fills at its
         target, never above. */
      const fill = p.src === 'm' ? p.c / c.entry! : r.at;
      out += SOL * r.share * fill * keep;
      rem -= r.share;
      fills.push(`${r.at}x@${at(p.t)}`);
    }
    rem = Math.max(0, rem);
    const lastMult = c.last !== null ? c.last / c.entry! : 0;
    const mtmUpper = SOL * rem * lastMult * keep;
    return { out, mtm: alive(c) ? mtmUpper : 0, mtmUpper, sold: fills.length > 0, fills };
  };

  const priced = coins.filter((c) => c.entry !== null);
  /* `--dump <file>`: every priced coin's entry and path as JSON, for trying rule sets offline without the database. */
  const DUMP = value('--dump');
  if (DUMP !== null) {
    const { writeFileSync } = await import('node:fs');
    writeFileSync(DUMP, JSON.stringify({ dataEnd, coins: priced.map((c) => ({ address: c.address, symbol: c.symbol, kind: c.kind, kinds: c.kinds, t: c.t, card: c.card, entry: c.entry, entrySrc: c.entrySrc, last: c.last, lastTradeMs: c.lastTradeMs, alive: alive(c), path: c.path })) }));
  }
  const gaps = coins.filter((c) => c.entry === null);
  const results = new Map(priced.map((c) => [c.address, new Map(RULES.map((r) => [r.id, run(c, r.rungs)]))]));

  const table = (set: Coin[], title: string): string[] => {
    const L = [`### ${title} (${set.length} buys, ${(set.length * SOL).toFixed(1)} SOL in)`, '', '| Rule | Buys | With a sell | SOL in | SOL out | Unsold, marked | Net | Net % | Unsold at last close regardless |', '|---|---|---|---|---|---|---|---|---|'];
    for (const r of RULES) {
      const rs = set.map((c) => results.get(c.address)!.get(r.id)!);
      const out = rs.reduce((s, x) => s + x.out, 0);
      const mtm = rs.reduce((s, x) => s + x.mtm, 0);
      const up = rs.reduce((s, x) => s + x.mtmUpper, 0);
      const inn = set.length * SOL;
      L.push(`| ${r.id}. ${r.name} | ${set.length} | ${rs.filter((x) => x.sold).length} | ${inn.toFixed(1)} | ${out.toFixed(2)} | ${mtm.toFixed(2)} | ${sol(out + mtm - inn)} | ${inn > 0 ? (((out + mtm - inn) / inn) * 100).toFixed(0) : '—'}% | ${up.toFixed(2)} |`);
    }
    return [...L, ''];
  };

  const minuteEra = priced.filter((c) => c.entrySrc === 'minute' || (ENTRY_MODE === 'card' && c.t >= minLo));
  const launched = priced.filter((c) => c.kind === 'coin_launched');
  const picked = priced.filter((c) => c.kind === 'coin_picked');
  const net = (c: Coin, id: string): number => {
    const r = results.get(c.address)!.get(id)!;
    return r.out + r.mtm - SOL;
  };
  const tk = (c: Coin): string => `$${c.symbol || c.address.slice(0, 6)}`;

  const L: string[] = [];
  L.push(`# Pot replay: auto-buy every push, sell by take-profit (pushes ${at(ms(FROM))} → ${at(dataEnd)} UTC)`, '');
  L.push(`Built ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC by \`tools/pot-replay.ts\` (entry mode: ${ENTRY_MODE}). ${SOL} SOL a buy, 1% cost each side, no stop-loss, no time limit. Read-only; our own trades only.`, '');
  L.push(`${coins.length} coins pushed to a phone (first push each): ${coins.filter((c) => c.kind === 'coin_launched').length} first as the launch push, ${coins.filter((c) => c.kind === 'coin_picked').length} first as an every-pick push. ${priced.length} priced, ${gaps.length} not (data gaps below, left out of every total).`, '');
  L.push('## Headline', '');
  L.push(...table(priced, 'Every push (launch + every-pick)'));
  L.push(...table(launched, 'Launch pushes only (what every pot owner gets)'));
  L.push(...table(picked, 'Every-pick pushes only (opt-in)'));
  L.push(...table(minuteEra, `Pushes with a minute-candle entry (from ${at(minLo)}; the cleanest numbers)`));

  /* Best rule. */
  const best = [...RULES].map((r) => ({ r, n: priced.reduce((s, c) => s + net(c, r.id), 0) })).sort((a, b) => b.n - a.n);
  L.push(`**Best over every push: ${best[0]!.r.id} (${best[0]!.r.name}), ${sol(best[0]!.n)} SOL on ${(priced.length * SOL).toFixed(1)} in.** Order: ${best.map((b) => `${b.r.id} ${sol(b.n)}`).join(', ')}.`, '');

  /* Top makers. */
  L.push('## The coins that made the most', '', `| Coin | Pushed | Kind | Entry cap | Card said | Peak (money-backed close) | ${RULES.map((r) => r.id).join(' | ')} |`, `|---|---|---|---|---|---|${RULES.map(() => '---').join('|')}|`);
  const top = [...priced].sort((a, b) => Math.max(...RULES.map((r) => net(b, r.id))) - Math.max(...RULES.map((r) => net(a, r.id)))).slice(0, 15);
  for (const c of top) L.push(`| ${tk(c)} | ${at(c.t)} | ${c.kind === 'coin_launched' ? 'launch' : 'pick'} | ${usd(c.entry! * SUPPLY)} | ${usd(c.card)} | ${x(c.peak)} | ${RULES.map((r) => sol(net(c, r.id))).join(' | ')} |`);
  L.push('', 'Columns A–E: net SOL on that coin.', '');

  /* Runners. */
  const runners = priced.filter((c) => c.peak >= 10).sort((a, b) => b.peak - a.peak);
  L.push('## Real runners (10x+ from the pot\'s entry on a money-backed close)', '');
  L.push(`${runners.length} of ${priced.length} priced pushes ran 10x or more after the push. "Caught most" = the rule turned the 0.1 SOL into at least half the peak multiple (sold + unsold value).`, '');
  L.push(`| Coin | Pushed | Entry cap | Peak | ${RULES.map((r) => `${r.id} made`).join(' | ')} |`, `|---|---|---|---|${RULES.map(() => '---').join('|')}|`);
  for (const c of runners) {
    const cells = RULES.map((r) => {
      const res = results.get(c.address)!.get(r.id)!;
      const m = (res.out + res.mtm) / SOL;
      return `${x(m)}${m >= c.peak / 2 ? ' ✔' : ''}`;
    });
    L.push(`| ${tk(c)} | ${at(c.t)} | ${usd(c.entry! * SUPPLY)} | ${x(c.peak)} | ${cells.join(' | ')} |`);
  }
  L.push('', `Caught most of the run: ${RULES.map((r) => `${r.id} ${runners.filter((c) => { const res = results.get(c.address)!.get(r.id)!; return (res.out + res.mtm) / SOL >= c.peak / 2; }).length}/${runners.length}`).join(', ')}.`, '');
  const r25Runners = [...readFileSync(REPORT_25, 'utf8').split('\n')].filter((l) => /\| yes \| `/.test(l) && /^\| 11-\d\d \d\d:\d\d \| \$/.test(l));
  if (r25Runners.length > 0) {
    L.push('The 25 Nov report\'s real runners among its pushes, as this replay sees them:', '');
    for (const l of r25Runners) {
      const cells = l.split('|').map((s) => s.trim());
      const addr = cells[13]!.replace(/`/g, '');
      const c = coins.find((k) => k.address === addr);
      L.push(`- ${cells[2]} (${cells[1]}): ${c === undefined ? 'not in this window\'s pushes' : c.entry === null ? `no price here (${c.gap})` : `entry ${usd(c.entry * SUPPLY)} (${c.entrySrc}), peak ${x(c.peak)}; B made ${x((results.get(addr)!.get('B')!.out + results.get(addr)!.get('B')!.mtm) / SOL)}, D ${x((results.get(addr)!.get('D')!.out + results.get(addr)!.get('D')!.mtm) / SOL)}`}`);
    }
    L.push('');
  }

  /* Gaps. */
  L.push('## Data gaps', '');
  const src = new Map<string, number>();
  for (const c of priced) src.set(c.entrySrc, (src.get(c.entrySrc) ?? 0) + 1);
  L.push(`- Entry price source: ${[...src].map(([k, n]) => `${k} ${n}`).join(', ')}.`);
  const reasons = new Map<string, Coin[]>();
  for (const c of gaps) {
    const k = c.gap!.startsWith('our candle cap') ? 'card cap 20x outside our chart\'s range around the push (pool quoted in a token not converted to dollars)' : c.gap!;
    reasons.set(k, [...(reasons.get(k) ?? []), c]);
  }
  for (const [k, cs] of reasons) L.push(`- ${cs.length} pushes not priced — ${k}: ${cs.slice(0, 30).map((c) => `${tk(c)} ${at(c.t)}`).join(', ')}${cs.length > 30 ? ', …' : ''}`);
  const young = priced.filter((c) => c.t > dataEnd - DAY);
  L.push(`- ${young.length} pushes are under a day old at the end of the data: their outcome is not settled.`);
  const dead = priced.filter((c) => !alive(c));
  L.push(`- ${dead.length} of ${priced.length} priced coins had no trade in the last day of data: any unsold part of them is valued at 0.`);
  const cutCoins = priced.filter((c) => c.cutAt !== null);
  L.push(`- ${cutCoins.length} coins on a pool quoted in a token other than SOL or USDC jumped 10x+ between two closes on few trades: their path is cut there (no fill after it, unsold part valued at 0): ${cutCoins.map((c) => `${tk(c)} at ${at(c.cutAt!)}`).join(', ')}.`);
  const jumpCoins = priced.filter((c) => c.jumpSeen);
  L.push(`- ${jumpCoins.length} coins stepped 10x+ between two closes and are kept (a SOL/USDC pool, or many trades; check by eye): ${jumpCoins.map((c) => `${tk(c)} ${at(c.t)}`).join(', ') || 'none'}.`);
  L.push(`- Minute candles are held from ${at(minLo)}; earlier pushes use hourly closes until then (an hourly close is coarser and later than the minute a rung would really fill).`, '');

  L.push('## Method', '');
  L.push(
    `Every coin with a \`coin_launched\` or \`coin_picked\` row in people.alert delivered 'push' since ${FROM.slice(0, 10)} is bought once, at its first push, for ${SOL} SOL. The entry is our own minute candle's close at the push minute (the card's \`mcUsd\` is recorded but is a median 107 s stale); before the minute table begins, the 25 Nov report's minute read, else the worse of the card and the first hourly close after the push. A take-profit rung fills at the first close after the push at or over its multiple of the entry with real money in that candle ($${MINUTE_USD} a minute, $${HOUR_USD} an hour), at that close for a minute and at the target for an hour — never a wick. Minute closes are used for the first day, hourly closes after. 1% is taken on each side. What is not sold is marked at the coin's last hourly close if it traded in the last day of data, else 0. PnL is in SOL at a constant SOL price. Pushes we cannot price are counted above and left out, never scored as 0.`,
    '',
  );
  L.push('Re-run: `node --env-file=.env.local --experimental-strip-types tools/pot-replay.ts` (add `--entry card` for the card-cap sensitivity, `--out <file>` to write elsewhere).', '');

  const { writeFileSync } = await import('node:fs');
  writeFileSync(OUT, L.join('\n'));
  console.log(L.slice(0, 60).join('\n'));
  console.log(`\nwrote ${OUT}`);
} finally {
  await db.query('rollback');
  db.release();
  await pool.end();
}
