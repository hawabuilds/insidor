/*
 * THE OWNER'S ALERT SOUNDS: a meme clip on her laptop when a coin alert lands, one clip per kind of alert, so she
 * hears from across the room what happened (the owner, 2026-12-13: "loud… meme worthy… get me to the keyboard").
 * Which kind an alert is comes from the alert service (services/notify sound-cue.ts, the row's `cue`); the clips
 * are the ones she chose, in public/sounds/alerts:
 *
 *   new       "There he is"                          a coin found for a post
 *   headsup   "It's getting closer"                  a second coin of the same name is catching up
 *   switch    "There's a new king" (CaseOh)          it just passed the first
 *   comeback  "Guess who's back" (Eminem)            an older coin we called is running again
 *   elon      "This is Elon Musk"                    Elon posted (every other key account is silent)
 *   trump     "Get down, Mr President"               Trump posted
 *   maker     "Mine!" (Finding Nemo)                 the poster posted the coin's address themself
 *
 * ★ OWNER ONLY, DESKTOP ONLY. These are other people's clips: fine on her own laptop, never shipped to members.
 * Whose account hears them is the alert service's word (`sounds` on GET /alerts: both of her accounts, by wallet),
 * not the X-handle owner check, which her @hawa account fails.
 * A phone always plays its own notification sound, so there is nothing to do there.
 *
 * ★ NOTHING OLD PLAYS. The alerts already listed when this tab first reads them are marked heard, and only a row
 * sent after the page opened and in the last two minutes plays (so opening the laptop never replays the night). Several at once play one clip, the newest's. Two open tabs never both play: the
 * played ids are kept in this browser (localStorage) and the first tab to claim one plays it.
 *
 * ★ A BROWSER WILL NOT PLAY SOUND BEFORE A CLICK. Chrome usually lets a site she uses every day play, but not
 * always; when it refuses, one toast asks for a click and the clip plays on it (if it is still under a minute old).
 *
 * What breaks if changed carelessly: dropping the first-read seeding replays every unread alert at once; and
 * playing clips past `MAX_MS` lets the 17-second Eminem song run on.
 */
import { toast } from 'sonner'
import type { Cue } from './alertCues'
import { alerts, type Alert } from './alerts'


/** The longest a clip plays: the owner heard them on a board that stopped each at five seconds. */
const MAX_MS = 5_000
const FADE_MS = 400
/** A clip waiting for her click is dropped when older than this. */
const PENDING_MS = 60_000
const ON_KEY = 'insidor.web.alertSounds.on'
const PLAYED_KEY = 'insidor.web.alertSounds.played'
const DESKTOP = '(min-width: 1024px)'
/** Only an alert sent after this page opened, and in the last two minutes, may play. */
const BOOT = Date.now()
const FRESH_MS = 120_000

let seededFor: string | null = null
const heard = new Set<string>()
let pending: { cue: Cue; at: number } | null = null
let askedForClick = false
let playing: HTMLAudioElement | null = null

export function soundsOn(): boolean {
  try {
    return localStorage.getItem(ON_KEY) !== 'off'
  } catch {
    return true
  }
}
export function setSoundsOn(on: boolean): void {
  try {
    localStorage.setItem(ON_KEY, on ? 'on' : 'off')
  } catch {
    /* Private mode: the switch holds for this page only. */
  }
  alerts.listenInBackground(active())
}

const active = () => alerts.get().sounds && soundsOn() && typeof window !== 'undefined' && window.matchMedia(DESKTOP).matches

/** Whether this tab may play the alert: the first tab to write its id wins. */
function claim(id: string): boolean {
  try {
    const list: string[] = JSON.parse(localStorage.getItem(PLAYED_KEY) ?? '[]')
    if (list.includes(id)) return false
    localStorage.setItem(PLAYED_KEY, JSON.stringify([...list.slice(-49), id]))
    return true
  } catch {
    return true
  }
}

/** Play one clip, stopped with a short fade at `MAX_MS`. Resolves false when the browser refused it. */
export async function playCue(cue: Cue): Promise<boolean> {
  playing?.pause()
  const a = new Audio(`/sounds/alerts/${cue}.mp3`)
  playing = a
  try {
    await a.play()
  } catch {
    return false
  }
  window.setTimeout(() => {
    const step = 50
    const timer = window.setInterval(() => {
      a.volume = Math.max(0, a.volume - step / FADE_MS)
      if (a.volume <= 0) {
        a.pause()
        window.clearInterval(timer)
      }
    }, step)
  }, MAX_MS - FADE_MS)
  return true
}

function onClickAfterRefusal() {
  window.removeEventListener('pointerdown', onClickAfterRefusal, true)
  askedForClick = false
  const p = pending
  pending = null
  if (p !== null && Date.now() - p.at < PENDING_MS) void playCue(p.cue)
}

async function sound(cue: Cue) {
  if (await playCue(cue)) return
  pending = { cue, at: Date.now() }
  if (askedForClick) return
  askedForClick = true
  window.addEventListener('pointerdown', onClickAfterRefusal, true)
  toast('Click anywhere to hear alert sounds', { description: 'The browser holds sound back until you click once on this page.' })
}

function onAlerts() {
  const box = alerts.get()
  alerts.listenInBackground(active())
  if (box.state !== 'ready') return
  const who = alerts.account()
  if (who !== seededFor) {
    /* First read for this account: everything already listed counts as heard. */
    seededFor = who
    heard.clear()
    for (const a of box.alerts) heard.add(a.id)
    return
  }
  const fresh: Alert[] = box.alerts.filter((a) => !heard.has(a.id))
  for (const a of fresh) heard.add(a.id)
  if (!active()) return
  const now = Date.now()
  const loud = fresh
    .filter((a) => typeof a.cue === 'string' && a.at >= BOOT - 5_000 && now - a.at < FRESH_MS)
    .sort((x, y) => y.at - x.at)[0]
  if (loud === undefined || typeof loud.cue !== 'string' || !claim(loud.id)) return
  void sound(loud.cue)
}

if (typeof window !== 'undefined') alerts.subscribe(onAlerts)

