/**
 * THE ONE PUSH: A COIN JUST LAUNCHED FOR A POST YOU MAY HAVE SEEN (the owner, 2026-10-20: "i want to
 * only receive notifications if theres a coin that just launched and is running from that post and
 * idc about the coins that come after"; "people going about their day, not glued to the app").
 *
 * Every pass (Policy.notify.pipelineLoopMs) this reads the For You cards that show a coin the
 * one-coin rule PICKED (the card's `evidence.picked`, which the projector writes only in
 * Policy.oneCoin.mode 'live') and the narrative pages that show a coin, and queues `coin_launched`
 * for every profile — no star, no save — when, and only when:
 *
 *   1. it is the post's FIRST pick. The post is remembered (people.pipeline_seen, stream `launch`,
 *      `p:<item>`) the first time any pick is seen on it, pushed or not, so a hand-over to a later
 *      coin, a copycat, or the same post picked again is never news. A narrative the same (`n:<id>`).
 *   2. the coin launched at or after the post was first on For You (public.feed_post's
 *      first_shown_at; a narrative's: its earliest post on For You). This is the "we caught it
 *      early" case. Replayed on 19-20 Oct's live picks: of 16 first picks for For You posts, 6
 *      launched after the post was on For You, 4 between the post and its first showing, 6 were older
 *      than the post — those ten are the coins the owner said he does not care about.
 *      ★ EXCEPT A COIN-FIRST POST (internal.coin_first_post, 0116: For You took it by the coin-first
 *      route alone, on the judge's yes and its picked coin). There the coin always came first — it is
 *      why the post is there — so rule 2 would never push it. It is pushed on its FIRST PICK: the first
 *      coin for the post that passed the running rule (rule 1 remembers the post, so no later coin is
 *      pushed). The owner's "first coin that launched and is running" is the first to RUN, not the
 *      first to link: in the Laura case (20 Oct) a dud copycat linked Saylor's repost four seconds
 *      before $Laura launched, and a "first to link" rule would have kept $Laura from being pushed.
 *      Rules 1, 3 and 4 hold as for any post.
 *   3. the coin is still "just launched": seen within Policy.notify.launch.maxLaunchAgeMs of its launch —
 *      or, picked later, within `lateRunningMs` while its last hour clears the saved-post running bars;
 *      a late pick that is quiet leaves its post unspent, so a coin that dies and runs again is pushed
 *      when it runs (once a coin, as ever).
 *      A coin whose launch time we do not know is not pushed (we cannot say it came after).
 *   4. the coin was never pushed before (`c:<address>`), so a post and its narrative picking the
 *      same coin, or two posts picking it, is one push. The deliverer's claim is keyed by the
 *      address too, so even a second producer could not push it twice to one person.
 *
 * ★ THE STRONGEST FIRST. One pass queues its coins highest market cap first; the deliverer pushes
 * at most Policy.notify.launch.perDay a day per person (core `pacingOf`), so when a busy pass meets a
 * nearly-full day, what gets through is the biggest. A coin past the cap is still listed.
 *
 * ★ WHAT THE PUSH SAYS is facts about the world: the ticker, the post's words and who posted them,
 * its market cap when we have one (text.ts). Nothing of the rule — no buyers, no "picked".
 *
 * ★ A POST THAT STARTED A NARRATIVE (the owner, 2026-10-23: "find the posts that START the narratives
 * first, then be notified when they are coined"): when the pushed post is its narrative's starting
 * post and we had it before the coin (starting-post.ts), the same push says "$DOGZILLA launched from
 * the post that started Dogzilla" instead. The wording only: the same one push, the same rules, the
 * same daily cap — never a second push.
 *
 * ★ EXCEPT A RUNNER HAND-OVER (the owner, 2026-10-24: "I want to be notified and catch the runner
 * early", option 2 — everyone). When the post's pick moved to a later coin by the runner hand-over
 * (services/runner work/runner-handover.ts: running now at three times the first coin's hour; the
 * pick's evidence `runner_handover`) and the card shows it, that coin is pushed past rule 1, ONCE PER
 * RUNNER (`h:<item>|<coin>`, and the deliverer's claim `<item>|#runner|<coin>`): "A new coin from @X's post is
 * running: $TICKER, $45K cap". Rules 3 and 4 and the coin gate hold, the daily cap is the launch
 * push's own, and rule 2 holds without the coin-first exception: the new coin always came after.
 * Every later runner of a post is pushed once (`h:<item>|<coin>`; the owner, 2026-10-24: "notify on
 * every new runner"); rule 4 keeps a coin to one push, so a pick handed back to a coin already pushed
 * says nothing again.
 *
 * ★ AND THE CRASH SWITCH (the owner, 2026-10-26, $Marvin): when the post's held coin crashed and a
 * coin made for the post worth twice it took the pick (core one-coin.ts, the pick's evidence
 * `crash_handover`), that coin is pushed exactly as a runner hand-over is, with the same words.
 *
 * ★ AND A PVP ON A POST ALREADY PUSHED (the owner, 2026-10-31; Policy.notify.launch.switchPush, policy.v219).
 * When a post's pick moves to a coin the creators made for it (a link, or the post naming it), launched
 * after For You had the post, worth at least `minCapUsd` AND more than the post's first pushed coin, the
 * people that first push reached — and only they — are told once per post (`s:<item>`, the deliverer's
 * claim `<item>|#pvp`): "PvP on @X's post: $NEW just passed $FIRST" / "$NEW $51K, $FIRST $12K. Tap to see
 * both.", opening the post. Not a hand-over to everyone (v218 pushed it so): to anyone else the new coin
 * is one more coin, and to the people holding the first coin's push it is the news that they may be
 * on the wrong one. Both caps are the card's own reading of the race when it has one, so they are of
 * one moment; else a fresh read; a cap not read on either side sends nothing and spends nothing.
 *
 * ★ EXCEPT AN ORIGINAL BROUGHT BACK BY ITS PROMOTION'S COIN (the owner, 2026-10-24; Policy.rising
 * .promotion, services/project promotions.ts). A caller's post quoting an older viral post is never
 * shown; its coin goes to the original, and an original older than the coin-link age at the launch
 * (core `promotionMaxAgeMs`) comes back to For You only while the coin runs. Rules 1 and 2 would never
 * push it — its first For You was days ago, or the coin came before it came back — so such a post is
 * pushed past both, ONCE PER POST (`v:<item>`) and once per coin (rule 4), while the coin is at most
 * `lateRunningMs` old and its last hour clears the saved-post running bars now. A revival is read off
 * the frame For You shows now (public.rising_row): a picked coin on the card that is not the post's
 * own pick (internal.post_coin_pick, 0129) and launched more than that age after the post. Without
 * 0129's grant nothing is a revival. The coin gate holds; the wording is the launch push's own.
 *
 * ★ THE PICK, NOT THE CARD, SAYS WHEN (policy.v275, the owner 2026-11-29 after $Joe). A post whose card has not
 * shown its pick yet is read off the runner's pick itself (PICK_BEFORE_CARD_SQL), so an older post of the window is
 * pushed when the coin is picked, not when a full frame next rewrites its card. Every rule above holds unchanged; the
 * card catching up later finds the post spent. Where the owner's call would keep the pick off the card, it waits for it.
 *
 * ★ A VERY YOUNG COIN WAITS (policy.v277, young-hold.ts). A push due while its coin is under twenty minutes old is
 * held five minutes and sent only if the coin still holds half its price and 60% of its high since; else dropped
 * after half an hour. Its keys stay unspent while it waits, so each pass finds it due again; the screens below judge
 * it again at the moment it finally goes.
 *
 * ★ THREE SCREENS AT SEND TIME (policy.v263, push-screens.ts): a team-bundled launch whose creator sold at once,
 * a coin bought by recycled wallets in tiny amounts, or one our own trades put under half the card's cap is spent
 * unpushed; every push says the cap of our own trades when it is fresh, and the $8k floor reads that number. Read
 * as the push is queued, never a wait. The every-pick push passes the same screens.
 *
 * ★ WHILE CHAINWATCH IS DOWN NOTHING IS PUSHED (policy.v282, push-screens.ts `chainDown`). The screens read only what
 * chainwatch records; in its 29-hour outage of 1-2 Dec they judged nothing and six $BUFFETT copies went to everyone
 * unscreened. A due push is held, keys unspent, until our chart is live again, then judged by every screen as usual.
 *
 * ★ A LAUNCHPAD COIN ONLY (the owner, 2026-10-23: "coins that are launched from pumpfun"): a coin
 * whose stored row is not the launchpad's seen launch is not pushed (coin-gate.ts). Its keys are
 * remembered all the same, so the post's later coins never follow as a hand-over.
 *
 * ★ A TAP OPENS THE COIN'S CHART (`/#/token/solana:<mint>`), not the post (the owner, 2026-10-23:
 * "a notification that a coin launched should open that coin's token chart page"). It linked the
 * post until then, so every launch push opened For You with the post's sheet. The post is still the
 * row's card in the list: it rides in the facts as `item` (faces.ts postOfRow reads it there).
 *
 * The first look remembers every pick already shown and sends nothing, as every pipeline stream
 * does: turning this on must not push yesterday's coins. Cost: our own tables, plus the free
 * market quote coin-facts.ts already makes, only for a pass that has a coin to push.
 *
 * What breaks if changed carelessly: remembering the post only when it is pushed. Then a post
 * whose first coin launched before For You would push its hand-over coin later as if it were first.
 * And reading every post's first coin, not only a coin-first post's: then a post For You took on its
 * views would push an older coin it never caught early.
 */

