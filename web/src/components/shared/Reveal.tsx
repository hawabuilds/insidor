import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

/*
 * DRAWS A PAGE ONCE, WHOLE, PICTURES INCLUDED (the owner, 2026-12-12: "I need everything loading together like
 * bang when you go on a page").
 *
 * Until `ready` (its reads have landed, hooks/usePrepared.ts) it shows the page's own placeholder. Then it lays
 * the page out unseen and shows it only when every picture on screen has been fetched and decoded, so faces,
 * coin logos and post pictures arrive in the same frame as the words beside them, not one by one after.
 * A picture that does not come within `pictureMs` is not waited for: a slow picture host must not hold a page.
 *
 * Only pictures inside the screen are waited for: one further down loads lazily and would never come.
 *
 * What breaks if changed carelessly: wait on every picture and a long list never shows; drop the limit and a
 * dead picture link blanks the page.
 */
export function Reveal({ ready, placeholder, children, pictureMs = 1_500, className = '' }: { ready: boolean; placeholder: ReactNode; children: ReactNode; pictureMs?: number; className?: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [shown, setShown] = useState(false)
  useLayoutEffect(() => {
    if (!ready) {
      setShown(false)
      return
    }
    const el = box.current
    if (!el) return
    let done = false
    const show = () => {
      if (done) return
      done = true
      setShown(true)
    }
    const waiting = () =>
      [...el.querySelectorAll('img')].filter((img) => {
        /* Complete and not still trying another picture (a coin logo's chain, components/shared/Avatar.tsx). */
        if (img.complete && !img.hasAttribute('data-pending')) return false
        if (img.complete && img.naturalWidth > 0) return false
        const r = img.getBoundingClientRect()
        return r.width > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth
      })
    const check = () => {
      if (waiting().length === 0) show()
    }
    /* Pictures already in the browser's cache are complete at once: no frame is spent waiting for them. */
    check()
    const tick = window.setInterval(check, 30)
    const limit = window.setTimeout(show, pictureMs)
    return () => {
      done = true
      window.clearInterval(tick)
      window.clearTimeout(limit)
    }
  }, [ready, pictureMs])
  /* The overlay needs a positioned box; a caller that places the page itself (absolute, fixed) already gives one. */
  const box_ = /(^|\s)(absolute|fixed|sticky)(\s|$)/.test(className) ? className : `relative ${className}`
  if (!ready) return <div className={className}>{placeholder}</div>
  /* While the pictures come, the page is laid out unseen under its placeholder, so the frame never goes blank. */
  return (
    <div className={box_}>
      <div ref={box} className="h-full w-full" style={shown ? undefined : { opacity: 0, pointerEvents: 'none' }}>
        {children}
      </div>
      {!shown && <div className="absolute inset-0">{placeholder}</div>}
    </div>
  )
}

/*
 * SWAPS ONE WHOLE VIEW FOR THE NEXT, PICTURES INCLUDED (the search box, 2026-12-12). While the view named `id`
 * is new, the one before stays on screen and the new one is laid out unseen beneath it; the swap happens when
 * the new one's pictures are in (or after `pictureMs`). So typing never shows rows without their logos, or a
 * logo popping in after its name. The same `id` drawn again updates in place, as any view does.
 */
export function Settle({ id, children, pictureMs = 1_000 }: { id: string; children: ReactNode; pictureMs?: number }) {
  const [shownId, setShownId] = useState(id)
  /* What was last drawn for the shown id, kept on screen while the next one gets its pictures. */
  const last = useRef<ReactNode>(children)
  const next = useRef<HTMLDivElement>(null)
  const fresh = shownId !== id
  if (!fresh) last.current = children
  useLayoutEffect(() => {
    if (!fresh) return
    const el = next.current
    let done = false
    const swap = () => {
      if (done) return
      done = true
      setShownId(id)
    }
    const check = () => {
      if (!el) return swap()
      const waiting = [...el.querySelectorAll('img')].some((img) => (!img.complete || (img.hasAttribute('data-pending') && img.naturalWidth === 0)) && img.getBoundingClientRect().width > 0)
      if (!waiting) swap()
    }
    check()
    const tick = window.setInterval(check, 30)
    const limit = window.setTimeout(swap, pictureMs)
    return () => {
      done = true
      window.clearInterval(tick)
      window.clearTimeout(limit)
    }
  }, [fresh, id, pictureMs])
  if (!fresh) return <>{children}</>
  return (
    <div className="relative">
      <div>{last.current}</div>
      <div ref={next} aria-hidden className="pointer-events-none absolute inset-x-0 top-0 opacity-0">
        {children}
      </div>
    </div>
  )
}
