/*
 * THE MEMBER'S ALERTS, AS THIS APP READS THEM: the notification list, how many are unread,
 * marking them read, and the alert settings. The alert service's own routes (the repository's
 * services/notify/src/routes.ts), the same ones the phone app calls
 * (mobile/src/shared/api/people.ts); this is the web UI's copy of that client, decoded field by
 * field so a changed reply shows as a missing value, never as a crash.
 *
 *   GET  /alerts?list=notifications[&cursor]   one page, newest first, with `bell` (every unread)
 *   GET  /alerts/unread                        { unread }: the bell's count, cheap, asked every 10 s
 *   POST /alerts/seen                          everything up to now is read
 *   GET  /prefs      PUT /prefs { prefs }      the alert settings, saved as the service normalises them
 *
 * ★ EMPTY AND COULD-NOT-READ ARE DIFFERENT ANSWERS. `ready` with no rows is "nothing yet";
 * `failed` is "we could not ask", and the screens say so with a retry. A list already read stays
 * on screen when a later read fails (`refreshFailed`), rather than vanishing into an empty state.
 * The unread count is null until the service has said a number: the bell then shows no dot, which
 * claims nothing, instead of a 0 we never read.
 *
 * ★ THE SERVICE KEEPS ONE LINE BETWEEN READ AND UNREAD, NOT A MARK PER ROW (people.alert_seen).
 * So there is "mark all read" and no per-row read/unread, and no undo: a row cannot be made
 * unread again, and a control that pretended to would be decoration.
 *
 * ★ THE LIST IS THE HEAVY READ, THE COUNT THE LIGHT ONE. Every `ASK_AGAIN_MS`, while the tab is
 * visible, only the count is asked; the list is read again when the count moved or a screen asks.
 * Polling the list itself would put a page of joins on the database per open tab.
 *
 * ★ NEVER BEHIND THE PHONE (the owner, 2026-12-13: $MISO's push reached her phone before the bell
 * on her desktop). The count was asked once a minute, so the bell could trail the phone by up to
 * 60 s. It is asked every 10 s now, and a push this browser receives itself (public/sw.js posts
 * `insidor-alert` to open tabs) reads the list at once.
 *
 * ★ SETTINGS ARE SENT BACK WHOLE. The service stores the object it is given, normalised. What
 * this app does not show (quiet hours, the hourly limit, the multiples) is kept exactly as read
 * and returned untouched, so a switch flipped here never resets something set on the phone.
 *
 * What breaks if changed carelessly: asking before the sign-in is `connected` sends no token and
 * reads as a failure for a member who is merely still loading; and dropping `raw` from a save
 * wipes the member's quiet hours.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { keepValue, keptValue } from '@/data/live/kept'
import { session } from './session'
import { COULD_NOT_ASK, SocialError, call } from './social'
import { CUES, type Cue } from './alertCues'

const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {})
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
const https = (v: unknown): string | null => (typeof v === 'string' && v.startsWith('https://') ? v : null)
const count = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null)

/** Why a call failed, in words for a toast: the service's own reason, or that it could not be asked. */
export const whyNot = (e: unknown): string => (e instanceof SocialError ? e.message : COULD_NOT_ASK)

/* ── the list ─────────────────────────────────────────────────────── */

/** Where a row leads, read from the link the service wrote for the phone app (`/#/post/…`). */
export type AlertTarget =
  | { kind: 'post'; id: string }
  | { kind: 'coin'; id: string }
  | { kind: 'narrative'; id: string }
  | { kind: 'person'; handle: string }
  | null

export type Alert = {
  id: string
  kind: string
  title: string
  body: string
  /** When it was sent, ms. */
  at: number
  unread: boolean
  /** The face for the row: the person's or the poster's picture. */
  picture: string | null
  /** Our stored copy of a poster's picture, tried before `picture`. */
  pictureFile: string | null
  /** The coin the row is about, by address. */
  coin: string | null
  target: AlertTarget
  /** The owner's laptop sound for it (services/notify sound-cue.ts, session/alertSounds.ts); null is silence. */
  cue: Cue | null
}

