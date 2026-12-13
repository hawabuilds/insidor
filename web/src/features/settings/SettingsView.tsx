/*
 * SETTINGS. Three different kinds of thing live on this screen, and each says which it is:
 *
 *   notifications   the member's real alert settings on the alert service (session/alerts.ts,
 *                   GET/PUT /prefs): the same switches, in the same six rows, as the phone app's
 *                   notification settings (mobile/src/features/alerts/AlertSettings.tsx). A change
 *                   here is a change on their phone.
 *   trading, auto-buy defaults, default feed
 *                   preferences kept in this browser only (StoreProvider `prefs`). Trading is only
 *                   what a trade really uses: the buy amount and the slippage (1 to 15%, the trade
 *                   service's limit), sent with each trade from here. The design's presets,
 *                   priority fee and MEV switch were removed (the owner, 2026-12-08) because the
 *                   trade service has neither option and they changed nothing.
 *   wallet          the wallet that comes with the sign-in. There is no other wallet to connect,
 *                   switch or disconnect, so the section shows its address with a copy and nothing
 *                   that pretends otherwise.
 *
 * ★ NO SWITCH THAT DOES NOTHING. The design's three alert switches, its sound switch (nothing in
 * this app plays a sound on an event), its daily Auto-buy cap (nothing reads it), and its priority
 * fee and MEV switches (the trade service has neither) are gone. A
 * switch whose setting the service did not send is not drawn.
 *
 * ★ COULD NOT READ IS SAID, NOT DRAWN AS "OFF". Until the alert settings are read the rows are
 * not shown at all: a row of switches all off would read as the member's choice.
 *
 * ★ PUSH TO THIS DEVICE is one switch at the top of Notifications (features/notifications/
 * usePushSwitch.ts, public/sw.js); it is ON only when the alert service holds a device for the member
 * and this browser holds a subscription.
 *
 * What breaks if changed carelessly: a row writes ALL of its switches together (the phone's
 * grouping); splitting a group here would leave the phone's row half on.
 */
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import {
  ArrowLeft,
  Bell,
  Check,
  ChevronRight,
  Copy,
  Layers,
  LogOut,
  MousePointerClick,
  Sliders,
  Timer,
  User,
  Wallet,
  Zap,
} from 'lucide-react'
import { toast } from 'sonner'
import { SLIPPAGE_CHOICES, useStore } from '@/app/providers/StoreProvider'
import { useNav } from '@/app/router'
import { Button, IconButton } from '@/components/ui/Button'
import { hasOpenLayer, Sheet } from '@/components/ui/Overlay'
import { Checkbox, Pills } from '@/components/ui/Pills'
import { EmptyState } from '@/components/ui/Primitives'
import { Squircle } from '@/components/ui/Squircle'
import { usePushTransition } from '@/hooks/useEdgeSwipeBack'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { DASH, shortAddress, sol, usd } from '@/lib/format'
import { alerts, useAlertSettings, type AlertSettings, type AlertSettingsLoad } from '@/session/alerts'
import { COULD_NOT_ASK } from '@/session/social'
import { sendTestPush } from '@/session/push'
import { playCue, setSoundsOn, soundsOn } from '@/session/alertSounds'
import type { Cue } from '@/session/alertCues'
import type { SourceFilter } from '@/types/domain'
import { AUTO_BUY_OPEN } from '@/lib/features'
import { AdminPage } from '@/features/owner/AdminPage'
import { useIsOwner } from '@/features/owner/ownerStore'
import { ShieldCheck } from 'lucide-react'
import { usePushSwitch } from '@/features/notifications/usePushSwitch'

type SettingsSection = 'trading' | 'autobuy' | 'alerts' | 'wallet' | 'account' | 'admin'
type MobileSubPage = 'trading' | 'autobuy' | 'alerts' | 'wallet' | 'admin' | null

const SECTIONS: { id: SettingsSection; label: string; icon: typeof Zap }[] = [
  { id: 'trading', label: 'Trading', icon: Zap },
  ...(AUTO_BUY_OPEN ? [{ id: 'autobuy' as const, label: 'Auto-buy', icon: Timer }] : []),
  { id: 'alerts', label: 'Notifications', icon: Bell },
  { id: 'wallet', label: 'Wallet', icon: Wallet },
  { id: 'account', label: 'Account', icon: User },
]

/*
 * The phone app's rows, word for word, each writing all of its switches on the alert service
 * together. The first two are pushed to the member's phone; the rest are listed in Activity.
 */
type AlertRow = { keys: string[]; label: string; hint: string }
const PUSHED_ROWS: AlertRow[] = [
  { keys: ['launches'], label: 'New coins on FYP posts', hint: 'A few a day' },
  { keys: ['everyPick'], label: 'Every coin match', hint: 'Many a day' },
]
const LISTED_ROWS: AlertRow[] = [
  { keys: ['holdings', 'createdCoins', 'graduations'], label: 'Your coins', hint: 'Price moves, graduations, first buyers' },
  { keys: ['watchedPosts', 'starredFirstCoin', 'starredSpeed', 'bigAccounts', 'coins'], label: 'Starred and saved', hint: 'New coins and big moves' },
  { keys: ['replies', 'follows', 'useful'], label: 'Replies and follows', hint: 'Replies, likes, new followers' },
]
/** Only the rows whose every switch the service sent: an unknown switch is not drawn as off. */
const known = (rows: AlertRow[], s: AlertSettings) => rows.filter((r) => r.keys.every((k) => k in s.on))
const rowOn = (r: AlertRow, s: AlertSettings) => r.keys.every((k) => s.on[k] === true)

