import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import gsap from 'gsap'
import { ScrollSmoother } from 'gsap/ScrollSmoother'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { ArcAccordion } from '@/components/ui/ArcAccordion'
import { Logo } from '@/components/ui/Icon'
import { Wordmark } from '@/components/ui/Wordmark'
import { Reveal } from '@/components/ui/Reveal'
import { TextReveal } from '@/components/ui/TextReveal'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { HeroScene } from './HeroScene'
import { HowItWorksSection } from './HowItWorksSection'
import { INSIDOR_FAQ } from './landingData'
import { CtaAuraBanner, LegalModal, SectionBadge } from './LandingPrimitives'
import { NarrativesShowcase } from './LandingShowcases'

gsap.registerPlugin(ScrollTrigger, ScrollSmoother)

const FAQ_ITEMS = INSIDOR_FAQ.map((item) => ({
  id: item.id,
  title: item.question,
  content: item.answer,
}))

type LandingPageProps = {
  onOpenAuth: (mode: 'login' | 'signup') => void
}

export function LandingPage({ onOpenAuth }: LandingPageProps) {
  const isDesktop = useMediaQuery('(min-width: 1024px)')
  const isPhone = useMediaQuery('(max-width: 639px)')
  const wrapperRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const smootherRef = useRef<ScrollSmoother | null>(null)
  const faqRefreshTimerRef = useRef<number | null>(null)

  const [navSolid, setNavSolid] = useState(false)
  const [legalKind, setLegalKind] = useState<'privacy' | 'cookies' | null>(null)

  const scrollToTarget = useCallback((selector: string | number) => {
    const smoother = smootherRef.current ?? ScrollSmoother.get()
    if (smoother) {
      smoother.scrollTo(selector, true, 'top top')
      return
    }
    if (typeof selector === 'number') {
      window.scrollTo({ top: selector, behavior: 'smooth' })
      return
    }
    const el = document.querySelector(selector)
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [])

  useLayoutEffect(() => {
    const wrapper = wrapperRef.current
    const content = contentRef.current
    if (!wrapper || !content) return

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    if (!isDesktop) {
      let solid = window.scrollY > 40
      setNavSolid(solid)
      const onScroll = () => {
        const next = window.scrollY > 40
        if (next !== solid) {
          solid = next
          setNavSolid(next)
        }
      }
      window.addEventListener('scroll', onScroll, { passive: true })
      return () => window.removeEventListener('scroll', onScroll)
    }

    const ctx = gsap.context(() => {
      if (!reducedMotion) {
        smootherRef.current = ScrollSmoother.create({
          wrapper,
          content,
          smooth: 1.15,
          effects: true,
          smoothTouch: false,
        })
      }

      ScrollTrigger.create({
        start: 40,
        end: 'max',
        onEnter: () => setNavSolid(true),
        onLeaveBack: () => setNavSolid(false),
      })
    }, wrapper)

    let cancelled = false
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready.then(() => {
        if (!cancelled) ScrollTrigger.refresh()
      })
    }

    return () => {
      cancelled = true
      ctx.revert()
      smootherRef.current?.kill()
      smootherRef.current = null
      document.body.style.height = ''
      ScrollTrigger.refresh()
    }
  }, [isDesktop])

  const handleFaqOpenChange = useCallback(() => {
    if (!isDesktop) return
    if (faqRefreshTimerRef.current !== null) {
      window.clearTimeout(faqRefreshTimerRef.current)
    }
    faqRefreshTimerRef.current = window.setTimeout(() => {
      ScrollTrigger.refresh()
      faqRefreshTimerRef.current = null
    }, 340)
  }, [isDesktop])

  useEffect(() => {
    return () => {
      if (faqRefreshTimerRef.current !== null) {
        window.clearTimeout(faqRefreshTimerRef.current)
      }
    }
  }, [])

  return (
    <div className="min-h-screen bg-black text-[#f1f1f1] selection:bg-[#9945ff]/40">
      <header
        /* Below the phone's status bar in a home-screen app, which draws the page under it (the owner, 2026-12-09). */
        style={{ paddingTop: 'env(safe-area-inset-top)' }}
        className={`fixed inset-x-0 top-0 z-50 transition-[background-color,border-color] duration-200 ${
          navSolid
            ? 'border-b border-white/[0.06] bg-black/92 lg:bg-black/80 lg:backdrop-blur-xl'
            : 'border-b border-transparent bg-transparent'
        }`}
      >
        <div className="mx-auto flex w-full max-w-[1440px] items-center justify-between px-[16px] py-[24px] lg:px-[84px] lg:py-[36px]">
          <Reveal trigger="mount" y={-10} delay={0.04} duration={0.54}>
            <button
              type="button"
              onClick={() => scrollToTarget(0)}
              aria-label="Insidor Home"
              className="inline-flex items-center transition-opacity hover:opacity-90"
            >
              <Wordmark />
            </button>
          </Reveal>

          <nav aria-label="Primary" className="hidden items-center gap-[32px] lg:flex">
            {[
              { label: 'How it works', href: '#how-it-works' },
              { label: 'Platform', href: '#platform' },
              { label: 'FAQ', href: '#faq' },
            ].map((item, idx) => (
              <Reveal key={item.href} trigger="mount" y={-10} delay={0.08 + idx * 0.045} duration={0.54}>
                <a
                  href={item.href}
                  onClick={(e) => {
                    e.preventDefault()
                    scrollToTarget(item.href)
                  }}
                  className="text-[16px] leading-[1.2] font-normal tracking-[-0.15px] text-white/60 transition-colors hover:text-white"
                >
                  {item.label}
                </a>
              </Reveal>
            ))}
          </nav>

          <Reveal
            trigger="mount"
            y={-10}
            delay={0.18}
            duration={0.54}
            className="flex items-center gap-[12px] sm:gap-[16px] lg:gap-[32px]"
          >
            <button
              type="button"
              onClick={() => onOpenAuth('login')}
              className="rounded-[100px] px-[18px] py-[12px] text-[14px] leading-[1.2] font-normal tracking-[-0.15px] text-[#f1f1f1] transition-colors hover:bg-white/[0.07] sm:px-[24px] sm:py-[14px] lg:text-[16px]"
            >
              Log in
            </button>
            <button
              type="button"
              onClick={() => onOpenAuth('signup')}
              className="rounded-[100px] bg-[#f1f1f1] px-[18px] py-[12px] text-[14px] leading-[1.2] font-normal tracking-[-0.15px] text-black transition-[background-color,transform] duration-150 hover:bg-white active:scale-[0.98] sm:px-[24px] sm:py-[14px] lg:text-[16px]"
            >
              Sign up
            </button>
          </Reveal>
        </div>
      </header>

      <div id="smooth-wrapper" ref={wrapperRef}>
        <div id="smooth-content" ref={contentRef}>
          <main>
            <section
              className={`relative flex min-h-[100svh] flex-col overflow-hidden bg-black lg:min-h-[min(100svh,1024px)] ${
                isPhone ? 'justify-start' : 'justify-center pt-20'
              }`}
            >
              <HeroScene phone={isPhone} />

              <div
                className={`relative z-10 mx-auto w-full max-w-[1440px] px-5 sm:px-6 lg:px-[84px] ${
                  isPhone ? 'pt-[108vw] pb-16' : 'py-16'
                }`}
              >
                <div className="mx-auto flex max-w-[340px] flex-col items-center text-center sm:max-w-[820px]">
                  <Reveal trigger="mount" delay={0.16} y={18} duration={0.9}>
                    <h1
                      data-hero-lit
                      className="hero-lit text-[36px] leading-[1.08] font-semibold tracking-[-0.03em] sm:text-[48px] lg:text-[60px] lg:tracking-[-0.025em]"
                    >
                      {isPhone ? (
                        <>
                          Every coin
                          <br />
                          starts as a post.
                        </>
                      ) : (
                        'Every coin starts as a post.'
                      )}
                    </h1>
                  </Reveal>

                  <Reveal trigger="mount" delay={0.3} y={14} duration={0.9}>
                    <p
                      data-hero-lit
                      className="hero-lit mt-[16px] text-[16px] leading-[1.4] font-normal tracking-[-0.15px] lg:text-[20px]"
                    >
                      Navigate attention markets on Solana.
                    </p>
                  </Reveal>

                  <Reveal trigger="mount" delay={0.44} y={12} scale={0.96} duration={0.9}>
                    <button
                      type="button"
                      onClick={() => onOpenAuth('signup')}
                      className="hero-pill mt-[28px] inline-flex items-center justify-center rounded-[100px] bg-[#f1f1f1] px-[26px] py-[14px] text-[16px] leading-[1.2] font-medium tracking-[-0.15px] text-black hover:bg-white"
                    >
                      Get early access
                    </button>
                  </Reveal>
                </div>
              </div>
            </section>

            <HowItWorksSection />

            <section id="platform" className="relative scroll-mt-20 bg-black px-4 pt-[88px] pb-[64px] lg:scroll-mt-24 lg:px-[88px] lg:pt-[120px] lg:pb-[96px]">
              <div className="mx-auto flex w-full max-w-[1264px] flex-col items-center gap-[48px]">
                <div className="flex max-w-[338px] flex-col items-center gap-[24px] text-center lg:max-w-[694px]">
                  <Reveal y={14}>
                    <SectionBadge>Narratives</SectionBadge>
                  </Reveal>

                  <div className="flex flex-col items-center gap-[8px] lg:gap-[12px]">
                    <TextReveal
                      as="h2"
                      trigger="inView"
                      delay={0.06}
                      text="Follow the story, not just one post"
                      className="text-[16px] leading-[1.2] font-normal tracking-[-0.64px] text-[#f1f1f1] lg:text-[48px] lg:font-light lg:tracking-[-1.92px] lg:text-white"
                    />
                    <Reveal y={14} delay={0.16}>
                      <p className="text-[12px] leading-[1.4] font-normal tracking-[-0.24px] text-white/80 lg:text-[16px] lg:tracking-[-0.32px]">
                        One meme, many posts, many coins. Insidor groups them into a narrative, so you can see how big it is, which coins are on it and whether it is still growing.
                      </p>
                    </Reveal>
                  </div>
                </div>

                <Reveal y={24} scale={0.985} delay={0.2} duration={0.74} className="w-full">
                  <NarrativesShowcase />
                </Reveal>
              </div>
            </section>

            <section id="faq" className="relative bg-black px-5 py-[64px] lg:px-[80px] lg:py-[96px]">
              <div className="mx-auto flex w-full max-w-[338px] flex-col gap-[40px] lg:max-w-[1280px] lg:gap-[48px]">
                <TextReveal
                  as="h2"
                  trigger="inView"
                  text="Frequently Asked Questions"
                  className="text-[16px] leading-[1.4] font-light tracking-[-0.64px] text-white lg:text-[48px] lg:tracking-[-1.92px]"
                />

                <ArcAccordion
                  items={FAQ_ITEMS}
                  defaultOpen={0}
                  onOpenChange={handleFaqOpenChange}
                />
              </div>
            </section>

            <section className="relative bg-black px-[32px] py-[48px] lg:px-[84px] lg:py-[80px]">
              <div className="mx-auto w-full max-w-[1272px]">
                <Reveal y={24} scale={0.985} duration={0.74}>
                  <CtaAuraBanner className="flex flex-col items-center justify-center px-[28px] py-[80px] text-center lg:px-[64px] lg:py-[96px]">
                    <div className="flex max-w-[694px] flex-col items-center gap-[24px]">
                      <div className="flex flex-col items-center gap-[12px] text-white">
                        <TextReveal
                          as="h2"
                          trigger="inView"
                          delay={0.1}
                          text="The next coin starts as a post"
                          className="text-[24px] leading-[1.2] font-light tracking-[-0.96px] lg:text-[40px] lg:tracking-[-1.6px]"
                        />
                        <Reveal y={14} delay={0.22}>
                          <p className="text-[12px] leading-[1.4] font-normal tracking-[-0.24px] text-white/80 lg:text-[16px] lg:tracking-[-0.32px]">
                            See what&apos;s going viral. Know the most optimal coin. Get there early.
                          </p>
                        </Reveal>
                      </div>
                      <Reveal y={12} scale={0.96} delay={0.3} duration={0.56}>
                        <button
                          type="button"
                          onClick={() => onOpenAuth('signup')}
                          className="inline-flex items-center justify-center rounded-[100px] bg-[#f1f1f1] px-[24px] py-[14px] text-[16px] leading-[1.2] font-normal tracking-[-0.15px] text-black transition-[background-color,transform] duration-150 hover:bg-white active:scale-[0.98]"
                        >
                          Get early access
                        </button>
                      </Reveal>
                    </div>
                  </CtaAuraBanner>
                </Reveal>
              </div>
            </section>
          </main>

          <footer className="bg-black px-5 py-[48px] lg:px-[84px] lg:py-[64px]">
            <div className="mx-auto flex w-full max-w-[1272px] flex-col items-center gap-[16px] text-[12px] leading-[1.4] text-white/80 lg:flex-row lg:justify-between lg:text-[16px]">
              <Reveal y={12} delay={0} rootMargin="0px" className="flex items-center gap-[8px]">
                <svg
                  aria-hidden
                  viewBox="0 0 20 20"
                  className="size-[20px] shrink-0 text-white/80"
                  fill="none"
                >
                  <circle cx="10" cy="10" r="9.25" stroke="currentColor" strokeWidth="0.9" />
                  <path
                    d="M13.2 7.65A3.8 3.8 0 1 0 13.2 12.35"
                    stroke="currentColor"
                    strokeWidth="1.25"
                    strokeLinecap="round"
                  />
                </svg>
                <span>Insidor 2026</span>
              </Reveal>

              <div className="flex flex-col items-center gap-[12px] lg:flex-row lg:gap-[24px]">
                <Reveal y={12} delay={0.06} rootMargin="0px" className="flex items-center gap-[24px]">
                  <a
                    href="#how-it-works"
                    onClick={(e) => {
                      e.preventDefault()
                      scrollToTarget('#how-it-works')
                    }}
                    className="transition-colors hover:text-white"
                  >
                    How it works
                  </a>
                  <a
                    href="#platform"
                    onClick={(e) => {
                      e.preventDefault()
                      scrollToTarget('#platform')
                    }}
                    className="transition-colors hover:text-white"
                  >
                    Platform
                  </a>
                  <a
                    href="#faq"
                    onClick={(e) => {
                      e.preventDefault()
                      scrollToTarget('#faq')
                    }}
                    className="transition-colors hover:text-white"
                  >
                    FAQ
                  </a>
                </Reveal>

                <Reveal y={12} delay={0.12} rootMargin="0px" className="flex items-center gap-[24px]">
                  <button
                    type="button"
                    onClick={() => setLegalKind('privacy')}
                    className="transition-colors hover:text-white"
                  >
                    Privacy Policy
                  </button>
                  <button
                    type="button"
                    onClick={() => setLegalKind('cookies')}
                    className="transition-colors hover:text-white"
                  >
                    Cookie Policy
                  </button>
                  {/* The coin chart's engine is TradingView's open-source Lightweight Charts; its licence asks
                      for a link to TradingView on a page our users can reach. The owner (2026-12-11) chose
                      here over the chart itself. Removing it breaks the licence. */}
                  <a href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer" className="transition-colors hover:text-white">
                    Charts by TradingView
                  </a>
                </Reveal>

                <Reveal
                  y={12}
                  delay={0.18}
                  rootMargin="0px"
                  className="flex items-center gap-[12px] pt-1 lg:gap-[16px] lg:pt-0 lg:pl-[8px]"
                >
                  <a
                    href="https://x.com/insidorapp"
                    target="_blank"
                    rel="noreferrer"
                    aria-label="Insidor on X"
                    className="opacity-85 transition-opacity hover:opacity-100"
                  >
                    <img
                      alt=""
                      src="/assets/landing/icon-twitter.svg"
                      className="size-[14px] lg:size-[20px]"
                    />
                  </a>
                  <a
                    href="https://t.me/insidorapp"
                    target="_blank"
                    rel="noreferrer"
                    aria-label="Insidor on Telegram"
                    className="opacity-85 transition-opacity hover:opacity-100"
                  >
                    <img
                      alt=""
                      src="/assets/landing/icon-telegram-plane.svg"
                      className="size-[14px] lg:size-[20px]"
                    />
                  </a>
                </Reveal>
              </div>
            </div>
          </footer>
        </div>
      </div>

      <LegalModal kind={legalKind} onClose={() => setLegalKind(null)} />
    </div>
  )
}
