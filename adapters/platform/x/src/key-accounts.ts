/**
 * THE KEY ACCOUNTS ON X: handles whose share of a post counts whatever their follower count
 * (Policy.judge.resurface.keyAccountsOn; the owner, 2026-10-26).
 *
 * To someone launching or buying a memecoin, a repost by @solana or @pumpdotfun is the moment a
 * post becomes a coin, and those accounts sit far under the 10M followers a general share needs
 * (@solana: 4.2M). On 2026-10-26 @solana reposted @CapinUK's Breakpoint video with Dandy the dog in
 * it; coins were launched on the dog within minutes, and we never showed the post.
 *
 * Here, in the X adapter, because a handle is a fact about one platform and names chains and
 * venues, which contracts/ and core/ never do. The runner asks about these accounts' shares
 * (work/resurface.ts) and the projector lets the posts they brought in onto For You without the
 * views bar (rising.ts). Lower case, no @.
 *
 * What breaks if changed carelessly: adding a general news or celebrity account. Its shares are
 * not memecoin moments, and every post it touched would skip the views bar.
 */

export const KEY_ACCOUNTS: readonly string[] = [
  'solana',
  'solanafndn',
  'pumpdotfun',
  'a1lon9',
  'aeyakovenko',
  'rajgokal',
  'superteam',
  'superteamuk',
  'jupiterexchange',
  'phantom',
  'cz_binance',
  'binance',
  'coinbase',
  'brian_armstrong',
  'base',
  'jessepollak',
  'vitalikbuterin',
];

/**
 * THE KEY PEOPLE: the key accounts that are a person, whose OWN post counts whatever its views (the
 * owner, 2026-11-24: @rajgokal's "white leather bomber", Jensen the White in a white jacket, 8k views,
 * judged a yes and kept off For You by the views bar while $JENSEN went from ~$150k to $1.1M in the
 * next twenty minutes — "we shouldve considered regardless because he is the cofounder of solana").
 * The projector lets such a post the judge said yes to onto For You without the views bar
 * (services/project key-author.ts).
 *
 * People only, never the brands: over the 14 days to 24 Nov the brand accounts' own yes posts were
 * their promotions (Breakpoint mode, a trader's PnL ad, "Swag esentials"), and those are not the
 * moment a memecoin starts. A subset of KEY_ACCOUNTS, so a person added here is a key share too.
 */
export const KEY_PEOPLE: readonly string[] = [
  'a1lon9',
  'aeyakovenko',
  'rajgokal',
  'cz_binance',
  'brian_armstrong',
  'jessepollak',
  'vitalikbuterin',
];

/**
 * THE PEOPLE WHOSE ANY POST CAN WAKE AN OLDER COIN (the owner, 2026-12-12, $Grokia: @elonmusk reposted a song by
 * six AI models at 16:57, Grok sung by a woman in it, and Grokia — a coin of Grok as a woman — went from $11K to
 * $27K the next minute and to $122K). The key people, and Elon: his posts move coins whatever they are about, so
 * he is watched here and NOT added to KEY_PEOPLE (that list's posts are judged and pushed to everyone; his 50-80
 * posts a day would be). Read by the runner's key wake (services/runner work/comeback.ts), which only tells the
 * owner. Posts, reposts, quotes and replies all count: what moved the coin is for the owner to say.
 */
export const KEY_WAKE_PEOPLE: readonly string[] = [...KEY_PEOPLE, 'elonmusk'];