const part = (s: string | undefined): string | null => {
  if (s === undefined) return null
  try {
    return decodeURIComponent(s)
  } catch {
    return null
  }
}

export function targetOf(href: string, coin: string | null): AlertTarget {
  const m = /#\/(post|story|token|u)\/([^/?#]+)/.exec(href)
  const id = m === null ? null : part(m[2])
  if (m !== null && id !== null) {
    if (m[1] === 'post') return { kind: 'post', id }
    if (m[1] === 'story') return { kind: 'narrative', id }
    if (m[1] === 'u') return { kind: 'person', handle: id }
    const address = id.startsWith('solana:') ? id.slice('solana:'.length) : id
    if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) return { kind: 'coin', id: address }
  }
  return coin === null ? null : { kind: 'coin', id: coin }
}

function alertOf(v: unknown): Alert | null {
  const o = obj(v)
  const id = typeof o.id === 'number' || typeof o.id === 'string' ? String(o.id) : null
  const at = typeof o.at === 'number' && Number.isFinite(o.at) ? o.at : null
  const title = str(o.title)
  if (id === null || at === null || title === null) return null
  const coin = str(o.coin)
  const file = str(o.pictureFile)
  return {
    id,
    kind: str(o.kind) ?? '',
    title,
    body: typeof o.body === 'string' ? o.body : '',
    at,
    unread: o.unread === true,
    picture: https(o.picture),
    pictureFile: file !== null && /^[0-9a-f]{32}$/.test(file) ? file : null,
    coin,
    target: targetOf(typeof o.href === 'string' ? o.href : '', coin),
    cue: typeof o.cue === 'string' && (CUES as readonly string[]).includes(o.cue) ? (o.cue as Cue) : null,
  }
}

type Page = { alerts: Alert[]; unread: number | null; cursor: string | null; sounds: boolean }

async function fetchPage(cursor: string | null): Promise<Page> {
  const q = new URLSearchParams({ list: 'notifications' })
  if (cursor !== null) q.set('cursor', cursor)
  const o = obj(await call('notify', 'GET', `/alerts?${q.toString()}`))
  if (!Array.isArray(o.alerts)) throw new SocialError(502, COULD_NOT_ASK)
  return {
    alerts: o.alerts.flatMap((a) => alertOf(a) ?? []),
    /* `bell` is every unread notification; a service from before paging sends only this page's. */
    unread: count(o.bell) ?? count(o.unread),
    cursor: str(o.cursor),
    sounds: o.sounds === true,
  }
}

const fetchUnread = async (): Promise<number | null> => count(obj(await call('notify', 'GET', '/alerts/unread')).unread)

export type Inbox = {
  /** `off`: nobody signed in. `failed`: the list has never been read and the last try did not answer. */
  state: 'off' | 'loading' | 'ready' | 'failed'
  alerts: Alert[]
  /** Every unread notification; null until the service has said a number. */
  unread: number | null
  /** The service plays alert sounds for this account (the owner's alone, services/notify sound-cue.ts). */
  sounds: boolean
  /** The list on screen is from an earlier read; the latest one did not answer. */
  refreshFailed: boolean
  /** Whether there are older rows to ask for, and how the last ask for them went. */
  more: 'none' | 'idle' | 'loading' | 'failed'
}

const OFF: Inbox = { state: 'off', alerts: [], unread: null, sounds: false, refreshFailed: false, more: 'none' }
/** How often the bell's count is asked while the tab is visible: the most the bell may trail a phone push. */
const ASK_AGAIN_MS = 10_000

let inbox: Inbox = OFF
let cursor: string | null = null
/** Which account the inbox is for, so one person's alerts are never shown to the next. */
let account: string | null = null
let run = 0
let lastAsked = 0
/** Keep checking while the tab is hidden: the owner's alert sounds need it (session/alertSounds.ts). */
let background = false
const listeners = new Set<() => void>()

function set(next: Partial<Inbox>) {
  inbox = { ...inbox, ...next }
  for (const l of [...listeners]) l()
}

