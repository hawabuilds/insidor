import { useState, type ReactNode } from 'react'
import * as AccordionPrimitive from '@radix-ui/react-accordion'
import { motion, useReducedMotion, type TargetAndTransition, type Variants } from 'motion/react'
import { arcMotionTokens } from './arcMotionTokens'
import { Reveal } from './Reveal'

export interface ArcAccordionItem {
  id: string
  title: string
  content: ReactNode
}

export interface ArcAccordionProps {
  items: ArcAccordionItem[]
  defaultOpen?: number
  onOpenChange?: (openIndex: number) => void
}

const panelOpen: TargetAndTransition = { height: 'auto', opacity: 1 }
const panelClosed: TargetAndTransition = { height: 0, opacity: 0 }
const contentOpen: TargetAndTransition = {
  y: 0,
  filter: 'blur(0px)',
  transitionEnd: { filter: 'none' },
}
const contentClosed: TargetAndTransition = {
  y: -6,
  filter: `blur(${arcMotionTokens.blur.subtle}px)`,
}

const panelMotion: Variants = {
  open: {
    ...panelOpen,
    transition: {
      height: arcMotionTokens.spring.smooth,
      opacity: {
        duration: arcMotionTokens.duration.standard,
        ease: [...arcMotionTokens.ease.enter],
      },
    },
  },
  closed: {
    ...panelClosed,
    transition: {
      height: arcMotionTokens.spring.smooth,
      opacity: {
        duration: arcMotionTokens.duration.fast,
        ease: [...arcMotionTokens.ease.standard],
      },
    },
  },
}

const contentMotion: Variants = {
  open: {
    ...contentOpen,
    transition: {
      y: arcMotionTokens.spring.smooth,
      filter: {
        duration: arcMotionTokens.duration.standard,
        ease: [...arcMotionTokens.ease.enter],
      },
    },
  },
  closed: {
    ...contentClosed,
    transition: {
      duration: arcMotionTokens.duration.fast,
      ease: [...arcMotionTokens.ease.standard],
    },
  },
}

const panelStill: Variants = {
  open: { ...panelOpen, transition: { duration: 0 } },
  closed: { ...panelClosed, transition: { duration: 0 } },
}

const contentStill: Variants = {
  open: { ...contentOpen, transition: { duration: 0 } },
  closed: { ...contentClosed, transition: { duration: 0 } },
}

export function ArcAccordion({ items, defaultOpen = 0, onOpenChange }: ArcAccordionProps) {
  const initialValue = defaultOpen >= 0 && defaultOpen < items.length ? String(defaultOpen) : ''
  const [openValue, setOpenValue] = useState(initialValue)
  const reduced = useReducedMotion()

  const handleValueChange = (val: string) => {
    setOpenValue(val)
    onOpenChange?.(val === '' ? -1 : Number(val))
  }

  return (
    <AccordionPrimitive.Root
      type="single"
      collapsible
      value={openValue}
      onValueChange={handleValueChange}
      className="flex w-full flex-col gap-[24px] lg:gap-[32px]"
    >
      {items.map((item, index) => {
        const open = openValue === String(index)
        return (
          <Reveal key={item.id} delay={index * 0.055} y={14}>
            <AccordionPrimitive.Item
              value={String(index)}
              className="border-b border-white/15 pb-[20px] lg:pb-[24px]"
            >
              <AccordionPrimitive.Header className="m-0">
                <AccordionPrimitive.Trigger className="group flex w-full items-center justify-between gap-[24px] text-left text-white transition-colors duration-150 lg:gap-[48px] [@media(hover:hover)_and_(pointer:fine)]:hover:text-white/80">
                  <span className="text-[14px] leading-[1.25] font-normal lg:text-[24px] lg:leading-[1.15]">
                    {item.title}
                  </span>
                  <motion.span
                    aria-hidden="true"
                    className="inline-flex size-[24px] shrink-0 items-center justify-center"
                    initial={false}
                    animate={{ rotate: open ? 180 : 0 }}
                    transition={reduced ? { duration: 0 } : arcMotionTokens.spring.snappy}
                  >
                    <img
                      alt=""
                      src="/assets/landing/caret-down.svg"
                      className="size-[24px] shrink-0"
                    />
                  </motion.span>
                </AccordionPrimitive.Trigger>
              </AccordionPrimitive.Header>

              <AccordionPrimitive.Content forceMount asChild>
                <motion.div
                  className="overflow-hidden"
                  initial={false}
                  animate={open ? 'open' : 'closed'}
                  variants={reduced ? panelStill : panelMotion}
                >
                  <motion.div
                    variants={reduced ? contentStill : contentMotion}
                    className="max-w-[980px] pt-[16px] pr-10 text-[12px] leading-[1.55] font-normal text-white/60 lg:pt-[20px] lg:text-[16px] lg:leading-[1.5]"
                  >
                    {item.content}
                  </motion.div>
                </motion.div>
              </AccordionPrimitive.Content>
            </AccordionPrimitive.Item>
          </Reveal>
        )
      })}
    </AccordionPrimitive.Root>
  )
}
