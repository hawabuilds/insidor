/*
 * THE KEYHOLE WITH THE VIOLET RIM: the Insidor mark without its square tile, the version the owner
 * chose for the landing page (2026-12-08), used here as the Board tab's icon on phones. Board is
 * the record of the coins Insidor itself called, so the brand mark is its icon.
 *
 * Drawn from the same paths as the landing page's mark (a dark keyhole, a violet gradient rim, the
 * white eye looking a little ahead), not redrawn by eye, so the two never drift apart.
 *
 * What breaks if changed carelessly: the gradient's id must be unique per drawing (`useId`); two
 * marks on one page sharing an id would both take the first one's colours, and a hidden first one
 * leaves the second with none.
 */
import { useId } from 'react'

const KEYHOLE = 'M50 12 a24 24 0 0 1 14.6 43 L71 88 H29 l6.4-33 A24 24 0 0 1 50 12 Z'

export function KeyholeMark({ size = 24, className = '' }: { size?: number; className?: string }) {
  const id = useId().replace(/:/g, '')
  return (
    <svg viewBox="16 2 68 96" height={size} width={(size * 68) / 96} className={className} aria-hidden xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id={`rim${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#a47bff" />
          <stop offset="1" stopColor="#6d3df0" />
        </linearGradient>
      </defs>
      <path d={KEYHOLE} fill={`url(#rim${id})`} stroke={`url(#rim${id})`} strokeWidth={16} strokeLinejoin="round" />
      <path d={KEYHOLE} fill="#0d0b16" />
      <ellipse cx="50" cy="36" rx="16" ry="10.5" fill="#fff" />
      <circle cx="54" cy="36" r="6.8" fill="#0d0b16" />
      <circle cx="56.2" cy="33.6" r="2.1" fill="#fff" />
    </svg>
  )
}
