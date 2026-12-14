import { useState } from 'react'
import { Play } from 'lucide-react'
import { toast } from 'sonner'
import { useLiveMcap, useLiveViews, useStore } from '@/app/providers/StoreProvider'
import { useNav } from '@/app/router'
import { Avatar, Change, CoinImage, CoinSlot } from '@/components/shared/Avatar'
import { PostViewsBadge } from '@/components/shared/PostViews'
import { BlurImage } from '@/components/ui/BlurImage'
import { PostText } from './PostText'
import { PostVideo } from './PostVideo'
import { postLink } from './postLink'
import { Button } from '@/components/ui/Button'
import { AssetIcon, PlatformIcon } from '@/components/ui/Icon'
import { LiveNum, SmoothCollapse, Tooltip } from '@/components/ui/Primitives'
import { cap, age, ago, compact, sol, usd } from '@/lib/format'
import { coinService } from '@/services/coinService'
import { postService } from '@/services/postService'
import type { Account, Post, Token } from '@/types/domain'
import { AUTO_BUY_OPEN } from '@/lib/features'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { ensurePost } from '@/data/live'
import { OwnerPostStrip } from '@/features/owner/OwnerPost'
import { useIsOwner } from '@/features/owner/ownerStore'
import { prefetchKey } from '@/lib/prefetch'

const stop = (fn: () => void) => (e: React.MouseEvent) => (e.stopPropagation(), fn())

/* `cards`: the @handle opens the account's card on hover (desktop only; a coin page's Source, the owner 2026-12-12).
   Off everywhere else, so the feed's headers are unchanged. */
export function PostHeader({ post, cards }: { post: Post; cards?: boolean }) {
  const author = postService.getAccountById(post.accountId)
  const handle = <span className="ios-footnote truncate text-fg-4 lg:text-12 lg:leading-4 lg:text-fg-5 lg:tracking-normal">@{author.handle}</span>
  return (
    <div className="flex items-center justify-between gap-2">
      <div className="flex min-w-0 items-baseline gap-1.5 whitespace-nowrap lg:items-center lg:gap-2">
        <span className="ios-subhead truncate font-normal text-fg lg:text-12 lg:leading-4 lg:tracking-normal">{author.name}</span>
        {cards ? (
          <Tooltip float card content={<AccountCard account={author} />}>
            <span className="-mx-1 min-w-0 truncate rounded-md px-1 transition-colors hover:bg-raised [&>span]:hover:text-fg">{handle}</span>
          </Tooltip>
        ) : (
          handle
        )}
        <span className="ios-footnote shrink-0 text-fg-4 lg:text-12 lg:leading-4 lg:text-fg-5 lg:tracking-normal">{ago(post.postedMin)}</span>
      </div>
      <SourceLink post={post} handle={author.handle} platform={author.platform} />
    </div>
  )
}

/* An account's card: picture, name, handle and followers. A follower count we never read is said so, never 0. */
function AccountCard({ account }: { account: Account }) {
  return (
    <span className="flex min-w-[200px] max-w-72 flex-col gap-3 p-3.5">
      <span className="flex items-center gap-2.5">
        <Avatar account={account} size={36} />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate text-14 leading-5 text-fg">{account.name}</span>
          <span className="flex items-center gap-1.5 text-12 leading-4 text-fg-3">
            <span className="truncate">@{account.handle}</span>
            <PlatformIcon platform={account.platform} className="text-fg-3" />
          </span>
        </span>
      </span>
      <span className="text-12 leading-4 text-fg-3">
        {account.followers === null ? (
          'Followers not read'
        ) : (
          <>
            <span className="text-fg tabular-nums">{compact(account.followers)}</span> followers
          </>
        )}
      </span>
    </span>
  )
}

/* The little X / TikTok mark opens this exact post on its own site. It sits inside cards that open
   our post page on click, so the click stops here; a wider tap area than the 10px mark, for phones. */
