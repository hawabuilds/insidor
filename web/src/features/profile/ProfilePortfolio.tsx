/*
 * A PROFILE'S CATCHES, and the rank card above them while ranks are shown: the coins a wallet
 * holds, from the read service's reads of that wallet (session/people.ts `fetchPortfolio` and
 * `fetchCatches`). My own profile and anyone else's draw this same component, so the two can
 * never disagree about the same wallet.
 *
 * THE LIST IS THE DESIGNER'S CATCHES FEED (the owner, 2026-12-08: "i like the feed of catches"):
 * the post a coin came from, then the coin with what it has made. It is filled only with what
 * the services know. A catch is a coin this wallet holds that was bought in Insidor, or that was
 * on For You before it was minted, or one bought in Insidor and since sold (the owner, 2026-12-10:
 * "i dont want the catches post to leave after i sell"; `fetchSold`, listed after the held ones
 * and marked Sold, with the profit the sale made). The post is the one our push showed for that coin and only that
 * one (`pushPosts`); a coin we never pushed is not listed here: a profile lists posts, the wallet lists coins. The first version of this feed also said
 * how long after the post the buy was made; no service records that, so the row does not say it.
 *
 * ★ WHETHER A PORTFOLIO IS SHOWN IS NOT DECIDED HERE. The caller passes what the member service
 * said: shown (with the wallet), private, no wallet yet, or not read. Private draws no holdings
 * and says "Hidden" on every stat; it never draws an empty wallet, which would be a claim.
 *
 * ★ A GAIN IS A NUMBER ONLY WHERE INSIDOR MADE THE BUY. A coin caught early but bought elsewhere
 * has no cost on record, so its gain is a dash that says "Not bought here".
 *
 * What breaks if changed carelessly: a wallet that could not be read must say so. Drawing it as
 * "No catches yet" says this member caught nothing.
 */
import { useEffect, useRef, useState } from 'react'
import { ensureCoin, postById, postPictures, readPostSheet, takePostSheet } from '@/data/live'
import { preloadAll } from '@/lib/pictures'
import { read as readService } from '@/data/live/read'
import { PostHeader, PostMedia } from '@/features/posts/PostCard'
import { PostText } from '@/features/posts/PostText'
import { Avatar } from '@/components/shared/Avatar'
import { EmptyState } from '@/components/ui/Primitives'
import { coinLogoSources } from '@/lib/coinLogo'
import { multipleDown, solResult } from '@/lib/format'
import { coinService } from '@/services/coinService'
import { postService } from '@/services/postService'
import { fetchCatches, fetchPortfolio, fetchSold, type Holding, type ProfileCard } from '@/session/people'
import { useTradeTicks } from '@/session/trade-moves'
import { keptAnswer, loadNow, RankBadge, RANKS_SHOWN, ReadFailed, useLoad } from './PeopleParts'
import { RANK_NAME, rankLine } from './profileMetrics'
import { prefetchKey } from '@/lib/prefetch'

/** Wrapped SOL is the wallet's SOL, not a coin it holds. */
const WRAPPED_SOL = 'So11111111111111111111111111111111111111112'
const SHOWN_FIRST = 8
/** The most held coins whose post is looked for, so a wallet of hundreds does not become hundreds of reads. */
const ASKED_AT_MOST = 24

export function RankCard({ card }: { card: Pick<ProfileCard, 'rank' | 'rep' | 'next' | 'topOfSeason' | 'season'> }) {
  if (!RANKS_SHOWN || card.rank === null) return null
  const line = rankLine(card)
  return (
    <div className="flex items-center gap-3 rounded-card bg-surface px-4 py-3">
      <RankBadge rank={card.rank} size={36} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-14 leading-4 text-fg">{RANK_NAME[card.rank]}</span>
        {line !== null && <span className="truncate text-12 leading-4 text-fg-3">{line}</span>}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <span className="text-14 leading-4 text-fg tabular-nums">{card.rep === null ? '—' : card.rep.toLocaleString('en-US')} rep</span>
        {card.season !== null && <span className="text-12 leading-4 text-fg-3">Season {card.season.id}</span>}
      </div>
    </div>
  )
}

