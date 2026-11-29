/**
 * THE LAUNCH-INTELLIGENCE ARITHMETIC (the owner, 2026-11-08/09): smart wallets, launch teams, how often
 * launches like this rug within an hour, when coins that run peak, and copy-tests of using that in our
 * pushes and picks — all from the launch archive's files (chainwatch launch-archive.ts), never the
 * database. Pure: tools/launch-intel.ts reads the files and hands them over; launch-intel.test.ts drives
 * this on made-up launches.
 *
 * Its own file so the rules are tested apart from the bucket and the clock, and so the report the owner
 * reads and any later app surface compute the same numbers.
 *
 * ★ OWNER-ONLY. Nothing here reaches users; the owner decides metric by metric when it does.
 *
 * ★ COUNTS, NEVER A VERDICT. Every rate carries the number of launches it rests on; a group with fewer
 * than `MIN_GROUP` says "too few", and a launch whose outcome window was not fully watched
 * (`complete: false`) is left out of every rate rather than counted as quiet.
 *
 * What breaks if changed carelessly: the bot filter. A wallet that buys into a large share of all launches
 * (a sniper or an exchange) is early to every winner by volume alone; without the filter it tops the smart
 * list and links unrelated launches into one giant "team".
 */

import type { LaunchRecord, OutcomeRecord } from '../../adapters/storage/supabase/src/launch-archive.ts';

/** A launch "ran": its 24-hour or 7-day record reached this cap… */
export const WINNER_CAP_USD = 100_000;
/** …with at least this many buys in that record: a peak a handful of trades made is a price, not a run
    (the owner's scam pattern, 2026-11-09: high price, little money moving). */
export const WINNER_MIN_BUYS = 500;
/**
 * ★ THE LAUNCHPADS WHOSE CAPS WE CAN READ (2026-11-23). On 17–18 Nov, Meteora launchpad launches carried
 * no name in 100% of cases, a median 24-hour "peak" of $21.8M, and moved to a pool within two minutes:
 * 2,700 "wins" in two days against about 450 on pump.fun, and every wallet in them a perfect "smart"
 * wallet (3,593 of 5,402 at 100%). Their caps are not market caps we can stand behind, so a launch
 * elsewhere is "cannot tell" — left out of every win count — never a loss and never a win.
 */
export const WINNER_POOLS: readonly string[] = ['pump'];
/**
 * A launch whose launch block bought this share of the supply or more is BUNDLED: its early wallets are the
 * launcher's own (2026-11-23: with the Meteora launches out, the top of the list was seven wallets with the
 * same 45-of-48 record, early to launches with 87–88% of the supply bought in the launch block, a fresh
 * creator each time and the same few names, "GTA 6 Coin" again and again). Being early to your own launch
 * is not skill, so a bundled launch teaches the smart list nothing; the team links still see it.
 */
export const BUNDLED_BLOCK_SHARE = 0.5;
/** The smart list is learned on launches older than this and scored on the launches inside it, never on its own. */
export const SMART_TEST_MS = 7 * 86_400_000;
/** A launch "rugged within an hour": its 1-hour record has a crash (cap to 20% of a peak at least twice the opening). */
export const EARLY_MS = 10_000;
export const MIN_GROUP = 30;
/** Smart: early to at least this many winners, at least `SMART_LIFT`× the base win rate, and not a bot. */
export const SMART_MIN_WINS = 2;
export const SMART_LIFT = 3;
/** A wallet early to more launches than this in the window is a bot or an exchange: never smart, never a team link. */
export const BOT_MAX_LAUNCHES = 60;

export interface Outcomes { readonly h1?: OutcomeRecord; readonly h24?: OutcomeRecord; readonly d7?: OutcomeRecord }

/** The launch block's buyers: the first `blockWindowMs` (Policy.launchSignals), the creator left out, each once with its first buy's SOL and ms. */
export function bundleOf(l: LaunchRecord, blockWindowMs: number): { w: string; sol: number | null; ms: number }[] {
  const out: { w: string; sol: number | null; ms: number }[] = [];
  for (const b of l.minuteBuys ?? []) if (b.ms <= blockWindowMs && b.w !== l.creator && !out.some((x) => x.w === b.w)) out.push({ w: b.w, sol: b.sol, ms: b.ms });
  return out;
}

