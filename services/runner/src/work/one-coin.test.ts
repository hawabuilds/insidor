/**
 * The runner's one-coin pass over a fake store: a launch tied by link, name and picture becomes a
 * candidate and is watched for an hour; a name hit asks for its picture to be embedded; a post whose
 * coin already trades gets it by the second path; the pick is judged on trades when the feed runs
 * and on readings, saying so, when it does not; a held coin's rug grace survives in the stored pick.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import type { Millis } from '@insidor/contracts';
import { DEFAULT_POLICY } from '@insidor/contracts/policy.ts';
import type { CandidateRow, ExistingCoinRow, PickWrite, PriorCoinRow, RecentLaunch, RecentPost, StoredPick, TradeRollup } from '@insidor/store';

import type { Logger } from '../log.ts';
import { capsOfWrites, contendersOf, existingFastPass, gateWrite, holderOf, leaderOf, linkFastPass, newOneCoinState, oneCoinPass, pickWrite, withCandleCaps, type OneCoinDeps } from './one-coin.ts';
import { ownerRow } from './owner-name-coin.ts';

const quiet: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined, child: () => quiet } as unknown as Logger;
const MIN = 60_000;
const NOW = 10_000 * MIN;

interface World {
  launches: RecentLaunch[];
  posts: RecentPost[];
  /** Posts older than the window, read only by id. */
  older: RecentPost[];
  named: ExistingCoinRow[];
  /** Every coin the lookback could read, filtered by launch here as the store does. */
  prior: PriorCoinRow[];
  trades: Map<string, TradeRollup> | null;
  feedAt: number | null;
  market: Map<string, { capUsd: number; peakCapUsd: number; readAtMs: number; liquidityUsd?: number | null }>;
  candidates: CandidateRow[];
  watched: { address: string; untilMs: number }[];
  picks: Map<string, StoredPick>;
  writes: PickWrite[];
  embedded: string[];
}

function fakeRepo(w: World): OneCoinDeps['repo'] {
  return {
    recentLaunches: async () => w.launches,
    recentPosts: async () => w.posts,
    postsByIds: async (ids) => w.older.filter((p) => ids.includes(p.itemId)),
    similarities: async () => new Map(),
    unembedded: async (keys) => new Set(keys),
    upsertCandidates: async (rows) => {
      for (const r of rows) if (!w.candidates.some((c) => c.itemId === r.itemId && c.address === r.address)) w.candidates.push(r);
      return rows.length;
    },
    watch: async (addresses, _reason, _now, untilMs) => {
      for (const a of addresses) w.watched.push({ address: a, untilMs });
      return true;
    },
    openCandidates: async () => w.candidates,
    candidatesOf: async (ids) => w.candidates.filter((c) => ids.includes(c.itemId)),
    narrativesOf: async () => new Map(),
    tradeFeedAt: async () => w.feedAt,
    watched: async (addresses) => new Set(addresses.filter((a) => w.watched.some((x) => x.address === a))),
    tradeFacts: async () => w.trades,
    marketFacts: async () => new Map([...w.market].map(([a, m]) => [a, { ...m, liquidityUsd: m.liquidityUsd ?? null }] as const)),
    coinsNamed: async (asks) => asks.map(() => w.named),
    coinsLaunchedBetween: async (asks) => asks.map(({ fromMs, toMs }) => w.prior.filter((c) => c.launchedAtMs !== null && c.launchedAtMs >= fromMs && c.launchedAtMs < toMs)),
    picks: async (_kind, ids) => new Map([...w.picks].filter(([id]) => ids.includes(id))),
    writePicks: async (_kind, picks, previous) => {
      w.writes.push(...picks);
      for (const p of picks) w.picks.set(p.subjectId, { subjectId: p.subjectId, address: p.address, outcome: p.outcome, decidedAtMs: p.decidedAtMs, evidence: p.evidence });
      return picks.filter((p) => (previous.get(p.subjectId)?.address ?? null) !== p.address).length;
    },
    appliedFit: async () => null,
  };
}

const world = (o: Partial<World> = {}): World => ({ launches: [], posts: [], older: [], named: [], prior: [], trades: null, feedAt: null, market: new Map(), candidates: [], watched: [], picks: new Map(), writes: [], embedded: [], ...o });
const post: RecentPost = { itemId: 'x:2111', postedAtMs: NOW - 20 * MIN, judgeNames: ['Pancake'], guessNames: ['PANCAT'], hash: 'ffffffffffffffff', text: null };
const launch = (o: Partial<RecentLaunch>): RecentLaunch => ({ address: 'A1', assetKey: 'k:A1', launchedAtMs: NOW - 12 * MIN, name: 'Other', ticker: 'OTH', imageUri: 'https://img/a1', hash: null, linksPosts: [], linksThrough: [], ...o });

const deps = (w: World, now = NOW): OneCoinDeps => ({
  repo: fakeRepo(w),
  embed: async (coins) => (w.embedded.push(...coins.map((c) => c.assetKey)), coins.length),
  policy: DEFAULT_POLICY,
  log: quiet,
  now: () => now as Millis,
});

test('★ a launch tied by link, name or picture is a candidate, watched for an hour after its launch', async () => {
  const w = world({
    posts: [post],
    launches: [
      launch({ address: 'LINK', assetKey: 'k:LINK', linksPosts: ['x:2111'] }),
      launch({ address: 'NAME', assetKey: 'k:NAME', name: 'PANCAKE' }),
      launch({ address: 'PIC', assetKey: 'k:PIC', hash: 'fffffffffffffffe' }),
      launch({ address: 'NONE', assetKey: 'k:NONE' }),
      launch({ address: 'EARLY', assetKey: 'k:EARLY', name: 'Pancake', launchedAtMs: post.postedAtMs - 11 * MIN }),
    ],
  });
  const r = await oneCoinPass(deps(w), newOneCoinState());
  assert.deepEqual(w.candidates.map((c) => c.address).sort(), ['LINK', 'NAME', 'PIC']);
  assert.deepEqual(w.candidates.find((c) => c.address === 'LINK')?.evidence['ties'], ['link']);
  assert.ok(w.watched.every((x) => x.untilMs === NOW - 12 * MIN + DEFAULT_POLICY.oneCoin.watchMs));
  /* Only the coins a name or link tied are embedded; the picture-only one was compared by hash. */
  assert.deepEqual(w.embedded.sort(), ['k:LINK', 'k:NAME']);
  assert.equal(r.candidates, 3);
});

test('★ a pass reads the launches since the pass before it began and the rematch window before that, so none falls between two passes', async () => {
  /* $Jesus, 4 Dec: arrived at 00:33:27 between passes that began at 00:31:57 and 00:37:11, each reading three minutes back. */
  const P = DEFAULT_POLICY.oneCoin;
  const asked: number[] = [];
  const w = world({ posts: [post] });
  const at = (now: number): OneCoinDeps => {
    const d = deps(w, now);
    return { ...d, repo: { ...d.repo, recentLaunches: async (sinceMs: number) => (asked.push(sinceMs), w.launches) } };
  };
  const state = newOneCoinState();
  /* A process's first pass cannot know when the last one ran: it reaches the whole of the gap it may. */
  await oneCoinPass(at(NOW), state);
  assert.equal(asked[0], NOW - P.rematchMs - P.rematchGapMaxMs);
  /* The next pass began 5¼ minutes later: back to the first one's start, and the rematch window more. */
  const second = NOW + 5 * MIN + 14_000;
  await oneCoinPass(at(second), state);
  assert.equal(asked[1], NOW - P.rematchMs);
  /* A launch that arrived 90 seconds after the first pass began is inside it; three minutes back alone left it out. */
  const arrived = NOW + 90_000;
  assert.ok(arrived >= (asked[1] ?? Infinity) && arrived < second - P.rematchMs);
  /* A gap longer than the bar reaches the bar and no further. */
  const third = second + P.rematchGapMaxMs + 20 * MIN;
  await oneCoinPass(at(third), state);
  assert.equal(asked[2], third - P.rematchMs - P.rematchGapMaxMs);
  /* Off: three minutes back, as before policy.v292. */
  const off: OneCoinDeps = { ...at(third + MIN), policy: { ...DEFAULT_POLICY, oneCoin: { ...P, rematchGapMaxMs: 0 } } };
  await oneCoinPass(off, state);
  assert.equal(asked[3], third + MIN - P.rematchMs);
});

test('★ a pass that failed before its candidates were written leaves its launches to the next pass', async () => {
  const P = DEFAULT_POLICY.oneCoin;
  const asked: number[] = [];
  const w = world({ posts: [post], launches: [launch({ address: 'NAME', assetKey: 'k:NAME', name: 'PANCAKE' })] });
  const state = newOneCoinState();
  const d = deps(w);
  const reads = { ...d.repo, recentLaunches: async (sinceMs: number) => (asked.push(sinceMs), w.launches) };
  await oneCoinPass({ ...d, repo: reads }, state);
  const failing = { ...deps(w, NOW + 4 * MIN), repo: { ...reads, upsertCandidates: async () => Promise.reject(new Error('write failed')) } };
  await assert.rejects(oneCoinPass(failing, state));
  await oneCoinPass({ ...deps(w, NOW + 8 * MIN), repo: reads }, state);
  /* The third pass reaches back to the first: the second wrote nothing. */
  assert.equal(asked[2], NOW - P.rematchMs);
});

test('★ a launch linking its own quote of an older post is that post\'s candidate, the post read by id', async () => {
  const old: RecentPost = { itemId: 'x:baby', postedAtMs: NOW - 26 * 60 * MIN, judgeNames: ['BABY'], guessNames: [], hash: null, text: 'such a precious moment' };
  const w = world({
    posts: [post],
    older: [old],
    launches: [launch({ address: 'HI', assetKey: 'k:HI', name: 'Human Intelligence', ticker: 'HI', linksPosts: ['x:quote'], linksThrough: [{ itemId: 'x:baby', via: 'x:quote' }] })],
  });
  await oneCoinPass(deps(w), newOneCoinState());
  assert.deepEqual(w.candidates.map((c) => [c.itemId, c.address]), [['x:baby', 'HI']]);
  assert.deepEqual(w.candidates[0]?.evidence['ties'], ['link']);
  assert.equal(w.candidates[0]?.evidence['linkedThrough'], 'x:quote');
});

test('★ a coin linking a post the judge answered for after the coin\'s rematch window is still that post\'s candidate', async () => {
  /* $8FDW22, 29 Oct: launched with its post, matched against nothing while the judge had not answered, then never looked at again. */
  const w = world({ posts: [post] });
  const linked = launch({ address: 'LATE', assetKey: 'k:LATE', launchedAtMs: post.postedAtMs + MIN, linksPosts: ['x:2111'] });
  const elsewhere = launch({ address: 'OTHER', assetKey: 'k:OTHER', launchedAtMs: post.postedAtMs + MIN, name: 'Pancake' });
  const asked: string[][] = [];
  const d = deps(w);
  const repo = { ...d.repo, launchesLinking: async (ids: readonly string[]) => (asked.push([...ids]), [linked, elsewhere]) };
  await oneCoinPass({ ...d, repo }, newOneCoinState());
  assert.deepEqual(asked, [['x:2111']]);
  /* Only the link ties by this route; a name is the launch path's, in its own window. */
  assert.deepEqual(w.candidates.map((c) => [c.itemId, c.address, c.evidence['ties']]), [['x:2111', 'LATE', ['link']]]);
  assert.deepEqual(w.watched.find((x) => x.address === 'LATE')?.untilMs, NOW + DEFAULT_POLICY.oneCoin.watchMs);
  /* Asked again only when the post is new, or every five minutes for the window. */
  const state = newOneCoinState();
  await oneCoinPass({ ...d, repo }, state);
  await oneCoinPass({ ...d, repo }, state);
  assert.equal(asked.length, 2);
  await oneCoinPass({ ...deps(w, NOW + 5 * MIN), repo }, state);
  assert.equal(asked.length, 3);
});