/** A catch's post: its id and its sheet as read, kept with the answer so a later open draws it with no read. */
type CatchPost = { id: string; sheet: unknown }

/**
 * ★ THE POST OUR PUSH SHOWED, FOR EACH COIN WE PUSHED, AND NOTHING FOR ANY OTHER (the owner, 2026-12-12: a catch "should
 * be A and no showing the other"; asked whether a coin bought before its push may show its own post until then: "b",
 * not until it is pushed). GET /coin/:id/about `storyPostId` is the push's post (0172 coin_call_alert); since 12-10 the
 * push walks back to where the story started. A push's post never changes once made, so an answer kept from an earlier
 * open is never wrong, only short of a coin pushed since. So this open's answer is the kept one plus what it read:
 * a coin not asked about this time (the wallet not read yet, a sale not listed yet) or whose read failed keeps its
 * post, and a row is never taken away by an answer that knows less.
 */
async function pushPosts(addresses: string[], before: ReadonlyMap<string, CatchPost> | null): Promise<Map<string, CatchPost>> {
  const found = new Map<string, CatchPost>(before ?? [])
  await Promise.all(
    addresses.map(async (address) => {
      try {
        const about = await readService(`/coin/solana:${encodeURIComponent(address)}/about`)
        const id = typeof about?.storyPostId === 'string' && about.storyPostId !== '' ? (about.storyPostId as string) : null
        if (id === null) return
        const sheet = await readPostSheet(id)
        if (sheet?.post?.id === id) found.set(address, { id, sheet })
        else throw new Error('post unread')
      } catch {
        /* Not read this time: what was kept for it stands. */
      }
    }),
  )
  return found
}

function CoinFace({ holding, size }: { holding: Holding; size: number }) {
  /* Every coin disc's chain (lib/coinLogo.ts), fed the wallet read's picture and the coin's logo as the rest of the app knows it. */
  const known = coinService.getById(holding.address)
  const sources = coinLogoSources(holding.address, holding.imageUrl, known?.logo, known?.logoAlt)
  const [failed, setFailed] = useState(0)
  const [, redraw] = useState(0)
  useEffect(() => setFailed(0), [holding.address])
  /* A coin this session has never read: read it once, so its own logo is known (then drawn). */
  useEffect(() => {
    if (known?.logo) return
    let on = true
    void ensureCoin(holding.address).then(() => on && redraw((n) => n + 1))
    return () => {
      on = false
    }
  }, [holding.address, known?.logo])
  const src = sources[failed]
  if (src === undefined) {
    return (
      <span aria-hidden className="inline-flex shrink-0 items-center justify-center rounded-full bg-raised text-12 text-fg-2 ring-1 ring-inset ring-line" style={{ width: size, height: size }}>
        {(holding.ticker ?? '').charAt(0).toUpperCase()}
      </span>
    )
  }
  return (
    <img
      src={src}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      draggable={false}
      onError={() => setFailed((n) => n + 1)}
      className="shrink-0 rounded-full bg-surface object-cover ring-1 ring-inset ring-line"
      style={{ width: size, height: size }}
    />
  )
}

type CatchesRead = Awaited<ReturnType<typeof fetchCatches>>
type WalletRead = Awaited<ReturnType<typeof fetchPortfolio>>
type SoldRead = Awaited<ReturnType<typeof fetchSold>>

