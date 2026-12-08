import type { ReactNode } from 'react'

export type TimelineStep = {
  id: string
  label: string
  primary: ReactNode
  secondary?: ReactNode
  tone?: 'default' | 'accent' | 'up'
}

export function StepTimeline({
  steps,
  className = '',
}: {
  steps: TimelineStep[]
  className?: string
}) {
  const dotCls = (tone: TimelineStep['tone']) => {
    if (tone === 'up') return 'bg-up'
    if (tone === 'accent') return 'bg-accent'
    return 'bg-fg-3'
  }

  return (
    <ol className={`grid grid-cols-1 gap-3 sm:grid-cols-4 sm:gap-2 ${className}`}>
      {steps.map((step, idx) => (
        <li key={step.id} className="relative flex items-start gap-3 sm:flex-col sm:gap-2">
          {idx < steps.length - 1 && (
            <span aria-hidden className="absolute top-3 -bottom-3.5 left-1 w-px -translate-x-1/2 bg-line sm:hidden" />
          )}

          <div className="mt-1 flex items-center sm:mt-0 sm:w-full">
            <span aria-hidden className={`size-2 shrink-0 rounded-full ${dotCls(step.tone)}`} />
            {idx < steps.length - 1 && <span aria-hidden className="ml-2 hidden h-px flex-1 bg-line sm:block" />}
          </div>

          <div className="min-w-0 flex-1">
            <div className="text-10 leading-3 text-fg-4">{step.label}</div>
            <div className="mt-1 text-12 leading-4 font-normal text-fg lg:font-medium">{step.primary}</div>
            {step.secondary && <div className="mt-0.5 text-12 leading-4 text-fg-3">{step.secondary}</div>}
          </div>
        </li>
      ))}
    </ol>
  )
}
