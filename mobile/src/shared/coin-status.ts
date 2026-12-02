/**
 * THE ONE LINE AND THE ONE BUTTON A STORY GETS, from its coin link and nothing else.
 *
 * Shared by the feed, the Narratives list and the narrative page, so the rule is stated once.
 * It is the desktop app's `row-action.ts` rule (app/src/features/feed/row-action.ts) in the
 * phone app's words:
 *
 *   none     → "No coin yet"            + Create coin
 *   pending  → "—" (not searched yet)    and NO BUTTON
 *   unchecked → "Couldn't check" (a post's search failed for minutes) and NO BUTTON: never
 *               Create, since a coin may exist under the name, and never a guess
 *   one      → "1 coin"                 + Buy $TICKER, if the server says it can be traded
 *   several  → "13 coins on pump.fun"   + View coins
 *   unsure   → a line saying we cannot tell which coin is from this, and NO BUTTON
 *
 * ★ `unsure` HAS NO BUTTON, NOT A DISABLED ONE. A disabled button says "this exists but you
 * may not have it" and invites waiting. The honest render of "we do not know which coin this
 * is" is an absent affordance and a sentence. The type makes the mistake unwritable: `unsure`
 * carries no coin on the wire, so there is nothing a Buy button could be built from.
 *
 * ★ A FEED POST'S CARD IS THE ONE PLACE `unsure` HAS BUTTONS (`postCoinStatus`), and neither is
 * Buy: "See 3 coins" opens the list of coins that use the name, each opening its own page, and
 * Create, since the person may make the coin they meant. The owner's four card states:
 *
 *   one       → "$TICKER, $42K market cap" + Buy $TICKER
 *   matched   → the same line and Buy, for the post's OWN coin settled by evidence, with why
 *               as facts beneath it: "Links this post", "Same picture", "Launched 12m after";
 *               or the coin the owner confirmed for the post's story: "Coin for this story"
 *   unsure    → "3 coins use this name. We can't tell which one came from here." + See 3 coins
 *               + Create coin (never Buy on the card)
 *   none      → "No coin yet" + Create coin
 *   pending   → a dash; unchecked → "Couldn't check"; both with no button
 *
 * The narrative screens keep `coinStatus`: a narrative's unsure line has no button there.
 *
 * ★ ONE POST, ONE COIN (the owner, 2026-10-19, when the server runs it live): the card shows the
 * coin picked for the post — "Coin for this post: $TICKER, $42K market cap" + Buy — or Create.
 * The list of coins that only share the name is the owner's: an `unsure` marked `ownerList` is
 * "No coin yet" + Create for everyone else (`forViewer`), never "See N coins".
 *
 * ★ A COIN THE SERVER CANNOT QUOTE GETS NO BUTTON EITHER. `tradable` is the server's call,
 * made by asking for a quote, and this only obeys it.
 */

import type { Coin, CoinEvidence, CoinLink, PostCoinLink } from './api/index.ts';
import { formatUsd } from './format/number.ts';
import { tickerText } from './format/ticker.ts';

export type CoinAction =
  | { readonly kind: 'create' }
  | { readonly kind: 'buy'; readonly coin: Coin }
  | { readonly kind: 'view'; readonly count: number };

/** A feed card's buttons: the story actions, and the list of coins that use a post's name. */
export type PostAction = CoinAction | { readonly kind: 'see'; readonly count: number; readonly more: boolean };

export interface PostCoinStatus {
  readonly line: string;
  /** In the order they are drawn. Empty is no button at all, never a disabled one. */
  readonly actions: readonly PostAction[];
  /** For a post's own coin: why it is the post's, as facts (`evidenceFacts`). */
  readonly facts?: readonly string[];
}

export interface CoinStatus {
  readonly line: string;
  readonly action: CoinAction | null;
}

export function coinStatus(coins: PostCoinLink): CoinStatus {
  switch (coins.kind) {
    case 'none':
      return { line: 'No coin yet', action: { kind: 'create' } };
    case 'pending':
      return { line: '— still checking for a coin', action: null };
    case 'unchecked':
      return { line: "Couldn't check", action: null };
    case 'unsure':
      return { line: unsureLine(coins.claimCount, coins.more === true), action: null };
    case 'one':
    case 'matched':
      return coins.coin.tradable
        ? { line: '1 coin', action: { kind: 'buy', coin: coins.coin } }
        : { line: "1 coin, can't be traded yet", action: null };
    case 'several': {
      const venues = new Set(coins.coins.map((c) => c.venueLabel));
      const venue = venues.size === 1 ? ` on ${coins.coins[0].venueLabel}` : '';
      return { line: `${coins.coins.length} coins${venue}`, action: { kind: 'view', count: coins.coins.length } };
    }
  }
}

