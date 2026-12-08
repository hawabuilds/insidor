import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, Check, X } from 'lucide-react'
import { AssetIcon } from '@/components/ui/Icon'
import { SmoothCollapse } from '@/components/ui/Primitives'
import { Spinner } from '@/components/ui/Spinner'
import { Squircle } from '@/components/ui/Squircle'
import { checkUsername } from '@/session/social'
import {
  AuthButton,
  AuthCard,
  AuthHeader,
  AuthInput,
  AuthTextarea,
} from './AuthPrimitives'

/*
 * The username rules as the member service holds them (services/social username.ts): 3 to 15
 * letters, numbers or _, lower case. Checked here as the person types so the box can answer at
 * once; the service's answer is the one that counts.
 */
const USERNAME_MIN_LENGTH = 3
const USERNAME_MAX_LENGTH = 15
const typedHandle = (raw: string) => raw.trim().replace(/^@+/, '').toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, USERNAME_MAX_LENGTH)

type HandleCheck =
  | { status: 'available'; normalized: string }
  | { status: 'invalid'; normalized: string; message: string }
  | { status: 'taken' | 'reserved'; normalized: string; message: string; suggestions: string[] }

const ALLOWED_MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
const MAX_BYTES = 5 * 1024 * 1024

/** What the person chose. `avatar` and `banner` are data URLs of a picture they picked, or '' when they picked none. */
export type OnboardingProfilePayload = {
  name: string
  handle: string
  bio: string
  avatar: string
  banner: string
}

