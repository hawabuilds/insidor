import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { Spinner } from './Spinner'

export type ButtonVariant = 'primary' | 'inverse' | 'secondary' | 'ghost' | 'outline' | 'danger' | 'success'
export type ButtonSize = 'xs' | 'compact' | 'sm' | 'md' | 'lg'

const variants: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-fg hover:bg-accent-hover active:bg-accent-press disabled:bg-raised disabled:text-fg-5',
  inverse: 'bg-inverse text-on-inverse hover:bg-grey-0 active:bg-grey-100 disabled:bg-raised disabled:text-fg-5',
  secondary: 'bg-raised text-fg hover:bg-raised-hover active:bg-line-strong disabled:text-fg-5',
  ghost: 'text-fg-2 hover:bg-raised hover:text-fg active:bg-raised-hover disabled:text-fg-5',
  outline: 'text-fg shadow-[inset_0_0_0_1px_var(--color-line)] hover:bg-raised disabled:text-fg-5',
  danger: 'bg-down-soft text-down hover:bg-down/20 active:bg-down/25 disabled:bg-raised disabled:text-fg-5',
  success: 'bg-up-soft text-up hover:bg-up/20 active:bg-up/25 disabled:bg-raised disabled:text-fg-5',
}

const loadingVariants: Record<ButtonVariant, string> = {
  primary: 'bg-accent/90 text-fg cursor-wait',
  inverse: 'bg-inverse/90 text-on-inverse cursor-wait',
  secondary: 'bg-raised text-fg-2 cursor-wait',
  ghost: 'bg-raised text-fg-2 cursor-wait',
  outline: 'text-fg-2 shadow-[inset_0_0_0_1px_var(--color-line)] cursor-wait',
  danger: 'bg-down-soft text-down cursor-wait',
  success: 'bg-up-soft text-up cursor-wait',
}

const sizes: Record<ButtonSize, string> = {
  xs: 'px-3 py-1.5 ios-caption-1 font-normal gap-1.5 lg:text-12 lg:leading-4 lg:tracking-normal',
  compact: 'p-2 text-12 leading-4 font-normal gap-1',
  sm: 'px-4 py-2 ios-footnote font-normal gap-2 lg:text-12 lg:leading-4 lg:tracking-normal',
  md: 'px-4 py-2 ios-subhead font-normal gap-2 lg:text-14 lg:leading-5 lg:tracking-normal',
  lg: 'h-12 px-5 py-3 ios-callout font-normal gap-2 lg:text-14 lg:leading-5 lg:font-medium lg:tracking-normal',
}

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
  icon?: ReactNode
  full?: boolean
}

export const Button = forwardRef<HTMLButtonElement, Props>(function Button(
  { variant = 'secondary', size = 'sm', loading, icon, full, className = '', children, disabled, ...rest },
  ref,
) {
  const spinnerSize = size === 'md' || size === 'lg' ? 16 : 14
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`inline-flex shrink-0 items-center justify-center rounded-pill whitespace-nowrap transition-[background-color,color,transform] duration-100 select-none active:enabled:scale-[0.985] ${loading ? loadingVariants[variant] : variants[variant]} ${sizes[size]} ${full ? 'w-full' : ''} ${className}`}
      {...rest}
    >
      {loading ? <Spinner size={spinnerSize} /> : icon}
      {children}
    </button>
  )
})

export const IconButton = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { label: string; size?: number; active?: boolean }
>(function IconButton({ label, size = 32, active, className = '', children, ...rest }, ref) {
  return (
    <button
      ref={ref}
      aria-label={label}
      title={label}
      data-open={active || undefined}
      className={`inline-flex shrink-0 items-center justify-center rounded-pill transition-[background-color,color,transform] duration-100 active:scale-[0.94] ${active ? 'text-fg lg:bg-raised' : 'text-fg lg:text-fg-3 lg:hover:bg-raised lg:hover:text-fg'} ${className}`}
      style={{ width: size, height: size }}
      {...rest}
    >
      {children}
    </button>
  )
})