/** The wallets that bought within `EARLY_MS` of the launch, the creator left out, in order, distinct. */
export function earlyWallets(l: LaunchRecord): string[] {
  const out: string[] = [];
  const add = (w: string) => { if (w !== l.creator && !out.includes(w)) out.push(w); };
  if (l.minuteBuys !== null) for (const b of l.minuteBuys) { if (b.ms <= EARLY_MS) add(b.w); }
  else if (l.firstBuyers !== null) for (const w of l.firstBuyers) add(w);
  return out;
}

/**
 * Did a launch run: null when its launchpad's caps are not read (`WINNER_POOLS`). Graduating is not
 * running: on 16–18 Nov a third of graduations came within a minute of the launch (instant migrations),
 * and a pump.fun graduation is about $69k, under the line. A record not fully watched still counts when
 * it shows the run (a run seen is a run); one that does not is a no only when complete.
 */
export const ran = (o: Outcomes, pool: string | null): boolean | null => {
  if (pool === null || !WINNER_POOLS.includes(pool)) return null;
  const hit = (r: OutcomeRecord | undefined): boolean => r !== undefined && (r.peakCapUsd ?? 0) >= WINNER_CAP_USD && r.buys >= WINNER_MIN_BUYS;
  if (hit(o.h24) || hit(o.d7)) return true;
  return o.h24?.complete === true || o.d7?.complete === true ? false : null;
};
export const ruggedInHour = (o: Outcomes): boolean | null => (o.h1 === undefined || !o.h1.complete ? null : o.h1.crashAt !== null);

export interface Rate { readonly n: number; readonly hits: number; readonly pct: number | null }
export const rate = (hits: number, n: number): Rate => ({ n, hits, pct: n < MIN_GROUP ? null : Math.round((1000 * hits) / n) / 10 });

/* ── smart wallets ───────────────────────────────────────────────── */

export interface WalletTally { launches: number; wins: number }
export interface SmartWallet { readonly wallet: string; readonly launches: number; readonly wins: number; readonly lift: number }

export function tallyWallets(launches: Iterable<{ readonly early: readonly string[]; readonly won: boolean | null }>): { readonly tally: Map<string, WalletTally>; readonly n: number; readonly wins: number } {
  const tally = new Map<string, WalletTally>();
  let n = 0;
  let wins = 0;
  for (const l of launches) {
    /* "Cannot tell" launches teach nothing: counted neither as a launch nor a win. */
    if (l.won === null) continue;
    n += 1;
    if (l.won) wins += 1;
    for (const w of l.early) {
      const t = tally.get(w) ?? { launches: 0, wins: 0 };
      t.launches += 1;
      if (l.won) t.wins += 1;
      tally.set(w, t);
    }
  }
  return { tally, n, wins };
}

export function smartWallets(t: ReturnType<typeof tallyWallets>): SmartWallet[] {
  const base = t.n === 0 ? 0 : t.wins / t.n;
  if (base === 0) return [];
  const out: SmartWallet[] = [];
  for (const [wallet, v] of t.tally) {
    if (v.launches > BOT_MAX_LAUNCHES || v.wins < SMART_MIN_WINS) continue;
    const lift = v.wins / v.launches / base;
    if (lift >= SMART_LIFT) out.push({ wallet, launches: v.launches, wins: v.wins, lift: Math.round(lift * 10) / 10 });
  }
  return out.sort((a, b) => b.wins - a.wins || b.lift - a.lift);
}

/* ── teams ───────────────────────────────────────────────────────── */

/**
 * ★ WHO LAUNCHED IT: TEAMS FROM STRONG LINKS ONLY, EACH WITH A PROFILE (2026-11-23). The first version
 * joined two launches on any two shared early wallets and any shared funder, and let the links chain:
 * one "team" held 456,937 of 960,105 launches. On 17–20 Nov, 29 wallets were in the launch block of more
 * than 1,000 launches and 461 in more than 100 — snipers, not crews — and any two of them chained
 * unrelated launchers together. So a link must be one of:
 *
 *   creator  the same creator wallet (one wallet made 2,055 launches in four days: a launch farm is a team)
 *   funder   the same funder of the creator, when that funder funded at most `TEAM_FUNDER_MAX_CREATORS`
 *            creators in the window (an exchange's hot wallet funds thousands)
 *   crew     `TEAM_CREW_MIN_SHARED` or more of the same launch-block buyers (the first 400 ms, the creator
 *            left out), counting only wallets in at most `TEAM_CREW_WALLET_MAX` launch blocks in the window.
 *            On four days, 3 shared crew wallets kept the biggest team at one creator's 2,055 launches,
 *            where 2 shared made a 14,009-launch chain.
 *
 * Each team carries a profile of how it launches — the facts the owner asked for: bundle size and the
 * share of supply its launch block took, the dev buy, how many milliseconds after the launch its bundle
 * buys, whether its bundle wallets buy the same amount (a script), the hours it launches, the names it
 * uses, how soon the dev and the bundle sell, its runs and rugs, and the crew wallets it keeps reusing.
 */