const BROWSER_KEPT = 'Kept in this browser only.'

function pushWords(s: AlertSettings): string {
  if (!s.push.available) return 'Pushes aren’t being sent right now. Alerts are still listed in Activity.'
  if (s.push.devices === null || s.push.devices === 0) return 'No device of yours gets pushes yet. Turn them on above.'
  return `${s.push.devices === 1 ? '1 device of yours gets' : `${s.push.devices} devices of yours get`} these as pushes.`
}

const FEED_LABELS: Record<SourceFilter, string> = {
  all: 'All',
  x: 'X',
  tiktok: 'TikTok',
}

function SettingsFrame({ children }: { children: ReactNode }) {
  const desktop = useMediaQuery('(min-width: 1024px)')
  const innerClass = 'flex h-full min-h-0 w-full flex-col overflow-hidden bg-canvas'

  if (!desktop) {
    return <div className={innerClass}>{children}</div>
  }

  return (
    <Squircle
      cornerRadius={16}
      cornerSmoothing={0.6}
      stroke="var(--color-line)"
      strokeWidth={1}
      strokeOpacity={1}
      strokePosition="center"
      wrapperClassName="h-full min-h-0 w-full"
      className={innerClass}
    >
      {children}
    </Squircle>
  )
}

function ToggleSwitch({
  checked,
  onChange,
  label,
}: {
  checked: boolean
  onChange: (next: boolean) => void
  label: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation()
        onChange(!checked)
      }}
      className={`relative inline-flex h-[28px] w-[48px] shrink-0 items-center rounded-pill p-[3px] transition-colors duration-200 ease-[var(--ease-drawer)] active:scale-[0.96] ${
        checked ? 'bg-accent' : 'bg-raised-hover'
      }`}
    >
      <span
        aria-hidden
        className={`block size-[22px] rounded-full bg-fg shadow-[0_2px_6px_rgba(0,0,0,0.35)] transition-transform duration-200 ease-[var(--ease-drawer)] ${
          checked ? 'translate-x-5' : 'translate-x-0'
        }`}
      />
    </button>
  )
}

function SettingsGroup({
  title,
  footer,
  children,
}: {
  title?: string
  footer?: string
  children: ReactNode
}) {
  return (
    <section className="flex flex-col">
      {title && (
        <h2 className="px-4 pb-2 text-12 leading-4 font-normal text-fg-3">
          {title}
        </h2>
      )}
      <Squircle
        cornerRadius={32}
        cornerSmoothing={1}
        className="overflow-hidden bg-surface [&>*+*]:relative [&>*+*]:before:pointer-events-none [&>*+*]:before:absolute [&>*+*]:before:top-0 [&>*+*]:before:right-6 [&>*+*]:before:left-6 [&>*+*]:before:h-px [&>*+*]:before:bg-line"
      >
        {children}
      </Squircle>
      {footer && <p className="px-4 pt-2 text-12 leading-4 text-fg-4">{footer}</p>}
    </section>
  )
}

function SettingsRow({
  icon,
  label,
  value,
  chevron,
  right,
  danger,
  onClick,
}: {
  icon?: ReactNode
  label: string
  value?: string
  chevron?: boolean
  right?: ReactNode
  danger?: boolean
  onClick?: () => void
}) {
  const content = (
    <>
      <div className="flex min-w-0 flex-1 items-center gap-3.5">
        {icon && (
          <span className={`flex size-4 shrink-0 items-center justify-center ${danger ? 'text-down' : 'text-fg-2'}`}>
            {icon}
          </span>
        )}
        <span className={`min-w-0 flex-1 truncate text-14 leading-5 font-normal ${danger ? 'text-down' : 'text-fg'}`}>
          {label}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {value && (
          <span className="max-w-[148px] truncate text-12 leading-4 text-fg-3 tabular-nums">{value}</span>
        )}
        {right}
        {chevron && <ChevronRight className="size-4 shrink-0 text-fg-4" strokeWidth={1.6} />}
      </div>
    </>
  )

  const baseCls = 'flex min-h-[60px] w-full items-center justify-between gap-3 px-6 py-4 text-left'

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`${baseCls} transition-colors duration-75 active:bg-raised`}
      >
        {content}
      </button>
    )
  }

  return <div className={baseCls}>{content}</div>
}

function MobileSubScreen({
  title,
  onBack,
  children,
}: {
  title: string
  onBack: () => void
  children: ReactNode
}) {
  const push = usePushTransition(onBack)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !hasOpenLayer()) push.dismiss()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [push.dismiss])

  return (
    <div className="fixed inset-0 z-30 overflow-hidden">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-black/55"
        style={push.scrimStyle}
      />
      <div
        {...push.handlers}
        style={push.panelStyle}
        className="relative flex h-full w-full flex-col bg-canvas shadow-[-16px_0_40px_rgba(0,0,0,0.65)]"
      >
        <header className="glass-bar flex min-h-[52px] shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] px-3 pt-[max(6px,env(safe-area-inset-top))] pb-1.5">
          <IconButton label="Back" size={44} className="-ml-1.5 shrink-0 text-fg" onClick={push.dismiss}>
            <ArrowLeft className="size-5" strokeWidth={1.75} />
          </IconButton>
          <h2 className="min-w-0 flex-1 truncate text-center text-14 leading-5 font-normal text-fg">{title}</h2>
          <span className="w-11 shrink-0" aria-hidden />
        </header>
        <div className="scrollbar-none min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-4 pb-[max(28px,env(safe-area-inset-bottom))]">
          <div className="mx-auto flex w-full max-w-[600px] flex-col gap-7">{children}</div>
        </div>
      </div>
    </div>
  )
}

