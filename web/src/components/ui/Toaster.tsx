import { AlertCircle, AlertTriangle, Check, Info } from 'lucide-react'
import { Toaster as SonnerToaster } from 'sonner'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { Spinner } from './Spinner'

const MOBILE_BOTTOM_OFFSET = {
  bottom: 'max(80px, calc(72px + env(safe-area-inset-bottom)))',
  left: 16,
  right: 16,
}

export function Toaster({ placement }: { placement: 'mobile' | 'desktop' }) {
  const mobile = placement === 'mobile'
  const isTablet = useMediaQuery('(min-width: 768px)')
  const hasBottomNav = mobile && !isTablet

  return (
    <SonnerToaster
      theme="dark"
      position={mobile ? 'bottom-center' : 'bottom-left'}
      offset={
        hasBottomNav
          ? MOBILE_BOTTOM_OFFSET
          : mobile
            ? { bottom: 'max(24px, env(safe-area-inset-bottom))', left: 24, right: 24 }
            : { bottom: 24, left: 24 }
      }
      mobileOffset={MOBILE_BOTTOM_OFFSET}
      visibleToasts={2}
      gap={8}
      duration={2400}
      swipeDirections={mobile ? ['bottom', 'left', 'right'] : ['left', 'bottom']}
      icons={{
        success: <Check className="size-[18px] text-up" strokeWidth={1.85} />,
        error: <AlertCircle className="size-[18px] text-down" strokeWidth={1.6} />,
        warning: <AlertTriangle className="size-[18px] text-warn" strokeWidth={1.6} />,
        info: <Info className="size-[18px] text-fg-3" strokeWidth={1.6} />,
        loading: <Spinner size={18} className="text-fg" />,
      }}
      toastOptions={{
        classNames: {
          toast: 'insidor-toast',
          title: 'insidor-toast-title',
          description: 'insidor-toast-desc',
          actionButton: 'insidor-toast-action',
          cancelButton: 'insidor-toast-cancel',
          closeButton: 'insidor-toast-close',
        },
      }}
    />
  )
}
