import { useEffect, useState } from 'react'

/*
 * TRUE ONCE A PAGE'S READS HAVE ALL LANDED, so the page draws once, whole (data/live/prepare.ts says why).
 *
 * A page prepared in the last minute (opened before, or hovered on the way to the click) is ready at once,
 * with no placeholder frame at all. Otherwise it waits for `prepare`, but never longer than `maxMs`: a read
 * that hangs must not hold the whole page, so past that the page draws with what has landed and the slow
 * piece shows its own dash, as before.
 *
 * What breaks if changed carelessly: drop the limit and one stuck read leaves a blank page; key two
 * different pages the same and the second opens before its reads land.
 */
const preparedAt = new Map<string, number>()
const FRESH_MS = 60_000

export const wasPrepared = (key: string): boolean => {
  const at = preparedAt.get(key)
  return at !== undefined && Date.now() - at < FRESH_MS
}
export const markPrepared = (key: string) => void preparedAt.set(key, Date.now())

/** `key` null: what the page needs is not known yet (its own first read is out), so it is not ready and no clock runs. */
export function usePrepared(key: string | null, prepare: () => Promise<unknown>, maxMs = 2_500): boolean {
  const [ready, setReady] = useState(() => key !== null && wasPrepared(key))
  useEffect(() => {
    if (key === null) {
      setReady(false)
      return
    }
    if (wasPrepared(key)) {
      setReady(true)
      /* Fresh enough to draw at once; read again behind it so what is drawn stays current. */
      void prepare().then(() => markPrepared(key), () => {})
      return
    }
    setReady(false)
    let live = true
    const limit = new Promise<void>((r) => window.setTimeout(r, maxMs))
    void Promise.race([prepare().then(() => markPrepared(key), () => {}), limit]).then(() => live && setReady(true))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per page key, not per render
  }, [key])
  return ready
}