import { notAdult } from './adult-posts.ts';
import { DEFAULT_POLICY, type NotifyPolicy } from '@insidor/contracts/policy.ts';
import { promotionMaxAgeMs } from '@insidor/core';

import { coinFacts, type Quotes } from './coin-facts.ts';
import { coinGate, coinGateFacts, type CoinGateFacts } from './coin-gate.ts';
import type { Db } from './deliver.ts';
import { seenKeys } from './seen.ts';
import { settledCoin } from './first-coin.ts';
import { tokenHref } from './pipeline.ts';
import { lineCoin } from './post-watch.ts';
import { startedTitle, startRows } from './starting-post.ts';
import { isRunning, lastHours } from './saved-post.ts';
import { chainDown, newestCandleMs, NO_FACTS, screenFacts, screenPush } from './push-screens.ts';
import { capMinutes, holdDecision, holdKey, holdOf, type CapMinute } from './young-hold.ts';
import { notePushed, pushedByStory, shownOf, storyChains, storyHeld, storyKey, storyNarratives, storyRoot, type ChainStep, type StoryNarrative } from './story-root.ts';
import { loadModelRows, modelPicks, modelStoryKey, recordModelPush } from './model-push.ts';

export const LAUNCH_STREAM = 'launch';
const SEEDED = '#seeded';

/** A post on For You whose card shows a picked coin, or a narrative whose page shows a coin, as the pass reads it. */
export interface Picked {
  readonly key: string;
  readonly address: string;
  readonly ticker: string;
  /** When the post (or the narrative's first post) was first on For You. */
  readonly onForYouMs: number;
  /** The coin's launch; null when unknown. */
  readonly launchedMs: number | null;
  readonly capUsd: number | null;
  /** The post the push is about: the post itself, or the narrative's first post on For You. */
  readonly itemId: string;
  readonly excerpt: string | null;
  readonly author: string | null;
  readonly image: string | null;
  readonly logo: string | null;
  /**
   * For a post For You took by the coin-first route alone (0116): the earliest-launched coin tying it,
   * null when none is known. Absent for every other post and every narrative: rule 2 holds for them.
   */
  readonly coinFirst?: { readonly firstCoinAddress: string | null };
  /** The pick on the card is the runner hand-over's (services/runner work/runner-handover.ts): pushed as "a new coin … is running". */
  readonly runner?: boolean;
  /** Its coin's last hour clears the running bars now (only read for a coin past `maxLaunchAgeMs`, and for a revival). */
  readonly runningNow?: boolean;
  /** An old original brought back to For You by its promotion's running coin (the header): pushed past rules 1 and 2, once per post. */
  readonly revival?: true;
  /**
   * A judge-no post our own model rates memeable (model-push.ts, Policy.notify.launch.modelPush): `onForYouMs` is
   * when we first held it, and the push spends its story too.
   */
  readonly model?: { readonly root: string; readonly probability: number };
}

/** The timing rule's ages: three hours as launched, and up to `lateRunningMs` while running. */
type LaunchAges = Pick<NotifyPolicy['launch'], 'maxLaunchAgeMs'> & Partial<Pick<NotifyPolicy['launch'], 'lateRunningMs'>>;

/** Young enough: within `maxLaunchAgeMs`, or past it within `lateRunningMs` while it runs. */
function youngEnough(p: Pick<Picked, 'launchedMs' | 'runningNow'>, nowMs: number, rule: LaunchAges): boolean {
  if (p.launchedMs === null) return false;
  const age = nowMs - p.launchedMs;
  return age <= rule.maxLaunchAgeMs || (rule.lateRunningMs !== undefined && age <= rule.lateRunningMs && p.runningNow === true);
}

/** A first pick that may still run inside `lateRunningMs`: its post is not spent yet, and is looked at again next pass. */
export function waitsToRun(p: Pick<Picked, 'launchedMs' | 'runningNow'>, nowMs: number, rule: LaunchAges): boolean {
  if (p.launchedMs === null || rule.lateRunningMs === undefined || p.runningNow === true) return false;
  const age = nowMs - p.launchedMs;
  return age > rule.maxLaunchAgeMs && age <= rule.lateRunningMs;
}

/** A revived original's push, remembered once per post whatever coin brought it back. */
export const revivalKey = (itemId: string): string => `v:${itemId}`;

/** A revival's timing: the coin at most `lateRunningMs` old and running now. No rule 2: the coin came first. */
export function revivalEarlyEnough(p: Pick<Picked, 'launchedMs' | 'runningNow'>, nowMs: number, rule: LaunchAges): boolean {
  return p.launchedMs !== null && rule.lateRunningMs !== undefined && nowMs - p.launchedMs <= rule.lateRunningMs && p.runningNow === true;
}

/**
 * Whether a card's picked coin is a revival (the header): not the post's own pick, and launched more
 * than the coin-link age after the post. Unknown times are not one.
 */
export function isRevival(c: { readonly launchedMs: number | null; readonly postedMs: number | null; readonly ownPick: boolean }, maxAgeMs: number = promotionMaxAgeMs(DEFAULT_POLICY)): boolean {
  return !c.ownPick && c.launchedMs !== null && c.postedMs !== null && c.launchedMs - c.postedMs > maxAgeMs;
}

/** A hand-over push, remembered once per post AND coin (the owner, 2026-10-24: "notify on every new runner"): each later runner of a post is pushed once. */
export const runnerKey = (itemId: string, address: string): string => `h:${itemId}|${address}`;
/** The deliverer's claim for a hand-over push: one per person, post and coin (0044), beside the coin's own. */
export const runnerSubject = (itemId: string, address: string): string => `${itemId}|#runner|${address}`;

/** A post's PvP alert (the header), remembered once per post whatever coin passed. */
export const pvpSwitchKey = (itemId: string): string => `s:${itemId}`;
/** The deliverer's claim for it: one per person and post. */
export const pvpSwitchSubject = (itemId: string): string => `${itemId}|#pvp`;
/** Where a tap on it lands: the post, where both coins are. */
export const postHref = (itemId: string): string => `/#/post/${encodeURIComponent(itemId)}`;

/** The post's first pushed coin, as the people it reached were told of it, and its cap now (null: not read). */
export interface FirstPushed {
  readonly address: string;
  readonly symbol: string;
  readonly capUsd: number | null;
}

/**
 * Whether a switch is a PvP alert now (the header): another coin than the one first pushed, both caps
 * read, the new one at least `minCapUsd` and strictly above the first. Pure, so its edges are tested.
 */
export function pvpSwitchDue(p: Pick<Picked, 'address' | 'capUsd'>, first: FirstPushed | undefined, minCapUsd: number): boolean {
  if (first === undefined || first.address === p.address) return false;
  if (p.capUsd === null || first.capUsd === null) return false;
  return p.capUsd >= minCapUsd && p.capUsd > first.capUsd;
}

/** A hand-over push's timing: the coin launched after the post was on For You, and is still just launched. No coin-first exception: the new coin always came after. */
export function runnerEarlyEnough(p: Pick<Picked, 'launchedMs' | 'onForYouMs' | 'runningNow'>, nowMs: number, rule: LaunchAges): boolean {
  return p.launchedMs !== null && youngEnough(p, nowMs, rule) && p.launchedMs >= p.onForYouMs;
}

/** Whether the coin is a launchpad coin by its stored row; the launch timing is rule 2's, not the gate's. */
export const onLaunchpad = (f: CoinGateFacts | undefined): boolean => {
  if (f === undefined) return false;
  const refused = coinGate(f);
  /* A scam coin is no launchpad coin to announce either (coin-gate.ts). */
  return refused !== 'not_launchpad' && refused !== 'scam';
};

