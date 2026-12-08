import { useEffect, type CSSProperties, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { Squircle } from '@/components/ui/Squircle'

export function SectionBadge({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={`relative inline-flex items-center justify-center overflow-hidden rounded-[100px] border-[0.5px] border-white/20 px-[24px] py-[14px] text-[12px] leading-[1.2] font-normal tracking-[-0.24px] text-fg/80 select-none lg:text-[14px] lg:tracking-[-0.28px] ${className}`}
    >
      <span className="relative z-10">{children}</span>
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(62% 70% at 50% 108%, rgba(241,241,241,0.42) 0%, rgba(241,241,241,0.12) 48%, rgba(241,241,241,0) 82%)',
        }}
      />
    </span>
  )
}

export function StepAuraCard({
  children,
  className = '',
  wrapperClassName = '',
  style,
}: {
  children: ReactNode
  className?: string
  wrapperClassName?: string
  style?: CSSProperties
}) {
  return (
    <Squircle
      cornerRadius={25}
      desktopCornerRadius={48}
      cornerSmoothing={0.6}
      wrapperClassName={wrapperClassName}
      className="relative overflow-hidden bg-black [contain:layout_paint]"
      style={style}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundColor: '#000000',
          backgroundImage: [
            'radial-gradient(122% 96% at 88% 12%, #000000 0%, #000000 44%, rgba(0,0,0,0.72) 66%, rgba(0,0,0,0) 88%)',
            'radial-gradient(88% 72% at 88% 106%, rgba(139, 61, 255, 0.92) 0%, rgba(122, 43, 226, 0.56) 46%, rgba(0,0,0,0) 80%)',
            'radial-gradient(108% 92% at 14% 98%, rgba(215, 145, 255, 0.98) 0%, rgba(176, 98, 255, 0.84) 34%, rgba(116, 40, 220, 0.42) 62%, rgba(0,0,0,0) 86%)',
            'radial-gradient(66% 80% at -4% 58%, rgba(153, 69, 255, 0.34) 0%, rgba(90, 30, 180, 0.14) 50%, rgba(0,0,0,0) 82%)',
          ].join(', '),
        }}
      />
      <div className={`relative z-10 w-full ${className}`}>{children}</div>
    </Squircle>
  )
}

export function CtaAuraBanner({
  children,
  className = '',
  wrapperClassName = '',
}: {
  children: ReactNode
  className?: string
  wrapperClassName?: string
}) {
  return (
    <div className={`relative ${wrapperClassName}`}>
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <Squircle
          cornerRadius={32}
          desktopCornerRadius={32}
          cornerSmoothing={0.6}
          wrapperClassName="size-full"
          className="relative size-full overflow-hidden bg-black [contain:layout_paint]"
        >
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              backgroundColor: '#000000',
              backgroundImage: [
                'radial-gradient(125% 112% at 50% -18%, #000000 0%, #000000 54%, rgba(0,0,0,0.68) 72%, rgba(0,0,0,0) 90%)',
                'radial-gradient(68% 95% at 8% 118%, rgba(196, 128, 255, 0.96) 0%, rgba(152, 74, 255, 0.72) 44%, rgba(0,0,0,0) 80%)',
                'radial-gradient(68% 95% at 92% 118%, rgba(164, 96, 255, 0.95) 0%, rgba(124, 58, 237, 0.68) 44%, rgba(0,0,0,0) 80%)',
                'radial-gradient(110% 78% at 50% 116%, rgba(132, 74, 255, 0.9) 0%, rgba(74, 85, 255, 0.55) 48%, rgba(0,0,0,0) 82%)',
              ].join(', '),
            }}
          />
        </Squircle>
      </div>
      <div className={`relative z-10 flex w-full flex-col items-center ${className}`}>{children}</div>
    </div>
  )
}

export function LegalModal({
  kind,
  onClose,
}: {
  kind: 'privacy' | 'cookies' | null
  onClose: () => void
}) {
  useEffect(() => {
    if (!kind) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [kind, onClose])

  if (!kind) return null
  const isPrivacy = kind === 'privacy'
  return (
    <div
      className="fixed inset-0 z-[100] flex animate-[fade-in_160ms_ease-out] items-center justify-center bg-black/80 p-5"
      role="dialog"
      aria-modal="true"
      aria-label={isPrivacy ? 'Privacy Policy' : 'Cookie Policy'}
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-[480px] animate-[pop-in_240ms_var(--ease-out-quint)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div aria-hidden className="pointer-events-none absolute inset-0">
          <Squircle
            cornerRadius={24}
            cornerSmoothing={0.6}
            stroke="rgba(255,255,255,0.08)"
            strokeWidth={1}
            strokePosition="inside"
            wrapperClassName="size-full"
            className="size-full bg-surface"
          >
            <div className="size-full" />
          </Squircle>
        </div>
        <div className="relative z-10 p-6 lg:p-7">
          <div className="flex items-center justify-between gap-4">
            <h3 className="text-18 leading-6 font-semibold text-fg">
              {isPrivacy ? 'Privacy Policy' : 'Cookie Policy'}
            </h3>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="inline-flex size-8 items-center justify-center rounded-full text-fg-3 transition-colors hover:bg-raised hover:text-fg"
            >
              <X className="size-4" strokeWidth={1.6} />
            </button>
          </div>
          <div className="mt-4 space-y-3 text-14 leading-[1.55] text-fg-2">
            {isPrivacy ? (
              <>
                <p>
                  Insidor is a non-custodial web app. We never store your private keys or hold custody of your funds.
                </p>
                <p>
                  We collect only the account metadata required to authenticate your session, sync your watchlist, and improve viral post matching accuracy.
                </p>
                <p className="text-12 text-fg-3">Effective 19 October 2026 · {window.location.host}</p>
              </>
            ) : (
              <>
                <p>
                  Insidor uses essential cookies and local storage strictly to keep you signed in, persist your trading
                  presets, and remember UI preferences across sessions.
                </p>
                <p>We do not sell browsing data or run third-party advertising trackers.</p>
                <p className="text-12 text-fg-3">Effective 19 October 2026 · {window.location.host}</p>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
