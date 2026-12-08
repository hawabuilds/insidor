/*
 * COMMENTS on a post, a coin or a narrative: the box to write in, then the conversations newest
 * first, each with its replies under it. The phone's thread (the repository's
 * mobile/src/features/comments/Comments.tsx) on the same routes of the member service: GET and
 * POST /comments, POST and DELETE /comments/:id/like, POST /comments/:id/report and /hide.
 *
 * Its own file, taking only the subject ("post:x:123", "coin:<address>", "story:<id>"), so any
 * detail screen can carry a thread without knowing how one works.
 *
 * ★ ANYONE CAN READ; ONLY A MEMBER CAN WRITE. Posting, liking, reporting and hiding ask a visitor
 * to sign in. Nothing is shown as done until the service has answered: a comment appears when
 * the thread is read again, a like shows the count the service sent back.
 *
 * ★ LIKES ARE FOR HOLDERS, AND THE SERVICE DECIDES. It checks the chain; where the subject has no
 * single coin to hold (`coin` null) there is no like button, only the count and one line saying
 * why. A refused like is shown in the service's own words ("Only holders of this coin can like").
 *
 * ★ A PROOF IS MARKED ONLY WHEN THE SERVICE CHECKED IT: the commenter's own X post, or a
 * transaction that moved the coin. Any other link is a plain link.
 *
 * ★ PEOPLE'S WORDS ARE DRAWN AS TEXT. A comment is never put on the page as markup; links in it
 * are made tappable one by one, opened in a new tab without passing this page along.
 *
 * What breaks if changed carelessly: a failed read must say it failed. Drawing it as "No takes
 * yet" invites a first comment on a thread that has forty.
 */
import { useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ArrowUp, CornerDownRight, X } from 'lucide-react'
import { toast } from 'sonner'
import { useStore } from '@/app/providers/StoreProvider'
import { Face, openProfile, profilePath, RankTag, ReadFailed, useLoad } from '@/features/profile/PeopleParts'
import { agoWords } from '@/features/profile/profileMetrics'
import { fetchComments, hideComment, likeComment, postComment, reportComment, type Comment, type Subject } from '@/session/people'
import { COULD_NOT_ASK, SocialError } from '@/session/social'

/** Replies shown before the thread asks to be opened. */
const REPLIES_SHOWN = 2
/** The longest comment the member service takes. */
const BODY_MAX = 1_000

const said = (e: unknown): string => (e instanceof SocialError ? e.message : COULD_NOT_ASK)

