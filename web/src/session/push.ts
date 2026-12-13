/*
 * THIS DEVICE'S PUSH NOTIFICATIONS: whether it can get them, asking for them, and handing the
 * subscription to the alert service. A port of the phone app's own (mobile/src/features/alerts/push.ts
 * and push-ask.ts), step for step, so a member's phone and this site are one list of devices on the
 * same service (services/notify: POST and DELETE /push/subscribe, POST /push/report).
 *
 * Its own file because Settings' switch, the ask card and the launch re-save must run the same steps
 * the same way; the service worker that shows the notifications is public/sw.js.
 *
 * ★ THE PHONE APP'S HARD LESSONS, KEPT (its header says when each was learned):
 *   - permission is asked FIRST, straight from the tap: an iPhone refuses a prompt that isn't
 *   - each stop says WHICH step and the browser's own words, on screen and in the notify log
 *   - the switch is ON only when the server holds a device for this member AND this browser holds a
 *     subscription, never the browser alone
 *   - every launch with permission granted saves the subscription again, so a failed save heals
 *   - a subscription made with another server key is dropped and made again
 *   - the service worker gets a bounded wait, never an endless one
 * ★ ON AN IPHONE, PUSH ONLY REACHES A HOME-SCREEN APP. In a Safari tab it is impossible, so the
 *   answer there is "add to Home Screen first", never a prompt that resolves to nothing.
 *
 * The server's public key comes with the alert settings (GET /prefs `push.publicKey`), as on the
 * phone: no key is built into this site.
 *
 * What breaks if changed carelessly: awaiting anything before `Notification.requestPermission()` in
 * `turnOnPush` makes every iPhone tap fail silently; asking when permission is not "default" spends
 * the device's one prompt on nothing.
 */
import { call } from './social'

export type PushPlace = 'unsupported' | 'needs-home-screen' | 'ready'
export type Permission = 'granted' | 'denied' | 'default' | 'unsupported'
export type PushStep = 'permission' | 'service-worker' | 'subscribe' | 'save'
export type TurnOn = { kind: 'on' } | { kind: 'denied'; blocked: boolean } | { kind: 'failed'; line: string }

const READY_MS = 10_000
const DECLINED_KEY = 'insidor.web.push.declinedAt'
const DECLINE_MS = 30 * 86_400_000

export function standalone(): boolean {
  try {
    return window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
  } catch {
    return false
  }
}

function iosSafari(): boolean {
  const ua = navigator.userAgent
  const ios = /iPad|iPhone|iPod/.test(ua) || (ua.includes('Mac') && 'ontouchend' in document)
  return ios && /WebKit/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua)
}

export function pushPlace(): PushPlace {
  if (iosSafari() && !standalone()) return 'needs-home-screen'
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported'
  return 'ready'
}

export function permission(): Permission {
  return 'Notification' in window ? (Notification.permission as Permission) : 'unsupported'
}

/** A short name for this device and how Insidor is open on it. Never the full user agent. */
export function deviceLabel(): string {
  const ua = navigator.userAgent
  const kind = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) || (ua.includes('Mac') && 'ontouchend' in document) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'Browser'
  return `${kind} ${standalone() ? 'home-screen web app' : 'web browser'}`
}

const keyBytes = (base64url: string): Uint8Array => {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4)
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(raw, (c) => c.charCodeAt(0))
}

const sameKey = (a: ArrayBuffer | null | undefined, b: Uint8Array): boolean => {
  if (a === null || a === undefined) return true /* the browser does not say: trust it */
  const x = new Uint8Array(a)
  return x.length === b.length && x.every((v, i) => v === b[i])
}

const words = (e: unknown): string => (e instanceof Error ? `${e.name}: ${e.message}` : String(e)).slice(0, 200)

async function registration(): Promise<ServiceWorkerRegistration> {
  const reg = (await navigator.serviceWorker.getRegistration('/')) ?? (await navigator.serviceWorker.register('/sw.js', { scope: '/' }))
  /* `ready` never settles when no worker can activate; a bounded wait says so instead of hanging. */
  await Promise.race([
    navigator.serviceWorker.ready,
    new Promise((_, reject) => setTimeout(() => reject(new Error('the service worker did not start within 10 seconds')), READY_MS)),
  ])
  return reg
}

async function subscription(reg: ServiceWorkerRegistration, publicKey: string): Promise<PushSubscription> {
  const key = keyBytes(publicKey)
  const had = await reg.pushManager.getSubscription()
  if (had !== null && sameKey(had.options?.applicationServerKey, key)) return had
  if (had !== null) await had.unsubscribe().catch(() => undefined)
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key as BufferSource })
}

async function save(sub: PushSubscription): Promise<void> {
  const json = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } }
  if (json.endpoint === undefined || json.keys?.p256dh === undefined || json.keys.auth === undefined) throw new Error('the browser gave a subscription without its keys')
  await call('notify', 'POST', '/push/subscribe', { endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth }, device: deviceLabel() })
}