export function SettingsView() {
  const nav = useNav()
  const isDesktop = useMediaQuery('(min-width: 1024px)')
  const {
    signedIn,
    profile,
    wallet,
    balance,
    balanceRead,
    prefs,
    setPrefs,
    signOut,
    setAuthPrompt,
  } = useStore()
  const [section, setSection] = useState<SettingsSection>('trading')
  const [mobilePage, setMobilePage] = useState<MobileSubPage>(null)
  /* Admin (features/owner/AdminPage.tsx) is listed only once the member service said this sign-in is the owner. */
  const owner = useIsOwner()
  /* The owner's alert sounds: shown when the alert service plays them for this account (session/alertSounds.ts). */
  const soundsHere = useSyncExternalStore(alerts.subscribe, () => alerts.get().sounds, () => false)
  const [feedSheetOpen, setFeedSheetOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  /* Asked only once the sign-in is truly back (the address is known): before that there is no token to send. */
  const alertSettings = useAlertSettings(wallet.connected)
  const changeAlerts = (c: { muted?: boolean; on?: Record<string, boolean> }) =>
    void alertSettings.change(c).then((why) => {
      if (why !== null) toast.error("That wasn't saved", { id: 'alert-settings', description: why, duration: 3200 })
    })
  const setAlertRow = (r: AlertRow, on: boolean) => changeAlerts({ on: Object.fromEntries(r.keys.map((k) => [k, on])) })

  if (!signedIn) {
    return (
      <SettingsFrame>
        <EmptyState
          icon={<Sliders className="size-6" strokeWidth={1.5} />}
          title="Log in to configure settings"
          body="Trading preferences and your notification settings."
          action={
            <Button variant="inverse" size="md" onClick={() => setAuthPrompt('signin')}>
              Log in
            </Button>
          }
        />
      </SettingsFrame>
    )
  }

  /* "Copied" is said only when the browser took it: a refused clipboard is told as such. */
  const copyAddr = () => {
    const done = navigator.clipboard?.writeText(wallet.address)
    if (!done) return void toast.error("This browser didn't allow copying", { id: 'settings-copy', description: wallet.address, duration: 4000 })
    done.then(
      () => {
        setCopied(true)
        toast.info('Address copied', { id: 'settings-copy', description: shortAddress(wallet.address), duration: 2000 })
        window.setTimeout(() => setCopied(false), 1400)
      },
      () => toast.error("This browser didn't allow copying", { id: 'settings-copy', description: wallet.address, duration: 4000 }),
    )
  }
  /* The wallet's SOL as read; a dash until it has been, never 0. */
  const balanceWords = balanceRead ? `${sol(balance, 2)} SOL` : DASH

  const alertsLoad = alertSettings.load
  /* Pushes to this device (features/notifications/usePushSwitch.ts), on both layouts. */
  const pushSwitch = usePushSwitch(alertsLoad.state === 'ready' ? alertsLoad.value : null, alertSettings.retry)
  const alertsSummary = (() => {
    if (alertsLoad.state === 'failed') return 'Couldn’t be read'
    if (alertsLoad.state !== 'ready') return undefined
    if (alertsLoad.value.muted) return 'Muted'
    const rows = [...known(PUSHED_ROWS, alertsLoad.value), ...known(LISTED_ROWS, alertsLoad.value)]
    return `${rows.filter((r) => rowOn(r, alertsLoad.value)).length} of ${rows.length} on`
  })()

  if (!isDesktop) {
    return (
      <SettingsFrame>
        <div className="scrollbar-none flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-4 pt-2 pb-8 md:px-6">
          <div className="mx-auto flex w-full max-w-[600px] flex-1 flex-col gap-6">
            <h1 className="ios-title-1 px-0.5 pb-1 font-semibold text-fg">Settings</h1>

            <div className="flex flex-col gap-9">
            <SettingsGroup>
              <SettingsRow
                icon={<Zap className="size-4" strokeWidth={1.6} />}
                label="Trading"
                value={`${prefs.quickBuy} SOL · ${prefs.slippage}%`}
                chevron
                onClick={() => setMobilePage('trading')}
              />
              <SettingsRow
                icon={<MousePointerClick className="size-4" strokeWidth={1.6} />}
                label="One-click buy"
                onClick={() => setPrefs({ instantBuy: !prefs.instantBuy })}
                right={
                  <ToggleSwitch
                    label="One-click buy"
                    checked={prefs.instantBuy}
                    onChange={(v) => setPrefs({ instantBuy: v })}
                  />
                }
              />
              {AUTO_BUY_OPEN && <SettingsRow
                icon={<Timer className="size-4" strokeWidth={1.6} />}
                label="Auto-buy defaults"
                value={`${prefs.defaultAutoBuyAmount} SOL · ${usd(prefs.defaultAutoBuyMaxMcap, 0)}`}
                chevron
                onClick={() => setMobilePage('autobuy')}
              />}
            </SettingsGroup>

            <SettingsGroup>
              <SettingsRow
                icon={<Bell className="size-4" strokeWidth={1.6} />}
                label="Notifications"
                value={alertsSummary}
                chevron
                onClick={() => setMobilePage('alerts')}
              />
            </SettingsGroup>

            <SettingsGroup>
              <SettingsRow
                icon={<Wallet className="size-4" strokeWidth={1.6} />}
                label="Wallet"
                value={wallet.connected ? shortAddress(wallet.address) : undefined}
                chevron
                onClick={() => setMobilePage('wallet')}
              />
              <SettingsRow
                icon={<Layers className="size-4" strokeWidth={1.6} />}
                label="Default feed"
                value={FEED_LABELS[prefs.defaultFeedSource]}
                chevron
                onClick={() => setFeedSheetOpen(true)}
              />
            </SettingsGroup>

            {owner && (
              <SettingsGroup>
                <SettingsRow icon={<ShieldCheck className="size-4" strokeWidth={1.6} />} label="Admin" value="Owner only" chevron onClick={() => setMobilePage('admin')} />
              </SettingsGroup>
            )}
            </div>

            <div className="mt-auto pt-4">
              <Button variant="danger" size="lg" full onClick={signOut}>
                Log out
              </Button>
            </div>
          </div>
        </div>

        {mobilePage === 'trading' && (
          <MobileSubScreen title="Trading" onBack={() => setMobilePage(null)}>
            <SettingsGroup footer={`${BROWSER_KEPT} The buy amount prefills the Buy panel and is what one-click buy spends. A trade fails rather than fill worse than the slippage; the most Insidor allows is 15%.`}>
              <div className="flex flex-col gap-3 px-5 py-4">
                <div className="flex items-center justify-between text-14 leading-5 text-fg">
                  <span>Buy amount</span>
                  <span className="text-12 text-fg-3">{prefs.quickBuy} SOL</span>
                </div>
                <Pills
                  contained
                  touch
                  full
                  surface="canvas"
                  items={[0.1, 0.25, 0.5, 1, 2].map((v) => ({ value: String(v), label: `${v}` }))}
                  value={String(prefs.quickBuy)}
                  onChange={(v) => setPrefs({ quickBuy: Number(v) })}
                />
              </div>

              <div className="flex flex-col gap-3 px-5 py-4">
                <div className="flex items-center justify-between text-14 leading-5 text-fg">
                  <span>Max slippage</span>
                  <span className="text-12 text-fg-3">{prefs.slippage}%</span>
                </div>
                <Pills
                  contained
                  touch
                  full
                  surface="canvas"
                  items={SLIPPAGE_CHOICES.map((v) => ({ value: String(v), label: `${v}%` }))}
                  value={String(prefs.slippage)}
                  onChange={(v) => setPrefs({ slippage: Number(v) })}
                />
              </div>
            </SettingsGroup>
          </MobileSubScreen>
        )}

        {AUTO_BUY_OPEN && mobilePage === 'autobuy' && (
          <MobileSubScreen title="Auto-buy defaults" onBack={() => setMobilePage(null)}>
            <SettingsGroup title="Defaults" footer={`${BROWSER_KEPT} These prefill the Auto-buy form for a post or narrative.`}>
              <div className="flex flex-col gap-3 px-5 py-4">
                <div className="flex items-center justify-between text-14 leading-5 text-fg">
                  <span>Amount</span>
                  <span className="text-12 text-fg-3">{prefs.defaultAutoBuyAmount} SOL</span>
                </div>
                <Pills
                  contained
                  touch
                  full
                  surface="canvas"
                  items={[0.1, 0.25, 0.5, 1].map((v) => ({ value: String(v), label: `${v} SOL` }))}
                  value={String(prefs.defaultAutoBuyAmount)}
                  onChange={(v) => setPrefs({ defaultAutoBuyAmount: Number(v) })}
                />
              </div>

              <div className="flex flex-col gap-3 px-5 py-4">
                <div className="flex items-center justify-between text-14 leading-5 text-fg">
                  <span>Max market cap</span>
                  <span className="text-12 text-fg-3">{usd(prefs.defaultAutoBuyMaxMcap, 0)}</span>
                </div>
                <Pills
                  contained
                  touch
                  full
                  surface="canvas"
                  items={[50_000, 100_000, 250_000, 500_000, 1_000_000].map((v) => ({ value: String(v), label: usd(v, 0) }))}
                  value={String(prefs.defaultAutoBuyMaxMcap)}
                  onChange={(v) => setPrefs({ defaultAutoBuyMaxMcap: Number(v) })}
                />
              </div>

              <div className="flex flex-col gap-3 px-5 py-4">
                <div className="flex items-center justify-between text-14 leading-5 text-fg">
                  <span>Copycat limit</span>
                </div>
                <Pills
                  contained
                  touch
                  full
                  surface="canvas"
                  items={[
                    { value: '0', label: 'None' },
                    { value: '3', label: '≤ 3' },
                    { value: '10', label: '≤ 10' },
                    { value: '-1', label: 'Any' },
                  ]}
                  value={String(prefs.defaultAutoBuyTolerance)}
                  onChange={(v) => setPrefs({ defaultAutoBuyTolerance: Number(v) })}
                />
              </div>

            </SettingsGroup>
          </MobileSubScreen>
        )}

        {mobilePage === 'alerts' && (
          <MobileSubScreen title="Notifications" onBack={() => setMobilePage(null)}>
            {alertsLoad.state === 'ready' && (
              <SettingsGroup title="This device" footer={pushSwitch.line}>
                {pushSwitch.can && (
                  <SettingsRow
                    label="Push notifications"
                    onClick={pushSwitch.toggle}
                    right={<ToggleSwitch label="Push notifications" checked={pushSwitch.on} onChange={pushSwitch.toggle} />}
                  />
                )}
              </SettingsGroup>
            )}
            <AlertSettingsBody
              load={alertsLoad}
              retry={alertSettings.retry}
              group={(title, footer, rows) => (
                <SettingsGroup key={title} title={title} footer={footer}>
                  {rows.map((r) => (
                    <SettingsRow
                      key={r.label}
                      label={r.label}
                      value={r.hint}
                      onClick={() => r.set(!r.on)}
                      right={<ToggleSwitch label={r.label} checked={r.on} onChange={r.set} />}
                    />
                  ))}
                </SettingsGroup>
              )}
              onRow={setAlertRow}
              onUnmute={() => changeAlerts({ muted: false })}
            />
          </MobileSubScreen>
        )}

        {owner && mobilePage === 'admin' && (
          <MobileSubScreen title="Admin" onBack={() => setMobilePage(null)}>
            <AdminPage />
          </MobileSubScreen>
        )}

        {mobilePage === 'wallet' && (
          <MobileSubScreen title="Wallet" onBack={() => setMobilePage(null)}>
            {wallet.connected ? (
              <SettingsGroup footer="This wallet comes with your sign-in. There is no other wallet to connect; log out to leave it on this browser.">
                <div className="flex flex-col gap-1 px-6 py-4">
                  <div className="text-14 leading-5 text-fg">{wallet.name}</div>
                  <div className="text-12 leading-4 break-all text-fg-3">{wallet.address}</div>
                  <div className="text-12 leading-4 text-fg-3 tabular-nums">{balanceWords}</div>
                </div>
                <SettingsRow
                  icon={copied ? <Check className="size-4 text-fg" strokeWidth={1.8} /> : <Copy className="size-4" strokeWidth={1.6} />}
                  label={copied ? 'Address copied' : 'Copy address'}
                  value={shortAddress(wallet.address)}
                  onClick={copyAddr}
                />
              </SettingsGroup>
            ) : (
              <SettingsGroup footer="Your wallet comes with your sign-in and shows here once it has loaded.">
                <div className="px-6 py-4 text-14 leading-5 text-fg-3">Your wallet is still loading</div>
              </SettingsGroup>
            )}
          </MobileSubScreen>
        )}

        <Sheet open={feedSheetOpen} onClose={() => setFeedSheetOpen(false)} title="Default feed">
          <div className="px-6 pb-[max(32px,env(safe-area-inset-bottom))]">
            <SettingsGroup>
              {(
                [
                  { value: 'all', label: 'All' },
                  { value: 'x', label: 'X' },
                  { value: 'tiktok', label: 'TikTok' },
                ] as { value: SourceFilter; label: string }[]
              ).map((opt) => {
                const selected = prefs.defaultFeedSource === opt.value
                return (
                  <SettingsRow
                    key={opt.value}
                    label={opt.label}
                    right={selected ? <Check className="size-4 text-accent" strokeWidth={2} /> : undefined}
                    onClick={() => {
                      setPrefs({ defaultFeedSource: opt.value })
                      setFeedSheetOpen(false)
                    }}
                  />
                )
              })}
            </SettingsGroup>
          </div>
        </Sheet>
      </SettingsFrame>
    )
  }

  return (
    <SettingsFrame>
      <header className="flex shrink-0 items-center border-b border-line px-8 py-6">
        <h1 className="text-24 font-medium leading-none text-fg">Settings</h1>
      </header>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <aside className="flex w-[240px] shrink-0 flex-col justify-between border-r border-line p-4">
          <nav className="flex flex-col gap-1" aria-label="Settings sections">
            {[...SECTIONS, ...(owner ? [{ id: 'admin' as const, label: 'Admin', icon: ShieldCheck }] : [])].map((s) => {
              const Icon = s.icon
              const active = section === s.id
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSection(s.id)}
                  className={`flex h-10 items-center gap-2.5 rounded-full px-4 text-left text-14 leading-4 transition-colors ${
                    active ? 'bg-raised font-medium text-fg' : 'font-normal text-fg-3 hover:bg-surface-hover hover:text-fg-2'
                  }`}
                >
                  <Icon className="size-4 shrink-0" strokeWidth={1.6} />
                  <span>{s.label}</span>
                </button>
              )
            })}
          </nav>

          <button
            type="button"
            onClick={signOut}
            className="flex h-10 items-center gap-2.5 rounded-full px-4 text-left text-14 text-fg-3 transition-colors hover:bg-down-soft hover:text-down"
          >
            <LogOut className="size-4 shrink-0" strokeWidth={1.6} />
            <span>Log out</span>
          </button>
        </aside>

        <div key={section} className="scrollbar-thin min-h-0 flex-1 animate-view-in overflow-y-auto overscroll-contain px-8 py-7">
          <div className="max-w-[840px]">
            {section === 'trading' && (
              <div className="flex flex-col gap-7">
                <div>
                  <h2 className="text-18 font-medium leading-5 text-fg">Trading</h2>
                  <p className="mt-1.5 text-12 leading-4 text-fg-3">How much a buy spends and how far its price may move. {BROWSER_KEPT}</p>
                </div>

                <Squircle
                  cornerRadius={16}
                  cornerSmoothing={0.6}
                  stroke="var(--color-line)"
                  strokeWidth={1}
                  strokePosition="inside"
                  className="overflow-hidden bg-canvas"
                >
                  <SettingRow label="Default buy amount (SOL)" hint="Prefilled in Buy and used by one-click buy" stack>
                    <Pills
                      contained
                      items={[0.1, 0.25, 0.5, 1, 2].map((v) => ({ value: String(v), label: `${v}` }))}
                      value={String(prefs.quickBuy)}
                      onChange={(v) => setPrefs({ quickBuy: Number(v) })}
                    />
                  </SettingRow>

                  <SettingRow
                    label="One-click buy"
                    hint={`Clicking Buy on any post fires immediately at ${prefs.quickBuy} SOL without a confirmation modal`}
                    onClick={() => setPrefs({ instantBuy: !prefs.instantBuy })}
                  >
                    <Checkbox label="One-click buy" checked={prefs.instantBuy} onChange={(v) => setPrefs({ instantBuy: v })} />
                  </SettingRow>

                  <SettingRow label="Max slippage" hint="A trade fails rather than fill worse than this. The most Insidor allows is 15%" stack>
                    <Pills
                      contained
                      items={SLIPPAGE_CHOICES.map((v) => ({ value: String(v), label: `${v}%` }))}
                      value={String(prefs.slippage)}
                      onChange={(v) => setPrefs({ slippage: Number(v) })}
                    />
                  </SettingRow>

                </Squircle>
              </div>
            )}

            {AUTO_BUY_OPEN && section === 'autobuy' && (
              <div className="flex flex-col gap-6">
                <div>
                  <h2 className="text-18 font-medium leading-5 text-fg">Auto-buy defaults</h2>
                  <p className="mt-1.5 text-12 leading-4 text-fg-3">
                    Prefill the Auto-buy form for a post or narrative. {BROWSER_KEPT}
                  </p>
                </div>

                <Squircle
                  cornerRadius={16}
                  cornerSmoothing={0.6}
                  stroke="var(--color-line)"
                  strokeWidth={1}
                  strokePosition="inside"
                  className="overflow-hidden bg-canvas"
                >
                  <SettingRow label="Default Auto-buy amount" hint="Starting SOL allocation when arming a new post or narrative" stack>
                    <Pills
                      contained
                      items={[0.1, 0.25, 0.5, 1].map((v) => ({ value: String(v), label: `${v} SOL` }))}
                      value={String(prefs.defaultAutoBuyAmount)}
                      onChange={(v) => setPrefs({ defaultAutoBuyAmount: Number(v) })}
                    />
                  </SettingRow>

                  <SettingRow label="Default max market cap" hint="Skip the snipe if the matched coin already opened above this cap" stack>
                    <Pills
                      contained
                      items={[50_000, 100_000, 250_000, 500_000, 1_000_000].map((v) => ({ value: String(v), label: usd(v, 0) }))}
                      value={String(prefs.defaultAutoBuyMaxMcap)}
                      onChange={(v) => setPrefs({ defaultAutoBuyMaxMcap: Number(v) })}
                    />
                  </SettingRow>

                  <SettingRow label="Default copycat tolerance" hint="How many copycat tickers are allowed before skipping" stack>
                    <Pills
                      contained
                      items={[
                        { value: '0', label: 'None' },
                        { value: '3', label: '≤ 3' },
                        { value: '10', label: '≤ 10' },
                        { value: '-1', label: 'Any' },
                      ]}
                      value={String(prefs.defaultAutoBuyTolerance)}
                      onChange={(v) => setPrefs({ defaultAutoBuyTolerance: Number(v) })}
                    />
                  </SettingRow>

                </Squircle>
              </div>
            )}

            {section === 'alerts' && (
              <div className="flex flex-col gap-6">
                <div>
                  <h2 className="text-18 font-medium leading-5 text-fg">Notifications</h2>
                  <p className="mt-1.5 text-12 leading-4 text-fg-3">
                    Your alert settings, the same ones as in the Insidor phone app. A change here changes them there.
                  </p>
                </div>

                {alertsLoad.state === 'ready' && (
                  <div className="flex flex-col gap-2">
                    <h3 className="text-12 leading-4 text-fg-3">This device</h3>
                    {pushSwitch.can && (
                      <Squircle
                        cornerRadius={16}
                        cornerSmoothing={0.6}
                        stroke="var(--color-line)"
                        strokeWidth={1}
                        strokePosition="inside"
                        className="overflow-hidden bg-canvas"
                      >
                        <SettingRow label="Push notifications" hint="Your alerts as pushes in this browser" onClick={pushSwitch.toggle}>
                          <Checkbox label="Push notifications" checked={pushSwitch.on} onChange={pushSwitch.toggle} />
                        </SettingRow>
                        {pushSwitch.on && <PushTestRow />}
                      </Squircle>
                    )}
                    <p className="text-12 leading-4 text-fg-4">{pushSwitch.line}</p>
                  </div>
                )}

                {soundsHere && <AlertSoundsGroup />}

                <AlertSettingsBody
                  load={alertsLoad}
                  retry={alertSettings.retry}
                  group={(title, footer, rows) => (
                    <div key={title} className="flex flex-col gap-2">
                      <h3 className="text-12 leading-4 text-fg-3">{title}</h3>
                      <Squircle
                        cornerRadius={16}
                        cornerSmoothing={0.6}
                        stroke="var(--color-line)"
                        strokeWidth={1}
                        strokePosition="inside"
                        className="overflow-hidden bg-canvas"
                      >
                        {rows.map((r) => (
                          <SettingRow key={r.label} label={r.label} hint={r.hint} onClick={() => r.set(!r.on)}>
                            <Checkbox label={r.label} checked={r.on} onChange={r.set} />
                          </SettingRow>
                        ))}
                      </Squircle>
                      {footer && <p className="text-12 leading-4 text-fg-4">{footer}</p>}
                    </div>
                  )}
                  onRow={setAlertRow}
                  onUnmute={() => changeAlerts({ muted: false })}
                />
              </div>
            )}

            {section === 'wallet' && (
              <div className="flex flex-col gap-6">
                <div>
                  <h2 className="text-18 font-medium leading-5 text-fg">Wallet</h2>
                  <p className="mt-1.5 text-12 leading-4 text-fg-3">
                    The Solana wallet that comes with your sign-in. There is no other wallet to connect.
                  </p>
                </div>

                <Squircle
                  cornerRadius={16}
                  cornerSmoothing={0.6}
                  stroke="var(--color-line)"
                  strokeWidth={1}
                  strokePosition="inside"
                  className="flex flex-col gap-4 bg-canvas p-5"
                >
                  {wallet.connected ? (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-4">
                        <div className="min-w-0">
                          <div className="text-14 font-medium leading-4 text-fg">{wallet.name}</div>
                          <div className="mt-1.5 text-12 leading-4 break-all text-fg-3">{wallet.address}</div>
                          <div className="mt-1.5 text-12 leading-4 text-fg-2 tabular-nums">{balanceWords}</div>
                        </div>
                        <Button
                          size="sm"
                          variant="secondary"
                          icon={copied ? <Check className="size-3.5 text-up" strokeWidth={2} /> : <Copy className="size-3.5" strokeWidth={1.6} />}
                          onClick={copyAddr}
                        >
                          {copied ? 'Copied' : 'Copy address'}
                        </Button>
                      </div>
                      <p className="text-12 leading-4 text-fg-3">Log out to leave this wallet on this browser. Signing in again brings it back.</p>
                    </>
                  ) : (
                    <div className="text-14 leading-5 text-fg-3">Your wallet is still loading</div>
                  )}
                </Squircle>
              </div>
            )}

            {owner && section === 'admin' && (
              <div className="flex flex-col gap-6">
                <div>
                  <h2 className="text-18 font-medium leading-5 text-fg">Admin</h2>
                  <p className="mt-1.5 text-12 leading-4 text-fg-3">Your owner tools. Calls here change the feed for everyone.</p>
                </div>
                <AdminPage />
              </div>
            )}

            {section === 'account' && (
              <div className="flex flex-col gap-6">
                <div>
                  <h2 className="text-18 font-medium leading-5 text-fg">Account & feed</h2>
                  <p className="mt-1.5 text-12 leading-4 text-fg-3">
                    Identity details and default discovery preferences.
                  </p>
                </div>

                <Squircle
                  cornerRadius={16}
                  cornerSmoothing={0.6}
                  stroke="var(--color-line)"
                  strokeWidth={1}
                  strokePosition="inside"
                  className="flex items-center gap-4 bg-canvas p-5"
                >
                  <div className="flex min-w-0 items-center gap-3.5">
                    <img
                      src={profile.avatar}
                      alt={profile.name}
                      className="size-12 shrink-0 rounded-full object-cover ring-1 ring-inset ring-line"
                    />
                    <div className="min-w-0">
                      <div className="truncate text-14 font-medium leading-4 text-fg">{profile.name}</div>
                      <div className="mt-1.5 truncate text-12 leading-4 text-fg-3">
                        {profile.handle ? `@${profile.handle}` : ''}
                      </div>
                    </div>
                  </div>
                </Squircle>

                <Squircle
                  cornerRadius={16}
                  cornerSmoothing={0.6}
                  stroke="var(--color-line)"
                  strokeWidth={1}
                  strokePosition="inside"
                  className="overflow-hidden bg-canvas"
                >
                  <SettingRow label="Default feed source" hint={`Choose which social stream opens first when browsing Posts. ${BROWSER_KEPT}`} stack>
                    <Pills
                      contained
                      items={[
                        { value: 'all', label: 'All' },
                        { value: 'x', label: 'X' },
                        { value: 'tiktok', label: 'TikTok' },
                      ]}
                      value={prefs.defaultFeedSource}
                      onChange={(v) => setPrefs({ defaultFeedSource: v as SourceFilter })}
                    />
                  </SettingRow>

                  <SettingRow label="Sign out" hint={profile.handle ? `Signed in as @${profile.handle}` : undefined}>
                    <Button
                      variant="danger"
                      size="sm"
                      className="font-normal"
                      icon={<LogOut className="size-3.5" strokeWidth={1.6} />}
                      onClick={signOut}
                    >
                      Log out
                    </Button>
                  </SettingRow>
                </Squircle>
              </div>
            )}
          </div>
        </div>
      </div>
    </SettingsFrame>
  )
}

