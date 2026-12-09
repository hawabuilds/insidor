/*
 * The landing hero's moving picture. Responsible for the door scene and its
 * motion only: churning smoke, the keyhole's pulse, floating dust, and a beam
 * that tilts up and down. It also tells the hero text where the light is, so
 * the words nearest the beam turn white.
 *
 * Kept out of LandingPage so the page stays about layout and copy. The beam
 * answers the pointer's height only (never its left-right position) and on a
 * phone, where there is no pointer, it sways by itself and follows a finger
 * for a moment. Change that carelessly and the "glowing ball chasing the
 * cursor" the owner rejected comes back.
 */
import { useEffect, useMemo, useRef, type CSSProperties } from 'react'
import './HeroScene.css'

const KEYHOLE_Y = 0.445
const IMAGE = '/assets/hero-door.jpg'

type Mote = { left: string; top: string; dx: string; dy: string; dur: string; delay: string }

/* Fixed pseudo-random dust so the scene is identical on every load and render. */
function makeMotes(count: number): Mote[] {
  let seed = 7
  const rnd = () => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  return Array.from({ length: count }, () => {
    const d = rnd()
    return {
      left: `${84 - d * 36}%`,
      top: `${44.5 + (rnd() - 0.5) * (6 + d * 26)}%`,
      dx: `${-6 - rnd() * 8}cqw`,
      dy: `${(rnd() - 0.5) * 5}cqw`,
      dur: `${7 + rnd() * 9}s`,
      delay: `${-rnd() * 12}s`,
    }
  })
}

export function HeroScene({ phone }: { phone: boolean }) {
  const rootRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLDivElement>(null)
  const motes = useMemo(() => makeMotes(phone ? 12 : 22), [phone])

  useEffect(() => {
    const root = rootRef.current
    const canvas = canvasRef.current
    if (!root || !canvas) return
    const section = root.parentElement
    if (!section) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    const lit = Array.from(section.querySelectorAll<HTMLElement>('[data-hero-lit]'))
    /* A phone's beam sways in CSS (HeroScene.css `hs-sway`): nothing is re-drawn from here each frame. */
    if (phone) {
      for (const el of lit) el.classList.add('hero-lit--phone')
      return () => {
        for (const el of lit) el.classList.remove('hero-lit--phone')
      }
    }
    let pointerX = 0.35
    let pointerY = 0.5
    let x = pointerX
    let y = pointerY
    let touchY: number | null = null
    let touchUntil = 0
    let visible = true
    let frame = 0

    const onPointer = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect()
      if (!r.width || !r.height) return
      pointerX = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))
      pointerY = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))
      if (phone) {
        touchY = pointerY
        touchUntil = performance.now() + 2500
      }
    }

    const tick = (t: number) => {
      frame = requestAnimationFrame(tick)
      if (!visible) return
      if (phone) {
        const sway = 0.5 + 0.34 * Math.sin(t / 2400)
        const goal = touchY !== null && t < touchUntil ? touchY : sway
        y += (goal - y) * 0.06
        root.style.setProperty('--hs-ang', `${(222 + (KEYHOLE_Y - y) * 56).toFixed(2)}deg`)
        for (const el of lit) el.style.setProperty('--lx', `${(50 + (y - 0.5) * 110).toFixed(1)}%`)
        return
      }
      x += (pointerX - x) * 0.08
      y += (pointerY - y) * 0.08
      root.style.setProperty('--hs-ang', `${(270 + (KEYHOLE_Y - y) * 62).toFixed(2)}deg`)
      const r = canvas.getBoundingClientRect()
      const px = r.left + x * r.width
      const py = r.top + y * r.height
      for (const el of lit) {
        const b = el.getBoundingClientRect()
        el.style.setProperty('--lx', `${(px - b.left).toFixed(1)}px`)
        el.style.setProperty('--ly', `${(py - b.top).toFixed(1)}px`)
      }
    }

    /* The warp is the costly part: stop drawing it once the hero has scrolled away. */
    const io = new IntersectionObserver((entries) => {
      visible = entries[0]?.isIntersecting ?? true
      root.classList.toggle('hs--paused', !visible)
    })
    io.observe(root)

    window.addEventListener('pointermove', onPointer, { passive: true })
    window.addEventListener('pointerdown', onPointer, { passive: true })
    frame = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(frame)
      io.disconnect()
      window.removeEventListener('pointermove', onPointer)
      window.removeEventListener('pointerdown', onPointer)
    }
  }, [phone])

  const fade = <div className="hs-fade" />

  return (
    <div ref={rootRef} aria-hidden data-slot="hero-image" className={`hs ${phone ? 'hs--phone' : 'hs--wide'}`}>
      <svg width="0" height="0" style={{ position: 'absolute' }}>
        <filter id="hsWarp" x="-5%" y="-5%" width="110%" height="110%">
          <feTurbulence type="fractalNoise" baseFrequency=".008 .014" numOctaves="2" seed="7">
            <animate attributeName="baseFrequency" dur="26s" values=".008 .014;.016 .008;.008 .014" repeatCount="indefinite" />
          </feTurbulence>
          <feDisplacementMap in="SourceGraphic" scale="44" xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </svg>
      <div className="hs-box">
        <div ref={canvasRef} className="hs-canvas insidor-hero-img-in">
          <img src={IMAGE} alt="" fetchPriority="high" decoding="async" />
          <div className="hs-smoke">
            <img src={IMAGE} alt="" decoding="async" />
          </div>
          <div className="hs-glow" />
          <div className="hs-ray" />
          {motes.map((m, i) => (
            <span
              key={i}
              className="hs-mote"
              style={{ left: m.left, top: m.top, animationDuration: m.dur, animationDelay: m.delay, '--dx': m.dx, '--dy': m.dy } as CSSProperties}
            />
          ))}
        </div>
        {phone ? fade : null}
      </div>
      {phone ? null : fade}
    </div>
  )
}