/**
 * The coin line as this viewer may see it: an owner-only list (`ownerList`) is "No coin yet" and
 * Create for anyone but the owner. Every other state is the same for everyone.
 */
export function forViewer(coins: PostCoinLink, owner: boolean): PostCoinLink {
  return coins.kind === 'unsure' && coins.ownerList === true && !owner ? { kind: 'none' } : coins;
}

/** "3 coins use this name…", or "10+ coins…" when the search found more than it kept. */
function unsureLine(count: number, more: boolean): string {
  if (count === 1 && !more) return "A coin uses this name. We can't tell if it came from here.";
  return `${count}${more ? '+' : ''} coins use this name. We can't tell which one came from here.`;
}

/** "See 3 coins", "See 1 coin", "See 10+ coins": the real count, and "+" when there are more. */
export function seeCoinsLabel(count: number, more: boolean): string {
  return `See ${count}${more ? '+' : ''} ${count === 1 && !more ? 'coin' : 'coins'}`;
}

/**
 * A feed post's card: its line and its buttons. The same as `coinStatus` but for `unsure`, which
 * on a post offers the list of same-named coins and Create, and for `one`, whose line is the
 * ticker and market cap (`oneCoinLine`).
 */
export function postCoinStatus(shown: PostCoinLink, owner = false): PostCoinStatus {
  const coins = forViewer(shown, owner);
  if (coins.kind === 'unsure') {
    const more = coins.more === true;
    return {
      line: unsureLine(coins.claimCount, more),
      /* No list to open when nothing is listed: Create alone, never a "See 0 coins". */
      actions: coins.claimCount > 0 ? [{ kind: 'see', count: coins.claimCount, more }, { kind: 'create' }] : [{ kind: 'create' }],
    };
  }
  const status = coinStatus(coins);
  const one = coins.kind === 'one' || coins.kind === 'matched';
  /* ★ PVP (the owner, 2026-10-26, $Marvin; "PvP" is his word for it on screen): when several coins made for the post are being bought
     together, the card says so and offers them all beside Buy, highest market cap first in the list. */
  const racing = coins.kind === 'matched' ? coins.evidence.racing ?? null : null;
  const actions: PostAction[] = status.action === null ? [] : [status.action];
  if (racing !== null) actions.push({ kind: 'see', count: racing, more: false });
  /* ★ THE POST'S TRADING COINS (the owner, 2026-10-27, "*paws at you*": "list them with see n coins
     button with highest mc one with buy button"): the highest carries Buy, "See N coins" lists them. */
  const trading = coins.kind === 'matched' ? coins.evidence.tradingCoins ?? null : null;
  if (trading !== null && racing === null) actions.push({ kind: 'see', count: trading.length, more: false });
  return {
    line: one ? `${coins.kind === 'matched' && coins.evidence.picked === true ? (racing !== null ? 'Leading: ' : 'Coin for this post: ') : ''}${oneCoinLine(coins.coin)}` : status.line,
    actions,
    ...(coins.kind === 'matched' ? { facts: [...(racing !== null ? [`PvP: ${racing} coins for this post`] : []), ...evidenceFacts(coins.evidence)] } : {}),
  };
}

/** A For You card's one row's buttons: the post's actions, and the grey "PvP +N" (N the other racing coins). */
export type CardAction = PostAction | { readonly kind: 'pvp'; readonly others: number };

/**
 * ★ A FOR YOU CARD'S ONE ROW (the owner, 2026-10-31, reports/mockups/cards-clean.html): every card ends
 * in one row at the foot of the card (no divider), the coin or a few grey words at the left and its buttons at the
 * right. No sentence and no tie line: why a coin is the post's is said in the post pop-up (PostSheet).
 *
 *   one / matched → the coin (logo, ticker, cap) + Buy; a PvP adds "PvP +N" before Buy, a post's trading
 *                   coins "See N coins"; a coin that cannot be traded says "Can't be traded yet", no Buy
 *   unsure        → "3 coins use this name" + See 3 coins (no list to open: "No coin yet" + Create coin)
 *   none          → "No coin yet" + Create coin
 *   pending       → "— still checking" and no button; unchecked → "Couldn't check" and no button
 *   several       → "13 coins on pump.fun" + View coins
 *
 * Every absence keeps its reason in short words; nothing here is a disabled button.
 */