/*
 * "Send a test" (the owner, 2026-12-13: pushes reached her Mac's browser but never showed). Desktop only, as
 * the rest of this layout. It says what the service did, so "sent but not on screen" points at the computer.
 */
/*
 * The owner's alert sounds (session/alertSounds.ts): on/off and a play button per clip. Owner only, desktop only;
 * a play button also gives the browser the click it wants before it lets this page make sound.
 */
const SOUND_ROWS: readonly { cue: Cue; label: string; line: string }[] = [
  { cue: 'new', label: 'New coin', line: '“There he is”' },
  { cue: 'headsup', label: 'PvP heads-up', line: '“It’s getting closer”' },
  { cue: 'switch', label: 'PvP switch', line: '“There’s a new king”' },
  { cue: 'comeback', label: 'Comeback', line: '“Guess who’s back”' },
  { cue: 'elon', label: 'Elon posted', line: '“This is Elon Musk”' },
  { cue: 'trump', label: 'Trump posted', line: '“Get down, Mr President”' },
  { cue: 'maker', label: 'Maker coin', line: '“Mine!”' },
]

function AlertSoundsGroup() {
  const [on, setOn] = useState(soundsOn)
  const flip = () => {
    setSoundsOn(!on)
    setOn(!on)
  }
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-12 leading-4 text-fg-3">Alert sounds</h3>
      <Squircle cornerRadius={16} cornerSmoothing={0.6} stroke="var(--color-line)" strokeWidth={1} strokePosition="inside" className="overflow-hidden bg-canvas">
        <SettingRow label="Play a sound for coin alerts" hint="While an insidor.app tab is open on this computer" onClick={flip}>
          <Checkbox label="Play a sound for coin alerts" checked={on} onChange={flip} />
        </SettingRow>
        {SOUND_ROWS.map((r) => (
          <div key={r.cue} className="border-t border-line">
            <SettingRow label={r.label} hint={r.line}>
              <Button variant="secondary" size="sm" onClick={() => void playCue(r.cue)}>
                Play
              </Button>
            </SettingRow>
          </div>
        ))}
      </Squircle>
      <p className="text-12 leading-4 text-fg-4">Only you hear these. Every other key account and rising posts stay silent.</p>
    </div>
  )
}

