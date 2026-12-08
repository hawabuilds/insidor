/*
 * "ADD INSIDOR TO YOUR HOME SCREEN": the phone app's own offer (mobile/src/features/install), in
 * this app's look. A bar above the tab bar, on Home only, with one tap to act and one to dismiss
 * for thirty days.
 *
 *   iPhone or iPad Safari   no install API exists, so it is a guide: Share, then Add to Home Screen.
 *   Android Chrome and kin  the browser fired `beforeinstallprompt`; one button opens its own dialog.
 *   already installed, or   nothing is shown: a guide to steps this browser does not have is noise.
 *   neither available
 *
 * What makes an installed Insidor open full screen at /app is public/manifest.webmanifest and the
 * apple-* tags in index.html; this bar only tells people it exists.
 *
 * What breaks if changed carelessly: `e.preventDefault()` on the browser's event holds back its own
 * mini-bar so the offer appears once, here. Dropping it shows two offers.
 */
import { useEffect, useState } from 'react'
import { Share, X } from 'lucide-react'
import { Button, IconButton } from '@/components/ui/Button'
import { Squircle } from '@/components/ui/Squircle'

const DISMISSED_KEY = 'insidor.web.install.dismissedAt'
const DISMISS_MS = 30 * 86_400_000

interface InstallEvent extends Event {
  prompt(): Promise<void>
  readonly userChoice: Promise<{ readonly outcome: 'accepted' | 'dismissed' }>
}

type Way = 'ios' | 'prompt' | 'none'

function standalone(): boolean {
  const media = window.matchMedia?.('(display-mode: standalone)').matches ?? false
  /* iOS sets this flag for home-screen apps instead of the media query. */
  return media || Boolean((navigator as Navigator & { standalone?: boolean }).standalone)
}

function iosSafari(): boolean {
  const ua = navigator.userAgent
  const ios = /iPad|iPhone|iPod/.test(ua) || (ua.includes('Mac') && 'ontouchend' in document)
  /* Chrome, Firefox and Edge on iOS cannot add to the Home Screen the same way. */
  return ios && /WebKit/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua)
}

function dismissedRecently(): boolean {
  try {
    const at = Number(window.localStorage.getItem(DISMISSED_KEY) ?? NaN)
    return Number.isFinite(at) && Date.now() - at < DISMISS_MS
  } catch {
    return false
  }
}

export function InstallPrompt() {
  const [deferred, setDeferred] = useState<InstallEvent | null>(null)
  const [way, setWay] = useState<Way>('none')
  const [hidden, setHidden] = useState(dismissedRecently)

  useEffect(() => {
    const decide = (canPrompt: boolean) => setWay(standalone() ? 'none' : iosSafari() ? 'ios' : canPrompt ? 'prompt' : 'none')
    decide(false)
    const onPrompt = (e: Event) => {
      e.preventDefault()
      setDeferred(e as InstallEvent)
      decide(true)
    }
    const onInstalled = () => setWay('none')
    window.addEventListener('beforeinstallprompt', onPrompt)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [])

  if (hidden || way === 'none') return null

  const dismiss = () => {
    try {
      window.localStorage.setItem(DISMISSED_KEY, String(Date.now()))
    } catch {
      /* Private mode: dismissed for this visit only. */
    }
    setHidden(true)
  }

  /* The designer's card (a squircle on the raised surface, as the post page's coin block) with the
     full logo, the icon that will be on the Home Screen (the owner, 2026-12-08). */
  return (
    <Squircle cornerRadius={24} cornerSmoothing={0.6} wrapperClassName="relative z-20 mx-3 mb-2" className="flex items-center gap-3 bg-raised/90 py-3 pr-2 pl-4 backdrop-blur-md">
      {/* The full logo, exactly the icon that will sit on the Home Screen (public/icons). */}
      <img src="/icons/icon-192.png?v=keyhole" alt="" width={40} height={40} className="size-10 shrink-0 rounded-[10px]" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="ios-subhead font-normal text-fg">Add Insidor to your Home Screen</span>
        {way === 'ios' ? (
          <span className="ios-footnote text-fg-3">
            Tap <Share className="inline size-3.5 -translate-y-px" aria-label="Share" strokeWidth={1.6} /> then Add to Home Screen
          </span>
        ) : (
          <span className="ios-footnote text-fg-3">Opens full screen, like an app</span>
        )}
      </div>
      {way === 'prompt' && deferred !== null && (
        <Button
          variant="inverse"
          size="compact"
          className="px-3.5"
          onClick={() => {
            void deferred.prompt()
            void deferred.userChoice.then(() => setDeferred(null))
          }}
        >
          Install
        </Button>
      )}
      <IconButton label="Not now" size={36} className="shrink-0 text-fg-3" onClick={dismiss}>
        <X className="size-4" strokeWidth={1.6} />
      </IconButton>
    </Squircle>
  )
}
