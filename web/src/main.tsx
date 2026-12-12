import React from 'react'
import ReactDOM from 'react-dom/client'
import { App } from '@/app/App'
import { hydrate, hydrateKept } from '@/data/live'
import { startPrefetch } from '@/lib/prefetch'
import { keepCode } from '@/session/session'
import { cleanCode } from '@/session/social'
import { SIGN_IN_CONFIGURED } from '@/session/wallet'
import '@/styles/globals.css'

/*
 * ARRIVING FROM THE OLD APP (insidor.app before 2026-12-09). Its links are hash routes ("/#/post/x:1",
 * "/#/token/solana:<mint>", "/#/story/<id>", "/#/alerts"), in notifications already delivered and in
 * shared links; they become this app's paths, as public/sw.js maps them. And a home-screen app
 * installed from the old app opens at "/", which is now the landing page: an installed app opens the
 * app instead. Both happen before the first render, so nothing flashes.
 */
{
  const { pathname, hash } = window.location
  if (hash.startsWith('#/')) {
    const parts = hash.slice(2).split('?')[0].split('/').filter(Boolean)
    let id = ''
    try {
      id = parts[1] === undefined ? '' : decodeURIComponent(parts[1])
    } catch {
      id = ''
    }
    const ok = /^[A-Za-z0-9:_.-]+$/.test(id)
    const to =
      ok && parts[0] === 'post' ? `/post/${id}` : ok && parts[0] === 'token' ? `/coin/${id.replace(/^solana:/, '')}` : ok && parts[0] === 'story' ? `/narratives/${id}` : '/activity'
    window.history.replaceState(null, '', to)
  } else if (pathname === '/') {
    const installed = window.matchMedia?.('(display-mode: standalone)').matches || Boolean((navigator as Navigator & { standalone?: boolean }).standalone)
    if (installed) window.history.replaceState(null, '', '/app')
  }
}
import { ensureCoin, ensureNarrative, ensurePost } from '@/data/live'

/*
 * PUSH NOTIFICATIONS' SERVICE WORKER (public/sw.js), registered in production builds only: in dev it
 * would sit between Vite and the page. Registering asks nothing; subscribing is src/session/push.ts.
 * A tapped notification with the app already open arrives as { type: 'insidor-open', path }: the
 * post, coin or narrative is read first (the router only knows what is loaded), then the address
 * moves and the router follows, exactly as Back and Forward do.
 */
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((e: unknown) => console.warn('service worker registration failed', e))
  })
  navigator.serviceWorker.addEventListener('message', (event: MessageEvent) => {
    const d = event.data as { type?: unknown; path?: unknown } | null
    if (d?.type !== 'insidor-open' || typeof d.path !== 'string' || !d.path.startsWith('/')) return
    const path = d.path
    const [kind, raw] = path.split('/').filter(Boolean)
    const id = raw === undefined ? '' : decodeURIComponent(raw)
    const loaded = kind === 'post' ? ensurePost(id) : kind === 'coin' ? ensureCoin(id) : kind === 'narratives' ? ensureNarrative(id) : Promise.resolve()
    void loaded.catch(() => undefined).then(() => {
      window.history.pushState(null, '', path)
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
  })
}

/* iPhone Safari pinches to zoom whatever the viewport says; its own gesture events are the only
   way to stop it. Behaving like an app is the owner's call (2026-12-08); see index.html. */
for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(type, (e) => e.preventDefault(), { passive: false })
}

if (typeof CanvasRenderingContext2D !== 'undefined') {
  const desc = Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, 'font')
  if (desc?.set && desc.get) {
    Object.defineProperty(CanvasRenderingContext2D.prototype, 'font', {
      configurable: true,
      get() {
        return desc.get!.call(this)
      },
      set(val: string) {
        const normalized =
          typeof val === 'string' && !val.includes('Suisse Intl')
            ? val.replace(/(["']?SF Mono["']?|Menlo|Monaco|["']?Cascadia Code["']?|monospace|-apple-system|BlinkMacSystemFont|["']?Segoe UI["']?|system-ui|Helvetica|Arial|sans-serif)(\s*,\s*(["']?SF Mono["']?|Menlo|Monaco|["']?Cascadia Code["']?|monospace|-apple-system|BlinkMacSystemFont|["']?Segoe UI["']?|system-ui|Helvetica|Arial|sans-serif))*/g, '"Suisse Intl", sans-serif')
            : val
        desc.set!.call(this, normalized)
      },
    })
  }
}

/* The router looks posts, coins and narratives up while rendering, so the live lists are read
   once before the first render. A failed read still renders: the screens then say what is
   missing instead of the page staying blank. Capped so a slow network never holds the page. */
/* An invite link (/i/CODE): the code is kept for after sign-in and the address becomes the
   sign-up page, so the person lands where the code is used and a reload does not ask again. */
const invite = /^\/i\/([^/]+)\/?$/.exec(window.location.pathname)
if (invite) {
  let code: string | null = null
  try {
    code = cleanCode(decodeURIComponent(invite[1]))
  } catch {
    code = null
  }
  if (code !== null) keepCode(code)
  window.history.replaceState(null, '', '/signup')
}

/*
 * The sign-in provider's SDK is most of the app's weight and no public screen needs it to draw,
 * so it is loaded beside the app once the first screen is up. It is loaded at once on the
 * sign-in pages and when the provider's page has just sent the person back here, where waiting
 * would only delay the thing they came for.
 */
const WalletVendor = React.lazy(() => import('@/session/WalletVendor'))
const NEEDED_NOW = /^\/(login|signup)\b/.test(window.location.pathname) || /[?&]privy_oauth_/.test(window.location.search)

function LaterWallet() {
  const [go, setGo] = React.useState(NEEDED_NOW)
  React.useEffect(() => {
    if (go) return
    const t = window.setTimeout(() => setGo(true), 1200)
    return () => window.clearTimeout(t)
  }, [go])
  if (!SIGN_IN_CONFIGURED || !go) return null
  return (
    <React.Suspense fallback={null}>
      <WalletVendor />
    </React.Suspense>
  )
}

/* Pages read while the pointer is on its way to them (lib/prefetch.ts). */
startPrefetch()

const root = ReactDOM.createRoot(document.getElementById('root')!)
const mount = () =>
  root.render(
    <React.StrictMode>
      <App />
      <LaterWallet />
    </React.StrictMode>,
  )
/* At most 3 s before the first screen: a slow read service fills the lists in as they arrive rather than holding a blank page (the owner, 2026-12-09: slow loads).
   ★ A browser that opened the app before opens at once on what it last showed (store.ts `hydrateKept`),
   and the real reads fill it in behind: "loading information instantly as if it was already there"
   (the owner, 2026-12-11). Only a first open, or one with nothing kept, waits on the network. */
void hydrateKept(window.location.pathname).then(
  (drawn) => {
    if (drawn) {
      mount()
      void hydrate(window.location.pathname).catch(() => {})
    } else Promise.race([hydrate(window.location.pathname), new Promise((r) => setTimeout(r, 3000))]).then(mount, mount)
  },
  () => Promise.race([hydrate(window.location.pathname), new Promise((r) => setTimeout(r, 3000))]).then(mount, mount),
)
