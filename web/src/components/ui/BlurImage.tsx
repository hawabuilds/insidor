import { useEffect, useMemo, useState } from 'react'
import { pictureFallback } from '@/data/live'

const BLUR_PALETTES = [
  ['#221933', '#151b26', '#2a1f3d'],
  ['#1b222e', '#141920', '#232034'],
  ['#241d29', '#17171c', '#1c2430'],
  ['#1d2424', '#14181a', '#24202e'],
  ['#261c24', '#16161b', '#1d222c'],
  ['#1a202c', '#151519', '#271e36'],
]

function hashString(input: string): number {
  let h = 2166136261
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return Math.abs(h)
}

export function BlurImage({
  src,
  alt = '',
  loading = 'lazy',
  className = '',
  draggable = false,
  onError,
  onSize,
  style,
}: {
  src: string
  alt?: string
  loading?: 'lazy' | 'eager'
  className?: string
  draggable?: boolean
  onError?: () => void
  /** The picture's own size once it has loaded. */
  onSize?: (width: number, height: number) => void
  style?: React.CSSProperties
}) {
  const [loaded, setLoaded] = useState(false)
  /* The site's own picture first; our stored copy when that one has expired or is refused. */
  const [useSecond, setUseSecond] = useState(false)
  useEffect(() => setUseSecond(false), [src])
  const second = pictureFallback.get(src)
  const shown = useSecond && second ? second : src

  const placeholderBg = useMemo(() => {
    const h = hashString(src)
    const [a, b, c] = BLUR_PALETTES[h % BLUR_PALETTES.length]
    const x1 = 18 + (h % 35)
    const y1 = 16 + ((h >> 3) % 35)
    const x2 = 58 + ((h >> 6) % 28)
    const y2 = 55 + ((h >> 9) % 30)
    return `radial-gradient(circle at ${x1}% ${y1}%, ${c} 0%, transparent 62%), radial-gradient(circle at ${x2}% ${y2}%, ${a} 0%, ${b} 75%)`
  }, [src])

  return (
    <>
      <span
        aria-hidden
        className={`pointer-events-none absolute inset-0 transition-opacity duration-300 ease-out ${loaded ? 'opacity-0' : 'opacity-100'}`}
        style={{ background: placeholderBg }}
      />
      <img
        src={shown}
        alt={alt}
        loading={loading}
        decoding="async"
        draggable={draggable}
        style={style}
        onLoad={(e) => {
          setLoaded(true)
          const img = e.currentTarget
          if (img.naturalWidth > 0 && img.naturalHeight > 0) onSize?.(img.naturalWidth, img.naturalHeight)
        }}
        onError={() => {
          if (!useSecond && second) {
            setUseSecond(true)
            return
          }
          setLoaded(true)
          onError?.()
        }}
        className={`transition-[opacity,filter,transform] duration-300 ease-[var(--ease-out-quint)] ${
          loaded ? 'scale-100 opacity-100 blur-0' : 'scale-[1.04] opacity-0 blur-md'
        } ${className}`}
      />
    </>
  )
}