function SourceLink({ post, handle, platform }: { post: Post; handle: string; platform: 'x' | 'tiktok' }) {
  const href = postLink(post, handle)
  const site = platform === 'x' ? 'X' : 'TikTok'
  if (!href) return <PlatformIcon platform={platform} />
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Open this post on ${site}`}
      title={`Open on ${site}`}
      onClick={(e) => e.stopPropagation()}
      className="-m-2 inline-flex shrink-0 items-center justify-center p-2 text-fg-5 transition-colors hover:text-fg-2"
    >
      <PlatformIcon platform={platform} className="text-current" />
    </a>
  )
}

/*
 * A POST'S PICTURE OR VIDEO IS SHOWN WHOLE, IN ITS OWN SHAPE (the owner, 2026-12-08: videos must
 * not play "as a crop"). The phone app's rule, which is X's (mobile/src/shared/media-box.ts): the
 * box takes the media's own width-to-height shape, so nothing is cut. A wide or square one takes
 * the column's width; a tall one is held to a height and gets narrower instead, so an upright video
 * is a narrow box, never a wide box with its top and bottom cut off. The shape is the size the
 * source reported, or the picture's own once it has loaded; until either is known the box holds a
 * likely shape (upright for a video) and the picture is fitted inside it whole.
 */
const UPRIGHT = 9 / 16
const SQUARE = 1
/** The tallest a card's box may be, and the widest: X's own 510px, and the designer's column widths. */
const CARD = { tallest: 510, widest: 460 }
const CARD_DESKTOP = { tallest: 420, widest: 300 }
const LARGE = { tallest: 560, widest: 566 }
/** A coin page's Source card: about the card's old height again, never the feed's size. */
const SMALL = { tallest: 140, widest: 220 }
/** The Source's video plays once a quarter of it is in view (the owner, 2026-12-12: "autoplay under source"): at
    140px tall and at the foot of a laptop's screen, the feed's 60% left it still. */
const SMALL_SEEN = 0.25

export function PostMedia({ post, large, small }: { post: Post; large?: boolean; small?: boolean }) {
  const [playing, setPlaying] = useState(false)
  const [loaded, setLoaded] = useState<number | null>(null)
  const desktop = useMediaQuery('(min-width: 1024px)')
  if (!post.media) return null
  const sent = post.media.size ? post.media.size.width / post.media.size.height : null
  const own = loaded ?? sent
  const ratio = own ?? (post.media.kind === 'video' ? UPRIGHT : SQUARE)
  const limits = small ? SMALL : large ? LARGE : desktop ? CARD_DESKTOP : CARD
  const maxWidth = ratio < 1 ? Math.min(limits.widest, limits.tallest * ratio) : limits.widest
  /* Fitted whole while the shape is a guess; filling the box once the box is the media's own shape. */
  const fit = own === null ? 'object-contain' : 'object-cover'
  return (
    <div
      className="relative shrink-0 overflow-hidden rounded-media bg-surface ring-1 ring-inset ring-line"
      style={{ aspectRatio: String(ratio), width: `min(100%, ${Math.round(maxWidth)}px)` }}
    >
      <BlurImage
        src={post.media.src}
        className={`absolute inset-0 size-full ${fit}`}
        onSize={(w, h) => {
          const r = w / h
          /* A loaded picture that agrees with the sent shape keeps it, so the box never shifts by rounding. */
          if (sent === null || Math.abs(r / sent - 1) > 0.03) setLoaded(r)
        }}
      />
      {/* Our stored copy plays by itself over the picture (PostVideo.tsx), whole, in the same box. */}
      {post.video && <PostVideo key={post.video} src={post.video} controls={large} onShowing={setPlaying} seenAt={small ? SMALL_SEEN : undefined} />}
      {post.media.kind === 'video' && !playing && (
        <span
          aria-hidden
          className="pointer-events-none absolute right-2 bottom-2 inline-flex size-7 items-center justify-center rounded-full bg-black/75 text-fg ring-1 ring-inset ring-line"
        >
          <Play className="translate-x-[1px] size-3 fill-current" strokeWidth={1.5} />
        </span>
      )}
    </div>
  )
}

export function EngagementRow({ post, viewsToday }: { post: Post; viewsToday?: number }) {
  const live = useLiveViews(post)
  const views = viewsToday ?? live
  const { isWatched, toggleWatch } = useStore()
  const saved = isWatched('posts', post.id)
  return (
    <div className="flex items-center justify-between self-stretch">
      {/* Under the post for every kind of post, never on the picture (PostViews.tsx). */}
      <PostViewsBadge views={views} label={viewsToday !== undefined ? 'views today' : undefined} />
      {/* Centre on centre, measured (the owner, 2026-12-09: "centrally is what is important"). The row centres
          the marks' box on the label's line, but the number's ink sits above the middle of its line (room is
          kept below for letters that hang, and "17.1K views" has none), so untouched the marks ride 0.71px
          below the number's centre on the phone (13px label) and 0.35px on desktop (12px). These two lifts
          put the middle of star and share on the middle of the number to within 0.01px; the marks are taller
          than the number, so they overhang it equally above and below. The lifts belong to the label's sizes
          in PostViews.tsx: change a size there and these must be measured again. */}
      <div className="flex shrink-0 -translate-y-[0.71px] items-center gap-4 lg:-translate-y-[0.35px]">
        <button
          type="button"
          aria-label={saved ? 'Remove from Watchlist' : 'Save to Watchlist'}
          aria-pressed={saved}
          onClick={stop(() => toggleWatch('posts', post.id))}
          className="-m-2.5 flex size-9 items-center justify-center rounded-pill transition-[background-color,transform] duration-150 hover:bg-raised active:scale-[0.92] lg:-m-[7px] lg:size-7"
        >
          {saved ? (
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" className="size-3.5 animate-pop-tap text-accent" aria-hidden>
              <g transform="translate(0.7283 0.7287)">
                <path
                  d="M7.27948 1.27994L8.30603 3.35001C8.44602 3.63817 8.81931 3.91458 9.13428 3.9675L10.9949 4.27919C12.1848 4.47914 12.4647 5.34951 11.6073 6.20812L10.1608 7.66658C9.91586 7.91358 9.7817 8.38993 9.85753 8.73102L10.2716 10.5365C10.5983 11.9655 9.84586 12.5183 8.59184 11.7714L6.84786 10.7305C6.5329 10.5423 6.01379 10.5423 5.69299 10.7305L3.94902 11.7714C2.70082 12.5183 1.94257 11.9596 2.2692 10.5365L2.68332 8.73102C2.75915 8.38993 2.62499 7.91358 2.38002 7.66658L0.933515 6.20812C0.0819423 5.34951 0.356079 4.47914 1.54595 4.27919L3.40658 3.9675C3.71571 3.91458 4.089 3.63817 4.22898 3.35001L5.25554 1.27994C5.81548 0.156688 6.72538 0.156688 7.27948 1.27994Z"
                  fill="currentColor"
                  stroke="currentColor"
                  strokeWidth="0.875"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </g>
            </svg>
          ) : (
            <AssetIcon name="star" size={14} />
          )}
        </button>
        <button
          type="button"
          aria-label="Share"
          onClick={stop(() => {
            /* This site's own address and the path its router writes for a post (the id as it is), whichever host serves it. */
            navigator.clipboard?.writeText(`${window.location.origin}/post/${post.id}`).catch(() => {})
            toast.info('Link copied', { id: 'copy-link', duration: 1800 })
          })}
          className="-m-2.5 flex size-9 items-center justify-center rounded-pill transition-[background-color,transform] duration-150 hover:bg-raised active:scale-[0.92] lg:-m-[7px] lg:size-7"
        >
          <AssetIcon name="postShare" size={14} />
        </button>
      </div>
    </div>
  )
}

export function BuyButton({ token }: { token: Token }) {
  const nav = useNav()
  const { prefs, trade, ensureWallet } = useStore()
  return (
    <Button
      variant="primary"
      size="compact"
      icon={<AssetIcon name="walletBuy" size={14} />}
      onClick={stop(() => {
        if (!ensureWallet()) return
        if (prefs.instantBuy) trade(token.id, 'buy', prefs.quickBuy)
        else nav.openTrade(token.id, 'buy')
      })}
    >
      Buy
    </Button>
  )
}

export function AutoBuyButton({ postId }: { postId: string }) {
  const nav = useNav()
  const { ruleFor, ensureWallet } = useStore()
  const rule = ruleFor('post', postId)
  const open = stop(() => ensureWallet() && nav.openAutoBuy('post', postId))
  if (rule)
    return (
      <Button variant="secondary" size="compact" onClick={open}>
        <span className={`size-1.5 rounded-full ${rule.paused ? 'bg-fg-3' : 'bg-accent'}`} />
        <span>
          {sol(rule.amount)} SOL {rule.paused ? 'paused' : 'armed'}
        </span>
      </Button>
    )
  return (
    <Button variant="inverse" size="compact" icon={<AssetIcon name="timer" size={14} />} onClick={open}>
      Auto buy
    </Button>
  )
}

export function MatchedCoinRow({ token, matchedMin }: { token: Token; matchedMin?: number }) {
  const nav = useNav()
  const mcap = useLiveMcap(token)
  return (
    <div className="flex items-center justify-between gap-3">
      <button data-prefetch={prefetchKey('coin', token.id)} onClick={stop(() => nav.openToken(token.id))} className="group flex min-w-0 items-center gap-2.5 text-left lg:gap-2">
        <CoinImage token={token} />
        <span className="flex min-w-0 flex-col gap-0.5 lg:gap-1">
          <span className="ios-subhead truncate font-normal text-fg transition-colors group-hover:text-grey-0 lg:text-12 lg:leading-4 lg:tracking-normal">${token.ticker}</span>
          <span className="ios-footnote truncate whitespace-nowrap text-fg-4 lg:text-12 lg:leading-4 lg:text-fg-5 lg:tracking-normal">
            <LiveNum>{`${cap(mcap)} MC`}</LiveNum>
            {/* `ago` says "now" under a minute, which takes no "ago" after it. */}
            {matchedMin !== undefined && (matchedMin < 1 ? ' · Matched now' : ` · Matched ${ago(matchedMin)} ago`)}
          </span>
        </span>
      </button>
      <BuyButton token={token} />
    </div>
  )
}

export function SimilarCoinRow({ token }: { token: Token }) {
  const nav = useNav()
  return (
    <div className="flex items-center justify-between gap-3">
      <button data-prefetch={prefetchKey('coin', token.id)} onClick={stop(() => nav.openToken(token.id))} className="group flex min-w-0 items-center gap-2.5 text-left lg:gap-2">
        <CoinImage token={token} />
        <span className="flex min-w-0 flex-col gap-0.5 lg:gap-1">
          <span className="ios-subhead truncate font-normal text-fg transition-colors group-hover:text-grey-0 lg:text-12 lg:leading-4 lg:tracking-normal">${token.ticker}</span>
          <span className="ios-footnote whitespace-nowrap text-fg-4 lg:text-12 lg:leading-4 lg:text-fg-5 lg:tracking-normal">{age(token.ageMin)}</span>
        </span>
      </button>
      <div className="flex shrink-0 items-center gap-4">
        <div className="flex min-w-[74px] flex-col items-end gap-0.5 whitespace-nowrap">
          <span className="ios-footnote font-normal text-fg lg:text-12 lg:leading-4 lg:tracking-normal">{cap(token.mcap)} MC</span>
          <Change value={token.change24h} />
        </div>
        <BuyButton token={token} />
      </div>
    </div>
  )
}

/** What to say where a post has no coin to show, by what the coin link actually says. */
export function noCoinWords(post: Post): { title: string; note: string } {
  if (post.coinState === 'unsure') return { title: 'No verified coin', note: 'More than one coin claims this post. None is verified' }
  if (post.coinState === 'pending') return { title: 'Checking for a coin', note: 'Still being matched' }
  if (post.coinState === 'unknown') return { title: 'Coin not read yet', note: 'Open the post to check' }
  return { title: 'No coin yet', note: 'Nothing has been minted from this post' }
}

export function CoinFooter({ post, showMatchedTime, match }: { post: Post; showMatchedTime?: boolean; match?: { tokenId: string; matchedMin: number } }) {
  const [open, setOpen] = useState(false)
  /* A Just matched row shows its match's coin, which can be one we pushed that the card no longer names. */
  const matchToken = match ? coinService.getById(match.tokenId) : undefined
  const token = matchToken ?? (post.tokenId ? coinService.getById(post.tokenId) : undefined)
  const similar = post.similar.map((id) => coinService.getById(id)!).sort((a, b) => (b.mcap ?? -1) - (a.mcap ?? -1))
  const words = noCoinWords(post)
  const toggle = () => {
    if (!open && similar.length === 0) void ensurePost(post.id)
    setOpen((o) => !o)
  }

  if (token) return <MatchedCoinRow token={token} matchedMin={match && matchToken ? match.matchedMin : showMatchedTime ? post.matchedMin : undefined} />

  /* An unsure post the feed counted coins for offers them, as the phone's "See N coins": the list comes with the post's sheet. */
  const claimed = similar.length > 0 ? similar.length : (post.claimCount ?? 0)
  if (claimed === 0)
    return (
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5 lg:gap-2">
          <CoinSlot />
          <div className="flex min-w-0 flex-col items-start gap-0.5 lg:gap-1">
            <span className="ios-subhead font-normal text-fg lg:text-12 lg:leading-4 lg:tracking-normal">{words.title}</span>
            <span className="ios-footnote text-fg-4 lg:text-12 lg:leading-4 lg:text-fg-5 lg:tracking-normal">{words.note}</span>
          </div>
        </div>
        {AUTO_BUY_OPEN && <AutoBuyButton postId={post.id} />}
      </div>
    )

  return (
    <div className="flex flex-col">
      <div className="flex items-center justify-between gap-3">
        <button onClick={stop(toggle)} aria-expanded={open} className="group flex min-w-0 items-center gap-2.5 text-left lg:gap-2">
          <CoinSlot />
          <span className="ios-subhead truncate font-normal text-fg transition-colors group-hover:text-grey-0 lg:text-12 lg:leading-4 lg:tracking-normal">
            {claimed}
            {post.claimMore && similar.length === 0 ? '+' : ''} {claimed === 1 ? 'coin uses' : 'coins use'} this name
          </span>
        </button>
        <button
          onClick={stop(toggle)}
          aria-expanded={open}
          className="ios-footnote flex shrink-0 items-center gap-1 rounded-pill py-1 pl-2 font-normal text-fg transition-opacity hover:opacity-80 lg:text-12 lg:leading-4 lg:tracking-normal"
        >
          <span>View</span>
          <AssetIcon name="caret" size={14} className={`transition-transform duration-150 ${open ? 'rotate-180' : ''}`} />
        </button>
      </div>

      <SmoothCollapse open={open}>
        <div className="flex flex-col gap-6 pt-6">
          {similar.length === 0 && <span className="ios-footnote text-fg-4 lg:text-12">Loading the coins</span>}
          {similar.map((t) => (
            <SimilarCoinRow key={t.id} token={t} />
          ))}
        </div>
      </SmoothCollapse>
    </div>
  )
}

export function PostCard({
  post,
  isNew,
  active,
  showMatchedTime,
  match,
  viewsToday,
}: {
  post: Post
  isNew?: boolean
  active?: boolean
  showMatchedTime?: boolean
  /** The desktop's Just matched: the coin matched and how long ago (postService.getMatch). */
  match?: { tokenId: string; matchedMin: number }
  /** The desktop's Most viewed: views gained today, shown in place of the total (postService.getViewsToday). */
  viewsToday?: number
}) {
  const nav = useNav()
  /* The owner's row (features/owner): drawn only once the service said this sign-in is the owner. */
  const owner = useIsOwner()
  return (
    <article
      onClick={() => nav.openPost(post.id)}
      className={`group relative flex cursor-pointer gap-3.5 border-b border-line p-4 transition-colors duration-100 last:border-b-0 sm:gap-4 ${
        active ? 'bg-surface' : 'hover:bg-surface-hover active:bg-surface'
      } ${isNew ? 'animate-row-in' : ''}`}
    >
      {active && <span aria-hidden className="absolute inset-y-0 left-0 w-0.5 bg-accent" />}
      <Avatar account={postService.getAccountById(post.accountId)} size={32} />
      <div className="flex min-w-0 flex-1 flex-col gap-5 lg:gap-6">
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <PostHeader post={post} />
            <PostText post={post} className="ios-subhead pr-1 text-pretty text-fg lg:pr-[22px] lg:text-12 lg:leading-[1.35] lg:tracking-normal" />
          </div>
          <PostMedia post={post} />
          <EngagementRow post={post} viewsToday={viewsToday} />
        </div>
        <CoinFooter post={post} showMatchedTime={showMatchedTime} match={match} />
        {owner && <OwnerPostStrip post={post} />}
      </div>
    </article>
  )
}

const SKELETON_PATTERNS = [
  { name: 'w-28', lines: ['w-11/12', 'w-5/6', 'w-1/2'], media: 'landscape' as const, ticker: 'w-16' },
  { name: 'w-32', lines: ['w-full', 'w-11/12', 'w-2/3'], media: 'landscape' as const, ticker: 'w-20' },
  { name: 'w-24', lines: ['w-11/12', 'w-3/4'], media: 'portrait' as const, ticker: 'w-14' },
]

export function PostSkeleton({ variant = 0 }: { variant?: number }) {
  const s = SKELETON_PATTERNS[variant % SKELETON_PATTERNS.length]
  return (
    <div className="flex gap-3.5 border-b border-line p-4 last:border-b-0 sm:gap-4" aria-hidden>
      <span className="size-8 shrink-0 animate-pulse rounded-full bg-raised" />
      <div className="flex min-w-0 flex-1 flex-col gap-5 lg:gap-6">
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <div className="flex h-5 items-center justify-between gap-3 lg:h-4">
              <span className={`h-3.5 lg:h-3 ${s.name} animate-pulse rounded-coin bg-raised`} />
              <span className="size-3.5 animate-pulse rounded-coin bg-raised" />
            </div>
            <div className="flex flex-col">
              {s.lines.map((w, idx) => (
                <span key={idx} className={`my-[3px] h-[14px] lg:my-[2.5px] lg:h-[11px] ${w} animate-pulse rounded-coin bg-raised`} />
              ))}
            </div>
          </div>
          {s.media === 'portrait' ? (
            <span className="aspect-[9/16] w-[148px] shrink-0 animate-pulse rounded-media bg-surface ring-1 ring-inset ring-line lg:w-[135px]" />
          ) : (
            <span className="aspect-[16/9] w-full max-w-[460px] shrink-0 animate-pulse rounded-media bg-surface ring-1 ring-inset ring-line lg:max-w-[300px]" />
          )}
          <div className="flex h-[18px] items-center justify-between gap-4 lg:h-4">
            <span className="h-3.5 w-24 animate-pulse rounded-coin bg-raised lg:h-3 lg:w-20" />
            <div className="flex items-center gap-4">
              <span className="size-3.5 animate-pulse rounded-full bg-raised" />
              <span className="size-3.5 animate-pulse rounded-full bg-raised" />
            </div>
          </div>
        </div>
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 lg:gap-2">
            <span className="size-8 shrink-0 animate-pulse rounded-coin bg-raised" />
            <div className="flex flex-col gap-1 lg:gap-1.5">
              <span className={`h-4 lg:h-3 ${s.ticker} animate-pulse rounded-coin bg-raised`} />
              <span className="h-3.5 w-28 animate-pulse rounded-coin bg-raised lg:h-2.5 lg:w-24" />
            </div>
          </div>
          <span className="h-8 w-[68px] shrink-0 animate-pulse rounded-pill bg-raised lg:h-7 lg:w-16" />
        </div>
      </div>
    </div>
  )
}
