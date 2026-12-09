/**
 * THE MAKER POSTS THE COIN'S ADDRESS (Policy.feed.makerCoin; the owner, 2026-12-02, after @AbhinavXJ's
 * Jellykit). A post goes viral, people coin it, and most of those coins die — unless the person who
 * made the thing takes one up. When the maker writes the coin's address in their own post ("I'm
 * claiming fees from this coin"), that post is the moment: $Jellykit was near $50K when he posted it
 * and past $1.4M three hours later. We had his post eleven minutes after it went up and did nothing.
 *
 * Each pass (in the key people's loop, every minute):
 *
 *   1. read   the original posts first seen in the last `foundWithinMs` whose words carry a launchpad
 *             address (`addressesIn`: also an address the author broke over two lines, as he did)
 *   2. maker  its author has another, earlier post that coins linked, read at `minCoinedReach` views,
 *             at most `coinedWithinMs` before; and named at most `maxAddressesPerAuthor` addresses in
 *             the last `addressesLookbackMs` (a caller posts one a day; a maker posts one)
 *   3. coin   the keyless market search, asked the address itself: on the launchpad, `minCapUsd` and
 *             `minTrades1h` or it waits for the next pass while the post is still in the window
 *   4. about  the coin is one that linked the maker's post, or shares a name or ticker with one, or is
 *             named in this post's own words (`aboutMaker`)
 *   5. push   to everyone, as the launch push (`coin_launched`, `makerPost` in the facts), and keep
 *             the post as the coin's maker post (internal.maker_coin_post, 0218) for its token page
 *
 * ★ NO JUDGE IS ASKED. The address is in the maker's own words, so there is nothing to guess: no
 * name search, no coin-and-post question, nothing spent. That is also why the `about` rule and the
 * `maxAddressesPerAuthor` rule carry the weight: without them every coin a big account shills is pushed.
 *
 * ★ A WARNING IS NOT A CLAIM. Makers also post a copy's address to warn people off it. A post with a
 * warning word (`warns`: scam, fake, not mine…) is never pushed; the words are English only, so a
 * warning in another language is not caught — the `about` rule still holds there.
 *
 * ★ AN OLDER COIN MAY BE PUSHED HERE, as in work/key-people.ts: the coin is usually launched before
 * the maker posts it. Memory is this process's: a post decided is not looked at again; after a restart
 * the last `foundWithinMs` is looked at again and a second queue of the same coin is dropped by the
 * deliverer's claim (keyed by the coin), so a restart re-sends nothing.
 *
 * What breaks if changed carelessly: pushing on a name match alone (a coin the post does not carry),
 * or reading the address from a link or a reply's quoted text — it must be in the maker's own words.
 */

import type { Millis } from '@insidor/contracts';
import type { CoinSearch, CoinSearchHit } from '@insidor/contracts/ports/coin-search.ts';
import type { Policy } from '@insidor/contracts/policy.ts';
import type { AddressPost, MakerCoinedPost, PgMakerCoinRepo } from '@insidor/store';

import { errorText, type Logger } from '../log.ts';
import { compactName, type KeyPeoplePush } from './key-people.ts';

/** A base58 run ending in the launchpad's "pump", whole (no base58 letter either side). */
const LAUNCHPAD_ADDRESS = /(?<![1-9A-HJ-NP-Za-km-z])[1-9A-HJ-NP-Za-km-z]{28,40}pump(?![1-9A-HJ-NP-Za-km-z])/g;
/** A Solana address is 32 to 44 base58 letters. */
const MIN_ADDRESS = 32;
const MAX_ADDRESS = 44;

/**
 * The launchpad addresses in a post's words, each once, in order. Also an address broken over two
 * lines or two words ("As3rx…kif9\n4yio9…pump"), by joining each pair of neighbouring words; the
 * market search proves which are real. Pure.
 */
export function addressesIn(text: string): readonly string[] {
  const words = text.split(/\s+/).filter((w) => w !== '');
  const out: string[] = [];
  const take = (s: string) => {
    for (const m of s.matchAll(LAUNCHPAD_ADDRESS)) if (m[0].length >= MIN_ADDRESS && m[0].length <= MAX_ADDRESS && !out.includes(m[0])) out.push(m[0]);
  };
  for (let i = 0; i < words.length; i += 1) {
    take(words[i]!);
    if (i + 1 < words.length && /pump/.test(words[i + 1]!)) take(words[i]! + words[i + 1]!);
  }
  return out;
}

