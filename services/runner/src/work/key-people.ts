/**
 * THE KEY PEOPLE, EVERY MINUTE (Policy.feed.keyPeople; the owner, 2026-11-24, after @rajgokal's Jensen
 * the White: "do all 4"). When a founder crypto traders watch posts a meme about a coin that is
 * running, that post is the moment — @rajgokal's white-jacket Jensen at 14:39 was followed by $JENSEN
 * going from ~$150K to $1.1M in twenty minutes, and we pushed nothing. Each pass:
 *
 *   1. find    one grouped ask for the key people's posts (adapters/platform/x key-accounts.ts
 *              `KEY_PEOPLE`) since the last answered ask, credited to the 'account' lane like the
 *              account watch's and charged to lane 'key_people'
 *   2. judge   their own posts — not a reply, not a repost — that no answer covers yet, at once, by
 *              the post question (score-posts.ts `judgeQueue`, the same filing as every post)
 *   3. coin    a post the judge passed (core `postScoreReason`, the For You test) is searched under
 *              the names the judge gave most in the last hour and its own names; the launchpad coins
 *              whose last hour clears the saved-post running bars, most traded first, are put to the
 *              coin-and-post question (the judge that golden's coin cases test), answers stored as
 *              that question's (internal.coin_post_check)
 *   4. push    the most traded coin it says "yes" to, to everyone, as a `coin_launched` keyed by the
 *              coin (`keyPerson` in the facts: services/notify text.ts words it)
 *
 * ★ AN OLDER COIN MAY BE PUSHED HERE, AND ONLY HERE. Every other push wants a coin launched after we
 * had the post. The owner's call of 2026-11-24 ("yes do all 4") lifts that for a key person's own post
 * about a coin running now — $JENSEN was nine days old — and nowhere else; the running bars and the
 * coin-and-post "yes" are what keep a dead coin of the same name out.
 *
 * ★ A POST IS LOOKED AT FOR `coinWithinMs` AFTER IT WENT UP, until it is pushed: a coin that starts
 * running ten minutes after the post is still that post's moment. Its memory is this process's; after
 * a restart a stored answer is reused, never asked again, and a second queue of the same coin to a
 * person is dropped by the deliverer's claim (keyed by the coin), so a restart re-sends nothing.
 *
 * What breaks if changed carelessly: pushing a coin the coin-and-post question did not say "yes" to.
 * A search is fuzzy and a hot name is taken by dozens of coins that day; the search and the running
 * bars only choose which coins are asked.
 */

import type { Author, Item, Millis } from '@insidor/contracts';
import type { CoinSearch, CoinSearchHit } from '@insidor/contracts/ports/coin-search.ts';
import type { CoinPostCheckPort, SameSubjectAnswer } from '@insidor/contracts/ports/judge.ts';
import type { DiscoveryQuery, PlatformAdapter } from '@insidor/contracts/ports/platform.ts';
import type { Policy } from '@insidor/contracts/policy.ts';
import { postScoreReason } from '@insidor/core';
import type { CoinPostDue, KeyPostAnswer, PgCoinPostCheckRepo, PgKeyPeopleRepo } from '@insidor/store';
import { BudgetRefused } from '@insidor/vendor-kit';

import { errorText } from '../log.ts';
import type { FoundLane } from './arrivals.ts';
import type { CappedLane } from './lane-ledger.ts';
import { laneSearch, type LaneSearchDeps } from './lane-search.ts';
import { judgeQueue, kindLabelOf, type ScoringDeps } from './score-posts.ts';

/** The day the step is charged to (internal.lane_spend). */
export const KEY_PEOPLE_LANE: CappedLane = 'key_people';

/** How long after it went up a post is still looked at for its coin. */
export const COIN_WITHIN_MS = 30 * 60_000;

/** How long one coin-and-post question may take. */
const CHECK_DEADLINE_MS = 30_000;

export interface KeyPeoplePush {
  everyoneIds(): Promise<readonly string[]>;
  queue(userId: string, alert: { readonly kind: string; readonly subject: string; readonly rung: number; readonly facts: Readonly<Record<string, unknown>>; readonly href: string }): Promise<void>;
}

export interface KeyPeopleDeps extends LaneSearchDeps {
  readonly sources: () => readonly PlatformAdapter[];
  /** The handles watched, lower case, no @. */
  readonly people: readonly string[];
  readonly repo: Pick<PgKeyPeopleRepo, 'hotNames' | 'answers' | 'coinAnswers' | 'scams'>;
  /** The post question's deps (the early loop's), for step 2. Its judge null: nothing is judged here. */
  readonly scoring: Omit<ScoringDeps, 'items' | 'shadow' | 'log' | 'now' | 'mode' | 'policy' | 'meter'>;
  readonly search: CoinSearch;
  /** The coin-and-post question; null: no coin is asked and nothing is pushed. */
  readonly coinCheck: CoinPostCheckPort | null;
  readonly checks: Pick<PgCoinPostCheckRepo, 'sides' | 'record'>;
  /** Null: nothing is pushed (the rest still runs). */
  readonly push: KeyPeoplePush | null;
  readonly policy: Policy;
}

