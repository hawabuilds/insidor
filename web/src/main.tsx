import React from 'react'
import ReactDOM from 'react-dom/client'
import { App } from '@/app/App'
import { hydrate } from '@/data/live'
import { keepCode } from '@/session/session'
import { cleanCode } from '@/session/social'
import { SIGN_IN_CONFIGURED } from '@/session/wallet'
import '@/styles/globals.css'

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

const root = ReactDOM.createRoot(document.getElementById('root')!)
const mount = () =>
  root.render(
    <React.StrictMode>
      <App />
      <LaterWallet />
    </React.StrictMode>,
  )
Promise.race([hydrate(window.location.pathname), new Promise((r) => setTimeout(r, 6000))]).then(mount, mount)