export function AuthProfileSetup({
  initialName = '',
  initialHandle = '',
  defaultAvatar,
  defaultBanner,
  onSubmit,
}: {
  initialName?: string
  /** What the username box starts with: the name the service suggests for this sign-in. */
  initialHandle?: string
  defaultAvatar: string
  defaultBanner: string
  onSubmit: (payload: OnboardingProfilePayload) => Promise<void> | void
}) {
  const [name, setName] = useState(initialName)
  const [handle, setHandle] = useState(() => typedHandle(initialHandle))
  const [answer, setAnswer] = useState<{ for: string; check: HandleCheck } | null>(null)
  const [bio, setBio] = useState('')
  const [avatar, setAvatar] = useState<string | null>(null)
  const [banner, setBanner] = useState<string | null>(null)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [draggingTarget, setDraggingTarget] = useState<'avatar' | 'banner' | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const bannerInputRef = useRef<HTMLInputElement>(null)
  const avatarInputRef = useRef<HTMLInputElement>(null)

  /* The service is asked a moment after the last key. An answer is kept only for the name it
     was asked about, and a check that could not be made says nothing: it never calls a free
     name taken. Taking the name on submit is what settles it. */
  const tooShort = handle.length > 0 && handle.length < USERNAME_MIN_LENGTH
  useEffect(() => {
    if (handle.length < USERNAME_MIN_LENGTH) return
    let live = true
    const id = window.setTimeout(() => {
      checkUsername(handle).then(
        (c) => {
          if (!live) return
          const check: HandleCheck =
            c.state === 'free' || c.state === 'yours'
              ? { status: 'available', normalized: handle }
              : c.state === 'taken'
                ? { status: 'taken', normalized: handle, message: `@${handle} is taken.`, suggestions: c.suggestions }
                : { status: 'invalid', normalized: handle, message: c.problem ?? "That username can't be used." }
          setAnswer({ for: handle, check })
        },
        () => live && setAnswer({ for: handle, check: { status: 'available', normalized: handle } }),
      )
    }, 350)
    return () => {
      live = false
      window.clearTimeout(id)
    }
  }, [handle])

  const checking = handle.length >= USERNAME_MIN_LENGTH && answer?.for !== handle
  const validation: HandleCheck | null = useMemo(
    () =>
      tooShort
        ? { status: 'invalid', normalized: handle, message: `At least ${USERNAME_MIN_LENGTH} characters.` }
        : answer?.for === handle
          ? answer.check
          : null,
    [tooShort, handle, answer],
  )

  const cleanName = name.trim()
  const isHandleReady =
    !checking && validation !== null && validation.status === 'available'
  const canSubmit = cleanName.length > 0 && isHandleReady && !submitting

  const processImageFile = (target: 'avatar' | 'banner', file: File | undefined) => {
    if (!file) return
    setUploadError(null)
    if (!ALLOWED_MIME.has(file.type)) {
      setUploadError('Choose a PNG, JPG, WEBP, or GIF image.')
      return
    }
    if (file.size > MAX_BYTES) {
      setUploadError('Image must be 5 MB or smaller.')
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        if (target === 'banner') setBanner(reader.result)
        else setAvatar(reader.result)
      }
    }
    reader.readAsDataURL(file)
  }

  const pickSuggestion = (suggestion: string) => setHandle(typedHandle(suggestion))

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canSubmit || !validation) return
    setSubmitError(null)
    setSubmitting(true)
    try {
      await onSubmit({
        name: cleanName,
        handle: validation.normalized,
        bio: bio.trim(),
        avatar: avatar ?? '',
        banner: banner ?? '',
      })
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Could not create profile. Try again.')
      setSubmitting(false)
    }
  }

  const previewBanner = banner ?? defaultBanner
  const previewAvatar = avatar ?? defaultAvatar

  return (
    <AuthCard wide>
      <AuthHeader
        title="Create your profile"
        subtitle="Set up how you appear on Insidor"
      />

      <form
        onSubmit={handleFormSubmit}
        className="flex w-full max-w-[280px] flex-col items-center gap-6 lg:max-w-[400px] lg:gap-8"
      >
        <div className="flex w-full flex-col items-center">
          <input
            ref={bannerInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="hidden"
            onChange={(e) => {
              processImageFile('banner', e.target.files?.[0])
              e.target.value = ''
            }}
          />
          <input
            ref={avatarInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="hidden"
            onChange={(e) => {
              processImageFile('avatar', e.target.files?.[0])
              e.target.value = ''
            }}
          />

          <Squircle
            cornerRadius={22}
            desktopCornerRadius={28}
            cornerSmoothing={1}
            wrapperClassName="w-full"
            className="w-full overflow-hidden"
          >
            <div
              role="button"
              tabIndex={0}
              aria-label="Upload profile banner"
              onClick={() => bannerInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  bannerInputRef.current?.click()
                }
              }}
              onDragOver={(e) => {
                e.preventDefault()
                if (draggingTarget !== 'banner') setDraggingTarget('banner')
              }}
              onDragLeave={(e) => {
                e.preventDefault()
                if (!e.currentTarget.contains(e.relatedTarget as Node)) setDraggingTarget(null)
              }}
              onDrop={(e) => {
                e.preventDefault()
                setDraggingTarget(null)
                processImageFile('banner', e.dataTransfer.files?.[0])
              }}
              className={`group relative h-24 w-full cursor-pointer overflow-hidden bg-[rgba(27,27,27,0.5)] transition-colors duration-150 lg:h-28 ${
                draggingTarget === 'banner' ? 'bg-[rgba(153,69,255,0.2)]' : ''
              }`}
            >
              {banner ? (
                <img src={previewBanner} alt="" className="size-full object-cover" draggable={false} />
              ) : (
                <div
                  aria-hidden
                  className="size-full"
                  style={{
                    backgroundImage:
                      'radial-gradient(90% 120% at 50% 110%, rgba(153,69,255,0.22) 0%, rgba(27,27,27,0.35) 55%, rgba(17,17,17,0.2) 100%)',
                  }}
                />
              )}

              <div className="absolute inset-0 flex items-center justify-center bg-black/25 transition-colors duration-150 group-hover:bg-black/45">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-black/55 px-3.5 py-1.5 text-[11px] leading-4 font-normal text-[#f1f1f1]/85 backdrop-blur-md transition-colors group-hover:bg-black/75 group-hover:text-[#f1f1f1] lg:text-[12px]">
                  <AssetIcon name="galleryEdit" size={14} />
                  <span>{banner ? 'Change banner' : 'Upload banner'}</span>
                </span>
              </div>

              {banner && (
                <button
                  type="button"
                  aria-label="Remove banner"
                  onClick={(e) => {
                    e.stopPropagation()
                    setBanner(null)
                  }}
                  className="absolute top-2.5 right-2.5 flex size-6 items-center justify-center rounded-full bg-black/65 text-[#f1f1f1]/80 backdrop-blur-md transition-colors hover:bg-black hover:text-[#f1f1f1]"
                >
                  <X className="size-3.5" strokeWidth={1.7} />
                </button>
              )}
            </div>
          </Squircle>

          <div className="relative -mt-8 flex flex-col items-center lg:-mt-9">
            <button
              type="button"
              aria-label="Upload profile photo"
              onClick={() => avatarInputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault()
                if (draggingTarget !== 'avatar') setDraggingTarget('avatar')
              }}
              onDragLeave={(e) => {
                e.preventDefault()
                if (!e.currentTarget.contains(e.relatedTarget as Node)) setDraggingTarget(null)
              }}
              onDrop={(e) => {
                e.preventDefault()
                setDraggingTarget(null)
                processImageFile('avatar', e.dataTransfer.files?.[0])
              }}
              className={`group relative size-16 overflow-hidden rounded-full bg-[#1b1b1b] ring-[3px] ring-[#0c0c0c] transition-transform duration-150 active:scale-[0.96] lg:size-[72px] ${
                draggingTarget === 'avatar' ? 'outline-2 outline-[#9945ff]' : ''
              }`}
            >
              <img
                src={previewAvatar}
                alt="Profile avatar preview"
                className={`size-full object-cover transition-opacity duration-150 ${
                  avatar ? 'opacity-100' : 'opacity-70 group-hover:opacity-90'
                }`}
                draggable={false}
              />
              <span className="absolute inset-0 flex items-center justify-center bg-black/45 opacity-85 transition-opacity duration-150 group-hover:opacity-100">
                <AssetIcon name="galleryEdit" size={18} />
              </span>
            </button>
            <span className="mt-2 text-[11px] leading-4 text-[#f1f1f1]/45 lg:text-[12px]">
              {avatar ? 'Photo ready · tap to change' : 'Tap to upload photo'}
            </span>
          </div>

          {uploadError && (
            <p className="mt-2 text-center text-[11px] leading-4 text-[#ff2d41] lg:text-[12px]">
              {uploadError}
            </p>
          )}
        </div>

        <div className="flex w-full flex-col gap-3.5 lg:gap-4">
          <AuthInput
            align="left"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={40}
            autoComplete="name"
            placeholder="Display Name"
            aria-label="Display Name"
          />

          <div className="flex w-full flex-col gap-1.5">
            <AuthInput
              align="left"
              prefix="@"
              value={handle}
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              maxLength={USERNAME_MAX_LENGTH}
              onChange={(e) => setHandle(typedHandle(e.target.value))}
              placeholder="username"
              aria-label="Username"
              suffix={
                checking ? (
                  <Spinner size={14} className="text-[#f1f1f1]/70" />
                ) : validation?.status === 'available' ? (
                  <Check className="size-4 text-[#2dff54]" strokeWidth={2} />
                ) : validation &&
                  (validation.status === 'invalid' ||
                    validation.status === 'taken' ||
                    validation.status === 'reserved') ? (
                  <AlertCircle className="size-4 text-[#ff2d41]" strokeWidth={1.8} />
                ) : null
              }
            />

            <SmoothCollapse open={Boolean(!checking && validation?.status === 'available')}>
              <p className="px-5 pt-0.5 text-[11px] leading-4 text-[#2dff54] lg:px-6 lg:text-[12px]">
                @{validation?.normalized} is available
              </p>
            </SmoothCollapse>

            <SmoothCollapse
              open={Boolean(
                !checking &&
                  validation &&
                  (validation.status === 'taken' || validation.status === 'reserved'),
              )}
            >
              {validation &&
                (validation.status === 'taken' || validation.status === 'reserved') && (
                  <div className="flex flex-col gap-2 px-4 pt-0.5 lg:px-5">
                    <p className="text-[11px] leading-4 text-[#ff2d41] lg:text-[12px]">
                      {validation.message}
                    </p>
                    {validation.suggestions.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] text-[#f1f1f1]/45 lg:text-[12px]">Try</span>
                        {validation.suggestions.map((s) => (
                          <button
                            key={s}
                            type="button"
                            onClick={() => pickSuggestion(s)}
                            className="rounded-full bg-[rgba(27,27,27,0.65)] px-2.5 py-1 text-[11px] leading-3 text-[#f1f1f1]/80 transition-colors hover:bg-[#1b1b1b] hover:text-[#f1f1f1] lg:text-[12px] lg:leading-4"
                          >
                            @{s}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
            </SmoothCollapse>

            <SmoothCollapse open={Boolean(!checking && validation?.status === 'invalid')}>
              {validation?.status === 'invalid' && (
                <p className="px-5 pt-0.5 text-[11px] leading-4 text-[#ff2d41] lg:px-6 lg:text-[12px]">
                  {validation.message}
                </p>
              )}
            </SmoothCollapse>
          </div>

          <div className="relative w-full">
            <AuthTextarea
              rows={2}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              maxLength={140}
              placeholder="Bio (optional)"
              aria-label="Bio"
            />
            <span className="pointer-events-none absolute right-4 bottom-2.5 text-[10px] leading-3 text-[#f1f1f1]/25 lg:right-5 lg:bottom-3 lg:text-[11px]">
              {bio.length}/140
            </span>
          </div>
        </div>

        <div className="flex w-full flex-col items-center gap-2 pt-1">
          {submitError && (
            <p className="text-center text-[11px] leading-4 text-[#ff2d41] lg:text-[13px]">
              {submitError}
            </p>
          )}
          <AuthButton
            type="submit"
            variant="primary"
            disabled={!canSubmit}
            loading={submitting}
          >
            Enter Insidor
          </AuthButton>
        </div>
      </form>
    </AuthCard>
  )
}