test('★ a coin linking a post that is already its candidate keeps its ties and its watch', async () => {
  const had: CandidateRow = { itemId: 'x:2111', address: 'LATE', path: 'launch', evidence: { ties: ['link', 'picture'], similarity: 0.91 }, launchedAtMs: post.postedAtMs + MIN, foundAtMs: NOW - 30 * MIN };
  const w = world({ posts: [post], candidates: [had] });
  const d = deps(w);
  const linked = launch({ address: 'LATE', assetKey: 'k:LATE', launchedAtMs: post.postedAtMs + MIN, linksPosts: ['x:2111'] });
  let upserts = 0;
  const repo = { ...d.repo, launchesLinking: async () => [linked], upsertCandidates: async (rows: readonly CandidateRow[]) => ((upserts += rows.filter((r) => r.address === 'LATE').length), rows.length) };
  await oneCoinPass({ ...d, repo }, newOneCoinState());
  assert.equal(upserts, 0);
  assert.equal(w.watched.some((x) => x.address === 'LATE'), false);
});

test('★ our candles stand in for a stale reading: a launchpad coin is judged on its close (policy.v209, 4iuBjA)', () => {
  const market = new Map([['RUNpump', { capUsd: 3_248_814, peakCapUsd: 3_248_814, readAtMs: NOW - 5 * MIN, liquidityUsd: 0.01 }], ['OLDpump', { capUsd: 20_000, peakCapUsd: 30_000, readAtMs: NOW - MIN, liquidityUsd: 9_000 }]]);
  const caps = new Map([
    ['RUNpump', { capUsd: 3_471_346, peakCapUsd: 12_645_439, atMs: NOW - 2 * MIN }],
    /* A close older than the bar is no price now: the reading stays. */
    ['OLDpump', { capUsd: 90_000, peakCapUsd: 90_000, atMs: NOW - 31 * MIN - DEFAULT_POLICY.oneCoin.candles.freshMs }],
    ['NEWpump', { capUsd: 18_000, peakCapUsd: 18_000, atMs: NOW - MIN }],
  ]);
  const out = withCandleCaps(market, caps, NOW, DEFAULT_POLICY.oneCoin.candles.freshMs);
  assert.deepEqual(out.get('RUNpump'), { capUsd: 3_471_346, peakCapUsd: 12_645_439, readAtMs: NOW - MIN, liquidityUsd: null });
  assert.equal(out.get('OLDpump')?.capUsd, 20_000);
  assert.equal(out.get('NEWpump')?.capUsd, 18_000);
});

test('★ our candles are read once a minute, for launchpad coins only, and a failed read leaves the readings', async () => {
  const c = (address: string): CandidateRow => ({ itemId: 'x:1', address, path: 'launch', evidence: { ties: ['link'] }, launchedAtMs: NOW - 30 * MIN, foundAtMs: NOW - 30 * MIN });
  const w = world({ candidates: [c('RUNpump'), c('OFFCURVE')], market: new Map([['RUNpump', { capUsd: 9_000, peakCapUsd: 9_000, readAtMs: NOW - MIN, liquidityUsd: 0.01 }]]) });
  const asked: string[][] = [];
  const state = newOneCoinState();
  const at = (now: number): OneCoinDeps => ({ ...deps(w, now), candleCaps: async (addresses) => (asked.push([...addresses]), new Map([['RUNpump', { capUsd: 80_000, peakCapUsd: 80_000, atMs: now - MIN }]])) });
  await oneCoinPass(at(NOW), state);
  await oneCoinPass(at(NOW + 15_000), state);
  assert.deepEqual(asked, [['RUNpump']]);
  /* Judged on readings, the frozen $9k quote could not be picked; on its candle the coin clears. */
  assert.equal(w.picks.get('x:1')?.address, 'RUNpump');
  await oneCoinPass(at(NOW + DEFAULT_POLICY.oneCoin.candles.readEveryMs), state);
  assert.equal(asked.length, 2);
  const failing: OneCoinDeps = { ...deps(world(), NOW), candleCaps: async () => { throw new Error('down'); } };
  await oneCoinPass(failing, newOneCoinState());
});

test('★ without trade data the pick is judged on readings, and the evidence says so', async () => {
  const w = world({
    posts: [post],
    launches: [launch({ address: 'NAME', assetKey: 'k:NAME', name: 'Pancake' }), launch({ address: 'B', assetKey: 'k:B', ticker: 'PANCAT' })],
    market: new Map([['NAME', { capUsd: 60_000, peakCapUsd: 60_000, readAtMs: NOW }], ['B', { capUsd: 4_000, peakCapUsd: 4_000, readAtMs: NOW }]]),
  });
  const r = await oneCoinPass(deps(w), newOneCoinState());
  const pick = w.picks.get('x:2111');
  assert.equal(pick?.outcome, 'picked');
  assert.equal(pick?.address, 'NAME');
  assert.equal(pick?.evidence['basis'], 'market_readings');
  assert.equal(pick?.evidence['note'], 'no trade data: judged on market readings');
  assert.equal(r.basis, 'market_readings');
});

test('★ with the trade feed running, net buying decides — a coin nobody buys is not picked for its cap', async () => {
  const t = (netBuy: number, uniqueBuyers: number, capUsd: number): TradeRollup => ({ uniqueBuyers, netBuy, capUsd, cap: 100, peakCap: 100, creatorSold: false });
  const w = world({
    posts: [post],
    launches: [launch({ address: 'NAME', assetKey: 'k:NAME', name: 'Pancake' }), launch({ address: 'B', assetKey: 'k:B', ticker: 'PANCAT' })],
    trades: new Map([['NAME', t(2, 4, 90_000)], ['B', t(40, 60, 30_000)]]),
    feedAt: NOW - 5_000,
    market: new Map([['NAME', { capUsd: 90_000, peakCapUsd: 90_000, readAtMs: NOW }]]),
  });
  await oneCoinPass(deps(w), newOneCoinState());
  assert.equal(w.picks.get('x:2111')?.address, 'B');
  assert.equal(w.picks.get('x:2111')?.evidence['basis'], 'trades');
});

test('★ lookback: an older coin the post names, read hours ago under the bar, is a candidate judged from now', async () => {
  const H = 60 * MIN;
  const kim: RecentPost = { itemId: 'x:kim', postedAtMs: NOW - 10 * MIN, judgeNames: ['KIMJONG', 'KIMJONGUN'], guessNames: [], hash: null, text: 'Unconfirmed reports claim Kim Jong Un may have secretly died' };
  const w = world({
    posts: [kim],
    prior: [
      { address: 'ESAB', name: 'Rip Kim Jong-Un', ticker: 'Kim', launchedAtMs: kim.postedAtMs - 17 * H, capUsd: 14_100, liquidityUsd: 8_726, readAtMs: kim.postedAtMs - 16 * H },
      { address: 'BARE', name: null, ticker: 'Kim', launchedAtMs: kim.postedAtMs - 5 * H, capUsd: 381_537, liquidityUsd: 0.01, readAtMs: NOW },
      { address: 'OLD', name: 'Rip Kim Jong-Un', ticker: 'Kim', launchedAtMs: kim.postedAtMs - 50 * H, capUsd: 30_000, liquidityUsd: 9_000, readAtMs: NOW },
    ],
  });
  await oneCoinPass(deps(w), newOneCoinState());
  assert.deepEqual(w.candidates.map((c) => [c.itemId, c.address, c.path]), [['x:kim', 'ESAB', 'existing']]);
  assert.deepEqual(w.candidates[0]?.evidence['ties'], ['name_text', 'existing']);
  assert.ok(w.watched.some((x) => x.address === 'ESAB' && x.untilMs === NOW + DEFAULT_POLICY.oneCoin.watchMs));
});

test('★ a later coin that only shares the name does not take the post from the older coin it was about', async () => {
  const H = 60 * MIN;
  /* 19 Oct: the post at 17:53, "Rip Kim Jong-Un" 17 h old, "Kim" launched 3 h after the post on a namer ticker. */
  const kim: RecentPost = { itemId: 'x:kim', postedAtMs: NOW - 3 * H - 10 * MIN, judgeNames: ['KIMJONG', 'KIMJONGUN'], guessNames: ['Rip Kim Jong-Un', 'KIM'], hash: null, text: 'Unconfirmed reports claim Kim Jong Un may have secretly died' };
  const w = world({
    posts: [kim],
    prior: [{ address: 'ESAB', name: 'Rip Kim Jong-Un', ticker: 'Kim', launchedAtMs: kim.postedAtMs - 17 * H, capUsd: 14_100, liquidityUsd: 8_726, readAtMs: kim.postedAtMs - 16 * H }],
    launches: [launch({ address: 'LATE', assetKey: 'k:LATE', name: null, ticker: 'Kim', launchedAtMs: NOW - 8 * MIN })],
    market: new Map([['LATE', { capUsd: 381_537, peakCapUsd: 381_537, readAtMs: NOW, liquidityUsd: 0.01 }]]),
  });
  await oneCoinPass(deps(w), newOneCoinState());
  assert.deepEqual(w.candidates.map((c) => [c.address, c.path]).sort(), [['ESAB', 'existing'], ['LATE', 'launch']]);
  assert.equal(w.picks.get('x:kim')?.outcome, 'waiting', 'the older coin is not read yet: no pick, never the later one');
  /* Once read, the older coin is the post's. */
  w.market.set('ESAB', { capUsd: 578_000, peakCapUsd: 578_000, readAtMs: NOW, liquidityUsd: 72_000 });
  await oneCoinPass(deps(w, NOW + MIN), newOneCoinState());
  assert.equal(w.picks.get('x:kim')?.address, 'ESAB');
});

test('★ new posts\' lookback coins are read for a batch of posts at once, each post given its own answer; a failed batch is read one post at a time', async () => {
  const P = DEFAULT_POLICY.oneCoin;
  const posts: RecentPost[] = Array.from({ length: 12 }, (_, i) => ({ ...post, itemId: `x:${i}`, judgeNames: [i === 11 ? 'Waffle' : 'Pancake'], guessNames: [] }));
  const big = (address: string, name: string): ExistingCoinRow => ({ address, name, ticker: name.toUpperCase(), launchedAtMs: NOW - 3 * 24 * 60 * MIN, capUsd: 400_000, readAtMs: NOW - MIN, liquidityUsd: 25_000 });
  const w = world({ posts, market: new Map([['PAN', { capUsd: 400_000, peakCapUsd: 410_000, readAtMs: NOW - MIN }], ['WAF', { capUsd: 400_000, peakCapUsd: 410_000, readAtMs: NOW - MIN }]]) });
  const asks: { names: number; windows: { fromMs: number; toMs: number }[] }[] = [];
  let failNext = true;
  const d = deps(w);
  const repo: OneCoinDeps['repo'] = {
    ...d.repo,
    coinsNamed: async (named) => {
      asks.push({ names: named.length, windows: [] });
      return named.map((names) => (names.includes('Waffle') ? [big('WAF', 'Waffle')] : [big('PAN', 'Pancake')]));
    },
    coinsLaunchedBetween: async (between) => {
      asks.push({ names: between.length, windows: between.map(({ fromMs, toMs }) => ({ fromMs, toMs })) });
      /* The first batch fails whole, as a statement past its limit would. */
      if (failNext && between.length > 1) {
        failNext = false;
        throw new Error('canceling statement due to statement timeout');
      }
      return between.map(() => []);
    },
  };
  await oneCoinPass({ ...d, repo }, newOneCoinState());
  /* Twelve posts: the all-time names one post a statement; the lookback and stated reads a batch of ten and a batch of two each. */
  assert.deepEqual(asks.filter((a) => a.windows.length === 0).map((a) => a.names), Array(12).fill(1));
  assert.deepEqual(asks.filter((a) => a.windows.length > 0).map((a) => a.names), [10, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 10, 2, 2]);
  const lookback = asks.find((a) => a.windows.length > 0)!.windows[0]!;
  assert.deepEqual(lookback, { fromMs: post.postedAtMs - P.existing.lookbackMs, toMs: post.postedAtMs - P.launchLeadMs }, 'each post asks its own window');
  /* Each post got its own answer: the Waffle post its Waffle coin, the others the Pancake coin. */
  assert.deepEqual(w.candidates.filter((c) => c.path === 'existing').map((c) => [c.itemId, c.address]).sort(), [...posts.map((p) => [p.itemId, p.itemId === 'x:11' ? 'WAF' : 'PAN'])].sort());
});