export interface CardRow {
  /** The coin the row names; null when the row is words. */
  readonly coin: Coin | null;
  /** Short grey words: the state with no coin, or a fact about the coin ("Can't be traded yet"). */
  readonly note: string | null;
  /** In the order drawn, Buy or Create last. Empty is no button at all. */
  readonly actions: readonly CardAction[];
}

export function cardRow(shown: PostCoinLink, owner = false): CardRow {
  const coins = forViewer(shown, owner);
  switch (coins.kind) {
    case 'unsure': {
      const more = coins.more === true;
      if (coins.claimCount <= 0) return { coin: null, note: 'No coin yet', actions: [{ kind: 'create' }] };
      const one = coins.claimCount === 1 && !more;
      return { coin: null, note: `${coins.claimCount}${more ? '+' : ''} ${one ? 'coin uses' : 'coins use'} this name`, actions: [{ kind: 'see', count: coins.claimCount, more }] };
    }
    case 'one':
    case 'matched': {
      const racing = coins.kind === 'matched' ? coins.evidence.racing ?? null : null;
      const trading = coins.kind === 'matched' ? coins.evidence.tradingCoins ?? null : null;
      const actions: CardAction[] = [];
      if (racing !== null) actions.push({ kind: 'pvp', others: racing - 1 });
      else if (trading !== null) actions.push({ kind: 'see', count: trading.length, more: false });
      if (coins.coin.tradable) actions.push({ kind: 'buy', coin: coins.coin });
      return { coin: coins.coin, note: coins.coin.tradable ? null : "Can't be traded yet", actions };
    }
    case 'pending':
      return { coin: null, note: '— still checking', actions: [] };
    default: {
      const status = coinStatus(coins);
      return { coin: null, note: status.line, actions: status.action === null ? [] : [status.action] };
    }
  }
}

/** Minutes, hours or days, the way the card says a gap: "12m", "3h", "2d". */
function gap(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${Math.max(minutes, 0)}m`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}

/**
 * WHY A COIN IS THE POST'S, AS FACTS: "Links this post", "Same picture", "The poster's bio names
 * this coin" (the poster put its address in their own profile), "Launched 12m after". Only facts that hold are said; an unknown is left out, never said as a "no". A coin launched
 * before the post says so, since that is the one fact that rules it out. Never a measure of how sure.
 *
 * ★ "Coin for this story" (the owner, 2026-10-14): the owner confirmed this coin on another post
 * about the same story. Said instead of "Links this post", never with it: when the post proves
 * the coin itself, the proof is what the card says.
 *
 * ★ "Same character" (the owner, 2026-12-02, $hello's CGI man in a new scene): the post's picture was
 * said to show the same character as posts this coin was made for, and the coin is older than the post
 * (its "Launched … before" says so beside it). A fact about two pictures, never "Coin for this post".
 */
/**
 * Whether the card's coin is the post's own: always, but for the highest of the post's trading coins
 * when nothing ties it to the post (an older coin the post's coins name): its page then carries the
 * grey "not proven" line like any other coin's.
 */
export function cardCoinProven(coins: PostCoinLink): boolean {
  if (coins.kind !== 'matched' || coins.evidence.tradingCoins === undefined) return true;
  const e = coins.evidence;
  return e.picked === true || e.linksPost === true || e.samePicture === true;
}

export function evidenceFacts(e: CoinEvidence): readonly string[] {
  const out: string[] = [];
  if (e.linksPost === true) out.push('Links this post');
  else if (e.storyCoin === true) out.push('Coin for this story');
  else if (e.sameCharacter === true) out.push('Same character');
  if (e.samePicture === true) out.push('Same picture');
  if (e.posterBio === true) out.push("The poster's bio names this coin");
  if (e.launchedAfterMs !== null) out.push(e.launchedAfterMs >= 0 ? `Launched ${gap(e.launchedAfterMs)} after` : `Launched ${gap(-e.launchedAfterMs)} before`);
  return out;
}

/**
 * The line a single post's card shows for its one confident coin: the ticker, the market cap
 * when it has been read (an unread cap is left out, never "$0"), and whether it can be traded.
 */
export function oneCoinLine(coin: Coin): string {
  const cap = formatUsd(coin.marketCapUsd);
  return `${tickerText(coin.ticker)}${cap.kind === 'value' ? `, ${cap.text} market cap` : ''}${coin.tradable ? '' : ", can't be traded yet"}`;
}

/** Every coin a story has settled on, in the server's order. `unsure` has none to give. */
export function settledCoins(coins: CoinLink): readonly Coin[] {
  switch (coins.kind) {
    case 'one':
      return [coins.coin];
    case 'several':
      return coins.coins;
    default:
      return [];
  }
}