/** A key person's post the pass is following. */
interface Followed {
  readonly item: Item;
  readonly handle: string;
  pushed: boolean;
}

export interface KeyPeopleState {
  /** Where the last answered ask began. */
  since: number | null;
  readonly posts: Map<string, Followed>;
}

export const keyPeopleState = (): KeyPeopleState => ({ since: null, posts: new Map() });

export interface KeyPeopleResult {
  readonly returned: number;
  readonly followed: number;
  readonly judged: number;
  readonly asked: number;
  readonly pushed: number;
  readonly usd: number;
}

const NONE: KeyPeopleResult = { returned: 0, followed: 0, judged: 0, asked: 0, pushed: 0, usd: 0 };

/** Letters and digits only, upper case: how names are compared everywhere. Pure. */
export const compactName = (s: string): string => s.replace(/[^\p{L}\p{N}]+/gu, '').toUpperCase();

/** Whether a post is a key person's own: by one of them, not a repost, not a reply (words begin with a mention). Pure. */
export function ownKeyPost(item: Pick<Item, 'text' | 'rebroadcastOf'>, handle: string | null, people: readonly string[]): boolean {
  if (handle === null || !people.includes(handle.replace(/^@/, '').toLowerCase())) return false;
  return item.rebroadcastOf === null && !/^\s*@\w/.test(item.text);
}

/** The names a passed post is searched under: the hour's hot names, then its own first `own`, each once. Pure. */
export function searchNames(hot: readonly string[], answer: Pick<KeyPostAnswer, 'proposedName' | 'alternateNames'>, own: number): readonly string[] {
  const mine = [answer.proposedName, ...answer.alternateNames].filter((n): n is string => n !== null).slice(0, own);
  const out: string[] = [];
  for (const n of [...hot, ...mine]) {
    const c = compactName(n);
    if (c !== '' && !out.includes(c)) out.push(c);
  }
  return out;
}

/** The running bars: the saved-post push's (dollars AND trades in the last hour). */
export interface RunningBars {
  readonly minVolume1hUsd: number;
  readonly minTrades1h: number;
}

/**
 * The coins worth asking about: launchpad hits (the search keeps only those), not scams, whose last
 * hour clears the running bars, most traded first, at most `max`, one per address. Pure.
 */
export function runningCandidates(hits: readonly CoinSearchHit[], bars: RunningBars, scams: ReadonlySet<string>, max: number): readonly CoinSearchHit[] {
  const best = new Map<string, CoinSearchHit>();
  for (const h of hits) {
    if (scams.has(h.address)) continue;
    const v = h.volume1hUsd ?? null;
    const t = h.trades1h ?? null;
    if (v === null || t === null || v < bars.minVolume1hUsd || t < bars.minTrades1h) continue;
    const held = best.get(h.address);
    if (held === undefined || (held.volume1hUsd ?? 0) < v) best.set(h.address, h);
  }
  return [...best.values()].sort((a, b) => (b.volume1hUsd ?? 0) - (a.volume1hUsd ?? 0)).slice(0, Math.max(0, max));
}