async function load() {
  const mine = run
  if (inbox.state !== 'ready') set({ state: 'loading' })
  lastAsked = Date.now()
  try {
    const page = await fetchPage(null)
    if (mine !== run) return
    cursor = page.cursor
    set({ state: 'ready', alerts: page.alerts, unread: page.unread ?? inbox.unread, sounds: page.sounds, refreshFailed: false, more: page.cursor === null ? 'none' : 'idle' })
    if (account !== null) keepValue(`inbox:${account}`, { alerts: page.alerts, unread: inbox.unread, cursor })
  } catch {
    if (mine !== run) return
    set(inbox.state === 'ready' ? { refreshFailed: true } : { state: 'failed' })
  }
}

/** The regular check: the count alone, and the list only when the count moved or was never read. */
async function check() {
  if (account === null || inbox.state === 'loading' || (document.visibilityState !== 'visible' && !background)) return
  if (inbox.state !== 'ready' || inbox.refreshFailed) return load()
  const mine = run
  lastAsked = Date.now()
  try {
    const n = await fetchUnread()
    if (mine !== run || n === null) return
    if (n !== inbox.unread) await load()
  } catch {
    /* The count stays as last read; the next check asks again. */
  }
}

/*
 * ★ THE LAST LIST, AT ONCE, FOR THE SAME ACCOUNT (the owner, 2026-12-11: "loading information
 * instantly"). The first page as last read is kept in this browser under the account it belongs to
 * (data/live/kept.ts) and drawn as soon as the session says who is coming back (`readAs`), before the
 * sign-in is back and can ask; the real read replaces it then. Another account never sees it.
 */
let shownFor: string | null = null
function keptInbox(who: string): Inbox | null {
  const o = obj(keptValue(`inbox:${who}`)?.body)
  if (!Array.isArray(o.alerts)) return null
  cursor = str(o.cursor)
  return { state: 'ready', alerts: o.alerts.flatMap((a) => (alertOf(a) === null ? [] : [a as Alert])), unread: count(o.unread), sounds: false, refreshFailed: false, more: cursor === null ? 'none' : 'idle' }
}

function onSession() {
  const s = session.get()
  /* Only once the sign-in is truly back: a member shown as in while it loads has no token to send yet. */
  const who = s.gate === 'member' && s.wallet.kind === 'connected' ? s.address : null
  const shown = s.gate === 'member' ? s.readAs : null
  if (who === account && shown === shownFor) return
  if (shown !== shownFor) {
    shownFor = shown
    run++
    cursor = null
    inbox = (shown === null ? null : keptInbox(shown)) ?? OFF
    set({})
  }
  if (who === account) return
  account = who
  if (who !== null) void load()
}

session.subscribe(onSession)
onSession()

if (typeof window !== 'undefined') {
  window.setInterval(() => void check(), ASK_AGAIN_MS)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastAsked >= ASK_AGAIN_MS) void check()
  })
  /* A push this browser received (public/sw.js): the alert is already written, so read the list now. */
  navigator.serviceWorker?.addEventListener('message', (e: MessageEvent) => {
    if ((e.data as { type?: unknown } | null)?.type !== 'insidor-alert' || account === null || inbox.state === 'loading') return
    void load()
  })
}

export const alerts = {
  get: () => inbox,
  /** The account the inbox is read for, null when signed out. */
  account: () => account,
  /** Whether the count is asked while the tab is hidden (Chrome slows a hidden tab's timer to about once a minute; a push to this browser still reads at once). */
  listenInBackground(on: boolean) {
    background = on
  },
  subscribe(l: () => void) {
    listeners.add(l)
    return () => void listeners.delete(l)
  },
  /** Read the list again now (a retry, or the panel opening). */
  reload() {
    if (account !== null) void load()
  },
  /** The next, older page. */
  async older() {
    if (account === null || cursor === null || inbox.more === 'loading') return
    const mine = run
    set({ more: 'loading' })
    try {
      const page = await fetchPage(cursor)
      if (mine !== run) return
      cursor = page.cursor
      const have = new Set(inbox.alerts.map((a) => a.id))
      set({ alerts: [...inbox.alerts, ...page.alerts.filter((a) => !have.has(a.id))], more: page.cursor === null ? 'none' : 'idle' })
    } catch {
      if (mine === run) set({ more: 'failed' })
    }
  },
  /**
   * Everything up to now is read. Shown at once and put back if the service refuses; resolves to
   * null when it agreed, else the reason. There is no undo: the service cannot un-read.
   */
  async markAllRead(): Promise<string | null> {
    if (account === null) return 'Sign in first.'
    const mine = run
    const before = { alerts: inbox.alerts, unread: inbox.unread }
    set({ alerts: inbox.alerts.map((a) => (a.unread ? { ...a, unread: false } : a)), unread: 0 })
    try {
      await call('notify', 'POST', '/alerts/seen')
      return null
    } catch (e) {
      if (mine === run) set(before)
      return whyNot(e)
    }
  },
}