export function Comments({
  subject,
  about,
  holdersOf = about,
}: {
  subject: Subject
  /** What the box asks a take on: "this post", "$JIM". */
  about: string
  /** Whose holders may like: "$JIM", "this post's coin". */
  holdersOf?: string
}) {
  const { signedIn, setAuthPrompt } = useStore()
  /* Read again on sign-in: which comments are mine and which I liked depend on who is asking. */
  const [loaded, reload] = useLoad(`comments:${subject}:${signedIn ? 'member' : 'visitor'}`, () => fetchComments(subject))
  const [replyTo, setReplyTo] = useState<{ id: number; label: string } | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const thread = loaded.state === 'ready' ? loaded.value : null
  const likesOpen = thread !== null && thread.coin !== null

  /* Conversations newest first, as a feed reads; replies inside stay oldest first. */
  const roots = useMemo(() => {
    const all = thread?.comments ?? []
    const byId = new Map(all.map((c) => [c.id, c]))
    const rootOf = (c: Comment): number => {
      let at = c
      const seen = new Set<number>()
      while (at.parentId !== null && byId.has(at.parentId) && !seen.has(at.id)) {
        seen.add(at.id)
        at = byId.get(at.parentId) as Comment
      }
      return at.id
    }
    const tops = all.filter((c) => c.parentId === null || !byId.has(c.parentId)).sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
    return tops.map((top) => ({ top, replies: all.filter((c) => c !== top && rootOf(c) === top.id).sort((a, b) => (a.at ?? 0) - (b.at ?? 0)) }))
  }, [thread])

  const member = (): boolean => {
    if (signedIn) return true
    setAuthPrompt('signin')
    return false
  }
  const startReply = (c: Comment, rootId: number) => {
    if (!member()) return
    setReplyTo({ id: rootId, label: c.author.handle !== null ? `@${c.author.handle}` : (c.author.name ?? 'someone') })
    box.current?.focus()
  }

  return (
    <div className="flex flex-col gap-4">
      <Composer
        subject={subject}
        about={about}
        replyTo={replyTo}
        box={box}
        member={member}
        onCancelReply={() => setReplyTo(null)}
        onPosted={() => {
          setReplyTo(null)
          reload()
        }}
      />

      {thread !== null && (
        <p className="text-12 leading-4 text-fg-4">
          {likesOpen ? `Only holders of ${holdersOf} can like.` : `Likes open once ${about} has one coin: only its holders can like.`}
        </p>
      )}

      {loaded.state === 'loading' && <p className="py-6 text-center text-12 leading-4 text-fg-3">Loading comments</p>}
      {loaded.state === 'failed' && <ReadFailed what="Comments" onRetry={reload} />}
      {thread !== null && roots.length === 0 && <p className="py-6 text-center text-12 leading-4 text-fg-3">No takes on {about} yet. Post the first one.</p>}

      <ul className="flex flex-col gap-5">
        {roots.map(({ top, replies }) => (
          <li key={top.id}>
            <Thread top={top} replies={replies} likesOpen={likesOpen} member={member} onReply={startReply} onChanged={reload} />
          </li>
        ))}
      </ul>
    </div>
  )
}

