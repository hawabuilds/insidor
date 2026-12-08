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

/** One read of a path at a time: callers asking while it is on its way share the answer. */
export function read(path: string): Promise<any> {
  const going = inFlight.get(path)
  if (going) return going
  const p = fetch(`${BASE}${path}`, { headers: { accept: 'application/json' }, cache: 'no-cache' })
    .then((r) => {
      if (!r.ok) throw new ReadError(path, r.status)
      return r.json()
    })
    .finally(() => inFlight.delete(path))
  inFlight.set(path, p)
  return p
}

/** Our stored copy of a picture, served same-origin (the /pics rewrite). */
export const pic = (folder: 'author-pics' | 'post-pics' | 'member-pics' | 'coin-logos', file: string) => `/pics/${folder}/${file}`
