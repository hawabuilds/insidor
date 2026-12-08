import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { getSvgPath } from 'figma-squircle'
import { useMediaQuery } from '@/hooks/useMediaQuery'

type SquircleProps = {
  cornerRadius: number
  desktopCornerRadius?: number
  cornerSmoothing?: number
  stroke?: string
  strokeWidth?: number
  strokeOpacity?: number
  strokePosition?: 'center' | 'inside'
  className?: string
  wrapperClassName?: string
  style?: CSSProperties
  children: ReactNode
}

export function Squircle({
  cornerRadius,
  desktopCornerRadius,
  cornerSmoothing = 0.6,
  stroke,
  strokeWidth = 1,
  strokeOpacity = 1,
  strokePosition = 'center',
  className = '',
  wrapperClassName = '',
  style,
  children,
}: SquircleProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const isDesktop = useMediaQuery('(min-width: 1024px)')
  const effectiveRadius = desktopCornerRadius !== undefined && isDesktop ? desktopCornerRadius : cornerRadius

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => {
      const width = el.offsetWidth
      const height = el.offsetHeight
      setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const clipSvgPath = useMemo(() => {
    if (size.width <= 0 || size.height <= 0) return ''
    return getSvgPath({
      width: size.width,
      height: size.height,
      cornerRadius: effectiveRadius,
      cornerSmoothing,
    })
  }, [size.width, size.height, effectiveRadius, cornerSmoothing])

  const strokeSvgPath = useMemo(() => {
    if (!stroke || size.width <= 0 || size.height <= 0) return ''
    if (strokePosition === 'center') return clipSvgPath
    const inset = strokeWidth / 2
    return getSvgPath({
      width: Math.max(0, size.width - strokeWidth),
      height: Math.max(0, size.height - strokeWidth),
      cornerRadius: Math.max(0, effectiveRadius - inset),
      cornerSmoothing,
    })
  }, [stroke, strokePosition, strokeWidth, clipSvgPath, size.width, size.height, effectiveRadius, cornerSmoothing])

  const clippedStyle: CSSProperties = {
    ...style,
    borderRadius: effectiveRadius,
    ...(clipSvgPath ? { clipPath: `path('${clipSvgPath}')` } : {}),
  }

  const insetOffset = strokePosition === 'inside' ? strokeWidth / 2 : 0

  return (
    <div className={`relative ${wrapperClassName}`}>
      <div ref={ref} className={className} style={clippedStyle}>
        {children}
      </div>
      {stroke && strokeSvgPath && (
        <svg
          aria-hidden
          width={size.width}
          height={size.height}
          viewBox={`0 0 ${size.width} ${size.height}`}
          className="pointer-events-none absolute inset-0 size-full overflow-visible"
        >
          <path
            d={strokeSvgPath}
            transform={insetOffset ? `translate(${insetOffset}, ${insetOffset})` : undefined}
            fill="none"
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeOpacity={strokeOpacity}
          />
        </svg>
      )}
    </div>
  )
}