function Thread({
  top,
  replies,
  likesOpen,
  member,
  onReply,
  onChanged,
}: {
  top: Comment
  replies: Comment[]
  likesOpen: boolean
  member: () => boolean
  onReply: (c: Comment, rootId: number) => void
  onChanged: () => void
}) {
  const [open, setOpen] = useState(false)
  const shown = open ? replies : replies.slice(0, REPLIES_SHOWN)
  const hidden = replies.length - shown.length
  return (
    <div>
      <Card c={top} replyCount={replies.length} likesOpen={likesOpen} member={member} onReply={() => onReply(top, top.id)} onChanged={onChanged} />
      {replies.length > 0 && (
        <div className="mt-3 ml-4 flex flex-col gap-3 border-l border-line pl-4">
          {shown.map((r) => (
            <Card key={r.id} c={r} compact likesOpen={likesOpen} member={member} onReply={() => onReply(r, top.id)} onChanged={onChanged} />
          ))}
          {(hidden > 0 || open) && (
            <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="self-start text-12 leading-4 text-fg-3 transition-colors hover:text-fg">
              {open ? 'Hide replies' : `View ${hidden} more ${hidden === 1 ? 'reply' : 'replies'}`}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function Card({
  c,
  compact = false,
  replyCount,
  likesOpen,
  member,
  onReply,
  onChanged,
}: {
  c: Comment
  compact?: boolean
  replyCount?: number
  likesOpen: boolean
  member: () => boolean
  onReply: () => void
  onChanged: () => void
}) {
  /* What the service last answered to a like made here; the thread's own values until then. */
  const [answer, setAnswer] = useState<{ liked: boolean; likes: number | null } | null>(null)
  const [busy, setBusy] = useState(false)
  const liked = answer?.liked ?? c.likedByMe
  const likes = answer !== null ? answer.likes : c.likes
  const who = c.author.handle !== null ? `@${c.author.handle}` : (c.author.name ?? 'A member')
  const word = 'text-12 leading-4 text-fg-4 transition-colors hover:text-fg'

  const like = async () => {
    if (!member() || busy) return
    setBusy(true)
    try {
      setAnswer(await likeComment(c.id, !liked))
    } catch (e) {
      toast.error("Couldn't like", { id: 'comment-like', description: said(e), duration: 3200 })
    } finally {
      setBusy(false)
    }
  }
  const report = async () => {
    if (!member()) return
    try {
      await reportComment(c.id)
      toast.info('Reported', { id: 'comment-report', description: 'Thanks. Comments reported by several people are hidden.', duration: 2600 })
    } catch (e) {
      toast.error("Couldn't report", { id: 'comment-report', description: said(e), duration: 3200 })
    }
  }
  const hide = async () => {
    if (!member()) return
    try {
      await hideComment(c.id)
      onChanged()
    } catch (e) {
      toast.error("Couldn't hide", { id: 'comment-hide', description: said(e), duration: 3200 })
    }
  }
  const toProfile = (e: React.MouseEvent) => {
    e.preventDefault()
    openProfile(c.author)
  }

  return (
    <article className="flex gap-3">
      <a href={profilePath(c.author)} onClick={toProfile} aria-label={`${who}'s profile`} className="shrink-0">
        <Face person={c.author} size={compact ? 28 : 36} />
      </a>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <a href={profilePath(c.author)} onClick={toProfile} className="truncate text-12 leading-4 text-fg hover:underline lg:font-medium">
            {who}
          </a>
          <RankTag rank={c.author.rank} />
          {c.at !== null && <span className="shrink-0 text-12 leading-4 text-fg-4">{agoWords(c.at, Date.now())}</span>}
        </div>
        <p className="text-14 leading-[1.45] break-words whitespace-pre-wrap text-fg-2">
          <Body text={c.body} />
        </p>
        {c.proofUrl !== null && (
          <a href={c.proofUrl} target="_blank" rel="noopener noreferrer nofollow" className={`self-start truncate text-12 leading-4 ${c.proof ? 'text-up' : 'text-fg-3'} hover:underline`}>
            {c.proof ? 'Proof' : 'Link'}: {c.proofUrl.replace(/^https:\/\/(www\.)?/, '').slice(0, 48)}
          </a>
        )}
        <div className="flex items-center gap-4">
          {likesOpen ? (
            <button
              type="button"
              aria-pressed={liked}
              aria-label={liked ? 'Remove your like' : 'Like'}
              onClick={() => void like()}
              className={`-my-2 inline-flex min-h-8 items-center gap-1 text-12 leading-4 tabular-nums transition-colors ${liked ? 'text-accent' : 'text-fg-3 hover:text-fg'}`}
            >
              <ArrowUp className="size-3.5" strokeWidth={1.8} />
              {likes ?? '—'}
            </button>
          ) : (
            <span className="inline-flex items-center gap-1 text-12 leading-4 text-fg-4 tabular-nums">
              <ArrowUp className="size-3.5" strokeWidth={1.8} />
              {likes ?? '—'}
            </span>
          )}
          <button type="button" aria-label="Reply" onClick={onReply} className="-my-2 inline-flex min-h-8 items-center gap-1 text-12 leading-4 text-fg-3 tabular-nums transition-colors hover:text-fg">
            <CornerDownRight className="size-3.5" strokeWidth={1.8} />
            {replyCount !== undefined && replyCount > 0 ? replyCount : 'Reply'}
          </button>
          {!c.mine && (
            <>
              <button type="button" className={word} onClick={() => void report()}>
                Report
              </button>
              <button type="button" className={word} onClick={() => void hide()}>
                Hide
              </button>
            </>
          )}
        </div>
      </div>
    </article>
  )
}

/** The words as written, with links tappable; a sentence's closing full stop is not part of the link. */
function Body({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s<>"']+)/gi)
  return (
    <>
      {parts.map((part, i) => {
        if (!/^https?:\/\//i.test(part)) return part
        const url = part.replace(/[.,;:!?)\]}]+$/, '')
        return (
          <span key={i}>
            <a href={url} target="_blank" rel="noopener noreferrer nofollow" className="text-accent hover:underline">
              {url}
            </a>
            {part.slice(url.length)}
          </span>
        )
      })}
    </>
  )
}

function Composer({
  subject,
  about,
  replyTo,
  box,
  member,
  onCancelReply,
  onPosted,
}: {
  subject: Subject
  about: string
  replyTo: { id: number; label: string } | null
  box: React.RefObject<HTMLTextAreaElement | null>
  member: () => boolean
  onCancelReply: () => void
  onPosted: () => void
}) {
  const [body, setBody] = useState('')
  const [proof, setProof] = useState('')
  const [withProof, setWithProof] = useState(false)
  const [busy, setBusy] = useState(false)
  const trimmed = body.trim()

  const send = async () => {
    if (!member()) return
    /* Post with nothing typed puts the cursor in the box: the button is never greyed out. */
    if (trimmed === '') return void box.current?.focus()
    if (busy) return
    setBusy(true)
    try {
      await postComment({ subject, parentId: replyTo?.id ?? null, body: trimmed, proofUrl: proof.trim() === '' ? null : proof.trim() })
      setBody('')
      setProof('')
      setWithProof(false)
      onPosted()
    } catch (e) {
      /* What was typed stays in the box: a refused or unsent comment is not thrown away. */
      toast.error("Couldn't post", { id: 'comment-post', description: said(e), duration: 3600 })
    } finally {
      setBusy(false)
    }
  }
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape' && replyTo !== null) return onCancelReply()
    if (e.key !== 'Enter' || e.shiftKey) return
    e.preventDefault()
    void send()
  }

  return (
    <div className="flex flex-col gap-2">
      {replyTo !== null && (
        <div className="flex items-center gap-2 text-12 leading-4 text-fg-3">
          <span>
            Replying to <span className="text-fg">{replyTo.label}</span>
          </span>
          <button type="button" aria-label="Cancel reply" onClick={onCancelReply} className="inline-flex size-6 items-center justify-center rounded-full hover:bg-raised hover:text-fg">
            <X className="size-3" strokeWidth={1.8} />
          </button>
        </div>
      )}
      <div className="flex items-end gap-2">
        <textarea
          ref={box}
          rows={1}
          value={body}
          maxLength={BODY_MAX}
          placeholder={replyTo !== null ? `Reply to ${replyTo.label}…` : `Your take on ${about}…`}
          aria-label={replyTo !== null ? `Reply to ${replyTo.label}` : `Your take on ${about}`}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={onKeyDown}
          className="max-h-40 min-h-11 min-w-0 flex-1 resize-y rounded-card bg-raised/70 px-3.5 py-3 text-14 leading-5 text-fg outline-none placeholder:text-fg-4 focus:bg-raised lg:bg-surface"
        />
        <button
          type="button"
          onClick={() => void send()}
          aria-busy={busy}
          className="inline-flex h-11 shrink-0 items-center rounded-pill bg-inverse px-4 text-12 leading-4 text-on-inverse transition-[background-color,transform] duration-150 hover:bg-grey-0 active:scale-[0.97] lg:font-medium"
        >
          {busy ? 'Posting' : replyTo !== null ? 'Reply' : 'Post'}
        </button>
      </div>
      <div className="flex items-center justify-between gap-3 text-12 leading-4">
        {withProof ? (
          <input
            value={proof}
            type="url"
            inputMode="url"
            placeholder="An X post of yours, or a Solscan transaction link"
            aria-label="Proof link"
            onChange={(e) => setProof(e.target.value)}
            className="h-9 min-w-0 flex-1 rounded-pill bg-raised/70 px-3.5 text-12 text-fg outline-none placeholder:text-fg-4 focus:bg-raised lg:bg-surface"
          />
        ) : (
          <button type="button" onClick={() => setWithProof(true)} className="text-fg-3 transition-colors hover:text-fg">
            Add a proof link
          </button>
        )}
        {body.length > 0 && <span className={`shrink-0 tabular-nums ${BODY_MAX - body.length <= 0 ? 'text-down' : 'text-fg-4'}`}>{BODY_MAX - body.length}</span>}
      </div>
    </div>
  )
}