export const TEAM_FUNDER_MAX_CREATORS = 10;
export const TEAM_CREW_MIN_SHARED = 3;
export const TEAM_CREW_WALLET_MAX = 60;
/** Profiles list this many of a team's most reused crew wallets, hours and names. */
const PROFILE_TOP = 5;

export interface TeamLaunch {
  readonly address: string;
  readonly creator: string | null;
  readonly funder: string | null;
  /** Launch-block buyers (first 400 ms, creator left out), distinct, with each one's SOL and ms after the launch. */
  readonly bundle: readonly { readonly w: string; readonly sol: number | null; readonly ms: number }[];
  readonly blockShare: number | null;
  readonly devBuySol: number | null;
  readonly symbol: string | null;
  /** null: cannot tell (launchpad caps not read, or the run not known yet). */
  readonly won: boolean | null;
  readonly rug: boolean | null;
  readonly launchedAt: number;
  readonly devSellMs: number | null;
  readonly bundleSellMs: number | null;
}

export interface TeamProfile {
  readonly bundleWallets: number | null;
  readonly blockShare: number | null;
  readonly devBuySol: number | null;
  readonly bundleBuyMs: number | null;
  /** Median share of a launch's bundle buys at the most common SOL amount: near 1 is a script. */
  readonly sameAmountShare: number | null;
  readonly devSellMin: number | null;
  readonly bundleSellMin: number | null;
  readonly hoursUtc: readonly number[];
  readonly names: readonly string[];
  readonly crew: readonly string[];
}

export interface Team {
  readonly id: string;
  readonly launches: readonly string[];
  readonly creators: number;
  readonly firstAt: number;
  readonly lastAt: number;
  readonly wins: number;
  readonly winKnown: number;
  readonly rugs: number;
  readonly rugKnown: number;
  readonly via: readonly ('creator' | 'funder' | 'crew')[];
  readonly profile: TeamProfile;
}

class Union {
  private readonly parent: number[] = [];
  add(): number { this.parent.push(this.parent.length); return this.parent.length - 1; }
  find(i: number): number { let r = i; while (this.parent[r] !== r) r = this.parent[r] ?? r; let x = i; while (this.parent[x] !== r) { const nx = this.parent[x] ?? r; this.parent[x] = r; x = nx; } return r; }
  join(a: number, b: number): void { const ra = this.find(a); const rb = this.find(b); if (ra !== rb) this.parent[rb] = ra; }
}

const med = (xs: readonly (number | null)[]): number | null => {
  const v = xs.filter((x): x is number => x !== null && Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length === 0) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 === 1 ? v[m]! : (v[m - 1]! + v[m]!) / 2;
};
const top = <T>(xs: readonly T[], n: number): T[] => {
  const c = new Map<T, number>();
  for (const x of xs) c.set(x, (c.get(x) ?? 0) + 1);
  return [...c].sort((a, b) => b[1] - a[1]).slice(0, n).map(([x]) => x);
};
/** The share of a bundle's buys at its most common SOL amount (to 4 decimals); null with fewer than two buys. */
export function sameAmountShare(sols: readonly (number | null)[]): number | null {
  const v = sols.filter((x): x is number => x !== null && x > 0);
  if (v.length < 2) return null;
  const c = new Map<string, number>();
  for (const x of v) { const k = x.toFixed(4); c.set(k, (c.get(k) ?? 0) + 1); }
  return Math.max(...c.values()) / v.length;
}

