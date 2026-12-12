import { prepareCoin, prepareNarrative, preparePost } from '@/data/live'
import { markPrepared, wasPrepared } from '@/hooks/usePrepared'

/*
 * A PAGE IS READ WHILE THE POINTER IS ON ITS WAY TO IT (the owner, 2026-12-12: everything on a page at once,
 * "minimal delay. Should work like a real app").
 *
 * Anything that opens a page carries `data-prefetch="coin:<address>"` (or `post:` / `story:`). Resting the
 * pointer on it for `DWELL_MS`, or pressing it (a finger's touch starts a tap about 100 ms before the click),
 * reads that page's pieces (data/live/prepare.ts). The page then finds them landed and opens whole at once.
 *
 * One listener on the document, not one per row, so a list of a hundred coins costs nothing until pointed at.
 *
 * What breaks if changed carelessly: drop the dwell and sweeping the mouse across a feed reads every coin it
 * crosses (the holder read costs chain calls); key it differently from the page's own `usePrepared` key and
 * the page waits again for what was just read.
 */
const DWELL_MS = 120

export const prefetchKey = (kind: string, id: string) => `${kind}:${id}`

function prepare(value: string) {
  const at = value.indexOf(':')
  if (at <= 0) return
  const kind = value.slice(0, at)
  const id = value.slice(at + 1)
  if (id === '' || wasPrepared(value)) return
  const run = kind === 'coin' ? prepareCoin(id) : kind === 'post' ? preparePost(id) : kind === 'story' ? prepareNarrative(id) : null
  if (run !== null) void run.then(() => markPrepared(value))
}

const targetOf = (e: Event): string | null => {
  const el = (e.target as Element | null)?.closest?.('[data-prefetch]')
  return el?.getAttribute('data-prefetch') ?? null
}

export function startPrefetch() {
  let timer: number | null = null
  let pending: string | null = null
  document.addEventListener(
    'pointerover',
    (e) => {
      const v = targetOf(e)
      if (v === pending) return
      if (timer !== null) window.clearTimeout(timer)
      pending = v
      timer = v === null ? null : window.setTimeout(() => prepare(v), DWELL_MS)
    },
    { passive: true },
  )
  document.addEventListener(
    'pointerdown',
    (e) => {
      const v = targetOf(e)
      if (v !== null) prepare(v)
    },
    { passive: true, capture: true },
  )
}
