import { useEffect, useRef, useState } from 'react'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { Reveal } from '@/components/ui/Reveal'
import { TextReveal } from '@/components/ui/TextReveal'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { HOW_IT_WORKS_STEPS } from './landingData'
import { SectionBadge, StepAuraCard } from './LandingPrimitives'
import { HoldingsShowcase, SpotPostShowcase } from './LandingShowcases'

gsap.registerPlugin(ScrollTrigger)

const STEP_ICON_SRCS = {
  spot: '/assets/landing/icon-search.svg',
  match: '/assets/landing/icon-coins.svg',
  buy: '/assets/landing/icon-wallet-check.svg',
} as const

export function HowItWorksSection() {
  const isDesktop = useMediaQuery('(min-width: 1024px)')
  const desktopStageRef = useRef<HTMLDivElement>(null)
  const seg0FillRef = useRef<HTMLDivElement>(null)
  const seg1FillRef = useRef<HTMLDivElement>(null)
  const activeStepRef = useRef(0)
  const [activeStep, setActiveStep] = useState(0)

  useEffect(() => {
    if (!isDesktop) return
    const stage = desktopStageRef.current
    if (!stage) return

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reducedMotion) return

    const st = ScrollTrigger.create({
      trigger: stage,
      start: 'top top',
      end: '+=220%',
      pin: true,
      pinSpacing: true,
      scrub: 0.45,
      anticipatePin: 1,
      invalidateOnRefresh: true,
      onUpdate: (self) => {
        const p = self.progress
        const seg0 = Math.max(0, Math.min(1, p / 0.5))
        const seg1 = Math.max(0, Math.min(1, (p - 0.5) / 0.5))
        if (seg0FillRef.current) {
          seg0FillRef.current.style.transform = `scaleY(${seg0})`
        }
        if (seg1FillRef.current) {
          seg1FillRef.current.style.transform = `scaleY(${seg1})`
        }
        const next = p < 0.34 ? 0 : p < 0.67 ? 1 : 2
        if (next !== activeStepRef.current) {
          activeStepRef.current = next
          setActiveStep(next)
        }
      },
    })

    return () => {
      st.kill()
    }
  }, [isDesktop])

  return (
    <section id="how-it-works" className="relative bg-black">
      {isDesktop ? (
        <div ref={desktopStageRef} className="flex min-h-screen w-full items-center">
          <div className="mx-auto grid w-full max-w-[1440px] grid-cols-[minmax(0,644px)_minmax(0,1fr)] items-center gap-[32px] px-10 py-16 xl:px-[84px]">
            <Reveal y={22} scale={0.98} delay={0.1} duration={0.74} className="w-full">
              <StepAuraCard
                wrapperClassName="w-full"
                className="pointer-events-none h-[min(684px,80vh)] w-full select-none"
              >
                <div
                  aria-hidden={activeStep !== 0}
                  className={`absolute inset-0 flex items-center justify-center p-8 transition-[opacity,transform] duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    activeStep === 0
                      ? 'z-20 translate-y-0 scale-100 opacity-100'
                      : 'z-10 -translate-y-7 scale-[0.95] opacity-0'
                  }`}
                >
                  <SpotPostShowcase />
                </div>

                <div
                  aria-hidden={activeStep !== 1}
                  className={`absolute inset-0 flex items-center justify-center p-8 transition-[opacity,transform] duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    activeStep === 1
                      ? 'z-20 translate-y-0 scale-100 opacity-100'
                      : activeStep > 1
                        ? 'z-10 -translate-y-7 scale-[0.95] opacity-0'
                        : 'z-10 translate-y-7 scale-[0.95] opacity-0'
                  }`}
                >
                  <SpotPostShowcase matched />
                </div>

                <div
                  aria-hidden={activeStep !== 2}
                  className={`absolute inset-0 flex items-center justify-center p-8 transition-[opacity,transform] duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    activeStep === 2
                      ? 'z-20 translate-y-0 scale-100 opacity-100'
                      : 'z-10 translate-y-7 scale-[0.95] opacity-0'
                  }`}
                >
                  <HoldingsShowcase />
                </div>
              </StepAuraCard>
            </Reveal>

            <div className="flex min-w-0 flex-col items-start gap-[32px] xl:pl-4">
              <div className="flex max-w-[490px] flex-col items-start gap-[32px]">
                <Reveal y={14} delay={0}>
                  <SectionBadge>How it works</SectionBadge>
                </Reveal>

                <div className="flex flex-col gap-[24px] text-[#f1f1f1]">
                  <TextReveal
                    as="h2"
                    trigger="inView"
                    delay={0.06}
                    text={'Around 30,000 coins\nLaunch every day'}
                    highlight={{ word: '30,000', className: 'font-normal text-[#9945ff]' }}
                    className="text-[40px] leading-none font-light tracking-[-0.32px] text-[#f1f1f1] xl:text-[48px]"
                  />
                  <Reveal y={14} delay={0.2}>
                    <p className="text-[16px] leading-[1.25] font-normal tracking-[-0.15px] text-[#f1f1f1]">
                      When a meme goes viral, hundreds of copies appear. Traders buy the wrong one, or
                      find the right one too late
                    </p>
                  </Reveal>
                </div>
              </div>

              <Reveal y={16} delay={0.26} className="w-full max-w-[580px]">
                <ol className="flex w-full flex-col">
                  {HOW_IT_WORKS_STEPS.map((step, idx) => {
                    const lit = idx <= activeStep
                    const isLast = idx === HOW_IT_WORKS_STEPS.length - 1

                    return (
                      <li key={step.id} className="relative flex items-stretch gap-[24px] select-none">
                        <div className="flex w-[32px] shrink-0 flex-col items-center">
                          <div
                            className={`relative flex size-[32px] shrink-0 items-center justify-center overflow-hidden rounded-[8px] border-[0.5px] border-white/20 bg-white/[0.05] transition-opacity duration-300 ${
                              lit ? 'opacity-100' : 'opacity-30'
                            }`}
                          >
                            <img
                              alt=""
                              src={STEP_ICON_SRCS[step.id]}
                              className="relative z-10 size-[14px] object-contain"
                            />
                            <span
                              aria-hidden
                              className="pointer-events-none absolute inset-0"
                              style={{
                                background:
                                  'radial-gradient(80% 75% at 50% 108%, rgba(255,255,255,0.4) 0%, rgba(255,255,255,0) 75%)',
                              }}
                            />
                          </div>

                          {!isLast && (
                            <div
                              aria-hidden
                              className="relative w-px flex-1 overflow-hidden bg-white/[0.06]"
                              style={{ minHeight: 88 }}
                            >
                              <div
                                ref={idx === 0 ? seg0FillRef : seg1FillRef}
                                className="h-full w-full origin-top bg-white/20"
                                style={{ transform: 'scaleY(0)' }}
                              />
                            </div>
                          )}
                        </div>

                        <div
                          className={`min-w-0 flex-1 transition-opacity duration-300 ${
                            isLast ? 'pb-0' : 'pb-[28px]'
                          } ${lit ? 'opacity-100' : 'opacity-30'}`}
                        >
                          <div className="text-[12px] leading-[1.4] tracking-[-0.24px] text-white/50">
                            {step.stepLabel}
                          </div>
                          <div className="mt-[12px] text-[24px] leading-[1.2] font-normal tracking-[-0.96px] text-[#f1f1f1]">
                            {step.desktopTitle}
                          </div>
                          <p className="mt-[8px] max-w-[490px] text-[14px] leading-[1.4] tracking-[-0.28px] text-[#f1f1f1]/80">
                            {step.description}
                          </p>
                        </div>
                      </li>
                    )
                  })}
                </ol>
              </Reveal>
            </div>
          </div>
        </div>
      ) : (
        <div className="mx-auto flex w-full max-w-[370px] flex-col items-center gap-[56px] px-4 py-[72px]">
          <Reveal y={14}>
            <SectionBadge>How it works</SectionBadge>
          </Reveal>

          {HOW_IT_WORKS_STEPS.map((step) => (
            <div key={step.id} className="flex w-full max-w-[338px] flex-col items-center gap-[48px]">
              <div className="flex max-w-[311px] flex-col items-center gap-[8px] text-center">
                <Reveal y={14} className="inline-flex items-center justify-center gap-[8px]">
                  <img
                    alt=""
                    src={STEP_ICON_SRCS[step.id]}
                    className="size-[14px] shrink-0 object-contain"
                  />
                  <TextReveal
                    as="h3"
                    trigger="inView"
                    text={step.mobileTitle}
                    className="whitespace-nowrap text-[16px] leading-[1.2] font-normal tracking-[-0.64px] text-[#f1f1f1]"
                  />
                  <span className="text-[12px] leading-[1.4] tracking-[-0.24px] text-white/50">
                    {step.stepLabel}
                  </span>
                </Reveal>
                <Reveal y={12} delay={0.1}>
                  <p className="text-[12px] leading-[1.4] tracking-[-0.24px] text-[#f1f1f1]/80">
                    {step.description}
                  </p>
                </Reveal>
              </div>

              <Reveal y={22} scale={0.98} delay={0.14} duration={0.7} className="w-full">
                <StepAuraCard
                  wrapperClassName="w-full"
                  className="pointer-events-none flex min-h-[360px] w-full items-center justify-center p-6 select-none"
                >
                  {step.id === 'spot' && <SpotPostShowcase />}
                  {step.id === 'match' && <SpotPostShowcase matched />}
                  {step.id === 'buy' && <HoldingsShowcase />}
                </StepAuraCard>
              </Reveal>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
