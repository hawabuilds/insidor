/*
 * EVERYTHING A PAGE SHOWS, READ BEFORE THE PAGE DRAWS (the owner, 2026-12-12: "each component is loading at
 * different times. Like the name appears, then the market cap loads, and then other stuff load. No, I need
 * everything to load in one go, like bang").
 *
 * Measured before this file, a coin page opened in five visible steps over 0.8 s: header, pictures, the cap,
 * the chart, the holders. Each `prepare*` here starts every read its page needs at once and resolves when the
 * last one has landed, so the page (lib/prepare.ts `usePrepared` and components/shared/Reveal.tsx) can draw
 * once, whole. The same call is made on a hover or a press of anything that opens the page (lib/prefetch.ts),
 * so by the click it has usually landed already and the page opens with no wait at all.
 *
 * Separate from store.ts because it knows which reads make up a page (the chart's first timeframe is
 * series.ts's), while store.ts only knows how to read each one.
 *
 * What breaks if changed carelessly: leave a read out and that piece draws a beat after the rest, which is the
 * very thing this file exists to stop; make one of these reject and the page waits for its time limit instead
 * of drawing (they settle, they never throw).
 */
import { FULL_READ, fetchTimeframe } from './series'
import { preloadAll, preloadCoinLogo, preloadFace, preloadMedia, preloadUrl } from '@/lib/pictures'
import { ensureGecko } from './gecko'
import { accountById, ensureCoin, ensureNarrative, ensurePost, getMarket, marketLanded, narrativeById, postById, tokenById } from './store'

/* The longest a page waits for its pictures once its words are in: a picture host slower than this does not hold the page. */
const PICTURES_MS = 1_200

const settled = (p: Promise<unknown>) => p.then(
  () => undefined,
  () => undefined,
)

/** The coin page: its about, holders and own read, CoinGecko's check and top traders (its Safety list and Top traders tab), the chart as it first opens (All, stepped up while the read comes back full), and its source post. */
export async function prepareCoin(id: string): Promise<void> {
  const coin = settled(ensureCoin(id))
  const chart = (async () => {
    /* The chart's first timeframe follows the coin's age, which the coin's own read carries. */
    if (tokenById.get(id)?.ageMin == null) await coin
    const age = tokenById.get(id)?.ageMin ?? null
    for (let step = 0; step <= 5; step++) {
      const tf = fetchTimeframe('all', age, step)
      await settled(marketLanded(id, tf))
      const m = getMarket(id, tf)
      /* The same rule CoinChart.tsx steps All up by: a full read means older history, one size coarser. */
      if (m === undefined || m.readCandles < FULL_READ || tf === '1D') break
    }
  })()
  /* The logo starts at once when the coin is known, else as soon as its read names the picture. */
  const logo = tokenById.get(id)?.logo ? preloadCoinLogo(tokenById.get(id)) : coin.then(() => preloadCoinLogo(tokenById.get(id)))
  /* The trades list under the chart is the one-minute read's (coinService.getRecentTrades): read beside the chart. */
  const trades = settled(marketLanded(id, '1m'))
  /* CoinGecko's part of the Safety list and the Top traders tab: read beside the rest so the list draws with every row
     in place. A slow CoinGecko does not hold the page past usePrepared's limit; its rows then say they are reading. */
  const gecko = ensureGecko(id)
  await Promise.all([coin, chart, trades, gecko])
  const postId = tokenById.get(id)?.postId
  if (postId) await settled(ensurePost(postId))
  await preloadAll([logo, ...postPictures(postId)], PICTURES_MS)
}

/** What a post shows at the top of a page: its picture and its poster's face. */
export function postPictures(postId: string | null | undefined): Promise<unknown>[] {
  const post = postId ? postById.get(postId) : undefined
  if (!post) return []
  return [preloadMedia(post.media), preloadFace(accountById.get(post.accountId))]
}

/** A post's sheet and, when it names one, its coin's own read. */
export async function preparePost(id: string): Promise<void> {
  /* A coin this session has no name for is read beside the post's sheet, not after it: the drawer shows its name and
     cap with the post. A coin already known (its card was on screen) is not read again; its cap is the live one. */
  const unknown = (t: string | null | undefined): t is string => Boolean(t) && !tokenById.get(t as string)?.ticker
  const before = postById.get(id)?.tokenId
  await Promise.all([settled(ensurePost(id)), unknown(before) ? settled(ensureCoin(before)) : null])
  const after = postById.get(id)?.tokenId
  if (after !== before && unknown(after)) await settled(ensureCoin(after))
  await preloadAll([...postPictures(id), after ? preloadCoinLogo(tokenById.get(after)) : Promise.resolve()], PICTURES_MS)
}

/** A narrative's sheet and page. */
export async function prepareNarrative(id: string): Promise<void> {
  await settled(ensureNarrative(id))
  const n = narrativeById.get(id)
  if (!n) return
  /* The top of the page: its picture, its first coins and the first posts in view with their posters' faces. */
  const posts = n.postIds.slice(0, 6)
  await preloadAll(
    [preloadUrl(n.thumb), ...n.coinIds.slice(0, 3).map((c) => preloadCoinLogo(tokenById.get(c))), ...posts.flatMap((p) => postPictures(p))],
    PICTURES_MS,
  )
}
