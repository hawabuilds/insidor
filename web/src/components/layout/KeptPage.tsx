/*
 * A TAB PAGE THAT STAYS WHERE IT WAS LEFT.
 *
 * The owner (2026-12-11): "Every page shouldn't be rendering each time. It should work like a real
 * app." Until now every tab but Posts was taken down when left and built again, faded in, from
 * the top, when opened again. A page here is built the first time it is opened and then only
 * hidden (React's <Activity>): going back shows it at once, as it was, at the place it was scrolled
 * to, with no fade.
 *
 * Why <Activity> and not a plain hidden div: while hidden, a page's effects are taken down, so its
 * timers stop and the coins it asked to keep priced (`wantCaps`) are let go, exactly as when it was
 * unmounted. The server is asked nothing more for a hidden page than for a closed one. When it is
 * shown again its effects run again, which is what reads it fresh behind what is already drawn.
 *
 * Nor is a hidden page drawn again on every tick of the store: it is given the store as it was when
 * it was hidden (`HeldStore`) and the same children, so React skips it until it is shown.
 *
 * Scroll: a browser forgets a box's scroll while it is not displayed, so the place in every
 * scrolled box is noted as it scrolls and put back the moment the page is shown again, before it
 * is painted.
 *
 * What breaks if changed carelessly: fading the page in on every showing (the old flash), or
 * keeping a page that is someone else's (another member's profile is a fresh page each time; only
 * the member's own pages are kept).
 */
import { Activity, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { HeldStore } from '@/app/providers/StoreProvider'
import { Reveal } from '@/components/shared/Reveal'

export function KeptPage({ show, children }: { show: boolean; children: ReactNode }) {
  const [opened, setOpened] = useState(show)
  if (show && !opened) setOpened(true)
  /* Faded in the first time only: a page shown again is simply there. */
  const [first, setFirst] = useState(true)
  const box = useRef<HTMLDivElement>(null)
  const places = useRef(new Map<Element, number>())
  const shown = useRef(children)
  if (show) shown.current = children

  useLayoutEffect(() => {
    if (!show) return
    for (const [el, top] of places.current) {
      if (!el.isConnected) places.current.delete(el)
      else if (el.scrollTop !== top) el.scrollTop = top
    }
  }, [show])

  if (!opened) return null
  return (
    <Activity mode={show ? 'visible' : 'hidden'}>
      <div
        ref={box}
        className={first ? 'h-full animate-view-in' : 'h-full'}
        onAnimationEnd={(e) => e.target === box.current && setFirst(false)}
        onScrollCapture={(e) => {
          if (show && e.target instanceof Element) places.current.set(e.target, e.target.scrollTop)
        }}
      >
        {/* ★ A page opened the first time shows with its pictures in, not before them (the owner, 2026-12-12: "like
            bang"); Reveal keeps it unseen until the pictures in view have loaded, for at most 1.5 s. */}
        <Reveal ready placeholder={null} className="h-full">
          <HeldStore held={!show}>{shown.current}</HeldStore>
        </Reveal>
      </div>
    </Activity>
  )
}
