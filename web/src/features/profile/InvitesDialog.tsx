/*
 * MY INVITE CODES: each code with copy and share, and who joined with them. Opened from my own
 * profile; read when it opens (GET /invites/mine, which also makes my codes the first time it is
 * asked). The phone's InvitesSheet.tsx is the same screen.
 *
 * Its own file because invites are the door, not the profile: nothing here is about follows or
 * catches, and it is read only when a member opens it.
 *
 * ★ THE SHARE LINK IS THIS SITE'S OWN ADDRESS PLUS /i/CODE, which opens the door with the code
 * filled in. It is built from `location.origin` so a test deploy shares a link to itself.
 *
 * ★ A USED CODE IS SHOWN, STRUCK THROUGH, NOT HIDDEN: a member can see which invitations worked.
 *
 * What breaks if changed carelessly: a failed read must say it failed. Drawing it as an empty
 * list tells a member they have no codes; the service's own refusal ("Invites open once you are
 * in") is shown in its words for the same reason.
 */
import { Copy, Share } from 'lucide-react'
import { toast } from 'sonner'
import { Squircle } from '@/components/ui/Squircle'
import { fetchMyInvites } from '@/session/people'
import { SocialError } from '@/session/social'
import { ListSurface, PersonRow, Popup, PopupNote, ReadFailed, useLoad } from './PeopleParts'
import { agoWords } from './profileMetrics'

export const inviteLink = (code: string): string => `${window.location.origin}/i/${encodeURIComponent(code)}`

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.info(`${what} copied`, { id: 'invite-copy', description: text, duration: 2000 })
  } catch {
    /* The browser refused the clipboard: the text is put on screen to copy by hand. */
    toast.info("Couldn't copy", { id: 'invite-copy', description: text, duration: 6000 })
  }
}

async function share(code: string) {
  const url = inviteLink(code)
  if (typeof navigator.share === 'function') {
    /* Closed without sharing is not a failure: nothing to say. */
    await navigator.share({ title: 'Join me on Insidor', text: `Catch the meme before the coin. My invite code: ${code}`, url }).catch(() => {})
    return
  }
  await copy(url, 'Invite link')
}

export function InvitesDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [loaded, reload] = useLoad(open ? 'invites:mine' : null, fetchMyInvites)
  const mine = loaded.state === 'ready' ? loaded.value : null
  const refused = loaded.state === 'failed' && loaded.error instanceof SocialError && loaded.error.status === 403 ? loaded.error.message : null
  const now = Date.now()
  return (
    <Popup open={open} onClose={onClose} title="Invites">
      <PopupNote>Insidor is invite only. Each code lets one person in. Share the link and it opens with your code filled in.</PopupNote>
      {loaded.state === 'loading' && <PopupNote>Loading your codes</PopupNote>}
      {loaded.state === 'failed' && <PopupNote>{refused !== null ? refused : <ReadFailed what="Your codes" onRetry={reload} bare />}</PopupNote>}
      {mine !== null && (
        <>
          <section className="flex flex-col gap-2.5">
            <h3 className="text-12 leading-4 text-fg-3">Your codes</h3>
            {mine.codes.length === 0 && <PopupNote>You have no codes to give right now.</PopupNote>}
            {mine.codes.map((c) => (
              <Squircle key={c.code} cornerRadius={24} desktopCornerRadius={12} cornerSmoothing={0.6} className="overflow-hidden">
                {c.used ? (
                  <div className="flex w-full items-center justify-between gap-3 bg-raised/60 px-5 py-4">
                    <span className="truncate font-mono text-14 leading-4 tracking-wider text-fg-4 line-through">{c.code}</span>
                    <span className="shrink-0 text-12 leading-4 text-fg-4">Used</span>
                  </div>
                ) : (
                  <div className="flex w-full items-center gap-1 bg-raised pr-2 pl-5">
                    <button
                      type="button"
                      aria-label={`Copy invite link for ${c.code}`}
                      className="flex min-w-0 flex-1 items-center justify-between gap-3 py-4 text-left"
                      onClick={() => void copy(inviteLink(c.code), 'Invite link')}
                    >
                      <span className="truncate font-mono text-14 leading-4 tracking-wider text-fg">{c.code}</span>
                      <span className="inline-flex shrink-0 items-center gap-1.5 text-12 text-fg-2">
                        <Copy className="size-[15px]" strokeWidth={1.5} />
                        Copy link
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Share code ${c.code}`}
                      title="Share"
                      className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-fg-2 transition-colors hover:bg-raised-hover hover:text-fg lg:size-9"
                      onClick={() => void share(c.code)}
                    >
                      <Share className="size-4" strokeWidth={1.5} />
                    </button>
                  </div>
                )}
              </Squircle>
            ))}
          </section>

          <section className="flex flex-col gap-2.5">
            <h3 className="text-12 leading-4 text-fg-3">Joined with your codes</h3>
            {mine.joined.length === 0 ? (
              <PopupNote>Nobody yet. When someone joins with one of your codes, they show here.</PopupNote>
            ) : (
              <ListSurface>
                {mine.joined.map((j) => (
                  <PersonRow key={j.userId} person={j} onOpen={onClose} right={j.at === null ? undefined : agoWords(j.at, now)} />
                ))}
              </ListSurface>
            )}
          </section>
        </>
      )}
    </Popup>
  )
}