export function profileOf(ls: readonly TeamLaunch[], crewOk: (w: string) => boolean): TeamProfile {
  const r2 = (x: number | null, d = 2): number | null => (x === null ? null : Math.round(x * 10 ** d) / 10 ** d);
  return {
    bundleWallets: med(ls.map((l) => l.bundle.length)),
    blockShare: r2(med(ls.map((l) => l.blockShare)), 3),
    devBuySol: r2(med(ls.map((l) => l.devBuySol)), 4),
    bundleBuyMs: med(ls.map((l) => med(l.bundle.map((b) => b.ms)))),
    sameAmountShare: r2(med(ls.map((l) => sameAmountShare(l.bundle.map((b) => b.sol))))),
    devSellMin: r2(med(ls.map((l) => (l.devSellMs === null ? null : l.devSellMs / 60_000))), 1),
    bundleSellMin: r2(med(ls.map((l) => (l.bundleSellMs === null ? null : l.bundleSellMs / 60_000))), 1),
    hoursUtc: top(ls.map((l) => new Date(l.launchedAt).getUTCHours()), PROFILE_TOP),
    names: top(ls.flatMap((l) => (l.symbol === null || l.symbol.trim() === '' ? [] : [l.symbol.trim()])), PROFILE_TOP),
    crew: top(ls.flatMap((l) => l.bundle.map((b) => b.w).filter(crewOk)), PROFILE_TOP),
  };
}

/**
 * Launches joined into teams by the strong links above; bots (`bots`: early to more than
 * BOT_MAX_LAUNCHES launches) never link. Only teams of two or more launches, biggest first.
 */
export function buildTeams(launches: readonly TeamLaunch[], bots: ReadonlySet<string>): Team[] {
  const u = new Union();
  const idx = launches.map(() => u.add());
  const via = new Map<number, Set<'creator' | 'funder' | 'crew'>>();
  const mark = (i: number, kind: 'creator' | 'funder' | 'crew') => {
    const r = u.find(i);
    const s = via.get(r) ?? new Set();
    s.add(kind);
    via.set(r, s);
  };
  const join = (i: number, j: number, kind: 'creator' | 'funder' | 'crew') => { u.join(i, j); mark(i, kind); };

  /* funders of few creators only */
  const funderCreators = new Map<string, Set<string>>();
  for (const l of launches) if (l.funder !== null && l.creator !== null) { const s = funderCreators.get(l.funder) ?? new Set(); s.add(l.creator); funderCreators.set(l.funder, s); }
  /* crew wallets: in few launch blocks, not bots */
  const blocks = new Map<string, number>();
  for (const l of launches) for (const b of l.bundle) blocks.set(b.w, (blocks.get(b.w) ?? 0) + 1);
  const crewOk = (w: string): boolean => !bots.has(w) && (blocks.get(w) ?? 0) <= TEAM_CREW_WALLET_MAX && (blocks.get(w) ?? 0) >= 2;

  const firstOf = new Map<string, number>();
  const linkKey = (key: string, i: number, kind: 'creator' | 'funder') => { const j = firstOf.get(key); if (j === undefined) firstOf.set(key, i); else join(j, i, kind); };
  const byWallet = new Map<string, number[]>();
  launches.forEach((l, i) => {
    if (l.creator !== null) linkKey(`c:${l.creator}`, i, 'creator');
    if (l.funder !== null && !bots.has(l.funder) && (funderCreators.get(l.funder)?.size ?? 0) <= TEAM_FUNDER_MAX_CREATORS) linkKey(`f:${l.funder}`, i, 'funder');
    for (const b of l.bundle) if (crewOk(b.w)) { const xs = byWallet.get(b.w) ?? []; xs.push(i); byWallet.set(b.w, xs); }
  });
  launches.forEach((l, i) => {
    const shared = new Map<number, number>();
    for (const b of l.bundle) for (const j of byWallet.get(b.w) ?? []) if (j > i) shared.set(j, (shared.get(j) ?? 0) + 1);
    for (const [j, n] of shared) if (n >= TEAM_CREW_MIN_SHARED) join(i, j, 'crew');
  });

  const groups = new Map<number, number[]>();
  launches.forEach((_, i) => { const r = u.find(idx[i]!); const g = groups.get(r); if (g === undefined) groups.set(r, [i]); else g.push(i); });
  const kinds = new Map<number, Set<'creator' | 'funder' | 'crew'>>();
  for (const [r, s] of via) { const root = u.find(r); const k = kinds.get(root) ?? new Set(); for (const x of s) k.add(x); kinds.set(root, k); }
  const teams: Team[] = [];
  for (const [r, members] of groups) {
    if (members.length < 2) continue;
    const ls = members.map((i) => launches[i]!).sort((a, b) => a.launchedAt - b.launchedAt);
    teams.push({
      id: ls[0]!.address,
      launches: ls.map((l) => l.address),
      creators: new Set(ls.flatMap((l) => (l.creator === null ? [] : [l.creator]))).size,
      firstAt: ls[0]!.launchedAt,
      lastAt: ls[ls.length - 1]!.launchedAt,
      wins: ls.filter((l) => l.won === true).length,
      winKnown: ls.filter((l) => l.won !== null).length,
      rugs: ls.filter((l) => l.rug === true).length,
      rugKnown: ls.filter((l) => l.rug !== null).length,
      via: [...(kinds.get(r) ?? [])].sort(),
      profile: profileOf(ls, crewOk),
    });
  }
  return teams.sort((a, b) => b.launches.length - a.launches.length);
}

