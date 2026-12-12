/*
 * A MEMBER'S PUBLIC PROFILE, at /@handle and /u/<handle or id>: who they are, their rank, who
 * follows them, and their portfolio when they show it. Open to anyone with the link, signed in
 * or not; it stands outside the app's shell so a visitor without an invite can still read it.
 *
 * It reads the member named in the address from the member service (GET /profile/:key). Before
 * this it drew whoever was signed in, their own name, picture and holdings, under whatever handle
 * the address carried, and Follow only changed the button.
 *
 * ★ THE PERSON ON SCREEN IS THE ONE IN THE ADDRESS, OR NOBODY. No such member, and a read that
 * failed, are two different screens: the first says there is no member by that name, the second
 * says it could not be read and offers a retry. Neither falls back to anyone else.
 *
 * ★ THE PORTFOLIO IS SHOWN ONLY ON THE MEMBER SERVICE'S WORD. The card says shown, private or no
 * wallet; the wallet address arrives only with shown (session/people.ts drops it otherwise), and
 * only then is the read service asked what it holds.
 *
 * ★ FOLLOW IS REAL AND FOR MEMBERS. A visitor is asked to sign in. The button changes when the
 * service has answered, and the follower count is read again from the service, never added to
 * here: a follow that was refused must not leave the count one too high.
 *
 * What breaks if changed carelessly: the read is keyed on who is signed in as well as the
 * handle. Drop that and a member who signs in on this page keeps the signed-out answer, where
 * nobody is followed and "Follow" is offered to someone they already follow.
 */
import { useEffect, useState } from 'react'
import { Copy01Icon, Tick01Icon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { toast } from 'sonner'
import { useStore } from '@/app/providers/StoreProvider'
import { Logo, PlatformIcon } from '@/components/ui/Icon'
import { Dialog } from '@/components/ui/Overlay'
import { Squircle } from '@/components/ui/Squircle'
import { AuthPromptBody, authTitle } from '@/features/auth/AuthPrompt'
import { pic } from '@/data/live/read'
import { fetchProfile, setFollow, type ProfileCard } from '@/session/people'
import { COULD_NOT_ASK, SocialError } from '@/session/social'
import { FollowListDialog, type FollowListKind } from './FollowListDialog'
import { Face, nameOf, ProfilePlaceholder, profilePath, RankTag, useLoad } from './PeopleParts'
import { prepareCatches } from './ProfilePortfolio'
import { Reveal } from '@/components/shared/Reveal'
import { usePrepared } from '@/hooks/usePrepared'
import { ProfilePortfolio, RankCard } from './ProfilePortfolio'
import { countWords, followLabel, mutualsLine } from './profileMetrics'

/** The banner every profile starts with, until its member uploads their own. */
const DEFAULT_BANNER = '/assets/profile-banner.jpg'

export function getPublicProfilePath(handle: string) {
  return `/@${encodeURIComponent(handle)}`
}

export function getPublicProfileDisplayUrl(handle: string) {
  /* This site's own address, so a link copied on the test build opens the test build. */
  return `${window.location.host}/@${handle}`
}

export function PublicProfilePage({
  handle,
  onNavigateApp,
}: {
  /** The handle or member id in the address. */
  handle: string
  onNavigateApp: (path: string) => void
}) {
  const { signedIn, authPrompt, setAuthPrompt } = useStore()

  return (
    <div className="scrollbar-thin min-h-dvh w-full bg-canvas text-fg">
      {/* Below the phone's status bar in a home-screen app, which draws the page under it (the owner, 2026-12-09:
          a profile opened from the followers list sat "too high", its bar under the clock). Zero in a browser tab. */}
      <header className="glass-bar sticky top-0 z-30 border-b border-white/[0.08]" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
        <div className="mx-auto flex h-14 max-w-[760px] items-center justify-between gap-3 px-4 sm:px-6">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault()
              onNavigateApp('/')
            }}
            aria-label="Insidor home"
            className="inline-flex min-h-11 shrink-0 items-center transition-opacity hover:opacity-85 sm:min-h-0"
          >
            <Logo height={20} />
          </a>

          <div className="flex shrink-0 items-center gap-2">
            {!signedIn && (
              <button
                type="button"
                onClick={() => setAuthPrompt('signin')}
                className="inline-flex h-9 items-center rounded-pill bg-raised px-4 text-12 font-normal leading-4 text-fg-2 transition-colors hover:bg-raised-hover hover:text-fg lg:font-medium"
              >
                Log in
              </button>
            )}
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault()
                onNavigateApp('/')
              }}
              className="inline-flex h-9 items-center rounded-pill bg-inverse px-4 text-12 font-normal leading-4 text-on-inverse transition-colors hover:bg-grey-0 lg:font-medium"
            >
              Open Insidor
            </a>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[760px] flex-col gap-5 px-4 pt-4 pb-[max(40px,env(safe-area-inset-bottom))] lg:px-6 lg:py-6">
        <PersonProfile handle={handle} onNavigateApp={onNavigateApp} />

        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5 text-12 text-fg-4 lg:border-t-0 lg:px-1 lg:pt-0">
          <div className="flex items-center gap-2.5">
            <Logo height={15} />
            <span>Track viral posts before the coin</span>
          </div>
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault()
              onNavigateApp('/')
            }}
            className="text-fg-3 transition-colors hover:text-fg"
          >
            Explore Posts
          </a>
        </footer>
      </main>

      {/* This page stands outside the app's shell, which is where the sign-in pop-up is otherwise drawn. */}
      <Dialog open={!!authPrompt} onClose={() => setAuthPrompt(null)} width={400} title={authTitle(authPrompt)}>
        <AuthPromptBody />
      </Dialog>
    </div>
  )
}