test('second path: a post whose coin launched long before it gets the biggest coin of its name, judged from now', async () => {
  const w = world({
    posts: [post],
    named: [
      { address: 'OLDBIG', name: 'Pancake', ticker: 'PANCAKE', launchedAtMs: NOW - 3 * 24 * 60 * MIN, capUsd: 400_000, readAtMs: NOW - MIN, liquidityUsd: 25_000 },
      { address: 'OLDSMALL', name: 'Pancake', ticker: 'PNK', launchedAtMs: NOW - 2 * 24 * 60 * MIN, capUsd: 20_000, readAtMs: NOW - MIN, liquidityUsd: 5_000 },
    ],
    market: new Map([['OLDBIG', { capUsd: 400_000, peakCapUsd: 410_000, readAtMs: NOW - MIN }]]),
  });
  const state = newOneCoinState();
  await oneCoinPass(deps(w), state);
  assert.deepEqual(w.candidates.map((c) => [c.address, c.path]), [['OLDBIG', 'existing']]);
  assert.equal(w.picks.get('x:2111')?.outcome, 'picked', 'judged from the moment it became the candidate');
  /* Each post is given the second path once per process. */
  await oneCoinPass(deps(w), state);
  assert.equal(w.candidates.length, 1);
});

test('★ $trump (9 Nov): an older coin on a frozen price is not picked, and a held one is dropped by the sweep', async () => {
  const frozenWorld = () => world({
    posts: [post],
    named: [{ address: 'OADY', name: 'Pancake', ticker: 'PANCAKE', launchedAtMs: NOW - 2 * 24 * 60 * MIN, capUsd: 64_129, readAtMs: NOW - MIN, liquidityUsd: null }],
    market: new Map([['OADY', { capUsd: 64_129, peakCapUsd: 65_439, readAtMs: NOW - MIN, liquidityUsd: null }]]),
  });
  /* Without the lookup (a repo before it): picked on its frozen $64k, as on 9 Nov. */
  const before = frozenWorld();
  await oneCoinPass(deps(before), newOneCoinState());
  assert.equal(before.picks.get('x:2111')?.address, 'OADY');
  /* With it: still the post's candidate, never its pick. */
  const asked: string[][] = [];
  const after = frozenWorld();
  const d = deps(after);
  await oneCoinPass({ ...d, repo: { ...d.repo, frozenPrices: async (a: readonly string[]) => (asked.push([...a]), new Set(['OADY'])) } }, newOneCoinState());
  assert.deepEqual(after.candidates.map((c) => c.address), ['OADY']);
  assert.notEqual(after.picks.get('x:2111')?.address, 'OADY');
  assert.deepEqual(asked, [['OADY']], 'asked only for the older coin');

  /* Held past its hour (the open pass no longer judges it): the sweep drops it. */
  const ID = 'x:trump';
  const cand: CandidateRow = { itemId: ID, address: 'OADY', path: 'existing', evidence: { ties: ['name_judge', 'existing'] }, launchedAtMs: NOW - 2 * 24 * 60 * MIN, foundAtMs: NOW - 5 * 60 * MIN };
  const held: StoredPick = { subjectId: ID, address: 'OADY', outcome: 'picked', decidedAtMs: NOW - 4 * 60 * MIN, evidence: { standings: [{ address: 'OADY', ties: ['name_judge', 'existing'] }] } };
  const w = world({ candidates: [cand], picks: new Map([[ID, held]]), trades: new Map(), market: new Map([['OADY', { capUsd: 64_129, peakCapUsd: 65_439, readAtMs: NOW - MIN, liquidityUsd: null }]]) });
  const s = deps(w);
  const sweep = { ...s.repo, openCandidates: async () => [], heldPostPicks: async () => [held] };
  await oneCoinPass({ ...s, repo: { ...sweep, frozenPrices: async () => new Set(['OADY']) } }, newOneCoinState());
  assert.equal(w.picks.get(ID)?.outcome, 'waiting');
  /* A held coin made for the post is never looked up: the flag is for older coins only. */
  const launchHeld: StoredPick = { ...held, subjectId: 'x:made', evidence: { standings: [{ address: 'OADY', ties: ['link'] }] } };
  const lookups: string[][] = [];
  const w2 = world({ candidates: [{ ...cand, itemId: 'x:made', path: 'launch', evidence: { ties: ['link'] } }], picks: new Map([['x:made', launchHeld]]), trades: new Map() });
  const s2 = deps(w2);
  await oneCoinPass({ ...s2, repo: { ...s2.repo, openCandidates: async () => [], heldPostPicks: async () => [launchHeld], frozenPrices: async (a: readonly string[]) => (lookups.push([...a]), new Set(a)) } }, newOneCoinState());
  assert.deepEqual(lookups, []);
  assert.equal(w2.picks.get('x:made')?.address, 'OADY');

  /* Its narrative, judged only while a post is in its hour, is let go by the narrative sweep. */
  const N = 'n-x:trump';
  const nPick: StoredPick = { subjectId: N, address: 'OADY', outcome: 'picked', decidedAtMs: NOW - 4 * 60 * MIN, evidence: {} };
  const narrativeWrites: PickWrite[] = [];
  const w3 = world({ candidates: [cand], trades: new Map(), market: new Map([['OADY', { capUsd: 64_129, peakCapUsd: 65_439, readAtMs: NOW - MIN, liquidityUsd: null }]]) });
  const s3 = deps(w3);
  await oneCoinPass({ ...s3, repo: {
    ...s3.repo,
    openCandidates: async () => [],
    heldFrozenNarrativePicks: async () => [{ pick: nPick, members: [ID] }],
    frozenPrices: async () => new Set(['OADY']),
    writePicks: async (kind, picks, previous, mode, at) => (kind === 'narrative' && narrativeWrites.push(...picks), s3.repo.writePicks(kind, picks, previous, mode, at)),
  } }, newOneCoinState());
  assert.deepEqual(narrativeWrites.map((p) => [p.subjectId, p.outcome, p.address]), [[N, 'waiting', null]]);
});

test('★ the launchpad sweep: a held pick on a coin that did not launch on the launchpad is let go, post and narrative', async () => {
  /* JENSEN (9 Nov): a pool opened for a coin made elsewhere, held on a post past its hour. The candidate
     read no longer returns it (store `#onLaunchpad`), so the held pick is judged on what is left. */
  const ID = 'x:jensen';
  const N = 'n-x:jensen';
  const held: StoredPick = { subjectId: ID, address: 'POOLONLY', outcome: 'picked', decidedAtMs: NOW - 4 * 60 * MIN, evidence: {} };
  const nHeld: StoredPick = { ...held, subjectId: N };
  const w = world({ candidates: [], trades: new Map(), picks: new Map([[ID, held]]) });
  const s = deps(w);
  const asked: string[] = [];
  await oneCoinPass({ ...s, repo: {
    ...s.repo,
    openCandidates: async () => [],
    heldOffLaunchpadPicks: async (kind) => (asked.push(kind), kind === 'post' ? [{ pick: held, members: [ID] }] : [{ pick: nHeld, members: [ID] }]),
  } }, newOneCoinState());
  assert.deepEqual(asked, ['post', 'narrative']);
  assert.equal(w.picks.get(ID)?.outcome, 'none');
  assert.equal(w.picks.get(ID)?.address, null);

  /* A launchpad coin made for the post is still a candidate: it is judged on its own, not kept off. */
  const rival: CandidateRow = { itemId: ID, address: 'PADCOIN', path: 'launch', evidence: { ties: ['link'] }, launchedAtMs: NOW - 5 * 60 * MIN, foundAtMs: NOW - 5 * 60 * MIN };
  const w2 = world({ candidates: [rival], trades: new Map(), picks: new Map([[ID, held]]), market: new Map([['PADCOIN', { capUsd: 80_000, peakCapUsd: 80_000, readAtMs: NOW - MIN, liquidityUsd: null }]]) });
  const s2 = deps(w2);
  await oneCoinPass({ ...s2, repo: { ...s2.repo, openCandidates: async () => [], heldOffLaunchpadPicks: async (kind) => (kind === 'post' ? [{ pick: held, members: [ID] }] : []) } }, newOneCoinState());
  assert.notEqual(w2.picks.get(ID)?.address, 'POOLONLY');
});

test('★ the bundle screen: a pick moving to a bundled coin waits, the bundle leaves the candidates, and the next pass picks the clean coin', async () => {
  /* GTA6 (9 Nov): 19 of its top 20 holders at exactly 301,080 tokens, at $5.9M four minutes after launch. */
  const ID = 'x:gta';
  const row = (address: string): CandidateRow => ({ itemId: ID, address, path: 'launch', evidence: { ties: ['link'] }, launchedAtMs: NOW - 30 * MIN, foundAtMs: NOW - 10 * MIN });
  const w = world({
    candidates: [row('BUNDLE'), row('CLEAN')],
    trades: null,
    market: new Map([['BUNDLE', { capUsd: 5_900_000, peakCapUsd: 5_900_000, readAtMs: NOW - MIN, liquidityUsd: 190_000 }], ['CLEAN', { capUsd: 90_000, peakCapUsd: 90_000, readAtMs: NOW - MIN, liquidityUsd: 30_000 }]]),
  });
  const read: string[] = [];
  /* CLEAN: a full list of twenty different amounts (five accounts at $90K would be thinly held, Policy.oneCoin.unbought). */
  const holders = async (mint: string) => (read.push(mint), mint === 'BUNDLE' ? ['16019181', ...Array.from({ length: 19 }, () => '301080')] : FULL);
  const state = newOneCoinState();
  await oneCoinPass({ ...deps(w), holders }, state);
  assert.equal(w.picks.get(ID)?.outcome, 'waiting');
  assert.equal(w.picks.get(ID)?.evidence['reason'], 'bundled_holders');
  assert.equal(w.picks.get(ID)?.evidence['heldBack'], 'BUNDLE');
  await oneCoinPass({ ...deps(w), holders }, state);
  assert.equal(w.picks.get(ID)?.address, 'CLEAN');
  assert.deepEqual(read, ['BUNDLE', 'CLEAN'], 'each coin read once; a bundle is never read again');

  /* Holders that cannot be read: a new pick waits; it is never taken as clean. */
  const w2 = world({ candidates: [row('CLEAN')], trades: null, market: new Map([['CLEAN', { capUsd: 90_000, peakCapUsd: 90_000, readAtMs: NOW - MIN, liquidityUsd: 30_000 }]]) });
  await oneCoinPass({ ...deps(w2), holders: async () => { throw new Error('429'); } }, newOneCoinState());
  assert.equal(w2.picks.get(ID)?.evidence['reason'], 'holders_unread');

  /* No holder reader (no chain endpoint): nothing is held back, as before. */
  const w3 = world({ candidates: [row('CLEAN')], trades: null, market: new Map([['CLEAN', { capUsd: 90_000, peakCapUsd: 90_000, readAtMs: NOW - MIN, liquidityUsd: 30_000 }]]) });
  await oneCoinPass(deps(w3), newOneCoinState());
  assert.equal(w3.picks.get(ID)?.address, 'CLEAN');
});