/**
 * For each launch in a team, what its team did BEFORE it: launches whose rug is known and how many
 * rugged, and runs. Only earlier launches — the first version counted the team's later launches too,
 * so "this team rugs" was partly read off the very launch it was about.
 */
export function teamHistory(teams: readonly Team[], byAddress: ReadonlyMap<string, TeamLaunch>): Map<string, { readonly rugKnown: number; readonly rugs: number; readonly winKnown: number; readonly wins: number }> {
  const out = new Map<string, { rugKnown: number; rugs: number; winKnown: number; wins: number }>();
  for (const t of teams) {
    let rugKnown = 0, rugs = 0, winKnown = 0, wins = 0;
    for (const a of t.launches) {
      out.set(a, { rugKnown, rugs, winKnown, wins });
      const l = byAddress.get(a);
      if (l === undefined) continue;
      if (l.rug !== null) { rugKnown += 1; if (l.rug) rugs += 1; }
      if (l.won !== null) { winKnown += 1; if (l.won) wins += 1; }
    }
  }
  return out;
}

/* ── rug within an hour, and what it says ────────────────────────── */

export interface RugFacts { readonly devSoldEarly: boolean | null; readonly blockShare: number | null; readonly devBuySol: number | null; readonly buyers: number; /** null: the launch is in the smart list's own learning weeks, so not tested. */ readonly smart: number | null; readonly teamRugShare: number | null }

/** The groups the owner reads: each fact's launches and how many rugged within the hour. */
export function rugTable(rows: readonly { readonly f: RugFacts; readonly rug: boolean }[]): Record<string, Rate> {
  const groups: Record<string, (f: RugFacts) => boolean> = {
    'all launches': () => true,
    'dev sold in first minute': (f) => f.devSoldEarly === true,
    'dev held first minute': (f) => f.devSoldEarly === false,
    'launch block 30%+ of supply': (f) => (f.blockShare ?? 0) >= 0.3,
    'dev buy 10+ SOL': (f) => (f.devBuySol ?? 0) >= 10,
    '15+ first-second buyers': (f) => f.buyers >= 15,
    'a smart wallet early (last week, list learned before it)': (f) => f.smart !== null && f.smart > 0,
    'team rugged 70%+ of its earlier launches (3+ known)': (f) => f.teamRugShare !== null && f.teamRugShare >= 0.7,
  };
  const out: Record<string, Rate> = {};
  for (const [name, test] of Object.entries(groups)) {
    const g = rows.filter((r) => test(r.f));
    out[name] = rate(g.filter((r) => r.rug).length, g.length);
  }
  return out;
}

/* ── when coins that run peak ────────────────────────────────────── */

export const PEAK_BUCKETS = ['under 1 hour', '1-12 hours', '12-24 hours', '1-3 days', '3-7 days'] as const;
export function peakBucket(launchedAt: number, peakAt: number): (typeof PEAK_BUCKETS)[number] {
  const h = (peakAt - launchedAt) / 3_600_000;
  return h < 1 ? 'under 1 hour' : h < 12 ? '1-12 hours' : h < 24 ? '12-24 hours' : h < 72 ? '1-3 days' : '3-7 days';
}

export function peakTable(rows: readonly { readonly launchedAt: number; readonly peakAt: number }[]): Record<string, Rate> {
  const out: Record<string, Rate> = {};
  for (const b of PEAK_BUCKETS) out[b] = rate(rows.filter((r) => peakBucket(r.launchedAt, r.peakAt) === b).length, rows.length);
  return out;
}

/* ── copy-tests: what a rule would have done to our pushes and picks ── */

export interface PushCase { readonly address: string; readonly capAtPush: number | null; readonly early: boolean; readonly peak1h: number | null; readonly ranAfter: boolean; readonly rugRisk: boolean }