/** The post's first picture a judge can look at: an image, or a video's still. Pure. */
export function postPicture(item: Pick<Item, 'media'>): string | null {
  for (const m of item.media) {
    if (!m.uri.startsWith('https://')) continue;
    if (m.kind === 'image') return m.uri;
    if (m.kind === 'video' && !/\.(mp4|m3u8|mov|webm)([?#]|$)/i.test(m.uri)) return m.uri;
  }
  return null;
}

/** The push's facts (services/notify text.ts, `keyPerson`). */
export function keyPersonFacts(f: Followed, coin: CoinSearchHit): Record<string, unknown> {
  return {
    keyPerson: true,
    symbol: coin.ticker ?? '',
    address: coin.address,
    item: String(f.item.itemId),
    author: `@${f.handle}`,
    excerpt: f.item.text.slice(0, 280),
    mcUsd: coin.marketCapUsd,
    volume1hUsd: coin.volume1hUsd ?? null,
    image: postPicture(f.item),
    logo: coin.imageUrl,
  };
}

const image = (uri: string) => ({ kind: 'image' as const, uri, width: null, height: null, durationMs: null });

/** The text source: the one that asks accounts beside a catch-all search (as the account watch's). */
const watchSource = (sources: readonly PlatformAdapter[]): PlatformAdapter | undefined =>
  sources.find((a) => a.capabilities.discovery.includes('account') && a.capabilities.discovery.includes('catchall'));

export async function keyPeoplePass(deps: KeyPeopleDeps, state: KeyPeopleState): Promise<KeyPeopleResult> {
  const p = deps.policy.feed.keyPeople;
  if (!p.on || deps.people.length === 0) return NONE;
  const source = watchSource(deps.sources());
  if (source === undefined) return NONE;
  const started = deps.now();
  const deadline = (started + p.passDeadlineMs) as Millis;
  let usd = 0;

  /* 1. Find. */
  const got: { item: Item; handle: string | null }[] = [];
  const store = async (items: readonly Item[], authors: readonly Author[], lane?: FoundLane | null): Promise<number> => {
    const handleOf = new Map(authors.map((a) => [String(a.authorKey), a.handle?.toLowerCase() ?? null]));
    for (const item of items) got.push({ item, handle: handleOf.get(String(item.authorKey)) ?? null });
    return deps.store(items, authors, lane);
  };
  const query: DiscoveryQuery = {
    mode: 'account',
    term: deps.people[0] ?? '',
    terms: deps.people,
    sinceMs: Math.max(started - p.maxWindowMs, state.since ?? started - p.everyMs) as Millis,
    untilMs: null,
    limit: deps.policy.feed.pageLimit,
    cursor: null,
  };
  const r = await laneSearch({ ...deps, store }, { adapter: source, query, lane: 'account', ledgerLane: KEY_PEOPLE_LANE, cap: p.cap, maxPages: p.maxPagesPerAsk, deadline });
  usd += r.usd;
  if (r.end === 'done' || r.end === 'pages') state.since = started;
  if (r.end === 'failed') deps.log.warn('key people: the ask failed; its minutes are asked again next pass', { err: r.error });

  for (const { item, handle } of got) {
    if (handle === null || state.posts.has(String(item.itemId)) || !ownKeyPost(item, handle, deps.people)) continue;
    if (item.postedAt !== null && started - item.postedAt > COIN_WITHIN_MS) continue;
    state.posts.set(String(item.itemId), { item, handle, pushed: false });
  }
  for (const [id, f] of state.posts) if (f.pushed || started - (f.item.postedAt ?? f.item.firstSeenAt) > COIN_WITHIN_MS) state.posts.delete(id);
  const open = [...state.posts.values()];
  if (open.length === 0) return { ...NONE, returned: r.returned, usd };

  /* 2. Judge what no answer covers yet. */
  let answers = await deps.repo.answers(open.map((f) => String(f.item.itemId)));
  const unjudged = open.filter((f) => !answers.has(String(f.item.itemId))).map((f) => f.item);
  let judged = 0;
  if (unjudged.length > 0 && deps.scoring.judge !== null) {
    const precedents = deps.scoring.precedents === undefined || deps.scoring.precedents === null ? null : { refresh: async () => ({ embedded: 0, relabelled: 0 }), forPosts: deps.scoring.precedents.forPosts };
    const res = await judgeQueue({ ...deps.scoring, precedents, shadow: null, meter: deps.meter, mode: deps.mode, policy: deps.policy, log: deps.log, now: deps.now }, unjudged, { rescoring: [], junkFit: null, kindLabel: kindLabelOf(deps.scoring.kindJudge), now: deps.now() });
    judged = res.scored + res.copied;
    usd += await charge(deps, res.spentUsd);
    answers = await deps.repo.answers(open.map((f) => String(f.item.itemId)));
  }

  /* 3 and 4. A passed post's running coin, asked and pushed. */
  const passed = open.filter((f) => {
    const a = answers.get(String(f.item.itemId));
    return a !== undefined && postScoreReason(a, deps.policy, null, a.kindLabel) === 'passes';
  });
  let asked = 0;
  let pushed = 0;
  if (passed.length > 0 && deps.coinCheck !== null) {
    const hot = (await deps.repo.hotNames(started - p.hotNames.withinMs, p.hotNames.minPosts, p.hotNames.max)).map((h) => h.name);
    for (const f of passed) {
      if (deps.now() >= deadline) break;
      const out = await coinFor(deps, f, answers.get(String(f.item.itemId))!, hot, deadline);
      asked += out.asked;
      usd += out.usd;
      if (out.coin === null) continue;
      f.pushed = await tell(deps, f, out.coin);
      if (f.pushed) pushed += 1;
    }
  }
  const result: KeyPeopleResult = { returned: r.returned, followed: open.length, judged, asked, pushed, usd };
  if (judged > 0 || asked > 0 || pushed > 0) deps.log.info('key people pass', { ...result, posts: open.map((f) => `${f.handle}:${String(f.item.itemId)}`), ms: deps.now() - started });
  return result;
}

/** Adds a spend to the step's day; returns it. Never throws: a ledger failure is logged. */
async function charge(deps: KeyPeopleDeps, usd: number): Promise<number> {
  if (deps.mode !== 'live' || usd <= 0) return usd;
  try {
    await deps.ledger.add(KEY_PEOPLE_LANE, deps.now(), usd);
  } catch (e) {
    deps.log.error('key people could not record what it spent', { usd, err: errorText(e) });
  }
  return usd;
}

/** Step 3 for one post: the most traded running coin the coin-and-post question says "yes" to, or null. */
async function coinFor(deps: KeyPeopleDeps, f: Followed, answer: KeyPostAnswer, hot: readonly string[], deadline: Millis): Promise<{ coin: CoinSearchHit | null; asked: number; usd: number }> {
  const p = deps.policy.feed.keyPeople;
  const itemId = String(f.item.itemId);
  const hits: CoinSearchHit[] = [];
  for (const name of searchNames(hot, answer, p.ownNames)) {
    if (deps.now() >= deadline) break;
    try {
      hits.push(...(await deps.search.search(name)).hits);
    } catch (e) {
      deps.log.warn('key people: a coin search failed; that name is not searched this pass', { name, err: errorText(e) });
    }
  }
  const scams = await deps.repo.scams([...new Set(hits.map((h) => h.address))]);
  const bars = deps.policy.notify.savedPost;
  const candidates = runningCandidates(hits, { minVolume1hUsd: bars.minVolume1hUsd, minTrades1h: bars.minTrades1h }, scams, p.candidates);
  if (candidates.length === 0) return { coin: null, asked: 0, usd: 0 };

  const stored = await deps.repo.coinAnswers(itemId, candidates.map((c) => c.address));
  const sides = new Map((await deps.checks.sides(candidates.filter((c) => !stored.has(c.address)).map((c) => ({ itemId, address: c.address })))).map((d) => [d.address, d] as const));
  const postPic = postPicture(f.item);
  const check = deps.coinCheck!;
  let usd = 0;
  let asked = 0;
  const said = new Map<string, SameSubjectAnswer | null>(stored);
  await Promise.all(
    candidates.filter((c) => !stored.has(c.address)).map(async (c) => {
      const held: CoinPostDue | undefined = sides.get(c.address);
      const coinPic = held?.coinPicture ?? c.imageUrl;
      const picture = held?.postPicture ?? postPic;
      /* Both pictures or no question: the question is asked on words AND pictures together. */
      if (coinPic === null || picture === null || deps.mode !== 'live') return;
      try {
        const r = await check.check(
          {
            coin: { name: held?.coinName ?? c.name, ticker: held?.coinTicker ?? c.ticker, description: held?.coinDescription ?? null, linkedText: held?.linkedText ?? null, picture: image(coinPic) },
            post: { text: f.item.text, picture: image(picture) },
          },
          { capUsd: deps.policy.budget.supplierLines.judge, spentUsd: 0, maxCalls: 1, deadline: (deps.now() + CHECK_DEADLINE_MS) as Millis },
        );
        asked += 1;
        usd += r.spend.usd;
        said.set(c.address, r.value);
        await deps.checks.record(itemId, c.address, r.value, check.promptId, check.id, r.spend.usd, deps.now());
      } catch (e) {
        if (e instanceof BudgetRefused) deps.log.warn('key people: the coin-and-post question was refused for budget', {});
        else deps.log.error('key people: the coin-and-post question failed; asked again next pass', { itemId, address: c.address, err: errorText(e) });
      }
    }),
  );
  await charge(deps, usd);
  const coin = candidates.find((c) => said.get(c.address) === 'yes') ?? null;
  deps.log.info('key people: coins asked about a post', { itemId, by: f.handle, asked: candidates.map((c) => `${c.ticker ?? '?'}:${c.address.slice(0, 6)}:${Math.round(c.volume1hUsd ?? 0)}:${said.get(c.address) ?? '-'}`), picked: coin?.address ?? null });
  return { coin, asked, usd };
}

/** Step 4: queue the push to everyone. True when it went into the queue (or the switch is off: nothing more to do for the post). */
async function tell(deps: KeyPeopleDeps, f: Followed, coin: CoinSearchHit): Promise<boolean> {
  if (!deps.policy.feed.keyPeople.push || deps.push === null || deps.mode !== 'live') return true;
  try {
    const ids = await deps.push.everyoneIds();
    const alert = { kind: 'coin_launched', subject: coin.address, rung: 0, facts: keyPersonFacts(f, coin), href: `/#/token/solana:${coin.address}` };
    for (const userId of ids) await deps.push.queue(userId, alert);
    deps.log.info('key people: pushed', { itemId: String(f.item.itemId), by: f.handle, coin: coin.address, ticker: coin.ticker, people: ids.length });
    return true;
  } catch (e) {
    deps.log.error('key people: the push was not queued; tried again next pass', { itemId: String(f.item.itemId), err: errorText(e) });
    return false;
  }
}