test('★ the bundle sweep: a pick held on a coin found bundled is judged again without it', async () => {
  const ID = 'x:held';
  const held: StoredPick = { subjectId: ID, address: 'BUNDLE', outcome: 'picked', decidedAtMs: NOW - 4 * 60 * MIN, evidence: {} };
  const cand: CandidateRow = { itemId: ID, address: 'BUNDLE', path: 'launch', evidence: { ties: ['link'] }, launchedAtMs: NOW - 5 * 60 * MIN, foundAtMs: NOW - 5 * 60 * MIN };
  const w = world({ candidates: [cand], trades: null, picks: new Map([[ID, held]]) });
  const d = deps(w);
  const asked: string[][] = [];
  await oneCoinPass({
    ...d,
    holders: async () => ['16019181', ...Array.from({ length: 19 }, () => '301080')],
    repo: {
      ...d.repo,
      openCandidates: async () => [],
      heldPickCoins: async () => ['BUNDLE'],
      heldPicksOn: async (kind, addresses) => (asked.push([kind, ...addresses]), kind === 'post' ? [{ pick: held, members: [ID] }] : []),
    },
  }, newOneCoinState());
  assert.deepEqual(asked, [['post', 'BUNDLE'], ['narrative', 'BUNDLE']]);
  assert.equal(w.picks.get(ID)?.outcome, 'none');
});

/* A coin people bought: the chain's whole list of twenty, every amount different. */
const FULL = Array.from({ length: 20 }, (_, i) => String(1_000_000 + i * 7_919));
/* $mog 4rtPE… as the chain listed it on 22 Nov: a wallet holding half its 2B tokens, the curve, and two accounts with a hundredth of a percent each. */
const MOG_ACCOUNTS = ['1008585380', '991158589', '155178', '100851'];
/* …and its curve: opened at 27 times the usual price, and 81 cents of real money had moved it three thousandths of a percent. */
const MOG_CURVE = { openedAt: 26.759, risen: 1.00003 };
const U = DEFAULT_POLICY.oneCoin.unbought;

test('★ $mog (22 Nov): a pick on a coin whose curve opened at $53K with 81 cents in it waits; held off, the coin people bought takes the post, and keeps it when $mog comes up to be read again', async () => {
  const ID = 'x:shib';
  const row = (address: string): CandidateRow => ({ itemId: ID, address, path: 'launch', evidence: { ties: ['name_guess'] }, launchedAtMs: NOW - 90 * MIN, foundAtMs: NOW - 89 * MIN });
  /* As the waiting sweep met it: no trade data, $53,175.28 on a reading, nothing else of the post over the bars. */
  const w = world({ candidates: [row('MOG')], trades: null, market: new Map([['MOG', { capUsd: 53_175.28, peakCapUsd: 53_175.28, readAtMs: NOW - MIN, liquidityUsd: null }]]) });
  const read: string[] = [];
  const asked: string[] = [];
  const said: string[] = [];
  const log = { ...quiet, info: (message: string) => { said.push(message); } } as unknown as Logger;
  const chain = {
    log,
    holders: async (mint: string) => (read.push(mint), mint === 'MOG' ? MOG_ACCOUNTS : FULL),
    curve: async (mint: string) => (asked.push(mint), MOG_CURVE),
  };
  const state = newOneCoinState();
  await oneCoinPass({ ...deps(w), ...chain }, state);
  assert.equal(w.picks.get(ID)?.outcome, 'waiting');
  assert.equal(w.picks.get(ID)?.evidence['reason'], 'price_not_risen');
  assert.equal(w.picks.get(ID)?.evidence['heldBack'], 'MOG');
  assert.deepEqual(asked, ['MOG'], 'three accounts hold all of it: its curve is asked');
  assert.equal(said.filter((m) => m.includes('thinly held')).length, 1, 'four accounts at $53K: said, and not what holds it back while `thinOn` is off');
  assert.equal(state.scams.has('MOG'), false, 'not bought yet is not a scam for good');

  /* A coin of the post that people did buy, under $mog's made-up cap: judged without it, it is picked. */
  w.candidates.push(row('REAL'));
  w.market.set('REAL', { capUsd: 30_000, peakCapUsd: 30_000, readAtMs: NOW - MIN, liquidityUsd: null });
  await oneCoinPass({ ...deps(w, NOW + MIN), ...chain }, state);
  assert.equal(w.picks.get(ID)?.address, 'REAL');
  assert.deepEqual(read, ['MOG', 'REAL'], '$mog is not read again inside its wait');
  assert.deepEqual(asked, ['MOG'], 'and a coin with a full list of holders is never asked for its curve');

  /* The wait over, $mog is a candidate again and leads on its cap; read again and still unbought, it does not take the pick, and waits twice as long. */
  const decided = w.picks.get(ID)?.decidedAtMs;
  const later = NOW + MIN + U.recheckMs;
  await oneCoinPass({ ...deps(w, later), ...chain }, state);
  assert.equal(w.picks.get(ID)?.address, 'REAL');
  assert.equal(w.picks.get(ID)?.decidedAtMs, decided, 'the held coin\'s pick is untouched: the card never loses its coin');
  assert.deepEqual(read, ['MOG', 'REAL', 'MOG']);
  assert.deepEqual(state.unbought.get('MOG'), { reason: 'price_not_risen', untilMs: later + 2 * U.recheckMs, times: 2 });

  /* People pay in: its curve is a quarter up on real money and twenty accounts hold it, and it is a coin like any other again. */
  const bought = { ...chain, holders: async (mint: string) => (read.push(mint), FULL), curve: async () => ({ openedAt: 26.759, risen: 1.3 }) };
  await oneCoinPass({ ...deps(w, later + 2 * U.recheckMs), ...bought }, state);
  assert.equal(state.unbought.has('MOG'), false);
  assert.equal(w.picks.get(ID)?.address, 'MOG', 'at one and a half times the held coin\'s climb, as any hand-over');
});

test('the thinly-held half, switched on (Policy.oneCoin.unbought.thinOn): four accounts at $53K is answer enough, and the curve is not asked', async () => {
  const ID = 'x:thin';
  const row = (address: string): CandidateRow => ({ itemId: ID, address, path: 'launch', evidence: { ties: ['name_guess'] }, launchedAtMs: NOW - 90 * MIN, foundAtMs: NOW - 89 * MIN });
  const on = { ...DEFAULT_POLICY, oneCoin: { ...DEFAULT_POLICY.oneCoin, unbought: { ...U, thinOn: true } } };
  const market = () => new Map([['MOG', { capUsd: 53_175.28, peakCapUsd: 53_175.28, readAtMs: NOW - MIN, liquidityUsd: null }]]);
  const w = world({ candidates: [row('MOG')], trades: null, market: market() });
  const asked: string[] = [];
  await oneCoinPass({ ...deps(w), policy: on, holders: async () => MOG_ACCOUNTS, curve: async (mint) => (asked.push(mint), MOG_CURVE) }, newOneCoinState());
  assert.equal(w.picks.get(ID)?.outcome, 'waiting');
  assert.equal(w.picks.get(ID)?.evidence['reason'], 'few_holders');
  assert.deepEqual(asked, []);

  /* Seven accounts at $15K, a coin minutes old on the usual curve: $2.1K for each, no claim either way, and it is picked. */
  const young = ['600000000', '90000000', '80000000', '70000000', '60000000', '50000000', '50000000'];
  const w2 = world({ candidates: [row('YOUNG')], trades: null, market: new Map([['YOUNG', { capUsd: 15_000, peakCapUsd: 15_000, readAtMs: NOW - MIN, liquidityUsd: null }]]) });
  await oneCoinPass({ ...deps(w2), policy: on, holders: async () => young, curve: async () => ({ openedAt: 1, risen: 4 }) }, newOneCoinState());
  assert.equal(w2.picks.get(ID)?.address, 'YOUNG');
});

test('★ a price that never rose: a coin whose supply is in three hands is asked for its curve; made to open high and flat, it waits; the usual curve is asked once and never again', async () => {
  const ID = 'x:flat';
  const row = (address: string): CandidateRow => ({ itemId: ID, address, path: 'launch', evidence: { ties: ['link'] }, launchedAtMs: NOW - 30 * MIN, foundAtMs: NOW - 10 * MIN });
  /* Dust sent to eighteen wallets fills the list, so the count says nothing; the curve still holds almost all of it. */
  const dusted = ['1008585380', '991158589', ...Array.from({ length: 18 }, (_, i) => String(900 + i))];
  const asked: string[] = [];
  const state = newOneCoinState();
  const w = world({ candidates: [row('FLAT')], trades: null, market: new Map([['FLAT', { capUsd: 53_175.28, peakCapUsd: 53_175.28, readAtMs: NOW - MIN, liquidityUsd: null }]]) });
  await oneCoinPass({ ...deps(w), holders: async () => dusted, curve: async (mint) => (asked.push(mint), MOG_CURVE) }, state);
  assert.equal(w.picks.get(ID)?.outcome, 'waiting');
  assert.equal(w.picks.get(ID)?.evidence['reason'], 'price_not_risen');
  assert.deepEqual(asked, ['FLAT']);

  /* The same accounts on the usual curve (a coin everyone sold back): no claim, picked on the rule's own terms, and its curve is never asked again. */
  const w2 = world({ candidates: [row('USUAL')], trades: null, market: new Map([['USUAL', { capUsd: 53_175.28, peakCapUsd: 53_175.28, readAtMs: NOW - MIN, liquidityUsd: null }]]) });
  const asked2: string[] = [];
  const state2 = newOneCoinState();
  const usual = { holders: async () => dusted, curve: async (mint: string) => (asked2.push(mint), { openedAt: 1, risen: 1 }) };
  await oneCoinPass({ ...deps(w2), ...usual }, state2);
  assert.equal(w2.picks.get(ID)?.address, 'USUAL');
  state2.bundles.clear(); /* its clean read a day old */
  await oneCoinPass({ ...deps(w2), ...usual }, state2);
  assert.deepEqual(asked2, ['USUAL'], 'a curve that opened at the usual price always did');

  /* A coin people hold is never asked for its curve at all: no further chain call for a real coin. */
  const w3 = world({ candidates: [row('HELD')], trades: null, market: new Map([['HELD', { capUsd: 53_175.28, peakCapUsd: 53_175.28, readAtMs: NOW - MIN, liquidityUsd: null }]]) });
  await oneCoinPass({ ...deps(w3), holders: async () => FULL, curve: async () => { throw new Error('never asked'); } }, newOneCoinState());
  assert.equal(w3.picks.get(ID)?.address, 'HELD');

  /* A curve that cannot be read is no answer: the pick waits as for unread holders, and is tried again. */
  const w4 = world({ candidates: [row('FLAT')], trades: null, market: new Map([['FLAT', { capUsd: 53_175.28, peakCapUsd: 53_175.28, readAtMs: NOW - MIN, liquidityUsd: null }]]) });
  const state4 = newOneCoinState();
  await oneCoinPass({ ...deps(w4), holders: async () => dusted, curve: async () => { throw new Error('429'); } }, state4);
  assert.equal(w4.picks.get(ID)?.evidence['reason'], 'holders_unread');
  assert.equal(state4.unbought.size, 0);
  await oneCoinPass({ ...deps(w4), holders: async () => dusted, curve: async () => MOG_CURVE }, state4);
  assert.equal(w4.picks.get(ID)?.evidence['reason'], 'price_not_risen');

  /* Switched off, or with no curve reader: as before policy.v257. */
  const off = { ...DEFAULT_POLICY, oneCoin: { ...DEFAULT_POLICY.oneCoin, unbought: { ...U, on: false } } };
  const w5 = world({ candidates: [row('FLAT')], trades: null, market: new Map([['FLAT', { capUsd: 53_175.28, peakCapUsd: 53_175.28, readAtMs: NOW - MIN, liquidityUsd: null }]]) });
  await oneCoinPass({ ...deps(w5), policy: off, holders: async () => MOG_ACCOUNTS, curve: async () => MOG_CURVE }, newOneCoinState());
  assert.equal(w5.picks.get(ID)?.address, 'FLAT');
  const w6 = world({ candidates: [row('FLAT')], trades: null, market: new Map([['FLAT', { capUsd: 53_175.28, peakCapUsd: 53_175.28, readAtMs: NOW - MIN, liquidityUsd: null }]]) });
  await oneCoinPass({ ...deps(w6), holders: async () => dusted }, newOneCoinState());
  assert.equal(w6.picks.get(ID)?.address, 'FLAT');
});

