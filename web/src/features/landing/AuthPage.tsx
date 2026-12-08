/*
 * THE SIGN-IN PAGE: Google, X or an email code, then what an invite-only app asks next.
 *
 * Sign-in is real (the provider the phone app uses, session/wallet.ts) and so is everything
 * after it, asked of the member service (session/session.ts decides which screen):
 *
 *   signed out            the three ways in; email is a code sent and a code typed
 *   signed in, no invite  the invite code box, checked as it is typed, saying who it is from
 *                         with their picture; or "Join the waitlist"
 *   on the waitlist       their real place in line and the day they asked; a code still works
 *   could not check       says so and offers a retry. It is never shown as "not invited"
 *   let in, new           username, name, photo, bio; then the app
 *   a member              straight to the app
 *
 * ★ LOG IN AND SIGN UP ARE THE SAME DOOR. The provider makes the account on first sign-in, so
 * the two addresses differ only in their heading. Someone who "logs in" without an invite is
 * asked for a code exactly as on sign-up.
 *
 * ★ THE WAITLIST TAKES NO NAME OR EMAIL. The place belongs to the account that signed in, so
 * the old form's fields went nowhere and are gone. Nothing here promises an email: the service
 * sends none.
 *
 * What breaks if changed carelessly: the screen is chosen from `gate`, not from local steps.
 * A local "invite accepted" step would let someone past the box when the service said no.
 */
import { useEffect, useState } from 'react'
import { Check, Clock3, WifiOff } from 'lucide-react'
import { Reveal } from '@/components/ui/Reveal'
import { Spinner } from '@/components/ui/Spinner'
import { bannerPicture, squarePhoto } from '@/session/images'
import { session, useSession } from '@/session/session'
import {
  COULD_NOT_ASK,
  checkCode,
  cleanCode,
  finishSignUp,
  savePhoto,
  saveProfile,
  takeUsername,
  uploadBanner,
  type CodeCheck,
  type InviteFrom,
} from '@/session/social'
import { wallet } from '@/session/wallet'
import {
  AuthButton,
  AuthCard,
  AuthEmailIcon,
  AuthHeader,
  AuthInput,
  AuthLink,
  AuthShell,
  AuthStatusBadge,
} from './AuthPrimitives'
import { AuthProfileSetup, type OnboardingProfilePayload } from './AuthProfileSetup'

type AuthProvider = 'google' | 'x' | 'email'

type AuthPageProps = {
  mode: 'signup' | 'login'
  onSwitchMode: (mode: 'signup' | 'login') => void
  onBack: () => void
  onComplete: () => void
}

type AuthStep = 'providers' | 'email' | 'email-otp'

const AUTH_PROVIDERS: {
  key: AuthProvider
  label: string
  icon?: string
  mobileSize?: number
  desktopSize?: number
}[] = [
  { key: 'google', label: 'Continue with Google', icon: '/assets/landing/icon-google.svg', mobileSize: 14, desktopSize: 20 },
  { key: 'x', label: 'Continue with X', icon: '/assets/landing/icon-x.svg', mobileSize: 11, desktopSize: 16 },
  { key: 'email', label: 'Continue with Email' },
]

const isValidEmail = (raw: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(raw.trim())
const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })
const DEFAULT_AVATAR = '/assets/3d87e.png'

const EMAIL_SEND_SAID: Record<string, string> = {
  'invalid-email': 'Enter a valid email address.',
  'too-many': 'Too many tries. Wait a minute, then try again.',
  failed: "The code couldn't be sent just now. Try again.",
  unavailable: 'Sign-in is still loading. Try again in a moment.',
}
const EMAIL_CODE_SAID: Record<string, string> = {
  'wrong-code': "That code isn't right. Check it and try again.",
  expired: 'That code has run out. Send a new one.',
  'too-many': 'Too many tries. Wait a minute, then try again.',
  failed: "That didn't work just now. Try again.",
  unavailable: 'Sign-in is still loading. Try again in a moment.',
}

/** The service's answer for the code now in the box; null while unasked or when it could not be asked. */
function useCodeCheck(code: string): CodeCheck | null {
  const [answer, setAnswer] = useState<{ for: string; check: CodeCheck } | null>(null)
  const clean = cleanCode(code)
  useEffect(() => {
    if (clean === null) return
    let live = true
    const t = window.setTimeout(() => {
      checkCode(clean).then(
        (check) => live && setAnswer({ for: clean, check }),
        () => undefined,
      )
    }, 350)
    return () => {
      live = false
      window.clearTimeout(t)
    }
  }, [clean])
  return clean !== null && answer?.for === clean ? answer.check : null
}