/** Where a tap on the push lands: the coin's own chart (mobile shared/route.ts `token`), never the post. */
export const launchHref = (p: Pick<Picked, 'address'>): string => tokenHref(p.address);

/** Whether the push's timing rule passes: launched after For You (rule 2) or, for a coin-first post, its first pick; and just launched (rule 3). */
export function earlyEnough(p: Pick<Picked, 'address' | 'launchedMs' | 'onForYouMs' | 'coinFirst' | 'runningNow'>, nowMs: number, rule: LaunchAges): boolean {
  if (p.launchedMs === null || !youngEnough(p, nowMs, rule)) return false;
  if (p.launchedMs >= p.onForYouMs) return true;
  /* A coin-first post: its first pick is the first coin to run; rule 1 keeps it to one. */
  return p.coinFirst !== undefined;
}

/**
 * The pure step. `posts` before `narratives`: a post's own card is the better push. Returns what to
 * push, strongest first, and every key to remember (each subject seen, each coin pushed).
 */
export function launchEvents(
  posts: readonly Picked[],
  narratives: readonly Picked[],
  seen: ReadonlySet<string>,
  nowMs: number,
  rule: LaunchAges,
  runners: ReadonlyMap<string, string> = new Map(),
): { readonly due: readonly Picked[]; readonly keys: readonly string[] } {
  const due: Picked[] = [];
  const keys: string[] = [];
  const pushed = new Set<string>();
  for (const p of [...posts, ...narratives]) {
    /* ★ A revival: an old original back on For You with its promotion's running coin. Once per post, past rules 1 and 2. */
    if (p.revival === true) {
      const vk = revivalKey(p.itemId);
      if (seen.has(vk) || keys.includes(vk)) continue;
      /* Not running now: nothing spent, looked at again next pass. */
      if (!revivalEarlyEnough(p, nowMs, rule)) continue;
      keys.push(vk);
      if (!seen.has(p.key) && !keys.includes(p.key)) keys.push(p.key);
      const coin = `c:${p.address}`;
      if (seen.has(coin) || pushed.has(coin)) continue;
      pushed.add(coin);
      keys.push(coin);
      due.push(p);
      continue;
    }
    /* ★ The runner hand-over: the post's coin moved to a later coin running now. Once per post, past rule 1. */
    const rk = runnerKey(p.itemId, p.address);
    if (p.key.startsWith('p:') && runners.get(p.itemId) === p.address && !seen.has(rk) && !keys.includes(rk)) {
      keys.push(rk);
      if (!seen.has(p.key) && !keys.includes(p.key)) keys.push(p.key);
      const coin = `c:${p.address}`;
      if (!runnerEarlyEnough(p, nowMs, rule) || seen.has(coin) || pushed.has(coin)) continue;
      pushed.add(coin);
      keys.push(coin);
      due.push({ ...p, runner: true });
      continue;
    }
    if (seen.has(p.key) || keys.includes(p.key)) continue;
    const early = earlyEnough(p, nowMs, rule);
    const coin = `c:${p.address}`;
    /* ★ Picked late and quiet now: the post is not spent, so the coin is pushed if it runs before it is a day old. */
    if (!early && !seen.has(coin) && !pushed.has(coin) && (p.coinFirst !== undefined || (p.launchedMs ?? -Infinity) >= p.onForYouMs) && waitsToRun(p, nowMs, rule)) continue;
    keys.push(p.key);
    if (!early || seen.has(coin) || pushed.has(coin)) continue;
    pushed.add(coin);
    keys.push(coin);
    due.push(p);
  }
  due.sort((a, b) => (b.capUsd ?? -1) - (a.capUsd ?? -1));
  return { due, keys };
}

/**
 * ★ No push without a real cap (launch.minPushCapUsd, policy.v231). Null: send it. Otherwise the keys this
 * push would spend, to be left unspent so a later pass pushes it once a real cap is read.
 */
export function heldKeys(d: Picked, capUsd: number | null, minCapUsd: number): readonly string[] | null {
  if (capUsd !== null && capUsd >= minCapUsd) return null;
  return eventKeys(d);
}

/** Every key a push of `d` spends: left unspent while it is held, so a later pass finds it due again. */
export function eventKeys(d: Picked): readonly string[] {
  return [
    `c:${d.address}`,
    d.key,
    ...(d.revival === true ? [revivalKey(d.itemId)] : []),
    ...(d.runner === true ? [runnerKey(d.itemId, d.address)] : []),
  ];
}

/* ── the database around it ───────────────────────────────────────── */

const https = (v: unknown): string | null => (typeof v === 'string' && /^https:\/\/\S+$/.test(v) && v.length <= 2_000 ? v : null);
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);
const parse = (v: unknown): unknown => (typeof v === 'string' ? JSON.parse(v) : v);

/* For You posts of the window whose card shows a pick: the current frame's card when it has one, else the scroll's. */
const POSTS_SQL = `
  select f.item_id as "itemId", (extract(epoch from f.first_shown_at) * 1000)::float8 as "onForYouMs",
         c.p -> 'coins' as coins, c.p ->> 'excerpt' as excerpt, c.p ->> 'authorLabel' as author, c.p ->> 'thumbUrl' as image
    from public.feed_post f
    left join public.rising_row r on r.feed_id = 'fyp' and r.item_id = f.item_id
    cross join lateral (select coalesce(r.payload, f.payload) as p) c
   where f.feed_id = 'fyp' and f.withdrawn_at is null and f.first_shown_at > now() - make_interval(secs => $1::float8 / 1000)
     and c.p -> 'coins' -> 'evidence' ->> 'picked' = 'true'`;

/*
 * ★ THE PICK BEFORE THE CARD (Policy.notify.launch.pickBeforeCard, v275; the owner, 2026-11-29, of $Joe: "i want to
 * receive the push faster for coins like this"). For You posts of the window whose card does not show a pick yet, with
 * the runner's pick itself (internal.post_coin_pick). The quick frame redraws a card whose pick changed only while the
 * post is in the frame on screen (services/project for-you-lock.ts pickChanged); an older post of the two-day window
 * kept its old card until a full frame, and this push waited with it ($Joe: picked 12:50, pushed 13:16).
 * Only the case that lag costs: a coin launched after the post was on For You, which the card does not show at all yet.
 * A card already showing the coin another way (an older coin's trading line) is the card's to decide, as before: read
 * here, a pick that is no push would spend the post (rule 1) and keep its next real coin from being pushed.
 * Where the card would not show the pick, the card decides and this reads nothing: a post the owner made a coin call on
 * (his coin, "no coin", "wrong coin") and a coin he called wrong anywhere. A scam coin fails the coin gate as ever.
 */
const PICK_BEFORE_CARD_SQL = `
  select f.item_id as "itemId", (extract(epoch from f.first_shown_at) * 1000)::float8 as "onForYouMs",
         k.address, a.symbol, (extract(epoch from a.minted_at) * 1000)::float8 as "launchedMs",
         c.p ->> 'excerpt' as excerpt, c.p ->> 'authorLabel' as author, c.p ->> 'thumbUrl' as image
    from public.feed_post f
    left join public.rising_row r on r.feed_id = 'fyp' and r.item_id = f.item_id
    cross join lateral (select coalesce(r.payload, f.payload) as p) c
    join internal.post_coin_pick k on k.item_id = f.item_id and k.outcome = 'picked' and k.address is not null
    left join public.asset a on a.chain = 'solana' and a.address = k.address
   where f.feed_id = 'fyp' and f.withdrawn_at is null and f.first_shown_at > now() - make_interval(secs => $1::float8 / 1000)
     and coalesce(c.p -> 'coins' -> 'evidence' ->> 'picked', '') <> 'true'
     and coalesce(c.p -> 'coins' -> 'coin' ->> 'address', '') <> k.address
     and a.minted_at >= f.first_shown_at
     and not exists (select 1 from internal.owner_feedback o where o.item_id = f.item_id and o.subject_kind = 'coin_match')
     and not exists (select 1 from internal.owner_feedback o where o.coin_address = k.address and o.verdict = 'wrong')`;

type PickBeforeCardRow = { itemId: string; onForYouMs: number; address: string; symbol: string | null; launchedMs: number | null; excerpt: string | null; author: string | null; image: string | null };

/** The pure step: each row as the card would carry it once it shows the pick. A cap is read later, as for any card without one. */
export function pickBeforeCard(rows: readonly PickBeforeCardRow[]): readonly Picked[] {
  const seenItems = new Set<string>();
  return rows.flatMap((r) => {
    if (seenItems.has(r.itemId)) return [];
    seenItems.add(r.itemId);
    const launched = r.launchedMs === null ? null : Number(r.launchedMs);
    return [{ key: `p:${r.itemId}`, address: r.address, ticker: r.symbol ?? '', onForYouMs: Number(r.onForYouMs), launchedMs: launched !== null && Number.isFinite(launched) ? launched : null, capUsd: null, itemId: r.itemId, excerpt: text(r.excerpt), author: text(r.author), image: https(r.image), logo: null }];
  });
}