test('★ the sweep lets go of a pick made before the screen: $mog held by its post is read without a cap, and its curve alone says it never rose', async () => {
  const ID = 'x:shib-held';
  const held: StoredPick = { subjectId: ID, address: 'MOG', outcome: 'picked', decidedAtMs: NOW - 30 * MIN, evidence: {} };
  const cand: CandidateRow = { itemId: ID, address: 'MOG', path: 'launch', evidence: { ties: ['name_guess'] }, launchedAtMs: NOW - 2 * 60 * MIN, foundAtMs: NOW - 2 * 60 * MIN };
  const w = world({ candidates: [cand], trades: null, picks: new Map([[ID, held]]) });
  const d = deps(w);
  const state = newOneCoinState();
  await oneCoinPass({
    ...d,
    holders: async () => MOG_ACCOUNTS,
    curve: async () => MOG_CURVE,
    repo: { ...d.repo, openCandidates: async () => [], heldPickCoins: async () => ['MOG'], heldPicksOn: async (kind) => (kind === 'post' ? [{ pick: held, members: [ID] }] : []) },
  }, state);
  assert.equal(state.unbought.get('MOG')?.reason, 'price_not_risen');
  assert.equal(w.picks.get(ID)?.outcome, 'none');
  assert.equal(w.picks.get(ID)?.address, null);
});

test('★ a cap nobody bought cannot stand in a real coin\'s way: the leader of a post with no clear lead is read, and the real coin is picked on the next pass', async () => {
  const ID = 'x:blocked';
  const row = (address: string): CandidateRow => ({ itemId: ID, address, path: 'launch', evidence: { ties: ['name_guess'] }, launchedAtMs: NOW - 30 * MIN, foundAtMs: NOW - 10 * MIN });
  /* $53K against $25K: under three times its climb, so neither is picked, and the fake was never read. */
  const w = world({
    candidates: [row('FAKE'), row('REAL')],
    trades: null,
    market: new Map([['FAKE', { capUsd: 53_175.28, peakCapUsd: 53_175.28, readAtMs: NOW - MIN, liquidityUsd: null }], ['REAL', { capUsd: 25_000, peakCapUsd: 25_000, readAtMs: NOW - MIN, liquidityUsd: null }]]),
  });
  const read: string[] = [];
  const chain = { holders: async (mint: string) => (read.push(mint), mint === 'FAKE' ? MOG_ACCOUNTS : FULL), curve: async () => MOG_CURVE };
  const state = newOneCoinState();
  await oneCoinPass({ ...deps(w), ...chain }, state);
  assert.equal(w.picks.get(ID)?.evidence['reason'], 'no_clear_lead');
  assert.deepEqual(read, ['FAKE'], 'the leader is read, not every coin of the post');
  await oneCoinPass({ ...deps(w), ...chain }, state);
  assert.equal(w.picks.get(ID)?.address, 'REAL');
});

test('capsOfWrites and leaderOf read a write\'s own evidence: the standings, an early pick\'s record of its own coin, a hand-over\'s hour', () => {
  const standing = (address: string, capUsd: number | null, strength: number | null, o: Record<string, unknown> = {}) => ({ address, ties: [], visible: true, measured: strength !== null, strength, uniqueBuyers: null, capUsd, out: null, clears: true, ...o });
  const ruled: PickWrite = { subjectId: 'x:1', address: 'A', outcome: 'picked', decidedAtMs: NOW, evidence: { standings: [standing('A', 53_175.28, 50_275.28), standing('B', null, null)] }, basis: 'market_readings' };
  const early: PickWrite = { subjectId: 'x:2', address: 'E', outcome: 'picked', decidedAtMs: NOW, evidence: { reason: 'early_pick', earlyPick: { address: 'E', capUsd: 14_000 }, standings: [] }, basis: 'market_readings' };
  /* A later write on an early post keeps the early record: it is the early coin's cap then, never this pick's. */
  const kept: PickWrite = { subjectId: 'x:3', address: 'K', outcome: 'picked', decidedAtMs: NOW, evidence: { earlyPick: { address: 'E2', capUsd: 9_000 }, standings: [] }, basis: 'trades' };
  const handed: PickWrite = { subjectId: 'x:4', address: 'H', outcome: 'picked', decidedAtMs: NOW, evidence: { reason: 'runner_handover', runner_handover: true, toCapUsd: 45_000, standings: [] }, basis: 'market_readings' };
  assert.deepEqual([...capsOfWrites([ruled, early, kept, handed])], [['A', 53_175.28], ['E', 14_000], ['H', 45_000]]);

  const waiting = (reason: string, standings: unknown[]): PickWrite => ({ subjectId: 'x:5', address: null, outcome: 'waiting', decidedAtMs: NOW, evidence: { reason, standings }, basis: 'market_readings' });
  assert.deepEqual(leaderOf(waiting('no_clear_lead', [standing('LOW', 25_000, 22_100), standing('TOP', 53_175.28, 50_275.28), standing('OUT', 90_000, 87_100, { out: 'fell_from_peak' }), standing('UNREAD', null, null)])), ['TOP']);
  assert.deepEqual(leaderOf(waiting('under_bars', [standing('TOP', 9_000, 6_100)])), [], 'only a post held up by a rival');
  assert.deepEqual(leaderOf(ruled), []);
});

test('★ the volume-bot screen ($Grok, 10 Nov): a pick held on a coin traded by a bot is let go, though its holders read clean', async () => {
  const ID = 'x:grok';
  const held: StoredPick = { subjectId: ID, address: 'BOT', outcome: 'picked', decidedAtMs: NOW - 20 * MIN, evidence: {} };
  const cand: CandidateRow = { itemId: ID, address: 'BOT', path: 'launch', evidence: { ties: ['name_text'] }, launchedAtMs: NOW - 25 * MIN, foundAtMs: NOW - 25 * MIN };
  const w = world({ candidates: [cand], trades: null, picks: new Map([[ID, held]]) });
  const d = deps(w);
  /* 133, 133, 133, 129 buys a minute, three in four buyers seen before. */
  const bot = [133, 133, 133, 132].map((buys, i) => ({ t: NOW - (10 - i) * MIN, buys, buyers: buys, newBuyers: 35, sells: 20 }));
  const state = newOneCoinState();
  await oneCoinPass({
    ...d,
    holders: async () => Array.from({ length: 20 }, (_, i) => String(1_000_000 + i * 7_919)),
    repo: {
      ...d.repo,
      openCandidates: async () => [],
      heldPickCoins: async () => ['BOT'],
      heldPicksOn: async (kind) => (kind === 'post' ? [{ pick: held, members: [ID] }] : []),
      botMinutes: async () => new Map([['BOT', bot]]),
    },
  }, state);
  assert.ok(state.volumeBots.has('BOT'));
  assert.equal(w.picks.get(ID)?.outcome, 'none');
});

test('★ the slow drip ($GTA6 A4BeF, 18 Nov): 9 buys a minute, no sells, returning wallets, hours ago, still lets the pick go', async () => {
  const ID = 'x:gta6-bot';
  const held: StoredPick = { subjectId: ID, address: 'DRIP', outcome: 'picked', decidedAtMs: NOW - 20 * MIN, evidence: {} };
  const cand: CandidateRow = { itemId: ID, address: 'DRIP', path: 'launch', evidence: { ties: ['name_text'] }, launchedAtMs: NOW - 25 * MIN, foundAtMs: NOW - 25 * MIN };
  const w = world({ candidates: [cand], trades: null, picks: new Map([[ID, held]]) });
  const d = deps(w);
  /* Forty minutes of the drip, ending ten hours ago: past the $Grok bars' two hours, inside the drip's two days. */
  const drip = Array.from({ length: 40 }, (_, i) => ({ t: NOW - 10 * 60 * MIN - (40 - i) * MIN, buys: 9, buyers: 9, newBuyers: 0, sells: 0 }));
  let since = 0;
  const marked: string[] = [];
  const state = newOneCoinState();
  await oneCoinPass({
    ...d,
    holders: async () => Array.from({ length: 20 }, (_, i) => String(1_000_000 + i * 7_919)),
    repo: {
      ...d.repo,
      openCandidates: async () => [],
      heldPickCoins: async () => ['DRIP'],
      heldPicksOn: async (kind) => (kind === 'post' ? [{ pick: held, members: [ID] }] : []),
      botMinutes: async (_a, sinceMs) => {
        since = sinceMs;
        return new Map([['DRIP', drip.filter((m) => m.t >= sinceMs)]]);
      },
      markScams: async (rows) => {
        marked.push(...rows.map((r) => `${r.address}:${r.kind}`));
      },
    },
  }, state);
  assert.equal(since, NOW - DEFAULT_POLICY.oneCoin.volumeBot.drip.lookbackMs);
  assert.ok(state.volumeBots.has('DRIP'));
  assert.deepEqual(marked, ['DRIP:drip'], 'marked for every surface (0178)');
  assert.equal(w.picks.get(ID)?.outcome, 'none');
});

