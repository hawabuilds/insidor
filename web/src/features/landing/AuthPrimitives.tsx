import type { InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from 'react'
import { Wordmark } from '@/components/ui/Wordmark'
import { Reveal } from '@/components/ui/Reveal'
import { Spinner } from '@/components/ui/Spinner'
import { Squircle } from '@/components/ui/Squircle'

export function AuthShell({
  onBack,
  children,
}: {
  onBack: () => void
  children: ReactNode
}) {
  return (
    <div className="auth-frame relative flex w-full flex-col items-center justify-center overflow-x-hidden bg-black px-5 py-20 text-[#f1f1f1] selection:bg-[#9945ff]/40 lg:py-16">
      <div
        aria-hidden
        className="insidor-aura-in pointer-events-none fixed inset-0 hidden lg:block"
        style={{
          backgroundColor: '#000000',
          backgroundImage: [
            'radial-gradient(125% 108% at 50% -10%, #000000 0%, #000000 56%, rgba(0,0,0,0.65) 74%, rgba(0,0,0,0) 92%)',
            'radial-gradient(62% 72% at 6% 112%, rgba(207, 144, 255, 0.96) 0%, rgba(131, 74, 255, 0.72) 44%, rgba(0,0,0,0) 82%)',
            'radial-gradient(62% 72% at 94% 112%, rgba(207, 144, 255, 0.96) 0%, rgba(131, 74, 255, 0.72) 44%, rgba(0,0,0,0) 82%)',
            'radial-gradient(110% 66% at 50% 114%, rgba(131, 74, 255, 0.92) 0%, rgba(108, 48, 232, 0.54) 50%, rgba(0,0,0,0) 84%)',
          ].join(', '),
        }}
      />

      <div className="fixed top-0 left-0 z-20 flex items-center px-[16px] py-[24px] [--auth-pad:24px] lg:px-[84px] lg:py-[36px] lg:[--auth-pad:36px]" style={{ paddingTop: 'calc(var(--auth-pad) + env(safe-area-inset-top))' }}>
        <Reveal trigger="mount" y={-8} delay={0.04} duration={0.5}>
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to Insidor home"
            className="inline-flex items-center transition-opacity hover:opacity-85"
          >
            <Wordmark />
          </button>
        </Reveal>
      </div>

      <div className="relative z-10 flex w-full flex-col items-center justify-center">
        {children}
      </div>
    </div>
  )
}

export function AuthCard({
  children,
  wide = false,
  className = '',
}: {
  children: ReactNode
  wide?: boolean
  className?: string
}) {
  return (
    <div
      className={`relative w-full ${
        wide ? 'max-w-[360px] lg:max-w-[528px]' : 'max-w-[344px] lg:max-w-[512px]'
      }`}
    >
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <Squircle
          cornerRadius={44}
          desktopCornerRadius={64}
          cornerSmoothing={0.6}
          wrapperClassName="size-full"
          className="size-full bg-[rgba(17,17,17,0.5)] backdrop-blur-xl"
        >
          <div className="size-full" />
        </Squircle>
      </div>
      <div
        className={`relative z-10 flex w-full flex-col items-center gap-6 px-8 py-8 sm:px-11 lg:gap-8 lg:px-16 lg:py-12 ${className}`}
      >
        {children}
      </div>
    </div>
  )
}

export function AuthHeader({
  title,
  subtitle,
  icon,
}: {
  title: string
  subtitle?: ReactNode
  icon?: ReactNode
}) {
  return (
    <div className="flex w-full max-w-[266px] flex-col items-center gap-1.5 text-center lg:max-w-[384px] lg:gap-2">
      {icon && <div className="mb-1.5 lg:mb-2">{icon}</div>}
      <h1 className="text-[16px] leading-[20px] font-light text-[#f1f1f1] lg:text-[24px] lg:leading-[28px]">
        {title}
      </h1>
      {subtitle && (
        <p className="text-center text-[12px] leading-[16px] font-normal text-[#f1f1f1] lg:text-[16px] lg:leading-[20px]">
          {subtitle}
        </p>
      )}
    </div>
  )
}

export type AuthButtonVariant = 'primary' | 'surface' | 'muted'

export function AuthButton({
  variant = 'surface',
  loading = false,
  disabled = false,
  icon,
  children,
  className = '',
  type = 'button',
  onClick,
}: {
  variant?: AuthButtonVariant
  loading?: boolean
  disabled?: boolean
  icon?: ReactNode
  children: ReactNode
  className?: string
  type?: 'button' | 'submit'
  onClick?: () => void
}) {
  const isDisabled = disabled || loading

  const tone =
    variant === 'primary'
      ? isDisabled
        ? 'bg-[#1b1b1b] text-[#f1f1f1]/50 cursor-not-allowed'
        : 'bg-[#9945ff] text-[#f1f1f1] hover:bg-[#a65cff] active:scale-[0.985]'
      : variant === 'muted'
        ? 'bg-[#1b1b1b] text-[#f1f1f1]/50 cursor-not-allowed'
        : isDisabled
          ? 'bg-[rgba(27,27,27,0.5)] text-[#f1f1f1]/50 cursor-not-allowed'
          : 'bg-[rgba(27,27,27,0.5)] text-[#f1f1f1] hover:bg-[rgba(36,36,36,0.75)] active:scale-[0.985]'

  return (
    <button
      type={type}
      disabled={isDisabled}
      onClick={onClick}
      className={`flex w-full items-center justify-center gap-2 rounded-[49.51px] px-8 py-2.5 text-[12px] leading-[16px] font-normal whitespace-nowrap transition-[background-color,color,transform,opacity] duration-150 lg:gap-3 lg:rounded-[72.5px] lg:px-12 lg:py-4 lg:text-[16px] lg:leading-[20px] ${tone} ${className}`}
    >
      {loading ? (
        <Spinner size={16} className="text-[#f1f1f1]" />
      ) : (
        icon && <span className="inline-flex shrink-0 items-center justify-center">{icon}</span>
      )}
      <span>{children}</span>
    </button>
  )
}

export function AuthLink({
  children,
  onClick,
  muted = false,
  className = '',
}: {
  children: ReactNode
  onClick: () => void
  muted?: boolean
  className?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`text-center text-[12px] leading-[16px] font-normal underline underline-offset-4 transition-opacity hover:opacity-80 lg:text-[16px] lg:leading-[20px] ${
        muted ? 'text-[#f1f1f1]/60 hover:text-[#f1f1f1]' : 'text-[#f1f1f1]'
      } ${className}`}
    >
      {children}
    </button>
  )
}