/** Those rows, or none: without the grants (0113's pick, 0054's calls) the card alone, as before v275. */
async function pickBeforeCardRows(db: Db, withinMs: number, log?: LaunchPorts['log']): Promise<readonly PickBeforeCardRow[]> {
  try {
    return await db.query<PickBeforeCardRow>(PICK_BEFORE_CARD_SQL, [withinMs]);
  } catch (e) {
    if ((e as { code?: unknown }).code !== '42501') throw e;
    log?.('launch: the pick before the card is not readable; the card alone', {});
    return [];
  }
}

/**
 * ★ THE STORY'S TIME (Policy.notify.launch.storyTiming, v293; the owner, 2026-12-04, of $Jesus). Each post's For You
 * time becomes the earliest of its story's (store 0207: the original it quotes or answers, and every quote or reply of
 * that original), so rule 2's "we had it first" counts the story, not the one post that carries the coin. Never later
 * than the post's own time: a story never makes a push harder. A post without a story row keeps its own time.
 */
export function withStoryTime(posts: readonly Picked[], storyMs: ReadonlyMap<string, number>): Picked[] {
  return posts.map((p) => {
    const s = storyMs.get(p.itemId);
    return s !== undefined && Number.isFinite(s) && s < p.onForYouMs ? { ...p, onForYouMs: s } : p;
  });
}

/** Those times, or none: before 0207 (or without its grant) each post keeps its own time, rule 2 as before v293. */
async function storyFirstShown(db: Db, itemIds: readonly string[], log?: LaunchPorts['log']): Promise<ReadonlyMap<string, number>> {
  if (itemIds.length === 0) return new Map();
  try {
    const rows = await db.query<{ item_id: string; ms: number }>(
      `select item_id, (extract(epoch from first_shown_at) * 1000)::float8 as ms from public.push_story_first_shown($1::text[])`,
      [[...new Set(itemIds)].slice(0, 1_000)],
    );
    return new Map(rows.map((r) => [r.item_id, Number(r.ms)] as const));
  } catch (e) {
    const code = (e as { code?: unknown }).code;
    if (code !== '42501' && code !== '42883') throw e;
    log?.('launch: the story times are not readable; each post its own time', {});
    return new Map();
  }
}

/*
 * Narratives on the board with a post found in the window, their page's coin, and their first post:
 * the one we found first, and when (`onForYouMs` carries that moment, rule 2's "we had it first").
 * ★ NOT ONLY THROUGH FOR YOU (the owner, 2026-10-24): $MEMEWAR ran to $94K on France vs Japan, a
 * narrative none of whose posts was ever on For You (the judge called its posts not coinable), and
 * nobody was told. A narrative the Narratives tab shows counts from when we found its first post;
 * that post's For You card, when it has one, gives the push its words and picture.
 *
 * ★ READ FROM THE COINED NARRATIVES, NOT FROM EVERY MEMBER (2026-12-09, the database at 93% CPU). It
 * asked which narratives had a post in the last two days by looking up every member's post
 * (~28k item lookups, ~165k buffers, 1.6-2.6 s a call on average and up to 15 s, three calls a
 * minute), then built a first post for each of ~250 narratives, and kept the ~11 the board shows with a
 * coin. Now the ~130 coined, observed narratives come first (story_view is ~1.3k rows), the window
 * test runs on their members only and stops at the first hit, and the author and For You card are
 * read for the one first post of each, not for every member. ~20k buffers, ~0.1 s; the rows were
 * compared with the old statement's on the live database and matched. `materialized` keeps Postgres
 * from folding the window test back into a per-member semi-join (it did: 5.5 s).
 */
const NARRATIVES_SQL = `
  with coined as materialized (
    select v.story_id, v.payload -> 'coins' as coins from public.story_view v
     where v.payload #>> '{provenance,kind}' = 'observed' and v.payload #>> '{coins,kind}' in ('one', 'several')
  ), recent as materialized (
    select c.story_id, c.coins from coined c
     where exists (select 1 from internal.narrative_member m join public.item i on i.item_id = m.item_id
                    where m.narrative_id = c.story_id and i.first_seen_at > now() - make_interval(secs => $1::float8 / 1000))
  ), first_post as (
    select distinct on (m.narrative_id) m.narrative_id, i.item_id, i.first_seen_at, i.body, i.author_key
      from recent n join internal.narrative_member m on m.narrative_id = n.story_id
      join public.item i on i.item_id = m.item_id
     where ${notAdult('m.item_id')}
     order by m.narrative_id, i.first_seen_at
  )
  select n.story_id as "storyId", n.coins, fp.item_id as "itemId", (extract(epoch from fp.first_seen_at) * 1000)::float8 as "onForYouMs",
         coalesce(f.payload ->> 'excerpt', left(fp.body, 280)) as excerpt, coalesce(f.payload ->> 'authorLabel', '@' || a.handle) as author, f.payload ->> 'thumbUrl' as image
    from first_post fp join recent n on n.story_id = fp.narrative_id
    left join public.author a on a.author_key = fp.author_key
    left join public.feed_post f on f.feed_id = 'fyp' and f.item_id = fp.item_id and f.withdrawn_at is null`;

/**
 * The posts of these For You let in by the coin-first route alone (0116), each with its first coin.
 * Empty before 0116 or before its grant: looked up first, so no failed statement is ever sent.
 */
async function coinFirstOf(db: Db, itemIds: readonly string[]): Promise<ReadonlyMap<string, string | null>> {
  if (itemIds.length === 0) return new Map();
  const present = await db.query<{ ok: boolean | null }>(
    `select case when to_regclass('internal.coin_first_post') is null then false else has_table_privilege('internal.coin_first_post', 'select') end as ok`,
  );
  if (present[0]?.ok !== true) return new Map();
  const rows = await db.query<{ item_id: string; first_coin_address: string | null }>(
    `select item_id, first_coin_address from internal.coin_first_post where item_id = any($1::text[]) and admitted_at is not null`,
    [[...itemIds]],
  );
  return new Map(rows.map((r) => [r.item_id, r.first_coin_address] as const));
}

export interface LaunchPorts {
  readonly policy: NotifyPolicy;
  readonly now: () => number;
  readonly quotes?: Quotes;
  /** Read the pick at all (Policy.oneCoin.mode 'live'); absent: from the policy in force. */
  readonly onPick?: boolean;
  /** Push the runner hand-over (Policy.runnerLink.handover on and push); absent: from the policy in force. */
  readonly runnerPush?: boolean;
  /** Push a revived original (Policy.rising.promotion on); absent: from the policy in force. */
  readonly revivals?: boolean;
  /** Where a screened-out push is said (push-screens.ts); absent in tests. */
  readonly log?: (msg: string, fields: Record<string, unknown>) => void;
  /** A coin push was queued: the pots buy it (pot.ts claimPotBuys). Only after the screens passed it; absent in tests. */
  readonly onPushed?: (c: { readonly address: string; readonly symbol: string; readonly itemId: string | null; readonly capUsd: number | null; readonly everyPickOnly: boolean }) => Promise<void>;
}

/* For You's frame now: each card with a picked coin, its first time on For You (now when it has none), and the post's own time. */
const FRAME_SQL = `
  select r.item_id as "itemId", (extract(epoch from coalesce(f.first_shown_at, now())) * 1000)::float8 as "onForYouMs",
         r.payload -> 'coins' as coins, r.payload ->> 'excerpt' as excerpt, r.payload ->> 'authorLabel' as author, r.payload ->> 'thumbUrl' as image,
         (extract(epoch from coalesce(i.posted_at, i.first_seen_at)) * 1000)::float8 as "postedMs"
    from public.rising_row r
    join public.item i on i.item_id = r.item_id
    left join public.feed_post f on f.feed_id = 'fyp' and f.item_id = r.item_id
   where r.feed_id = 'fyp' and r.payload -> 'coins' -> 'evidence' ->> 'picked' = 'true'`;

/**
 * The frame's picked cards, each post's own time, and the coins picked for each post itself — null
 * without 0129's grant on internal.post_coin_pick (looked up first): then nothing is a revival.
 */