test('★ the wash script ($GTA 6 Coin Fn8nii, 24 Nov): a held pick on a coin its own wallets buy and sell back is let go and marked, judged on its first hours only', async () => {
  const ID = 'x:gta6-wash';
  /* As recorded from 21:29: about 210 buys and 205 sells a minute from 95 wallets, two of them new; the last minute still filling. */
  const wash = Array.from({ length: 9 }, (_, i) => ({ t: NOW - (9 - i) * MIN, buys: 210, sells: 205, buyers: 95, newBuyers: 2 }));
  const pass = async (launched: ReadonlyMap<string, number>) => {
    const held: StoredPick = { subjectId: ID, address: 'WASH', outcome: 'picked', decidedAtMs: NOW - 10 * MIN, evidence: {} };
    const cand: CandidateRow = { itemId: ID, address: 'WASH', path: 'launch', evidence: { ties: ['name_guess'] }, launchedAtMs: NOW - 16 * MIN, foundAtMs: NOW - 16 * MIN };
    const w = world({ candidates: [cand], trades: null, picks: new Map([[ID, held]]) });
    const d = deps(w);
    const marked: { address: string; kind: string; evidence: Readonly<Record<string, unknown>> }[] = [];
    const state = newOneCoinState();
    await oneCoinPass({
      ...d,
      holders: async () => Array.from({ length: 20 }, (_, i) => String(1_000_000 + i * 7_919)),
      repo: {
        ...d.repo,
        openCandidates: async () => [],
        heldPickCoins: async () => ['WASH'],
        heldPicksOn: async (kind) => (kind === 'post' ? [{ pick: held, members: [ID] }] : []),
        botMinutes: async () => new Map([['WASH', wash]]),
        launchTimes: async (addresses) => new Map([...launched].filter(([a]) => addresses.includes(a))),
        markScams: async (rows) => {
          marked.push(...rows);
        },
      },
    }, state);
    return { state, marked, outcome: w.picks.get(ID)?.outcome };
  };
  const young = await pass(new Map([['WASH', NOW - 16 * MIN]]));
  assert.ok(young.state.volumeBots.has('WASH'));
  assert.deepEqual(young.marked.map((r) => [r.address, r.kind, r.evidence['rule'], r.evidence['runEndedAt']]), [['WASH', 'volume_bot', 'wash', new Date(NOW - MIN).toISOString()]], 'eight closed minutes; the ninth still filling is not one');
  assert.equal(young.outcome, 'none');
  const unplaced = await pass(new Map());
  assert.deepEqual([unplaced.marked, unplaced.outcome], [[], 'picked'], 'no launch on its row: not judged by the wash');
  const old = await pass(new Map([['WASH', NOW - 10 * 60 * MIN]]));
  assert.deepEqual([old.marked, old.outcome], [[], 'picked'], 'ten hours after its launch: traders and market makers, not judged');
});

test('★ the owner\'s coin for a name (GTA, 18 Nov): a held GTA post on a bot coin goes to his coin, which no screen holds back', async () => {
  const ID = 'x:gta-post';
  const OWN = 'BsbsB3WLq7vbY5En3MBCAsTrcwaCxNKY2Mp5pGuLpump';
  const held: StoredPick = { subjectId: ID, address: 'DRIP', outcome: 'picked', decidedAtMs: NOW - 20 * MIN, evidence: {} };
  const bot: CandidateRow = { itemId: ID, address: 'DRIP', path: 'launch', evidence: { ties: ['name_guess'] }, launchedAtMs: NOW - 25 * MIN, foundAtMs: NOW - 25 * MIN };
  const own = ownerRow(ID, OWN, NOW - 30 * MIN);
  const w = world({ candidates: [bot, own], trades: null, picks: new Map([[ID, held]]) });
  const d = deps(w);
  const drip = Array.from({ length: 40 }, (_, i) => ({ t: NOW - (40 - i) * MIN, buys: 9, buyers: 9, newBuyers: 0, sells: 0 }));
  const state = newOneCoinState();
  state.volumeBots.add(OWN); /* even read as a bot, his word stands */
  await oneCoinPass({
    ...d,
    holders: async () => Array.from({ length: 20 }, () => '1000'),
    repo: {
      ...d.repo,
      openCandidates: async () => [],
      heldPickCoins: async () => ['DRIP'],
      heldPicksOn: async (kind) => (kind === 'post' ? [{ pick: held, members: [ID] }] : []),
      botMinutes: async () => new Map([['DRIP', drip]]),
    },
  }, state);
  assert.equal(w.picks.get(ID)?.outcome, 'picked');
  assert.equal(w.picks.get(ID)?.address, OWN);
});

test('★ a coin on the store\'s scam list (0178) is let go after a restart, though no screen has seen it this run', async () => {
  const ID = 'x:owner-scam';
  const held: StoredPick = { subjectId: ID, address: 'MARKED', outcome: 'picked', decidedAtMs: NOW - 20 * MIN, evidence: {} };
  const cand: CandidateRow = { itemId: ID, address: 'MARKED', path: 'launch', evidence: { ties: ['name_text'] }, launchedAtMs: NOW - 25 * MIN, foundAtMs: NOW - 25 * MIN };
  const w = world({ candidates: [cand], trades: null, picks: new Map([[ID, held]]) });
  const d = deps(w);
  const state = newOneCoinState();
  await oneCoinPass({
    ...d,
    holders: async () => Array.from({ length: 20 }, (_, i) => String(1_000_000 + i * 7_919)),
    repo: {
      ...d.repo,
      openCandidates: async () => [],
      heldPickCoins: async () => ['MARKED'],
      heldPicksOn: async (kind) => (kind === 'post' ? [{ pick: held, members: [ID] }] : []),
      botMinutes: async () => new Map(),
      scamCoins: async () => new Set(['MARKED']),
    },
  }, state);
  assert.ok(state.scams.has('MARKED'));
  assert.equal(w.picks.get(ID)?.outcome, 'none');
});

test('gateWrite: a held unread coin keeps its pick, a held bundle does not, racing coins not read clean leave the race', () => {
  const state = newOneCoinState();
  const B = DEFAULT_POLICY.oneCoin.bundle;
  state.bundles.set('CLEAN', { bundled: false, atMs: NOW });
  state.bundles.set('BAD', { bundled: true, atMs: NOW });
  const pick = (address: string, racing?: string[]): PickWrite => ({ subjectId: 'x:1', address, outcome: 'picked', decidedAtMs: NOW, evidence: { mode: 'live', ...(racing === undefined ? {} : { racing }) }, basis: 'trades' });
  const prevOn = (address: string): StoredPick => ({ subjectId: 'x:1', address, outcome: 'picked', decidedAtMs: NOW - MIN, evidence: {} });
  const back = new Set<string>();
  assert.equal(gateWrite(pick('UNREAD'), prevOn('UNREAD'), state, NOW, B, back).address, 'UNREAD');
  assert.equal(gateWrite(pick('BAD'), prevOn('BAD'), state, NOW, B, back).outcome, 'waiting');
  assert.equal(gateWrite(pick('UNREAD'), undefined, state, NOW, B, back).evidence['reason'], 'holders_unread');
  assert.deepEqual([...back], ['x:1']);
  assert.deepEqual(gateWrite(pick('CLEAN', ['CLEAN', 'BAD', 'UNREAD']), undefined, state, NOW, B, new Set()).evidence['racing'], undefined, 'a race of one is no race');
  state.bundles.set('CLEAN2', { bundled: false, atMs: NOW });
  assert.deepEqual(gateWrite(pick('CLEAN', ['CLEAN', 'CLEAN2', 'BAD']), undefined, state, NOW, B, new Set()).evidence['racing'], ['CLEAN', 'CLEAN2']);
  /* A clean read older than `cleanForMs` is read again before a new pick. */
  assert.equal(gateWrite(pick('CLEAN'), undefined, state, NOW + B.cleanForMs, B, new Set()).outcome, 'waiting');
  /* ★ A coin found unbought (Policy.oneCoin.unbought): no new pick, no held pick, and never a pick taken from the coin that holds it. */
  state.unbought.set('THIN', { reason: 'few_holders', untilMs: NOW + MIN, times: 1 });
  assert.equal(gateWrite(pick('THIN'), undefined, state, NOW, B, new Set()).evidence['reason'], 'few_holders');
  assert.equal(gateWrite(pick('THIN'), prevOn('THIN'), state, NOW, B, new Set()).outcome, 'waiting', 'held before it was read, it is let go once it is');
  const kept = gateWrite(pick('THIN'), prevOn('CLEAN'), state, NOW, B, back);
  assert.deepEqual([kept.address, kept.outcome, kept.decidedAtMs], ['CLEAN', 'picked', NOW - MIN]);
  assert.equal(gateWrite(pick('THIN'), prevOn('BAD'), state, NOW, B, new Set()).outcome, 'waiting', 'a bundle keeps nothing');
  assert.equal(gateWrite(pick('THIN'), undefined, state, NOW + 2 * MIN, B, new Set()).evidence['reason'], 'few_holders', 'past its wait and not yet read again: still not picked');
});

test('gateWrite: an app screenshot tie is the owner\'s coin for that picture, never held by the holder screen', () => {
  const state = newOneCoinState();
  const B = DEFAULT_POLICY.oneCoin.bundle;
  const back = new Set<string>();
  const tie: PickWrite = { subjectId: 'x:2', address: 'UNREAD', outcome: 'picked', decidedAtMs: NOW, evidence: { mode: 'live', reason: 'app_screenshot', app_screenshot: 'TwoStrangers' }, basis: null };
  const w = gateWrite(tie, undefined, state, NOW, B, back);
  assert.deepEqual([w.address, w.outcome], ['UNREAD', 'picked']);
  assert.equal(back.size, 0, 'no early push is held for it either: it was never held');
  const plain = gateWrite({ ...tie, evidence: { mode: 'live' } }, undefined, state, NOW, B, new Set());
  assert.equal(plain.outcome, 'waiting', 'the same coin from any other rule still waits for its read');
});

test('★ an app\'s one narrative carries the app\'s coin whatever a rule would pick, and its other posts follow it; a screenshot and the owner\'s call keep theirs', async () => {
  const APP = DEFAULT_POLICY.runnerLink.appScreenshot.apps[0]!;
  const N = APP.narrative!.id;
  const w = world({
    picks: new Map<string, StoredPick>([
      ['x:shot', { subjectId: 'x:shot', address: APP.address, outcome: 'picked', decidedAtMs: 1, evidence: { app_screenshot: APP.name } }],
      ['x:called', { subjectId: 'x:called', address: 'HIS', outcome: 'picked', decidedAtMs: 1, evidence: {} }],
      /* 11 Dec: the narrative stood waiting on a copy of the coin under the bars. */
      [N, { subjectId: N, address: null, outcome: 'waiting', decidedAtMs: 1, evidence: { reason: 'under_bars' } }],
    ]),
  });
  const written: { kind: string; pick: PickWrite }[] = [];
  const asked: string[][] = [];
  const d = deps(w);
  const withApp: OneCoinDeps = {
    ...d,
    ownerCalled: async (ids) => new Set(ids.filter((id) => id === 'x:called')),
    repo: {
      ...d.repo,
      narrativePosts: async (ids) => (asked.push([...ids]), new Map(ids.includes(N) ? [[N, ['x:called', 'x:plain', 'x:shot']] as const] : [])),
      writePicks: async (kind, picks, previous, mode, at) => (written.push(...picks.map((pick) => ({ kind, pick }))), d.repo.writePicks(kind, picks, previous, mode, at)),
    },
  };
  const state = newOneCoinState();
  await oneCoinPass(withApp, state);
  assert.deepEqual(asked[0], [N], 'read by its id: none of its posts has an open candidate');
  const narrative = written.filter((x) => x.kind === 'narrative').map((x) => x.pick);
  assert.deepEqual(narrative.map((p) => [p.subjectId, p.address, p.outcome, p.evidence['app_screenshot'], p.evidence['narrativeWide']]), [[N, APP.address, 'picked', APP.name, true]]);
  const posts = written.filter((x) => x.kind === 'post').map((x) => x.pick);
  assert.deepEqual(posts.map((p) => [p.subjectId, p.address, p.evidence['narrativeCoin'], p.evidence['app_narrative']]), [['x:plain', APP.address, N, APP.name]], 'the screenshot holds it already and his call stands');
  /* The follower's write passes the holder screen as the screenshot's does: the coin is days old and rarely read clean. */
  assert.equal(gateWrite(posts[0]!, undefined, newOneCoinState(), NOW, DEFAULT_POLICY.oneCoin.bundle, new Set()).outcome, 'picked');
  /* The next pass finds everything as it would write it: no post is stamped again (v313). */
  written.length = 0;
  await oneCoinPass({ ...withApp, now: () => (NOW + 10 * MIN) as Millis }, state);
  assert.deepEqual(written.filter((x) => x.kind === 'post'), []);
  assert.equal(w.picks.get(N)?.decidedAtMs, NOW, 'and the narrative\'s coin keeps its first time');
  /* No narrative named: nothing is read by id and no narrative is written. */
  const off: OneCoinDeps = { ...withApp, policy: { ...DEFAULT_POLICY, runnerLink: { ...DEFAULT_POLICY.runnerLink, appScreenshot: { ...DEFAULT_POLICY.runnerLink.appScreenshot, apps: [{ ...APP, narrative: null }] } } } };
  asked.length = 0;
  written.length = 0;
  await oneCoinPass(off, newOneCoinState());
  assert.deepEqual([asked, written.filter((x) => x.kind === 'narrative')], [[], []]);
});

