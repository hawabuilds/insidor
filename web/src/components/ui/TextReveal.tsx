import { Fragment, useEffect, useRef, useState, type CSSProperties } from 'react'
import { arcMotionTokens } from './arcMotionTokens'
import styles from './TextReveal.module.css'

export interface TextRevealProps {
  text: string
  as?: 'h1' | 'h2' | 'h3' | 'p'
  className?: string
  id?: string
  delay?: number
  trigger?: 'mount' | 'inView'
  highlight?: { word: string; className: string }
}

const MAX_STAGGER = arcMotionTokens.duration.considered

export function TextReveal({
  text,
  as = 'h2',
  className,
  id,
  delay = 0,
  trigger = 'mount',
  highlight,
}: TextRevealProps) {
  const Tag = as
  const hostRef = useRef<HTMLHeadingElement & HTMLParagraphElement>(null)
  const [active, setActive] = useState(trigger === 'mount')

  useEffect(() => {
    if (trigger === 'mount' || active) return
    const el = hostRef.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      setActive(true)
      return
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setActive(true)
          io.disconnect()
        }
      },
      { threshold: 0.1, rootMargin: '0px 0px -24px 0px' },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [trigger, active])

  const lines = text.split('\n').map((line) => line.split(' ').filter(Boolean))
  const count = lines.reduce((total, words) => total + words.length, 0)
  const step = Math.min(arcMotionTokens.stagger.word, MAX_STAGGER / Math.max(count, 1))
  const blur = as === 'p' ? arcMotionTokens.blur.soft : arcMotionTokens.blur.text
  let index = 0
  const spoken = text.replace(/\n/g, ' ')
  const named = as !== 'p'

  return (
    <Tag
      ref={hostRef}
      id={id}
      aria-label={named ? spoken : undefined}
      className={[styles.reveal, className].filter(Boolean).join(' ')}
      style={{ '--reveal-blur': `${blur}px` } as CSSProperties}
    >
      {named ? null : <span className={styles.srOnly}>{spoken}</span>}
      {lines.map((words, lineIndex) => (
        <Fragment key={lineIndex}>
          <span className={styles.line} aria-hidden="true">
            {words.map((word, wordIndex) => {
              const position = index++
              const isHighlighted = highlight && word === highlight.word
              return (
                <Fragment key={`${word}-${position}`}>
                  <span className={styles.clip}>
                    <span
                      className={[
                        active ? styles.word : styles.wordPending,
                        isHighlighted ? highlight.className : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      style={
                        active
                          ? ({
                              '--reveal-delay': `${delay + position * step + lineIndex * step}s`,
                            } as CSSProperties)
                          : undefined
                      }
                    >
                      {word}
                    </span>
                  </span>
                  {wordIndex < words.length - 1 ? ' ' : null}
                </Fragment>
              )
            })}
          </span>
          {lineIndex < lines.length - 1 ? ' ' : null}
        </Fragment>
      ))}
    </Tag>
  )
}