async function frameCards(db: Db): Promise<{
  readonly rows: readonly { itemId: string; onForYouMs: number; coins: unknown; excerpt: string | null; author: string | null; image: string | null; postedMs: number }[];
  readonly postedMs: ReadonlyMap<string, number>;
  readonly ownPicks: ReadonlyMap<string, ReadonlySet<string>> | null;
}> {
  const rows = await db.query<{ itemId: string; onForYouMs: number; coins: unknown; excerpt: string | null; author: string | null; image: string | null; postedMs: number }>(FRAME_SQL);
  const postedMs = new Map(rows.map((r) => [r.itemId, Number(r.postedMs)] as const));
  const [ok] = await db.query<{ ok: boolean | null }>(
    `select case when to_regclass('internal.post_coin_pick') is null then false else has_table_privilege('internal.post_coin_pick', 'select') end as ok`,
  );
  if (ok?.ok !== true || rows.length === 0) return { rows, postedMs, ownPicks: ok?.ok === true ? new Map() : null };
  const own = new Map<string, Set<string>>();
  for (const r of await db.query<{ item_id: string; address: string }>(
    `select item_id, address from internal.post_coin_pick where item_id = any($1::text[]) and outcome = 'picked' and address is not null`,
    [rows.map((r) => r.itemId)],
  )) own.set(r.item_id, new Set([...(own.get(r.item_id) ?? []), r.address]));
  return { rows, postedMs, ownPicks: own };
}

/**
 * The posts of these whose pick the runner hand-over wrote, with the coin it went to. Empty without
 * 0129's grant on internal.post_coin_pick: looked up first, so no failed statement is ever sent.
 */
async function runnerPicks(db: Db, itemIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
  if (itemIds.length === 0) return new Map();
  const [r] = await db.query<{ ok: boolean | null }>(
    `select case when to_regclass('internal.post_coin_pick') is null then false else has_table_privilege('internal.post_coin_pick', 'select') end as ok`,
  );
  if (r?.ok !== true) return new Map();
  const rows = await db.query<{ item_id: string; address: string }>(
    `select item_id, address from internal.post_coin_pick where item_id = any($1::text[]) and outcome = 'picked' and (evidence ->> 'runner_handover' = 'true' or evidence ->> 'crash_handover' = 'true')`,
    [[...itemIds]],
  );
  return new Map(rows.map((x) => [x.item_id, x.address] as const));
}

/**
 * ★ PVP (the owner, 2026-10-26, $Marvin): the other coins made for each post that are being bought
 * with its pick right now (the pick's evidence `racing`, core coin-race.ts). The first push names
 * them, so nobody buys one coin of a PvP without knowing there is another. Empty without the grant.
 */
/**
 * ★ ANY SWITCH TO A COIN MADE FOR THE POST (the owner, 2026-10-31, "build both"). The one-coin rule moves a
 * post's pick to a rival that runs, by its ordinary hand-over or its race, but only a pick carrying
 * `runner_handover` or `crash_handover` evidence was pushed: replayed 19-31 Oct, 23 picks moved to the
 * coin that ran 2-11 minutes in and only 5 were ever pushed. These are the current picks of these posts
 * that the creators made for the post (a link from the coin, or the post naming it: the candidate's
 * `link` or `name_stated` tie). The caller tells of one only for a post already spent on another coin,
 * launched after the post was on For You, at least `switchPush.minCapUsd` and above the first pushed coin:
 * a PvP alert to whom the first push reached (the header), no longer a hand-over pushed to everyone.
 * A pick the PvP race after the push moved (`pvp_passed`, services/runner work/pvp-race.ts) is left out: its
 * pass is told by pvp-race-push.ts the minute it happens, and telling it here too would say it twice.
 */
async function madeForPostPicks(db: Db, itemIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
  if (itemIds.length === 0) return new Map();
  let rows: { item_id: string; address: string }[];
  try {
    rows = await db.query(
      `select k.item_id, k.address from internal.post_coin_pick k
         join internal.one_coin_candidate c on c.item_id = k.item_id and c.address = k.address
        where k.item_id = any($1::text[]) and k.outcome = 'picked' and k.address is not null
          and (c.evidence -> 'ties' ? 'link' or c.evidence -> 'ties' ? 'name_stated')
          and coalesce(k.evidence ->> 'pvp_passed', '') <> 'true'`,
      [[...itemIds]],
    );
  } catch (e) {
    if ((e as { code?: unknown }).code !== '42501') throw e;
    return new Map();
  }
  return new Map(rows.map((r) => [r.item_id, r.address] as const));
}

/**
 * Each post's first coin push and who it reached (people.alert: `coin_launched`, delivered 'push', the
 * post in its facts as `item`, never a PvP alert itself): the coin and its symbol from the earliest.
 */
async function firstPushes(db: Db, itemIds: readonly string[]): Promise<ReadonlyMap<string, { readonly address: string; readonly symbol: string }>> {
  if (itemIds.length === 0) return new Map();
  const rows = await db.query<{ item: string; address: string; symbol: string | null }>(
    `select distinct on (facts ->> 'item') facts ->> 'item' as item, facts ->> 'address' as address, facts ->> 'symbol' as symbol
       from people.alert
      where kind = 'coin_launched' and delivery = 'push' and facts ->> 'item' = any($1::text[])
        and facts ->> 'address' is not null and coalesce(facts ->> 'pvpSwitch', '') <> 'true' and coalesce(facts ->> 'pvpHeadsUp', '') <> 'true'
      order by facts ->> 'item', at, alert_id`,
    [[...itemIds]],
  );
  return new Map(rows.map((r) => [r.item, { address: r.address, symbol: r.symbol ?? '' }] as const));
}

/** The race's caps the card carries (`evidence.racingCoins`, services/project one-coin-cards.ts), by address. */
function cardRaceCaps(coins: unknown): ReadonlyMap<string, number> {
  const c = parse(coins) as { evidence?: { racingCoins?: unknown } } | null;
  const list = Array.isArray(c?.evidence?.racingCoins) ? c.evidence.racingCoins : [];
  return new Map(list.flatMap((x) => {
    const r = x as { address?: unknown; marketCapUsd?: { v?: unknown } } | null;
    const v = r?.marketCapUsd?.v;
    return typeof r?.address === 'string' && typeof v === 'number' && Number.isFinite(v) ? [[r.address, v] as const] : [];
  }));
}

async function pvpRivals(db: Db, itemIds: readonly string[]): Promise<ReadonlyMap<string, readonly string[]>> {
  if (itemIds.length === 0) return new Map();
  const [r] = await db.query<{ ok: boolean | null }>(
    `select case when to_regclass('internal.post_coin_pick') is null then false else has_table_privilege('internal.post_coin_pick', 'select') end as ok`,
  );
  if (r?.ok !== true) return new Map();
  const rows = await db.query<{ item_id: string; address: string; racing: unknown }>(
    `select item_id, address, evidence -> 'racing' as racing from internal.post_coin_pick where item_id = any($1::text[]) and outcome = 'picked' and evidence ? 'racing'`,
    [[...itemIds]],
  );
  return new Map(rows.flatMap((x) => {
    const all = Array.isArray(x.racing) ? x.racing.filter((a): a is string => typeof a === 'string') : [];
    const rivals = all.filter((a) => a !== x.address);
    return all.includes(x.address) && rivals.length > 0 ? [[x.item_id, rivals] as const] : [];
  }));
}

