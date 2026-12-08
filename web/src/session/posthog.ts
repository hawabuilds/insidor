/*
 * PRODUCT ANALYTICS (POSTHOG): THE ONE PLACE THIS APP TALKS TO THE VENDOR.
 *
 * The same PostHog project the phone app reports to (the repository's mobile/src/posthog.ts,
 * which this follows), so a member is one person across both: identified by their sign-in
 * handle, never their wallet address, which would tie every on-chain move to how they use the
 * app. Everything sent from here carries `surface: 'web'`, so the new UI's numbers can be read
 * apart from the phone's and its test traffic does not blur the member counts.
 *
 * ★ IT NEVER HOLDS UP THE FIRST PAINT. The library is its own chunk, fetched once the page has
 * loaded and the browser is idle. Calls made before it arrives wait in a short queue and are
 * replayed in order, so the first screen view and a sign-in's identify are not lost to the wait.
 *
 * ★ A SCREEN IS A PATH HERE. This app routes by path (app/router.tsx) and moves with
 * pushState, so a screen view fires on every history change, not only on the first load.
 *
 * What breaks if changed carelessly: a static `import posthog from 'posthog-js'` anywhere puts
 * the library back in front of the first screen. Import the type only, and add a method to the
 * stand-in below when a screen needs one.
 */
import type { PostHog } from 'posthog-js'

const projectToken = (import.meta.env.VITE_POSTHOG_KEY as string | undefined)?.trim()
const apiHost = (import.meta.env.VITE_POSTHOG_HOST as string | undefined)?.trim()
const LOAD_WAIT_MS = 3_000
/** Calls held while the library loads; a session that never loads it does not grow without end. */
const QUEUE_MAX = 100

const enabled = Boolean(projectToken && apiHost)
let client: PostHog | null = null
const queue: ((p: PostHog) => void)[] = []

function run(f: (p: PostHog) => void): void {
  if (!enabled) return
  if (client !== null) f(client)
  else if (queue.length < QUEUE_MAX) queue.push(f)
}

function load(): void {
  void import('posthog-js').then(
    ({ posthog: ph }) => {
      ph.init(projectToken as string, {
        api_host: apiHost,
        capture_pageview: 'history_change',
        /* The charts are canvases; without this a replay shows an empty frame where one was. */
        session_recording: { captureCanvas: { recordCanvas: true, canvasFps: 4, canvasQuality: '0.4' } },
        capture_exceptions: { capture_unhandled_errors: true, capture_unhandled_rejections: true, capture_console_errors: false },
      })
      ph.register({ surface: 'web' })
      client = ph
      for (const f of queue.splice(0)) f(ph)
    },
    (error: unknown) => console.warn('analytics failed to load', error),
  )
}

if (enabled && typeof window !== 'undefined') {
  const w = window as Window & { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => number }
  const idle = () => (typeof w.requestIdleCallback === 'function' ? w.requestIdleCallback(load, { timeout: LOAD_WAIT_MS }) : window.setTimeout(load, 200))
  if (document.readyState === 'complete') idle()
  else window.addEventListener('load', idle, { once: true })
}

/** The calls the app makes, each sent at once or queued until the library has loaded. */
export const posthog = {
  capture: (...args: Parameters<PostHog['capture']>): void => run((p) => void p.capture(...args)),
  identify: (...args: Parameters<PostHog['identify']>): void => run((p) => p.identify(...args)),
  reset: (...args: Parameters<PostHog['reset']>): void => run((p) => p.reset(...args)),
  captureException: (...args: Parameters<PostHog['captureException']>): void => run((p) => void p.captureException(...args)),
}