/** A small round picture beside a handle; the first letter when there is no picture. */
function Face({ src, name, size = 20 }: { src: string | null; name: string; size?: number }) {
  const [broken, setBroken] = useState(false)
  return src !== null && !broken ? (
    <img src={src} alt="" width={size} height={size} onError={() => setBroken(true)} className="shrink-0 rounded-full object-cover" style={{ width: size, height: size }} draggable={false} />
  ) : (
    <span aria-hidden className="flex shrink-0 items-center justify-center rounded-full bg-[#1b1b1b] text-[10px] font-medium text-[#f1f1f1]/70 uppercase" style={{ width: size, height: size }}>
      {name.replace(/^@/, '').charAt(0) || '?'}
    </span>
  )
}

/** "@inviter invited you", with their picture; a partner code says the partner's name. */
function InvitedBy({ from }: { from: InviteFrom }) {
  if (from.kind === 'partner') {
    return (
      <p className="text-center text-[12px] leading-4 text-[#f1f1f1]/70 lg:text-[13px]">
        <span className="text-[#f1f1f1]">{from.label}</span> invited you
      </p>
    )
  }
  const who = from.handle !== null ? `@${from.handle}` : (from.name ?? 'A member')
  return (
    <p className="flex items-center justify-center gap-2 text-[12px] leading-4 text-[#f1f1f1]/70 lg:text-[13px]">
      <Face src={from.pictureUrl} name={who} />
      <span>
        <span className="text-[#f1f1f1]">{who}</span> invited you
      </span>
    </p>
  )
}

