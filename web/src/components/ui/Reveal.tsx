import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'

type RevealProps = {
  children: ReactNode
  className?: string
  trigger?: 'mount' | 'inView'
  delay?: number
  duration?: number
  y?: number
  scale?: number
  blur?: number
  rootMargin?: string
}

export function Reveal({
  children,
  className = '',
  trigger = 'inView',
  delay = 0,
  duration = 0.64,
  y = 18,
  scale = 1,
  blur = 0,
  rootMargin = '0px 0px -24px 0px',
}: RevealProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(trigger === 'mount')

  useEffect(() => {
    if (trigger === 'mount' || visible) return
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
      { threshold: 0.05, rootMargin },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [trigger, visible, rootMargin])

  const style: CSSProperties = visible
    ? ({
        '--rv-delay': `${delay}s`,
        '--rv-dur': `${duration}s`,
        '--rv-y': `${y}px`,
        '--rv-scale': scale,
        ...(blur > 0 ? { '--rv-blur': `${blur}px` } : {}),
      } as CSSProperties)
    : { opacity: 0 }

  return (
    <div
      ref={ref}
      className={`${visible ? `insidor-reveal-in ${blur > 0 ? 'insidor-reveal-blur' : ''}` : ''} ${className}`}
      style={style}
    >
      {children}
    </div>
  )
}
