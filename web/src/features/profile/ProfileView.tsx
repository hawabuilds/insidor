/*
 * MY OWN PROFILE: who I am, my rank this season, who follows me, what my wallet holds, my invite
 * codes, and the sheet that edits my name, username, bio and pictures.
 *
 * The name, handle, bio and pictures are the store's (app/providers/StoreProvider.tsx, which
 * shows a change at once while it is saved). Everything counted or measured is read here from
 * the services: rank, rep, followers and following from my card on the member service (GET /me),
 * the stats strip and the holdings from the read service's reads of my wallet.
 *
 * Before this the screen worked a hit rate, a best catch and a feed of "catches" out of the
 * trades this browser remembered, with a cost and a delay filled in where it knew neither, and
 * drew 0 followers until the profile answered.
 *
 * ★ A NUMBER THAT HAS NOT BEEN READ IS A DASH, NEVER 0. While my card is loading, or when it
 * could not be read, the counts are dashes and the screen says the read failed; it does not
 * fall back to a zero that reads as "nobody follows you".
 *
 * ★ MY OWN PORTFOLIO IS ALWAYS MINE TO SEE. Whether other people see it is the member service's
 * switch; here the wallet is read whenever there is one, from my card or from my sign-in.
 *
 * What breaks if changed carelessly: the edit sheet's save goes through the store's
 * `updateProfile`, which is what keeps a refused username from being shown as taken. Saving from
 * here directly would skip that.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Edit02Icon, SquareLock01Icon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { AlertCircle, Check, Settings, UserPlus } from 'lucide-react'
import { toast } from 'sonner'
import { useStore, type ProfileUpdateResult } from '@/app/providers/StoreProvider'
import { useNav } from '@/app/router'
import { Button } from '@/components/ui/Button'
import { Pills } from '@/components/ui/Pills'
import { WatchlistView } from '@/features/watchlist/WatchlistView'
import { AssetIcon } from '@/components/ui/Icon'
import { Dialog } from '@/components/ui/Overlay'
import { EmptyState, SmoothCollapse } from '@/components/ui/Primitives'
import { Spinner } from '@/components/ui/Spinner'
import { Squircle } from '@/components/ui/Squircle'
import { fetchMyCard, type ProfileCard } from '@/session/people'
import { useSession } from '@/session/session'
import {
  getUsernameCooldown,
  sanitizeHandleInput,
  USERNAME_COOLDOWN_DAYS,
  USERNAME_COOLDOWN_MS,
  USERNAME_MAX_LENGTH,
  validateUsername,
} from '@/services/usernameService'
import type { UserProfile } from '@/types/domain'
import { FollowListDialog, type FollowListKind } from './FollowListDialog'
import { InvitesDialog } from './InvitesDialog'
import { ProfilePlaceholder, RankTag, useLoad } from './PeopleParts'
import { prepareCatches, ProfilePortfolio, RankCard } from './ProfilePortfolio'
import { Reveal } from '@/components/shared/Reveal'
import { usePrepared } from '@/hooks/usePrepared'
import { countWords } from './profileMetrics'
import { UploadImageModal, type UploadImageMode } from './UploadImageModal'

function isImageUrl(v: string) {
  return v.startsWith('/') || v.startsWith('http') || v.startsWith('data:')
}

export function ProfileView() {
  const { signedIn, profile, setAuthPrompt, updateProfile } = useStore()
  const sess = useSession()
  const nav = useNav()

  const [editOpen, setEditOpen] = useState(false)
  const [uploadMode, setUploadMode] = useState<UploadImageMode | null>(null)
  const [invitesOpen, setInvitesOpen] = useState(false)
  const [listOpen, setListOpen] = useState<FollowListKind | null>(null)

  /* My card, read again when the profile's words change so the two never show different people. */
  const [mine, reloadMine] = useLoad(signedIn ? `me:${sess.address ?? ''}:${profile.handle}` : null, fetchMyCard)
  const card = mine.state === 'ready' ? mine.value : null

  /*
   * ★ DRAWN ONCE, WHOLE (the owner, 2026-12-12). My card and every read my catches list makes land before any of the
   * page is shown; until then its shape. The wallet is known from my sign-in or, failing that, from my card.
   */
  const readyWallet = card?.wallet ?? sess.readAs
  const prepKey = !signedIn ? null : readyWallet !== null ? `profile-mine:${readyWallet}` : mine.state === 'loading' ? null : 'profile-mine:none'
  const ready = usePrepared(prepKey, () => (readyWallet === null ? Promise.resolve() : prepareCatches(readyWallet))) && mine.state !== 'loading'

  const mobileScrollRef = useRef<HTMLDivElement>(null)
  const [mobileTab, setMobileTab] = useState<'catches' | 'watchlist'>('catches')

  useEffect(() => {
    const onTop = () => mobileScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
    window.addEventListener('insidor:scroll-top', onTop)
    return () => window.removeEventListener('insidor:scroll-top', onTop)
  }, [])

  if (!signedIn) {
    return (
      <div className="flex h-full min-h-0 flex-col bg-canvas">
        <EmptyState
          icon={<AssetIcon name="wallet" size={20} />}
          title="You’re browsing as a guest"
          body="Log in to view your profile and portfolio."
          action={
            <Button variant="inverse" size="md" className="min-h-11 px-5 py-0" onClick={() => setAuthPrompt('signin')}>
              Log in
            </Button>
          }
        />
      </div>
    )
  }

  /* Mine to see whatever the switch says: the wallet on my card, or the one my sign-in came with. */
  const wallet = card?.wallet ?? sess.readAs
  const portfolio: ProfileCard['portfolio'] | 'loading' = wallet !== null ? 'shown' : card !== null ? card.portfolio : mine.state === 'failed' ? 'unread' : 'loading'

  const copyProfileLink = () => {
    if (!profile.handle) return
    const url = `${window.location.origin}/@${encodeURIComponent(profile.handle)}`
    navigator.clipboard?.writeText(url).catch(() => {})
    toast.info('Profile link copied', { id: 'profile-copy', description: url.replace(/^https?:\/\//, ''), duration: 2000 })
  }

  const identityBlock = (
    <IdentitySection
      profile={profile}
      card={card}
      cardFailed={mine.state === 'failed'}
      onRetryCard={reloadMine}
      onShare={copyProfileLink}
      onInvites={() => setInvitesOpen(true)}
      onEdit={() => setEditOpen(true)}
      onSettings={() => nav.go('settings')}
      onUpload={(m) => setUploadMode(m)}
      onOpenList={setListOpen}
    />
  )

  const portfolioSection = (
    <ProfilePortfolio portfolio={portfolio} wallet={wallet} own who={profile.handle ? `@${profile.handle}` : profile.name} onOpenCoin={nav.openToken} onOpenPost={nav.openPost} />
  )

  return (
    <>
      <Reveal ready={ready} className="h-full min-h-0 w-full bg-canvas" placeholder={<div className="mx-auto h-full w-full max-w-xl overflow-hidden px-4 lg:max-w-[760px]"><ProfilePlaceholder /></div>}>
      <div className="h-full min-h-0 w-full bg-canvas">
        <div ref={mobileScrollRef} className="scrollbar-thin h-full overflow-y-auto overscroll-contain lg:hidden">
          <div className="mx-auto flex w-full max-w-xl flex-col gap-5 px-4 pt-1 pb-[max(40px,env(safe-area-inset-bottom))]">
            <ProfileBannerStrip profile={profile} onEditBanner={() => setUploadMode('banner')} />
            {identityBlock}

            {/* On a phone the watchlist lives here, beside Catches, not in the bottom bar (the owner, 2026-12-08). */}
            <section className="-mx-4 border-t border-line">
              <div className="flex border-b border-line px-4 py-3">
                <Pills
                  items={[
                    { value: 'catches', label: 'Catches' },
                    { value: 'watchlist', label: 'Watchlist' },
                  ]}
                  value={mobileTab}
                  onChange={setMobileTab}
                />
              </div>
              {mobileTab === 'catches' ? (
                <ProfilePortfolio portfolio={portfolio} wallet={wallet} own titled={false} who={profile.handle ? `@${profile.handle}` : profile.name} onOpenCoin={nav.openToken} onOpenPost={nav.openPost} />
              ) : (
                <WatchlistView embedded />
              )}
            </section>
          </div>
        </div>

        <div className="mx-auto hidden h-full min-h-0 w-full max-w-[760px] flex-col lg:flex">
          <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-panel border border-line bg-canvas">
            <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
              <div className="flex flex-col gap-5 border-b border-line p-6">
                <ProfileBannerStrip profile={profile} onEditBanner={() => setUploadMode('banner')} />
                {identityBlock}
              </div>

              {portfolioSection}
            </div>
          </section>
        </div>
      </div>
      </Reveal>

      <EditProfileDialog
        open={editOpen}
        profile={profile}
        onClose={() => setEditOpen(false)}
        onOpenImagePicker={(m) => setUploadMode(m)}
        onSave={(patch) => {
          const res = updateProfile(patch)
          if (res.ok) setEditOpen(false)
          return res
        }}
      />

      <UploadImageModal
        open={!!uploadMode}
        mode={uploadMode ?? 'avatar'}
        currentSrc={uploadMode === 'banner' ? profile.banner : profile.avatar}
        onClose={() => setUploadMode(null)}
        onSave={(src) => {
          if (uploadMode === 'banner') updateProfile({ banner: src })
          else updateProfile({ avatar: src })
        }}
      />

      <InvitesDialog open={invitesOpen} onClose={() => setInvitesOpen(false)} />

      {card !== null && (
        <FollowListDialog
          open={listOpen !== null}
          profileKey={card.userId}
          kind={listOpen ?? 'followers'}
          count={listOpen === 'following' ? card.following : card.followers}
          own
          onClose={() => setListOpen(null)}
        />
      )}
    </>
  )
}

function ProfileBannerStrip({
  profile,
  onEditBanner,
}: {
  profile: UserProfile
  onEditBanner: () => void
}) {
  return (
    <Squircle
      cornerRadius={24}
      desktopCornerRadius={16}
      cornerSmoothing={0.6}
      className="group relative h-28 w-full shrink-0 overflow-hidden bg-surface sm:h-32 lg:h-36"
    >
      {isImageUrl(profile.banner) ? (
        <img src={profile.banner} alt="" className="size-full object-cover object-center" draggable={false} />
      ) : (
        <div className="size-full" style={{ background: profile.banner }} />
      )}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-canvas/45 via-transparent to-transparent" />
      <button
        type="button"
        onClick={onEditBanner}
        aria-label="Change cover banner"
        className="absolute right-2.5 bottom-2.5 hidden items-center gap-2 rounded-pill bg-canvas/80 px-4 py-2 text-12 leading-4 text-fg opacity-0 backdrop-blur-sm transition-opacity duration-150 group-hover:opacity-100 hover:bg-canvas focus-visible:opacity-100 lg:inline-flex"
      >
        <AssetIcon name="galleryEdit" size={14} />
        <span>Banner</span>
      </button>
    </Squircle>
  )
}

function IdentitySection({
  profile,
  card,
  cardFailed,
  onRetryCard,
  onShare,
  onInvites,
  onEdit,
  onSettings,
  onUpload,
  onOpenList,
}: {
  profile: UserProfile
  /** My card on the member service; null while it loads or when it could not be read. */
  card: ProfileCard | null
  cardFailed: boolean
  onRetryCard: () => void
  onShare: () => void
  onInvites: () => void
  onEdit: () => void
  onSettings: () => void
  onUpload: (mode: UploadImageMode) => void
  onOpenList: (kind: FollowListKind) => void
}) {
  const websiteHref = profile.website
    ? profile.website.startsWith('http')
      ? profile.website
      : `https://${profile.website}`
    : ''
  const action =
    'flex size-11 items-center justify-center rounded-full text-fg transition-[background-color,transform] duration-150 active:scale-[0.92] lg:size-8 lg:hover:bg-raised'
  const countButton = '-my-3 inline-flex min-h-11 items-center gap-1 transition-colors hover:text-fg disabled:pointer-events-none lg:my-0 lg:min-h-0'

  return (
    <section className="flex flex-col gap-3 py-1">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2.5 lg:gap-3">
          <button
            type="button"
            onClick={() => onUpload('avatar')}
            aria-label="Change profile image"
            className="group relative size-11 shrink-0 overflow-hidden rounded-full bg-surface ring-1 ring-inset ring-line lg:size-12"
          >
            <img src={profile.avatar} alt={profile.name} className="size-full object-cover" draggable={false} />
            <span className="absolute inset-0 flex items-center justify-center bg-canvas/60 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
              <AssetIcon name="galleryEdit" size={16} />
            </span>
          </button>

          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex min-w-0 items-center gap-2">
              <h1 className="ios-title-3 truncate font-medium text-fg lg:text-18 lg:leading-5 lg:tracking-normal">{profile.name}</h1>
              <RankTag rank={card?.rank ?? null} />
            </div>
            {profile.handle && <span className="ios-footnote truncate text-fg-3 lg:text-12 lg:leading-4 lg:tracking-normal">@{profile.handle}</span>}
          </div>
        </div>

        <div className="-mr-2 flex shrink-0 items-center lg:mr-0 lg:gap-1">
          <button type="button" aria-label="Invites" title="Invites" onClick={onInvites} className={action}>
            <UserPlus className="size-5 lg:size-4" strokeWidth={1.7} />
          </button>
          {/* No copy-link button here (the owner, 2026-12-08): the row is Invite and Edit, the two things people do on their own profile. */}
          <button type="button" aria-label="Edit profile" title="Edit profile" onClick={onEdit} className={action}>
            <HugeiconsIcon icon={Edit02Icon} size={20} strokeWidth={1.7} className="lg:size-4" />
          </button>
          <button type="button" aria-label="Settings" title="Settings" onClick={onSettings} className={`hidden md:flex ${action.replace(/^flex /, '')}`}>
            <Settings className="size-[19px] lg:size-4" strokeWidth={1.7} />
          </button>
        </div>
      </div>

      {profile.bio && <p className="ios-subhead text-pretty text-fg-2 lg:text-14 lg:leading-5 lg:tracking-normal">{profile.bio}</p>}

      <div className="ios-footnote flex flex-wrap items-center gap-x-4 gap-y-1.5 text-fg-3 lg:text-12 lg:leading-4 lg:tracking-normal">
        {/* Following before followers, as on X (the owner, 2026-12-10). */}
        <button type="button" className={countButton} disabled={card === null} onClick={() => onOpenList('following')}>
          <span className="text-fg">{countWords(card?.following ?? null)}</span> following
        </button>
        <button type="button" className={countButton} disabled={card === null} onClick={() => onOpenList('followers')}>
          <span className="text-fg">{countWords(card?.followers ?? null)}</span> followers
        </button>
        {profile.website && (
          <a
            href={websiteHref}
            target="_blank"
            rel="noreferrer"
            className="-my-3 inline-flex min-h-11 max-w-full min-w-0 items-center gap-1.5 text-accent transition-opacity hover:opacity-85 lg:my-0 lg:min-h-0"
          >
            <AssetIcon name="link" size={14} className="shrink-0 opacity-80" />
            <span className="min-w-0 truncate">{profile.website}</span>
          </a>
        )}
      </div>

      {cardFailed && (
        <p className="text-12 leading-4 text-fg-3">
          Your followers couldn&rsquo;t be read just now.{' '}
          <button type="button" onClick={onRetryCard} className="text-fg underline underline-offset-2 hover:text-accent">
            Retry
          </button>
        </p>
      )}

      {card !== null && <RankCard card={card} />}
    </section>
  )
}

function EditProfileDialog({
  open,
  profile,
  onClose,
  onOpenImagePicker,
  onSave,
}: {
  open: boolean
  profile: UserProfile
  onClose: () => void
  onOpenImagePicker: (mode: UploadImageMode) => void
  onSave: (patch: Partial<UserProfile>) => ProfileUpdateResult
}) {
  const [name, setName] = useState(profile.name)
  const [handle, setHandle] = useState(profile.handle)
  const [checkedHandle, setCheckedHandle] = useState(profile.handle)
  const [bio, setBio] = useState(profile.bio)
  const [website, setWebsite] = useState(profile.website)
  const [now, setNow] = useState(() => Date.now())
  const [confirmMode, setConfirmMode] = useState<'save' | 'discard' | null>(null)

  useEffect(() => {
    if (!open) return
    setName(profile.name)
    setHandle(profile.handle)
    setCheckedHandle(profile.handle)
    setBio(profile.bio)
    setWebsite(profile.website)
    setNow(Date.now())
    setConfirmMode(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const cooldown = useMemo(() => getUsernameCooldown(profile.handleChangedAt, now), [profile.handleChangedAt, now])

  useEffect(() => {
    if (!open || !cooldown.locked) return
    const id = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(id)
  }, [open, cooldown.locked])

  useEffect(() => {
    if (!open) return
    if (handle === checkedHandle) return
    if (handle === profile.handle || handle.length === 0) {
      setCheckedHandle(handle)
      return
    }
    const id = window.setTimeout(() => setCheckedHandle(handle), 220)
    return () => window.clearTimeout(id)
  }, [open, handle, checkedHandle, profile.handle])

  const checking = !cooldown.locked && handle !== checkedHandle
  const validation = useMemo(() => validateUsername(checkedHandle, profile.handle), [checkedHandle, profile.handle])
  const isDistinctHandle =
    !cooldown.locked &&
    validation.status === 'available' &&
    validation.normalized.toLowerCase() !== profile.handle.toLowerCase()

  const nextUnlockDate = useMemo(() => {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
    }).format(new Date(now + USERNAME_COOLDOWN_MS))
  }, [now])

  const cleanName = name.trim()
  const cleanHandle = cooldown.locked ? profile.handle : sanitizeHandleInput(handle.trim())
  const cleanBio = bio.trim()
  const cleanWebsite = website.trim().replace(/^https?:\/\//, '')

  const isDirty =
    (cleanName !== '' && cleanName !== profile.name) ||
    (!cooldown.locked && cleanHandle !== '' && cleanHandle !== profile.handle) ||
    cleanBio !== profile.bio ||
    cleanWebsite !== profile.website

  const handleBlocked =
    !cooldown.locked &&
    (checking ||
      validation.status === 'invalid' ||
      validation.status === 'taken' ||
      validation.status === 'reserved')

  useEffect(() => {
    setConfirmMode(null)
  }, [name, handle, bio, website])

  const pickSuggestion = (suggestion: string) => {
    setHandle(suggestion)
    setCheckedHandle(suggestion)
  }

  const requestClose = () => {
    if (isDirty && confirmMode !== 'discard') {
      setConfirmMode('discard')
      return
    }
    setConfirmMode(null)
    onClose()
  }

  const commitSave = () => {
    if (handleBlocked || !isDirty) return
    const res = onSave({
      name: cleanName || profile.name,
      handle: cleanHandle || profile.handle,
      bio: cleanBio,
      website: cleanWebsite,
    })
    if (res.ok) setConfirmMode(null)
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (handleBlocked || !isDirty) return
    if (confirmMode !== 'save') {
      setConfirmMode('save')
      return
    }
    commitSave()
  }

  return (
    <Dialog open={open} onClose={requestClose} width={500} title="Edit Profile" hideClose>
      <form onSubmit={handleSubmit} className="px-6 pb-6">
        <div className="relative">
          <Squircle
            cornerRadius={24}
            desktopCornerRadius={16}
            cornerSmoothing={0.6}
            className="group relative h-28 w-full overflow-hidden bg-raised"
          >
            {isImageUrl(profile.banner) ? (
              <img src={profile.banner} alt="" className="size-full object-cover" />
            ) : (
              <div className="size-full" style={{ background: profile.banner }} />
            )}
            <button
              type="button"
              onClick={() => onOpenImagePicker('banner')}
              className="absolute inset-0 flex items-center justify-center gap-2 bg-canvas/45 text-12 font-normal text-fg transition-colors hover:bg-canvas/60 lg:font-medium"
            >
              <AssetIcon name="galleryEdit" size={18} />
              <span>Change banner</span>
            </button>
          </Squircle>

          <div className="mt-2 flex items-center gap-3">
            <button
              type="button"
              onClick={() => onOpenImagePicker('avatar')}
              aria-label="Change profile image"
              className="group relative z-10 -mt-10 ml-3 size-16 shrink-0 overflow-hidden rounded-full bg-raised ring-4 ring-surface"
            >
              <img src={profile.avatar} alt="" className="size-full object-cover" />
              <span className="absolute inset-0 flex items-center justify-center bg-canvas/50 opacity-90 transition-opacity group-hover:opacity-100">
                <AssetIcon name="galleryEdit" size={18} />
              </span>
            </button>
            <span className="text-12 text-fg-3">Click banner or avatar to upload a new image</span>
          </div>
        </div>

        <div className="mt-5 flex flex-col gap-4">
          <label className="flex flex-col gap-1.5">
            <span className="text-12 text-fg-3">Display name</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={40}
              className="min-h-11 rounded-card bg-raised px-3.5 text-[16px] text-fg outline-none transition-colors duration-150 placeholder:text-fg-4 focus:bg-raised-hover lg:h-10 lg:min-h-0 lg:text-14"
            />
          </label>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="edit-profile-username" className="text-12 text-fg-3">
                Username
              </label>
              {cooldown.locked ? (
                <span className="text-12 text-fg-3">{cooldown.remainingLabel} left</span>
              ) : checking ? (
                <span className="text-12 text-fg-3">Checking…</span>
              ) : validation.status === 'available' ? (
                <span className="text-12 text-up">Available</span>
              ) : validation.status === 'taken' ? (
                <span className="text-12 text-down">Taken</span>
              ) : validation.status === 'reserved' ? (
                <span className="text-12 text-down">Reserved</span>
              ) : (
                <span className="text-12 text-fg-3">Once every {USERNAME_COOLDOWN_DAYS} days</span>
              )}
            </div>

            <div
              className={`flex min-h-11 items-center gap-1 rounded-card px-3.5 text-14 transition-colors duration-150 lg:h-10 lg:min-h-0 ${
                cooldown.locked ? 'cursor-not-allowed border border-line bg-canvas' : 'bg-raised focus-within:bg-raised-hover'
              }`}
            >
              <span className="text-14 text-fg-3 select-none">@</span>
              <input
                id="edit-profile-username"
                value={handle}
                disabled={cooldown.locked}
                spellCheck={false}
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                onChange={(e) => setHandle(sanitizeHandleInput(e.target.value))}
                maxLength={USERNAME_MAX_LENGTH}
                className={`min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-fg-4 lg:text-14 ${
                  cooldown.locked ? 'cursor-not-allowed text-fg-3' : 'text-fg'
                }`}
              />
              {cooldown.locked ? (
                <HugeiconsIcon icon={SquareLock01Icon} size={14} strokeWidth={1.5} className="shrink-0 text-fg-3" />
              ) : checking ? (
                <Spinner size={14} className="text-fg" />
              ) : validation.status === 'available' ? (
                <Check className="size-3.5 shrink-0 text-up" strokeWidth={2.1} />
              ) : validation.status === 'invalid' || validation.status === 'taken' || validation.status === 'reserved' ? (
                <AlertCircle className="size-3.5 shrink-0 text-down" strokeWidth={1.8} />
              ) : null}
            </div>

            <SmoothCollapse open={cooldown.locked}>
              <div className="pt-1.5">
                <div className="h-0.5 w-full overflow-hidden rounded-full bg-raised">
                  <div
                    className="h-full rounded-full bg-accent/80 transition-[width] duration-300"
                    style={{ width: `${Math.max(4, cooldown.progressPct)}%` }}
                  />
                </div>
                <p className="mt-2 text-12 leading-4 text-fg-3">
                  Unlocks <span className="text-fg-2">{cooldown.unlocksDateLabel}</span>. Other profile fields stay editable.
                </p>
              </div>
            </SmoothCollapse>

            <SmoothCollapse open={!cooldown.locked && !checking && (validation.status === 'taken' || validation.status === 'reserved')}>
              {(validation.status === 'taken' || validation.status === 'reserved') && (
                <div className="flex flex-col gap-2 pt-0.5">
                  <p className="text-12 leading-4 text-down">{validation.message}</p>
                  {validation.suggestions.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-12 text-fg-3">Try</span>
                      {validation.suggestions.map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => pickSuggestion(s)}
                          className="rounded-pill bg-raised px-2.5 py-1 text-12 leading-4 text-fg-2 transition-[background-color,color,transform] duration-150 hover:bg-raised-hover hover:text-fg active:scale-[0.97]"
                        >
                          @{s}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </SmoothCollapse>

            <SmoothCollapse open={!cooldown.locked && !checking && validation.status === 'invalid'}>
              {validation.status === 'invalid' && (
                <p className="pt-0.5 text-12 leading-4 text-down">{validation.message}</p>
              )}
            </SmoothCollapse>

            <SmoothCollapse open={isDistinctHandle}>
              <p className="pt-0.5 text-12 leading-4 text-fg-3">
                Locks username until <span className="text-fg-2">{nextUnlockDate}</span> ({USERNAME_COOLDOWN_DAYS}-day cooldown).
              </p>
            </SmoothCollapse>
          </div>

          <label className="flex flex-col gap-1.5">
            <span className="text-12 text-fg-3">Bio</span>
            <textarea
              rows={2}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              maxLength={140}
              className="resize-none rounded-card bg-raised px-3.5 py-2.5 text-[16px] leading-5 text-fg outline-none transition-colors duration-150 placeholder:text-fg-4 focus:bg-raised-hover lg:text-14"
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-12 text-fg-3">Personal link</span>
            <input
              value={website}
              spellCheck={false}
              onChange={(e) => setWebsite(e.target.value)}
              placeholder="yourdomain.com"
              className="min-h-11 rounded-card bg-raised px-3.5 text-[16px] text-fg outline-none transition-colors duration-150 placeholder:text-fg-4 focus:bg-raised-hover lg:h-10 lg:min-h-0 lg:text-14"
            />
          </label>
        </div>

        <div className="mt-6">
          <SmoothCollapse open={confirmMode !== null}>
            <div className="border-t border-line pt-4 pb-3.5 text-12 leading-4">
              {confirmMode === 'discard' ? (
                <p className="text-down">
                  Discard unsaved changes? <span className="text-down/70">Your edits won’t be saved.</span>
                </p>
              ) : confirmMode === 'save' ? (
                isDistinctHandle ? (
                  <p className="text-up">
                    Change username to <span className="font-normal lg:font-medium">@{cleanHandle}</span>?{' '}
                    <span className="text-up/70">Locked until {nextUnlockDate}.</span>
                  </p>
                ) : (
                  <p className="text-up">Save these changes to your profile?</p>
                )
              ) : null}
            </div>
          </SmoothCollapse>

          <div className="flex items-center justify-end gap-2.5">
            {confirmMode === 'discard' ? (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  className="min-h-11 px-4 py-0 lg:h-10 lg:min-h-0"
                  onClick={() => setConfirmMode(null)}
                >
                  Keep editing
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  size="md"
                  className="min-h-11 px-5 py-0 font-normal lg:h-10 lg:min-h-0"
                  onClick={() => {
                    setConfirmMode(null)
                    onClose()
                  }}
                >
                  Discard
                </Button>
              </>
            ) : confirmMode === 'save' ? (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  className="min-h-11 px-4 py-0 lg:h-10 lg:min-h-0"
                  onClick={() => setConfirmMode(null)}
                >
                  Back
                </Button>
                <Button
                  type="submit"
                  variant="success"
                  size="md"
                  disabled={handleBlocked || !isDirty}
                  className="min-h-11 px-5 py-0 font-normal lg:h-10 lg:min-h-0"
                >
                  Confirm & save
                </Button>
              </>
            ) : (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  className="min-h-11 px-4 py-0 lg:h-10 lg:min-h-0"
                  onClick={requestClose}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="inverse"
                  size="md"
                  disabled={handleBlocked || !isDirty}
                  className="min-h-11 px-5 py-0 font-normal lg:h-10 lg:min-h-0"
                >
                  Save changes
                </Button>
              </>
            )}
          </div>
        </div>
      </form>
    </Dialog>
  )
}