/**
 * The member named in the address, read and drawn, with its own loading, missing and failed
 * screens: the body of the share page above, and of the same profile opened inside the app
 * (PersonProfileView.tsx), so the two never drift apart.
 */
export function PersonProfile({ handle, onNavigateApp }: { handle: string; onNavigateApp: (path: string) => void }) {
  const { signedIn } = useStore()
  const [loaded, reload] = useLoad(`profile:${handle}:${signedIn ? 'member' : 'visitor'}`, () => fetchProfile(handle))
  const card = loaded.state === 'ready' ? loaded.value.profile : null
  const missing = loaded.state === 'failed' && loaded.error instanceof SocialError && loaded.error.status === 404
  /* The whole profile, catches included, is read before any of it is drawn (ProfilePortfolio.tsx `prepareCatches`). */
  const wallet = card !== null && card.portfolio === 'shown' ? card.wallet : null
  const ready = usePrepared(card === null ? null : `profile-page:${card.userId}:${wallet ?? ''}`, () => (wallet === null ? Promise.resolve() : prepareCatches(wallet)))
  if (loaded.state === 'loading') return <ProfilePlaceholder />
  return card !== null ? (
    <Reveal ready={ready} placeholder={<ProfilePlaceholder />}>
      <Profile key={card.userId} card={card} reload={reload} onNavigateApp={onNavigateApp} />
    </Reveal>
  ) : (
    <section className="flex flex-col items-center gap-3 rounded-panel border border-line px-6 py-16 text-center">
      {missing && (
        <>
          <p className="text-14 leading-5 text-fg">{/^[A-Za-z0-9_]{1,15}$/.test(handle) ? `There is no member called @${handle}.` : 'There is no member at this address.'}</p>
          <p className="max-w-72 text-12 leading-4 text-fg-3">The name may have been typed wrong, or the member may have changed it.</p>
        </>
      )}
      {loaded.state === 'failed' && !missing && (
        <>
          <p className="text-14 leading-5 text-fg">This profile couldn&rsquo;t be read just now.</p>
          <p className="max-w-72 text-12 leading-4 text-fg-3">That is a problem reaching Insidor, not a sign the member is gone.</p>
          <button type="button" onClick={reload} className="mt-2 inline-flex h-9 items-center rounded-pill bg-raised px-4 text-12 leading-4 text-fg transition-colors hover:bg-raised-hover">
            Try again
          </button>
        </>
      )}
    </section>
  )
}

