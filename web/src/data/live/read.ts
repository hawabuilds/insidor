/*
 * The one door to Insidor's read service.
 *
 * Every number the screens show comes through here, from the same service the phone app
 * reads (same paths, same replies). It is asked same-origin at /api/read, which the host
 * rewrites to the service (vercel.json; vite.config.ts in dev), so no key and no cross-site
 * request is involved: the read service is public and read-only.
 *
 * Kept separate so nothing else knows where the service lives. Change the base carelessly
 * and every screen goes empty at once, which is the right failure: an outage is shown as
 * an outage, never papered over with made-up rows.
 */
import { keepReply, keptReply } from './kept'

const BASE = (import.meta.env.VITE_READ_URL as string | undefined) || '/api/read'

export class ReadError extends Error {
  constructor(
    readonly path: string,
    readonly status: number,
  ) {
    super(`read ${path} answered ${status}`)
  }
}

const inFlight = new Map<string, Promise<unknown>>()

/*
 * ★ REPLAY: while `replaying` runs, every read is answered from what this browser kept from its last
 * open (kept.ts) and never goes to the network; a read with nothing kept fails as an outage would.
 * It lets the very code that fills the screens from the service fill them from the kept answers, so
 * there is one way a reply becomes a screen, not two that drift apart. `oldest` is the time of the
 * oldest answer drawn, which store.ts uses to decide which numbers are still current.
 */
let replay: { oldest: number | null } | null = null

export async function replaying(run: () => Promise<unknown>): Promise<number | null> {
  replay = { oldest: null }
  const r = replay
  try {
    await run()
  } catch {
    /* A part with nothing kept is simply not drawn yet. */
  } finally {
    replay = null
  }
  return r.oldest
}

/** One read of a path at a time: callers asking while it is on its way share the answer. */
export function read(path: string): Promise<any> {
  if (replay !== null) {
    const kept = keptReply(path)
    if (kept === undefined) return Promise.reject(new ReadError(path, 0))
    replay.oldest = replay.oldest === null ? kept.at : Math.min(replay.oldest, kept.at)
    return Promise.resolve(kept.body)
  }
  const going = inFlight.get(path)
  if (going) return going
  const p = fetch(`${BASE}${path}`, { headers: { accept: 'application/json' }, cache: 'no-cache' })
    .then((r) => {
      if (!r.ok) throw new ReadError(path, r.status)
      return r.json()
    })
    .then((body) => {
      keepReply(path, body)
      return body
    })
    .finally(() => inFlight.delete(path))
  inFlight.set(path, p)
  return p
}

/** Our stored copy of a picture, served same-origin (the /pics rewrite). */
export const pic = (folder: 'author-pics' | 'post-pics' | 'coin-logos', file: string) => `/pics/${folder}/${file}`
