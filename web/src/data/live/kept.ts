/*
 * WHAT WAS READ LAST TIME, KEPT IN THIS BROWSER FOR THE NEXT OPEN.
 *
 * The owner (2026-12-11): "Apps should be loading information instantly as if it was already there,
 * not refreshing every single time you go to a page … It should work like a real app." Within one
 * visit the screens already draw from memory (store.ts, PeopleParts `useLoad`); what was missing was
 * the next open, which started from nothing and waited on the network for every list, the wallet,
 * the profile and the alerts. So the last answer to each read that a screen opens on is written
 * here, and on the next open it is drawn at once and then read again quietly (main.tsx, store.ts
 * `hydrateKept`). The phone app does the same with its kept reads.
 *
 * The rules this file holds:
 *  - ★ ONLY THE READS A SCREEN OPENS ON are kept (`keyOf`): the first page of each list, the wallet,
 *    its trades and catches, a post's, a narrative's and a coin's own reads. Never a search, a later
 *    page, a price series or anything asked with a cursor: those are either cheap to ask or wrong to
 *    show twice.
 *  - ★ A KEPT ANSWER CARRIES WHEN IT WAS READ. Whoever draws it decides what is still true about it:
 *    store.ts draws a market cap or price from it only while it is younger than the cap freshness
 *    bar, so an old number is a dash until the fresh read lands, never a stale figure shown as now.
 *  - Nothing older than a day is drawn; the whole set is held under a size budget, newest first, so a
 *    full browser storage drops the oldest answers rather than failing the page.
 *  - Every storage access is wrapped: a private window, blocked site data or a full quota means
 *    nothing is kept and the app simply reads, as it always did.
 *
 * ★ A FIELD ADDED TO A READ IS MISSING FROM AN ANSWER KEPT BEFORE IT (the phone's kept reads have the
 * same trap): the code that draws it must tolerate the field being undefined, or STORE_KEY's version
 * is raised so every kept answer is dropped once.
 *
 * What breaks if changed carelessly: keeping a read whose answer belongs to one signed-in person
 * under a key that does not name them. The wallet reads are keyed by the wallet's own address and
 * the people answers (PeopleParts, alerts) by the account they were read for, so one person's
 * answers are never drawn for another on a shared browser.
 */

const STORE_KEY = 'insidor.kept.v1'
/** A day: older answers are not drawn at all. */
const MAX_AGE_MS = 24 * 60 * 60_000
/** At most this many answers, newest kept first. */
const MAX_ENTRIES = 120
/** Browser storage holds about five million characters per site; this leaves room for everything else. */
const MAX_CHARS = 3_000_000
/** One answer larger than this is not worth the space (no list the app opens on comes near it). */
const MAX_ENTRY_CHARS = 700_000
/** Written this long after the last change, and at once when the tab is hidden or closed. */
const SAVE_AFTER_MS = 2_000

export type KeptEntry = { at: number; body: unknown }

const entries = new Map<string, KeptEntry>()

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

/* Read once, when the app loads: every answer younger than a day, oldest first so the map's order is age. */
;(() => {
  const s = storage()
  if (s === null) return
  try {
    const raw = s.getItem(STORE_KEY)
    if (raw === null) return
    const parsed = JSON.parse(raw) as { v?: number; e?: [string, number, unknown][] }
    if (parsed?.v !== 1 || !Array.isArray(parsed.e)) return
    const now = Date.now()
    const rows = parsed.e.filter((r) => Array.isArray(r) && typeof r[0] === 'string' && typeof r[1] === 'number' && now - r[1] < MAX_AGE_MS && r[1] <= now)
    rows.sort((a, b) => a[1] - b[1])
    for (const [k, at, body] of rows) entries.set(k, { at, body })
  } catch {
    /* A broken copy is no copy. */
  }
})()

/**
 * The key a read is kept under, or null when it is not one to keep. A wallet read asked past the
 * service's own keep (`fresh=1`, just after a trade) is the same read.
 */
export function keyOf(path: string): string | null {
  const p = path.replace(/[?&]fresh=1\b/, '').replace(/\?$/, '')
  if (p === '/rising/fyp' || p === '/rising/fyp/arrivals' || p === '/rising/fyp/matches' || p === '/running/coins' || p === '/calls/month') return p
  if (/^\/rising\/fyp\/sorted\?by=[a-z_]+&window=[a-z]+$/.test(p)) return p
  if (/^\/narratives\/default\/all\?sort=[a-z_]+&offset=0$/.test(p)) return p
  if (/^\/coin\/solana:So11111111111111111111111111111111111111112\/market\?tf=1m$/.test(p)) return p
  if (/^\/wallet\/[1-9A-HJ-NP-Za-km-z]{32,44}(\?range=24h|\/catches|\/trades)$/.test(p)) return p
  if (/^\/post\/[^/?]+\/sheet$/.test(p)) return p
  if (/^\/story\/[^/?]+(\/sheet)?$/.test(p)) return p
  if (/^\/coin\/solana:[1-9A-HJ-NP-Za-km-z]{32,44}(\/about|\/holders)?$/.test(p)) return p
  return null
}

/** The kept answer to a read path, if it is one to keep and one is held. */
export function keptReply(path: string): KeptEntry | undefined {
  const k = keyOf(path)
  return k === null ? undefined : entries.get(k)
}

/** True when anything at all is held: a browser that has never opened the app has nothing to draw. */
export const hasKept = (): boolean => entries.size > 0

/** Keep the answer to a read path (nothing when it is not one to keep). */
export function keepReply(path: string, body: unknown) {
  const k = keyOf(path)
  if (k !== null) put(k, body)
}

/** A value kept under the caller's own key (people answers, the alerts list): the key must name whose it is. */
export const keptValue = (key: string): KeptEntry | undefined => entries.get(`v:${key}`)
export const keepValue = (key: string, value: unknown) => put(`v:${key}`, value)

/** Forget every kept value whose key starts so (a sign-out forgets that account's answers). */
export function forgetValues(prefix: string) {
  for (const k of [...entries.keys()]) if (k.startsWith(`v:${prefix}`)) entries.delete(k)
  schedule()
}

function put(k: string, body: unknown) {
  if (body === undefined) return
  entries.delete(k)
  entries.set(k, { at: Date.now(), body })
  schedule()
}

let timer: ReturnType<typeof setTimeout> | null = null
function schedule() {
  if (timer !== null || typeof window === 'undefined') return
  timer = setTimeout(save, SAVE_AFTER_MS)
}

function save() {
  if (timer !== null) clearTimeout(timer)
  timer = null
  const s = storage()
  if (s === null) return
  const now = Date.now()
  /* Newest first until the budget is spent. */
  const rows: string[] = []
  let chars = 0
  for (const [k, e] of [...entries.entries()].reverse()) {
    if (rows.length >= MAX_ENTRIES || now - e.at >= MAX_AGE_MS) break
    let one: string
    try {
      one = JSON.stringify([k, e.at, e.body])
    } catch {
      continue
    }
    if (one.length > MAX_ENTRY_CHARS) continue
    if (chars + one.length > MAX_CHARS) break
    rows.push(one)
    chars += one.length
  }
  /* A full storage: write half as much, then nothing, rather than fail. */
  for (let n = rows.length; n >= 0; n = n === 0 ? -1 : Math.floor(n / 2)) {
    try {
      s.setItem(STORE_KEY, `{"v":1,"e":[${rows.slice(0, n).join(',')}]}`)
      return
    } catch {
      /* try smaller */
    }
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', save)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && timer !== null) save()
  })
}
