import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { isPreloaded } from '@/lib/pictures'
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
  /*
   * ★ A PICTURE ALREADY IN THE BROWSER IS SHOWN AT ONCE (the owner, 2026-12-12: everything on a page "like bang").
   * The blur-up fade is for a picture still coming; one fetched ahead (lib/pictures.ts) or cached paints sharp on
   * its first frame, with no fade, and a picture still coming carries `data-pending` so a page waiting to show
   * itself whole (components/shared/Reveal.tsx) waits for it.
   */
  const [loaded, setLoaded] = useState(() => isPreloaded(src))
  const [instant, setInstant] = useState(() => isPreloaded(src))
  const imgRef = useRef<HTMLImageElement>(null)
  useLayoutEffect(() => {
    const img = imgRef.current
    if (img && img.complete && img.naturalWidth > 0) {
      setInstant(true)
      setLoaded(true)
    }
  }, [src])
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
        className={`pointer-events-none absolute inset-0 ${instant ? '' : 'transition-opacity duration-300 ease-out'} ${loaded ? 'opacity-0' : 'opacity-100'}`}
        style={{ background: placeholderBg }}
      />
      <img
        ref={imgRef}
        data-pending={loaded ? undefined : ''}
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
        className={`${instant ? '' : 'transition-[opacity,filter,transform] duration-300 ease-[var(--ease-out-quint)]'} ${
          loaded ? 'scale-100 opacity-100 blur-0' : 'scale-[1.04] opacity-0 blur-md'
        } ${className}`}
      />
    </>
  )
}