test('★ a held coin\'s rug grace is stored with the pick and read back as the holder, so a restart does not restart it', () => {
  const since = NOW - 7 * MIN;
  const write = pickWrite('x:1', { kind: 'picked', address: 'A', sinceMs: NOW - 20 * MIN, confirmed: true, handedOverFrom: null, underShareSinceMs: since, basis: 'market_readings', standings: [] }, undefined, NOW, 'live');
  const stored: StoredPick = { subjectId: 'x:1', address: write.address, outcome: write.outcome, decidedAtMs: write.decidedAtMs, evidence: write.evidence };
  assert.deepEqual(holderOf(stored), { address: 'A', sinceMs: NOW - 20 * MIN, underShareSinceMs: since });
  /* A pick written before the grace existed has none: it is not under. */
  assert.deepEqual(holderOf({ ...stored, evidence: {} }), { address: 'A', sinceMs: NOW - 20 * MIN, underShareSinceMs: null });
  assert.equal(holderOf({ ...stored, outcome: 'waiting', address: null }), null);
});

test('★ stated name: a post found after its stated coin launched gets it; the owner\'s coin call is never re-opened by it', async () => {
  /* @TocRadio (23 Oct): judged YOU MISSED BITCHES; "You Missed Coin" ($BITCHES) launched after the post. */
  const origin: RecentPost = { itemId: 'x:toc', postedAtMs: NOW - 120 * MIN, judgeNames: ['YOU MISSED BITCHES'], guessNames: [], hash: null, text: 'a custom gold coin that reads "YOU MISSED BITCHES"' };
  const real = { address: 'REAL', name: 'You Missed Coin', ticker: 'BITCHES', launchedAtMs: NOW - 60 * MIN, capUsd: 300_000, readAtMs: NOW - MIN, liquidityUsd: null };
  const copycat = { address: 'COPY', name: 'You Missed Bitches', ticker: 'YMB', launchedAtMs: NOW - 110 * MIN, capUsd: 40_000, readAtMs: NOW - MIN, liquidityUsd: null };
  const w = world({ posts: [origin], prior: [real, copycat], market: new Map([['REAL', { capUsd: 300_000, peakCapUsd: 300_000, readAtMs: NOW - MIN }], ['COPY', { capUsd: 40_000, peakCapUsd: 40_000, readAtMs: NOW - MIN }]]) });
  await oneCoinPass(deps(w), newOneCoinState());
  assert.deepEqual(w.candidates.map((c) => [c.address, c.evidence['ties']]), [['REAL', ['name_stated']]]);
  assert.equal(w.picks.get('x:toc')?.address, 'REAL');

  /* The copycat held, the owner called it right: the stated coin's tie is dropped for this post. */
  const held = world({
    candidates: [
      { itemId: 'x:toc', address: 'COPY', path: 'launch', evidence: { ties: ['name_judge'] }, launchedAtMs: NOW - 110 * MIN, foundAtMs: NOW - 30 * MIN },
      { itemId: 'x:toc', address: 'REAL', path: 'launch', evidence: { ties: ['name_stated'] }, launchedAtMs: NOW - 60 * MIN, foundAtMs: NOW - 20 * MIN },
    ],
    market: new Map([['REAL', { capUsd: 60_000, peakCapUsd: 60_000, readAtMs: NOW - MIN }], ['COPY', { capUsd: 40_000, peakCapUsd: 40_000, readAtMs: NOW - MIN }]]),
    picks: new Map([['x:toc', { subjectId: 'x:toc', address: 'COPY', outcome: 'picked', decidedAtMs: NOW - 25 * MIN, evidence: {} }]]),
  });
  await oneCoinPass({ ...deps(held), ownerCalled: async () => new Set(['x:toc']) }, newOneCoinState());
  assert.equal(held.picks.get('x:toc')?.address, 'COPY');
  /* Without the call, the stated coin over the bars takes it. */
  await oneCoinPass(deps(held), newOneCoinState());
  assert.equal(held.picks.get('x:toc')?.address, 'REAL');
});

test('★ the trades\' caps get dollars from the median price, so a frozen reading cannot keep a rug (2026-10-26, $DOUPI)', async () => {
  const { withDollarCaps } = await import('./one-coin.ts');
  const t = (cap: number) => ({ uniqueBuyers: 50, netBuy: 1, capUsd: null, cap, peakCap: cap, creatorSold: false });
  const trades = new Map([['a', t(100)], ['b', t(200)], ['c', t(300)], ['d', t(400)], ['e', t(500)], ['rug', t(20)]]);
  /* Five coins read at $102 a SOL; the rug's reading froze at $41,293 while its trades say 20 SOL. */
  const market = new Map([['a', { capUsd: 10_200, peakCapUsd: 10_200 }], ['b', { capUsd: 20_400, peakCapUsd: 20_400 }], ['c', { capUsd: 30_600, peakCapUsd: 30_600 }], ['d', { capUsd: 40_800, peakCapUsd: 40_800 }], ['e', { capUsd: 51_000, peakCapUsd: 51_000 }], ['rug', { capUsd: 41_293, peakCapUsd: 113_000 }]]);
  const out = withDollarCaps(trades, market);
  assert.equal(Math.round(out.get('rug')?.capUsd ?? 0), 2_040);
  /* Too few coins read both ways: nothing is guessed. */
  assert.equal(withDollarCaps(new Map([['rug', t(20)]]), market).get('rug')?.capUsd, null);
});

test('★ a post left waiting at its hour\'s end gets the coin that ran later, judged on fresh readings ("paws at you", 2026-10-27)', async () => {
  const PAWS = 'x:paws';
  const cand = (address: string, launchedAgoMin: number): CandidateRow => ({ itemId: PAWS, address, path: 'launch', evidence: { ties: ['link', 'picture'] }, launchedAtMs: NOW - launchedAgoMin * MIN, foundAtMs: NOW - launchedAgoMin * MIN });
  const waiting: StoredPick = { subjectId: PAWS, address: null, outcome: 'waiting', decidedAtMs: NOW - 9 * 60 * MIN, evidence: { reason: 'under_bars' } };
  const w = world({
    candidates: [cand('DUMPED', 10 * 60), cand('RAN', 10 * 60)],
    picks: new Map([[PAWS, waiting]]),
    /* DUMPED's market reads its frozen curve at $41k, with nothing traded in its last hour. */
    market: new Map([['DUMPED', { capUsd: 41_000, peakCapUsd: 41_000, readAtMs: NOW - 5 * MIN }], ['RAN', { capUsd: 44_000, peakCapUsd: 44_000, readAtMs: NOW - 5 * MIN }]]),
  });
  const d = deps(w);
  /* Past its hour: the open pass no longer holds the post, only the sweep can judge it. */
  const repo = { ...d.repo, openCandidates: async () => [], waitingPostPicks: async () => [waiting], lastHours: async () => new Map([['DUMPED', { volume1hUsd: 0, trades1h: 0, capUsd: 41_000 }], ['RAN', { volume1hUsd: 3_000, trades1h: 40, capUsd: 44_000 }]]) };
  await oneCoinPass({ ...d, repo }, newOneCoinState());
  assert.equal(w.picks.get(PAWS)?.outcome, 'picked');
  assert.equal(w.picks.get(PAWS)?.address, 'RAN');
});

test('a post still waiting after the sweep is left as it was: nothing written, its decided time unmoved', async () => {
  const P2 = 'x:dust';
  const waiting: StoredPick = { subjectId: P2, address: null, outcome: 'waiting', decidedAtMs: NOW - 9 * 60 * MIN, evidence: { reason: 'under_bars' } };
  const w = world({
    candidates: [{ itemId: P2, address: 'DUST', path: 'launch', evidence: { ties: ['link'] }, launchedAtMs: NOW - 600 * MIN, foundAtMs: NOW - 600 * MIN }],
    picks: new Map([[P2, waiting]]),
    market: new Map([['DUST', { capUsd: 2_800, peakCapUsd: 3_000, readAtMs: NOW - 5 * MIN }]]),
  });
  const d = deps(w);
  await oneCoinPass({ ...d, repo: { ...d.repo, openCandidates: async () => [], waitingPostPicks: async () => [waiting] } }, newOneCoinState());
  assert.equal(w.writes.length, 0);
  assert.equal(w.picks.get(P2)?.decidedAtMs, NOW - 9 * 60 * MIN);
});

test('★ an older coin\'s trades count only while the feed measures it ($FIONA, 19 Nov: its launch hour read as today, $2.4K and selling)', () => {
  const row = (address: string, path: 'existing' | 'launch'): CandidateRow => ({ itemId: 'x:1', address, path, evidence: { ties: path === 'existing' ? ['existing'] : ['name_judge'] }, launchedAtMs: 1, foundAtMs: 2 });
  const stale: TradeRollup = { uniqueBuyers: 40, netBuy: -10.7, capUsd: 2_364, cap: 13, peakCap: 60, creatorSold: false, firstTradeMs: 1 };
  const trades = new Map([['FIONA', stale], ['COPY', { ...stale, netBuy: 28, capUsd: 80_580 }]]);
  const rows = [row('FIONA', 'existing'), row('COPY', 'launch')];
  const watched = new Set(['FIONA', 'COPY']);
  const before = contendersOf(rows, trades, watched, new Map());
  assert.equal(before.find((c) => c.address === 'FIONA')?.trades, stale, 'without the measured-now set, exactly as before');
  const market = new Map([['FIONA', { capUsd: 1_178_536, peakCapUsd: 1_297_613 }]]) as never;
  const now = contendersOf(rows, trades, watched, market, trades, new Set(['COPY']));
  assert.equal(now.find((c) => c.address === 'FIONA')?.trades, null, 'not measured now and its cap 500x the record: unknown, so the post is judged on readings');
  const dead = contendersOf(rows, trades, watched, new Map([['FIONA', { capUsd: 2_500, peakCapUsd: 2_600 }]]) as never, trades, new Set(['COPY']));
  assert.equal(dead.find((c) => c.address === 'FIONA')?.trades, stale, 'a dead copy whose old record still matches its cap keeps it, as before');
  const unread = contendersOf(rows, trades, watched, new Map(), trades, new Set(['COPY']));
  assert.equal(unread.find((c) => c.address === 'FIONA')?.trades, stale, 'no fresh cap: nothing contradicts the record');
  assert.notEqual(now.find((c) => c.address === 'COPY')?.trades, null, 'a coin launched for the post keeps its trades');
  const measured = contendersOf(rows, trades, watched, market, trades, new Set(['FIONA', 'COPY']));
  assert.equal(measured.find((c) => c.address === 'FIONA')?.trades, stale, 'an older coin the feed measures now keeps its trades');
  assert.deepEqual(now.find((c) => c.address === 'FIONA')?.record, { uniqueBuyers: 40, firstTradeMs: 1 }, 'its record (every buyer it ever had) is still read');
});

