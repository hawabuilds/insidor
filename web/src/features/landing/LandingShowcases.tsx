import { useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react'
import {
  ArrowLeft,
  BadgeCheck,
  Bell,
  Copy,
  Play,
  Search,
  Settings,
  Share,
  Star,
  Timer,
  Wallet,
} from 'lucide-react'
import { CoinImage, NarrativeThumb } from '@/components/shared/Avatar'
import { AssetIcon, PlatformIcon } from '@/components/ui/Icon'
import { LiveDot } from '@/components/ui/Primitives'
import { BlurImage } from '@/components/ui/BlurImage'
import { Squircle } from '@/components/ui/Squircle'
import { SolGlyph } from '@/features/trading/TradePanel'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { cap, ago, compact, pct, usd } from '@/lib/format'
import { narrativeService } from '@/services/narrativeService'
import { SHOWCASE_HOLDINGS } from './landingData'

function useInViewOnce(ref: RefObject<HTMLElement | null>, resetKey?: unknown): boolean {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (visible) return
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisible(true)
          io.disconnect()
        }
      },
      { threshold: 0.05, rootMargin: '0px 0px -24px 0px' },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [ref, visible, resetKey])

  return visible
}

const SHOWCASE_AVATAR = '/assets/3d87e.png'

function StaticViewsCurve({
  values,
  badgeLabel,
  height,
  gradId,
  animate = false,
}: {
  values: number[]
  badgeLabel: string
  height: number
  gradId: string
  animate?: boolean
}) {
  const { linePath, areaPath, lastX, lastY } = useMemo(() => {
    const w = 320
    const h = 110
    const padTop = 14
    const padBottom = 18
    const padRight = 56
    const usableW = w - padRight
    const usableH = h - padTop - padBottom

    const pts = values.length >= 2 ? values : [10, 14, 18, 26, 38, 52, 68, 86, 100]
    const min = Math.min(...pts)
    const max = Math.max(...pts)
    const span = Math.max(1e-6, max - min)

    const coords = pts.map((v, i) => ({
      x: (i / (pts.length - 1)) * usableW,
      y: padTop + usableH - ((v - min) / span) * usableH,
    }))

    let d = `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`
    for (let i = 1; i < coords.length; i++) {
      const prev = coords[i - 1]
      const cur = coords[i]
      const midX = ((prev.x + cur.x) / 2).toFixed(1)
      d += ` C ${midX} ${prev.y.toFixed(1)}, ${midX} ${cur.y.toFixed(1)}, ${cur.x.toFixed(1)} ${cur.y.toFixed(1)}`
    }

    const last = coords[coords.length - 1]
    const area = `${d} L ${last.x.toFixed(1)} ${(h - padBottom).toFixed(1)} L 0 ${(h - padBottom).toFixed(1)} Z`
    return { linePath: d, areaPath: area, lastX: last.x, lastY: last.y }
  }, [values])

  return (
    <div style={{ height }} className="relative w-full select-none">
      <svg viewBox="0 0 320 110" preserveAspectRatio="none" className="block size-full overflow-visible">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#9945ff" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#9945ff" stopOpacity="0" />
          </linearGradient>
        </defs>
        <line x1="0" y1="24" x2="264" y2="24" stroke="#1b1b1b" strokeWidth="0.75" />
        <line x1="0" y1="58" x2="264" y2="58" stroke="#1b1b1b" strokeWidth="0.75" />
        <line x1="0" y1="92" x2="264" y2="92" stroke="#1b1b1b" strokeWidth="0.75" />
        <path
          d={areaPath}
          fill={`url(#${gradId})`}
          className={animate ? 'insidor-aura-in' : 'opacity-0'}
        />
        <path
          d={linePath}
          pathLength={1}
          fill="none"
          stroke="#9945ff"
          strokeWidth="1.75"
          strokeLinecap="round"
          className={animate ? 'insidor-curve-draw' : 'opacity-0'}
        />
        <line
          x1={lastX}
          y1={lastY}
          x2="264"
          y2={lastY}
          stroke="#9945ff"
          strokeOpacity="0.4"
          strokeWidth="0.75"
          strokeDasharray="2 2"
          className={animate ? 'insidor-aura-in' : 'opacity-0'}
        />
        <circle
          cx={lastX}
          cy={lastY}
          r="3"
          fill="#9945ff"
          className={animate ? 'insidor-aura-in' : 'opacity-0'}
        />
        <circle
          cx={lastX}
          cy={lastY}
          r="6"
          fill="#9945ff"
          fillOpacity="0.22"
          className={animate ? 'insidor-aura-in' : 'opacity-0'}
        />
      </svg>

      <span
        className={`absolute right-0 inline-flex items-center rounded-pill bg-[#2dff54] px-2 py-0.5 text-[10px] leading-3 font-medium text-black ${
          animate ? 'insidor-reveal-in' : 'opacity-0'
        }`}
        style={
          {
            top: `${Math.max(4, Math.min(72, (lastY / 110) * 100 - 8))}%`,
            ...(animate ? { '--rv-delay': '0.45s', '--rv-dur': '0.44s', '--rv-y': '6px', '--rv-scale': 0.94 } : {}),
          } as CSSProperties
        }
      >
        {badgeLabel}
      </span>
    </div>
  )
}

