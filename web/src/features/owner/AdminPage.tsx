/*
 * THE OWNER'S ADMIN PAGE: everything of the owner's that is not on a card. Reached from Settings,
 * and only drawn there when `useIsOwner` said yes; the service refuses these routes to anyone else.
 *
 *   Feed     add a missed post (its link and its coin, checked then saved: the phone's
 *            AddMissedPost.tsx), Hidden by me (every post called Not a meme, with Is a meme to
 *            bring it back: HiddenByMe.tsx), and Second chances (SecondChance.tsx).
 *   Invites  the numbers, let the next people in from the waitlist, give everyone more codes, make a
 *            partner code, partner codes and top inviters (the phone's invites/OwnerTools.tsx).
 *
 * ★ A LIST THAT COULD NOT BE READ SAYS SO. "Couldn't be read" is never drawn as an empty list, and a
 *   missing number is a dash, never 0.
 * ★ EACH INVITE CONTROL ANSWERS WITH THE NUMBERS AFTER IT, so what is on screen is what the database
 *   now holds. A number typed is sent as a whole number or not at all.
 *
 * What breaks if changed carelessly: "Is a meme" here and on the hide bar are one call
 * (OwnerPost.tsx `showPost`); a second way of bringing a post back would leave the owner's held
 * hides (ownerStore.ts) out of step with the server.
 */
import { useEffect, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Pills } from '@/components/ui/Pills'
import { Squircle } from '@/components/ui/Squircle'
import { Face, openProfile, useLoad } from '@/features/profile/PeopleParts'
import { cleanCode } from '@/session/social'
import { fetchHidden, fetchInviteStats, fetchSecondChance, giveEveryone, letInNext, makePartnerCode, ownerSaid, type HiddenPost, type InviteStats } from '@/session/owner'
import { PasteCoin, showPost } from './OwnerPost'
import { ownerStore } from './ownerStore'

const field = 'h-10 min-w-0 flex-1 rounded-pill bg-raised px-4 text-14 text-fg outline-none placeholder:text-fg-4'
const n = (v: number | null): string => (v === null ? '—' : v.toLocaleString('en-GB'))
const whole = (v: string): number | null => (/^\d{1,5}$/.test(v.trim()) && Number(v) >= 1 ? Number(v) : null)

function ago(atMs: number, verb: string): string {
  const m = Math.max(0, Math.floor((Date.now() - atMs) / 60_000))
  if (m < 1) return `${verb} just now`
  if (m < 60) return `${verb} ${m}m ago`
  const h = Math.round(m / 60)
  return h < 48 ? `${verb} ${h}h ago` : `${verb} ${Math.round(h / 24)}d ago`
}

function Group({ title, footer, children }: { title: string; footer?: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col">
      <h2 className="px-4 pb-2 text-12 leading-4 text-fg-3">{title}</h2>
      <Squircle cornerRadius={32} cornerSmoothing={1} className="overflow-hidden bg-surface">
        {children}
      </Squircle>
      {footer && <p className="px-4 pt-2 text-12 leading-4 text-fg-4">{footer}</p>}
    </section>
  )
}

const Note = ({ children }: { children: React.ReactNode }) => <p className="px-4 py-5 text-center text-12 leading-4 text-fg-3">{children}</p>

export function AdminPage() {
  const [tab, setTab] = useState<'feed' | 'invites'>('feed')
  return (
    <div className="flex flex-col gap-7">
      <div className="flex items-center justify-between gap-3">
        <p className="ios-footnote text-fg-3">Only you can see this.</p>
        <Pills
          items={[
            { value: 'feed', label: 'Feed' },
            { value: 'invites', label: 'Invites' },
          ]}
          value={tab}
          onChange={setTab}
        />
      </div>
      {tab === 'feed' ? <FeedTools /> : <InviteTools />}
    </div>
  )
}

/* ── Feed ─────────────────────────────────────────────────────────── */

function FeedTools() {
  return (
    <>
      <AddMissedPost />
      <HiddenByMe />
      <SecondChances />
    </>
  )
}