export const useInbox = (): Inbox => useSyncExternalStore(alerts.subscribe, alerts.get)

/* ── settings ─────────────────────────────────────────────────────── */

export type AlertSettings = {
  muted: boolean
  /** Each of the service's switches by its own name; a name it did not send is absent, never assumed. */
  on: Record<string, boolean>
  /** Whether the service sends pushes at all, how many of this member's devices it holds, and its public key for subscribing (src/session/push.ts). */
  push: { available: boolean; devices: number | null; publicKey: string | null }
  /** The prefs object exactly as read, sent back whole on a save. */
  raw: Record<string, unknown>
}

function settingsOf(v: unknown): AlertSettings {
  const o = obj(v)
  const raw = obj(o.prefs)
  if (typeof raw.on !== 'object' || raw.on === null) throw new SocialError(502, COULD_NOT_ASK)
  const on: Record<string, boolean> = {}
  for (const [k, x] of Object.entries(obj(raw.on))) if (typeof x === 'boolean') on[k] = x
  const push = obj(o.push)
  return { muted: raw.muted === true, on, push: { available: push.on === true && push.configured === true, devices: count(push.devices), publicKey: typeof push.publicKey === 'string' && push.publicKey !== '' ? push.publicKey : null }, raw }
}

export const fetchAlertSettings = async () => settingsOf(await call('notify', 'GET', '/prefs'))
const saveAlertSettings = async (s: AlertSettings, change: { muted?: boolean; on?: Record<string, boolean> }) =>
  settingsOf(await call('notify', 'PUT', '/prefs', { prefs: { ...s.raw, muted: change.muted ?? s.muted, on: { ...obj(s.raw.on), ...(change.on ?? {}) } } }))

export type AlertSettingsLoad =
  | { state: 'loading' }
  | { state: 'failed' }
  | { state: 'ready'; value: AlertSettings }

/**
 * The settings screen's hold on the alert settings: read when `on` (a member is on the screen),
 * a change shown at once and replaced by what the service stored, or taken back with its reason.
 */
export function useAlertSettings(on: boolean): {
  load: AlertSettingsLoad
  retry: () => void
  /** Resolves to null when saved, else why it was not. */
  change: (c: { muted?: boolean; on?: Record<string, boolean> }) => Promise<string | null>
} {
  const [load, setLoad] = useState<AlertSettingsLoad>({ state: 'loading' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!on) return
    let live = true
    setLoad((l) => (l.state === 'ready' ? l : { state: 'loading' }))
    fetchAlertSettings().then(
      (value) => live && setLoad({ state: 'ready', value }),
      () => live && setLoad((l) => (l.state === 'ready' ? l : { state: 'failed' })),
    )
    return () => {
      live = false
    }
  }, [on, attempt])
  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  const change = useCallback(
    async (c: { muted?: boolean; on?: Record<string, boolean> }) => {
      if (load.state !== 'ready') return COULD_NOT_ASK
      const before = load.value
      setLoad({ state: 'ready', value: { ...before, muted: c.muted ?? before.muted, on: { ...before.on, ...(c.on ?? {}) } } })
      try {
        setLoad({ state: 'ready', value: await saveAlertSettings(before, c) })
        return null
      } catch (e) {
        setLoad({ state: 'ready', value: before })
        return whyNot(e)
      }
    },
    [load],
  )
  return { load, retry, change }
}