/*
 * THE EXAMPLE POST IS A REAL CATCH, WITH ITS REAL NUMBERS (2026-12-09). Before this the two cards
 * showed an account that does not exist posting a game trailer's caption under "32M Views", with a
 * $GTA6 beside it: a made-up result on the page that asks a stranger to trust what we show.
 *
 * Now it is @miensha00's boxing cat (x.com/miensha00/status/2119869530327732250), as our own
 * records have it:
 *   posted 9 Nov 19:07 UTC · on For You 10 Nov 00:51, 5h old, its first reading 423,377 views
 *   no coin of that name had launched since the post
 *   $BOXCAT launched 10 Nov 16:50, the post then 21h old, its last reading before that 27,518,231
 *   the Board has the call at 43x ($7.9K to $338K)
 * So the Spot card is the post as it stood when we found it, and the Match card the same post when
 * its coin came; each says its own age and views. The text is the feed's English reading of a
 * Spanish post and says so, as the feed does.
 *
 * What breaks if changed carelessly: swapping in a nicer number, or another post's picture under
 * these figures, turns it back into a fiction. Change the post and every figure here changes with
 * it, from the same records. The clip is the post's own loop (131 KB); it stays still for a reader
 * who asked for less motion.
 */
const SHOWCASE_POST = {
  name: 'mei',
  handle: '@miensha00',
  picture: '/assets/landing/boxcat-avatar.jpg',
  text: "GUYS I LEARNED HOW TO MAKE STICKERS WITH GIFS THANKS TO A TIKTOK TUTORIAL I'M GOING TO BE UNBEARABLE",
  translatedFrom: 'Spanish',
  clip: '/assets/landing/boxcat-post.mp4',
  still: '/assets/landing/boxcat-post.jpg',
  spot: { age: '5h', views: '423K' },
  match: { age: '21h', views: '27.5M' },
  coin: { ticker: 'BOXCAT', logo: '/assets/landing/boxcat-coin.jpg' },
} as const

/**
 * One post as the feed draws it. `matched`: the post with its matched coin and a Buy button (the
 * Match step); otherwise the post before a coin exists (the Spot step). Auto-buy is held back
 * (lib/features.ts), so neither shows its button.
 */
export function SpotPostShowcase({ matched = false }: { matched?: boolean }) {
  const post = SHOWCASE_POST
  const then = matched ? post.match : post.spot
  const still = useMediaQuery('(prefers-reduced-motion: reduce)')
  return (
    <Squircle
      cornerRadius={16}
      desktopCornerRadius={24}
      cornerSmoothing={0.6}
      wrapperClassName="pointer-events-none w-full max-w-[290px] select-none lg:max-w-[449px]"
      className="flex items-start gap-3 bg-black/60 p-3 lg:gap-[16px] lg:p-[16px]"
    >
      <img
        src={post.picture}
        alt=""
        decoding="async"
        className="size-[22px] shrink-0 rounded-full object-cover lg:size-[32px]"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-3.5 lg:gap-[24px]">
        <div className="flex flex-col gap-2.5 lg:gap-[16px]">
          <div className="flex flex-col gap-1.5 lg:gap-[8px]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5 text-[9px] leading-[1.2] lg:gap-[8px] lg:text-[12px]">
                <span className="truncate text-[#f1f1f1]">{post.name}</span>
                <span className="truncate text-[#474747]">{post.handle}</span>
                <span className="text-[#474747]">·</span>
                <span className="shrink-0 text-[#474747]">{then.age}</span>
              </div>
              <PlatformIcon platform="x" size={9} className="shrink-0 text-[#474747] lg:size-[10px]" />
            </div>

            <p className="text-[9px] leading-[1.25] text-[#f1f1f1] lg:max-w-[347px] lg:text-[12px] lg:leading-[1.2]">
              {post.text}
            </p>
            <span className="text-[8px] leading-[1.2] text-[#474747] lg:text-[10px]">Translated from {post.translatedFrom}</span>
          </div>

          <div className="aspect-[480/476] w-[150px] max-w-full overflow-hidden rounded-[6px] bg-[#111] lg:w-[232px] lg:rounded-[8px]">
            {still ? (
              <img src={post.still} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
            ) : (
              <video
                src={post.clip}
                poster={post.still}
                autoPlay
                muted
                loop
                playsInline
                preload="metadata"
                aria-hidden
                className="size-full object-cover"
              />
            )}
          </div>

          <div className="flex items-center justify-between opacity-50">
            <span className="inline-flex items-center gap-1 text-[9px] leading-[1.2] text-[#f1f1f1] lg:gap-[4px] lg:text-[12px]">
              <AssetIcon name="analytics" size={12} />
              <span>{then.views} Views</span>
            </span>
            <div className="flex items-center gap-3 text-[#f1f1f1] lg:gap-[16px]">
              <Star className="size-3 lg:size-[14px]" strokeWidth={1.5} />
              <Share className="size-3 lg:size-[14px]" strokeWidth={1.5} />
            </div>
          </div>
        </div>

        {matched ? (
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5 lg:gap-[8px]">
              <img src={post.coin.logo} alt="" decoding="async" className="size-[22px] shrink-0 rounded-[4px] object-cover lg:size-[32px] lg:rounded-[6px]" />
              <div className="flex min-w-0 flex-col gap-0.5 text-[9px] leading-[1.2] lg:gap-[4px] lg:text-[12px]">
                <span className="truncate text-[#f1f1f1]">${post.coin.ticker} · Matched</span>
                <span className="truncate text-[#777]">The most optimal coin for this post</span>
              </div>
            </div>
            <span className="inline-flex shrink-0 items-center gap-1 rounded-[60px] bg-[#9945ff] px-3 py-1.5 text-[9px] leading-[1.2] text-[#f1f1f1] lg:px-[14px] lg:py-[8px] lg:text-[12px]">
              Buy
            </span>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5 opacity-50 lg:gap-[8px]">
              <span className="size-[22px] shrink-0 rounded-[4px] border border-dashed border-[#f1f1f1] lg:size-[32px] lg:rounded-[6px]" />
              <div className="flex min-w-0 flex-col gap-0.5 text-[9px] leading-[1.2] text-[#f1f1f1] lg:gap-[4px] lg:text-[12px]">
                <span className="truncate">No coin yet</span>
                <span className="truncate">None launched since this post</span>
              </div>
            </div>
          </div>
        )}
      </div>
    </Squircle>
  )
}