function AddMissedPost() {
  const [link, setLink] = useState('')
  const current = useRef('')
  current.current = link
  const [saved, setSaved] = useState(false)
  return (
    <Group title="Add a missed post" footer="Paste the link to the X or TikTok post we should have shown, then its coin's contract address. The coin is checked before it is saved.">
      <div className="flex flex-col gap-3 p-4">
        {saved ? (
          <>
            <p className="text-14 leading-5 text-fg-2">Saved. The post is added to the missed posts with this coin as its own, and read within a minute if we didn't have it.</p>
            <Button
              variant="secondary"
              size="sm"
              className="self-start"
              onClick={() => {
                setSaved(false)
                setLink('')
              }}
            >
              Add another
            </Button>
          </>
        ) : (
          <>
            <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://x.com/someone/status/…" aria-label="Post link" autoComplete="off" autoCapitalize="off" spellCheck={false} className={`${field} flex-none`} />
            {/* The link is read when Check is tapped, so one pasted after the coin still counts. */}
            <PasteCoin post={() => (current.current.trim() === '' ? "Paste the post's link first." : { postUrl: current.current.trim() })} onSaved={() => setSaved(true)} />
          </>
        )}
      </div>
    </Group>
  )
}

function HiddenByMe() {
  const [loaded, reload] = useLoad('owner:hidden', fetchHidden)
  const [back, setBack] = useState<ReadonlySet<string>>(new Set())
  /* The server's list is the owner's record: fold it into the set every list filters by. */
  useEffect(() => {
    if (loaded.state === 'ready') ownerStore.seed(loaded.value)
  }, [loaded])
  const posts = loaded.state === 'ready' ? loaded.value.filter((p) => !back.has(p.itemId)) : null
  return (
    <Group title={posts !== null ? `Hidden by me · ${posts.length}` : 'Hidden by me'} footer="Posts you called Not a meme. Is a meme brings one back on the next refresh.">
      {loaded.state === 'loading' && <Note>Loading</Note>}
      {loaded.state === 'failed' && (
        <div className="flex flex-col items-center gap-2 py-4">
          <Note>The list could not be read just now. This is not an empty list.</Note>
          <Button variant="secondary" size="sm" onClick={reload}>
            Try again
          </Button>
        </div>
      )}
      {posts !== null && posts.length === 0 && <Note>You haven't hidden any posts.</Note>}
      {posts?.map((p) => <HiddenRow key={p.itemId} post={p} onBack={() => setBack((s) => new Set([...s, p.itemId]))} />)}
    </Group>
  )
}

function HiddenRow({ post, onBack }: { post: HiddenPost; onBack: () => void }) {
  const c = post.card
  const text = c.excerpt ?? 'A post with no words saved'
  return (
    <div className="flex items-center gap-3 border-t border-line px-4 py-3 first:border-t-0">
      <span className="relative size-11 shrink-0 overflow-hidden rounded-[10px] bg-raised">{c.thumbUrl !== null && <img src={c.thumbUrl} alt="" className="absolute inset-0 size-full object-cover" />}</span>
      <div className="min-w-0 flex-1">
        {c.permalink !== null ? (
          <a href={c.permalink} target="_blank" rel="noopener noreferrer" className="line-clamp-2 text-14 leading-5 text-fg hover:underline">
            {text}
          </a>
        ) : (
          <p className="line-clamp-2 text-14 leading-5 text-fg">{text}</p>
        )}
        <p className="truncate text-12 leading-4 text-fg-4">
          {[c.authorLabel, c.sourceLabel, ago(post.at, 'Hidden')].filter((x) => x !== null).join(' · ')}
          {post.note !== null ? ` · ${post.note}` : ''}
        </p>
      </div>
      <Button variant="secondary" size="compact" className="shrink-0 px-3" onClick={() => void showPost(post.itemId).then((ok) => ok && onBack())}>
        Is a meme
      </Button>
    </div>
  )
}

function SecondChances() {
  const [loaded, reload] = useLoad('owner:second-chance', fetchSecondChance)
  const posts = loaded.state === 'ready' ? loaded.value : null
  return (
    <Group title={posts !== null ? `Second chances · ${posts.length}` : 'Second chances'} footer="For You posts that came in after a no in the last two days, because the coin model was sure they would be coined.">
      {loaded.state === 'loading' && <Note>Loading</Note>}
      {loaded.state === 'failed' && (
        <div className="flex flex-col items-center gap-2 py-4">
          <Note>The list could not be read just now. This is not an empty list.</Note>
          <Button variant="secondary" size="sm" onClick={reload}>
            Try again
          </Button>
        </div>
      )}
      {posts !== null && posts.length === 0 && <Note>No post has come in this way.</Note>}
      {posts?.map((p) => {
        const text = p.text !== null && p.text.trim() !== '' ? p.text : 'A post with no words'
        return (
          <div key={p.itemId} className="flex flex-col gap-0.5 border-t border-line px-4 py-3 first:border-t-0">
            {p.link !== null ? (
              <a href={p.link} target="_blank" rel="noopener noreferrer" className="line-clamp-2 text-14 leading-5 text-fg hover:underline">
                {text}
              </a>
            ) : (
              <p className="line-clamp-2 text-14 leading-5 text-fg">{text}</p>
            )}
            <span className="text-12 leading-4 text-fg-4">{ago(p.at, 'On For You')}</span>
          </div>
        )
      })}
    </Group>
  )
}

/* ── Invites ──────────────────────────────────────────────────────── */

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="flex flex-col gap-1 px-4 py-3.5">
      <span className="text-20 leading-6 font-medium text-fg tabular-nums">{value}</span>
      <span className="text-12 leading-4 text-fg-3">{label}</span>
    </div>
  )
}

