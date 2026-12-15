/*
 * What the screens import: the live lists and the series built from them.
 * See store.ts for where the numbers come from and the rules they follow.
 */
export {
  ACCOUNTS,
  CALLS,
  NARRATIVES,
  POSTS,
  TOKENS,
  accountById,
  ensureCoin,
  ensureNarrative,
  ensurePost,
  readPostSheet,
  takePostSheet,
  getCoinDetail,
  mintedAtOf,
  getFound,
  onFound,
  foundVersion,
  getMarket,
  hydrate,
  hydrateKept,
  live,
  loadMore,
  loadMoreNarratives,
  narrativesEnded,
  narrativesLoading,
  moreEnded,
  moreLoading,
  narrativeById,
  pictureFallback,
  postById,
  refresh,
  tokenById,
  wantCaps,
  geckoDrew,
  geckoDrewAny,
  wantCapsNow,
  wantDesktopColumns,
  watchWallet,
  type CoinDetail,
  type MoreKind,
  type NarrativeList,
  type WalletRead,
} from './store'
export {
  clock,
  formatUnixClock,
  matchedReferenceLine,
  narrativeLiveline,
  sparkValues,
  TF_SECS,
  TIMEFRAMES,
  CHART_VIEWS,
  FULL_READ,
  fetchTimeframe,
  viewLabel,
  coinBars,
  viewsLiveline,
  viewsWindowSecs,
  type CoinBar,
  type ChartView,
  type Timeframe,
  type ViewsRange,
} from './series'

/** Posts older than this many minutes are off the live feed. */
export const LIVE_WINDOW_MIN = 1440

import { live as state } from './store'

/** SOL in dollars at the last read price; null when the price has not been read (shown as a dash). */
export const inUsd = (solAmount: number | null | undefined): number | null =>
  solAmount == null || state.solUsd === null ? null : solAmount * state.solUsd
export { postPictures, prepareCoin, prepareNarrative, preparePost } from './prepare'
export {
  GECKO_CREDIT,
  GECKO_CREDIT_URL,
  ensureGecko,
  getGecko,
  type GeckoCheck,
  type GeckoCreator,
  type GeckoMissing,
  type GeckoReply,
  type GeckoTrader,
  type GeckoTraders,
  type GeckoWhy,
} from './gecko'