function PushTestRow() {
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  const run = async () => {
    if (busy) return
    setBusy(true)
    setSaid(null)
    try {
      const r = await sendTestPush()
      setSaid(
        r.sent > 0
          ? `Sent to ${r.sent === 1 ? '1 device' : `${r.sent} devices`}. Nothing on this screen? Turn on notifications for your browser in your computer's settings, and check Focus or Do Not Disturb.`
          : (r.why ?? 'Nothing was sent.'),
      )
    } catch {
      setSaid(COULD_NOT_ASK)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="border-t border-line">
      <SettingRow label="Send a test" hint={said ?? 'A test push to every device of yours'}>
        <Button variant="secondary" size="sm" onClick={() => void run()} disabled={busy}>
          {busy ? 'Sending' : 'Send'}
        </Button>
      </SettingRow>
    </div>
  )
}

function SettingRow({
  label,
  hint,
  stack,
  onClick,
  children,
}: {
  label: string
  hint?: string
  stack?: boolean
  onClick?: () => void
  children: React.ReactNode
}) {
  return (
    <div
      onClick={onClick}
      className={`flex gap-4 px-5 py-4 transition-colors duration-150 ${
        onClick ? 'cursor-pointer hover:bg-surface-hover' : ''
      } ${stack ? 'flex-col sm:flex-row sm:items-center sm:justify-between' : 'items-center justify-between'}`}
    >
      <div className="min-w-0">
        <div className="text-14 font-medium leading-4 text-fg">{label}</div>
        {hint && <div className="mt-1.5 text-12 leading-4 text-fg-3">{hint}</div>}
      </div>
      <div
        className={stack ? 'scrollbar-none max-w-full shrink-0 overflow-x-auto' : 'shrink-0'}
        onClick={onClick ? (e) => e.stopPropagation() : undefined}
      >
        {children}
      </div>
    </div>
  )
}

type ShownRow = { label: string; hint: string; on: boolean; set: (on: boolean) => void }

/**
 * The notification settings in whichever layout draws them: reading, could not read (with a
 * retry), or the phone app's rows. `group` draws one titled group in the caller's own row style.
 */
function AlertSettingsBody({
  load,
  retry,
  group,
  onRow,
  onUnmute,
}: {
  load: AlertSettingsLoad
  retry: () => void
  group: (title: string, footer: string | undefined, rows: ShownRow[]) => ReactNode
  onRow: (row: AlertRow, on: boolean) => void
  onUnmute: () => void
}) {
  if (load.state === 'loading') return <p className="px-1 text-14 leading-5 text-fg-3">Reading your notification settings</p>
  if (load.state === 'failed') {
    return (
      <div className="flex flex-col items-start gap-3 px-1">
        <p className="text-14 leading-5 text-fg-3">Your notification settings couldn’t be read. {COULD_NOT_ASK}</p>
        <Button variant="secondary" size="sm" onClick={retry}>
          Try again
        </Button>
      </div>
    )
  }
  const s = load.value
  const shown = (rows: AlertRow[]): ShownRow[] => known(rows, s).map((r) => ({ label: r.label, hint: r.hint, on: rowOn(r, s), set: (on) => onRow(r, on) }))
  const pushed = shown(PUSHED_ROWS)
  const listed = shown(LISTED_ROWS)
  return (
    <>
      {/* Shown only while muted, as on the phone, so a muted member has a way back. */}
      {s.muted && group('Muted', 'Nothing is sent while muted. The switches below are kept.', [{ label: 'Muted', hint: 'Nothing is sent', on: true, set: onUnmute }])}
      {pushed.length > 0 && group('Pushed to your phone', pushWords(s), pushed)}
      {listed.length > 0 && group('Listed in Activity', 'Quiet hours and the hourly limit are set in the phone app and are left as they are.', listed)}
      {pushed.length + listed.length === 0 && <p className="px-1 text-14 leading-5 text-fg-3">The alert service sent no switches this app knows.</p>}
    </>
  )
}