const DEMO_AMOUNTS = ['0.1', '0.25', '0.5', '1'] as const
const DEMO_MCAPS = ['$50K', '$100K', '$250K', '$500K', '$1M'] as const
const DEMO_TOLERANCE = ['None', '3', '10', 'Any'] as const

export function AutoBuyShowcase() {
  return (
    <Squircle
      cornerRadius={14}
      desktopCornerRadius={18}
      cornerSmoothing={0.6}
      wrapperClassName="pointer-events-none w-full max-w-[270px] select-none lg:max-w-[345px]"
      className="flex flex-col bg-black/60 p-3.5 lg:p-[18px]"
    >
      <div className="pb-2.5 lg:pb-[15px]">
        <span className="text-[11px] leading-[14px] font-semibold text-[#f1f1f1] lg:text-[13.5px] lg:leading-[18px]">
          Auto buy
        </span>
      </div>

      <div className="flex flex-col gap-3 lg:gap-[18px]">
        <div className="flex items-start gap-2 rounded-[8px] bg-[rgba(27,27,27,0.55)] p-2.5 lg:gap-[9px] lg:rounded-[9px] lg:p-[15px]">
          <img
            src="/media/avatars/a_eac242a51f5a.jpg"
            alt=""
            loading="lazy"
            decoding="async"
            className="size-[18px] shrink-0 rounded-full object-cover ring-1 ring-inset ring-[#1b1b1b] lg:size-[21px]"
          />
          <div className="flex min-w-0 flex-1 flex-col gap-1 lg:gap-[6px]">
            <div className="flex items-center justify-between gap-1.5 text-[8px] leading-[10px] lg:text-[9px] lg:leading-[12px]">
              <div className="flex min-w-0 items-center gap-1 lg:gap-[6px]">
                <span className="truncate text-[#f1f1f1]">De Fanso</span>
                <span className="truncate text-[#474747]">@de_fanso</span>
                <span className="shrink-0 text-[#474747]">2m</span>
              </div>
              <PlatformIcon platform="x" size={7.5} className="shrink-0 text-[#474747]" />
            </div>
            <p className="clamp-2 text-[8px] leading-[1.35] text-[#ababab] lg:text-[9px] lg:leading-[12.15px]">
              Can we go back to sending funny viral memes? Two posts are both at 2.5M+ views in less
              than 16 hours, which is…
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-1.5 lg:gap-[9px]">
          <div className="flex items-baseline justify-between text-[8px] lg:text-[9px]">
            <span className="font-medium text-[#f1f1f1] lg:text-[10.5px]">Amount</span>
            <span className="text-[#777]">106.30 SOL available</span>
          </div>
          <div className="flex items-center justify-between rounded-[8px] bg-[rgba(27,27,27,0.55)] px-3 py-2 lg:rounded-[9px] lg:px-[15px] lg:py-[12px]">
            <span className="text-[11px] font-medium text-[#f1f1f1] lg:text-[13.5px] lg:leading-[15px]">
              0.5
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-[45px] bg-[rgba(36,36,36,0.6)] px-2 py-1 text-[8px] font-medium text-[#f1f1f1] lg:gap-[6px] lg:px-[9px] lg:py-[6px] lg:text-[9px]">
              <SolGlyph size={14} />
              <span>SOL</span>
            </span>
          </div>
          <div className="grid grid-cols-4 gap-1.5 lg:gap-[6px]">
            {DEMO_AMOUNTS.map((v) => {
              const active = v === '0.5'
              return (
                <span
                  key={v}
                  className={`rounded-[45px] py-1.5 text-center text-[8px] lg:py-[7.5px] lg:text-[9px] ${
                    active
                      ? 'bg-[rgba(48,48,48,0.6)] font-medium text-[#f1f1f1]'
                      : 'bg-[rgba(27,27,27,0.55)] text-[#ababab]'
                  }`}
                >
                  {v}
                </span>
              )
            })}
          </div>
        </div>

        <div className="flex flex-col gap-1.5 lg:gap-[9px]">
          <div className="flex items-baseline justify-between text-[8px] lg:text-[9px]">
            <span className="font-medium text-[#f1f1f1] lg:text-[10.5px]">Maximum market cap</span>
            <span className="text-[#777]">Skip if higher when matched</span>
          </div>
          <div className="grid grid-cols-5 gap-0.5 rounded-[45px] bg-black/55 p-[1.5px]">
            {DEMO_MCAPS.map((label) => {
              const active = label === '$100K'
              return (
                <span
                  key={label}
                  className={`rounded-[45px] py-1 text-center text-[8px] lg:py-[4px] lg:text-[9px] ${
                    active ? 'bg-[rgba(27,27,27,0.65)] text-[#f1f1f1]' : 'text-[#777]'
                  }`}
                >
                  {label}
                </span>
              )
            })}
          </div>
        </div>

        <div className="flex flex-col gap-1 lg:gap-[6px]">
          <div className="flex items-baseline justify-between text-[8px] lg:text-[9px]">
            <span className="font-medium text-[#f1f1f1] lg:text-[10.5px]">Copycat tolerance</span>
            <span className="text-[#777]">0 similar now</span>
          </div>
          <div className="grid grid-cols-4 gap-0.5 rounded-[45px] bg-black/55 p-[1.5px]">
            {DEMO_TOLERANCE.map((label) => {
              const active = label === '3'
              return (
                <span
                  key={label}
                  className={`rounded-[45px] py-1 text-center text-[8px] lg:py-[4px] lg:text-[9px] ${
                    active ? 'bg-[rgba(27,27,27,0.65)] text-[#f1f1f1]' : 'text-[#777]'
                  }`}
                >
                  {label}
                </span>
              )
            })}
          </div>
          <p className="text-[8px] leading-[1.35] text-[#777] lg:text-[9px] lg:leading-[12.6px]">
            Maximum other coins using the same name allowed before match.
          </p>
        </div>

        <p className="text-[8px] leading-[1.4] text-[#777] lg:py-[4px] lg:text-[9px] lg:leading-[13.05px]">
          Buy <span className="font-medium text-[#f1f1f1]">0.50 SOL</span> of the first verified coin
          for this post, under <span className="font-medium text-[#f1f1f1]">$100K MC</span>, if 3 or
          fewer copycats exist.
        </p>

        <div className="flex h-7 w-full items-center justify-center rounded-[45px] bg-[#9945ff] text-[9px] font-medium text-[#f1f1f1] lg:h-[36px] lg:text-[10.5px]">
          Arm Auto buy
        </div>
      </div>
    </Squircle>
  )
}

export function HoldingsShowcase() {
  return (
    <Squircle
      cornerRadius={18}
      desktopCornerRadius={24}
      cornerSmoothing={0.6}
      wrapperClassName="pointer-events-none w-full max-w-[270px] select-none lg:max-w-[350px]"
      className="overflow-hidden bg-black/60"
    >
      {/* These four holdings are staged (landingData.ts): no wallet holds them, so the card says so. */}
      <div className="border-b border-[#1b1b1b] px-3.5 py-2 text-[10px] leading-[14px] tracking-[0.04em] text-[#777] uppercase lg:px-[16px] lg:text-[11px]">
        Example wallet
      </div>
      <div className="divide-y divide-[#1b1b1b]">
        {SHOWCASE_HOLDINGS.map((item) => (
          <div
            key={item.ticker}
            className="flex w-full items-center justify-between gap-3 px-3.5 py-3 lg:p-[16px]"
          >
            <div className="flex min-w-0 items-center gap-2.5 lg:gap-[14px]">
              <img
                src={item.logo}
                alt=""
                loading="lazy"
                decoding="async"
                className="size-[32px] shrink-0 rounded-[7px] object-cover ring-1 ring-inset ring-[#1b1b1b] lg:size-[42px] lg:rounded-[8px]"
              />
              <div className="min-w-0">
                <div className="truncate text-[13px] leading-[17px] tracking-[-0.14px] text-[#f1f1f1] lg:text-[16px] lg:leading-[21px] lg:tracking-[-0.16px]">
                  ${item.ticker}
                </div>
                <div className="mt-0.5 truncate text-[10px] leading-[14px] tracking-[-0.04px] text-[#777] lg:text-[13px] lg:leading-[18px] lg:tracking-[-0.052px]">
                  {item.subtitle}
                </div>
              </div>
            </div>
            <div className="shrink-0 text-right">
              <div className="text-[13px] leading-[17px] tracking-[-0.14px] text-[#f1f1f1] lg:text-[16px] lg:leading-[21px] lg:tracking-[-0.16px]">
                {item.value}
              </div>
              <div
                className={`mt-0.5 text-[10px] leading-[14px] tracking-[-0.04px] lg:text-[13px] lg:leading-[18px] lg:tracking-[-0.052px] ${
                  item.positive ? 'text-[#2dff54]' : 'text-[#ff2d41]'
                }`}
              >
                {item.pnl}
              </div>
            </div>
          </div>
        ))}
      </div>
    </Squircle>
  )
}

/*
 * One post picture in the narrative example: the source's picture, then our stored copy (BlurImage),
 * and if neither loads the tile is dropped, never left as a broken image (the owner, 2026-12-09).
 */
function ShowcasePicture({ src }: { src: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  return (
    <span ref={ref} className="contents">
      <BlurImage
        src={src}
        className="absolute inset-0 size-full object-cover"
        onError={() => {
          /* The whole tile goes, so the row closes up with no empty frame. */
          const tile = ref.current?.parentElement
          if (tile) tile.style.display = 'none'
        }}
      />
    </span>
  )
}

export function NarrativesShowcase() {
  const isDesktop = useMediaQuery('(min-width: 1024px)')
  const rootRef = useRef<HTMLDivElement>(null)
  const visible = useInViewOnce(rootRef, isDesktop)

  /* The showcase is the product's own narratives screen, on its Most viewed list (the owner,
     2026-12-09: "a better list"), read before first render, never a staged example. The list is the
     read service's own order; with it not read yet, every narrative held, by views. */
  const allStats = useMemo(() => narrativeService.getAll().map((n) => narrativeService.getStats(n.id, 0)), [])
  const byTrend = useMemo(() => {
    const order = narrativeService.getList('mostViewed')
    if (order.length > 0) return order.map((id) => narrativeService.getStats(id, 0))
    return [...allStats].sort((a, b) => (b.views ?? -1) - (a.views ?? -1))
  }, [allStats])
  /* The one opened on the right: the top trending narrative that has pictures to show, with a coin if any has one. */
  /* The one opened on the right is one of the rows shown, so its highlight is visible: the first with pictures. */
  const top = byTrend.slice(0, 4)
  const withPictures = top.filter((r) => r.gallery.length >= 3).sort((a, b) => b.postCount - a.postCount)
  const featuredId = (withPictures.find((r) => r.topCoin) ?? withPictures[0] ?? top.find((r) => r.gallery.length > 1) ?? byTrend[0])?.narrative.id ?? ''

  const listRows = useMemo(
    () =>
      isDesktop
        ? byTrend.slice(0, 8)
        : [],
    [byTrend, isDesktop],
  )

  const totalViews = useMemo(() => allStats.reduce((s, r) => s + (r.views ?? 0), 0), [allStats])
  const desktopStats = useMemo(() => (isDesktop && featuredId ? narrativeService.getStats(featuredId, 0) : null), [isDesktop, featuredId])
  const desktopCarousel = useMemo(
    () => (isDesktop && featuredId ? narrativeService.getCarouselMemes(featuredId, 0, 4) : []),
    [isDesktop, featuredId],
  )
  const mobileStats = useMemo(() => (!isDesktop && featuredId ? narrativeService.getStats(featuredId, 0) : null), [isDesktop, featuredId])
  const mobileCarousel = useMemo(
    () => (!isDesktop && featuredId ? narrativeService.getCarouselMemes(featuredId, 0, 3) : []),
    [isDesktop, featuredId],
  )

  if (isDesktop && desktopStats) {
    return (
      <div ref={rootRef} className="w-full">
        <Squircle
          cornerRadius={24}
          desktopCornerRadius={24}
          cornerSmoothing={0.6}
          stroke="#1b1b1b"
          strokeWidth={1}
          strokePosition="inside"
          wrapperClassName="pointer-events-none mx-auto w-full max-w-[1264px] select-none"
          className="flex h-[760px] w-full flex-col overflow-hidden bg-black [contain:layout_paint] xl:h-[800px]"
        >
        <div className="flex shrink-0 items-center justify-between gap-4 border-b border-[#1b1b1b] px-6 py-3.5">
          <div className="flex items-center gap-10">
            {/* The app's own top left: the gradient wordmark, as the live app now shows it. */}
            <span className="wordmark text-[22px] leading-none font-medium tracking-[-0.03em] select-none">insidor</span>
            <div className="flex items-center gap-2 text-[13px]">
              <span className="rounded-pill px-3 py-1.5 font-normal text-[#f1f1f1]/80">Posts</span>
              <span className="rounded-pill px-3 py-1.5 font-medium text-[#f1f1f1]">Narratives</span>
              <span className="rounded-pill px-3 py-1.5 font-normal text-[#f1f1f1]/80">Board</span>
              <span className="rounded-pill px-3 py-1.5 font-normal text-[#f1f1f1]/80">Watchlist</span>
            </div>
          </div>

          <div className="flex items-center gap-5">
            <Search className="size-4 text-[#f1f1f1]" strokeWidth={1.6} />
            <span className="inline-flex h-8 items-center gap-1.5 rounded-pill bg-[#1b1b1b] px-3.5 text-[12px]">
              <Wallet className="size-3.5 text-[#f1f1f1]" strokeWidth={1.5} />
              <span className="text-[#f1f1f1]">106.3</span>
              <span className="text-[#777]">SOL</span>
            </span>
            <span className="relative inline-flex items-center justify-center text-[#f1f1f1]">
              <Bell className="size-4" strokeWidth={1.6} />
              <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-[#9945ff]" />
            </span>
            <img
              src={SHOWCASE_AVATAR}
              alt=""
              loading="lazy"
              decoding="async"
              className="size-7 rounded-full object-cover ring-1 ring-[#1b1b1b]"
            />
          </div>
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-[355px_minmax(0,1fr)] divide-x divide-[#1b1b1b] xl:grid-cols-[410px_minmax(0,1fr)]">
          <div className="flex min-h-0 flex-col">
            <div className="flex shrink-0 flex-col gap-2.5 border-b border-[#1b1b1b] px-4 py-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-[18px] leading-5 font-medium text-[#f1f1f1]">Narratives</span>
                  <LiveDot />
                </div>
                <div className="inline-flex items-center gap-1 text-[11px] leading-4">
                  <span className="rounded-pill px-2.5 py-1 text-[#777]">New</span>
                  <span className="rounded-pill px-2.5 py-1 text-[#777]">Trending</span>
                  <span className="rounded-pill bg-[#1b1b1b] px-2.5 py-1 text-[#f1f1f1]">Most viewed</span>
                </div>
              </div>
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1 text-[11px] leading-4">
                  <span className="rounded-pill bg-[#1b1b1b] px-2.5 py-1 text-[#f1f1f1]">All</span>
                  <span className="rounded-pill px-2.5 py-1 text-[#777]">X</span>
                  <span className="rounded-pill px-2.5 py-1 text-[#777]">TikTok</span>
                </div>
                <span className="truncate text-[11px] text-[#777]">
                  {allStats.length} active · {compact(totalViews)} views
                </span>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-hidden divide-y divide-[#1b1b1b]">
              {listRows.map(({ narrative, postCount, views, topCoin, cover, onX, onTiktok }, idx) => {
                const active = narrative.id === featuredId
                return (
                  <div
                    key={narrative.id}
                    className={`relative flex w-full items-start gap-3.5 p-4 ${
                      active ? 'bg-[#111]' : ''
                    } ${visible ? 'insidor-reveal-in' : 'opacity-0'}`}
                    style={
                      visible
                        ? ({
                            '--rv-delay': `${0.14 + idx * 0.035}s`,
                            '--rv-dur': '0.48s',
                            '--rv-y': '10px',
                          } as CSSProperties)
                        : undefined
                    }
                  >
                    {active && <span className="absolute inset-y-0 left-0 w-0.5 bg-[#9945ff]" />}
                    <NarrativeThumb media={cover?.media} size={58} active={active} />
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[13px] leading-4 font-medium text-[#f1f1f1]">
                          {narrative.title}
                        </span>
                      </div>
                      <span className="truncate text-[11px] leading-4 text-[#777]">{narrative.summary}</span>
                      <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-[#5e5e5e]">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span>{compact(postCount)} posts</span>
                          <span className="inline-flex items-center gap-1">
                            {onX && <PlatformIcon platform="x" size={9} />}
                            {onTiktok && <PlatformIcon platform="tiktok" size={9} />}
                          </span>
                          {topCoin && (
                            <span className="truncate rounded-pill bg-[#1b1b1b] px-2 py-0.5 text-[10px] text-[#ababab]">
                              ${topCoin.ticker}
                            </span>
                          )}
                        </div>
                        <span className="shrink-0 text-[#f1f1f1]">
                          {compact(views)} <span className="text-[#5e5e5e]">Views</span>
                        </span>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>

          <div className="flex min-h-0 flex-col overflow-hidden">
            <div className="shrink-0 border-b border-[#1b1b1b] p-6">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="truncate text-[22px] leading-7 font-medium text-[#f1f1f1]">
                    {desktopStats.narrative.title}
                  </div>
                  <p className="mt-1 truncate text-[13px] leading-5 text-[#777]">
                    {desktopStats.narrative.summary}
                  </p>
                  <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px] text-[#5e5e5e]">
                    <span>{desktopStats.postCount.toLocaleString('en-US')} posts</span>
                    {desktopStats.creatorCount !== null && (
                      <>
                        <span>·</span>
                        <span>{desktopStats.creatorCount.toLocaleString('en-US')} accounts</span>
                      </>
                    )}
                    <span>·</span>
                    <span className="inline-flex items-center gap-1.5">
                      {desktopStats.onX && <PlatformIcon platform="x" size={9} />}
                      {desktopStats.onTiktok && <PlatformIcon platform="tiktok" size={9} />}
                    </span>
                    <span>·</span>
                    <span>First seen {ago(desktopStats.narrative.firstSeenMin)} ago</span>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-pill border border-[#1b1b1b] bg-[#111] px-3.5 py-1.5 text-[12px] text-[#ababab]">
                    <Copy className="size-3.5" strokeWidth={1.6} />
                    <span>Copy link</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-pill border border-[#1b1b1b] bg-[#111] px-3.5 py-1.5 text-[12px] text-[#ababab]">
                    <Star className="size-3.5" strokeWidth={1.6} />
                    <span>Save</span>
                  </span>
                </div>
              </div>

              <div className="mt-5 flex gap-3.5 overflow-hidden">
                {desktopCarousel.map((item, idx) => (
                  <div
                    key={item.id}
                    className={`relative h-[164px] w-[256px] shrink-0 overflow-hidden rounded-[12px] bg-[#111] ring-1 ring-inset ring-[#1b1b1b] ${
                      visible ? 'insidor-reveal-in' : 'opacity-0'
                    }`}
                    style={
                      visible
                        ? ({
                            '--rv-delay': `${0.16 + idx * 0.05}s`,
                            '--rv-dur': '0.52s',
                            '--rv-y': '12px',
                            '--rv-scale': 0.97,
                          } as CSSProperties)
                        : undefined
                    }
                  >
                    <ShowcasePicture src={item.media.src} />
                    {item.media.kind === 'video' && (
                      <span className="absolute bottom-2.5 left-2.5 inline-flex size-7 items-center justify-center rounded-full bg-black/75 text-[#f1f1f1] ring-1 ring-white/15">
                        <Play className="size-3 fill-current" />
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="grid shrink-0 grid-cols-[minmax(0,1.2fr)_minmax(0,0.85fr)] divide-x divide-[#1b1b1b] border-b border-[#1b1b1b]">
              <div className="flex flex-col justify-between p-6">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-[11px] text-[#777]">Combined views over time</div>
                    <div className="mt-1.5 flex items-center gap-2">
                      <span className="text-[22px] leading-6 font-medium text-[#f1f1f1]">
                        {compact(desktopStats.views)}
                      </span>
                      <span className="rounded-pill bg-[#2dff54]/10 px-2 py-0.5 text-[11px] font-medium text-[#2dff54]">
                        {desktopStats.narrative.viewsGained24h === null ? '— 24h' : `+${compact(desktopStats.narrative.viewsGained24h)} 24h`}
                      </span>
                    </div>
                  </div>
                  <div className="inline-flex items-center gap-1 text-[11px] leading-4">
                    <span className="rounded-pill px-2.5 py-1 text-[#777]">1H</span>
                    <span className="rounded-pill px-2.5 py-1 text-[#777]">6H</span>
                    <span className="rounded-pill bg-[#1b1b1b] px-2.5 py-1 text-[#f1f1f1]">All</span>
                  </div>
                </div>

                <div className="mt-3">
                  <StaticViewsCurve
                    values={desktopStats.spark}
                    badgeLabel={compact(desktopStats.views)}
                    height={175}
                    gradId="landing-narr-desktop-grad"
                    animate={visible}
                  />
                </div>
              </div>

              <div className="flex flex-col justify-between">
                <div className="p-5">
                  <div className="flex items-center justify-between text-[11px] text-[#777]">
                    <span>Coins on this narrative</span>
                    <span>{desktopStats.allCoins.length} verified</span>
                  </div>
                  <div className="mt-4 flex flex-col gap-3.5">
                    {desktopStats.allCoins.slice(0, 3).map((coin, idx) => (
                      <div
                        key={coin.id}
                        className={`flex items-center justify-between gap-2 ${
                          visible ? 'insidor-reveal-in' : 'opacity-0'
                        }`}
                        style={
                          visible
                            ? ({
                                '--rv-delay': `${0.24 + idx * 0.05}s`,
                                '--rv-dur': '0.48s',
                                '--rv-y': '10px',
                              } as CSSProperties)
                            : undefined
                        }
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <CoinImage token={coin} size={32} />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1">
                              <span className="truncate text-[13px] leading-4 font-medium text-[#f1f1f1]">
                                ${coin.ticker}
                              </span>
                              <BadgeCheck className="size-3.5 shrink-0 text-[#b98aff]" strokeWidth={1.8} />
                            </div>
                            <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[#777]">
                              <span>{cap(coin.mcap)} MC</span>
                              <span className={coin.change24h === null ? 'text-[#777]' : coin.change24h >= 0 ? 'text-[#2dff54]' : 'text-[#ff2d41]'}>
                                {pct(coin.change24h, 0)}
                              </span>
                            </div>
                          </div>
                        </div>
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-pill bg-[#9945ff] px-3.5 py-1.5 text-[11px] font-medium text-[#f1f1f1]">
                          <Wallet className="size-3" strokeWidth={1.8} />
                          <span>Buy</span>
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className="mt-4 text-[11px] text-[#777]">
                    Show all {desktopStats.allCoins.length} coins
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-[#1b1b1b] bg-[#111]/80 px-5 py-3.5">
                  <div className="min-w-0">
                    <div className="text-[12px] leading-4 font-medium text-[#f1f1f1]">Auto buy narrative</div>
                    <div className="truncate text-[11px] text-[#777]">Catch the first coin</div>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-pill bg-[#f1f1f1] px-3.5 py-1.5 text-[11px] font-medium text-[#111]">
                    <Timer className="size-3" strokeWidth={1.8} />
                    <span>Auto buy</span>
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between px-6 py-4">
              <div className="flex items-center gap-2">
                <span className="text-[14px] font-medium text-[#f1f1f1]">Posts in this narrative</span>
                <span className="rounded-pill bg-[#1b1b1b] px-2 py-0.5 text-[11px] text-[#777]">
                  {desktopStats.posts.length}
                </span>
              </div>
              <div className="flex items-center gap-4 text-[11px]">
                <div className="inline-flex items-center gap-1">
                  <span className="rounded-pill bg-[#1b1b1b] px-2.5 py-1 text-[#f1f1f1]">All</span>
                  <span className="rounded-pill px-2.5 py-1 text-[#777]">X</span>
                  <span className="rounded-pill px-2.5 py-1 text-[#777]">TikTok</span>
                </div>
                <div className="inline-flex items-center gap-1">
                  <span className="rounded-pill bg-[#1b1b1b] px-2.5 py-1 text-[#f1f1f1]">Most viewed</span>
                  <span className="rounded-pill px-2.5 py-1 text-[#777]">Newest</span>
                  <span className="rounded-pill px-2.5 py-1 text-[#777]">Matched</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </Squircle>
      </div>
    )
  }

  if (!mobileStats) return null

  return (
    <div ref={rootRef} className="w-full">
      <Squircle
        cornerRadius={16}
        cornerSmoothing={0.6}
        stroke="#1b1b1b"
        strokeWidth={1}
        strokePosition="inside"
        wrapperClassName="pointer-events-none mx-auto w-[293px] max-w-full select-none"
        className="flex h-[585px] w-full flex-col overflow-hidden bg-black [contain:layout_paint]"
      >
      <div className="flex shrink-0 items-center justify-between border-b border-[#1b1b1b] px-3 py-2.5">
        <span className="wordmark text-[17px] leading-none font-medium tracking-[-0.03em] select-none">insidor</span>
        <div className="flex items-center gap-3 text-[#777]">
          <Wallet className="size-3.5" strokeWidth={1.6} />
          <span className="relative inline-flex">
            <Bell className="size-3.5" strokeWidth={1.6} />
            <span className="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-[#9945ff]" />
          </span>
          <Settings className="size-3.5" strokeWidth={1.6} />
        </div>
      </div>

      <div className="flex shrink-0 items-center justify-between px-3 pt-2.5 pb-1 text-[#777]">
        <ArrowLeft className="size-3.5 text-[#ababab]" strokeWidth={1.6} />
        <div className="flex items-center gap-2.5">
          <Copy className="size-3.5" strokeWidth={1.6} />
          <Star className="size-3.5" strokeWidth={1.6} />
        </div>
      </div>

      <div className="shrink-0 px-3 pt-1.5 pb-3">
        <div className="text-[20px] leading-6 font-semibold text-[#f1f1f1]">
          {mobileStats.narrative.title}
        </div>
        <p className="mt-1 text-[11px] leading-4 text-[#777]">{mobileStats.narrative.summary}</p>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px] text-[#777]">
          <span>{mobileStats.postCount.toLocaleString('en-US')} posts</span>
          {mobileStats.creatorCount !== null && (
            <>
              <span>·</span>
              <span>{mobileStats.creatorCount.toLocaleString('en-US')} accounts</span>
            </>
          )}
          <span>·</span>
          <span className="inline-flex items-center gap-1">
            {mobileStats.onX && <PlatformIcon platform="x" size={8} />}
            {mobileStats.onTiktok && <PlatformIcon platform="tiktok" size={8} />}
          </span>
          <span>·</span>
          <span>First seen {ago(mobileStats.narrative.firstSeenMin)} ago</span>
        </div>

        <div className="mt-3 flex gap-2 overflow-hidden">
          {mobileCarousel.map((item, idx) => (
            <div
              key={item.id}
              className={`relative h-[120px] w-[190px] shrink-0 overflow-hidden rounded-[6px] bg-[#111] ring-1 ring-inset ring-[#1b1b1b] ${
                visible ? 'insidor-reveal-in' : 'opacity-0'
              }`}
              style={
                visible
                  ? ({
                      '--rv-delay': `${0.14 + idx * 0.05}s`,
                      '--rv-dur': '0.5s',
                      '--rv-y': '10px',
                      '--rv-scale': 0.97,
                    } as CSSProperties)
                  : undefined
              }
            >
              <ShowcasePicture src={item.media.src} />
              {item.media.kind === 'video' && (
                <span className="absolute bottom-1.5 left-1.5 inline-flex size-5 items-center justify-center rounded-full bg-black/75 text-[#f1f1f1]">
                  <Play className="size-2 fill-current" />
                </span>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="flex-1 border-t border-[#1b1b1b] px-3 py-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-[9px] text-[#777]">Combined views over time</div>
            <div className="mt-1 flex items-center gap-1.5">
              <span className="text-[14px] leading-4 text-[#f1f1f1]">{compact(mobileStats.views)}</span>
              <span className="rounded-pill bg-[#2dff54]/10 px-1.5 py-0.5 text-[8px] text-[#2dff54]">
                {mobileStats.narrative.viewsGained24h === null ? '— 24h' : `+${compact(mobileStats.narrative.viewsGained24h)} 24h`}
              </span>
            </div>
          </div>
          <div className="inline-flex items-center gap-0.5 text-[9.5px] leading-3">
            <span className="rounded-pill px-2 py-1 text-[#777]">1H</span>
            <span className="rounded-pill px-2 py-1 text-[#777]">6H</span>
            <span className="rounded-pill bg-[#1b1b1b] px-2 py-1 text-[#f1f1f1]">All</span>
          </div>
        </div>
        <div className="mt-2">
          <StaticViewsCurve
            values={mobileStats.spark}
            badgeLabel={compact(mobileStats.views)}
            height={102}
            gradId="landing-narr-mobile-grad"
            animate={visible}
          />
        </div>
      </div>

      <div className="flex shrink-0 items-center justify-between border-t border-[#1b1b1b] px-3 py-2.5 text-[9px] text-[#777]">
        <span>Coins on this narrative</span>
        <span className="text-[#5e5e5e]">{mobileStats.allCoins.length} verified</span>
      </div>

      <div className="flex shrink-0 items-center justify-around border-t border-white/[0.08] bg-black/95 px-2 py-2.5 text-[#5e5e5e]">
        <AssetIcon name="home" size={15} className="opacity-40" />
        <AssetIcon name="search" size={15} className="opacity-40" />
        <AssetIcon name="layers" size={15} className="opacity-100 brightness-150" />
        <AssetIcon name="coins" size={15} className="opacity-40" />
        <AssetIcon name="starNav" size={15} className="opacity-40" />
        <img
          src={SHOWCASE_AVATAR}
          alt=""
          loading="lazy"
          decoding="async"
          className="size-[18px] rounded-full object-cover opacity-55 ring-1 ring-[#1b1b1b]"
        />
      </div>
      </Squircle>
    </div>
  )
}