/** One pass. Returns how many alerts were queued (one per profile per coin). */
export async function checkLaunches(db: Db, ports: LaunchPorts): Promise<number> {
  if (!(ports.onPick ?? DEFAULT_POLICY.oneCoin.mode === 'live')) return 0;
  const L = ports.policy.launch;
  const postRows = await db.query<{ itemId: string; onForYouMs: number; coins: unknown; excerpt: string | null; author: string | null; image: string | null }>(POSTS_SQL, [L.postsWithinMs]);
  const asPicked = (r: { itemId: string; onForYouMs: number; coins: unknown; excerpt: string | null; author: string | null; image: string | null }): Picked[] => {
    const line = lineCoin({ coins: parse(r.coins) });
    if (line === null) return [];
    return [{ key: `p:${r.itemId}`, address: line.address, ticker: line.ticker, onForYouMs: Number(r.onForYouMs), launchedMs: line.mintedAtMs, capUsd: line.mcUsd, itemId: r.itemId, excerpt: text(r.excerpt), author: text(r.author), image: https(r.image), logo: line.imageUrl }];
  };
  /* ★ Revivals (the header): For You's frame now, with each post's own time; the ones not read above are kept only if they are revivals. */
  const frame = (ports.revivals ?? DEFAULT_POLICY.rising.promotion.on) ? await frameCards(db) : null;
  /* ★ The pick before the card (v275): a post whose card has not shown its pick yet, pushed off the pick itself. */
  const beforeCard = L.pickBeforeCard ? pickBeforeCard(await pickBeforeCardRows(db, L.postsWithinMs, ports.log)) : [];
  const fromWindow = new Set([...postRows.map((r) => r.itemId), ...beforeCard.map((p) => p.itemId)]);
  const ownPosts: Picked[] = [...postRows.flatMap(asPicked), ...beforeCard, ...(frame?.rows ?? []).filter((r) => !fromWindow.has(r.itemId)).flatMap(asPicked)];
  /* ★ The story's time (v293): rule 2 counts from when the post's story was first on For You. */
  const posts: Picked[] = L.storyTiming ? withStoryTime(ownPosts, await storyFirstShown(db, ownPosts.map((p) => p.itemId), ports.log)) : ownPosts;
  let narrativeRows: { storyId: string; coins: unknown; itemId: string; onForYouMs: number; excerpt: string | null; author: string | null; image: string | null }[] = [];
  try {
    narrativeRows = await db.query(NARRATIVES_SQL, [L.postsWithinMs]);
  } catch (e) {
    /* Before 0093's grant the narratives are not readable here: the posts alone. */
    if ((e as { code?: unknown }).code !== '42501') throw e;
  }
  const narrativeCoins = narrativeRows.flatMap((r) => {
    const coin = settledCoin(r.coins);
    return coin === null ? [] : [{ r, coin }];
  });
  /* ★ The own model's posts (model-push.ts, v311): judge-no posts rated memeable, each coin tied after we held it. */
  const M = L.modelPush;
  const modelRows = M?.on === true ? await loadModelRows(db, L.postsWithinMs, M.minMemeable, L.lateRunningMs, ports.log) : [];
  /* A narrative page's coin carries no launch time or cap: read them as every coin push does. */
  const facts = await coinFacts(db, undefined, [...new Set([...narrativeCoins.map((n) => n.coin.address), ...posts.filter((p) => p.launchedMs === null).map((p) => p.address), ...modelRows.map((r) => r.address)])]);
  /* ★ Coin-first posts: the route's record of each, for the first-coin exception to rule 2. */
  const coinFirst = await coinFirstOf(db, posts.map((p) => p.itemId));
  const withLaunch = posts.flatMap((p) => {
    const launched = p.launchedMs !== null ? p : { ...p, launchedMs: facts.get(p.address)?.mintedAtMs ?? null };
    const cf = coinFirst.get(p.itemId);
    const out: Picked = cf === undefined ? launched : { ...launched, coinFirst: { firstCoinAddress: cf } };
    const posted = frame?.postedMs.get(p.itemId);
    const revival = frame !== null && frame.ownPicks !== null && posted !== undefined
      && isRevival({ launchedMs: out.launchedMs, postedMs: posted, ownPick: frame.ownPicks.get(p.itemId)?.has(p.address) === true });
    if (revival) return [{ ...out, revival: true as const }];
    return fromWindow.has(p.itemId) ? [out] : [];
  });
  const narratives: Picked[] = narrativeCoins.map(({ r, coin }) => {
    const f = facts.get(coin.address);
    return { key: `n:${r.storyId}`, address: coin.address, ticker: coin.ticker !== '' ? coin.ticker : (f?.symbol ?? ''), onForYouMs: Number(r.onForYouMs), launchedMs: f?.mintedAtMs ?? null, capUsd: f?.mcUsd ?? null, itemId: r.itemId, excerpt: text(r.excerpt), author: text(r.author), image: https(r.image), logo: f?.logo ?? null };
  });

  const seen = await seenKeys(db, LAUNCH_STREAM);
  const remember = async (keys: readonly string[]) => {
    if (keys.length > 0) await db.query('insert into people.pipeline_seen (stream, key) select $1, unnest($2::text[]) on conflict do nothing', [LAUNCH_STREAM, [...keys]]);
  };
  if (!seen.has(SEEDED)) {
    /* The first look: every pick already shown is spent, and nothing is sent. */
    await remember([...[...withLaunch, ...narratives].flatMap((p) => [p.key, `c:${p.address}`]), SEEDED]);
    return 0;
  }
  const modelPosts: Picked[] = modelPicks(modelRows, (a) => facts.get(a)?.mcUsd ?? null, seen, new Set([...withLaunch.map((p) => p.itemId), ...fromWindow]));
  const handovers = (ports.runnerPush ?? (DEFAULT_POLICY.runnerLink.handover.on && DEFAULT_POLICY.runnerLink.handover.push)) ? await runnerPicks(db, withLaunch.map((p) => p.itemId)) : new Map<string, string>();
  const runners = handovers;
  /* ★ A PvP on a post already pushed (the header, madeForPostPicks): a post already spent, the card's coin
     a later one made for it after For You had it, big enough; told only to whom the first push reached. */
  const S = L.switchPush;
  const spent = withLaunch.filter((p) => S.on && p.key.startsWith('p:') && seen.has(p.key) && !seen.has(pvpSwitchKey(p.itemId)) && !handovers.has(p.itemId)
    && p.launchedMs !== null && p.launchedMs >= p.onForYouMs && (p.capUsd ?? 0) >= S.minCapUsd);
  const made = spent.length === 0 ? new Map<string, string>() : await madeForPostPicks(db, spent.map((p) => p.itemId));
  const switches = spent.filter((p) => made.get(p.itemId) === p.address);
  /* ★ Late picks (past maxLaunchAgeMs, inside lateRunningMs): each coin's last hour, read only for these. */
  const nowMs = ports.now();
  const late = [...withLaunch, ...modelPosts, ...narratives].filter((p) => p.launchedMs !== null && (p.revival === true || nowMs - p.launchedMs > L.maxLaunchAgeMs) && nowMs - p.launchedMs <= L.lateRunningMs);
  const hours = late.length === 0 ? new Map() : await lastHours(db, [...new Set(late.map((p) => p.address))], nowMs, DEFAULT_POLICY.market.readingFreshnessMs);
  const mark = (p: Picked): Picked => (late.includes(p) ? { ...p, runningNow: isRunning(hours.get(p.address), ports.policy.savedPost) } : p);
  const events = launchEvents([...withLaunch, ...modelPosts].map(mark), narratives.map(mark), seen, nowMs, L, runners);
  const keys = [...events.keys];
  /* ★ A launchpad coin only (coin-gate.ts). Rule 2 already keeps the timing; the coin is spent either way. */
  const gate = await coinGateFacts(db, events.due);
  const due = events.due.filter((d) => onLaunchpad(gate.get(`${d.itemId}|${d.address}`)));
  let queued = 0;
  /* ★ Held for want of a real cap (launch.minPushCapUsd): their keys stay unspent for a later pass. */
  const held = new Set<string>();
  /* ★ Chainwatch down: the screens cannot judge, so every due push waits, unspent (the header). */
  const down = due.length > 0 && chainDown(await newestCandleMs(db, ports.log), nowMs, L.screens.outageHold);
  if (down) {
    for (const d of due) for (const k of eventKeys(d)) held.add(k);
    ports.log?.('launch pushes held: chainwatch is not writing, so the screens cannot judge', { held: due.map((d) => d.ticker || d.address) });
  }
  if (due.length > 0 && !down) {
    /* The cap the push says: the card's own when it has one, else a fresh read (free). */
    const caps = await coinFacts(db, ports.quotes, due.filter((d) => d.capUsd === null).map((d) => d.address));
    /* ★ The post that started a narrative: its public title, said instead of the normal wording (starting-post.ts). */
    const starts = await startRows(db, due.map((d) => d.itemId));
    /* ★ PvP: the rivals of each first pick, with their caps (pvpRivals). */
    const rivals = await pvpRivals(db, due.filter((d) => d.runner !== true).map((d) => d.itemId));
    const rivalFacts = await coinFacts(db, ports.quotes, [...new Set([...rivals.values()].flat())]);
    /* ★ The three screens (push-screens.ts), read once for the pass's coins. */
    const screened = await screenFacts(db, due.map((d) => d.address), nowMs, L.screens, ports.log);
    /* ★ The story (story-root.ts): each post's one-subject narratives, the coins they already pushed, and the post
       the push shows — where the story started, never the coin's own promotion. */
    const ST = L.story;
    const storiesOf = ST.oneCoin || ST.root ? await storyNarratives(db, due.map((d) => d.itemId), ports.log) : new Map<string, StoryNarrative[]>();
    const byStory = pushedByStory(seen);
    const chains = ST.root ? await storyChains(db, [...due.map((d) => d.itemId), ...[...storiesOf.values()].flat().filter((w) => w.wide).map((w) => w.firstItemId)], ports.log) : new Map<string, ChainStep[]>();
    /* ★ A very young coin waits a few minutes and goes only if it held up (young-hold.ts): its holds, and its trade minutes since. */
    const holds = new Map(due.map((d) => [d.address, holdOf(seen, d.address)] as const));
    const heldSince = [...holds.values()].flatMap((h) => (h === null ? [] : [h.atMs]));
    const sinceHold = heldSince.length === 0 ? new Map<string, CapMinute[]>() : await capMinutes(db, due.filter((d) => holds.get(d.address) !== null).map((d) => d.address), Math.min(...heldSince) - 120_000, ports.log);
    for (const d of due) {
      const stories = (storiesOf.get(d.itemId) ?? []).map((w) => w.narrativeId);
      const c = caps.get(d.address);
      const symbol = d.ticker !== '' ? d.ticker : (c?.symbol ?? '');
      if (ST.oneCoin && storyHeld(stories, symbol, d.address, byStory)) {
        /* Spent unpushed: its story already told everyone of a coin of this name (a copycat). */
        ports.log?.('launch push held: its story already pushed a coin of this name', { address: d.address, symbol, item: d.itemId, narratives: stories });
        continue;
      }
      const card = d.capUsd ?? c?.mcUsd ?? null;
      const screen = screenPush(screened.get(d.address) ?? NO_FACTS, card, nowMs, L.screens);
      if (screen.refused !== null) {
        /* Spent unpushed, as the coin gate's refusals are: its keys are remembered below. */
        ports.log?.('launch push screened out', { address: d.address, symbol: d.ticker, item: d.itemId, why: screen.refused, cardCapUsd: card, tradeCapUsd: screened.get(d.address)?.tradeCapUsd ?? null, lastTradeCapUsd: screened.get(d.address)?.lastTradeCapUsd ?? null, readingCapUsd: screened.get(d.address)?.readingCapUsd ?? null, poolUsd: screened.get(d.address)?.poolUsd ?? null, buys1h: screened.get(d.address)?.buys1h ?? null });
        continue;
      }
      const capUsd = screen.capUsd;
      const hold = heldKeys(d, capUsd, L.minPushCapUsd);
      if (hold !== null) {
        for (const k of hold) held.add(k);
        continue;
      }
      const noted = holds.get(d.address) ?? null;
      const minutes: readonly CapMinute[] = noted === null
        ? (screened.get(d.address)?.minutes ?? []).flatMap((m) => (m.capSol == null || m.capSol <= 0 ? [] : [{ t: m.t, capSol: m.capSol }]))
        : sinceHold.get(d.address) ?? [];
      const young = holdDecision(L.youngHold, d.launchedMs, noted, minutes, nowMs);
      if (young.kind === 'start' || young.kind === 'wait') {
        for (const k of eventKeys(d)) held.add(k);
        if (young.kind === 'start') {
          keys.push(holdKey(d.address, young.hold));
          ports.log?.('launch push held: a young coin waits to show it holds up', { address: d.address, symbol: d.ticker, item: d.itemId, ageMin: d.launchedMs === null ? null : Math.round((nowMs - d.launchedMs) / 60_000), capSol: young.hold.capSol });
        }
        continue;
      }
      if (young.kind === 'drop') {
        /* Spent unpushed, as a screen's refusal is: its keys are remembered below. */
        ports.log?.('launch push dropped: the young coin fell while held', { address: d.address, symbol: d.ticker, item: d.itemId, heldCapSol: noted?.capSol ?? null, capSol: young.capSol, highSol: young.highSol });
        continue;
      }
      const firstId = (storiesOf.get(d.itemId) ?? []).filter((w) => w.wide).map((w) => w.firstItemId)[0];
      const firstStep = firstId === undefined ? null : (chains.get(firstId) ?? []).find((x) => x.hop === 0) ?? null;
      const root = ST.root ? storyRoot(chains.get(d.itemId) ?? [], firstStep, d.address, symbol, ST.maxHops) : null;
      const shown = root === null || root.itemId === d.itemId ? null : shownOf(root, d.image);
      const f: Record<string, unknown> = {
        symbol,
        address: d.address,
        excerpt: shown?.excerpt ?? d.excerpt,
        author: shown?.author ?? d.author,
        mcUsd: capUsd,
        image: shown?.image ?? d.image,
        logo: d.logo ?? c?.logo ?? null,
        item: shown?.itemId ?? d.itemId,
      };
      const started = startedTitle(starts.get(d.itemId), d.launchedMs);
      const pvp = d.runner === true ? undefined : rivals.get(d.itemId);
      if (d.runner === true) f['runner'] = true;
      else if (pvp !== undefined) f['pvp'] = pvp.map((a) => ({ symbol: rivalFacts.get(a)?.symbol ?? '', mcUsd: rivalFacts.get(a)?.mcUsd ?? null }));
      else if (started !== null) f['started'] = started;
      /* Strongest first: one statement per coin, so queue order is cap order. */
      const rows = await db.query<{ n: number }>(
        `with q as (insert into people.alert_queue (user_id, kind, subject, rung, facts, href) select user_id, 'coin_launched', $1, 0, $2, $3 from people.profile returning 1) select count(*)::int as n from q`,
        /* ★ Every coin push opens the coin it names, a PvP one too (the owner, 2026-12-13: a $Punch PvP tap opened the
           post, whose coin was the other $Punch, never the $765K one the push was about). The rival is on that page. */
        [d.runner === true ? runnerSubject(d.itemId, d.address) : d.address, JSON.stringify(f), launchHref(d)],
      );
      queued += rows[0]?.n ?? 0;
      /* ★ The story remembers the coin it pushed (story-root.ts), this pass's later pushes included. */
      if (symbol !== '') for (const n of stories) keys.push(storyKey(n, symbol, d.address));
      notePushed(byStory, stories, symbol, d.address);
      /* ★ A model push spends its story and keeps its post on For You while it is news (0225). */
      if (d.model !== undefined) {
        keys.push(modelStoryKey(d.model.root));
        await recordModelPush(db, d.itemId, d.address, d.model.probability);
      }
      /* ★ The pot buys what was just pushed, screened exactly as the push was. */
      await ports.onPushed?.({ address: d.address, symbol: String(f['symbol'] ?? ''), itemId: d.itemId, capUsd, everyPickOnly: false });
    }
  }
  queued += await queuePvpSwitches(db, ports, switches, [...postRows, ...(frame?.rows ?? [])], S.minCapUsd);
  await remember(keys.filter((k) => !held.has(k)));
  return queued;
}

