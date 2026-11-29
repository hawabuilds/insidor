/**
 * WHERE THE PHONE APP IS, AS A VALUE.
 *
 * The hash is the router and there is no router dependency, for the reason `app/src/App.tsx`
 * gives: a handful of screens and one or two parameters between them is twenty lines, not a
 * package. Split from the shell so the parse is testable under `node --test`, which cannot
 * load a `.tsx`.
 *
 * ★ EVERY PAGE IS READ FROM THE SERVICES. `#/story/:id` is the read service's story. The old
 * `#/sample/…` pages are gone with the sample data; a saved link to one opens the feed rather
 * than sending a made-up id to the real service.
 *
 * ★ THE FEED TAB IS `alerts` IN CODE AND `#/feed` ON SCREEN. The tab people call Feed was called
 * Alerts until it was rebuilt as Trador's Feed; its route value kept the old name because `feed`
 * already means the For you screen at `#/`. Its links say `#/feed`, and every link written before
 * the rename (`#/alerts`, `#/alerts/settings`, `#/calls`, which are in pushes already on phones)
 * still opens it. The bell's list is `#/feed/notifications`; `#/feed/settings` opens that list
 * with the settings sheet up, as Trador's `?settings=1` does.
 *
 * WHAT BREAKS IF THIS IS CHANGED CARELESSLY: `hrefFor` and `parseRoute` must stay inverse.
 * The tests assert the round trip for every screen; a route that parses but cannot be built,
 * or the reverse, is a link that lands somewhere else.
 */

export type Tab = 'feed' | 'narratives' | 'search' | 'alerts' | 'portfolio';

export type Route =
  | { readonly screen: 'feed' }
  /* One post's sheet over For You (`#/post/<id>`): what a post notification opens. Closing the
     sheet goes to For You itself, so back and close both land there. */
  | { readonly screen: 'post'; readonly postId: string }
  | { readonly screen: 'narratives' }
  /* `coins`: the page opens on its Choose coin (`#/story/<id>/coins`), the Narratives card's "See N coins". */
  | { readonly screen: 'story'; readonly storyId: string; readonly coins?: true }
  | { readonly screen: 'coin'; readonly storyId: string; readonly coinId: string }
  | { readonly screen: 'search' }
  /* A coin by its own id, no narrative around it: from search, a list, or a post's coin that the
     post has not proven (`unproven`, `#/token/<id>/unproven`), which the page says in one grey line.
     `held` (`#/token/<id>/held`): opened from the person's own holdings, so it opens even on a coin
     the app keeps out of every list (the owner, 2026-11-18: a holder must reach a scam coin to sell it). */
  | { readonly screen: 'token'; readonly coinId: string; readonly unproven?: true; readonly held?: true }
  /* The Feed tab (see above), and the bell's list inside it. */
  | { readonly screen: 'alerts' }
  | { readonly screen: 'notifications' }
  | { readonly screen: 'portfolio' }
  /* How Insidor works, from the profile menu: part of the Portfolio tab. */
  | { readonly screen: 'learn' }
  /* A person, by handle or id; their followers or following. */
  | { readonly screen: 'profile'; readonly key: string }
  | { readonly screen: 'follows'; readonly key: string; readonly which: 'followers' | 'following' }
  | { readonly screen: 'leaderboard' }
  | { readonly screen: 'alert-settings' }
  /* The Portfolio menu's wallet screens: linked wallets, and importing one. */
  | { readonly screen: 'wallets' }
  | { readonly screen: 'import' }
  /* The pot (features/pot): a second wallet that buys every push, reached from the Portfolio's card. */
  | { readonly screen: 'pot' };

const FEED: Route = { screen: 'feed' };