/** Who is signed in on this screen, with their picture, and the way out. */
function SignedInAs() {
  const s = useSession()
  const who = s.identity?.handle ? `@${s.identity.handle}` : (s.identity?.name ?? null)
  return (
    <p className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 pt-1 text-[11px] leading-4 text-[#f1f1f1]/45 lg:text-[12px]">
      {who !== null && <Face src={s.identity?.pictureUrl ?? null} name={who} size={18} />}
      <span>Signed in{who !== null ? ` as ${who}` : ''}</span>
      <button type="button" onClick={() => void session.signOut()} className="text-[#f1f1f1]/70 underline-offset-2 transition-colors hover:text-[#f1f1f1] hover:underline">
        Sign out
      </button>
    </p>
  )
}

export function AuthPage({ mode, onSwitchMode, onBack, onComplete }: AuthPageProps) {
  const s = useSession()
  const [step, setStep] = useState<AuthStep>('providers')
  const [busy, setBusy] = useState<string | null>(null)
  /* On the waitlist, the code box is one tap away. */
  const [codeOpen, setCodeOpen] = useState(false)

  const [emailInput, setEmailInput] = useState('')
  const [emailError, setEmailError] = useState<string | null>(null)
  const [otpInput, setOtpInput] = useState('')
  const [otpError, setOtpError] = useState<string | null>(null)
  const [otpResent, setOtpResent] = useState(false)

  const [inviteCode, setInviteCode] = useState('')
  const [inviteError, setInviteError] = useState<string | null>(null)
  const [waitError, setWaitError] = useState<string | null>(null)
  const codeCheck = useCodeCheck(inviteCode)

  const isSignup = mode === 'signup'
  const gate = s.gate
  /* The provider's code is still loading: the buttons wait rather than do nothing when pressed. */
  const ready = s.wallet.kind !== 'unavailable'
  const signInFailed = s.wallet.kind === 'failed'

  useEffect(() => {
    setStep('providers')
    setBusy(null)
    setEmailError(null)
    setOtpError(null)
  }, [mode])

  /* A member has nothing to do here. */
  useEffect(() => {
    if (gate === 'member') onComplete()
  }, [gate, onComplete])

  const handleProviderClick = async (provider: AuthProvider) => {
    if (busy) return
    if (provider === 'email') {
      setEmailError(null)
      setStep('email')
      return
    }
    /* Leaves for the provider's own page; the session finishes when it sends the person back. */
    setBusy(provider)
    try {
      await wallet.connect(provider)
    } finally {
      setBusy(null)
    }
  }

  const sendCode = async (): Promise<boolean> => {
    const clean = emailInput.trim()
    if (!isValidEmail(clean)) {
      setEmailError('Enter a valid email address.')
      return false
    }
    const said = await wallet.sendEmailCode(clean)
    if (said !== 'sent') {
      setEmailError(EMAIL_SEND_SAID[said] ?? EMAIL_SEND_SAID.failed)
      return false
    }
    return true
  }

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setEmailError(null)
    setBusy('email-send')
    try {
      if (await sendCode()) {
        setOtpInput('')
        setOtpError(null)
        setOtpResent(false)
        setStep('email-otp')
      }
    } finally {
      setBusy(null)
    }
  }

  const handleOtpSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    const digits = otpInput.replace(/\D/g, '')
    if (digits.length !== 6) {
      setOtpError('Enter the 6-digit verification code.')
      return
    }
    setOtpError(null)
    setBusy('otp-verify')
    try {
      const said = await wallet.signInWithEmailCode(digits)
      if (said !== 'signed-in') setOtpError(EMAIL_CODE_SAID[said] ?? EMAIL_CODE_SAID.failed)
    } finally {
      setBusy(null)
    }
  }

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    const clean = cleanCode(inviteCode)
    if (clean === null) {
      setInviteError('Type your invite code first.')
      return
    }
    setInviteError(null)
    setBusy('invite-check')
    try {
      setInviteError(await session.bring(clean))
    } finally {
      setBusy(null)
    }
  }

  const handleJoinWaitlist = async () => {
    if (busy) return
    setWaitError(null)
    setBusy('waitlist-join')
    try {
      setWaitError(await session.wait())
      setCodeOpen(false)
    } finally {
      setBusy(null)
    }
  }

  /* Each step is saved as it is made, so a failure part-way names the step and a retry does not
     redo what already worked. The username is taken first: it is the one another person can win. */
  const handleProfileComplete = async (payload: OnboardingProfilePayload) => {
    try {
      if (!(s.status?.handleChosen && s.status.handle === payload.handle)) {
        const took = await takeUsername(payload.handle)
        if (!took.ok) throw new Error(took.message)
      }
      if (payload.avatar) {
        const saved = await savePhoto(await squarePhoto(payload.avatar))
        if (!saved.ok) throw new Error(saved.message)
      }
      await saveProfile({ name: payload.name, bio: payload.bio })
      if (payload.banner) await uploadBanner(await bannerPicture(payload.banner))
      session.finished(await finishSignUp())
    } catch (err) {
      throw new Error(err instanceof Error && err.message && !(err instanceof TypeError) ? err.message : COULD_NOT_ASK)
    }
  }

  const codeLine =
    inviteError ??
    s.refusal ??
    (codeCheck?.state === 'used_up'
      ? 'This code has been used. Ask for another, or join the waitlist.'
      : codeCheck?.state === 'unknown'
        ? "That isn't a code we know."
        : null)

  const view =
    !s.configured ? 'unconfigured'
    : gate === 'out' ? step
    : gate === 'waitlist' ? (codeOpen ? 'invite' : 'waitlist')
    : gate === 'member' ? 'holding'
    : gate

  return (
    <AuthShell onBack={onBack}>
      <Reveal
        key={`${mode}-${view}`}
        trigger="mount"
        y={14}
        scale={0.985}
        duration={0.46}
        delay={0.02}
        className="flex w-full justify-center"
      >
        {view === 'unconfigured' && (
          <AuthCard>
            <AuthHeader title="Sign-in isn't set up" subtitle="This build has no sign-in. You can still browse." />
            <div className="flex w-full max-w-[256px] flex-col items-center gap-4 lg:max-w-[384px]">
              <AuthButton variant="primary" onClick={onBack}>
                Return to Home
              </AuthButton>
            </div>
          </AuthCard>
        )}

        {view === 'holding' && (
          <AuthCard>
            <AuthHeader icon={<Spinner size={22} className="text-[#f1f1f1]/80" />} title="Signing you in" subtitle="One moment" />
          </AuthCard>
        )}

        {view === 'providers' && (
          <AuthCard>
            <AuthHeader title={isSignup ? 'Sign up for Insidor' : 'Log in to Insidor'} />

            <div className="flex w-full max-w-[256px] flex-col items-center gap-6 lg:max-w-[384px] lg:gap-8">
              <div className="flex w-full flex-col gap-4">
                {AUTH_PROVIDERS.map((p) => (
                  <AuthButton
                    key={p.key}
                    variant="surface"
                    loading={busy === p.key}
                    disabled={!ready || (busy !== null && busy !== p.key)}
                    onClick={() => handleProviderClick(p.key)}
                    icon={
                      p.key === 'email' ? (
                        <AuthEmailIcon />
                      ) : (
                        <>
                          <img
                            alt=""
                            src={p.icon}
                            style={{ width: p.mobileSize, height: p.mobileSize }}
                            className="shrink-0 object-contain lg:hidden"
                          />
                          <img
                            alt=""
                            src={p.icon}
                            style={{ width: p.desktopSize, height: p.desktopSize }}
                            className="hidden shrink-0 object-contain lg:block"
                          />
                        </>
                      )
                    }
                  >
                    {p.label}
                  </AuthButton>
                ))}
              </div>

              {!ready ? (
                <p className="text-center text-[11px] leading-4 text-[#f1f1f1]/40 lg:text-[12px]">Loading sign-in…</p>
              ) : signInFailed ? (
                <p className="text-center text-[11px] leading-4 text-[#ff2d41] lg:text-[13px]">Sign-in didn't finish. Try again.</p>
              ) : null}

              <AuthLink onClick={() => onSwitchMode(isSignup ? 'login' : 'signup')}>
                {isSignup ? 'Already have an account? Log in' : "Don't have an account? Sign up"}
              </AuthLink>
            </div>
          </AuthCard>
        )}

        {view === 'email' && (
          <AuthCard>
            <AuthHeader
              title="Continue with Email"
              subtitle="We’ll send a 6-digit code to verify your email"
            />

            <form
              onSubmit={handleEmailSubmit}
              className="flex w-full max-w-[256px] flex-col items-center gap-12 lg:max-w-[384px] lg:gap-16"
            >
              <div className="flex w-full flex-col gap-2">
                <AuthInput
                  type="email"
                  autoFocus
                  autoComplete="email"
                  placeholder="Email"
                  aria-label="Email address"
                  value={emailInput}
                  onChange={(e) => {
                    setEmailInput(e.target.value)
                    if (emailError) setEmailError(null)
                  }}
                />
                {emailError && (
                  <p className="text-center text-[11px] leading-4 text-[#ff2d41] lg:text-[13px]">
                    {emailError}
                  </p>
                )}
              </div>

              <div className="flex w-full flex-col items-center gap-4">
                <AuthButton
                  type="submit"
                  variant="primary"
                  disabled={!emailInput.trim()}
                  loading={busy === 'email-send'}
                >
                  Continue
                </AuthButton>
                <AuthButton variant="surface" onClick={() => setStep('providers')}>
                  Back
                </AuthButton>
              </div>
            </form>
          </AuthCard>
        )}

        {view === 'email-otp' && (
          <AuthCard>
            <AuthHeader
              title="Check your email"
              subtitle={
                <>
                  Enter the 6-digit code sent to{' '}
                  <span className="text-[#f1f1f1]">{emailInput.trim()}</span>
                </>
              }
            />

            <form
              onSubmit={handleOtpSubmit}
              className="flex w-full max-w-[256px] flex-col items-center gap-12 lg:max-w-[384px] lg:gap-16"
            >
              <div className="flex w-full flex-col gap-2">
                <AuthInput
                  type="text"
                  inputMode="numeric"
                  autoFocus
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="000000"
                  aria-label="6-digit verification code"
                  value={otpInput}
                  className="tracking-[0.35em]"
                  onChange={(e) => {
                    setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))
                    if (otpError) setOtpError(null)
                  }}
                />
                {otpError ? (
                  <p className="text-center text-[11px] leading-4 text-[#ff2d41] lg:text-[13px]">
                    {otpError}
                  </p>
                ) : otpResent ? (
                  <p className="text-center text-[11px] leading-4 text-[#f1f1f1]/40 lg:text-[12px]">
                    New code sent
                  </p>
                ) : null}
              </div>

              <div className="flex w-full flex-col items-center gap-4">
                <AuthButton
                  type="submit"
                  variant="primary"
                  disabled={otpInput.length < 6}
                  loading={busy === 'otp-verify'}
                >
                  Verify
                </AuthButton>
                <div className="flex items-center gap-5 pt-1">
                  <AuthLink
                    muted
                    onClick={() => {
                      setOtpError(null)
                      setOtpResent(false)
                      void sendCode().then((sent) => (sent ? setOtpResent(true) : setOtpError("A new code couldn't be sent just now. Try again.")))
                    }}
                  >
                    Resend code
                  </AuthLink>
                  <AuthLink muted onClick={() => setStep('email')}>
                    Change email
                  </AuthLink>
                </div>
              </div>
            </form>
          </AuthCard>
        )}

        {view === 'invite' && (
          <AuthCard>
            <AuthHeader
              title="Enter your Invite Code"
              subtitle="Insidor is invite only. Ask for a code, or join the waitlist"
            />

            <form
              onSubmit={handleInviteSubmit}
              className="flex w-full max-w-[256px] flex-col items-center gap-10 lg:max-w-[384px] lg:gap-12"
            >
              <div className="flex w-full flex-col gap-3">
                {codeCheck?.state === 'valid' && codeCheck.from !== null && <InvitedBy from={codeCheck.from} />}
                <AuthInput
                  type="text"
                  autoFocus
                  spellCheck={false}
                  autoCapitalize="characters"
                  autoComplete="off"
                  maxLength={40}
                  placeholder="Invite Code"
                  aria-label="Invite Code"
                  value={inviteCode}
                  onChange={(e) => {
                    setInviteCode(e.target.value.toUpperCase())
                    if (inviteError) setInviteError(null)
                  }}
                />
                {codeLine && (
                  <p role="status" className="text-center text-[11px] leading-4 text-[#ff2d41] lg:text-[13px]">
                    {codeLine}
                  </p>
                )}
              </div>

              <div className="flex w-full flex-col items-center gap-4">
                <AuthButton
                  type="submit"
                  variant="primary"
                  disabled={!inviteCode.trim()}
                  loading={busy === 'invite-check'}
                >
                  Enter
                </AuthButton>
                {gate === 'waitlist' ? (
                  <AuthButton variant="surface" onClick={() => setCodeOpen(false)}>
                    Back
                  </AuthButton>
                ) : (
                  <AuthButton variant="surface" loading={busy === 'waitlist-join'} onClick={() => void handleJoinWaitlist()}>
                    Join the Waitlist
                  </AuthButton>
                )}
                {waitError && (
                  <p role="status" className="text-center text-[11px] leading-4 text-[#ff2d41] lg:text-[13px]">
                    {waitError}
                  </p>
                )}
                <SignedInAs />
              </div>
            </form>
          </AuthCard>
        )}

        {view === 'waitlist' && (
          <AuthCard>
            <AuthHeader
              icon={
                <AuthStatusBadge tone="success">
                  <Check className="size-5 lg:size-6" strokeWidth={2} />
                </AuthStatusBadge>
              }
              title="You’re on the waitlist"
              subtitle="We’ll let you in as soon as there’s room. Keep this page, or come back any time."
            />

            <div className="flex w-full max-w-[256px] flex-col items-center gap-6 lg:max-w-[384px]">
              <div className="flex flex-col items-center gap-1.5">
                <span className="text-[40px] leading-none font-medium tracking-[-0.03em] text-[#f1f1f1] tabular-nums lg:text-[48px]">
                  {s.place !== null ? `#${s.place.position}` : '—'}
                </span>
                <span className="inline-flex items-center gap-1.5 text-[12px] leading-4 text-[#f1f1f1]/55 lg:text-[13px]">
                  <Clock3 className="size-3.5" strokeWidth={1.7} />
                  {s.place !== null ? `in line, since ${DAY.format(s.place.joinedAt)}` : 'Your place could not be read just now'}
                </span>
              </div>
              <div className="flex w-full flex-col items-center gap-4">
                <AuthButton
                  variant="primary"
                  onClick={() => {
                    setInviteCode('')
                    setInviteError(null)
                    setCodeOpen(true)
                  }}
                >
                  I have an invite code
                </AuthButton>
                <AuthButton variant="surface" onClick={onBack}>
                  Return to Home
                </AuthButton>
                <SignedInAs />
              </div>
            </div>
          </AuthCard>
        )}

        {view === 'unchecked' && (
          <AuthCard>
            <AuthHeader
              icon={
                <AuthStatusBadge tone="accent">
                  <WifiOff className="size-5 lg:size-6" strokeWidth={1.8} />
                </AuthStatusBadge>
              }
              title="Couldn’t check your access"
              subtitle="You’re signed in, but Insidor couldn’t be reached to see if you’re invited. Nothing is wrong with your account."
            />
            <div className="flex w-full max-w-[256px] flex-col items-center gap-4 lg:max-w-[384px]">
              <AuthButton variant="primary" onClick={() => session.retry()}>
                Try again
              </AuthButton>
              <SignedInAs />
            </div>
          </AuthCard>
        )}

        {view === 'onboarding' && (
          <AuthProfileSetup
            initialName={s.status?.name ?? s.identity?.name ?? ''}
            initialHandle={s.status?.start ?? s.status?.handle ?? ''}
            defaultAvatar={s.status?.pictureUrl ?? s.identity?.pictureUrl ?? DEFAULT_AVATAR}
            defaultBanner=""
            onSubmit={handleProfileComplete}
          />
        )}
      </Reveal>
    </AuthShell>
  )
}
