/*
 * SETTINGS' "PUSH TO THIS DEVICE" SWITCH: whether this device gets pushes, and turning them on or off
 * (the phone app's AlertSettings.tsx push part, through src/session/push.ts).
 *
 * A hook apart from the screen so the phone and desktop settings layouts draw one switch with one
 * state. ON means the server holds a device for this member AND this browser holds a subscription
 * (`currentPush`), never the browser alone: the phone app once showed ON for a device the server
 * never saved, with a test that could only fail.
 *
 * What breaks if changed carelessly: `toggle` must call `turnOnPush` first thing on the tap (an
 * iPhone shows no permission prompt otherwise).
 */
import { useEffect, useState } from 'react'
import type { AlertSettings } from '@/session/alerts'
import { blockedHow, currentPush, pushPlace, turnOffPush, turnOnPush } from '@/session/push'

export type PushSwitch = {
  /** Whether a switch can be drawn at all here; `why` says why not. */
  can: boolean
  on: boolean
  busy: boolean
  /** One line under the switch: what it does, or why it stopped. */
  line: string
  toggle: () => void
}

export function usePushSwitch(settings: AlertSettings | null, reload: () => void): PushSwitch {
  const [state, setState] = useState<'on' | 'off' | 'denied'>('off')
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  const devices = settings?.push.devices ?? null

  useEffect(() => {
    let live = true
    void currentPush(devices).then((s) => live && setState(s))
    return () => {
      live = false
    }
  }, [devices])

  const place = typeof window === 'undefined' ? 'unsupported' : pushPlace()
  if (settings === null) return { can: false, on: false, busy: false, line: '', toggle: () => undefined }
  if (!settings.push.available || settings.push.publicKey === null)
    return { can: false, on: false, busy: false, line: 'Pushes aren’t being sent right now. Alerts are still listed in Activity.', toggle: () => undefined }
  if (place === 'needs-home-screen')
    return { can: false, on: false, busy: false, line: 'On iPhone, add Insidor to your Home Screen (Share, then Add to Home Screen) and open it from there to get pushes.', toggle: () => undefined }
  if (place === 'unsupported') return { can: false, on: false, busy: false, line: 'This browser can’t get pushes. Alerts are still listed in Activity.', toggle: () => undefined }

  const toggle = () => {
    if (busy) return
    setSaid(null)
    if (state === 'on') {
      setBusy(true)
      void turnOffPush().then(() => {
        setBusy(false)
        setState('off')
        reload()
      })
      return
    }
    setBusy(true)
    void turnOnPush(settings.push.publicKey).then((r) => {
      setBusy(false)
      if (r.kind === 'on') {
        setState('on')
        reload()
      } else if (r.kind === 'denied') {
        setState(r.blocked ? 'denied' : 'off')
        if (r.blocked) setSaid(`Notifications are blocked. ${blockedHow()}`)
      } else setSaid(r.line)
    })
  }

  const others = devices === null ? '' : devices > 0 ? ` ${devices === 1 ? '1 device of yours gets' : `${devices} devices of yours get`} them now.` : ''
  const line = said ?? (state === 'denied' ? `Notifications are blocked. ${blockedHow()}` : `Your alerts as pushes on this device.${others}`)
  return { can: state !== 'denied', on: state === 'on', busy, line, toggle }
}