/* ── every pick, opt-in (Policy.notify.launch.everyPick) ─────────────────────────────────── */

/** The stream every pick remembers its coins in: one push per coin, ever. */
export const PICK_STREAM = 'pick';
export const pickKey = (address: string): string => `k:${address}`;

/** A post's current pick as the pass reads it. */
export interface PickRow {
  readonly itemId: string;
  readonly address: string;
  readonly launchedMs: number | null;
  readonly symbol: string | null;
  readonly excerpt: string | null;
  readonly author: string | null;
}

/**
 * The pure step of every pick: each coin not pushed before, launched at most `maxLaunchAgeMs` ago, once
 * (the first post that picked it carries the words). A coin with no launch time is not pushed.
 */
export function picksDue(rows: readonly PickRow[], seen: ReadonlySet<string>, nowMs: number, maxLaunchAgeMs: number): readonly PickRow[] {
  const out: PickRow[] = [];
  const taken = new Set<string>();
  for (const r of rows) {
    if (r.launchedMs === null || nowMs - r.launchedMs > maxLaunchAgeMs) continue;
    if (seen.has(pickKey(r.address)) || taken.has(r.address)) continue;
    taken.add(r.address);
    out.push(r);
  }
  return out;
}

/* The posts' current picks of coins launched in the window, with the words a push needs. */
const PICKS_SQL = `
  select k.item_id as "itemId", k.address, (extract(epoch from coalesce(a.minted_at, a.first_seen_at)) * 1000)::float8 as "launchedMs",
         a.symbol, left(i.body, 280) as excerpt, case when au.handle is null then null else '@' || au.handle end as author
    from internal.post_coin_pick k
    join public.asset a on a.chain = 'solana' and a.address = k.address
    join public.item i on i.item_id = k.item_id
    left join public.author au on au.author_key = i.author_key
   where k.outcome = 'picked' and k.address is not null and ${notAdult('k.item_id')}
     and k.updated_at > now() - make_interval(secs => $1::float8 / 1000)
     and coalesce(a.minted_at, a.first_seen_at) > now() - make_interval(secs => $1::float8 / 1000)
   order by k.updated_at`;

/**
 * ★ EVERY PICK (the header of Policy.notify.launch.everyPick): each new pick, pushed to the people who
 * switched "every pick" on and nobody else. The same gates as the one push — the launchpad, and no push
 * under `minPushCapUsd` (held unspent, pushed once it passes) — and one push per coin. A person who
 * already had the coin by the normal push is not pushed it again (the deliverer's SAME_COIN_KINDS).
 * The first look remembers every pick already made and sends nothing, as every stream does.
 */
