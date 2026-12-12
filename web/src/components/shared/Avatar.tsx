import { useEffect, useState } from 'react'
import { BlurImage } from '@/components/ui/BlurImage'
import { AssetIcon } from '@/components/ui/Icon'
import { pictureFallback } from '@/data/live'
import { coinLogoSources, logoNext, logoStart, logoWorked } from '@/lib/coinLogo'
import { pct } from '@/lib/format'
import type { Account, Media, Token } from '@/types/domain'

export function Avatar({ account, size = 32 }: { account: Account; size?: number }) {
  /* Their picture first; our stored copy when theirs does not answer; initials when neither does. */
  const [tries, setTries] = useState(0)
  const second = account.avatar ? pictureFallback.get(account.avatar) : undefined
  const src = tries === 0 ? account.avatar : tries === 1 ? second : undefined
  const setFailed = (_: boolean) => setTries((t) => t + 1)
  const [loaded, setLoaded] = useState(false)
  if (src) {
    return (
      <img
        src={src}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
        onLoad={() => setLoaded(true)}
        data-pending={loaded ? undefined : ''}
        className="shrink-0 rounded-full bg-surface object-cover ring-1 ring-inset ring-line"
        style={{ width: size, height: size }}
      />
    )
  }
  const initials = account.name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase()
  return (
    <span
      className="cap-trim inline-flex shrink-0 items-center justify-center rounded-full bg-raised font-normal text-fg-2 ring-1 ring-inset ring-line select-none lg:font-medium"
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.36),
      }}
      aria-hidden
    >
      {initials}
    </span>
  )
}

export function CoinImage({
  token,
  size = 32,
  round = false,
  transitionName,
}: {
  token: Token
  size?: number
  round?: boolean
  transitionName?: string
}) {
  /* The same chain of pictures as the phone (lib/coinLogo.ts): our copy, the launchpad's, then the coin's own on several gateways. */
  const sources = coinLogoSources(token.id, token.logo, token.logoAlt)
  const [tries, setTries] = useState(() => logoStart(token.id, sources))
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    setTries(logoStart(token.id, coinLogoSources(token.id, token.logo, token.logoAlt)))
    setLoaded(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new coin starts its own chain
  }, [token.id])
  const src = sources[tries]
  const setFailed = (_: boolean) => setTries((t) => logoNext(sources, t))
  const r = round ? 9999 : size <= 20 ? 4 : size <= 40 ? 6 : 8
  const vtStyle = transitionName ? ({ viewTransitionName: transitionName } as React.CSSProperties) : undefined
  if (src) {
    return (
      <img
        src={src}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
        onLoad={() => (logoWorked(token.id, src), setLoaded(true))}
        data-pending={loaded ? undefined : ''}
        className={`shrink-0 ${round ? 'rounded-full' : 'rounded-coin'} bg-surface object-cover ring-1 ring-inset ring-line`}
        style={{ width: size, height: size, borderRadius: r, ...vtStyle }}
      />
    )
  }
  return (
    <span
      className={`cap-trim inline-flex shrink-0 items-center justify-center ${round ? 'rounded-full' : 'rounded-coin'} bg-raised font-normal text-fg-2 ring-1 ring-inset ring-line select-none lg:font-medium`}
      style={{
        width: size,
        height: size,
        borderRadius: r,
        fontSize: Math.round(size * 0.38),
        ...vtStyle,
      }}
      aria-hidden
    >
      {token.ticker[0] ?? '?'}
    </span>
  )
}

export function CoinSlot() {
  return <span className="size-8 shrink-0 rounded-coin border border-dashed border-fg-5" aria-hidden />
}

export function NarrativeThumb({
  media,
  size = 44,
  active,
  className = '',
  transitionName,
}: {
  media?: Media
  size?: number
  active?: boolean
  className?: string
  transitionName?: string
}) {
  const [failed, setFailed] = useState(false)
  const radius = size <= 36 ? 8 : size <= 56 ? 10 : 12
  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-card bg-surface ring-1 ring-inset transition-[box-shadow,transform] duration-200 ${
        active ? 'ring-accent/50' : 'ring-line'
      } ${className}`}
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        ...(transitionName ? ({ viewTransitionName: transitionName } as React.CSSProperties) : undefined),
      }}
    >
      {media && !failed ? (
        <BlurImage
          src={media.src}
          onError={() => setFailed(true)}
          className="absolute inset-0 size-full object-cover group-hover:scale-[1.06]"
        />
      ) : (
        <AssetIcon name="layers" size={Math.round(size * 0.42)} />
      )}
    </span>
  )
}

export function Change({ value, className = 'text-10', digits = 0 }: { value: number | null | undefined; className?: string; digits?: number }) {
  /* No reading is a dash, not "0%": flat is a claim about the price. */
  if (value == null) return <span className={`whitespace-nowrap text-fg-4 ${className}`}>—</span>
  const c = value > 0.05 ? 'text-up' : value < -0.05 ? 'text-down' : 'text-fg-3'
  return <span className={`whitespace-nowrap tabular-nums ${c} ${className}`}>{pct(value, Math.abs(value) < 10 ? Math.max(digits, 1) : digits)}</span>
}
