/*
 * "TURN ON NOTIFICATIONS": the ask shown to a signed-in member once, after sign-in, where this device
 * can really get pushes (the phone app's PushAsk.tsx, in this app's card). Also, unseen, the launch
 * re-save: with permission already granted, the subscription is saved again on every launch so a
 * save that failed once heals itself (src/session/push.ts `resavePush`).
 *
 * Its own component because both shells draw it (above the phone's tab bar, bottom left on desktop)
 * and the rules for when to ask must be one rule: signed in, the server sends pushes, permission not
 * yet answered, "Not now" honoured for thirty days.
 *
 * ★ ON AN IPHONE IN A SAFARI TAB IT ASKS NOTHING. Push is impossible there until the app is on the
 *   Home Screen, and the Add to Home Screen bar (layout/InstallPrompt.tsx) already says how; a second
 *   card saying the same would be noise.
 *
 * What breaks if changed carelessly: the tap handler must call `turnOnPush` before awaiting anything,
 * or an iPhone never shows the permission prompt.
 */
import { useEffect, useState } from 'react'
import { BellRing, X } from 'lucide-react'
import { Button, IconButton } from '@/components/ui/Button'
import { Squircle } from '@/components/ui/Squircle'
import { fetchAlertSettings } from '@/session/alerts'
import { blockedHow, markDeclined, pushAsk, resavePush, turnOnPush } from '@/session/push'
import { useSession } from '@/session/session'

export function PushAsk({ className = '' }: { className?: string }) {
  const signedIn = useSession().gate === 'member'
  const [key, setKey] = useState<string | null | undefined>(undefined)
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<string | null>(null)

  useEffect(() => {
    if (!signedIn) return
    let live = true
    fetchAlertSettings().then(
      (s) => {
        if (!live) return
        setKey(s.push.publicKey)
        void resavePush(s.push.publicKey)
        setShow(pushAsk({ signedIn: true, serverPush: s.push.available && s.push.publicKey !== null, now: Date.now() }) === 'allow')
      },
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [signedIn])

  if (!signedIn || !show) return null

  const turnOn = () => {
    setBusy(true)
    setSaid(null)
    void turnOnPush(key ?? null).then((r) => {
      setBusy(false)
      if (r.kind === 'on') setShow(false)
      else if (r.kind === 'denied') {
        if (r.blocked) setSaid(`Notifications are blocked. ${blockedHow()}`)
        else setShow(false)
      } else setSaid(r.line)
    })
  }

  return (
    <Squircle cornerRadius={24} cornerSmoothing={0.6} wrapperClassName={className} className="flex items-center gap-3 bg-raised/90 py-3 pr-2 pl-4 backdrop-blur-md">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-accent/20 text-accent">
        <BellRing className="size-5" strokeWidth={1.7} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="ios-subhead font-normal text-fg">Turn on notifications</span>
        <span className="ios-footnote text-fg-3">{said ?? 'New coins on posts you watch, the moment they launch'}</span>
      </div>
      <Button variant="inverse" size="compact" className="px-3.5" loading={busy} onClick={turnOn}>
        Turn on
      </Button>
      <IconButton
        label="Not now"
        size={36}
        className="shrink-0 text-fg-3"
        onClick={() => {
          markDeclined()
          setShow(false)
        }}
      >
        <X className="size-4" strokeWidth={1.6} />
      </IconButton>
    </Squircle>
  )
}