export async function queuePicks(db: Db, ports: LaunchPorts): Promise<number> {
  const L = ports.policy.launch;
  if (!L.everyPick.on) return 0;
  const [any] = await db.query<{ n: number }>(`select count(*)::int as n from people.alert_prefs where prefs -> 'on' ->> 'everyPick' = 'true'`);
  const seen = await seenKeys(db, PICK_STREAM);
  let rows: PickRow[];
  try {
    rows = (await db.query<PickRow>(PICKS_SQL, [L.maxLaunchAgeMs])).map((r) => ({ ...r, launchedMs: r.launchedMs === null ? null : Number(r.launchedMs) }));
  } catch (e) {
    /* Without 0129's grant the picks are not readable here: nothing to push. */
    if ((e as { code?: unknown }).code !== '42501') throw e;
    return 0;
  }
  const remember = async (keys: readonly string[]) => {
    if (keys.length > 0) await db.query('insert into people.pipeline_seen (stream, key) select $1, unnest($2::text[]) on conflict do nothing', [PICK_STREAM, [...keys]]);
  };
  if (!seen.has(SEEDED)) {
    await remember([...rows.map((r) => pickKey(r.address)), SEEDED]);
    return 0;
  }
  /* Nobody asked for every pick: nothing is spent, so the first person to switch it on gets the young ones. */
  if ((any?.n ?? 0) === 0) return 0;
  const due = picksDue(rows, seen, ports.now(), L.maxLaunchAgeMs);
  if (due.length === 0) return 0;
  const gate = await coinGateFacts(db, due);
  const onPad = due.filter((d) => onLaunchpad(gate.get(`${d.itemId}|${d.address}`)));
  /* Off the launchpad: never pushed, so spent now. */
  const spent = due.filter((d) => !onPad.includes(d)).map((d) => pickKey(d.address));
  const nowMs = ports.now();
  /* ★ Chainwatch down: nothing on the pad is pushed or spent; each is screened when it is back (as the one push). */
  if (onPad.length > 0 && chainDown(await newestCandleMs(db, ports.log), nowMs, L.screens.outageHold)) {
    ports.log?.('every pick pushes held: chainwatch is not writing, so the screens cannot judge', { held: onPad.length });
    await remember(spent);
    return 0;
  }
  const caps = await coinFacts(db, ports.quotes, onPad.map((d) => d.address));
  const screened = await screenFacts(db, onPad.map((d) => d.address), nowMs, L.screens, ports.log);
  let queued = 0;
  for (const d of [...onPad].sort((a, b) => (caps.get(b.address)?.mcUsd ?? -1) - (caps.get(a.address)?.mcUsd ?? -1))) {
    const c = caps.get(d.address);
    /* ★ The same three screens as the one push (push-screens.ts): refused, spent unpushed. */
    const screen = screenPush(screened.get(d.address) ?? NO_FACTS, c?.mcUsd ?? null, nowMs, L.screens);
    if (screen.refused !== null) {
      ports.log?.('every pick push screened out', { address: d.address, item: d.itemId, why: screen.refused });
      spent.push(pickKey(d.address));
      continue;
    }
    const capUsd = screen.capUsd;
    /* Under the floor: left unspent, looked at again next pass while the coin is young. */
    if (capUsd === null || capUsd < L.minPushCapUsd) continue;
    const facts = { symbol: d.symbol ?? c?.symbol ?? '', address: d.address, excerpt: text(d.excerpt), author: text(d.author), mcUsd: capUsd, image: null, logo: c?.logo ?? null, item: d.itemId };
    const rows2 = await db.query<{ n: number }>(
      `with q as (insert into people.alert_queue (user_id, kind, subject, rung, facts, href)
         select p.user_id, 'coin_picked', $1, 0, $2::jsonb, $3 from people.alert_prefs p join people.profile pr on pr.user_id = p.user_id
          where p.prefs -> 'on' ->> 'everyPick' = 'true'
         returning 1) select count(*)::int as n from q`,
      [d.address, JSON.stringify(facts), tokenHref(d.address)],
    );
    queued += rows2[0]?.n ?? 0;
    spent.push(pickKey(d.address));
    if ((rows2[0]?.n ?? 0) > 0) await ports.onPushed?.({ address: d.address, symbol: facts.symbol, itemId: d.itemId, capUsd, everyPickOnly: true });
  }
  await remember(spent);
  return queued;
}

/**
 * The PvP alerts of one pass (the header): for each switch, the post's first push, both caps of one
 * moment (the card's race, else a fresh read), and — when the new coin is ahead — one alert to each
 * person the first push reached. A post with no first push to anyone is spent (nobody to tell, ever);
 * one whose new coin is not ahead yet is left for a later pass.
 */
async function queuePvpSwitches(db: Db, ports: LaunchPorts, switches: readonly Picked[], cards: readonly { itemId: string; coins: unknown }[], minCapUsd: number): Promise<number> {
  if (switches.length === 0) return 0;
  const firsts = await firstPushes(db, switches.map((p) => p.itemId));
  const raceOf = new Map(cards.map((r) => [r.itemId, cardRaceCaps(r.coins)] as const));
  const unread = switches.flatMap((p) => {
    const f = firsts.get(p.itemId);
    return f !== undefined && raceOf.get(p.itemId)?.get(f.address) === undefined ? [f.address] : [];
  });
  const fresh = await coinFacts(db, ports.quotes, unread);
  /* ★ Screened as every coin push is, and said at our own trades' caps (the owner, 2026-12-12): this alert ran
     unscreened beside the race's (pvp-race-push.ts), which screens. Chainwatch down: nothing judged, nothing spent. */
  const nowMs = ports.now();
  const S = ports.policy.launch.screens;
  if (chainDown(await newestCandleMs(db, ports.log), nowMs, S.outageHold)) return 0;
  const screened = await screenFacts(db, [...new Set(switches.flatMap((p) => [p.address, firsts.get(p.itemId)?.address ?? p.address]))], nowMs, S, ports.log);
  const spend: string[] = [];
  let queued = 0;
  for (const p of switches) {
    const f = firsts.get(p.itemId);
    if (f === undefined) {
      spend.push(pvpSwitchKey(p.itemId));
      continue;
    }
    const race = raceOf.get(p.itemId);
    const firstFacts = screened.get(f.address) ?? NO_FACTS;
    const first: FirstPushed = { ...f, capUsd: firstFacts.tradeCapUsd ?? firstFacts.lastTradeCapUsd ?? race?.get(f.address) ?? fresh.get(f.address)?.mcUsd ?? null };
    const card = race?.get(p.address) ?? p.capUsd;
    const screen = screenPush(screened.get(p.address) ?? NO_FACTS, card, nowMs, S);
    if (screen.refused !== null) {
      ports.log?.('pvp switch screened out', { address: p.address, item: p.itemId, why: screen.refused, capUsd: card });
      spend.push(pvpSwitchKey(p.itemId));
      continue;
    }
    const now: Picked = { ...p, capUsd: screen.capUsd };
    if (!pvpSwitchDue(now, first, minCapUsd)) continue;
    const facts = {
      pvpSwitch: true,
      symbol: now.ticker,
      address: now.address,
      mcUsd: now.capUsd,
      firstSymbol: first.symbol,
      firstAddress: first.address,
      firstMcUsd: first.capUsd,
      excerpt: now.excerpt,
      author: now.author,
      image: now.image,
      logo: now.logo,
      item: now.itemId,
    };
    /* ★ Only the people the first push reached: the post's first coin, delivered to their phone. */
    const rows = await db.query<{ n: number }>(
      `with q as (insert into people.alert_queue (user_id, kind, subject, rung, facts, href)
         select distinct user_id, 'coin_launched', $1, 0, $2::jsonb, $3 from people.alert
          where kind = 'coin_launched' and delivery = 'push' and facts ->> 'item' = $4 and facts ->> 'address' = $5
         returning 1) select count(*)::int as n from q`,
      /* Opens the coin that passed, as every coin push does (the owner, 2026-12-13). */
      [pvpSwitchSubject(now.itemId), JSON.stringify(facts), tokenHref(now.address), now.itemId, first.address],
    );
    queued += rows[0]?.n ?? 0;
    spend.push(pvpSwitchKey(p.itemId));
  }
  if (spend.length > 0) await db.query('insert into people.pipeline_seen (stream, key) select $1, unnest($2::text[]) on conflict do nothing', [LAUNCH_STREAM, spend]);
  return queued;
}
