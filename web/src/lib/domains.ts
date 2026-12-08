/*
 * WHICH HOST THIS IS, AND WHAT THAT MEANS FOR ROUTING: is the page being served as the app, as
 * the marketing site, or as both from one host. Kept in one file so no screen hard-codes a
 * domain: this build is served from a test host today and from the real ones later, and a
 * domain written into the code sends people to a host that may not be ours.
 *
 * The rules, none of which name a domain:
 *
 *   1. A host that starts with `app.` is the app: every path is an app path.
 *   2. A split deployment (marketing on one host, the app on another) is declared at build time
 *      with VITE_APP_ORIGIN, the app's full origin (`https://app.<domain>`). The marketing host
 *      is then that origin's host without its `app.` (and its `www.`): it shows only the landing
 *      page and links out to the app's origin.
 *   3. Any other host serves both: the landing page at `/`, the app under `/app` and the app's
 *      own paths. This is the test host, and what a build with no VITE_APP_ORIGIN does anywhere.
 *
 * ★ WITH NO VITE_APP_ORIGIN, NO HOST IS MARKETING-ONLY. The design hard-coded one domain as the
 * marketing host and another as the app's; on any other host that sent the "Open app" button to
 * a domain this build was not served from. Now the split exists only where it was declared.
 *
 * What breaks if changed carelessly: `resolveTopView` decides whether a path is the landing page
 * or the app on every load and every back/forward (app/App.tsx, app/router.tsx). Treating a
 * combined host as marketing-only makes the app unreachable there.
 */
const DECLARED = ((import.meta.env.VITE_APP_ORIGIN as string | undefined) ?? '').trim().replace(/\/+$/, '')

/** The app's own origin when the deployment is split; null when one host serves everything. */
const APP_ORIGIN: string | null = (() => {
  try {
    const u = new URL(DECLARED)
    return u.hostname.toLowerCase().startsWith('app.') ? u.origin : null
  } catch {
    return null
  }
})()
/** The marketing host that goes with it: the app's host without `app.`. */
const MARKETING_HOST: string | null = APP_ORIGIN === null ? null : new URL(APP_ORIGIN).hostname.toLowerCase().slice('app.'.length)

export function isAppSubdomain(hostname = typeof window === 'undefined' ? '' : window.location.hostname): boolean {
  return hostname.toLowerCase().startsWith('app.')
}

export function isMarketingProductionHost(hostname = typeof window === 'undefined' ? '' : window.location.hostname): boolean {
  const host = hostname.toLowerCase()
  return MARKETING_HOST !== null && (host === MARKETING_HOST || host === `www.${MARKETING_HOST}`)
}

export type TopView =
  | { kind: 'landing' }
  | { kind: 'auth'; mode: 'signup' | 'login' }
  | { kind: 'public-profile'; handle: string }
  | { kind: 'app' }

export function parseExternalProfileHandle(pathname: string): string | null {
  const segs = pathname.replace(/\/+$/, '').split('/').filter(Boolean)
  if (segs.length === 1 && segs[0].startsWith('@') && segs[0].length > 1) {
    return decodeURIComponent(segs[0].slice(1))
  }
  if (segs.length === 2 && segs[0] === 'u' && segs[1].length > 0) {
    return decodeURIComponent(segs[1])
  }
  return null
}

const PLATFORM_PREFIXES = new Set([
  'app',
  'posts',
  'post',
  'coin',
  'narratives',
  'board',
  'watchlist',
  'wallet',
  'portfolio',
  'activity',
  'profile',
  'settings',
])

export function resolveTopView(
  pathname = typeof window === 'undefined' ? '/' : window.location.pathname,
  hostname = typeof window === 'undefined' ? '' : window.location.hostname,
): TopView {
  const handle = parseExternalProfileHandle(pathname)
  if (handle) return { kind: 'public-profile', handle }

  const segs = pathname.replace(/\/+$/, '').split('/').filter(Boolean)
  const first = segs[0]?.toLowerCase()

  if (first === 'login') return { kind: 'auth', mode: 'login' }
  if (first === 'signup') return { kind: 'auth', mode: 'signup' }

  if (isAppSubdomain(hostname)) {
    return { kind: 'app' }
  }

  if (isMarketingProductionHost(hostname)) {
    return { kind: 'landing' }
  }

  if (first && PLATFORM_PREFIXES.has(first)) {
    return { kind: 'app' }
  }

  return { kind: 'landing' }
}

export function getPlatformHref(subpath = ''): { external: boolean; href: string } {
  const clean = subpath.startsWith('/') ? subpath : subpath ? `/${subpath}` : ''
  if (APP_ORIGIN !== null && isMarketingProductionHost()) {
    return { external: true, href: `${APP_ORIGIN}${clean || '/'}` }
  }
  if (isAppSubdomain()) {
    return { external: false, href: clean || '/' }
  }
  if (!clean || clean === '/') {
    return { external: false, href: '/app' }
  }
  return { external: false, href: clean }
}

export function getAppHomePathname(hostname = typeof window === 'undefined' ? '' : window.location.hostname): string {
  return isAppSubdomain(hostname) ? '/' : '/app'
}