/**
 * Raising the early-pick line from `fromUsd` to `toUsd`: an early push under the new line is kept only if
 * the coin went on to cross it within the hour (it would have been pushed then, later), else it is dropped.
 */
export function copyTestEarlyLine(cases: readonly PushCase[], toUsd: number): { readonly before: Rate; readonly after: Rate; readonly dropped: number; readonly droppedGood: number; readonly delayed: number } {
  let dropped = 0;
  let droppedGood = 0;
  let delayed = 0;
  const kept: PushCase[] = [];
  for (const c of cases) {
    if (!c.early || c.capAtPush === null || c.capAtPush >= toUsd) { kept.push(c); continue; }
    if ((c.peak1h ?? 0) >= toUsd) { delayed += 1; kept.push(c); continue; }
    dropped += 1;
    if (c.ranAfter) droppedGood += 1;
  }
  return { before: rate(cases.filter((c) => c.ranAfter).length, cases.length), after: rate(kept.filter((c) => c.ranAfter).length, kept.length), dropped, droppedGood, delayed };
}

/** Holding pushes the rug rule flags: what it would have removed, good and bad. */
export function copyTestRugHold(cases: readonly PushCase[]): { readonly before: Rate; readonly after: Rate; readonly held: number; readonly heldGood: number } {
  const kept = cases.filter((c) => !c.rugRisk);
  const held = cases.filter((c) => c.rugRisk);
  return { before: rate(cases.filter((c) => c.ranAfter).length, cases.length), after: rate(kept.filter((c) => c.ranAfter).length, kept.length), held: held.length, heldGood: held.filter((c) => c.ranAfter).length };
}

export interface PickCase { readonly picked: string; readonly candidates: readonly { readonly address: string; readonly peak1h: number | null; readonly rugRisk: boolean; readonly smart: number }[] }

/**
 * Picks against the biggest coin an hour in (the scorecard's "+1h" measure), as picked and under the rule
 * "drop rug-flagged candidates; then most smart wallets; then the pick": how often each names the biggest.
 */
export function copyTestPicks(cases: readonly PickCase[]): { readonly asPicked: Rate; readonly withRule: Rate } {
  let right = 0;
  let ruleRight = 0;
  let n = 0;
  for (const c of cases) {
    const priced = c.candidates.filter((x) => x.peak1h !== null);
    if (priced.length < 2) continue;
    const best = priced.reduce((a, b) => ((b.peak1h ?? 0) > (a.peak1h ?? 0) ? b : a));
    n += 1;
    if (best.address === c.picked) right += 1;
    const safe = c.candidates.filter((x) => !x.rugRisk);
    const pool = safe.length > 0 ? safe : c.candidates;
    const topSmart = Math.max(...pool.map((x) => x.smart));
    const rulePick = topSmart > 0 ? pool.find((x) => x.smart === topSmart)!.address : pool.some((x) => x.address === c.picked) ? c.picked : pool[0]!.address;
    if (rulePick === best.address) ruleRight += 1;
  }
  return { asPicked: rate(right, n), withRule: rate(ruleRight, n) };
}

/** The rug rule used by the copy-tests: the dev sold in the first minute, or a team that rugged 70%+ of 3+ launches. */
export function rugRisk(f: RugFacts, teamLaunchesKnown: number): boolean {
  return f.devSoldEarly === true || (f.teamRugShare !== null && f.teamRugShare >= 0.7 && teamLaunchesKnown >= 3);
}

/**
 * The smart list, scored where it was not learned: of the test window's launches whose run is known,
 * the win rate of those with a smart wallet early against all of them. A list that is only noise
 * scores about 1x; the owner reads the lift with the number of launches it rests on.
 */
export function smartHoldout(launches: readonly { readonly early: readonly string[]; readonly won: boolean | null }[], smart: ReadonlySet<string>): { readonly all: Rate; readonly withSmart: Rate; readonly lift: number | null } {
  const known = launches.filter((l) => l.won !== null);
  const flagged = known.filter((l) => l.early.some((w) => smart.has(w)));
  const all = rate(known.filter((l) => l.won === true).length, known.length);
  const withSmart = rate(flagged.filter((l) => l.won === true).length, flagged.length);
  const lift = all.pct === null || withSmart.pct === null || all.pct === 0 ? null : Math.round((withSmart.pct / all.pct) * 10) / 10;
  return { all, withSmart, lift };
}