/** Tell the alert service where turning push on stopped (it logs one line; nothing is stored). */
function report(step: PushStep, error: string): void {
  void call('notify', 'POST', '/push/report', { step, error, permission: permission(), standalone: standalone(), device: deviceLabel() }).catch(() => undefined)
}

/**
 * A test push to the member's own devices (POST /push/test, the phone app's same button): every device
 * of theirs gets "Test / Notifications are working." `why` is the service's reason when none was sent.
 * Seeing it reach Google or Apple but not the screen means the computer itself hides it (its own
 * notification settings for the browser, or Focus), which no step here can fix.
 */
export async function sendTestPush(): Promise<{ sent: number; devices: number; why: string | null }> {
  const o = (await call('notify', 'POST', '/push/test')) as Record<string, unknown> | null
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
  return { sent: n(o?.sent), devices: n(o?.devices), why: typeof o?.why === 'string' ? o.why : null }
}

/** `on` only when this browser holds a subscription AND the server holds a device for this member. */
export async function currentPush(serverDevices: number | null): Promise<'on' | 'off' | 'denied'> {
  if (pushPlace() !== 'ready') return 'off'
  if (Notification.permission === 'denied') return 'denied'
  if (Notification.permission !== 'granted' || !serverDevices) return 'off'
  const reg = await navigator.serviceWorker.getRegistration('/')
  return (await reg?.pushManager.getSubscription()) ? 'on' : 'off'
}

export const STEP_WORDS: Readonly<Record<PushStep, string>> = {
  permission: 'asking for permission',
  'service-worker': 'starting the app’s background worker',
  subscribe: 'getting an address from the device’s push service',
  save: 'saving this device on our server',
}

/** From the tap, with nothing awaited before the permission prompt (see the header). */
export async function turnOnPush(publicKey: string | null): Promise<TurnOn> {
  if (publicKey === null) return { kind: 'failed', line: 'The server has no push key.' }
  let asked: NotificationPermission
  try {
    asked = await Notification.requestPermission()
  } catch (e) {
    report('permission', words(e))
    return { kind: 'failed', line: `Stopped at ${STEP_WORDS.permission}: ${words(e)}` }
  }
  if (asked !== 'granted') {
    report('permission', `answered ${asked}`)
    return { kind: 'denied', blocked: permission() === 'denied' }
  }
  let step: PushStep = 'service-worker'
  try {
    const reg = await registration()
    step = 'subscribe'
    const sub = await subscription(reg, publicKey)
    step = 'save'
    await save(sub)
    return { kind: 'on' }
  } catch (e) {
    report(step, words(e))
    return { kind: 'failed', line: `Stopped at ${STEP_WORDS[step]}: ${words(e)}` }
  }
}

/** Signed in, on every launch: with permission already granted, the subscription is made sure of and saved again. No prompt. */
export async function resavePush(publicKey: string | null): Promise<void> {
  if (publicKey === null || pushPlace() !== 'ready' || Notification.permission !== 'granted') return
  let step: PushStep = 'service-worker'
  try {
    const reg = await registration()
    step = 'subscribe'
    const sub = await subscription(reg, publicKey)
    step = 'save'
    await save(sub)
  } catch (e) {
    report(step, `on launch: ${words(e)}`)
  }
}

export async function turnOffPush(): Promise<void> {
  const reg = await navigator.serviceWorker.getRegistration('/')
  const sub = await reg?.pushManager.getSubscription()
  if (sub) {
    await call('notify', 'DELETE', '/push/subscribe', { endpoint: sub.endpoint }).catch(() => undefined)
    await sub.unsubscribe()
  }
}

/** How to undo a block, which only the device's own settings can do. */
export function blockedHow(): string {
  return standalone() ? 'On iPhone: Settings, Notifications, Insidor, then Allow Notifications. Then come back here.' : 'Allow notifications for this site in your browser settings, then come back here.'
}

/* ── whether to ask (the phone's push-ask.ts) ────────────────────── */

export type PushAskKind = 'none' | 'allow' | 'home-screen'

/** Only signed in, only where a subscription can really be made, never after an answer, and "Not now" holds for 30 days. */
export function pushAsk(input: { signedIn: boolean; serverPush: boolean; now: number }): PushAskKind {
  if (!input.signedIn || !input.serverPush) return 'none'
  const at = declinedAt()
  if (at !== null && input.now - at < DECLINE_MS) return 'none'
  const place = pushPlace()
  if (place === 'unsupported') return 'none'
  if (place === 'needs-home-screen') return 'home-screen'
  return permission() === 'default' ? 'allow' : 'none'
}

function declinedAt(): number | null {
  try {
    const at = Number(window.localStorage.getItem(DECLINED_KEY) ?? NaN)
    return Number.isFinite(at) ? at : null
  } catch {
    return null
  }
}

export function markDeclined(): void {
  try {
    window.localStorage.setItem(DECLINED_KEY, String(Date.now()))
  } catch {
    /* Private mode: "Not now" lasts for this visit only. */
  }
}