/** The catches a profile lists from its three reads: shared by the screen and by `prepareCatches`, so both ask for the same posts. */
function catchesOf(catches: CatchesRead | undefined, holdings: WalletRead | undefined, sold: SoldRead | undefined): { held: Holding[]; soldNow: Holding[] } {
  const early = catches !== undefined && catches.kind === 'read' ? catches.early : null
  const read = holdings !== undefined && holdings.kind === 'read' ? holdings : null
  /* A catch: held, and either bought in Insidor or on For You before it was minted. */
  const heldNow = read === null ? [] : read.holdings.filter((h) => h.address !== WRAPPED_SOL && (h.gain.kind === 'known' || early?.has(h.address) === true))
  /* Sold catches: bought here and sold since, drawn as a holding with the sale's profit. A record that could not be read adds none. */
  const soldNow: Holding[] =
    read === null || sold === undefined
      ? []
      : sold
          .filter((x) => !read.holdings.some((h) => h.address === x.address))
          .map((x) => ({ address: x.address, ticker: x.ticker, name: x.name, imageUrl: null, valueUsd: { known: false, why: 'sold' }, change: { known: false, why: 'sold' }, gain: x.gain, narrative: null }))
  /* Every catch is listed, wins and losses alike, the best first (the owner, 2026-12-10): a profile
     leads with its biggest result and still shows the whole record. One with no known gain goes last. */
  const score = (h: Holding) => (h.gain.kind === 'known' ? h.gain.pct : -Infinity)
  return { held: [...heldNow, ...soldNow].sort((a, b) => score(b) - score(a)).slice(0, ASKED_AT_MOST), soldNow }
}

/**
 * ★ A PROFILE DRAWS ONCE, WHOLE (the owner, 2026-12-12: "everything loading together like bang"). Every read the
 * catches list makes, done before the profile is shown and kept where its `useLoad`s look first, so the list mounts
 * already loaded instead of filling in part by part. A read that fails is left to the screen, which says so.
 */
export async function prepareCatches(wallet: string): Promise<void> {
  const settled = <T,>(p: Promise<T>) => p.then((v) => v, () => undefined)
  const [c, w, s] = await Promise.all([
    settled(loadNow(`catches:${wallet}`, () => fetchCatches(wallet))),
    settled(loadNow(`wallet:${wallet}`, () => fetchPortfolio(wallet))),
    settled(loadNow(`sold:${wallet}`, () => fetchSold(wallet))),
  ])
  const { held } = catchesOf(c, w, s)
  if (held.length === 0) return
  const before = keptAnswer<Map<string, CatchPost>>(`catchposts:${wallet}`)
  const posts = await loadNow(`catchposts:${wallet}`, () => pushPosts(held.map((h) => h.address), before instanceof Map ? before : null))
  /* The catch posts' authors' faces are in each sheet; the shown rows' coin logos are read here too. */
  await Promise.all(held.slice(0, SHOWN_FIRST).filter((h) => posts.has(h.address) && !coinService.getById(h.address)?.logo).map((h) => ensureCoin(h.address).catch(() => {})))
  /* The first catches' pictures and their posters' faces, in the browser before the profile shows (lib/pictures.ts). */
  const shown = held.slice(0, 3).flatMap((h) => {
    const one = posts.get(h.address)
    if (!one) return []
    if (!postById.has(one.id)) takePostSheet(one.sheet)
    return postPictures(one.id)
  })
  await preloadAll(shown, 1_200)
}