function Control({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2.5 border-t border-line px-4 py-3.5 first:border-t-0">
      <span className="text-14 leading-5 text-fg">{label}</span>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  )
}

function InviteTools() {
  const [stats, setStats] = useState<InviteStats | 'loading' | { failed: string }>('loading')
  const [note, setNote] = useState<string | null>(null)
  const [letIn, setLetIn] = useState('')
  const [give, setGive] = useState('')
  const [code, setCode] = useState('')
  const [label, setLabel] = useState('')
  const [uses, setUses] = useState('')
  const [turn, setTurn] = useState(0)

  useEffect(() => {
    let live = true
    setStats('loading')
    fetchInviteStats().then(
      (s) => live && setStats(s),
      (e: unknown) => live && setStats({ failed: ownerSaid(e) }),
    )
    return () => {
      live = false
    }
  }, [turn])

  const run = async (what: () => Promise<InviteStats>, done: string) => {
    try {
      setStats(await what())
      setNote(done)
    } catch (e) {
      setNote(ownerSaid(e))
    }
  }

  if (stats === 'loading') return <Note>Loading the numbers</Note>
  if ('failed' in stats)
    return (
      <div className="flex flex-col items-center gap-2">
        <Note>The numbers couldn't be read: {stats.failed}</Note>
        <Button variant="secondary" size="sm" onClick={() => setTurn((t) => t + 1)}>
          Try again
        </Button>
      </div>
    )

  const mc = stats.memberCodes
  const usedLabel = mc.made !== null && mc.made > 0 && mc.used !== null ? `Used, of ${n(mc.made)} made (${Math.round((mc.used / mc.made) * 100)}%)` : 'Used'
  return (
    <>
      <Group title="Members">
        <div className="grid grid-cols-2 divide-x divide-y divide-line sm:grid-cols-3">
          <Stat value={n(stats.members)} label="Members" />
          <Stat value={n(stats.waiting)} label="On the waitlist" />
          <Stat value={n(mc.allowed)} label={stats.perMember !== null ? `Codes out (${n(stats.perMember)} each)` : 'Codes out'} />
          <Stat value={n(mc.used)} label={usedLabel} />
          <Stat value={n(stats.joinedWithCode)} label="Joined with a code" />
          <Stat value={n(stats.letInFromWaitlist)} label="Let in from the waitlist" />
        </div>
      </Group>

      <Group title="Controls" footer="Each answers with the numbers after it.">
        <Control label="Let the next people in from the waitlist">
          <input inputMode="numeric" placeholder="How many" value={letIn} onChange={(e) => setLetIn(e.target.value)} aria-label="How many to let in" className={`${field} max-w-[140px]`} />
          <Button
            variant="inverse"
            size="compact"
            className="px-3.5"
            onClick={() => {
              const k = whole(letIn)
              if (k === null) return setNote('Type how many to let in.')
              void run(() => letInNext(k), `Let in the next ${k}.`)
            }}
          >
            Let in next
          </Button>
        </Control>
        <Control label="Give everyone more codes">
          <input inputMode="numeric" placeholder="Codes each" value={give} onChange={(e) => setGive(e.target.value)} aria-label="Codes to give each member" className={`${field} max-w-[140px]`} />
          <Button
            variant="inverse"
            size="compact"
            className="px-3.5"
            onClick={() => {
              const k = whole(give)
              if (k === null) return setNote('Type how many codes to give each member.')
              void run(() => giveEveryone(k), `Every member got ${k} more.`)
            }}
          >
            Give +{whole(give) ?? 'N'}
          </Button>
        </Control>
        <Control label="Make a partner code">
          <input placeholder="Code, e.g. SUPERTEAMUK" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} aria-label="Partner code" autoCapitalize="characters" className={`${field} basis-full sm:basis-0`} />
          <input placeholder="Partner name on the door" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Partner name" className={`${field} basis-full sm:basis-0`} />
          <input inputMode="numeric" placeholder="Uses" value={uses} onChange={(e) => setUses(e.target.value)} aria-label="How many times it works" className={`${field} max-w-[96px]`} />
          <Button
            variant="secondary"
            size="compact"
            className="px-3.5"
            icon={<Plus className="size-3.5" />}
            onClick={() => {
              const c = cleanCode(code)
              const k = whole(uses)
              if (c === null) return setNote('A code is 4 to 32 letters and numbers.')
              if (label.trim() === '') return setNote('Name the partner as the door should show it.')
              /* Empty is the server's usual cap; anything typed must be a whole number. */
              if (uses.trim() !== '' && k === null) return setNote('Type how many times the code works, or leave it empty for the usual cap.')
              void run(() => makePartnerCode({ code: c, label: label.trim(), maxUses: k }), `${c} is live.`)
            }}
          >
            Make
          </Button>
        </Control>
      </Group>
      {note !== null && (
        <p role="status" className="-mt-4 px-4 text-12 leading-4 text-fg-2">
          {note}
        </p>
      )}

      <Group title="Partner codes">
        {stats.partners.length === 0 && <Note>None yet.</Note>}
        {stats.partners.map((p) => (
          <div key={p.code} className="flex items-center justify-between gap-3 border-t border-line px-4 py-3 first:border-t-0">
            <span className="min-w-0">
              <span className="block truncate text-14 leading-5 text-fg">{p.label}</span>
              <span className="block truncate font-mono text-12 leading-4 text-fg-3">{p.code}</span>
            </span>
            <span className="shrink-0 text-12 leading-4 text-fg-3 tabular-nums">
              {n(p.uses)} of {n(p.maxUses)} joined
            </span>
          </div>
        ))}
      </Group>

      <Group title="Top inviters">
        {stats.topInviters.length === 0 && <Note>Nobody has brought anyone in yet.</Note>}
        {stats.topInviters.map((t) => (
          <button
            key={t.userId}
            type="button"
            onClick={() => openProfile({ handle: t.handle, userId: t.userId })}
            className="flex w-full items-center gap-3 border-t border-line px-4 py-3 text-left first:border-t-0 hover:bg-surface-hover"
          >
            <Face person={{ name: t.name, handle: t.handle, pictureUrl: t.pictureUrl, pictureFile: null }} size={32} />
            <span className="min-w-0 flex-1 truncate text-14 leading-5 text-fg">{t.handle !== null ? `@${t.handle}` : (t.name ?? 'A member')}</span>
            <span className="shrink-0 text-12 leading-4 text-fg-3 tabular-nums">{n(t.joined)} joined</span>
          </button>
        ))}
      </Group>
    </>
  )
}