export function AuthInput({
  align = 'center',
  prefix,
  suffix,
  className = '',
  wrapperClassName = '',
  ...props
}: InputHTMLAttributes<HTMLInputElement> & {
  align?: 'center' | 'left'
  prefix?: ReactNode
  suffix?: ReactNode
  wrapperClassName?: string
}) {
  return (
    <div
      className={`flex w-full items-center gap-2 rounded-[49.51px] bg-[rgba(27,27,27,0.5)] px-5 py-2.5 transition-colors duration-150 focus-within:bg-[rgba(27,27,27,0.82)] lg:rounded-[72.5px] lg:px-6 lg:py-4 ${wrapperClassName}`}
    >
      {prefix && <span className="shrink-0 select-none text-[12px] leading-[16px] text-[#f1f1f1]/40 lg:text-[16px] lg:leading-[20px]">{prefix}</span>}
      <input
        {...props}
        className={`min-w-0 flex-1 bg-transparent text-[12px] leading-[16px] font-normal text-[#f1f1f1] outline-none placeholder:text-[#f1f1f1]/20 focus:outline-none focus-visible:outline-none lg:text-[16px] lg:leading-[20px] ${
          align === 'center' ? 'text-center' : 'text-left'
        } ${className}`}
      />
      {suffix && <span className="flex shrink-0 items-center">{suffix}</span>}
    </div>
  )
}

export function AuthTextarea({
  className = '',
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      {...props}
      className={`w-full resize-none rounded-[22px] bg-[rgba(27,27,27,0.5)] px-5 py-3 text-[12px] leading-[17px] font-normal text-[#f1f1f1] outline-none transition-colors duration-150 placeholder:text-[#f1f1f1]/20 focus:bg-[rgba(27,27,27,0.82)] focus-visible:outline-none lg:rounded-[28px] lg:px-6 lg:py-4 lg:text-[16px] lg:leading-[22px] ${className}`}
    />
  )
}

export function AuthEmailIcon({ className = 'size-3.5 lg:size-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden className={`shrink-0 ${className}`}>
      <rect
        x="1.67"
        y="2.92"
        width="16.66"
        height="14.16"
        rx="3.5"
        stroke="#F1F1F1"
        strokeWidth="1.25"
      />
      <path
        d="M5.83 7.08L8.92 9.48C9.56 9.98 10.44 9.98 11.08 9.48L14.17 7.08"
        stroke="#F1F1F1"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function AuthStatusBadge({
  tone = 'accent',
  children,
}: {
  tone?: 'accent' | 'success'
  children: ReactNode
}) {
  return (
    <div
      className={`flex size-11 items-center justify-center rounded-full lg:size-14 ${
        tone === 'success'
          ? 'bg-[#2dff54]/12 text-[#2dff54] ring-1 ring-inset ring-[#2dff54]/25'
          : 'bg-[#9945ff]/18 text-[#cf90ff] ring-1 ring-inset ring-[#9945ff]/35'
      }`}
    >
      {children}
    </div>
  )
}
