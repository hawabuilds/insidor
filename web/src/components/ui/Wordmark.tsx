/*
 * The name as the brand mark: lowercase "insidor" in the violet-to-white gradient, with no
 * square logo beside it. The owners chose this for the landing page (8 Dec 2026) and the app
 * carries the same mark, so the door and the room behind it read as one place.
 *
 * Same size, weight and spacing as the landing nav (28px, 32px on a desktop), on purpose: the
 * owner asked for the two to match exactly, so no surface passes its own size.
 *
 * Its own file because the landing nav, the app's top bar (desktop and phone) and the sign-in
 * screens all draw it; a second copy would drift in size or colour. The gradient itself is the
 * `.wordmark` rule in styles/globals.css: change it there and every surface follows.
 */
export function Wordmark({ className = '' }: { className?: string }) {
  return (
    <span
      role="img"
      aria-label="Insidor"
      className={`wordmark text-[28px] leading-none font-medium tracking-[-0.03em] select-none lg:text-[32px] ${className}`}
    >
      insidor
    </span>
  )
}