/** Whether a post warns people off a coin rather than claiming one (English words). Pure. */
export function warns(text: string): boolean {
  return /\b(scam|scammers?|fake|fraud|beware|phishing|impersonat\w*|rug(ged|pull)?|not (my|mine|ours|our|affiliated|associated|official|real)|do not buy|don'?t buy|no (official )?(coin|token))\b/i.test(text);
}

/**
 * Why the coin is about the maker's post, or null: it linked one of the maker's coined posts
 * ('link'); it shares a name or ticker with a coin that did ('name'); its name or ticker is written
 * in the post that carries its address ('words'). Names compared as everywhere: letters and digits,
 * upper case, at least `minChars`. Pure.
 */
export function aboutMaker(coin: Pick<CoinSearchHit, 'address' | 'name' | 'ticker'>, coined: readonly Pick<MakerCoinedPost, 'addresses' | 'names'>[], words: string, minChars = 3): 'link' | 'name' | 'words' | null {
  if (coined.some((p) => p.addresses.includes(coin.address))) return 'link';
  const own = [coin.name, coin.ticker].map((n) => compactName(n ?? '')).filter((n) => n.length >= minChars);
  if (own.length === 0) return null;
  const theirs = new Set(coined.flatMap((p) => p.names.map(compactName)));
  if (own.some((n) => theirs.has(n))) return 'name';
  const said = new Set(words.split(/[^\p{L}\p{N}$]+/u).map(compactName).filter((w) => w !== ''));
  const saidAll = compactName(words);
  return own.some((n) => said.has(n) || (n.length >= 6 && saidAll.includes(n))) ? 'words' : null;
}

/**
 * The maker's coined posts that count for this post: another post, posted before it and at most
 * `withinMs` before, read at `minReach` views or more. Pure.
 */
export function makerPosts(coined: readonly MakerCoinedPost[], post: Pick<AddressPost, 'itemId' | 'postedAt' | 'firstSeenAt'>, withinMs: number, minReach: number): readonly MakerCoinedPost[] {
  const at = post.postedAt ?? post.firstSeenAt;
  return coined.filter((p) => p.itemId !== post.itemId && p.postedAt !== null && p.postedAt < at && at - p.postedAt <= withinMs && (p.reach ?? 0) >= minReach);
}

/** The search hit for exactly this address, on the launchpad, alive by the bars; null otherwise. Pure. */
export function liveHit(hits: readonly CoinSearchHit[], address: string, minCapUsd: number, minTrades1h: number): CoinSearchHit | null {
  const mine = hits.filter((h) => h.address === address).sort((a, b) => (b.volume1hUsd ?? 0) - (a.volume1hUsd ?? 0));
  const h = mine[0];
  if (h === undefined || h.marketCapUsd === null || h.marketCapUsd < minCapUsd) return null;
  if ((h.trades1h ?? 0) < minTrades1h) return null;
  return h;
}

/** The post's first picture, as the key people's push carries one. Pure. */
const firstPicture = (media: unknown): string | null => {
  if (!Array.isArray(media)) return null;
  for (const m of media as { kind?: unknown; uri?: unknown }[]) {
    if (typeof m?.uri !== 'string' || !m.uri.startsWith('https://')) continue;
    if (m.kind === 'image') return m.uri;
    if (m.kind === 'video' && !/\.(mp4|m3u8|mov|webm)([?#]|$)/i.test(m.uri)) return m.uri;
  }
  return null;
};

/** The push's facts (services/notify text.ts, `makerPost`). Facts only: who posted the address, the coin, its market. */
export function makerFacts(post: AddressPost, coin: CoinSearchHit): Record<string, unknown> {
  return {
    makerPost: true,
    symbol: coin.ticker ?? '',
    address: coin.address,
    item: post.itemId,
    author: post.handle === null ? '' : `@${post.handle.replace(/^@/, '')}`,
    picture: post.picture,
    excerpt: post.text.slice(0, 280),
    mcUsd: coin.marketCapUsd,
    volume1hUsd: coin.volume1hUsd ?? null,
    image: firstPicture(post.media),
    logo: coin.imageUrl,
  };
}

export interface MakerCoinDeps {
  readonly repo: Pick<PgMakerCoinRepo, 'addressPosts' | 'coinedPosts' | 'authorTexts' | 'recordPost'>;
  readonly search: CoinSearch;
  /** Null: nothing is pushed (the rest still runs and logs). */
  readonly push: KeyPeoplePush | null;
  readonly policy: Policy;
  readonly mode: 'live' | 'dry';
  readonly log: Logger;
  readonly now: () => Millis;
}

export interface MakerCoinState {
  /** Posts decided (pushed, or not a maker's claim), by item id, with when they were first seen. */
  readonly decided: Map<string, number>;
}

export const makerCoinState = (): MakerCoinState => ({ decided: new Map() });

export interface MakerCoinResult {
  readonly read: number;
  readonly makers: number;
  readonly pushed: number;
}

const NONE: MakerCoinResult = { read: 0, makers: 0, pushed: 0 };

export async function makerCoinPass(deps: MakerCoinDeps, state: MakerCoinState): Promise<MakerCoinResult> {
  const p = deps.policy.feed.makerCoin;
  if (!p.on) return NONE;
  const now = deps.now();
  for (const [id, seen] of state.decided) if (now - seen > p.foundWithinMs) state.decided.delete(id);

  /* Oldest first: a pass that hits `maxPostsPerPass` leaves the newest for the next, never a post for good. */
  const posts = (await deps.repo.addressPosts(now - p.foundWithinMs, now, p.maxPostsPerPass + state.decided.size)).filter((x) => !state.decided.has(x.itemId)).slice(0, p.maxPostsPerPass);
  let makers = 0;
  let pushed = 0;
  const decide = (x: AddressPost) => state.decided.set(x.itemId, x.firstSeenAt);
  for (const post of posts) {
    const addresses = addressesIn(post.text);
    if (addresses.length === 0 || (post.postedAt !== null && now - post.postedAt > p.maxPostAgeMs) || warns(post.text)) {
      decide(post);
      continue;
    }
    const coined = makerPosts(await deps.repo.coinedPosts(post.authorKey, now - p.coinedWithinMs - p.foundWithinMs), post, p.coinedWithinMs, p.minCoinedReach);
    if (coined.length === 0) {
      decide(post);
      continue;
    }
    const named = new Set((await deps.repo.authorTexts(post.authorKey, now - p.addressesLookbackMs, p.maxPostsPerPass)).flatMap((t) => addressesIn(t)));
    for (const a of addresses) named.add(a);
    if (named.size > p.maxAddressesPerAuthor) {
      deps.log.info('maker coin: an author who names many addresses is not a maker', { itemId: post.itemId, by: post.handle, addresses: named.size });
      decide(post);
      continue;
    }
    makers += 1;
    let waiting = false;
    for (const address of addresses) {
      let hits: readonly CoinSearchHit[];
      try {
        hits = (await deps.search.search(address)).hits;
      } catch (e) {
        deps.log.warn('maker coin: the coin search failed; asked again next pass', { itemId: post.itemId, address, err: errorText(e) });
        waiting = true;
        continue;
      }
      const coin = liveHit(hits, address, p.minCapUsd, p.minTrades1h);
      if (coin === null) {
        /* Not listed yet, or under the bars: a coin a maker just named may be minutes from either. */
        waiting = true;
        continue;
      }
      const about = aboutMaker(coin, coined, post.text);
      deps.log.info('maker coin: a maker posted an address', { itemId: post.itemId, by: post.handle, address, ticker: coin.ticker, mcUsd: coin.marketCapUsd, trades1h: coin.trades1h ?? null, about, coinedPost: coined[0]?.itemId ?? null });
      if (about === null) continue;
      if (await tell(deps, post, coin)) {
        pushed += 1;
        waiting = false;
        break;
      }
      waiting = true;
    }
    /* A coin not yet listed or alive, or a failed search or queue: looked at again while still in the window. */
    if (!waiting) decide(post);
  }
  const result: MakerCoinResult = { read: posts.length, makers, pushed };
  if (makers > 0) deps.log.info('maker coin pass', { ...result, ms: deps.now() - now });
  return result;
}

/** Queue the push to everyone. True when it went into the queue (or pushing is off: nothing more to do). */
async function tell(deps: MakerCoinDeps, post: AddressPost, coin: CoinSearchHit): Promise<boolean> {
  if (!deps.policy.feed.makerCoin.push || deps.push === null || deps.mode !== 'live') return true;
  try {
    const ids = await deps.push.everyoneIds();
    const alert = { kind: 'coin_launched', subject: coin.address, rung: 0, facts: makerFacts(post, coin), href: `/#/token/solana:${coin.address}` };
    for (const userId of ids) await deps.push.queue(userId, alert);
    deps.log.info('maker coin: pushed', { itemId: post.itemId, by: post.handle, coin: coin.address, ticker: coin.ticker, mcUsd: coin.marketCapUsd, people: ids.length });
  } catch (e) {
    deps.log.error('maker coin: the push was not queued; tried again next pass', { itemId: post.itemId, err: errorText(e) });
    return false;
  }
  /* After the queue, never before: a push that failed is tried again, and only a sent one names the
     coin's post. A failed write loses the token page's post, never the push. */
  try {
    await deps.repo.recordPost(coin.address, post.itemId, deps.now());
  } catch (e) {
    deps.log.warn('maker coin: the post was not kept as the coin\'s post', { itemId: post.itemId, coin: coin.address, err: errorText(e) });
  }
  return true;
}
