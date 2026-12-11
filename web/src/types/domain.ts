export type PostSource = 'x' | 'tiktok'
export type Platform = PostSource
export type CatchType = 'pre' | 'launch' | 'after'

/** One reading of a views line: when (ms) and how many. Null where the reading was withheld. */
export type ViewsPoint = { t: number; v: number | null }

export type Media = {
  kind: 'image' | 'video'
  src: string
  /** The picture's own size as the source reported it; absent when it did not say. */
  size?: { width: number; height: number }
}

export type Account = {
  id: string
  name: string
  handle: string
  platform: PostSource
  followers: number | null
  hue: number
  avatar?: string
}

export type Post = {
  id: string
  accountId: string
  /** The words in English: the read service's translation when it made one, else the words as written. */
  text: string
  /** The words as written, only when `text` is a translation. */
  original?: string
  /** The language they were written in ('pt'), only when `text` is a translation; null when the service did not say. */
  translatedFrom?: string | null
  media?: Media
  postedMin: number
  views: number
  /** The post on its own site. */
  permalink?: string
  /** Our playable copy of the post's video, when there is one. */
  video?: string
  /** What the coin link says: unknown (not read for this post), none, unsure (several claim it), pending (still being checked), matched. */
  coinState: 'unknown' | 'none' | 'unsure' | 'pending' | 'matched'
  /** The post's views as read over time, oldest first. */
  points: ViewsPoint[]
  tokenId?: string
  catch?: CatchType
  leadMin?: number
  matchedMin?: number
  similar: string[]
  /** How many coins claim this post's name, as the feed counted them ("unsure"); `claimMore` when the search found more than it counted. Absent: not counted. */
  claimCount?: number
  claimMore?: boolean
  narrativeId?: string
  arrivesAt?: number
}

export type SafetyChecks = {
  top10: number | null
  devHolding: number | null
  snipers: number | null
}

export type Token = {
  id: string
  name: string
  ticker: string
  logo?: string
  hue: number
  /** A second place to load the logo from when `logo` does not answer. */
  logoAlt?: string
  ca: string
  mcap: number | null
  /** Dollars per coin, as last traded. */
  price: number | null
  change24h: number | null
  liquidity: number | null
  vol24h: number | null
  vol1h: number | null
  trades1h: number | null
  holders: number | null
  ageMin: number | null
  venue?: string
  postId?: string
  narrativeId?: string
  safety?: SafetyChecks
}

export type Coin = Token
export type CoinKind = 'matched' | 'story' | 'listed'
export type CoinStatusKind = 'matched' | 'story' | 'unverified' | 'listed'

export type Narrative = {
  id: string
  title: string
  summary: string
  postIds: string[]
  firstSeenMin: number
  /** Posts in the narrative, loaded or not. */
  postCount: number
  accountCount: number | null
  views: number | null
  viewsGained1h: number | null
  viewsGained24h: number | null
  thumb?: string
  points: ViewsPoint[]
  /** The coins tied to the narrative itself. */
  coinIds: string[]
  sources: PostSource[]
}

export type Call = {
  id: string
  postId?: string
  tokenId: string
  discoveredMin: number
  catch: CatchType
  leadMin?: number
  entryMcap: number | null
  athMcap: number | null
  multiple: number | null
}

export type Holder = {
  address: string
  pct: number | null
  label?: string
}

export type MarketTrade = {
  id: string
  side: 'buy' | 'sell'
  sol: number | null
  tokens: number | null
  mcap: number | null
  trader: string
  secAgo: number
}

export type PortfolioPosition = {
  tokenId: string
  tokens: number
  /** SOL paid for it in Insidor; null when it was not bought here, so no gain can be worked out. */
  costSol: number | null
}

export type Transaction = {
  id: string
  side: 'buy' | 'sell'
  tokenId: string
  sol: number
  tokens: number
  mcap: number
  at: number
  status: 'success' | 'failed'
  note?: string
}

export type AutoBuyScope = 'post' | 'narrative'

export type AutoBuyConfiguration = {
  id: string
  scope: AutoBuyScope
  targetId: string
  amount: number
  maxMcap: number
  tolerance: number
  createdAt: number
  paused: boolean
}

export type WatchlistKind = 'posts' | 'narratives' | 'coins'

export type NotificationKind = 'match' | 'discovery' | 'tracked' | 'trade' | 'autobuy' | 'alert'

export type Notification = {
  id: string
  kind: NotificationKind
  title: string
  body: string
  minAgo: number
  postId?: string
  tokenId?: string
  unread: boolean
}

export type UserProfile = {
  name: string
  handle: string
  handleChangedAt?: number
  bio: string
  website: string
  avatar: string
  banner: string
  joinedLabel: string
  following: number
  followers: number
}

export type UserPreferences = {
  /** SOL a one-click buy spends, and what the Buy panel starts with. */
  quickBuy: number
  quickBuyPresets: number[]
  /** Percent; sent with every trade, at most the trade service's 15% (StoreProvider `SLIPPAGE_CHOICES`). */
  slippage: number
  notifyMatches: boolean
  notifyAutobuy: boolean
  notifyViews: boolean
  instantBuy: boolean
  soundEffects: boolean
  defaultAutoBuyAmount: number
  defaultAutoBuyMaxMcap: number
  defaultAutoBuyTolerance: number
  dailyAutoBuyCap: number
  defaultFeedSource: SourceFilter
}

export type WalletState = {
  connected: boolean
  /** A returning member whose wallet is still coming back: show it loading, never "Connect wallet". */
  restoring: boolean
  /** The address is known, for reading (the session's own, or the remembered one while it comes back,
      session/session.ts `readAs`). Only `connected` allows a trade or a send. */
  readable: boolean
  name: string
  address: string
}

export type AuthPromptKind = null | 'signin' | 'wallet'
export type StreamKind = 'new' | 'unmatched' | 'matched' | 'trending' | 'mostViewed'
export type SourceFilter = 'all' | PostSource
export type PageId = 'posts' | 'narratives' | 'board' | 'watchlist' | 'wallet' | 'activity' | 'profile' | 'settings'
export type WalletTab = 'holdings' | 'autobuy' | 'history'
export type PortfolioTab = WalletTab
export type BoardViewKind = 'coins' | 'calls'