export function ProfilePortfolio({
  portfolio,
  wallet,
  own,
  who,
  onOpenCoin,
  onOpenPost,
  titled = true,
}: {
  /** The member service's word; `loading` while the card itself is being read. */
  portfolio: ProfileCard['portfolio'] | 'loading'
  wallet: string | null
  own: boolean
  /** "@handle" or a name, for the line that says a portfolio is private. */
  who: string
  onOpenCoin: (address: string) => void
  onOpenPost: (postId: string) => void
  /** False where a switch above already names the list (the phone's own profile). */
  titled?: boolean
}) {
  const address = portfolio === 'shown' ? wallet : null
  const [catches, reloadCatches] = useLoad(address === null ? null : `catches:${address}`, () => fetchCatches(address ?? ''))
  const [holdings, reloadHoldings] = useLoad(address === null ? null : `wallet:${address}`, () => fetchPortfolio(address ?? ''))
  const [soldRead, reloadSold] = useLoad(address === null ? null : `sold:${address}`, () => fetchSold(address ?? ''))
  const [all, setAll] = useState(false)
  /*
   * ★ A TRADE SHOWS HERE IN SECONDS (the owner, 2026-12-11: "my profile takes a long while to update"). The lists were
   * read once when the screen opened; now they are read again a few times right after this browser trades
   * (session/trade-moves.ts, past the read service's kept answer) and whenever the tab comes back into view.
   */
  const ticks = useTradeTicks()
  const reloads = useRef({ reloadHoldings, reloadCatches, reloadSold })
  reloads.current = { reloadHoldings, reloadCatches, reloadSold }
  useEffect(() => {
    if (ticks === 0 || address === null) return
    reloads.current.reloadHoldings()
    reloads.current.reloadSold()
  }, [ticks, address])
  useEffect(() => {
    if (address === null) return
    const again = () => {
      if (document.visibilityState !== 'visible') return
      reloads.current.reloadHoldings()
      reloads.current.reloadSold()
      reloads.current.reloadCatches()
    }
    document.addEventListener('visibilitychange', again)
    return () => document.removeEventListener('visibilitychange', again)
  }, [address])

  const { held, soldNow } = catchesOf(
    catches.state === 'ready' ? catches.value : undefined,
    holdings.state === 'ready' ? holdings.value : undefined,
    soldRead.state === 'ready' ? soldRead.value : undefined,
  )
  const read = holdings.state === 'ready' && holdings.value.kind === 'read' ? holdings.value : null
  const soldSet = new Set(soldNow.map((h) => h.address))
  /* The post each catch came from, for the coins this session has no matched post for (`sourcePosts`). */
  /* Every catch asks for the post our push showed (`sourcePosts`); one this session already holds a post for is drawn at once with it meanwhile. */
  const wanted = held.map((h) => h.address)
  /*
   * Keyed by the wallet, not the coins it holds, so a buy or a sale still opens on the kept answer: the rows it knows
   * draw at once, and a newly pushed coin's row joins when this open's answer lands. Read again when the coins change.
   */
  const knownPosts = useRef<ReadonlyMap<string, CatchPost> | null>(null)
  const [posts, reloadPosts] = useLoad(address === null ? null : `catchposts:${address}`, () => pushPosts(wanted, knownPosts.current))
  /* An answer kept by an older page can hold a Map flattened to `{}`: read it as none, never call it. */
  const pushed = posts.state === 'ready' && posts.value instanceof Map ? posts.value : null
  knownPosts.current = pushed
  const wantedKey = wanted.join(',')
  const firstWanted = useRef(wantedKey)
  useEffect(() => {
    if (wantedKey === firstWanted.current) return
    firstWanted.current = wantedKey
    reloadPosts()
  }, [wantedKey, reloadPosts])
  /* Only once nothing is known yet: a kept answer is drawn at once instead. */
  const finding = wanted.length > 0 && posts.state === 'loading'
  /*
   * A CATCH IS A POST (the owner, 2026-12-08: "no coins in profile, only in wallet"), and that post is the push's
   * (above). A coin we never pushed is not listed here; the wallet is where coins are listed. A kept sheet is taken
   * only for a post this visit has not read itself, so it never writes older numbers over newer ones.
   */
  const coins = held.flatMap((h) => {
    const one = pushed?.get(h.address)
    if (one === undefined) return []
    const post = postById.get(one.id) ?? takePostSheet(one.sheet)
    return post === undefined || post.id !== one.id ? [] : [{ h, post }]
  })
  const rows = all ? coins : coins.slice(0, SHOWN_FIRST)

  return (
    <div className="flex flex-col">
      {titled && (
      <div className="flex items-center gap-2 border-b border-line px-4 py-3.5 sm:px-5 lg:px-6">
          <h2 className="text-14 font-normal leading-4 text-fg lg:font-medium">Catches</h2>
          {read !== null && !finding && <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-pill bg-raised px-1.5 text-12 leading-4 text-fg-3 tabular-nums">{coins.length}</span>}
        </div>
      )}

      {portfolio === 'loading' || (address !== null && holdings.state === 'loading') ? (
        <p className="px-5 py-8 text-center text-12 leading-4 text-fg-3">Reading the wallet</p>
      ) : portfolio === 'private' ? (
        <p className="px-5 py-8 text-center text-12 leading-4 text-fg-3">{who} keeps their portfolio private.</p>
      ) : portfolio === 'no_wallet' ? (
        <p className="px-5 py-8 text-center text-12 leading-4 text-fg-3">{own ? 'Your account has no wallet yet.' : `${who} has no wallet yet.`}</p>
      ) : portfolio === 'unread' ? (
        <p className="px-5 py-8 text-center text-12 leading-4 text-fg-3">Whether this portfolio is shown couldn&rsquo;t be read, so it isn&rsquo;t.</p>
      ) : holdings.state === 'failed' || read === null ? (
        <ReadFailed
          what="The wallet"
          onRetry={() => {
            reloadHoldings()
            reloadCatches()
          }}
        />
      ) : finding ? (
        <p className="px-5 py-8 text-center text-12 leading-4 text-fg-3">Reading the wallet</p>
      ) : coins.length === 0 ? (
        <EmptyState icon={<span aria-hidden className="text-18 leading-none">✦</span>} title="No catches yet" body={own ? 'Coins you buy from viral posts appear here.' : `Coins ${who} buys from viral posts appear here.`} />
      ) : (
        <div>
          {rows.map(({ h, post }) => {
            const author = postService.getAccountById(post.accountId)
            /* ★ EVERY ROUND ON THE COIN (the owner, 2026-12-11: "I already made profit on $TWO, I just re-entered"): sold
               before and bought back shows the whole result — what the sells made plus what is held now — not the new round alone. */
            const total = h.total ?? null
            const gain = total ?? (h.gain.kind === 'known' ? h.gain : null)
            const up = gain === null || gain.sol >= 0
            return (
              <article
                key={h.address}
                data-prefetch={prefetchKey('post', post.id)} onClick={() => onOpenPost(post.id)}
                className={`border-b border-line px-4 py-4 transition-colors duration-100 last:border-b-0 hover:bg-surface-hover sm:px-5 lg:px-6 cursor-pointer`}
              >
                <div className="flex gap-3">
                  <Avatar account={author} size={32} />
                  <div className="flex min-w-0 flex-1 flex-col gap-3">
                    <PostHeader post={post} />
                    <PostText post={post} className="ios-subhead text-pretty text-fg lg:text-12 lg:leading-4 lg:tracking-normal" />
                    <PostMedia post={post} large />
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        onOpenCoin(h.address)
                      }}
                      className="flex min-h-11 w-full items-center justify-between gap-3 pt-1 text-left transition-opacity duration-150 hover:opacity-85 lg:min-h-0"
                    >
                      <span className="inline-flex min-w-0 items-center gap-2">
                        <CoinFace holding={h} size={22} />
                        <span className="truncate text-14 font-normal leading-4 text-fg lg:font-medium">{h.ticker !== null ? `$${h.ticker}` : `${h.address.slice(0, 4)}…${h.address.slice(-4)}`}</span>
                        {soldSet.has(h.address) && <span className="shrink-0 rounded-pill bg-raised px-1.5 text-12 leading-4 text-fg-3">Sold</span>}
                      </span>
                      {gain !== null ? (
                        <span className="flex shrink-0 items-baseline gap-2.5 text-right whitespace-nowrap" title={gain.partial ? 'On the part bought in Insidor' : total !== null ? 'Every trade on this coin: what you sold plus what you hold' : undefined}>
                          {total !== null && <span className="text-12 leading-4 text-fg-3">Total</span>}
                          <span className={`text-12 leading-4 ${up ? 'text-up' : 'text-down'}`}>
                            {up ? '+' : '-'}
                            {solResult(gain.sol)} SOL
                          </span>
                          <span className={`text-14 font-normal leading-4 lg:font-medium ${up ? 'text-up' : 'text-down'}`}>{multipleDown(1 + gain.pct / 100)}</span>
                        </span>
                      ) : null}
                    </button>
                  </div>
                </div>
              </article>
            )
          })}
        </div>
      )}

      {read !== null && coins.length > rows.length && (
        <button type="button" onClick={() => setAll(true)} className="min-h-11 border-t border-line px-5 py-3 text-12 leading-4 text-fg-3 transition-colors hover:text-fg">
          Show all {coins.length}
        </button>
      )}
    </div>
  )
}
