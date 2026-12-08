/*
 * The "Log in" pop-up that opens over the app when a visitor reaches for something only a
 * member has (the wallet, a watchlist, a trade). Google and X leave for the provider's own
 * page and come back to this same screen; email goes to the sign-in page, which has the room
 * for a code box.
 *
 * It does not decide who gets in. After sign-in the session (session/session.ts) asks the
 * member service, and App.tsx sends anyone still needing an invite code, the waitlist or a
 * profile to the sign-in page to finish.
 *
 * What breaks if changed carelessly: the wallet prompt offers no wallet to connect, on
 * purpose. A member's wallet comes with their sign-in; a list of other wallets here would
 * offer something this app cannot do.
 */
import { useState } from 'react'
import { Mail } from 'lucide-react'
import { useStore } from '@/app/providers/StoreProvider'
import { Button } from '@/components/ui/Button'
import { useSession } from '@/session/session'
import { wallet } from '@/session/wallet'
import type { AuthPromptKind } from '@/types/domain'

export function AuthPromptBody() {
  const { authPrompt, setAuthPrompt } = useStore()
  const s = useSession()
  const [busy, setBusy] = useState<'google' | 'x' | null>(null)
  const ready = s.wallet.kind !== 'unavailable'

  const leaveFor = async (provider: 'google' | 'x') => {
    if (busy) return
    setBusy(provider)
    try {
      await wallet.connect(provider)
    } finally {
      setBusy(null)
    }
  }
  const toSignInPage = () => {
    setAuthPrompt(null)
    window.location.assign('/login')
  }

  if (!s.configured) {
    return (
      <div className="flex flex-col gap-3 px-6 pb-6">
        <p className="text-12 leading-[1.45] text-fg-3">Sign-in isn't set up on this build. You can still browse.</p>
        <Button variant="secondary" size="lg" full onClick={() => setAuthPrompt(null)}>
          Keep browsing
        </Button>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3 px-6 pb-6">
      <p className="mb-2 text-12 leading-[1.45] text-fg-3">
        {authPrompt === 'wallet'
          ? 'Your Insidor wallet comes with your account. Log in with Google, X, or email to open it.'
          : 'Log in with Google, X, or email.'}
      </p>
      <Button
        variant="secondary"
        size="lg"
        full
        loading={busy === 'google'}
        disabled={!ready || (busy !== null && busy !== 'google')}
        icon={<img src="/assets/landing/icon-google.svg" className="size-4" alt="" />}
        onClick={() => void leaveFor('google')}
      >
        Continue with Google
      </Button>
      <Button
        variant="secondary"
        size="lg"
        full
        loading={busy === 'x'}
        disabled={!ready || (busy !== null && busy !== 'x')}
        icon={<img src="/assets/landing/icon-x.svg" className="size-3.5" alt="" />}
        onClick={() => void leaveFor('x')}
      >
        Continue with X
      </Button>
      <Button variant="secondary" size="lg" full disabled={busy !== null} icon={<Mail className="size-4" strokeWidth={1.5} />} onClick={toSignInPage}>
        Continue with Email
      </Button>
      {!ready ? (
        <p className="text-center text-12 leading-4 text-fg-3">Loading sign-in…</p>
      ) : s.wallet.kind === 'failed' ? (
        <p className="text-center text-12 leading-4 text-down">Sign-in didn't finish. Try again.</p>
      ) : null}
      <button
        type="button"
        className="mt-2 py-2 text-12 leading-4 text-fg-3 transition-colors hover:text-fg"
        onClick={() => setAuthPrompt(null)}
      >
        Keep browsing
      </button>
    </div>
  )
}

export const authTitle = (p: AuthPromptKind) => (p === 'signin' ? 'Log in to Insidor' : 'Your wallet')