/** Decoded once, after the split, so an id containing `/` survives as one segment. */
function segments(hash: string): readonly string[] | null {
  const path = hash.replace(/^#/, '');
  try {
    return path.split('/').filter((s) => s !== '').map(decodeURIComponent);
  } catch {
    return null;
  }
}

/** Anything unreadable lands on the feed: a malformed link is not worth an error screen. */
export function parseRoute(hash: string): Route {
  const parts = segments(hash);
  if (parts === null) return FEED;

  /* The old sample pages are gone; a saved #/sample/… link opens the feed. */
  if (parts[0] === 'sample') return FEED;
  const [head, id, sub, coinId, ...rest] = parts;

  if (head === 'story' && id !== undefined && rest.length === 0) {
    if (sub === undefined) return { screen: 'story', storyId: id };
    if (sub === 'coins' && coinId === undefined) return { screen: 'story', storyId: id, coins: true };
    if (sub === 'coin' && coinId !== undefined) return { screen: 'coin', storyId: id, coinId };
    return FEED;
  }
  if (head === 'post' && id !== undefined && sub === undefined) return { screen: 'post', postId: id };
  if (head === 'token' && id !== undefined && coinId === undefined) {
    if (sub === undefined) return { screen: 'token', coinId: id };
    if (sub === 'unproven') return { screen: 'token', coinId: id, unproven: true };
    if (sub === 'held') return { screen: 'token', coinId: id, held: true };
    return FEED;
  }
  if ((head === 'feed' || head === 'alerts') && sub === undefined) {
    if (id === undefined) return { screen: 'alerts' };
    if (id === 'settings') return { screen: 'alert-settings' };
    if (id === 'notifications') return { screen: 'notifications' };
    return FEED;
  }
  if (head === 'u' && id !== undefined && coinId === undefined) {
    if (sub === undefined) return { screen: 'profile', key: id };
    if (sub === 'followers' || sub === 'following') return { screen: 'follows', key: id, which: sub };
    return FEED;
  }
  if (id !== undefined) return FEED;

  switch (head) {
    case undefined:
      return FEED;
    case 'narratives':
    case 'search':
    case 'portfolio':
    case 'learn':
    case 'leaderboard':
    case 'wallets':
    case 'import':
    case 'pot':
      return { screen: head };
    /* The tabs' old names: a link saved before a rename still opens the tab. */
    case 'wallet':
      return { screen: 'portfolio' };
    case 'calls':
      return { screen: 'alerts' };
    case 'notifications':
      return { screen: 'notifications' };
    default:
      return FEED;
  }
}

export function hrefFor(route: Route): string {
  const enc = encodeURIComponent;
  switch (route.screen) {
    case 'feed':
      return '#/';
    case 'story':
      return `#/story/${enc(route.storyId)}${route.coins === true ? '/coins' : ''}`;
    case 'post':
      return `#/post/${enc(route.postId)}`;
    case 'coin':
      return `#/story/${enc(route.storyId)}/coin/${enc(route.coinId)}`;
    case 'token':
      return `#/token/${enc(route.coinId)}${route.unproven === true ? '/unproven' : route.held === true ? '/held' : ''}`;
    case 'profile':
      return `#/u/${enc(route.key)}`;
    case 'follows':
      return `#/u/${enc(route.key)}/${route.which}`;
    case 'alerts':
      return '#/feed';
    case 'notifications':
      return '#/feed/notifications';
    case 'alert-settings':
      return '#/feed/settings';
    default:
      return `#/${route.screen}`;
  }
}

/**
 * Which tab is lit. A narrative's page and its coin's page light Narratives: Home holds posts only
 * (the owner, 2026-10-17), so the Narratives tab is the one list a narrative belongs to. A post is Home's.
 */
export function tabOf(route: Route): Tab {
  switch (route.screen) {
    case 'story':
    case 'coin':
      return 'narratives';
    case 'post':
      return 'feed';
    case 'token':
      return 'search';
    case 'notifications':
    case 'alert-settings':
      return 'alerts';
    case 'learn':
    case 'profile':
    case 'follows':
    case 'leaderboard':
    case 'wallets':
    case 'import':
    case 'pot':
      return 'portfolio';
    default:
      return route.screen;
  }
}
