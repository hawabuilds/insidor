/*
 * "NOT A NARRATIVE" — For You's "Not a meme" for a whole narrative, the owner's only. The phone
 * app's OwnerNarrative.tsx, rule for rule: the same call (POST /owner/narrative, action
 * not_narrative), the card leaving the list at once, and a bar saying "Hidden for everyone" with
 * Undo.
 *
 * ★ THE SAVE WAITS FOR THE UNDO TO PASS. A narrative has no reverse call on the server, so Undo
 *   works by not having sent anything yet: the call goes when the bar closes (its X, the next hide,
 *   the page being left) or UNDO_MS later. A save that fails puts the card back and says so. There
 *   are no reason chips: the narrative call carries no note.
 *
 * What breaks if changed carelessly: sending on the tap would leave Undo restoring a card the
 * server has already hidden for everyone.
 */
import { useSyncExternalStore } from 'react'
import { Flag, Undo2, X } from 'lucide-react'
import { Squircle } from '@/components/ui/Squircle'
import { ownerSaid, saveNotNarrative } from '@/session/owner'
import { ownerMini } from './OwnerPost'

/** How long Undo stays offered before the call is sent. */
const UNDO_MS = 8_000

type State = { hidden: ReadonlySet<string>; waiting: string | null; problem: string | null }

let state: State = { hidden: new Set(), waiting: null, problem: null }
let timer = 0
const listeners = new Set<() => void>()
const set = (next: State) => {
  state = next
  for (const l of [...listeners]) l()
}

function send(storyId: string): void {
  saveNotNarrative(storyId).catch((e: unknown) => {
    const hidden = new Set(state.hidden)
    hidden.delete(storyId)
    set({ ...state, hidden, problem: ownerSaid(e) })
  })
}

/** Sends the waiting call now (the bar closed, or the Undo window passed). */
function settle(): void {
  window.clearTimeout(timer)
  const id = state.waiting
  if (id === null) return
  set({ ...state, waiting: null })
  send(id)
}

let listening = false

export function hideNarrative(storyId: string): void {
  if (!listening) {
    listening = true
    /* Leaving the page sends a waiting call rather than losing it. */
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') settle()
    })
  }
  settle()
  set({ hidden: new Set([...state.hidden, storyId]), waiting: storyId, problem: null })
  timer = window.setTimeout(settle, UNDO_MS)
}

function undo(): void {
  window.clearTimeout(timer)
  const id = state.waiting
  if (id === null) return
  const hidden = new Set(state.hidden)
  hidden.delete(id)
  set({ hidden, waiting: null, problem: null })
}

export function useHiddenNarratives(): State {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
    () => state,
  )
}

/** The owner's button on a narrative card or page. */
export function NotANarrativeButton({ storyId }: { storyId: string }) {
  return (
    <button
      type="button"
      className={ownerMini}
      onClick={(e) => {
        e.stopPropagation()
        e.preventDefault()
        hideNarrative(storyId)
      }}
    >
      <Flag className="size-3.5" strokeWidth={1.6} /> Not a narrative
    </button>
  )
}

/** After a hide: "Hidden for everyone" and Undo; or what went wrong. */
export function NarrativeHideBar() {
  const { waiting, problem } = useHiddenNarratives()
  if (waiting === null && problem === null) return null
  const close = () => {
    if (waiting !== null) settle()
    else set({ ...state, problem: null })
  }
  return (
    <Squircle cornerRadius={24} cornerSmoothing={0.6} wrapperClassName="relative z-20 mx-3 mb-2" className="flex items-center justify-between gap-3 bg-raised/95 px-4 py-3 backdrop-blur-md">
      <span role="status" className="ios-subhead text-fg">
        {waiting !== null ? 'Hidden for everyone' : problem}
      </span>
      <div className="flex items-center gap-1">
        {waiting !== null && (
          <button type="button" onClick={undo} className="inline-flex h-8 items-center gap-1.5 rounded-pill px-3 text-12 font-medium text-fg hover:bg-raised-hover">
            <Undo2 className="size-3.5" strokeWidth={1.7} /> Undo
          </button>
        )}
        <button type="button" aria-label="Close" onClick={close} className="flex size-8 items-center justify-center rounded-full text-fg-3 hover:text-fg">
          <X className="size-4" strokeWidth={1.6} />
        </button>
      </div>
    </Squircle>
  )
}