/* ── the link fast lane (policy.v319, $MOPWHEEL) ── */

/** $MOPWHEEL's shape: a viral post we only met through the coin's link, the coin launched minutes ago and bought by many. */
const fast = (o: Partial<World> = {}, links: readonly string[] = ['x:viral']) => {
  const viral: RecentPost = { itemId: 'x:viral', postedAtMs: NOW - 6 * 60 * MIN, judgeNames: ['BUCKETCAR'], guessNames: [], hash: null, text: 'No excuse just keep moving' };
  const coin = launch({ address: 'MOPpump', assetKey: 'k:MOP', name: 'Mop Wheel Drive', ticker: 'MOPWHEEL', launchedAtMs: NOW - 8 * MIN, linksPosts: ['x:viral'] });
  const w = world({ older: [viral], trades: new Map([['MOPpump', { uniqueBuyers: 300, netBuy: 9, capUsd: 36_000, cap: 200, peakCap: 210, creatorSold: false }]]), feedAt: NOW - 5_000, ...o });
  const d = deps(w);
  const asked: string[][] = [];
  const repo = { ...d.repo, freshLinkedPosts: async () => [...links], launchesLinking: async (ids: readonly string[]) => (asked.push([...ids]), ids.includes('x:viral') ? [coin] : []) };
  return { w, d: { ...d, repo }, asked };
};

test('★ link fast lane: a coin linking its post is a candidate, watched, and the post picked in the same pass ($MOPWHEEL)', async () => {
  const { w, d, asked } = fast();
  const state = newOneCoinState();
  const r = await linkFastPass(d, state);
  assert.deepEqual(asked, [['x:viral']]);
  assert.deepEqual(w.candidates.map((c) => [c.itemId, c.address, c.evidence['ties']]), [['x:viral', 'MOPpump', ['link']]]);
  assert.deepEqual(w.watched, [{ address: 'MOPpump', untilMs: NOW - 8 * MIN + DEFAULT_POLICY.oneCoin.watchMs }]);
  const pick = w.picks.get('x:viral');
  assert.equal(pick?.address, 'MOPpump');
  assert.equal(pick?.evidence['fastLink'], true);
  assert.equal(pick?.evidence['basis'], 'trades');
  assert.deepEqual(r, { posts: 1, candidates: 1, judged: 1, picked: 1 });
  assert.equal(state.fastPicked.get('x:viral'), NOW);
});

test('★ link fast lane: the same bars as the full pass — a coin under them is not picked, and waiting is not written', async () => {
  const { w, d } = fast({ trades: new Map([['MOPpump', { uniqueBuyers: 9, netBuy: 2, capUsd: 8_000, cap: 40, peakCap: 40, creatorSold: false }]]) });
  const r = await linkFastPass(d, newOneCoinState());
  assert.equal(w.candidates.length, 1, 'still a candidate and watched');
  assert.equal(w.writes.length, 0);
  assert.equal(r.picked, 0);
});

test('★ link fast lane: never judged before the rule\'s own first look (judgeFromMs after launch)', async () => {
  const { w, d } = fast();
  const early = { ...d, now: () => (NOW - 8 * MIN + DEFAULT_POLICY.oneCoin.judgeFromMs - 1_000) as Millis };
  await linkFastPass(early, newOneCoinState());
  assert.equal(w.writes.length, 0);
});

test('★ link fast lane: a post that holds a pick, or that the owner called, is the full pass\'s', async () => {
  const held: StoredPick = { subjectId: 'x:viral', address: 'OTHERpump', outcome: 'picked', decidedAtMs: NOW - 3 * MIN, evidence: {} };
  const a = fast({ picks: new Map([['x:viral', held]]) });
  await linkFastPass(a.d, newOneCoinState());
  assert.equal(a.w.writes.length, 0);
  assert.equal(a.w.candidates.length, 1, 'the candidate is still made: the full pass judges it with the rest');
  const b = fast();
  await linkFastPass({ ...b.d, ownerCalled: async () => new Set(['x:viral']) }, newOneCoinState());
  assert.equal(b.w.writes.length, 0);
});

test('★ link fast lane: off, or nothing linked lately, reads nothing more and writes nothing', async () => {
  const off = fast();
  const P = DEFAULT_POLICY.oneCoin;
  await linkFastPass({ ...off.d, policy: { ...DEFAULT_POLICY, oneCoin: { ...P, fastLink: { ...P.fastLink, on: false } } } }, newOneCoinState());
  assert.deepEqual(off.asked, []);
  assert.equal(off.w.candidates.length, 0);
  const quietLinks = fast({}, []);
  assert.deepEqual(await linkFastPass(quietLinks.d, newOneCoinState()), { posts: 0, candidates: 0, judged: 0, picked: 0 });
  assert.deepEqual(quietLinks.asked, []);
});

test('★ link fast lane: a coin past its watch is the full pass\'s', async () => {
  const { w, d } = fast({}, ['x:viral']);
  const late = { ...d, now: () => (NOW + DEFAULT_POLICY.oneCoin.watchMs) as Millis };
  await linkFastPass(late, newOneCoinState());
  assert.equal(w.candidates.length, 0);
  assert.equal(w.writes.length, 0);
});

test('★ a full pass that began before a fast pick does not write its older view over it', async () => {
  const { w, d } = fast();
  const state = newOneCoinState();
  /* The full pass begins first, then the fast lane picks while it is reading. */
  state.fastPicked.set('x:viral', NOW + 1_000);
  w.candidates.push({ itemId: 'x:viral', address: 'MOPpump', path: 'launch', evidence: { ties: ['link'] }, launchedAtMs: NOW - 8 * MIN, foundAtMs: NOW });
  w.trades = new Map([['MOPpump', { uniqueBuyers: 9, netBuy: 2, capUsd: 8_000, cap: 40, peakCap: 40, creatorSold: false }]]);
  await oneCoinPass(d, state);
  assert.equal(w.writes.some((x) => x.subjectId === 'x:viral'), false);
  /* A pass that begins after the fast pick judges the post as usual, the fast pick as its holder. */
  await oneCoinPass({ ...d, now: () => (NOW + 2_000) as Millis }, state);
  assert.equal(w.writes.some((x) => x.subjectId === 'x:viral'), true);
});

/* ── the older-coin fast lane (policy.v323, $BROK) ── */

/** $BROK's shape: a news post judged coinable a minute ago, its coin launched the day before and trading again. */
const olderFast = (o: Partial<World> = {}) => {
  const news: RecentPost = { itemId: 'x:news', postedAtMs: NOW - 120 * MIN, judgeNames: ['BROK'], guessNames: [], hash: null, text: 'A developer inscribed a language model on Bitcoin' };
  const w = world({
    named: [{ address: 'BROKETCH', name: 'Brok', ticker: 'BROK', launchedAtMs: NOW - 36 * 60 * MIN, capUsd: 43_000, readAtMs: NOW - MIN, liquidityUsd: 20_000 }],
    market: new Map([['BROKETCH', { capUsd: 43_000, peakCapUsd: 113_000, readAtMs: NOW - MIN, liquidityUsd: 20_000 }]]),
    ...o,
  });
  const d = deps(w);
  const asked: number[] = [];
  const repo = { ...d.repo, freshJudgedPosts: async (judgedSinceMs: number) => (asked.push(judgedSinceMs), [news]) };
  return { w, d: { ...d, repo }, asked };
};

test('★ older-coin fast lane: a post judged lately is matched to its older coin and picked in the same pass ($BROK)', async () => {
  const { w, d, asked } = olderFast();
  const state = newOneCoinState();
  const r = await existingFastPass(d, state);
  assert.deepEqual(asked, [NOW - DEFAULT_POLICY.oneCoin.fastExisting.windowMs]);
  assert.deepEqual(w.candidates.map((c) => [c.itemId, c.address, c.path]), [['x:news', 'BROKETCH', 'existing']]);
  const pick = w.picks.get('x:news');
  assert.equal(pick?.address, 'BROKETCH');
  assert.equal(pick?.evidence['fastExisting'], true);
  assert.deepEqual(r, { posts: 1, candidates: 1, judged: 1, picked: 1 });
  assert.equal(state.fastPicked.get('x:news'), NOW);
  assert.ok(state.existingDone.has('x:news'), 'marked done: the full pass does not read its names again');
});

test('★ older-coin fast lane: the full pass then does not re-read the post\'s names and keeps the fast pick', async () => {
  const { w, d } = olderFast();
  const state = newOneCoinState();
  await existingFastPass(d, state);
  let named = 0;
  const full = { ...d, repo: { ...d.repo, recentPosts: async () => [{ itemId: 'x:news', postedAtMs: NOW - 120 * MIN, judgeNames: ['BROK'], guessNames: [], hash: null, text: null }], coinsNamed: async (asks: readonly (readonly string[])[]) => (named += 1, asks.map(() => w.named)) } };
  await oneCoinPass(full, state);
  assert.equal(named, 0, 'the post\'s names are not read a second time');
  assert.equal(w.picks.get('x:news')?.address, 'BROKETCH', 'the full pass keeps the fast pick as the holder');
});

test('★ older-coin fast lane: a post already matched, holding a pick, owner-called or in a narrative is the full pass\'s', async () => {
  const done = olderFast();
  const state = newOneCoinState();
  state.existingDone.add('x:news');
  assert.deepEqual(await existingFastPass(done.d, state), { posts: 0, candidates: 0, judged: 0, picked: 0 });
  assert.equal(done.w.candidates.length, 0);
  const held: StoredPick = { subjectId: 'x:news', address: 'OTHER', outcome: 'picked', decidedAtMs: NOW - 3 * MIN, evidence: {} };
  const a = olderFast({ picks: new Map([['x:news', held]]) });
  await existingFastPass(a.d, newOneCoinState());
  assert.equal(a.w.writes.length, 0);
  assert.equal(a.w.candidates.length, 1, 'still a candidate: the full pass judges it with the rest');
  const b = olderFast();
  await existingFastPass({ ...b.d, ownerCalled: async () => new Set(['x:news']) }, newOneCoinState());
  assert.equal(b.w.writes.length, 0);
  const c = olderFast();
  await existingFastPass({ ...c.d, repo: { ...c.d.repo, narrativesOf: async () => new Map([['n-x:1', ['x:news']]]) } }, newOneCoinState());
  assert.equal(c.w.writes.length, 0);
});

test('★ older-coin fast lane: the same bars as the full pass — a coin under them is not picked, and waiting is not written', async () => {
  const { w, d } = olderFast({
    named: [{ address: 'TINY', name: 'Brok', ticker: 'BROK', launchedAtMs: NOW - 36 * 60 * MIN, capUsd: 900, readAtMs: NOW - MIN, liquidityUsd: 100 }],
    market: new Map([['TINY', { capUsd: 900, peakCapUsd: 1_000, readAtMs: NOW - MIN, liquidityUsd: 100 }]]),
  });
  await existingFastPass(d, newOneCoinState());
  assert.equal(w.writes.length, 0);
});

test('★ older-coin fast lane: off reads nothing and writes nothing', async () => {
  const off = olderFast();
  const P = DEFAULT_POLICY.oneCoin;
  assert.deepEqual(await existingFastPass({ ...off.d, policy: { ...DEFAULT_POLICY, oneCoin: { ...P, fastExisting: { ...P.fastExisting, on: false } } } }, newOneCoinState()), { posts: 0, candidates: 0, judged: 0, picked: 0 });
  assert.deepEqual(off.asked, []);
  assert.equal(off.w.candidates.length, 0);
});