function Profile({ card, reload, onNavigateApp }: { card: ProfileCard; reload: () => void; onNavigateApp: (path: string) => void }) {
  const { signedIn, setAuthPrompt } = useStore()
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  /* What the service last answered to a follow made here, until the card is read again. */
  const [answered, setAnswered] = useState<boolean | null>(null)
  const [listOpen, setListOpen] = useState<FollowListKind | null>(null)
  /* The card was read again: it is the service's answer now, so the one kept here is dropped. */
  useEffect(() => setAnswered(null), [card])

  const iFollow = answered ?? card.iFollow
  const label = followLabel({ isMe: card.isMe, iFollow, followsMe: card.followsMe })
  const who = card.handle !== null ? `@${card.handle}` : nameOf(card)
  const mutuals = mutualsLine(card.mutuals)
  const shareUrl = `${window.location.origin}${profilePath(card)}`

  const copyLink = () => {
    navigator.clipboard?.writeText(shareUrl).catch(() => {})
    setCopied(true)
    toast.info('Profile link copied', { id: 'public-profile-copy', description: shareUrl.replace(/^https?:\/\//, ''), duration: 2000 })
    window.setTimeout(() => setCopied(false), 1500)
  }

  const toggleFollow = async () => {
    if (!signedIn) return setAuthPrompt('signin')
    if (busy) return
    setBusy(true)
    try {
      const now = await setFollow(card.userId, !iFollow)
      setAnswered(now)
      toast.info(now ? `Following ${who}` : `Unfollowed ${who}`, { id: 'public-profile-follow', duration: 1800 })
      /* The counts are the service's: read again rather than added to here. */
      reload()
    } catch (e) {
      toast.error(iFollow ? "Couldn't unfollow" : "Couldn't follow", {
        id: 'public-profile-follow',
        description: e instanceof SocialError ? e.message : COULD_NOT_ASK,
        duration: 3200,
      })
    } finally {
      setBusy(false)
    }
  }

  const round =
    'inline-flex size-11 items-center justify-center rounded-full text-fg transition-[background-color,transform] duration-150 active:scale-[0.92] lg:size-9 lg:bg-raised lg:hover:bg-raised-hover'
  const countButton = '-my-3 inline-flex min-h-11 items-center gap-1 transition-colors hover:text-fg lg:my-0 lg:min-h-0'

  return (
    <section className="flex flex-col lg:overflow-hidden lg:rounded-panel lg:border lg:border-line">
      <div className="flex flex-col gap-4 pb-5 lg:border-b lg:border-line lg:p-6">
        <Squircle cornerRadius={24} desktopCornerRadius={16} cornerSmoothing={0.6} className="relative h-28 w-full shrink-0 overflow-hidden bg-surface sm:h-36">
          <img src={card.bannerFile !== null ? pic('author-pics', card.bannerFile) : DEFAULT_BANNER} alt="" className="size-full object-cover object-center" draggable={false} />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-canvas/55 via-transparent to-transparent" />
        </Squircle>

        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <Face person={card} size={52} />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <div className="flex min-w-0 items-center gap-2">
                  <h1 className="ios-title-3 truncate font-medium text-fg lg:text-18 lg:leading-5 lg:tracking-normal">{nameOf(card)}</h1>
                  <RankTag rank={card.rank} />
                </div>
                {card.handle !== null && <span className="ios-footnote truncate text-fg-3 lg:text-12 lg:leading-4 lg:tracking-normal">@{card.handle}</span>}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-0.5 lg:gap-1.5">
              {card.xHandle !== null && (
                <a href={`https://x.com/${card.xHandle}`} target="_blank" rel="noopener noreferrer" aria-label={`@${card.xHandle} on X`} title={`@${card.xHandle} on X`} className={round}>
                  <PlatformIcon platform="x" size={15} className="text-current" />
                </a>
              )}
              <button type="button" onClick={copyLink} aria-label="Copy profile link" title={copied ? 'Copied link' : 'Copy profile link'} className={round}>
                <HugeiconsIcon icon={copied ? Tick01Icon : Copy01Icon} size={20} strokeWidth={1.65} className="lg:size-4" />
              </button>
              {label !== null ? (
                <button
                  type="button"
                  onClick={() => void toggleFollow()}
                  aria-pressed={iFollow}
                  aria-busy={busy}
                  className={`ml-1 inline-flex h-9 items-center justify-center rounded-pill px-4 text-12 font-normal leading-4 transition-[background-color,color,transform] duration-150 active:scale-[0.97] lg:font-medium ${
                    iFollow ? 'bg-raised text-fg hover:bg-raised-hover' : 'bg-inverse text-on-inverse hover:bg-grey-0'
                  }`}
                >
                  {label}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onNavigateApp('/profile')}
                  className="ml-1 inline-flex h-9 items-center justify-center rounded-pill bg-raised px-4 text-12 font-normal leading-4 text-fg transition-colors hover:bg-raised-hover lg:font-medium"
                >
                  Your profile
                </button>
              )}
            </div>
          </div>

          {card.bio !== '' && <p className="ios-subhead text-pretty text-fg-2 lg:text-14 lg:leading-5 lg:tracking-normal">{card.bio}</p>}

          <div className="ios-footnote flex flex-wrap items-center gap-x-4 gap-y-1.5 text-fg-3 lg:text-12 lg:leading-4 lg:tracking-normal">
            {/* Following before followers, as on X (the owner, 2026-12-10). */}
            <button type="button" className={countButton} onClick={() => setListOpen('following')}>
              <span className="text-fg">{countWords(card.following)}</span> following
            </button>
            <button type="button" className={countButton} onClick={() => setListOpen('followers')}>
              <span className="text-fg">{countWords(card.followers)}</span> followers
            </button>
            {card.followsMe && !card.isMe && <span className="rounded-pill bg-raised px-2 py-0.5 text-fg-3">Follows you</span>}
          </div>

          {mutuals !== null && card.mutuals !== null && (
            <div className="flex items-center gap-2 text-12 leading-4 text-fg-3">
              <span className="flex shrink-0 -space-x-1.5">
                {card.mutuals.people.map((p) => (
                  <Face key={p.userId} person={p} size={18} />
                ))}
              </span>
              <span className="min-w-0 truncate">{mutuals}</span>
            </div>
          )}

          <RankCard card={card} />
        </div>
      </div>

      <div className="-mx-4 border-t border-line lg:mx-0 lg:border-t-0">
        <ProfilePortfolio portfolio={card.portfolio} wallet={card.wallet} own={card.isMe} who={who} onOpenCoin={(address) => onNavigateApp(`/coin/${address}`)} onOpenPost={(id) => onNavigateApp(`/post/${id}`)} />
      </div>

      <FollowListDialog
        open={listOpen !== null}
        profileKey={card.handle ?? card.userId}
        kind={listOpen ?? 'followers'}
        count={listOpen === 'following' ? card.following : card.followers}
        own={card.isMe}
        onClose={() => setListOpen(null)}
      />
    </section>
  )
}
